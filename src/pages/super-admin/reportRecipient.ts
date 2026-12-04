import type { AdminAccess } from "../../types/user";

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

/** The "nothing chosen" value — used when the option doesn't apply. */
export const NO_REPORT_RECIPIENT: ReportRecipientValue = { enabled: false, campusIds: [], collegeIds: [] };
