import React from 'react';
import type { Childcare } from '../lib/childcare';
import type { EverydayPlan, EverydaySettings, Leg } from '../lib/everyday';
import type { Destination } from '../types';

const FIELD = 'mt-0.5 min-h-9 w-full min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100';

/** Each walk of a longer day: where to, how long and how steep */
export const RouteLegs: React.FC<{ legs: Leg[]; label: string }> = ({ legs, label }) => (
  <ol aria-label={label} className="grid gap-1.5 md:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
    {legs.map((l, i) => (
      <li key={i} className="flex items-baseline justify-between gap-3 rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs ring-1 ring-slate-800 md:block">
        <span className="min-w-0 truncate font-semibold text-slate-100 md:block">
          <span className="sr-only">From {l.from} </span>
          to {l.to === 'Home' ? 'home' : l.to}
        </span>
        <span className="shrink-0 text-slate-400">
          {Math.max(1, Math.ceil(l.route.durationSec / 60))} min, up {Math.round(l.route.outboundAscentM)} m
          {l.route.steepDistance10PctM >= 10 && <span className="text-rose-300">, {Math.round(l.route.steepDistance10PctM)} m over 10%</span>}
        </span>
      </li>
    ))}
  </ol>
);

export const EverydayDetails: React.FC<{
  plan: EverydayPlan | null;
  /** False until streets and childcare have loaded */
  ready: boolean;
  failed: boolean;
  onRetry: () => void;
  settings: EverydaySettings;
  onChange: (s: EverydaySettings) => void;
  centres: Childcare[];
  shops: Destination[];
}> = ({ plan, ready, failed, onRetry, settings, onChange, centres, shops }) => {
  const listed = centres.filter((c) => !settings.under2 || c.placesUnder2 > 0 || c.id === settings.centre);
  return (
    <div className="space-y-2.5">
      {failed ? (
        <p role="alert" className="text-xs text-amber-200">
          Childcare centres did not load.{' '}
          <button type="button" onClick={onRetry} className="min-h-9 font-semibold text-sky-300 underline">Try again</button>
        </p>
      ) : !ready ? (
        <p role="status" className="text-xs text-slate-400">Working out the day…</p>
      ) : plan ? (
        <RouteLegs legs={plan.legs} label="Walks in the everyday route" />
      ) : (
        <p role="status" className="text-xs text-amber-200">
          This day can't be walked without steps on the mapped streets. Try another centre or supermarket.
        </p>
      )}
      <div className="grid gap-2 md:grid-cols-[2fr_1fr_auto] md:items-end">
        <label className="min-w-0 text-xs text-slate-300">
          Childcare
          <select value={settings.centre} onChange={(e) => onChange({ ...settings, centre: e.target.value })} className={FIELD}>
            <option value="auto">Easiest for each apartment{settings.centre === 'auto' && plan?.centre ? `: ${plan.centre.name}` : ''}</option>
            <option value="none">No childcare</option>
            {listed.map((c) => (
              <option key={c.id} value={c.id}>{c.name}, {c.address}</option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-xs text-slate-300">
          Supermarket
          <select value={settings.shop} onChange={(e) => onChange({ ...settings, shop: e.target.value })} className={FIELD}>
            <option value="auto">Easiest for each apartment{settings.shop === 'auto' && plan?.shop ? `: ${plan.shop.shortName}` : ''}</option>
            <option value="none">No supermarket</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="flex min-h-9 items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={settings.under2}
            disabled={settings.centre !== 'auto'}
            onChange={(e) => onChange({ ...settings, under2: e.target.checked })}
            className="h-4 w-4 accent-sky-500"
          />
          Must take under 2s
        </label>
      </div>
      <p className="text-xs text-slate-400">
        These choices apply to every apartment. The grade uses the same points as the campus grade. "Easiest" is about the walk and
        doesn't know about vacancies, so call a centre first.
      </p>
    </div>
  );
};
