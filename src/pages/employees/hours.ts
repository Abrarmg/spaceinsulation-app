import type { TimeEntry } from './types';

/**
 * Paid time for a shift: clock-in to clock-out minus breaks. Same rule as the
 * profit report (utils/financials.ts) and the worker's own Timesheet:
 *  - only finished breaks count; a break still running isn't subtracted,
 *  - breaks the system had to close (auto_closed, e.g. left running when the
 *    office clocked the shift out) aren't subtracted,
 *  - a break is only counted inside the shift's own times.
 * A shift with no clock-out has no paid time yet.
 */

const HOUR = 36e5;

export const breakMs = (entry: TimeEntry): number => {
  if (!entry.clock_out) return 0;
  const start = new Date(entry.clock_in).getTime();
  const end = new Date(entry.clock_out).getTime();
  return (entry.time_breaks || []).reduce((sum, b) => {
    if (!b.break_end || b.auto_closed) return sum;
    const s = Math.max(start, new Date(b.break_start).getTime());
    const e = Math.min(end, new Date(b.break_end).getTime());
    return sum + Math.max(0, e - s);
  }, 0);
};

export const shiftHours = (entry: TimeEntry): number =>
  entry.clock_out ? (new Date(entry.clock_out).getTime() - new Date(entry.clock_in).getTime()) / HOUR : 0;

export const breakHours = (entry: TimeEntry): number => breakMs(entry) / HOUR;

export const paidHours = (entry: TimeEntry): number => Math.max(0, shiftHours(entry) - breakHours(entry));

/** "30 min" / "1 h 15 min" */
export const formatBreak = (hours: number): string => {
  const mins = Math.round(hours * 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
};
