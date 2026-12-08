import { useEffect, useState } from "react";
import { MultiSelect } from "../../components/common/MultiSelect";
import { listCampuses } from "../../services/firebase/campuses";
import type { Campus } from "../../types/campus";
import type { ConsolidatedRecipientValue } from "./reportRecipient";
import "./LoginsManagementSection.css";
import "./AdminsManagementSection.css";

interface ConsolidatedRecipientFieldsProps {
  idPrefix: string;
  value: ConsolidatedRecipientValue;
  onChange: (value: ConsolidatedRecipientValue) => void;
  /** Principals / Vice Principals never receive consolidated reports. */
  disabled?: boolean;
}

/** "Can receive consolidated reports" — a consolidated report is the single, complete
    report for a campus, so only the campus(es) are chosen. Independent of the
    monthly-report setting. */
export function ConsolidatedRecipientFields({ idPrefix, value, onChange, disabled = false }: ConsolidatedRecipientFieldsProps) {
  const [campuses, setCampuses] = useState<Campus[]>([]);

  useEffect(() => {
    listCampuses().then(setCampuses);
  }, []);

  return (
    <div className="logins-management__field">
      <label className="admins-management__section-checkbox report-recipient__toggle">
        <input
          type="checkbox"
          checked={!disabled && value.enabled}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        Can receive consolidated reports
      </label>
      {disabled && (
        <p className="logins-management__hint">
          Principals and Vice Principals do not receive consolidated reports.
        </p>
      )}
      {!disabled && value.enabled && (
        <div className="report-recipient__panel">
          <div className="logins-management__field">
            <label htmlFor={`${idPrefix}-consolidated-campuses`}>Consolidated report campuses</label>
            <MultiSelect
              id={`${idPrefix}-consolidated-campuses`}
              options={campuses.map((c) => ({ value: c.id, label: c.name }))}
              selected={value.campusIds}
              onChange={(campusIds) => onChange({ ...value, campusIds })}
              placeholder="Select the campus(es) whose consolidated report they can receive…"
            />
          </div>
          <p className="logins-management__hint">
            They appear in &ldquo;Send this report to&rdquo; on the Head&apos;s Consolidated Report for these campuses,
            are emailed when one is sent to them, and can view (not edit) it.
          </p>
        </div>
      )}
    </div>
  );
}
