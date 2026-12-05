import {
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "./config";
import type { UserProfile } from "../../types/user";
import type { Booking, BookingIntake, BookingOutcome, ConcernCategory } from "../../types/booking";
import { createNotification } from "./notifications";
import type { OfflineSessionRow } from "../../utils/offlineSessionImport";
import { clientDisplayLabel, syntheticClientId } from "../../utils/offlineSessionImport";
import { formatDateTimeDMY } from "../../utils/formatDate";
import type { ClientMergePlan } from "../../utils/clientSessions";

export const SESSION_DURATION_MINUTES = 90;
export const SESSION_DURATION_LABEL = `${Math.floor(SESSION_DURATION_MINUTES / 60)}h ${SESSION_DURATION_MINUTES % 60}m`;

/** Crisis SOS sessions are handled immediately and never get a "scheduled"
    time picked for them — they stay at status "accepted" the whole time
    they're being handled (see RequestDetailModal). This is how long one can
    sit accepted-but-not-closed-out before it's flagged as needing review,
    same idea as a normal session's duration-based overdue check. */
export const EMERGENCY_REVIEW_GRACE_MS = 2 * 60 * 60 * 1000;

/** How long after its start a session (Crisis SOS included) can still be closed
    out as completed / follow-up. A session can legitimately run past its 90
    minute default, so closing stays open for a full day; only after this does
    it fall into the Missed/incomplete list. */
export const CLOSE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Upper bound for the "how long did the session take" entry. */
export const MAX_SESSION_MINUTES = 8 * 60;

const bookingsCollection = collection(db, "bookings");

function intakeDocRef(bookingId: string) {
  return doc(db, "bookings", bookingId, "private", "details");
}

export async function listBookableProfiles(): Promise<UserProfile[]> {
  const q = query(collection(db, "users"), where("role", "in", ["counsellor", "head"]));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => d.data() as UserProfile);
}

// Goes through the createBooking Cloud Function rather than writing the
// booking doc directly — that's what actually enforces "one active booking
// per student" (firestore.rules can no longer be satisfied by a client
// writing bookings/{id} with userId == themselves for a normal request; see
// the rule's comment). `user` is kept in the signature so call sites don't
// need to change, but only `user.uid` matters now — the server resolves the
// caller's own email from their profile rather than trusting the client for it.
export async function createBooking(
  _user: { uid: string; email: string },
  counsellor: { uid: string; email: string },
  intake: BookingIntake,
  proposedSlots: [number, number],
  campusId?: string,
  concernCategories?: ConcernCategory[],
): Promise<string> {
  const callable = httpsCallable<
    {
      counsellorId: string;
      counsellorEmail: string;
      intake: BookingIntake;
      proposedSlots: [number, number];
      campusId?: string;
      concernCategories?: ConcernCategory[];
    },
    { bookingId: string }
  >(functions, "createBooking");
  const result = await callable({
    counsellorId: counsellor.uid,
    counsellorEmail: counsellor.email,
    intake,
    proposedSlots,
    campusId,
    ...(concernCategories?.length ? { concernCategories } : {}),
  });
  return result.data.bookingId;
}

/**
 * Crisis SOS: creates an emergency booking with no intake form required, and
 * notifies every Head and Counsellor on the student's own campus immediately
 * — not just one. There is no on-call schedule in this app's data model, so
 * the *assigned* target (who the booking is formally addressed to, for the
 * normal accept/schedule flow) is still a best-effort pick — the user's most
 * recent counsellor if they have one, otherwise the first available
 * counsellor on their campus — but everyone else on campus is also alerted
 * so nobody has to rely on exactly one person seeing it in time.
 */
