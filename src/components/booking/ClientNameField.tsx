import { useState } from "react";
import type { KeyboardEvent } from "react";
import { Avatar } from "../common/Avatar";
import { sessionCountLabel } from "../../utils/clientSessions";
import type { ExistingClient } from "../../utils/clientSessions";
import "./ClientNameField.css";

const MAX_SUGGESTIONS = 6;

interface ClientNameFieldProps {
  id: string;
  value: string;
  onChange: (text: string) => void;
  clients: ExistingClient[];
  onPickExisting: (client: ExistingClient) => void;
}

/** Client-name input that suggests the counsellor's existing clients while
    typing. Picking one hands it back; carrying on typing (or choosing "Add
    New Client") means a brand-new client. */
export function ClientNameField({ id, value, onChange, clients, onPickExisting }: ClientNameFieldProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const query = value.trim().toLowerCase();
  const matches = query
    ? clients.filter((c) => c.name.toLowerCase().includes(query) || c.bookingLabel.toLowerCase().includes(query)).slice(0, MAX_SUGGESTIONS)
    : [];
  // Row index === matches.length is the trailing "Add New Client" option.
  const showList = open && query !== "";
  const optionCount = matches.length + 1;

  function pick(index: number) {
    if (index < matches.length) onPickExisting(matches[index]);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!showList) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((a) => (a + 1) % optionCount);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((a) => (a - 1 + optionCount) % optionCount);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(Math.min(active, optionCount - 1));
    } else if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="client-name-field">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
      />
      {showList && (
        // onMouseDown + preventDefault keeps the input focused, so the click
        // lands before the blur handler closes the list.
        <ul id={`${id}-list`} role="listbox" className="client-name-field__list">
          {matches.map((c, i) => (
            <li
              key={c.userId}
              role="option"
              aria-selected={i === active}
              className={`client-name-field__option${i === active ? " client-name-field__option--active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(i);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <Avatar photoURL={c.photoURL} label={c.name} size="small" />
              <span className="client-name-field__text">
                <span className="client-name-field__name">{c.name}</span>
                <span className="client-name-field__meta">{c.isAppUser ? "Online" : "Offline"} • {sessionCountLabel(c.sessionCount)}</span>
              </span>
            </li>
          ))}
          <li
            role="option"
            aria-selected={active === matches.length}
            className={`client-name-field__option client-name-field__option--new${
              active === matches.length ? " client-name-field__option--active" : ""
            }`}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(matches.length);
            }}
            onMouseEnter={() => setActive(matches.length)}
          >
            <span className="client-name-field__plus" aria-hidden="true">
              +
            </span>
            <span className="client-name-field__name">Add New Client &ldquo;{value.trim()}&rdquo;</span>
          </li>
        </ul>
      )}
    </div>
  );
}
