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

/** "Can receive consolidated reports" — a consolidated report covers a whole campus,
    so only campuses are picked (no colleges). */
export interface ConsolidatedRecipientValue {
  enabled: boolean;
  campusIds: string[];
}

export function consolidatedRecipientValueFrom(access: AdminAccess | undefined): ConsolidatedRecipientValue {
  const campusIds = access?.consolidatedReportCampusIds ?? [];
  return { enabled: campusIds.length > 0, campusIds };
}

export function consolidatedRecipientAccessFields(
  value: ConsolidatedRecipientValue,
): Pick<AdminAccess, "consolidatedReportCampusIds"> {
  return value.enabled && value.campusIds.length > 0 ? { consolidatedReportCampusIds: value.campusIds } : {};
}

export function consolidatedRecipientIsIncomplete(value: ConsolidatedRecipientValue): boolean {
  return value.enabled && value.campusIds.length === 0;
}

export const NO_CONSOLIDATED_RECIPIENT: ConsolidatedRecipientValue = { enabled: false, campusIds: [] };