export async function createEmergencySosBooking(
  user: { uid: string; email: string },
  profile: {
    displayName?: string;
    whatsappNumber?: string;
    studentOrProfessional?: "student" | "professional";
    campusId?: string;
    collegeId?: string;
  },
): Promise<string> {
  if (!profile.campusId) {
    throw new Error("Your account isn't assigned to a campus yet — contact a Super Admin.");
  }

  const [priorBookings, allBookableProfiles] = await Promise.all([
    listBookingsForUser(user.uid),
    listBookableProfiles(),
  ]);
  // Inactive logins (disabled Firebase Auth accounts) are excluded — a
  // crisis request must never land on someone who can no longer sign in.
  const campusStaff = allBookableProfiles.filter((p) => p.campusId === profile.campusId && p.active !== false);
  if (campusStaff.length === 0) {
    throw new Error("No head or counsellor is set up on your campus yet to receive an emergency request.");
  }

  const priorCounsellor = priorBookings
    .map((b) => campusStaff.find((p) => p.uid === b.counsellorId))
    .find((p) => p !== undefined);
  const availableCounsellor = campusStaff.find((p) => p.role === "counsellor" && p.available);
  const target = priorCounsellor ?? availableCounsellor ?? campusStaff[0];

  const now = Date.now();
  const docRef = await addDoc(bookingsCollection, {
    userId: user.uid,
    userEmail: user.email,
    counsellorId: target.uid,
    counsellorEmail: target.email,
    status: "pending",
    durationMinutes: SESSION_DURATION_MINUTES,
    isEmergency: true,
    campusId: profile.campusId,
    ...(profile.collegeId ? { collegeId: profile.collegeId } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await setDoc(intakeDocRef(docRef.id), {
    username: profile.displayName || user.email,
    occupation: profile.studentOrProfessional ?? "student",
    whatsappNumber: profile.whatsappNumber ?? "",
    issue: "Crisis SOS — immediate assistance requested.",
  });

  const message = `${user.email} has dispatched an emergency SOS and needs immediate attention.`;
  await Promise.all(
    campusStaff.map((staff) =>
      createNotification({
        recipientId: staff.uid,
        type: "emergency_sos",
        bookingId: docRef.id,
        title: "Emergency SOS",
        message,
      }),
    ),
  );
  return docRef.id;
}

export async function listEmergencyBookingsForCampus(campusId: string): Promise<Booking[]> {
  const q = query(bookingsCollection, where("campusId", "==", campusId), where("isEmergency", "==", true));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => toBooking(d.id, d.data())).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Claims a still-pending emergency SOS booking for the claiming Head/Counsellor,
 * reassigning it to them and accepting it in one step. Unlike the normal
 * acceptBooking flow (which only the already-assigned party can use), this lets
 * ANY Head/Counsellor on the same campus respond first — in a crisis, speed
 * matters more than the original best-guess assignment.
 */
export async function claimEmergencyBooking(booking: Booking, staff: { uid: string; email: string }): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, "bookings", booking.id), {
    counsellorId: staff.uid,
    counsellorEmail: staff.email,
    status: "accepted",
    // Stamped here (rather than left unset) so this session always carries a
    // real time — without it, an accepted-but-never-closed-out emergency was
    // invisible everywhere: not "upcoming" (no date to show), not "missed"
    // (status never leaves "accepted"), just silently stuck.
    scheduledAt: now,
    updatedAt: now,
  });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_accepted",
    bookingId: booking.id,
    title: "Request accepted",
    message: `${staff.email} accepted your session request`,
  });

  // Every other Head/Counsellor on the campus was dispatched this same Crisis
  // SOS alert — let them know it's already being handled so they don't also
  // try to respond to it.
  if (booking.campusId) {
    const campusStaff = (await listBookableProfiles()).filter(
      (p) => p.campusId === booking.campusId && p.uid !== staff.uid,
    );
    await Promise.all(
      campusStaff.map((member) =>
        createNotification({
          recipientId: member.uid,
          type: "emergency_sos_claimed",
          bookingId: booking.id,
          title: "Crisis SOS handled",
          message: `${staff.email} accepted the Crisis SOS from ${booking.userEmail}.`,
        }),
      ),
    );
  }
}

export async function getBookingIntake(bookingId: string): Promise<BookingIntake | null> {
  const snapshot = await getDoc(intakeDocRef(bookingId));
  return snapshot.exists() ? (snapshot.data() as BookingIntake) : null;
}

export async function getBooking(id: string): Promise<Booking | null> {
  const snapshot = await getDoc(doc(db, "bookings", id));
  return snapshot.exists() ? toBooking(snapshot.id, snapshot.data()) : null;
}

export async function getFollowUpHistory(
  bookingId: string,
): Promise<{ scheduledAt?: number; summary?: string }[]> {
  const history: { scheduledAt?: number; summary?: string }[] = [];
  let current = await getBooking(bookingId);
  while (current?.followUpOfBookingId) {
    const parent = await getBooking(current.followUpOfBookingId);
    if (!parent) break;
    const intake = await getBookingIntake(parent.id);
    history.push({ scheduledAt: parent.scheduledAt, summary: intake?.summary });
    current = parent;
  }
  return history;
}

export async function saveSessionSummary(bookingId: string, summary: string): Promise<void> {
  await setDoc(intakeDocRef(bookingId), { summary }, { merge: true });
}

/** Counsellor/Head explicitly sharing their session summary with the student
    it's about — a separate, student-readable copy from the private working
    notes above, so the student only ever sees what was deliberately shared. */
export async function shareSessionSummary(booking: Booking, summary: string): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    sharedSummary: summary,
    sharedSummaryAt: Date.now(),
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: booking.userId,
    type: "session_summary_shared",
    bookingId: booking.id,
    title: "Session notes shared",
    message: `${booking.counsellorEmail} shared session notes with you.`,
  });
}

/** Counsellor prompting their client to take the pre-session SSI assessment. */
export async function suggestSsiTest(booking: Booking): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), { ssiSuggestedAt: Date.now() });
  await createNotification({
    recipientId: booking.userId,
    type: "ssi_suggested",
    bookingId: booking.id,
    title: "Your counsellor suggests the SSI test",
    message: `${booking.counsellorEmail} suggested you take the SSI test so they can assist you better before your session.`,
  });
}

