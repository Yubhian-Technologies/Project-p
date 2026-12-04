/** What notification (if any) a newly written diary share / session resource earns.
    Pure, so it can be tested without Firestore. Returns null when nobody should be told. */
export interface NewNotification {
  recipientId: string;
  type: "journal_entry_shared" | "session_resource_added";
  bookingId?: string;
  title: string;
  message: string;
}

type Doc = Record<string, unknown> | undefined;

export function journalShareNotification(entry: Doc): NewNotification | null {
  const counsellorId = typeof entry?.counsellorId === "string" ? entry.counsellorId : "";
  if (!entry || !counsellorId) return null;
  const studentName = String(entry.studentName || entry.studentEmail || "A student");
  return {
    recipientId: counsellorId,
    type: "journal_entry_shared",
    title: "Journal entry shared with you",
    message: `${studentName} shared a journal entry from ${String(entry.date ?? "")} with you.`,
  };
}

export function sessionResourceNotification(resource: Doc): NewNotification | null {
  const userId = typeof resource?.userId === "string" ? resource.userId : "";
  const addedBy = resource?.addedBy as { uid?: string; name?: string } | undefined;
  // An offline-logged client has no account to notify, and nobody needs telling
  // about a resource they added for themselves.
  if (!resource || !userId || userId.startsWith("offline:") || addedBy?.uid === userId) return null;
  const isMusic = resource.type === "music";
  return {
    recipientId: userId,
    type: "session_resource_added",
    ...(typeof resource.bookingId === "string" ? { bookingId: resource.bookingId } : {}),
    title: isMusic ? "New session music" : "New session link",
    message: `${String(addedBy?.name || "Your counsellor")} added "${String(resource.title ?? "")}" — ${
      isMusic ? "listen now" : "open it now"
    }.`,
  };
}
