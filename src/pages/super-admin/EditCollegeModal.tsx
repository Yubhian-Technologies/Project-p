import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Modal } from "../../components/common/Modal";
import { Button } from "../../components/common/Button";
import { Select } from "../../components/common/Select";
import { updateCollege } from "../../services/firebase/colleges";
import { listBookableProfiles } from "../../services/firebase/bookings";
import type { College } from "../../types/college";
import type { UserProfile } from "../../types/user";
import "./CampusDetailSection.css";

interface EditCollegeModalProps {
  college: College;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}

/** Primary and Secondary are always shown; "+ Add more" appends extra rows. */
const MIN_SLOTS = 2;

/** Pads with empty slots so Primary and Secondary are always present. */
function withMinSlots(ids: string[]): string[] {
  return ids.length >= MIN_SLOTS ? ids : [...ids, ...Array<string>(MIN_SLOTS - ids.length).fill("")];
}

function slotLabel(index: number): string {
  if (index === 0) return "Primary counsellor";
  if (index === 1) return "Secondary counsellor";
  return `Additional counsellor ${index - 1}`;
}

export function EditCollegeModal({ college, onClose, onUpdated }: EditCollegeModalProps) {
  const [name, setName] = useState(college.name);
  const [slots, setSlots] = useState<string[]>(() => withMinSlots(college.assignedStaffIds ?? []));
  const [staff, setStaff] = useState<UserProfile[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    listBookableProfiles()
      .then((all) => {
        const campusStaff = all.filter((p) => p.campusId === college.campusId && p.active !== false);
        setStaff(campusStaff);
        // Nothing saved yet = students currently see the default (this
        // college's own counsellors, then the campus Head(s)). Show exactly
        // that here so this screen matches the logins' College field and what
        // students see, instead of a misleading "None"; saving makes it explicit.
        if ((college.assignedStaffIds ?? []).length === 0) {
          const defaults = [
            ...campusStaff.filter((p) => p.role === "counsellor" && p.collegeId === college.id),
            ...campusStaff.filter((p) => p.role === "head"),
          ].map((p) => p.uid);
          if (defaults.length > 0) setSlots(withMinSlots(defaults));
        }
      })
      .catch((err) => console.error("Failed to load campus staff:", err));
  }, [college.campusId, college.id, college.assignedStaffIds]);

  function setSlot(index: number, uid: string) {
    setSlots((prev) => prev.map((v, i) => (i === index ? uid : v)));
  }

  function removeSlot(index: number) {
    setSlots((prev) => withMinSlots(prev.filter((_, i) => i !== index)));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      // Blank slots dropped; order (Primary, Secondary, …) is preserved.
      await updateCollege(
        college.id,
        name.trim(),
        slots.filter((uid) => uid !== ""),
      );
      await onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Edit college" onClose={onClose}>
      <form onSubmit={handleSubmit} className="campus-detail-section__form">
        <div className="campus-detail-section__field">
          <label htmlFor="edit-college-name">College name</label>
          <input
            id="edit-college-name"
            type="text"
            placeholder="College name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </div>

        <p className="campus-detail-section__hint">
          Students of this college see and can book only the counsellors chosen below (until you save, this shows
          who they see today: this college&apos;s counsellors and the campus Head). A counsellor&apos;s College set
          in Logins keeps this list in sync automatically.
        </p>

        {slots.map((uid, index) => (
          <div key={index} className="campus-detail-section__field">
            <label htmlFor={`edit-college-staff-${index}`}>{slotLabel(index)}</label>
            <div className="campus-detail-section__slot">
              <Select id={`edit-college-staff-${index}`} value={uid} onChange={(v) => setSlot(index, v)}>
                <option value="">None</option>
                {staff.map((p) => (
                  <option key={p.uid} value={p.uid} disabled={slots.includes(p.uid) && p.uid !== uid}>
                    {(p.displayName || p.email) + (p.role === "head" ? " (Head)" : "")}
                  </option>
                ))}
              </Select>
              {index >= MIN_SLOTS && (
                <Button type="button" variant="outlined" onClick={() => removeSlot(index)}>
                  Remove
                </Button>
              )}
            </div>
          </div>
        ))}

        <Button type="button" variant="outlined" onClick={() => setSlots((prev) => [...prev, ""])}>
          + Add more
        </Button>

        <Button type="submit" disabled={saving || !name.trim()}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </form>
    </Modal>
  );
}