function toBooking(id: string, data: Record<string, unknown>): Booking {
  return { id, ...data } as Booking;
}

export async function listBookingsForUser(userId: string): Promise<Booking[]> {
  const q = query(bookingsCollection, where("userId", "==", userId));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => toBooking(d.id, d.data()))
    .sort((a, b) => b.createdAt - a.createdAt);
}

// `campusId` is optional but required for a campus-scoped Admin: their read
// rule depends on resource.data.campusId, which Firestore can only validate
// for a list query when the query itself filters on it.
export async function listBookingsForCounsellor(counsellorId: string, campusId?: string): Promise<Booking[]> {
  const q = campusId
    ? query(bookingsCollection, where("counsellorId", "==", counsellorId), where("campusId", "==", campusId))
    : query(bookingsCollection, where("counsellorId", "==", counsellorId));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => toBooking(d.id, d.data()))
    .sort((a, b) => b.createdAt - a.createdAt);
}

// Scoped to one campus — originally only ever used for a Head's own Team
// Management/Home stats, so there's no reason to pull every booking ever made
// platform-wide (this collection only grows, and was making every Head
// dashboard load slower every month). Also used by PrincipalHomeOverview for
// an Admin caller, which is why the supplemental query below is now wrapped
// in its own try/catch — see that comment for why.
//
// `staffUids` (this campus's own counsellors/heads) is used for a second,
// supplemental query: offline-imported sessions predate campusId being
// stamped on every booking (see importOfflineSession's own comment), so a
// booking imported before that fix has no campusId at all and the primary
// query above would silently never return it. Querying by counsellorId
// instead catches those too, since that field is always set correctly;
// results are deduped by booking id and only genuinely campusId-less docs
// are merged in, so a counsellor who later transferred to a different
// campus doesn't pull in sessions from their old one.
export async function listAllBookingsForStats(
  campusId: string,
  staffUids: string[] = [],
  includeLegacyBookings = true,
): Promise<Booking[]> {
  const q = query(bookingsCollection, where("campusId", "==", campusId));
  const snapshot = await getDocs(q);
  const bookings = snapshot.docs.map((d) => toBooking(d.id, d.data()));

  if (!includeLegacyBookings || staffUids.length === 0) return bookings;

  const seen = new Set(bookings.map((b) => b.id));
  const chunks: string[][] = [];
  for (let i = 0; i < staffUids.length; i += 30) chunks.push(staffUids.slice(i, i + 30));
  try {
    // bookings.rules only grants a Head unconditional read (isRole('head') is
    // a constant from the caller's own profile, true for any query); an Admin
    // reader instead needs adminCanAccessCampus(resource.data.campusId), which
    // Firestore can't validate for THIS query since it filters on
    // counsellorId, not campusId — so it throws for an Admin caller even
    // though their primary, campusId-filtered query above succeeds fine. That
    // only costs a handful of legacy, campusId-less bookings from before this
    // field was back-filled, not worth failing the whole stats load over.
    const supplementalSnaps = await Promise.all(
      chunks.map((chunk) => getDocs(query(bookingsCollection, where("counsellorId", "in", chunk)))),
    );
    for (const snap of supplementalSnaps) {
      for (const d of snap.docs) {
        if (seen.has(d.id)) continue;
        const b = toBooking(d.id, d.data());
        if (!b.campusId) {
          bookings.push(b);
          seen.add(b.id);
        }
      }
    }
  } catch (err) {
    console.warn("listAllBookingsForStats: supplemental legacy-booking lookup skipped", err);
  }
  return bookings;
}

export async function listScheduledBookings(): Promise<Booking[]> {
  const q = query(bookingsCollection, where("status", "==", "scheduled"));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => toBooking(d.id, d.data()));
}

export async function acceptBooking(booking: Booking): Promise<void> {
  const now = Date.now();
  // Same reasoning as claimEmergencyBooking above: stamp scheduledAt so this
  // session is trackable instead of silently invisible if never closed out.
  await updateDoc(doc(db, "bookings", booking.id), { status: "accepted", scheduledAt: now, updatedAt: now });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_accepted",
    bookingId: booking.id,
    title: "Request accepted",
    message: `${booking.counsellorEmail} accepted your session request`,
  });
}

export async function rejectBooking(booking: Booking): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), { status: "rejected", updatedAt: Date.now() });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_rejected",
    bookingId: booking.id,
    title: "Request rejected",
    message: `${booking.counsellorEmail} rejected your session request`,
  });
}

export async function scheduleBooking(booking: Booking, scheduledAt: number, venue?: string): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "scheduled",
    scheduledAt,
    ...(venue ? { venue } : {}),
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_scheduled",
    bookingId: booking.id,
    title: "Session scheduled",
    message: `Your session with ${booking.counsellorEmail} is scheduled for ${new Date(scheduledAt).toLocaleString()}${venue ? ` at ${venue}` : ""}`,
  });
}

