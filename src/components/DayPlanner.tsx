import React, { useMemo, useRef, useState } from 'react';
import { CalendarPlus, Copy, Map as MapIcon, X } from 'lucide-react';
import { joinRoutes, reverseRoute, type Leg, type Stop } from '../lib/everyday';
import { routeOnNetwork, snapAddress, type StreetNetwork } from '../lib/network';
import {
  aucklandDate, bookedOn, calendarFile, clock, MAX_STOPS, planDay, readDay, saveDay, SPARE_MIN, toMinutes, type DaySettings,
} from '../lib/viewingDay';
import { isStarted, viewingTime } from '../lib/viewings';
import type { Apartment, Destination, RouteProfile } from '../types';
import type { ViewingsState } from './ViewingChecklist';

export interface DayTour {
  route: RouteProfile;
  legs: Leg[];
  stops: Stop[];
}

const FIELD = 'mt-0.5 min-h-10 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm text-slate-100 [color-scheme:dark]';
const TOOL = 'flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-semibold hover:bg-slate-700 disabled:opacity-50';

const dayName = (date: string) =>
  new Date(`${date}T12:00`).toLocaleDateString('en-NZ', { weekday: 'long', day: 'numeric', month: 'long' });

export const DayPlanner: React.FC<{
  apartments: Apartment[];
  network: StreetNetwork | null;
  networkFailed: boolean;
  /** Where the day can start, besides the first viewing */
  starts: Destination[];
  state: ViewingsState;
  onShow: (tour: DayTour) => void;
  onDownload: (filename: string, content: string, type: string) => void;
}> = ({ apartments, network, networkFailed, starts, state, onShow, onDownload }) => {
  const [day, setDay] = useState<DaySettings>(() => readDay(state.viewings));
  const [message, setMessage] = useState('');
  const change = (patch: Partial<DaySettings>) => {
    const next = { ...day, ...patch };
    setDay(next);
    saveDay(next);
    setMessage('');
  };

  const { viewings } = state;
  // Dropped pins and address checks vanish on reload, so their bookings would be lost
  const choices = useMemo(() => apartments.filter((a) => !a.id.startsWith('custom-')), [apartments]);
  const suggested = useMemo(() => {
    const free = choices.filter((a) => !viewings[a.id]?.viewingAt && viewings[a.id]?.status !== 'out');
    const marked = free.filter((a) => ['shortlist', 'booked'].includes(viewings[a.id]?.status ?? ''));
    return (marked.length > 0 ? marked : free.filter((a) => /viewing|shortlist|top pick/i.test(a.applicationStatus))).map((a) => a.id);
  }, [choices, viewings]);

  const booked = (id: string) => bookedOn(viewings, id, day.date);
  const otherDay = (id: string) => (viewings[id]?.viewingAt && booked(id) === null ? viewings[id].viewingAt : '');
  const bookedIds = choices.filter((a) => booked(a.id) !== null && viewings[a.id].status !== 'out' && !day.off.includes(a.id)).map((a) => a.id);
  const chosen = [...new Set([...bookedIds, ...(day.on ?? suggested)])].filter((id) => choices.some((a) => a.id === id) && !otherDay(id)).slice(0, MAX_STOPS);
  const full = chosen.length >= MAX_STOPS;
  const rows = choices.filter(
    (a) => chosen.includes(a.id) || (day.on ?? []).includes(a.id) || (isStarted(viewings[a.id]) && viewings[a.id].status !== 'out'),
  );

  const toggle = (id: string, on: boolean) => {
    const others = chosen.filter((x) => x !== id);
    change({ on: on ? [...others, id] : others, off: on ? day.off.filter((x) => x !== id) : [...new Set([...day.off, id])] });
  };
  const setTime = (id: string, time: string) =>
    state.change(id, (v) => ({
      viewingAt: time ? `${day.date}T${time}` : '',
      status: time && (v.status === 'none' || v.status === 'shortlist') ? 'booked' : !time && v.status === 'booked' ? 'shortlist' : v.status,
    }));

  const byId = useMemo(() => new Map(choices.map((a) => [a.id, a])), [choices]);
  const startAt = day.from === 'first' ? null : starts.find((s) => s.id === day.from) ?? null;
  const cache = useRef({ net: network, routes: new Map<string, RouteProfile | null>() });
  if (cache.current.net !== network) cache.current = { net: network, routes: new Map() };
  const route = (a: Apartment | Destination, b: Apartment | Destination): RouteProfile | null => {
    const key = (x: Apartment | Destination) => `${x.id}@${x.lng},${x.lat}`;
    const { routes } = cache.current;
    const there = `${key(a)}>${key(b)}`;
    if (!routes.has(there)) {
      const r = network && routeOnNetwork(network, a, b);
      routes.set(there, r);
      routes.set(`${key(b)}>${key(a)}`, r && reverseRoute(r));
    }
    return routes.get(there) ?? null;
  };

  const timeKey = chosen.map((id) => `${id}=${booked(id)}`).join('|');
  const result = useMemo(() => {
    if (!network) return null;
    const all = chosen.map((id) => byId.get(id)!);
    // Everything has to be reachable from one place: the start, or the first routable viewing in the list
    const hub = startAt ?? all.find((a) => snapAddress(network, a) !== null) ?? all[0];
    const reachable = hub ? all.filter((a) => a === hub || route(hub, a) !== null) : [];
    const away = all.filter((a) => !reachable.includes(a));
    const plan = planDay(
      reachable.map((a) => ({ id: a.id, booked: booked(a.id) })),
      toMinutes(day.start),
      day.minutes,
      (from, to) => {
        const a = from === null ? startAt : reachable[from];
        const r = a && route(a, reachable[to]);
        return r ? { minutes: Math.ceil(r.durationSec / 60), climbM: r.outboundAscentM } : { minutes: 0, climbM: 0 };
      },
    );
    const points: { name: string; at: Apartment | Destination }[] = [
      ...(startAt ? [{ name: startAt.shortName, at: startAt }] : []),
      ...plan.map((p) => ({ name: byId.get(p.id)!.name, at: byId.get(p.id)! })),
    ];
    const legs: Leg[] = points.slice(1).map((p, i) => ({ from: points[i].name, to: p.name, route: route(points[i].at, p.at)! }));
    return { plan, away, legs };
    // `route` and `booked` read what is listed here
  }, [network, timeKey, byId, startAt, day.start, day.minutes, day.date]);

  const plan = result?.plan ?? [];
  const legs = result?.legs ?? [];
  const last = plan[plan.length - 1];
  const legOffset = startAt ? 0 : -1;
  const sum = (f: (l: Leg) => number) => Math.round(legs.reduce((n, l) => n + f(l), 0));

  const copy = async () => {
    const text = [
      `Viewings on ${dayName(day.date)} (Auckland time)`,
      ...plan.map((p, i) => {
        const a = byId.get(p.id)!;
        const leg = legs[i + legOffset];
        return `${clock(p.begin)}  ${a.name}, ${a.address}${p.booked === null ? ' (not booked yet)' : ''}${leg ? `. ${p.walkMin} min walk from ${leg.from}` : ''}`;
      }),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Plan copied.');
    } catch {
      window.prompt('Copy the plan:', text);
    }
  };

  return (
    <div className="flex-1 overflow-auto md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:overflow-hidden">
      <div className="space-y-3 px-4 py-3 md:overflow-y-auto md:border-r md:border-slate-800">
        <div className="grid grid-cols-2 gap-2 text-xs text-slate-300">
          <label className="min-w-0">
            Day
            <input type="date" min={aucklandDate()} value={day.date} onChange={(e) => e.target.value && change({ date: e.target.value })} className={FIELD} />
          </label>
          <label className="min-w-0">
            Start (Auckland time)
            <input type="time" value={day.start} onChange={(e) => e.target.value && change({ start: e.target.value })} className={FIELD} />
          </label>
          <label className="min-w-0">
            Start from
            <select value={startAt ? day.from : 'first'} onChange={(e) => change({ from: e.target.value })} className={FIELD}>
              <option value="first">The first viewing</option>
              {starts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="min-w-0">
            Each viewing
            <select value={day.minutes} onChange={(e) => change({ minutes: Number(e.target.value) })} className={FIELD}>
              {[...new Set([10, 15, 20, 30, 45, 60, day.minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
        </div>

        <div>
          <h3 className="text-sm font-bold">Apartments to see ({chosen.length})</h3>
          <p className="text-xs text-slate-400">Fill in a time only if the agent has confirmed it. The others are fitted around it.</p>
          <ul className="mt-1.5 divide-y divide-slate-800">
            {rows.map((a) => {
              const on = chosen.includes(a.id);
              const other = otherDay(a.id);
              const at = viewings[a.id]?.viewingAt.slice(11, 16) ?? '';
              return (
                <li key={a.id} className="flex items-center gap-2 py-1">
                  <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!!other || (!on && full)}
                      onChange={(e) => toggle(a.id, e.target.checked)}
                      className="h-5 w-5 shrink-0 accent-sky-500"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{a.name}</span>
                      <span className={`block truncate text-xs ${a.listingGone ? 'text-amber-200' : 'text-slate-400'}`}>
                        {other ? `Booked for ${viewingTime(other)}` : a.listingGone ? 'Not advertised when last checked' : a.address}
                      </span>
                    </span>
                  </label>
                  {on && (
                    <span className="flex shrink-0 items-center">
                      <input
                        type="time"
                        aria-label={`Booked time for ${a.name}`}
                        value={booked(a.id) === null ? '' : at}
                        onChange={(e) => setTime(a.id, e.target.value)}
                        className="min-h-10 w-[7.25rem] rounded-lg border border-slate-700 bg-slate-950 px-2 text-sm [color-scheme:dark]"
                      />
                      {booked(a.id) !== null && (
                        <button type="button" aria-label={`Clear the booked time for ${a.name}`} onClick={() => setTime(a.id, '')} className="flex h-10 w-11 items-center justify-center text-slate-400 hover:text-white">
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <select
            value=""
            aria-label="Add an apartment to the day"
            disabled={full}
            onChange={(e) => e.target.value && toggle(e.target.value, true)}
            className={`${FIELD} mt-2`}
          >
            <option value="">{full ? `${MAX_STOPS} is the most for one day` : 'Add an apartment…'}</option>
            {[
              ['My list', choices.filter((a) => !a.building)] as const,
              ['All buildings', choices.filter((a) => a.building)] as const,
            ].map(([label, list]) => list.length > 0 && (
              <optgroup key={label} label={label}>
                {list.filter((a) => !rows.includes(a)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <div className="border-t border-slate-800 px-4 py-3 md:overflow-y-auto md:border-t-0">
        <h3 className="text-sm font-bold">{dayName(day.date)}</h3>
        {!network ? (
          <p role="status" className="mt-2 text-sm text-slate-300">
            {networkFailed ? 'Street data did not load, so walks can’t be planned. Reload the page to try again.' : 'Loading streets…'}
          </p>
        ) : chosen.length === 0 ? (
          <p className="mt-2 text-sm text-slate-300">Tick or add the apartments you want to see. The order and times appear here.</p>
        ) : (
          <>
            {legs.length > 0 && last && (
              <p className="text-xs text-slate-400">
                {sum((l) => l.route.durationSec / 60)} min of walking, {(sum((l) => l.route.distanceM) / 1000).toFixed(1)} km, up {sum((l) => l.route.outboundAscentM)} m. Done by {clock(last.end)}.
              </p>
            )}
            <ol className="mt-2.5">
              {plan.map((p, i) => {
                const a = byId.get(p.id)!;
                const leg = legs[i + legOffset];
                return (
                  <li key={p.id}>
                    {leg && (
                      <p className="ml-[1.05rem] border-l-2 border-dashed border-slate-700 py-1.5 pl-6 text-xs text-slate-400">
                        {i === 0 && `From ${leg.from}: `}{p.walkMin} min walk, {Math.round(leg.route.distanceM)} m, up {Math.round(leg.route.outboundAscentM)} m
                        {leg.route.peakGradePct > 10 && <span className="text-rose-300">, steepest {leg.route.peakGradePct.toFixed(0)}%</span>}
                        {p.waitMin >= 10 && <span className="block text-sky-200">{p.waitMin} min free before this viewing</span>}
                      </p>
                    )}
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500 text-sm font-extrabold text-slate-950">{i + 1}</span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{a.name}</p>
                        <p className="text-xs text-slate-300">
                          {clock(p.begin)} to {clock(p.end)}, {p.booked === null ? <span className="text-amber-200">not booked yet</span> : <span className="text-emerald-300">booked</span>}
                        </p>
                        {p.lateMin > 0 && (
                          <p className="text-xs font-semibold text-rose-300">
                            {p.lateMin <= SPARE_MIN ? 'No spare time to get here.' : `You would be about ${p.lateMin - SPARE_MIN} min late.`}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
            {result!.away.length > 0 && (
              <p className="mt-3 text-xs text-amber-200">
                Left out, because no step-free walk was found: {result!.away.map((a) => a.name).join(', ')}.
              </p>
            )}
            {plan.length === 0 && (
              <p className="mt-3 text-xs text-amber-200">
                No step-free walk connects the chosen starting point to these apartments. Choose another starting point.
              </p>
            )}
            {last && last.end > 1440 && <p className="mt-3 text-xs text-amber-200">This runs past midnight. Start earlier or see fewer apartments.</p>}

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={legs.length === 0}
                onClick={() =>
                  onShow({
                    route: joinRoutes(legs.map((l) => l.route), 'viewings'),
                    legs,
                    stops: plan.map((p) => ({ name: byId.get(p.id)!.name, lng: byId.get(p.id)!.lng, lat: byId.get(p.id)!.lat })),
                  })
                }
                className="flex min-h-10 items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <MapIcon className="h-4 w-4" aria-hidden />
                Show on the map
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownload(
                    `viewings-${day.date}.ics`,
                    calendarFile(day.date, plan.map((p) => ({ name: byId.get(p.id)!.name, address: byId.get(p.id)!.address, begin: p.begin, end: p.end, booked: p.booked !== null }))),
                    'text/calendar',
                  );
                  setMessage('Calendar file saved to your downloads. Open it to add the viewings.');
                }}
                className={TOOL}
              >
                <CalendarPlus className="h-4 w-4" aria-hidden />
                Add to calendar
              </button>
              <button type="button" onClick={() => void copy()} className={TOOL}>
                <Copy className="h-4 w-4" aria-hidden />
                Copy plan
              </button>
            </div>
            {message && <p role="status" className="mt-2 text-xs text-sky-200">{message}</p>}
            <p className="mt-3 text-xs text-slate-400">
              Walks avoid steps, at stroller pace, with {SPARE_MIN} spare minutes each. The order keeps booked times, then saves walking, climbing and
              waiting. Nothing is sent to agents, so book the open times yourself. Saved on this device only.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
