import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { useAcademicYear } from "../../hooks/useAcademicYear";
import { getUserProfile } from "../../services/firebase/firestore";
import { subscribeToNotifications } from "../../services/firebase/notifications";
import {
  listBookingsForCounsellor,
  listBookableProfiles,
  acceptProposedSlot,
  claimEmergencyBooking,
  rejectBooking,
  scheduleBooking,
  requestReschedule,
  acceptRescheduleProposal,
  cancelBooking,
  requestBookingTransfer,
  transferBooking,
  saveSessionSummary,
  shareSessionSummary,
  closeBooking,
  closeMissedSession,
  createFollowUpBooking,
  offerCompensationSession,
  scheduleCompensationSession,
  flagMissedSessionPending,
  getBookingIntake,
  isSessionEndedPending,
  isCloseWindowExpired,
  rateUser,
  getFollowUpHistory,
  notifyHeadTransferSessionCancelled,
  suggestSsiTest,
  applyClientMerge,
} from "../../services/firebase/bookings";
import { createSeriousCase, getSeriousCaseForBooking } from "../../services/firebase/seriousCases";
import type { Booking } from "../../types/booking";
import type { UserProfile } from "../../types/user";
import type { SeriousCase } from "../../types/seriousCase";
import { Button } from "../../components/common/Button";
import { Select } from "../../components/common/Select";
import { RequestCard } from "../../components/booking/RequestCard";
import { RequestDetailModal } from "../../components/booking/RequestDetailModal";
import { SessionHistoryModal } from "../../components/booking/SessionHistoryModal";
import { ClientSessionsView } from "../../components/booking/ClientSessionsView";
import { groupSessionsByClient, listExistingClients, planClientMerge } from "../../utils/clientSessions";
import { EditClientModal } from "../../components/booking/EditClientModal";
import "./BookingRequestsSection.css";

const AddSessionModal = lazy(() =>
  import("../../components/booking/AddSessionModal").then((m) => ({ default: m.AddSessionModal })),
);
const ImportSessionsModal = lazy(() =>
  import("../../components/booking/ImportSessionsModal").then((m) => ({ default: m.ImportSessionsModal })),
);

type Tab = "new" | "upcoming" | "completed" | "cancelled" | "missed";

// Only New Requests and Upcoming Sessions show a live count in the tab —
// those are the two that need regular attention; the rest are history.
const TABS: { id: Tab; label: string; showCount: boolean }[] = [
  { id: "new", label: "New Requests", showCount: true },
  { id: "upcoming", label: "Upcoming Sessions", showCount: true },
  { id: "completed", label: "Completed", showCount: false },
  { id: "cancelled", label: "Cancelled", showCount: false },
  { id: "missed", label: "Missed Sessions", showCount: false },
];

const NEW_STATUSES = ["pending"];
const UPCOMING_STATUSES = ["accepted", "scheduled"];
const COMPLETED_STATUSES = ["completed"];
const CANCELLED_STATUSES = ["cancelled", "rejected"];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
function yearsWithData(bookings: Booking[], dateOf: (b: Booking) => Date): number[] {
  return Array.from(new Set(bookings.map((b) => dateOf(b).getFullYear()))).sort((a, b) => b - a);
}

// The date a completed/cancelled/rejected booking is filtered by — its
// scheduled session time when it has one, otherwise when it last changed
// (rejected bookings never got a scheduledAt at all).
function completedDate(b: Booking): Date {
  return new Date(b.scheduledAt ?? b.updatedAt);
}

interface HistoryState {
  clientEmail: string;
  history: { scheduledAt?: number; summary?: string }[];
  loading: boolean;
}

interface BookingRequestsSectionProps {
  importOpen?: boolean;
  onImportClose?: () => void;
  addSessionOpen?: boolean;
  onAddSessionClose?: () => void;
  initialSelectedId?: string;
  /** Booking id to auto-open the chat tab for — set when the viewer got here
   *  by tapping a "chat_message" notification. */
  autoOpenChatBookingId?: string;
  /** Fired once the targeted request has actually opened with the chat
   *  auto-opened. The dashboard drops its id on this so that reopening the
   *  SAME booking later (a plain "view details" click) doesn't pop the chat
   *  open again — without this, the target id never clears and the chat
   *  auto-opens every single time that booking is revisited. */
  onChatAutoOpenConsumed?: () => void;
  /** Tells the dashboard whether a client's profile is open, so it can hide the
   *  page-level Add Session / Import Sessions buttons while one is. */
  onClientProfileChange?: (open: boolean) => void;
}