/** Counsellor accepting one of the two time slots the student proposed at request time. */
export async function acceptProposedSlot(booking: Booking, chosenAt: number, venue?: string): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "scheduled",
    scheduledAt: chosenAt,
    ...(venue ? { venue } : {}),
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_scheduled",
    bookingId: booking.id,
    title: "Session scheduled",
    message: `Your session with ${booking.counsellorEmail} is scheduled for ${new Date(chosenAt).toLocaleString()}${venue ? ` at ${venue}` : ""}`,
  });
}

/**
 * Either party proposing a new time for an already-scheduled session. Neither
 * side can silently overwrite a confirmed time — the other party must Accept
 * or counter-propose via this same function (with proposedBy flipped).
 */
export async function requestReschedule(
  booking: Booking,
  proposedBy: "user" | "counsellor",
  proposedAt: number,
  reason?: string,
): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, "bookings", booking.id), {
    rescheduleProposal: {
      proposedBy,
      proposedAt,
      createdAt: now,
      ...(reason ? { reason } : {}),
    },
    updatedAt: now,
  });
  const recipientId = proposedBy === "user" ? booking.counsellorId : booking.userId;
  const proposerLabel = proposedBy === "user" ? booking.userEmail : booking.counsellorEmail;
  await createNotification({
    recipientId,
    type: "reschedule_requested",
    bookingId: booking.id,
    title: "Reschedule requested",
    message: `${proposerLabel} proposed a new time: ${new Date(proposedAt).toLocaleString()}`,
  });
}

/** The other party accepting the currently active reschedule proposal. */
export async function acceptRescheduleProposal(booking: Booking): Promise<void> {
  const proposal = booking.rescheduleProposal;
  if (!proposal) return;
  await updateDoc(doc(db, "bookings", booking.id), {
    scheduledAt: proposal.proposedAt,
    rescheduleProposal: deleteField(),
    updatedAt: Date.now(),
  });
  const recipientId = proposal.proposedBy === "user" ? booking.userId : booking.counsellorId;
  await createNotification({
    recipientId,
    type: "reschedule_accepted",
    bookingId: booking.id,
    title: "Reschedule accepted",
    message: `Your proposed time was accepted: ${new Date(proposal.proposedAt).toLocaleString()}`,
  });
}

export async function cancelBooking(
  booking: Booking,
  cancelledBy: "user" | "counsellor",
  reason: string,
): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "cancelled",
    cancelledBy,
    cancellationReason: reason,
    updatedAt: Date.now(),
  });
  const recipientId = cancelledBy === "user" ? booking.counsellorId : booking.userId;
  await createNotification({
    recipientId,
    type: "booking_cancelled",
    bookingId: booking.id,
    title: "Session cancelled",
    message: `Session cancelled by ${cancelledBy === "user" ? booking.userEmail : booking.counsellorEmail}: ${reason}`,
  });
}

export async function transferBooking(
  booking: Booking,
  newCounsellor: { uid: string; email: string },
  previousCounsellorId: string,
): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "pending",
    counsellorId: newCounsellor.uid,
    counsellorEmail: newCounsellor.email,
    transferredFrom: previousCounsellorId,
    cancelledBy: deleteField(),
    cancellationReason: deleteField(),
    // A stale "overdue, unmarked" flag from the previous counsellor must not
    // survive the reassignment — otherwise flagMissedSessionPending() sees it
    // as already notified and stays silent even if the new counsellor lets
    // the (now rescheduled) session go overdue too.
    missedNotified: deleteField(),
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: newCounsellor.uid,
    type: "booking_transferred",
    bookingId: booking.id,
    title: "New session request assigned",
    message: `A session request from ${booking.userEmail} has been assigned to you`,
  });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_transferred",
    bookingId: booking.id,
    title: "Request reassigned",
    message: `Your session request was reassigned to ${newCounsellor.email}`,
  });
}

/**
 * A Counsellor no longer transfers a booking directly — they can only request
 * that their campus Head do it. The Head reviews and either approves (picking
 * who it goes to) or declines.
 */
export async function requestBookingTransfer(
  booking: Booking,
  requester: { uid: string; email: string },
  headId: string,
  reason: string,
  suggestedTarget?: { uid: string; email: string },
): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, "bookings", booking.id), {
    transferRequest: {
      requestedBy: requester.uid,
      requestedByEmail: requester.email,
      reason,
      status: "pending",
      createdAt: now,
      ...(suggestedTarget
        ? { suggestedTargetId: suggestedTarget.uid, suggestedTargetEmail: suggestedTarget.email }
        : {}),
    },
    updatedAt: now,
  });
  await createNotification({
    recipientId: headId,
    type: "transfer_requested",
    bookingId: booking.id,
    title: "Transfer request",
    message: `${requester.email} requested to transfer a session with ${booking.userEmail}: ${reason}`,
  });
}

/**
 * Head approving a transfer request. Notifies the original requester FIRST,
 * while they're still `counsellorId` (a party to the booking) — the
 * notifications security rule's party-check needs that to still be true when
 * this write is evaluated, so it must happen before the reassignment below
 * changes counsellorId out from under them.
 */
