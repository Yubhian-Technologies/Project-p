export interface College {
  id: string;
  campusId: string;
  name: string;
  createdAt: number;
  /** Ordered uids of the counsellors/heads students of this college can see
      and book: index 0 = Primary, 1 = Secondary, the rest = additional.
      Empty/absent means "not assigned yet" — students then fall back to the
      college's own counsellors plus the campus Head(s). */
  assignedStaffIds?: string[];
}
