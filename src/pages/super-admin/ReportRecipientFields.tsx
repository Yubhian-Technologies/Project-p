import { useEffect, useState } from "react";
import { MultiSelect } from "../../components/common/MultiSelect";
import { listCampuses } from "../../services/firebase/campuses";
import { listColleges } from "../../services/firebase/colleges";
import type { Campus } from "../../types/campus";
import type { College } from "../../types/college";
import type { AdminAccess } from "../../types/user";
import "./LoginsManagementSection.css";
import "./AdminsManagementSection.css";

export interface ReportRecipientValue {
  enabled: boolean;
  campusIds: string[];
  collegeIds: string[];
}

export function reportRecipientValueFrom(access: AdminAccess | undefined): ReportRecipientValue {
  const collegeIds = access?.reportCollegeIds ?? [];
  return { enabled: collegeIds.length > 0, campusIds: access?.reportCampusIds ?? [], collegeIds };
}

/** The part of adminAccess this control owns — spread it into the save payload. */
export function reportRecipientAccessFields(
  value: ReportRecipientValue,
): Pick<AdminAccess, "reportCampusIds" | "reportCollegeIds"> {
  return value.enabled && value.collegeIds.length > 0
    ? { reportCampusIds: value.campusIds, reportCollegeIds: value.collegeIds }
    : {};
}

/** Ticked but nothing picked yet — the form shouldn't save in that state. */
export function reportRecipientIsIncomplete(value: ReportRecipientValue): boolean {
  return value.enabled && value.collegeIds.length === 0;
}

interface ReportRecipientFieldsProps {
  idPrefix: string;
  value: ReportRecipientValue;
  onChange: (value: ReportRecipientValue) => void;
}

/** "Can receive monthly reports" — independent of what the admin manages. Ticking
    it reveals a campus picker, then a college picker for those campuses. */
export function ReportRecipientFields({ idPrefix, value, onChange }: ReportRecipientFieldsProps) {
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [colleges, setColleges] = useState<College[]>([]);

  useEffect(() => {
    listCampuses().then(setCampuses);
  }, []);

  // Offer only the colleges of the picked campuses.
  const campusKey = value.campusIds.join(",");
  useEffect(() => {
    if (value.campusIds.length === 0) {
      setColleges([]);
      return;
    }
    Promise.all(value.campusIds.map((id) => listColleges(id))).then((lists) => setColleges(lists.flat()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campusKey]);

  function handleCampusChange(campusIds: string[]) {
    // Unpicking a campus also drops any of its colleges that were ticked.
    const stillOffered = new Set(colleges.filter((c) => campusIds.includes(c.campusId)).map((c) => c.id));
    onChange({ ...value, campusIds, collegeIds: value.collegeIds.filter((id) => stillOffered.has(id)) });
  }

  const campusNameById = new Map(campuses.map((c) => [c.id, c.name]));
  const collegeOptions = colleges.map((c) => ({
    value: c.id,
    label: value.campusIds.length > 1 ? `${c.name} (${campusNameById.get(c.campusId) ?? "?"})` : c.name,
  }));

  return (
    <div className="logins-management__field">
      <label className="admins-management__section-checkbox report-recipient__toggle">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        Can receive monthly reports
      </label>
      {value.enabled && (
        // Its own tinted panel, so these pickers aren't mistaken for the
        // Access section's campus/college pickers above (which control what
        // the admin manages, not which reports they receive).
        <div className="report-recipient__panel">
          <div className="logins-management__field">
            <label htmlFor={`${idPrefix}-report-campuses`}>Report campuses</label>
            <MultiSelect
              id={`${idPrefix}-report-campuses`}
              options={campuses.map((c) => ({ value: c.id, label: c.name }))}
              selected={value.campusIds}
              onChange={handleCampusChange}
              placeholder="Select campus(es)…"
            />
          </div>
          {value.campusIds.length > 0 && (
            <div className="logins-management__field">
              <label htmlFor={`${idPrefix}-report-colleges`}>Report colleges</label>
              <MultiSelect
                id={`${idPrefix}-report-colleges`}
                options={collegeOptions}
                selected={value.collegeIds}
                onChange={(collegeIds) => onChange({ ...value, collegeIds })}
                placeholder="Select the colleges whose reports they can receive…"
              />
            </div>
          )}
          <p className="logins-management__hint">
            They appear in &ldquo;Send this report to&rdquo; for these colleges, and can view (not edit) the reports
            they&apos;re sent. This doesn&apos;t change what they can manage.
          </p>
        </div>
      )}
    </div>
  );
}