export async function approveBookingTransfer(
  booking: Booking,
  head: { uid: string },
  target: { uid: string; email: string },
): Promise<void> {
  if (!booking.transferRequest) return;
  await createNotification({
    recipientId: booking.transferRequest.requestedBy,
    type: "booking_transferred",
    bookingId: booking.id,
    title: "Transfer approved",
    message: `Your transfer request for ${booking.userEmail}'s session was approved — reassigned to ${target.email}`,
  });
  await transferBooking(booking, target, booking.counsellorId);
  await updateDoc(doc(db, "bookings", booking.id), {
    "transferRequest.status": "approved",
    "transferRequest.decidedBy": head.uid,
    updatedAt: Date.now(),
  });
}

export async function declineBookingTransfer(
  booking: Booking,
  head: { uid: string },
  note?: string,
): Promise<void> {
  if (!booking.transferRequest) return;
  await updateDoc(doc(db, "bookings", booking.id), {
    "transferRequest.status": "declined",
    "transferRequest.decidedBy": head.uid,
    ...(note ? { "transferRequest.decisionNote": note } : {}),
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: booking.transferRequest.requestedBy,
    type: "transfer_declined",
    bookingId: booking.id,
    title: "Transfer request declined",
    message: `Your transfer request for ${booking.userEmail}'s session was declined${note ? `: ${note}` : ""}`,
  });
}

/**
 * Called when a counsellor cancels a booking that was transferred TO them.
 * Re-notifies the campus Head so they can reassign it to someone else.
 */
export async function notifyHeadTransferSessionCancelled(
  booking: Booking,
  headId: string,
  cancellerEmail: string,
  reason: string,
): Promise<void> {
  await createNotification({
    recipientId: headId,
    type: "transfer_requested",
    bookingId: booking.id,
    title: "Transferred session cancelled",
    message: `${cancellerEmail} cancelled the transferred session with ${booking.userEmail}: "${reason}". Please reassign to another counsellor.`,
  });
}

export async function listPendingTransferRequestsForCampus(campusId: string): Promise<Booking[]> {
  const q = query(bookingsCollection, where("transferRequest.status", "==", "pending"));
  const [snapshot, staff] = await Promise.all([getDocs(q), listBookableProfiles()]);
  // Older bookings predate campusId being stamped on every booking — fall back
  // to the requesting counsellor's current campus so those don't silently
  // disappear from the Head's queue.
  const campusByCounsellorId = new Map(staff.map((p) => [p.uid, p.campusId]));
  return snapshot.docs
    .map((d) => toBooking(d.id, d.data()))
    .filter((b) => (b.campusId ?? campusByCounsellorId.get(b.counsellorId)) === campusId)
    .sort((a, b) => (b.transferRequest?.createdAt ?? 0) - (a.transferRequest?.createdAt ?? 0));
}

export interface CounsellorReview {
  rating: number;
  reviewText: string;
}

// A stranger's client can't read another counsellor's booking history directly
// (see firestore.rules) — this goes through the getCounsellorReviews Cloud
// Function instead, which hands back only the rating/review text, nothing
// that identifies who booked the session.
export async function fetchCounsellorReviews(counsellorId: string): Promise<CounsellorReview[]> {
  const callable = httpsCallable<{ counsellorId: string }, { reviews: CounsellorReview[] }>(
    functions,
    "getCounsellorReviews",
  );
  const result = await callable({ counsellorId });
  return result.data.reviews;
}

export async function listCompletedBookings(): Promise<Booking[]> {
  const q = query(bookingsCollection, where("status", "==", "completed"));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => toBooking(d.id, d.data()))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function rateCounsellor(bookingId: string, rating: number, reviewText?: string): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, "bookings", bookingId), {
    userRatingOfCounsellor: rating,
    ...(reviewText ? { userReviewText: reviewText } : {}),
    ratedAt: now,
    updatedAt: now,
  });
}

export async function rateUser(bookingId: string, rating: number, note?: string): Promise<void> {
  await updateDoc(doc(db, "bookings", bookingId), {
    counsellorRatingOfUser: rating,
    ...(note ? { counsellorNoteOnUser: note } : {}),
    counsellorRatedAt: Date.now(),
    updatedAt: Date.now(),
  });
}

export async function listCancelledBookings(): Promise<Booking[]> {
  const q = query(bookingsCollection, where("status", "==", "cancelled"));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => toBooking(d.id, d.data()))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * @param heldMinutes How long the session actually took, as entered by the
 *   counsellor. It replaces the 90-minute booking default so reports and
 *   exports reflect what really happened.
 */
export async function closeBooking(booking: Booking, outcome: BookingOutcome, heldMinutes?: number): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "completed",
    outcome,
    ...(heldMinutes !== undefined ? { durationMinutes: heldMinutes } : {}),
    updatedAt: Date.now(),
  });
  if (outcome === "completed") {
    await createNotification({
      recipientId: booking.userId,
      type: "booking_completed",
      bookingId: booking.id,
      title: "Session completed",
      message: `Your session with ${booking.counsellorEmail} is complete`,
    });
  }
}