export function BookingRequestsSection({
  importOpen = false,
  onImportClose,
  addSessionOpen = false,
  onAddSessionClose,
  initialSelectedId,
  autoOpenChatBookingId,
  onChatAutoOpenConsumed,
  onClientProfileChange,
}: BookingRequestsSectionProps) {
  const { currentUser, profile } = useAuth();
  const { includes: inAcademicYear } = useAcademicYear();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [userNames, setUserNames] = useState<Map<string, string>>(new Map());
  const [userPhotos, setUserPhotos] = useState<Map<string, string>>(new Map());
  const [userProfiles, setUserProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [transferCandidates, setTransferCandidates] = useState<UserProfile[]>([]);
  const [compensationCandidates, setCompensationCandidates] = useState<UserProfile[]>([]);
  const [campusHead, setCampusHead] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<Tab>("new");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [seriousCase, setSeriousCase] = useState<SeriousCase | null>(null);
  const [historyState, setHistoryState] = useState<HistoryState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [completedFilterMonth, setCompletedFilterMonth] = useState(0);
  const [completedFilterYear, setCompletedFilterYear] = useState(0);
  const [completedClientId, setCompletedClientId] = useState<string | null>(null);
  // Client profile actions: "Edit" (rename / merge duplicates) and "+ Add Session".
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [addSessionClientId, setAddSessionClientId] = useState<string | null>(null);

  // While a client's profile is open, the page header's Add Session / Import
  // Sessions don't apply (the profile has its own "+ Add Session") — hide them.
  const clientProfileOpen = activeTab === "completed" && completedClientId !== null;
  useEffect(() => {
    onClientProfileChange?.(clientProfileOpen);
    return () => onClientProfileChange?.(false);
  }, [clientProfileOpen, onClientProfileChange]);
  const [cancelledFilterMonth, setCancelledFilterMonth] = useState(0);
  const [cancelledFilterYear, setCancelledFilterYear] = useState(0);
  const [missedFilterMonth, setMissedFilterMonth] = useState(0);
  const [missedFilterYear, setMissedFilterYear] = useState(0);

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  // Once the request a "chat_message" notification pointed at has actually
  // been selected (and, on this same render, mounted with autoOpenChat=true
  // below), tell the dashboard to drop its target immediately — otherwise it
  // never clears and the chat auto-opens again on every later visit to this
  // same booking, even a plain "view details" click.
  useEffect(() => {
    if (autoOpenChatBookingId && selectedId === autoOpenChatBookingId) {
      onChatAutoOpenConsumed?.();
    }
  }, [selectedId, autoOpenChatBookingId, onChatAutoOpenConsumed]);

  useEffect(() => {
    if (!selectedId) {
      setSeriousCase(null);
      return;
    }
    let active = true;
    getSeriousCaseForBooking(selectedId)
      .then((c) => {
        if (active) setSeriousCase(c);
      })
      .catch((err) => console.error("Failed to load serious case status", err));
    return () => {
      active = false;
    };
  }, [selectedId]);

  async function refresh() {
    if (!currentUser) return;
    try {
      const [myBookings, allBookable] = await Promise.all([
        listBookingsForCounsellor(currentUser.uid),
        listBookableProfiles(),
      ]);
      setBookings(myBookings);

      // Resolve each student's own display name (if they've set one) so the
      // list can show that instead of their email — offline-imported "clients"
      // have a synthetic id and no real profile, so they're skipped.
      const uniqueUserIds = [...new Set(myBookings.map((b) => b.userId))].filter(
        (id) => !id.startsWith("offline:"),
      );
      const profiles = await Promise.all(uniqueUserIds.map((id) => getUserProfile(id)));
      const nameMap = new Map<string, string>();
      const photoMap = new Map<string, string>();
      const profileMap = new Map<string, UserProfile>();
      uniqueUserIds.forEach((id, i) => {
        const name = profiles[i]?.displayName?.trim();
        if (name) nameMap.set(id, name);
        const photoURL = profiles[i]?.photoURL;
        if (photoURL) photoMap.set(id, photoURL);
        const studentProfile = profiles[i];
        if (studentProfile) profileMap.set(id, studentProfile);
      });
      // A student who never set a display name (signup doesn't ask for one) still
      // gave a name when booking — it's kept in the booking's private intake. Use
      // that before falling back to showing their email. Read once per student and
      // remembered, so refreshing doesn't re-read it.
      await Promise.all(
        uniqueUserIds
          .filter((id) => !nameMap.has(id))
          .map(async (id) => {
            let name = intakeNames.current.get(id);
            if (name === undefined) {
              const latest = myBookings
                .filter((b) => b.userId === id)
                .sort((a, b) => b.createdAt - a.createdAt)[0];
              const intake = latest ? await getBookingIntake(latest.id).catch(() => null) : null;
              name = intake?.username?.trim() ?? "";
              intakeNames.current.set(id, name);
            }
            if (name) nameMap.set(id, name);
          }),
      );
      setUserNames(nameMap);
      setUserPhotos(photoMap);
      setUserProfiles(profileMap);

      setTransferCandidates(allBookable.filter((p) => p.uid !== currentUser.uid));
      setCompensationCandidates(
        allBookable.filter((p) => p.uid !== currentUser.uid && p.campusId === profile?.campusId),
      );
      const head =
        allBookable.find((p) => p.role === "head" && p.campusId === profile?.campusId && p.uid !== currentUser.uid) ??
        null;
      setCampusHead(head);
      setLoadError(null);

      const newlyPending = myBookings.filter((b) => isSessionEndedPending(b) && !b.missedNotified);
      if (newlyPending.length > 0) {
        await Promise.all(newlyPending.map((b) => flagMissedSessionPending(b, head?.uid)));
        setBookings((prev) =>
          prev.map((b) => (newlyPending.some((p) => p.id === b.id) ? { ...b, missedNotified: true } : b)),
        );
      }
    } catch (err) {
      console.error("Failed to load booking requests:", err);
      setLoadError("Couldn't load booking requests. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, profile?.campusId]);

  // Same reasoning as BookingSection.tsx (the student's side): the list above
  // is a one-off fetch, so a student cancelling/rescheduling on their own
  // device would otherwise leave this tab showing stale data until reloaded.
  // Notifications are already a live stream, and every such action sends
  // this counsellor one, so re-fetching whenever a new one arrives keeps this
  // list current without a realtime listener of its own.
  const seenNotificationIds = useRef<Set<string> | null>(null);
  // Names students gave when booking, by user id — a fallback for those with no display name.
  const intakeNames = useRef(new Map<string, string>());
  useEffect(() => {
    if (!currentUser) return;
    return subscribeToNotifications(currentUser.uid, (list) => {
      const ids = new Set(list.map((n) => n.id));
      if (seenNotificationIds.current === null) {
        seenNotificationIds.current = ids;
        return;
      }
      const hasNew = list.some((n) => !seenNotificationIds.current!.has(n.id));
      seenNotificationIds.current = ids;
      if (hasNew) refresh();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  async function handleViewSummary(booking: Booking) {
    setHistoryState({ clientEmail: booking.userEmail, history: [], loading: true });
    const history = await getFollowUpHistory(booking.id);
    setHistoryState({ clientEmail: booking.userEmail, history, loading: false });
  }

  if (loading) return null;

  if (loadError) {
    return (
      <div className="booking-requests-section">
        <p>{loadError}</p>
        <Button type="button" variant="outlined" onClick={() => refresh()}>
          Retry
        </Button>
      </div>
    );
  }

  // A Crisis SOS, once accepted, is never auto-aged out of Upcoming into
  // Missed Sessions the way an overdue scheduled booking is — it stays
  // visible and actionable here for as long as it takes, until the
  // counsellor/head who accepted it closes it out themselves (the same
  // "Close & Complete Session" action that's always been available for it,
  // just now easy to find instead of silently falling into Missed Sessions
  // after the 2h review-grace window).
  // (Within the 24-hour closing window — after that it's incomplete like any session.)
  const isOpenCrisisSos = (b: Booking) =>
    b.status === "accepted" && b.isEmergency === true && !isCloseWindowExpired(b);
  const newRequests = bookings.filter((b) => NEW_STATUSES.includes(b.status));
  const upcoming = bookings.filter(
    (b) => UPCOMING_STATUSES.includes(b.status) && !isCloseWindowExpired(b) && !isOpenCrisisSos(b),
  );
  const upcomingCrisisSos = bookings.filter(isOpenCrisisSos);
  // Keep live requests/upcoming sessions visible for operational follow-up;
  // history tabs follow the academic year selected in the dashboard header.
  const completed = bookings.filter((b) =>
    COMPLETED_STATUSES.includes(b.status) && b.outcome !== "missed" &&
    inAcademicYear(completedDate(b).getTime(), profile?.campusId, b.collegeId),
  );
  const cancelled = bookings.filter((b) =>
    CANCELLED_STATUSES.includes(b.status) &&
    inAcademicYear(completedDate(b).getTime(), profile?.campusId, b.collegeId),
  );
  const missed = bookings.filter(
    (b) => (b.status === "completed" && b.outcome === "missed") || isCloseWindowExpired(b),
  ).filter((b) => inAcademicYear(completedDate(b).getTime(), profile?.campusId, b.collegeId));
  const upcomingFollowUps = upcoming.filter((b) => b.followUpOfBookingId);
  const upcomingNewSessions = upcoming.filter((b) => !b.followUpOfBookingId);
  const filteredCompleted = completed.filter((b) => {
    if (!completedFilterMonth && !completedFilterYear) return true;
    const d = completedDate(b);
    if (completedFilterMonth && d.getMonth() + 1 !== completedFilterMonth) return false;
    if (completedFilterYear && d.getFullYear() !== completedFilterYear) return false;
    return true;
  });
  const completedFiltersActive = completedFilterMonth !== 0 || completedFilterYear !== 0;
  // One row per client; every count shown in the Completed tab is derived
  // from the filtered sessions, so it follows the Month/Year filters.
  const completedClients = groupSessionsByClient(filteredCompleted, completedDate);
  const completedPeriodLabel =
    `${completedFilterMonth ? MONTHS[completedFilterMonth - 1] : "All Months"}${completedFilterYear ? ` ${completedFilterYear}` : ""}`;
  const completedYears = yearsWithData(completed, completedDate);
  const filteredCancelled = cancelled.filter((b) => {
    if (!cancelledFilterMonth && !cancelledFilterYear) return true;
    const d = completedDate(b);
    if (cancelledFilterMonth && d.getMonth() + 1 !== cancelledFilterMonth) return false;
    if (cancelledFilterYear && d.getFullYear() !== cancelledFilterYear) return false;
    return true;
  });
  const cancelledFiltersActive = cancelledFilterMonth !== 0 || cancelledFilterYear !== 0;
  const cancelledYears = yearsWithData(cancelled, completedDate);
  const filteredMissed = missed.filter((b) => {
    if (!missedFilterMonth && !missedFilterYear) return true;
    const d = completedDate(b);
    if (missedFilterMonth && d.getMonth() + 1 !== missedFilterMonth) return false;
    if (missedFilterYear && d.getFullYear() !== missedFilterYear) return false;
    return true;
  });
  const missedFiltersActive = missedFilterMonth !== 0 || missedFilterYear !== 0;
  const missedYears = yearsWithData(missed, completedDate);

  const tabCounts: Record<Tab, number> = {
    new: newRequests.length,
    upcoming: upcoming.length + upcomingCrisisSos.length,
    completed: completed.length,
    cancelled: cancelled.length,
    missed: missed.length,
  };

  // Looked up from the full, unfiltered list so the modal stays open and correct
  // even if the booking's status change moves it into a different tab bucket.
  const selectedBooking = bookings.find((b) => b.id === selectedId) ?? null;

  const existingClients = listExistingClients(bookings, userNames, userPhotos);
  const editingClient = editingClientId ? (existingClients.find((c) => c.userId === editingClientId) ?? null) : null;
  const addSessionClient = addSessionClientId
    ? (existingClients.find((c) => c.userId === addSessionClientId) ?? null)
    : null;
  const showViewSummary =
    !!selectedBooking?.followUpOfBookingId && UPCOMING_STATUSES.includes(selectedBooking.status);

  return (
    <div className="booking-requests-section">
      <div className="booking-requests-section__header">
        <div className="booking-requests-section__tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`booking-requests-section__tab ${activeTab === tab.id ? "booking-requests-section__tab--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}{tab.showCount ? ` (${tabCounts[tab.id]})` : ""}
            </button>
          ))}
        </div>
      </div>

      {activeTab === "new" &&
        (newRequests.length === 0 ? (
          <p>No new requests.</p>
        ) : (
          newRequests.map((b) => <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />)
        ))}

      {activeTab === "upcoming" && (
        <>
          <div className="booking-requests-section__group">
            <h3 className="booking-requests-section__group-title">Follow-up Sessions</h3>
            {upcomingFollowUps.length === 0 ? (
              <p>No follow-up sessions.</p>
            ) : (
              upcomingFollowUps.map((b) => (
                <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />
              ))
            )}
          </div>
          <div className="booking-requests-section__group">
            <h3 className="booking-requests-section__group-title">New Sessions</h3>
            {upcomingNewSessions.length === 0 ? (
              <p>No new sessions.</p>
            ) : (
              upcomingNewSessions.map((b) => (
                <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />
              ))
            )}
          </div>
          <div className="booking-requests-section__group">
            <h3 className="booking-requests-section__group-title">Crisis SOS</h3>
            {upcomingCrisisSos.length === 0 ? (
              <p>No open Crisis SOS cases.</p>
            ) : (
              upcomingCrisisSos.map((b) => (
                <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />
              ))
            )}
          </div>
        </>
      )}

      {activeTab === "completed" && (
        <>
          {completed.length > 0 && !completedClientId && (
            <div className="booking-requests-section__filters">
              <div className="booking-requests-section__filter-field">
                <label htmlFor="completed-filter-month">Month</label>
                <Select
                  id="completed-filter-month"
                  value={String(completedFilterMonth)}
                  onChange={(v) => setCompletedFilterMonth(Number(v))}
                >
                  <option value="0">All months</option>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={String(i + 1)}>{m}</option>
                  ))}
                </Select>
              </div>
              <div className="booking-requests-section__filter-field">
                <label htmlFor="completed-filter-year">Year</label>
                <Select
                  id="completed-filter-year"
                  value={String(completedFilterYear)}
                  onChange={(v) => setCompletedFilterYear(Number(v))}
                >
                  <option value="0">All years</option>
                  {completedYears.map((y) => (
                    <option key={y} value={String(y)}>{y}</option>
                  ))}
                </Select>
              </div>
              {completedFiltersActive && (
                <Button
                  type="button"
                  variant="outlined"
                  onClick={() => {
                    setCompletedFilterMonth(0);
                    setCompletedFilterYear(0);
                  }}
                >
                  Clear filters
                </Button>
              )}
              <span className="booking-requests-section__filter-count">
                Total Clients: {completedClients.length}
              </span>
            </div>
          )}

          {filteredCompleted.length === 0 ? (
            <p>{completed.length === 0 ? "No completed sessions yet." : "No sessions match the selected filters."}</p>
          ) : (
            <ClientSessionsView
              clients={completedClients}
              selectedUserId={completedClientId}
              onSelect={setCompletedClientId}
              periodLabel={completedPeriodLabel}
              dateOf={completedDate}
              userNames={userNames}
              userPhotos={userPhotos}
              onOpenSession={setSelectedId}
              onEditClient={(c) => setEditingClientId(c.userId)}
              onAddSession={(c) => setAddSessionClientId(c.userId)}
            />
          )}
        </>
      )}

      {activeTab === "cancelled" && (
        <>
          {cancelled.length > 0 && (
            <div className="booking-requests-section__filters">
              <div className="booking-requests-section__filter-field">
                <label htmlFor="cancelled-filter-month">Month</label>
                <Select
                  id="cancelled-filter-month"
                  value={String(cancelledFilterMonth)}
                  onChange={(v) => setCancelledFilterMonth(Number(v))}
                >
                  <option value="0">All months</option>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={String(i + 1)}>{m}</option>
                  ))}
                </Select>
              </div>
              <div className="booking-requests-section__filter-field">
                <label htmlFor="cancelled-filter-year">Year</label>
                <Select
                  id="cancelled-filter-year"
                  value={String(cancelledFilterYear)}
                  onChange={(v) => setCancelledFilterYear(Number(v))}
                >
                  <option value="0">All years</option>
                  {cancelledYears.map((y) => (
                    <option key={y} value={String(y)}>{y}</option>
                  ))}
                </Select>
              </div>
              {cancelledFiltersActive && (
                <Button
                  type="button"
                  variant="outlined"
                  onClick={() => {
                    setCancelledFilterMonth(0);
                    setCancelledFilterYear(0);
                  }}
                >
                  Clear filters
                </Button>
              )}
              <span className="booking-requests-section__filter-count">
                {filteredCancelled.length} of {cancelled.length}
              </span>
            </div>
          )}

          {filteredCancelled.length === 0 ? (
            <p>{cancelled.length === 0 ? "No cancelled or rejected requests yet." : "No sessions match the selected filters."}</p>
          ) : (
            filteredCancelled.map((b) => <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />)
          )}
        </>
      )}

      {activeTab === "missed" && (
        <>
          {missed.length > 0 && (
            <div className="booking-requests-section__filters">
              <div className="booking-requests-section__filter-field">
                <label htmlFor="missed-filter-month">Month</label>
                <Select
                  id="missed-filter-month"
                  value={String(missedFilterMonth)}
                  onChange={(v) => setMissedFilterMonth(Number(v))}
                >
                  <option value="0">All months</option>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={String(i + 1)}>{m}</option>
                  ))}
                </Select>
              </div>
              <div className="booking-requests-section__filter-field">
                <label htmlFor="missed-filter-year">Year</label>
                <Select
                  id="missed-filter-year"
                  value={String(missedFilterYear)}
                  onChange={(v) => setMissedFilterYear(Number(v))}
                >
                  <option value="0">All years</option>
                  {missedYears.map((y) => (
                    <option key={y} value={String(y)}>{y}</option>
                  ))}
                </Select>
              </div>
              {missedFiltersActive && (
                <Button
                  type="button"
                  variant="outlined"
                  onClick={() => {
                    setMissedFilterMonth(0);
                    setMissedFilterYear(0);
                  }}
                >
                  Clear filters
                </Button>
              )}
              <span className="booking-requests-section__filter-count">
                {filteredMissed.length} of {missed.length}
              </span>
            </div>
          )}

          {filteredMissed.length === 0 ? (
            <p>{missed.length === 0 ? "No missed sessions." : "No sessions match the selected filters."}</p>
          ) : (
            filteredMissed.map((b) => <RequestCard key={b.id} booking={b} displayName={userNames.get(b.userId)} photoURL={userPhotos.get(b.userId)} onClick={() => setSelectedId(b.id)} />)
          )}
        </>
      )}

      {selectedBooking && (
        <RequestDetailModal
          key={selectedBooking.id}
          booking={selectedBooking}
          studentProfile={userProfiles.get(selectedBooking.userId) ?? null}
          transferCandidates={transferCandidates}
          compensationCandidates={compensationCandidates}
          campusHead={campusHead}
          viewerRole={profile?.role === "head" ? "head" : "counsellor"}
          autoOpenChat={!!autoOpenChatBookingId && selectedBooking.id === autoOpenChatBookingId}
          seriousCase={seriousCase}
          onNotifySerious={async (note) => {
            await createSeriousCase(selectedBooking.id, note);
            const updated = await getSeriousCaseForBooking(selectedBooking.id);
            setSeriousCase(updated);
          }}
          onClose={() => setSelectedId(null)}
          onViewSummary={showViewSummary ? () => handleViewSummary(selectedBooking) : undefined}
          onSuggestSsi={async () => {
            await suggestSsiTest(selectedBooking);
            await refresh();
          }}
          onAcceptSlot={async (chosenAt, venue) => {
            await acceptProposedSlot(selectedBooking, chosenAt, venue);
            await refresh();
          }}
          onAcceptEmergency={async () => {
            if (!currentUser) return;
            await claimEmergencyBooking(selectedBooking, { uid: currentUser.uid, email: profile?.email ?? "" });
            await refresh();
          }}
          onReject={async () => {
            await rejectBooking(selectedBooking);
            await refresh();
          }}
          onSchedule={async (scheduledAt, venue) => {
            await scheduleBooking(selectedBooking, scheduledAt, venue);
            await refresh();
          }}
          onRequestReschedule={async (proposedAt, reason) => {
            await requestReschedule(selectedBooking, "counsellor", proposedAt, reason);
            await refresh();
          }}
          onAcceptReschedule={async () => {
            await acceptRescheduleProposal(selectedBooking);
            await refresh();
          }}
          onCancel={async (reason) => {
            await cancelBooking(selectedBooking, "counsellor", reason);
            // If this was a transferred session that the counsellor couldn't take,
            // re-notify the head so they can reassign it to another counsellor.
            if (selectedBooking.transferredFrom && selectedBooking.status === "pending" && campusHead) {
              await notifyHeadTransferSessionCancelled(
                selectedBooking,
                campusHead.uid,
                profile?.email ?? "",
                reason,
              );
            }
            await refresh();
          }}
          onRequestTransfer={async (reason, suggestedTarget) => {
            if (!currentUser || !campusHead) return;
            await requestBookingTransfer(
              selectedBooking,
              { uid: currentUser.uid, email: profile?.email ?? "" },
              campusHead.uid,
              reason,
              suggestedTarget ? { uid: suggestedTarget.uid, email: suggestedTarget.email } : undefined,
            );
            await refresh();
          }}
          onDirectTransfer={async (target) => {
            await transferBooking(selectedBooking, { uid: target.uid, email: target.email }, selectedBooking.counsellorId);
            await refresh();
          }}
          onSaveSummary={async (summary) => {
            await saveSessionSummary(selectedBooking.id, summary);
            await refresh();
          }}
          onShareSummary={async (summary) => {
            await shareSessionSummary(selectedBooking, summary);
            await refresh();
          }}
          onCloseComplete={async (summary, heldMinutes) => {
            await saveSessionSummary(selectedBooking.id, summary);
            await closeBooking(selectedBooking, "completed", heldMinutes);
            await refresh();
          }}
          onCloseFollowUp={async (summary, scheduledAt, heldMinutes) => {
            await saveSessionSummary(selectedBooking.id, summary);
            const intake = await getBookingIntake(selectedBooking.id);
            if (intake) {
              await createFollowUpBooking(selectedBooking, intake, scheduledAt);
            }
            await closeBooking(selectedBooking, "followup", heldMinutes);
            await refresh();
          }}
          onCloseMissed={async (reason) => {
            await closeMissedSession(selectedBooking, reason, campusHead?.uid);
            await refresh();
          }}
          onOfferCompensation={
            currentUser && profile?.role === "head"
              ? async () => {
                  await offerCompensationSession(selectedBooking, { uid: currentUser.uid, email: profile?.email ?? "" });
                  await refresh();
                }
              : undefined
          }
          onScheduleCompensation={async (counsellor, scheduledAt) => {
            const intake = await getBookingIntake(selectedBooking.id);
            if (intake) {
              await scheduleCompensationSession(selectedBooking, intake, counsellor, scheduledAt);
            }
            await refresh();
          }}
          onRateUser={async (rating, note) => {
            await rateUser(selectedBooking.id, rating, note || undefined);
            await refresh();
          }}
        />
      )}

      {historyState && (
        <SessionHistoryModal
          clientEmail={historyState.clientEmail}
          history={historyState.history}
          loading={historyState.loading}
          onClose={() => setHistoryState(null)}
        />
      )}

      {(addSessionOpen || addSessionClient) && currentUser && (
        <Suspense fallback={null}>
          <AddSessionModal
            key={addSessionClient?.userId ?? "new"}
            counsellor={{ uid: currentUser.uid, email: profile?.email ?? "", campusId: profile?.campusId }}
            existingClients={existingClients}
            initialClient={addSessionClient ?? undefined}
            onClose={() => {
              onAddSessionClose?.();
              setAddSessionClientId(null);
            }}
            onAdded={refresh}
          />
        </Suspense>
      )}

      {editingClient && (
        <EditClientModal
          clientName={editingClient.name}
          candidates={existingClients.filter((c) => !c.isAppUser && c.userId !== editingClient.userId)}
          onClose={() => setEditingClientId(null)}
          onSave={async ({ name, mergeUserIds }) => {
            // All of the counsellor's bookings for these clients move under one
            // client id and the one chosen name — not only the filtered ones.
            const plan = planClientMerge(bookings, [editingClient.userId, ...mergeUserIds], name);
            await applyClientMerge(plan, name);
            await refresh();
            setCompletedClientId(plan.canonicalUserId);
            setEditingClientId(null);
          }}
        />
      )}

      {importOpen && currentUser && (
        <Suspense fallback={null}>
          <ImportSessionsModal
            counsellor={{ uid: currentUser.uid, email: profile?.email ?? "", campusId: profile?.campusId }}
            onClose={() => onImportClose?.()}
            onImported={refresh}
          />
        </Suspense>
      )}
    </div>
  );
}
