import type { Viewings } from './viewings';

/** Spare minutes added to every walk between viewings, for lifts, front doors and a tired child */
export const SPARE_MIN = 5;
/** A metre of climbing counts as this many extra minutes when orders are compared; it is never added to the times */
const CLIMB_MIN = 0.15;
/** Every order is tried, so the number of stops has to stay small */
export const MAX_STOPS = 8;

export interface DaySettings {
  /** yyyy-mm-dd in Auckland */
  date: string;
  /** hh:mm */
  start: string;
  /** 'first' = start at the first viewing, otherwise the id of a destination */
  from: string;
  minutes: number;
  /** Added by hand; null until the person changes the suggested list */
  on: string[] | null;
  /** Booked that day but left out by hand */
  off: string[];
}

export interface DayStop {
  id: string;
  /** Minutes after midnight, or null when any time will do */
  booked: number | null;
}
export interface Walk {
  minutes: number;
  climbM: number;
}
export interface PlannedStop extends DayStop {
  walkMin: number;
  arrive: number;
  begin: number;
  end: number;
  waitMin: number;
  /** Minutes after the booked time, spare time included */
  lateMin: number;
}

/**
 * The best order for a day of viewings. Being on time for booked viewings comes first; after that the day with the
 * least walking, climbing and waiting wins. `walk(null, i)` is the walk from the start to stop i.
 */
export function planDay(
  stops: DayStop[],
  start: number,
  minutes: number,
  walk: (from: number | null, to: number) => Walk,
): PlannedStop[] {
  if (stops.length > MAX_STOPS) throw new Error('too many stops');
  let best: { late: number; cost: number; plan: PlannedStop[] } | null = null;
  const used = stops.map(() => false);
  const plan: PlannedStop[] = [];
  const visit = (at: number | null, now: number, late: number, cost: number) => {
    if (best && (late > best.late || (late === best.late && cost >= best.cost))) return;
    if (plan.length === stops.length) {
      best = { late, cost, plan: [...plan] };
      return;
    }
    stops.forEach((s, i) => {
      if (used[i]) return;
      const w = walk(at, i);
      const arrive = now + w.minutes + (w.minutes > 0 ? SPARE_MIN : 0);
      // Agents book in round times, so an open slot starts on the next five minutes
      const begin = s.booked === null ? Math.ceil(arrive / 5) * 5 : Math.max(arrive, s.booked);
      const lateMin = s.booked === null ? 0 : Math.max(0, arrive - s.booked);
      const waitMin = begin - arrive;
      used[i] = true;
      plan.push({ ...s, walkMin: w.minutes, arrive, begin, end: begin + minutes, waitMin, lateMin });
      visit(i, begin + minutes, late + lateMin, cost + w.minutes + w.climbM * CLIMB_MIN + waitMin);
      plan.pop();
      used[i] = false;
    });
  };
  visit(null, start, 0, 0);
  return best!.plan;
}

export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export function clock(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

const ZONE = 'Pacific/Auckland';
/** Today's date in Auckland, wherever the person is now, plus some days. */
export function aucklandDate(plusDays = 0, now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(now + plusDays * 86_400_000),
  );
}
/** The moment an Auckland clock shows this time, so calendars are right in any time zone. */
export function aucklandMoment(date: string, min: number): Date {
  const wall = Date.parse(`${date}T00:00:00Z`) + min * 60_000;
  const offset = (at: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
      })
        .formatToParts(at)
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at;
  };
  return new Date(wall - offset(wall - offset(wall)));
}

export interface PlanEvent {
  name: string;
  address: string;
  begin: number;
  end: number;
  booked: boolean;
}
export function calendarFile(date: string, events: PlanEvent[], now = new Date()): string {
  const stamp = (d: Date) => `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const text = (t: string) => t.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, ' ');
  // Calendar lines hold at most 75 bytes; longer ones continue on a line that starts with a space
  const fold = (line: string) => {
    const out: string[] = [];
    let part = '';
    let size = 0;
    for (const ch of line) {
      const n = new TextEncoder().encode(ch).length;
      if (size + n > 74) {
        out.push(part);
        part = ' ';
        size = 1;
      }
      part += ch;
      size += n;
    }
    return [...out, part].join('\r\n');
  };
  return `${[
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Auckland CBD Terrain Explorer//Viewing day//EN',
    ...events.flatMap((e, i) => [
      'BEGIN:VEVENT',
      `UID:viewing-${date}-${i}-${now.getTime()}@terrain-explorer`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(aucklandMoment(date, e.begin))}`,
      `DTEND:${stamp(aucklandMoment(date, e.end))}`,
      `SUMMARY:${text(`${e.booked ? 'Viewing' : 'Viewing, not booked yet'}: ${e.name}`)}`,
      `LOCATION:${text(`${e.address}, Auckland`)}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ]
    .map(fold)
    .join('\r\n')}\r\n`;
}

/** Booked time on this day in minutes, or null */
export function bookedOn(viewings: Viewings, id: string, date: string): number | null {
  const at = viewings[id]?.viewingAt ?? '';
  return at.slice(0, 10) === date ? toMinutes(at.slice(11, 16)) : null;
}

/** The first day from today with a booked viewing, otherwise tomorrow */
export function firstViewingDate(viewings: Viewings): string {
  const today = aucklandDate();
  const booked = Object.values(viewings)
    .filter((v) => v.status !== 'out' && v.viewingAt.slice(0, 10) >= today)
    .map((v) => v.viewingAt.slice(0, 10))
    .sort();
  return booked[0] ?? aucklandDate(1);
}

const KEY = 'terrain-viewing-day-v1';
export function cleanDay(raw: unknown, fallbackDate: string): DaySettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : null);
  const minutes = Number(v.minutes);
  // A day that has passed is of no use, so its choices go too
  const live = typeof v.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(v.date) && v.date >= aucklandDate();
  return {
    date: live ? (v.date as string) : fallbackDate,
    start: typeof v.start === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.start) ? v.start : '10:00',
    from: typeof v.from === 'string' && v.from ? v.from : 'first',
    minutes: minutes >= 5 && minutes <= 120 ? minutes : 20,
    on: live ? ids(v.on) : null,
    off: live ? ids(v.off) ?? [] : [],
  };
}
export function readDay(viewings: Viewings): DaySettings {
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // Damaged or blocked storage: start afresh
  }
  return cleanDay(raw, firstViewingDate(viewings));
}
export function saveDay(d: DaySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // Storage blocked: the plan lasts until reload
  }
}