/**
 * @param headId The counsellor's own campus Head, if known — also notified
 *   that this counsellor missed a session, and why. Omitted when the viewer
 *   closing it out IS the head (nothing to tell themselves) or no head could
 *   be resolved for the campus.
 */
export async function closeMissedSession(booking: Booking, reason: string, headId?: string): Promise<void> {
  await updateDoc(doc(db, "bookings", booking.id), {
    status: "completed",
    outcome: "missed",
    missedReason: reason,
    updatedAt: Date.now(),
  });
  await createNotification({
    recipientId: booking.userId,
    type: "booking_missed",
    bookingId: booking.id,
    title: "Session not held",
    message: `Your scheduled session with ${booking.counsellorEmail} did not take place: ${reason}`,
  });
  if (headId) {
    await createNotification({
      recipientId: headId,
      type: "booking_missed",
      bookingId: booking.id,
      title: "Counsellor missed a session",
      message: `${booking.counsellorEmail} marked their session with ${booking.userEmail} as missed: ${reason}`,
    });
  }
}

/**
 * Head offering the student a make-up session after reviewing a missed
 * booking's reason. The student answers via respondToCompensationOffer below;
 * once accepted, the Head schedules the actual new session with
 * scheduleCompensationSession.
 */
export async function offerCompensationSession(
  booking: Booking,
  head: { uid: string; email: string },
): Promise<void> {
  const now = Date.now();
  await updateDoc(doc(db, "bookings", booking.id), {
    compensationOffer: {
      offeredBy: head.uid,
      offeredByEmail: head.email,
      status: "pending",
      createdAt: now,
    },
    updatedAt: now,
  });
  await createNotification({
    recipientId: booking.userId,
    type: "compensation_offered",
    bookingId: booking.id,
    title: "Compensation session offered",
    message: `Your missed session with ${booking.counsellorEmail} can be made up — accept or decline the compensation session offer.`,
  });
}

/** The student's answer to a compensation offer, reported back to the Head who sent it. */
export async function respondToCompensationOffer(booking: Booking, accept: boolean): Promise<void> {
  if (!booking.compensationOffer) return;
  const now = Date.now();
  await updateDoc(doc(db, "bookings", booking.id), {
    "compensationOffer.status": accept ? "accepted" : "declined",
    "compensationOffer.decidedAt": now,
    updatedAt: now,
  });
  await createNotification({
    recipientId: booking.compensationOffer.offeredBy,
    type: accept ? "compensation_accepted" : "compensation_declined",
    bookingId: booking.id,
    title: accept ? "Compensation session accepted" : "Compensation session declined",
    message: `${booking.userEmail} ${accept ? "accepted" : "declined"} the compensation session offer for their missed session with ${booking.counsellorEmail}.`,
  });
}

/**
 * A "scheduled" booking whose booked end time (scheduledAt + duration) has
 * already passed with no closing action taken yet. This is the "needs a
 * wrap-up" signal — it triggers the counsellor's reminder and lets the student
 * book again — but it does NOT mean the session is missed: the counsellor can
 * still close it for CLOSE_WINDOW_MS after the start (see isCloseWindowExpired,
 * which is what decides "missed"). Also covers a Crisis SOS booking (status
 * stays "accepted", never "scheduled") that's been open longer than
 * EMERGENCY_REVIEW_GRACE_MS with nobody closing it out.
 */
export function isSessionEndedPending(booking: Booking): boolean {
  if (booking.isEmergency && booking.status === "accepted") {
    return booking.scheduledAt !== undefined && Date.now() >= booking.scheduledAt + EMERGENCY_REVIEW_GRACE_MS;
  }
  return (
    booking.status === "scheduled" &&
    booking.scheduledAt !== undefined &&
    Date.now() >= booking.scheduledAt + booking.durationMinutes * 60000
  );
}

/**
 * True once the 24-hour closing window (CLOSE_WINDOW_MS, counted from the
 * session's start — for a Crisis SOS, from when it was accepted) has run out
 * with nobody closing the session. This — not isSessionEndedPending, which
 * only means "the scheduled time has passed" — is what moves a session to the
 * counsellor's Missed/incomplete list and swaps the close buttons for the
 * "what happened?" prompt.
 */
export function isCloseWindowExpired(booking: Booking): boolean {
  if (booking.scheduledAt === undefined) return false;
  const closable = booking.status === "scheduled" || (booking.isEmergency === true && booking.status === "accepted");
  return closable && Date.now() >= booking.scheduledAt + CLOSE_WINDOW_MS;
}

