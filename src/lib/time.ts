/** India time helpers. IST is a fixed UTC+05:30 with no daylight saving. */
const IST_OFFSET_MIN = 330;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export type Shift = { workStart: string; workEnd: string; workDays: number[] };

/** Office holidays, loaded with the settings. A holiday counts as a day off for everyone. */
let HOLIDAYS = new Set<string>();
export function setHolidays(days: string[]) {
  HOLIDAYS = new Set(days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
}
export const isHoliday = (d: Date) => HOLIDAYS.size > 0 && HOLIDAYS.has(istDate(d));

/** Wall-clock parts of a moment in India. */
export function ist(d: Date) {
  const s = new Date(d.getTime() + IST_OFFSET_MIN * MIN);
  return {
    y: s.getUTCFullYear(),
    m: s.getUTCMonth(),
    day: s.getUTCDate(),
    dow: s.getUTCDay(),
    minutes: s.getUTCHours() * 60 + s.getUTCMinutes(),
  };
}

/** The moment it is `minutes` past midnight, India time, `addDays` after the India date of `d`. */
export function istAt(d: Date, minutes: number, addDays = 0): Date {
  const p = ist(d);
  return new Date(Date.UTC(p.y, p.m, p.day + addDays) + (minutes - IST_OFFSET_MIN) * MIN);
}

export function startOfIstDay(d: Date): Date {
  return istAt(d, 0);
}

/** "YYYY-MM-DD" of the India date. */
export function istDate(d: Date): string {
  const p = ist(d);
  return `${p.y}-${String(p.m + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function hhmm(v: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return 0;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

export function onShift(s: Shift, now: Date): boolean {
  const p = ist(now);
  if (!s.workDays.includes(p.dow) || isHoliday(now)) return false;
  return p.minutes >= hhmm(s.workStart) && p.minutes < hhmm(s.workEnd);
}

/** `now` if on shift, else the start of the next shift. */
export function nextShiftStart(s: Shift, now: Date): Date {
  if (onShift(s, now)) return now;
  const start = hhmm(s.workStart);
  const p = ist(now);
  for (let i = 0; i < 21; i++) {
    const dow = (p.dow + i) % 7;
    if (!s.workDays.includes(dow) || isHoliday(istAt(now, start, i))) continue;
    if (i === 0 && p.minutes >= start) continue;
    return istAt(now, start, i);
  }
  return new Date(now.getTime() + DAY); // no work days set: tomorrow
}

/** The start of the next shift on a later day, skipping `plusDays` extra work days. */
export function nextMorning(s: Shift, now: Date, plusDays = 0): Date {
  const start = hhmm(s.workStart);
  let skip = plusDays;
  const p = ist(now);
  for (let i = 1; i < 21; i++) {
    const dow = (p.dow + i) % 7;
    if ((s.workDays.length && !s.workDays.includes(dow)) || isHoliday(istAt(now, start, i))) continue;
    if (skip-- > 0) continue;
    return istAt(now, start, i);
  }
  return new Date(now.getTime() + DAY);
}

/** Working minutes on shift between two moments (for "how late is the first call"). */
export function shiftMinutesBetween(s: Shift, from: Date, to: Date): number {
  if (to <= from) return 0;
  let total = 0;
  const start = hhmm(s.workStart);
  const end = hhmm(s.workEnd);
  for (let i = 0; i < 15; i++) {
    const dayStart = istAt(from, 0, i);
    if (dayStart > to) break;
    const noon = new Date(dayStart.getTime() + 12 * 60 * MIN);
    if (!s.workDays.includes(ist(noon).dow) || isHoliday(noon)) continue;
    const a = Math.max(from.getTime(), dayStart.getTime() + start * MIN);
    const b = Math.min(to.getTime(), dayStart.getTime() + end * MIN);
    if (b > a) total += (b - a) / MIN;
  }
  return Math.round(total);
}

/** The moment `minutes` working minutes after `from` (skips off-shift time, days off and holidays). */
export function addShiftMinutes(s: Shift, from: Date, minutes: number): Date {
  const start = hhmm(s.workStart);
  const end = hhmm(s.workEnd);
  let left = minutes;
  for (let i = 0; i < 30; i++) {
    const dayStart = istAt(from, 0, i);
    const noon = new Date(dayStart.getTime() + 12 * 60 * MIN);
    if (!s.workDays.includes(ist(noon).dow) || isHoliday(noon)) continue;
    const a = Math.max(from.getTime(), dayStart.getTime() + start * MIN);
    const b = dayStart.getTime() + end * MIN;
    if (b <= a) continue;
    const avail = (b - a) / MIN;
    if (left <= avail) return new Date(a + left * MIN);
    left -= avail;
  }
  return new Date(from.getTime() + minutes * MIN);
}

