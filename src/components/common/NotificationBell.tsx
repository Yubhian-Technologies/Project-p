import { useEffect, useRef, useState } from "react";
import { useNotifications } from "../../hooks/useNotifications";
import type { Notification } from "../../types/notification";
import { formatDateTimeDMY } from "../../utils/formatDate";
import "./NotificationBell.css";

interface NotificationBellProps {
  onNotificationClick?: (notification: Notification) => void;
}

// Crisis SOS and an escalated/newly-flagged serious case all get the same
// red, highest-priority treatment — a ringing bell, red badge, red list item.
const HIGH_PRIORITY_TYPES = ["emergency_sos", "serious_case_created", "serious_case_escalated"];
function isHighPriority(n: Notification): boolean {
  return HIGH_PRIORITY_TYPES.includes(n.type);
}

export function NotificationBell({ onNotificationClick }: NotificationBellProps) {
  const { notifications, unreadCount, markAsRead, markAllAsRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const hasUnreadEmergency = notifications.some((n) => isHighPriority(n) && !n.read);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    // pointerdown, not mousedown: iPhone Safari sends no mouse events for a tap on
    // empty space, so a mousedown listener never saw taps outside the panel.
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className="notification-bell" ref={containerRef}>
      <button
        type="button"
        className={`notification-bell__trigger${hasUnreadEmergency ? " notification-bell__trigger--emergency" : ""}`}
        aria-label="Notifications"
        onClick={() => setOpen((value) => !value)}
      >
        <svg
          className="notification-bell__icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 4 1.5 5.5 2 6.5H4c.5-1 2-2.5 2-6.5" />
          <path d="M10 19a2 2 0 0 0 4 0" />
        </svg>
        {unreadCount > 0 && (
          <span
            className={`notification-bell__badge${hasUnreadEmergency ? " notification-bell__badge--emergency" : ""}`}
          >
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="notification-bell__panel">
          <div className="notification-bell__header">
            <span>Notifications</span>
            {unreadCount > 0 && (
              <button type="button" className="notification-bell__mark-all" onClick={markAllAsRead}>
                Mark all as read
              </button>
            )}
          </div>

          <div className="notification-bell__list">
            {notifications.length === 0 && (
              <p className="notification-bell__empty">No notifications yet</p>
            )}
            {notifications.map((notification) => (
              <button
                key={notification.id}
                type="button"
                className={[
                  "notification-bell__item",
                  notification.read ? "" : "notification-bell__item--unread",
                  isHighPriority(notification) ? "notification-bell__item--emergency" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => {
                  markAsRead(notification.id);
                  onNotificationClick?.(notification);
                  setOpen(false);
                }}
              >
                <span className="notification-bell__item-title">
                  {isHighPriority(notification) && "🚨 "}
                  {notification.title}
                </span>
                <span className="notification-bell__item-message">{notification.message}</span>
                <span className="notification-bell__item-time">
                  {formatDateTimeDMY(notification.createdAt)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