/**
 * One-time reminder to the counsellor themselves that a session needs to be
 * marked. Does not change status/outcome — the booking stays "scheduled"
 * until the counsellor actually writes a reason via closeMissedSession.
 *
 * Uses a transaction (rather than a plain read-then-write) because this gets
 * called from refresh(), which can run more than once in quick succession
 * (e.g. React StrictMode's double-invoked effects) — a transaction guarantees
 * only one of those concurrent calls actually flips missedNotified and sends
 * the notification, instead of both racing past the same stale flag value.
 *
 * @param headId The counsellor's own campus Head, if known — also told the
 *   session is overdue and unmarked, same as the counsellor.
 */
export async function flagMissedSessionPending(booking: Booking, headId?: string): Promise<void> {
  const bookingRef = doc(db, "bookings", booking.id);
  const shouldNotify = await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(bookingRef);
    if (!snap.exists() || snap.data().missedNotified) return false;
    transaction.update(bookingRef, { missedNotified: true });
    return true;
  });
  if (!shouldNotify) return;
  await createNotification({
    recipientId: booking.counsellorId,
    type: "session_needs_review",
    bookingId: booking.id,
    title: "Session needs review",
    message: `Your session with ${booking.userEmail} was scheduled to end and hasn't been marked yet — let us know what happened.`,
  });
  if (headId) {
    await createNotification({
      recipientId: headId,
      type: "session_needs_review",
      bookingId: booking.id,
      title: "Counsellor session needs review",
      message: `${booking.counsellorEmail}'s session with ${booking.userEmail} was scheduled to end and hasn't been marked yet.`,
    });
  }
}

export async function createFollowUpBooking(
  original: Booking,
  intake: BookingIntake,
  scheduledAt: number,
  counsellor?: { uid: string; email: string },
): Promise<string> {
  const now = Date.now();
  const chosenCounsellor = counsellor ?? { uid: original.counsellorId, email: original.counsellorEmail };
  const docRef = await addDoc(bookingsCollection, {
    userId: original.userId,
    userEmail: original.userEmail,
    counsellorId: chosenCounsellor.uid,
    counsellorEmail: chosenCounsellor.email,
    status: "scheduled",
    scheduledAt,
    durationMinutes: SESSION_DURATION_MINUTES,
    followUpOfBookingId: original.id,
    campusId: original.campusId,
    createdAt: now,
    updatedAt: now,
  });
  const { username, occupation, whatsappNumber, issue } = intake;
  await setDoc(intakeDocRef(docRef.id), { username, occupation, whatsappNumber, issue });
  await createNotification({
    recipientId: original.userId,
    type: "followup_scheduled",
    bookingId: docRef.id,
    title: "Follow-up session scheduled",
    message: `A follow-up session with ${chosenCounsellor.email} is scheduled for ${new Date(scheduledAt).toLocaleString()}`,
  });
  return docRef.id;
}

/**
 * Head-initiated make-up session after a student accepts a compensation
 * offer (see offerCompensationSession/respondToCompensationOffer below) — a
 * thin wrapper around createFollowUpBooking that also stamps the new
 * booking's id back onto the original missed booking's compensationOffer, so
 * the UI knows not to show the scheduling controls again.
 */
export async function scheduleCompensationSession(
  original: Booking,
  intake: BookingIntake,
  counsellor: { uid: string; email: string },
  scheduledAt: number,
): Promise<string> {
  const newBookingId = await createFollowUpBooking(original, intake, scheduledAt, counsellor);
  await updateDoc(doc(db, "bookings", original.id), {
    "compensationOffer.compensationBookingId": newBookingId,
    updatedAt: Date.now(),
  });
  return newBookingId;
}

/**
 * Applies a client merge/rename (see planClientMerge): moves the listed bookings
 * under one client id and name, in atomic batches, then updates the name kept in
 * each booking's private intake (shown as the chat title). Each booking keeps its
 * previous client id in `mergedFromUserId`. Only the counsellor's own bookings are
 * passed in, which is also what the Firestore rules allow them to update.
 */
export async function applyClientMerge(plan: ClientMergePlan, name: string): Promise<number> {
  const BATCH_SIZE = 400;
  for (let i = 0; i < plan.bookingUpdates.length; i += BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const u of plan.bookingUpdates.slice(i, i + BATCH_SIZE)) {
      batch.update(doc(db, "bookings", u.id), {
        userId: u.userId,
        userEmail: u.userEmail,
        ...(u.mergedFromUserId ? { mergedFromUserId: u.mergedFromUserId } : {}),
      });
    }
    await batch.commit();
  }
  await Promise.all(plan.bookingUpdates.map((u) => setDoc(intakeDocRef(u.id), { username: name }, { merge: true })));
  return plan.bookingUpdates.length;
}

/** A session for this client at this exact date and time is already on record. */
export class DuplicateSessionError extends Error {
  constructor(clientName: string, scheduledAt: number) {
    super(`A session with ${clientName} on ${formatDateTimeDMY(scheduledAt)} is already on record, so it wasn't added again.`);
    this.name = "DuplicateSessionError";
  }
}

/** Of the sessions a counsellor already has at one exact start time, is any of
    them this client's? Cancelled/rejected ones don't count. */
