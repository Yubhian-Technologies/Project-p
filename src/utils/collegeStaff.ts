import type { UserProfile } from "../types/user";

interface StudentScope {
  campusId?: string;
  collegeId?: string;
}

/** Which counsellors/heads a student can see and book.
    - If the student's college has assigned staff (College.assignedStaffIds),
      exactly those (active, same campus), in assigned order — Primary first.
    - Otherwise the default: the college's own counsellors plus the campus
      Head(s). Mirrors the identical rule in the createBooking Cloud Function. */
export function visibleStaffForStudent(
  bookable: UserProfile[],
  assignedStaffIds: string[] | undefined,
  student: StudentScope | null | undefined,
): UserProfile[] {
  if (assignedStaffIds && assignedStaffIds.length > 0) {
    return assignedStaffIds
      .map((uid) => bookable.find((p) => p.uid === uid))
      .filter(
        (p): p is UserProfile =>
          !!p && p.active !== false && (p.role === "counsellor" || p.role === "head") && p.campusId === student?.campusId,
      );
  }
  return bookable.filter((p) =>
    p.role === "head" ? p.campusId === student?.campusId : p.collegeId === student?.collegeId,
  );
}

/** The colleges a counsellor works with: the one on their own login plus any they
    were assigned to serve. Without the assigned ones, a secondary counsellor from
    another college is locked out of that college's data. */
export function servedCollegeIds(ownCollegeId: string | undefined, assignedCollegeIds: string[]): string[] {
  return [...new Set([ownCollegeId, ...assignedCollegeIds].filter((id): id is string => !!id))];
}
