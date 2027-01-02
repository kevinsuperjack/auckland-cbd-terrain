import React, { useRef, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { areaRentFor } from '../lib/areaRent';
import type { ChildcareNear } from '../lib/childcare';
import { findingText, FLOOD_LEVEL } from '../lib/flood';
import { getPhoto, isPhoto, putPhoto } from '../lib/photoStore';
import { walkMinutes } from '../lib/places';
import {
  CHECKS, cleanViewings, compareViewings, countRatings, isStarted, mergeViewings, RATINGS, RED_FLAGS, STATUSES, viewingTime, type Viewing,
} from '../lib/viewings';
import type { StreetNetwork } from '../lib/network';
import type { EverydayPlan } from '../lib/everyday';
import { NOISE_STYLE, type NoiseProfile } from '../lib/noise';
import type { Apartment, ApartmentEffortSummary, Destination } from '../types';
import type { FloodResults } from './FloodPanel';
import { DayPlanner, type DayTour } from './DayPlanner';
import { FinalistShowdown } from './FinalistShowdown';
import { useDialog } from './useDialog';
import { Photo, RATING_STYLE, type ViewingsState } from './ViewingChecklist';

const HEAD = 'sticky left-0 z-10 w-28 min-w-28 border-r border-slate-800 bg-slate-950 px-3 py-2 text-left align-top font-semibold text-slate-300 md:w-44 md:min-w-44';
const CELL = 'min-w-40 px-3 py-2 align-top';
const TOOL = 'flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs font-medium hover:bg-slate-700 disabled:opacity-60';
const RED_FLAG_LABEL = Object.fromEntries(RED_FLAGS.map((f) => [f.id, f.label]));

export type ViewingsTab = 'plan' | 'compare' | 'finalists';

export const ViewingsModal: React.FC<{
  /** Null while closed */
  tab: ViewingsTab | null;
  onTab: (tab: ViewingsTab) => void;
  network: StreetNetwork | null;
  networkFailed: boolean;
  starts: Destination[];
  onShowDay: (tour: DayTour) => void;
  apartments: Apartment[];
  effortByApartmentId: Record<string, ApartmentEffortSummary>;
  everydayById?: Record<string, EverydayPlan>;
  childcareByApartmentId: Record<string, ChildcareNear[]>;
  floodResults: FloodResults;
  noiseByApartmentId?: Record<string, NoiseProfile>;
  campusName: string;
  state: ViewingsState;
  onClose: () => void;
  onSelectApartment: (id: string) => void;
  onDownload: (filename: string, content: string, type: string) => void;
}> = ({ tab, onTab, network, networkFailed, starts, onShowDay, apartments, effortByApartmentId, everydayById = {}, childcareByApartmentId, floodResults, noiseByApartmentId = {}, campusName, state, onClose, onSelectApartment, onDownload }) => {
  const sheet = useRef<HTMLDivElement | null>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const backdropDown = useRef(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const open = tab !== null;
  useDialog(open, sheet, onClose);
  if (!open) return null;

  const columns = apartments
    .map((apt) => ({ apt, v: state.viewings[apt.id] }))
    .filter((c): c is { apt: Apartment; v: Viewing } => isStarted(c.v))
    .sort((a, b) => compareViewings(a.v, b.v));

  const saveBackup = async () => {
    setBusy(true);
    const photos: Record<string, string> = {};
    let missing = 0;
    for (const id of Object.values(state.viewings).flatMap((v) => v.photoIds)) {
      const photo = await getPhoto(id).catch(() => undefined);
      if (photo) photos[id] = photo;
      else missing++;
    }
    onDownload(
      `apartment-viewings-${new Date().toLocaleDateString('en-CA')}.json`,
      JSON.stringify({ kind: 'terrain-viewings', version: 1, viewings: state.viewings, photos }),
      'application/json',
    );
    setMessage(missing > 0 ? `Backup saved, but ${missing} photo(s) could not be read.` : 'Backup saved to your downloads. It holds your private notes and photos.');
    setBusy(false);
  };

  const loadBackup = async (f: File) => {
    setBusy(true);
    try {
      const data = JSON.parse(await f.text());
      if (data?.kind !== 'terrain-viewings') throw new Error('not a backup');
      const incoming = cleanViewings(data.viewings);
      let lost = 0;
      const validPhotos = new Set<string>();
      for (const id of new Set(Object.values(incoming).flatMap((v) => v.photoIds))) {
        const photo = data.photos && Object.hasOwn(data.photos, id) ? data.photos[id] : undefined;
        if (isPhoto(photo)) {
          const saved = await putPhoto(id, photo).then(() => true, () => false);
          if (saved) validPhotos.add(id);
          else lost++;
        } else {
          const existing = await getPhoto(id).catch(() => undefined);
          if (existing) validPhotos.add(id);
          else lost++;
        }
      }
      for (const v of Object.values(incoming)) {
        v.photoIds = v.photoIds.filter((id) => validPhotos.has(id));
      }
      state.replaceAll(mergeViewings(state.latest.current, incoming));
      setMessage(
        `Loaded ${Object.keys(incoming).length} checklist(s). Where both devices had one, the newer was kept.${lost > 0 ? ` ${lost} photo(s) could not be loaded.` : ''}`,
      );
    } catch {
      setMessage('That file is not a viewings backup, so nothing was changed.');
    }
    setBusy(false);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[env(safe-area-inset-bottom)] md:items-center md:p-4"
      onPointerDown={(e) => {
        backdropDown.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDown.current && e.target === e.currentTarget) onClose();
        backdropDown.current = false;
      }}
    >
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="viewings-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-7xl flex-col overflow-hidden rounded-t-[20px] border md:max-h-[92dvh] md:rounded-2xl border-slate-700 bg-slate-900 text-slate-100 shadow-2xl outline-none"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-3">
          <h2 id="viewings-modal-title" className="-order-2 min-w-0 flex-1 basis-[70%] md:order-none text-base font-bold md:basis-auto">Viewings</h2>
          <div role="tablist" aria-label="Viewings sections" className="grid w-full grid-cols-3 gap-1 rounded-lg bg-slate-950 p-1 md:w-auto">
            {([['plan', 'Plan a day'], ['compare', `Side by side (${columns.length})`], ['finalists', 'Finalists']] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => onTab(id)}
                className={`min-h-9 rounded-md px-3 text-xs font-semibold ${tab === id ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'compare' && (
            <>
          <button type="button" disabled={busy || Object.keys(state.viewings).length === 0} onClick={saveBackup} className={TOOL}>
            <Download className="h-4 w-4" aria-hidden />
            Save backup
          </button>
          <button type="button" disabled={busy} onClick={() => file.current?.click()} className={TOOL}>
            <Upload className="h-4 w-4" aria-hidden />
            Load backup
          </button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void loadBackup(f);
            }}
          />
            </>
          )}
          <button type="button" onClick={onClose} aria-label="Close viewings" className={`${TOOL} -order-1 md:order-none`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
          {message && tab === 'compare' && <p role="status" className="w-full text-xs text-sky-200">{message}</p>}
        </div>

        {tab === 'plan' ? (
          <DayPlanner
            apartments={apartments}
            network={network}
            networkFailed={networkFailed}
            starts={starts}
            state={state}
            onShow={onShowDay}
            onDownload={onDownload}
          />
        ) : tab === 'finalists' ? (
          <FinalistShowdown
            apartments={apartments}
            viewings={state.viewings}
            effortByApartmentId={effortByApartmentId}
            everydayById={everydayById}
            childcareByApartmentId={childcareByApartmentId}
            floodResults={floodResults}
            noiseByApartmentId={noiseByApartmentId}
            campusName={campusName}
            onSelectApartment={onSelectApartment}
            onClose={onClose}
          />
        ) : columns.length === 0 ? (
          <p className="p-6 text-sm text-slate-300">
            Nothing here yet. Open an apartment card, then Viewing checklist, and set a status or rate something. It will appear here next to the others.
          </p>
        ) : (
          <div className="flex-1 overflow-auto">
            <table className="border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800">
                  <th scope="col" className={HEAD}>Apartment</th>
                  {columns.map(({ apt, v }) => (
                    <th key={apt.id} scope="col" className={`${CELL} ${v.status === 'out' ? 'bg-slate-950/50 text-slate-400' : ''}`}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectApartment(apt.id);
                          onClose();
                        }}
                        className="text-left text-sm font-bold text-white hover:underline"
                      >
                        {apt.name}
                      </button>
                      <div className="font-normal text-slate-300">{STATUSES.find((s) => s.id === v.status)?.label}</div>
                      {viewingTime(v.viewingAt) && <div className="font-normal text-sky-200">{viewingTime(v.viewingAt)}</div>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                <Row label="Result" columns={columns} cell={({ v }) => {
                  const n = countRatings(v);
                  return n.answered ? `${n.good} good, ${n.ok} OK, ${n.bad} bad` : 'Not rated';
                }} />
                <Row label="Red flags" columns={columns} cell={({ v }) =>
                  v.redFlags.length > 0 ? (
                    <span className="flex flex-wrap gap-1">
                      {v.redFlags.map((f) => (
                        <span key={f} className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-rose-200">
                          {RED_FLAG_LABEL[f] ?? f}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-slate-400">None</span>
                  )
                } />
                <Row label="Night noise" columns={columns} cell={({ apt }) => {
                  const n = noiseByApartmentId[apt.id];
                  return n ? (
                    <>
                      <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-bold ${NOISE_STYLE[n.level].badge}`}>
                        {NOISE_STYLE[n.level].label}
                      </span>
                      <span className="mt-0.5 block text-slate-400">{n.summary}</span>
                    </>
                  ) : 'Not known';
                }} />
                <Row label="Weekly rent" columns={columns} cell={({ apt }) => {
                  const rent = areaRentFor(apt);
                  return (
                    <>
                      <span className="font-semibold text-white">{apt.weeklyRentNzd > 0 ? `$${apt.weeklyRentNzd}` : 'Not known'}</span>
                      {rent && <span className="block text-slate-400">Area median ${rent.median}</span>}
                    </>
                  );
                }} />
                <Row label="Walk grade" columns={columns} cell={({ apt }) => {
                  const e = effortByApartmentId[apt.id];
                  return e ? `${e.grade}, ${Math.max(1, Math.round(e.walkToCampusDurationSec / 60))} min to ${campusName}` : 'Not known';
                }} />
                <Row label="Nearest childcare" columns={columns} cell={({ apt }) => {
                  const c = childcareByApartmentId[apt.id]?.[0];
                  return c ? `${walkMinutes(c.walkM)} min, ${c.name}` : 'Not known';
                }} />
                <Row label="Flood maps" columns={columns} cell={({ apt }) => {
                  const f = floodResults[apt.id];
                  return f ? (
                    <>
                      <span className={FLOOD_LEVEL[f.level].style}>{FLOOD_LEVEL[f.level].label}</span>
                      {f.findings.map((x) => <span key={x.kind} className="block text-slate-400">{findingText(x)}</span>)}
                    </>
                  ) : 'Not known';
                }} />
                {CHECKS.map((check) => (
                  <Row key={check.id} label={check.label} columns={columns} cell={({ v }) => {
                    const r = RATINGS.find((x) => x.id === v.ratings[check.id]);
                    return r ? <span className={`rounded px-2 py-0.5 font-bold ${RATING_STYLE[r.id]}`}>{r.label}</span> : <span className="text-slate-400">Not checked</span>;
                  }} />
                ))}
                <Row label="Healthy Homes statement" columns={columns} cell={({ v }) => (v.healthyHomes ? 'Seen' : <span className="text-slate-400">Not seen</span>)} />
                <Row label="Notes" columns={columns} cell={({ v }) => <span className="block max-w-64 whitespace-pre-wrap break-words">{v.notes}</span>} />
                <Row label="Photos" columns={columns} cell={({ apt, v }) => (
                  <span className="grid w-36 grid-cols-2 gap-1">
                    {v.photoIds.map((id, i) => (
                      <Photo key={id} id={id} label={`Photo ${i + 1} of ${apt.name}`} className="h-16 w-full rounded" />
                    ))}
                  </span>
                )} />
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

type Column = { apt: Apartment; v: Viewing };
const Row: React.FC<{ label: string; columns: Column[]; cell: (c: Column) => React.ReactNode }> = ({ label, columns, cell }) => (
  <tr>
    <th scope="row" className={HEAD}>{label}</th>
    {columns.map((c) => (
      <td key={c.apt.id} className={CELL}>{cell(c)}</td>
    ))}
  </tr>
);
