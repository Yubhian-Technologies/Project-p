import { MONTHLY_REPORT_RECIPIENT_LABELS } from "../../services/firebase/counsellorMonthlyReports";
import type { MonthlyReportRecipient } from "../../services/firebase/counsellorMonthlyReports";
import "./MonthlyReportDownload.css";

interface ReportRecipientPickerProps {
  options: MonthlyReportRecipient[];
  selectedUids: string[];
  onChange: (uids: string[]) => void;
  disabled?: boolean;
  /** Shown instead of the list while it can't be shown (loading, or an error). */
  message?: { text: string; alert?: boolean };
  emptyMessage?: string;
  /** Warn when nothing is ticked — for forms that can't be submitted without a recipient. */
  requireOne?: boolean;
}

/** "Send this report to" — the Head, Principal / Vice Principal and any other
    recipients offered for the author's college, each with a tick box. Shared by the
    generated-report form and the upload-an-existing-report form. */
export function ReportRecipientPicker({
  options,
  selectedUids,
  onChange,
  disabled,
  message,
  emptyMessage = "No eligible report recipients are assigned to your college.",
  requireOne,
}: ReportRecipientPickerProps) {
  return (
    <fieldset className="monthly-report-download__recipients" disabled={disabled}>
      <legend>Send this report to</legend>
      {message ? (
        <p role={message.alert ? "alert" : undefined}>{message.text}</p>
      ) : options.length > 0 ? (
        <>
          {options.map((recipient) => (
            <label key={recipient.uid} className="monthly-report-download__recipient">
              <input
                type="checkbox"
                checked={selectedUids.includes(recipient.uid)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...selectedUids, recipient.uid]
                      : selectedUids.filter((uid) => uid !== recipient.uid),
                  )
                }
              />
              <span>{recipient.name}</span>
              <small>{MONTHLY_REPORT_RECIPIENT_LABELS[recipient.role]}</small>
            </label>
          ))}
          {requireOne && selectedUids.length === 0 && <p role="status">Select at least one recipient to send this to.</p>}
        </>
      ) : (
        <p>{emptyMessage}</p>
      )}
    </fieldset>
  );
}