export function hasSessionForClient(
  sameTimeBookings: Booking[],
  client: { userId: string; label: string },
): boolean {
  const label = client.label.trim().toLowerCase();
  return sameTimeBookings.some(
    (b) =>
      b.status !== "cancelled" &&
      b.status !== "rejected" &&
      (b.userId === client.userId || b.userEmail.trim().toLowerCase() === label),
  );
}

/**
 * Refuses a second session for the same client at the same date and time with
 * the same counsellor (cancelled/rejected ones don't count). The client is
 * matched by id, or by name when there's no contact to build an id from —
 * a client entered by name alone gets a fresh random id every time. Matches by
 * client rather than blocking the whole slot on purpose: an imported date with
 * no time defaults to 12:00 PM, so several different clients legitimately share
 * that start time.
 */
export async function assertNoDuplicateSession(
  counsellorId: string,
  scheduledAt: number,
  client: { userId: string; label: string },
): Promise<void> {
  const snapshot = await getDocs(
    query(bookingsCollection, where("counsellorId", "==", counsellorId), where("scheduledAt", "==", scheduledAt)),
  );
  if (hasSessionForClient(snapshot.docs.map((d) => toBooking(d.id, d.data())), client)) {
    throw new DuplicateSessionError(client.label, scheduledAt);
  }
}

/**
 * Imports one row from an offline (in-person) session log directly as a
 * completed booking — skips the pending/accepted/scheduled state machine and
 * skips notifications entirely, since this is a historical record, not a live
 * event. Sequential addDoc then setDoc (not writeBatch): a security rule's
 * get() on the parent booking must see it as already committed when the
 * private/details write is evaluated, which sequential awaited writes
 * guarantee and a batch does not.
 */
export async function importOfflineSession(
  counsellor: { uid: string; email: string; campusId?: string },
  row: OfflineSessionRow,
): Promise<string> {
  const userId = row.clientUserId ?? syntheticClientId(row.clientEmail, row.whatsappNumber);
  const userEmail = row.clientUserEmail ?? clientDisplayLabel(row.clientName, row.whatsappNumber);

  await assertNoDuplicateSession(counsellor.uid, row.scheduledAt, { userId, label: userEmail });

  const docRef = await addDoc(bookingsCollection, {
    userId,
    userEmail,
    counsellorId: counsellor.uid,
    counsellorEmail: counsellor.email,
    // Every other booking gets this stamped server-side by the createBooking
    // Cloud Function — this is the one write path that doesn't go through
    // it, so it has to be set explicitly here, or campus-scoped analytics
    // (Team Management, Head Home) silently drop these sessions.
    ...(counsellor.campusId ? { campusId: counsellor.campusId } : {}),
    status: "completed",
    outcome: "completed",
    sessionMode: "offline",
    scheduledAt: row.scheduledAt,
    durationMinutes: row.durationMinutes,
    createdAt: row.scheduledAt,
    updatedAt: row.scheduledAt,
    ...(row.userRating !== undefined ? { userRatingOfCounsellor: row.userRating } : {}),
    ...(row.counsellorRating !== undefined ? { counsellorRatingOfUser: row.counsellorRating } : {}),
    ...(row.counsellorNote ? { counsellorNoteOnUser: row.counsellorNote } : {}),
  });

  await setDoc(intakeDocRef(docRef.id), {
    username: row.clientName,
    occupation: row.occupation,
    whatsappNumber: row.whatsappNumber,
    issue: row.issue,
    ...(row.summary ? { summary: row.summary } : {}),
  });

  return docRef.id;
}

/**
 * Follow-up for an offline-logged session. Same shape as createFollowUpBooking,
 * but the client has no real account (synthetic offline: userId), so there is
 * nobody to notify - it just lands as a scheduled booking for the counsellor.
 */
export async function createOfflineFollowUp(
  counsellor: { uid: string; email: string; campusId?: string },
  row: OfflineSessionRow,
  originalBookingId: string,
  scheduledAt: number,
): Promise<string> {
  const now = Date.now();
  const userId = row.clientUserId ?? syntheticClientId(row.clientEmail, row.whatsappNumber);
  const userEmail = row.clientUserEmail ?? clientDisplayLabel(row.clientName, row.whatsappNumber);
  await assertNoDuplicateSession(counsellor.uid, scheduledAt, { userId, label: userEmail });
  const docRef = await addDoc(bookingsCollection, {
    userId,
    userEmail,
    counsellorId: counsellor.uid,
    counsellorEmail: counsellor.email,
    ...(counsellor.campusId ? { campusId: counsellor.campusId } : {}),
    status: "scheduled",
    sessionMode: "offline",
    scheduledAt,
    durationMinutes: SESSION_DURATION_MINUTES,
    followUpOfBookingId: originalBookingId,
    createdAt: now,
    updatedAt: now,
  });
  await setDoc(intakeDocRef(docRef.id), {
    username: row.clientName,
    occupation: row.occupation,
    whatsappNumber: row.whatsappNumber,
    issue: row.issue,
  });
  return docRef.id;
}
