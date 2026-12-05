import { useState } from "react";
import type { MonthlyReportRecipient } from "../services/firebase/counsellorMonthlyReports";

/** Which report recipients are ticked. Starts from the options marked
    defaultSelected (the campus Head) and resets itself whenever the list of
    options changes, so a stale selection can never point at someone no longer offered. */
export function useRecipientSelection(options: MonthlyReportRecipient[]) {
  const [selection, setSelection] = useState<{ optionsKey: string; uids: string[] } | null>(null);
  const optionsKey = options.map((option) => option.uid).join("|");
  const selected =
    selection?.optionsKey === optionsKey
      ? selection.uids
      : options.filter((option) => option.defaultSelected).map((option) => option.uid);
  return { selected, setSelected: (uids: string[]) => setSelection({ optionsKey, uids }) };
}
