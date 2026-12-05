import type { Booking } from "../types/booking";
import { isContactBasedClientId } from "./offlineSessionImport";

export interface ClientGroup {
  userId: string;
  /** This client's sessions, newest first. */
  sessions: Booking[];
  /** Their most recent session in the grouped set. */
  latest: Booking;
}

/** Groups sessions by client (userId), most recently seen client first. Pass
    the already-filtered list so every count stays in step with the filters. */
export function groupSessionsByClient(bookings: Booking[], dateOf: (b: Booking) => Date): ClientGroup[] {
  const byClient = new Map<string, Booking[]>();
  for (const b of bookings) {
    const list = byClient.get(b.userId);
    if (list) list.push(b);
    else byClient.set(b.userId, [b]);
  }
  return [...byClient.entries()]
    .map(([userId, list]) => {
      const sessions = [...list].sort((a, b) => dateOf(b).getTime() - dateOf(a).getTime());
      return { userId, sessions, latest: sessions[0] };
    })
    .sort((a, b) => dateOf(b.latest).getTime() - dateOf(a.latest).getTime());
}

export interface ExistingClient {
  userId: string;
  name: string;
  /** The label stored on their bookings (userEmail): the student's email for
      app students, the entered name for offline clients. Reused when a new
      session is logged for them so every code path keeps seeing the same one. */
  bookingLabel: string;
  /** True for a student with a real account (their sessions started in the
      app); false for a client who only exists through offline logging. */
  isAppUser: boolean;
  /** The student's profile photo, when they have one. */
  photoURL?: string;
  /** Completed (non-missed) sessions with this counsellor so far. */
  sessionCount: number;
  /** Their most recent booking — its intake supplies the saved contact details. */
  latestBookingId: string;
}

/** The counsellor's existing clients, for Add Session's suggestions: offline
    clients, plus app students they have already held a session with.
    `userNames` / `userPhotos` supply a student's own display name (falls back
    to email) and profile photo. */
export function listExistingClients(
  bookings: Booking[],
  userNames: Map<string, string>,
  userPhotos: Map<string, string>,
): ExistingClient[] {
  const byClient = new Map<string, Booking[]>();
  for (const b of bookings) {
    const list = byClient.get(b.userId);
    if (list) list.push(b);
    else byClient.set(b.userId, [b]);
  }
  const clients: ExistingClient[] = [];
  for (const [userId, list] of byClient) {
    const isAppUser = !userId.startsWith("offline:");
    const sessionCount = list.filter((b) => b.status === "completed" && b.outcome !== "missed").length;
    // An app student only counts as a client once a session has actually happened.
    if (isAppUser && sessionCount === 0) continue;
    const latest = list.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    clients.push({
      userId,
      name: userNames.get(userId)?.trim() || latest.userEmail,
      bookingLabel: latest.userEmail,
      isAppUser,
      photoURL: userPhotos.get(userId),
      sessionCount,
      latestBookingId: latest.id,
    });
  }
  return clients.sort((a, b) => a.name.localeCompare(b.name));
}

/** Case- and spacing-insensitive form of a client's name, for spotting likely duplicates. */
export function normalizeClientName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface ClientMergePlan {
  /** The one client id every merged session ends up under. */
  canonicalUserId: string;
  bookingUpdates: { id: string; userId: string; userEmail: string; mergedFromUserId?: string }[];
}

/**
 * Plans merging offline clients into one: every booking of the listed clients
 * moves under a single id and takes the one chosen name. `clientIds[0]` is the
 * client being edited. The kept id is a contact-based one if any of them has it
 * (stable, and re-derivable from the contact), otherwise the edited client's own.
 * Only offline clients are touched — an app student has a real account.
 */
export function planClientMerge(bookings: Booking[], clientIds: string[], name: string): ClientMergePlan {
  const ids = [...new Set(clientIds)].filter((id) => id.startsWith("offline:"));
  const canonicalUserId = ids.find(isContactBasedClientId) ?? ids[0];
  const idSet = new Set(ids);
  return {
    canonicalUserId,
    bookingUpdates: bookings
      .filter((b) => idSet.has(b.userId))
      .map((b) => ({
        id: b.id,
        userId: canonicalUserId,
        userEmail: name,
        ...(b.userId !== canonicalUserId ? { mergedFromUserId: b.mergedFromUserId ?? b.userId } : {}),
      })),
  };
}

export function sessionCountLabel(count: number): string {
  return `${count} Session${count === 1 ? "" : "s"}`;
}
