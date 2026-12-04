import type { LeaveRequest } from "../types/leave";

/** Which of the report's 5 weekly columns a YYYY-MM-DD date falls in
    (1–7 → 0, 8–14 → 1, 15–21 → 2, 22–28 → 3, 29+ → 4). */
export function getWeekOfMonth(dateKey: string): number {
  const [, , day] = dateKey.split("-").map(Number);
  if (day <= 7) return 0;
  if (day <= 14) return 1;
  if (day <= 21) return 2;
  if (day <= 28) return 3;
  return 4;
}

/** 0 = Sunday … 6 = Saturday, for a YYYY-MM-DD calendar date. */
export function getWeekday(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isWeekday(day: number): boolean {
  return day >= 1 && day <= 5;
}

type LeaveSpan = Pick<LeaveRequest, "startDate" | "endDate" | "duration">;

/** Leave days per weekly column for one person in a month. Counts Mon–Fri dates
    covered by an approved leave; a single-day half-day leave counts as 0.5, and a
    date covered by several leaves is never counted more than once. */
export function leaveDaysByWeek(leaves: LeaveSpan[], year: number, monthIdx: number): number[] {
  const weeks = [0, 0, 0, 0, 0];
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (!isWeekday(getWeekday(key))) continue;
    const covering = leaves.filter((l) => key >= l.startDate && key <= l.endDate);
    if (covering.length === 0) continue;
    const units = covering.reduce(
      (sum, l) => sum + (l.duration === "full_day" || l.startDate !== l.endDate ? 1 : 0.5),
      0,
    );
    weeks[getWeekOfMonth(key)] += Math.min(1, units);
  }
  return weeks;
}
