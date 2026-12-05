import { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "../common/Card";
import { Button } from "../common/Button";
import { Avatar } from "../common/Avatar";
import { BackLink } from "../common/BackLink";
import { getBookingIntake } from "../../services/firebase/bookings";
import { sessionCountLabel } from "../../utils/clientSessions";
import type { ClientGroup } from "../../utils/clientSessions";
import { formatDateTimeDMY } from "../../utils/formatDate";
import type { Booking, BookingIntake } from "../../types/booking";
import "./ClientSessionsView.css";

type Intakes = Map<string, BookingIntake | null>;

interface ClientSessionsViewProps {
  clients: ClientGroup[];
  selectedUserId: string | null;
  onSelect: (userId: string | null) => void;
  /** "All Months", "November 2026", … — whatever the Month/Year filters say. */
  periodLabel: string;
  dateOf: (b: Booking) => Date;
  userNames: Map<string, string>;
  userPhotos: Map<string, string>;
  onOpenSession: (bookingId: string) => void;
  /** Edit / merge the open client — offered for offline clients only. */
  onEditClient?: (client: ClientGroup) => void;
  /** Add a session for the open client, with their details already filled in. */
  onAddSession?: (client: ClientGroup) => void;
}

/** Down-pointing chevron; the CSS rotates it for "open" and for the row's "go" arrow. */
function Chevron() {
  return (
    <span className="client-sessions__chevron" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </span>
  );
}

function modeLabel(sessions: Booking[]): string {
  return sessions.some((s) => s.sessionMode === "offline") ? "Offline" : "Online";
}

function occupationLabel(intake: BookingIntake | null | undefined): string | null {
  if (!intake) return null;
  return intake.occupation === "professional" ? "Professional" : "Student";
}

/** Completed sessions grouped one row per client, opening into that client's
    full session history. Receives the already-filtered sessions, so the
    counts shown here always follow the Month/Year filters. */
export function ClientSessionsView({
  clients,
  selectedUserId,
  onSelect,
  periodLabel,
  dateOf,
  userNames,
  userPhotos,
  onOpenSession,
  onEditClient,
  onAddSession,
}: ClientSessionsViewProps) {
  const [intakes, setIntakes] = useState<Intakes>(new Map());
  const requested = useRef<Set<string>>(new Set());

  const ensureIntake = useCallback((bookingId: string) => {
    if (requested.current.has(bookingId)) return;
    requested.current.add(bookingId);
    getBookingIntake(bookingId)
      .catch(() => null)
      .then((intake) => setIntakes((prev) => new Map(prev).set(bookingId, intake)));
  }, []);

  // The most recent session's intake supplies the occupation tag on each row
  // and the contact details on the profile.
  useEffect(() => {
    clients.forEach((c) => ensureIntake(c.latest.id));
  }, [clients, ensureIntake]);

  const nameOf = (c: ClientGroup) => userNames.get(c.userId)?.trim() || c.latest.userEmail;
  const selected = clients.find((c) => c.userId === selectedUserId) ?? null;

  if (selected) {
    return (
      <ClientProfile
        client={selected}
        name={nameOf(selected)}
        photoURL={userPhotos.get(selected.userId)}
        periodLabel={periodLabel}
        dateOf={dateOf}
        intakes={intakes}
        ensureIntake={ensureIntake}
        onBack={() => onSelect(null)}
        onOpenSession={onOpenSession}
        onEditClient={onEditClient}
        onAddSession={onAddSession}
      />
    );
  }

  return (
    <div className="client-sessions__list">
      {clients.map((c) => {
        const name = nameOf(c);
        const occupation = occupationLabel(intakes.get(c.latest.id));
        return (
          <Card key={c.userId} className="client-sessions__row" onClick={() => onSelect(c.userId)}>
            <Avatar photoURL={userPhotos.get(c.userId)} label={name} size="small" />
            <div className="client-sessions__identity">
              <p className="client-sessions__name">{name}</p>
              <p className="client-sessions__meta">
                {[occupation, modeLabel(c.sessions)].filter(Boolean).join(" • ")}
              </p>
            </div>
            <span className="client-sessions__count">{sessionCountLabel(c.sessions.length)}</span>
            <span className="client-sessions__go">
              <Chevron />
            </span>
          </Card>
        );
      })}
    </div>
  );
}

interface ClientProfileProps {
  client: ClientGroup;
  name: string;
  photoURL?: string;
  periodLabel: string;
  dateOf: (b: Booking) => Date;
  intakes: Intakes;
  ensureIntake: (bookingId: string) => void;
  onBack: () => void;
  onOpenSession: (bookingId: string) => void;
  onEditClient?: (client: ClientGroup) => void;
  onAddSession?: (client: ClientGroup) => void;
}

function ClientProfile({
  client,
  name,
  photoURL,
  periodLabel,
  dateOf,
  intakes,
  ensureIntake,
  onBack,
  onOpenSession,
  onEditClient,
  onAddSession,
}: ClientProfileProps) {
  const [newestFirst, setNewestFirst] = useState(true);
  // The newest session starts expanded, like the reference design.
  const [openId, setOpenId] = useState<string | null>(client.latest.id);

  useEffect(() => {
    if (openId) ensureIntake(openId);
  }, [openId, ensureIntake]);

  const latestIntake = intakes.get(client.latest.id);
  // Sessions are numbered oldest → newest regardless of the display order.
  const chronological = [...client.sessions].reverse();
  const numberOf = new Map(chronological.map((s, i) => [s.id, i + 1]));
  const shown = newestFirst ? client.sessions : chronological;

  return (
    <div className="client-sessions__profile">
      <BackLink label="Back to Clients" onClick={onBack} />

      <Card className="client-sessions__summary">
        <div className="client-sessions__summary-head">
          <Avatar photoURL={photoURL} label={name} size="large" />
          <h3 className="client-sessions__profile-name">{name}</h3>
          <span className="client-sessions__count">
            {sessionCountLabel(client.sessions.length)} ({periodLabel})
          </span>
          <div className="client-sessions__summary-actions">
            {onEditClient && client.userId.startsWith("offline:") && (
              <Button type="button" variant="outlined" onClick={() => onEditClient(client)}>
                Edit
              </Button>
            )}
            {onAddSession && (
              <Button type="button" onClick={() => onAddSession(client)}>
                + Add Session
              </Button>
            )}
          </div>
        </div>
        <dl className="client-sessions__details">
          <div>
            <dt>Occupation</dt>
            <dd>{occupationLabel(latestIntake) ?? "—"}</dd>
          </div>
          <div>
            <dt>WhatsApp</dt>
            <dd>{latestIntake?.whatsappNumber || "—"}</dd>
          </div>
          <div>
            <dt>Issue</dt>
            <dd>{latestIntake?.issue || "—"}</dd>
          </div>
        </dl>
      </Card>

      <div className="client-sessions__history-head">
        <h3 className="client-sessions__history-title">Session History</h3>
        <Button type="button" variant="outlined" onClick={() => setNewestFirst((v) => !v)}>
          Sort: {newestFirst ? "Newest First" : "Oldest First"}
        </Button>
      </div>

      {shown.map((session) => {
        const open = openId === session.id;
        const intake = intakes.get(session.id);
        return (
          <Card key={session.id} className={`client-sessions__session${open ? " client-sessions__session--open" : ""}`}>
            <button
              type="button"
              className="client-sessions__session-toggle"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : session.id)}
            >
              <span>
                Session {numberOf.get(session.id)} – {formatDateTimeDMY(dateOf(session).getTime())}
              </span>
              <Chevron />
            </button>
            {/* Always mounted so the height can animate; hidden from keyboard and
                screen readers while closed. */}
            <div className="client-sessions__panel" aria-hidden={!open}>
              <div className="client-sessions__panel-inner">
                <div className="client-sessions__session-body">
                  <p className="client-sessions__label">Session Summary</p>
                  <p className="client-sessions__text">
                    {intake === undefined ? "Loading…" : intake?.summary?.trim() || "No summary was saved for this session."}
                  </p>
                  {session.counsellorNoteOnUser && (
                    <>
                      <p className="client-sessions__label">Private note</p>
                      <p className="client-sessions__text">{session.counsellorNoteOnUser}</p>
                    </>
                  )}
                  <Button type="button" variant="outlined" tabIndex={open ? 0 : -1} onClick={() => onOpenSession(session.id)}>
                    View full details
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
