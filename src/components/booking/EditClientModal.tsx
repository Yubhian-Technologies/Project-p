import { useMemo, useState } from "react";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { normalizeClientName, sessionCountLabel } from "../../utils/clientSessions";
import type { ExistingClient } from "../../utils/clientSessions";
import "./EditClientModal.css";

interface EditClientModalProps {
  clientName: string;
  /** The other offline clients that can be merged into this one. */
  candidates: ExistingClient[];
  onClose: () => void;
  onSave: (input: { name: string; mergeUserIds: string[] }) => Promise<void>;
}

/** Edit a client: set the one name they keep, and merge duplicate entries of the
    same person into them. Merging moves the other entries' sessions under this
    client — it never deletes a session. */
export function EditClientModal({ clientName, candidates, onClose, onSave }: EditClientModalProps) {
  const [name, setName] = useState(clientName);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const ownKey = normalizeClientName(clientName);
  // Likely duplicates (same name apart from capitals/spacing) first, then A–Z.
  const sorted = useMemo(
    () =>
      [...candidates].sort((a, b) => {
        const aSame = normalizeClientName(a.name) === ownKey ? 0 : 1;
        const bSame = normalizeClientName(b.name) === ownKey ? 0 : 1;
        return aSame - bSame || a.name.localeCompare(b.name);
      }),
    [candidates, ownKey],
  );
  const query = search.trim().toLowerCase();
  const visible = query ? sorted.filter((c) => c.name.toLowerCase().includes(query)) : sorted;
  const sameNameIds = sorted.filter((c) => normalizeClientName(c.name) === ownKey).map((c) => c.userId);

  const nameChanged = name.trim() !== clientName.trim();
  const canSave = !!name.trim() && (nameChanged || selected.size > 0) && !saving;

  function toggle(userId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    try {
      await onSave({ name: name.trim(), mergeUserIds: [...selected] });
    } catch (err) {
      console.error("Failed to update client", err);
      setError("Couldn't save the changes. Nothing was lost — please try again.");
      setSaving(false);
    }
  }

  return (
    <Modal title="Edit client" onClose={onClose}>
      <div className="edit-client">
        <div className="edit-client__field">
          <label htmlFor="edit-client-name">Client name</label>
          <input id="edit-client-name" type="text" value={name} onChange={(e) => setName(e.target.value)} />
          <p className="edit-client__hint">This one name is used for the client and every session merged into them.</p>
        </div>

        <div className="edit-client__field">
          <label htmlFor="edit-client-search">Merge duplicates into this client</label>
          {candidates.length === 0 ? (
            <p className="edit-client__hint">There are no other offline clients to merge.</p>
          ) : (
            <>
              <input
                id="edit-client-search"
                type="text"
                placeholder="Search clients…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {sameNameIds.length > 0 && (
                <button
                  type="button"
                  className="edit-client__link"
                  onClick={() => setSelected((prev) => new Set([...prev, ...sameNameIds]))}
                >
                  Select all {sameNameIds.length} with the same name
                </button>
              )}
              <div className="edit-client__list" role="group" aria-label="Clients to merge">
                {visible.length === 0 && <p className="edit-client__hint">No clients match your search.</p>}
                {visible.map((c) => (
                  <label key={c.userId} className="edit-client__row">
                    <input type="checkbox" checked={selected.has(c.userId)} onChange={() => toggle(c.userId)} />
                    <span className="edit-client__row-name">{c.name}</span>
                    {normalizeClientName(c.name) === ownKey && <span className="edit-client__badge">Same name</span>}
                    <span className="edit-client__row-count">{sessionCountLabel(c.sessionCount)}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <p className="edit-client__hint">
            Merging moves their sessions under this client. No session is deleted. App students keep their own
            accounts and can&apos;t be merged.
          </p>
        </div>

        {error && <p className="edit-client__error">{error}</p>}
        <div className="edit-client__actions">
          <Button type="button" variant="outlined" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!canSave} onClick={handleSave}>
            {saving ? "Saving…" : selected.size > 0 ? `Merge ${selected.size} & save` : "Save changes"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
