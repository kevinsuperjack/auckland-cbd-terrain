import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, ChevronDown, ChevronUp, ClipboardCheck, X } from 'lucide-react';
import { deletePhoto, getPhoto, putPhoto, shrinkPhoto } from '../lib/photoStore';
import {
  CHECKS, countRatings, EMPTY_VIEWING, RATINGS, readViewings, RED_FLAGS, STATUSES, VIEWINGS_KEY, viewingTime, writeViewings,
  type Rating, type RedFlagId, type Viewing, type Viewings, type ViewingStatus,
} from '../lib/viewings';

export function useViewings() {
  const [viewings, setViewings] = useState<Viewings>(readViewings);
  const [saveFailed, setSaveFailed] = useState(false);
  const latest = useRef(viewings);

  const store = useCallback((next: Viewings) => {
    latest.current = next;
    setSaveFailed(!writeViewings(next));
    setViewings(next);
  }, []);
  const change = useCallback(
    (id: string, edit: (v: Viewing) => Partial<Viewing>) => {
      const before = latest.current[id] ?? EMPTY_VIEWING;
      store({ ...latest.current, [id]: { ...before, ...edit(before), updatedAt: Date.now() } });
    },
    [store],
  );
  // Another tab saved: show its version instead of overwriting it later
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== VIEWINGS_KEY && e.key !== null) return;
      latest.current = readViewings();
      setViewings(latest.current);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return { viewings, change, replaceAll: store, latest, saveFailed };
}
export type ViewingsState = ReturnType<typeof useViewings>;

export const RATING_STYLE: Record<Rating, string> = {
  good: 'bg-emerald-400 text-slate-950',
  ok: 'bg-amber-300 text-slate-950',
  bad: 'bg-rose-400 text-slate-950',
};

export const Photo: React.FC<{ id: string; label: string; className: string }> = ({ id, label, className }) => {
  const [src, setSrc] = useState<string | null | undefined>(null);
  useEffect(() => {
    let live = true;
    getPhoto(id).then((s) => live && setSrc(s), () => live && setSrc(undefined));
    return () => {
      live = false;
    };
  }, [id]);
  if (src === undefined) return <span className={`${className} flex items-center justify-center bg-slate-800 p-1 text-center text-xs text-slate-400`}>Photo not on this device</span>;
  return src ? <img src={src} alt={label} className={`${className} object-cover`} /> : <span className={`${className} block bg-slate-800`} />;
};

const FIELD = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100';

export const ViewingChecklist: React.FC<{ apartment: { id: string; name: string }; state: ViewingsState }> = ({ apartment, state }) => {
  const [open, setOpen] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const v = state.viewings[apartment.id] ?? EMPTY_VIEWING;
  const set = (patch: Partial<Viewing>) => state.change(apartment.id, () => patch);
  const { answered } = countRatings(v);
  const Chevron = open ? ChevronUp : ChevronDown;
  const status = STATUSES.find((s) => s.id === v.status)!;
  const summary = [
    status.label,
    v.status === 'booked' && viewingTime(v.viewingAt),
    v.redFlags.length > 0 && `${v.redFlags.length} red flag${v.redFlags.length === 1 ? '' : 's'}`,
    answered > 0 && `${answered} of ${CHECKS.length} checked`,
  ]
    .filter(Boolean)
    .join(', ');

  const toggleFlag = (flagId: RedFlagId) => {
    state.change(apartment.id, (now) => {
      const has = now.redFlags.includes(flagId);
      return {
        redFlags: has ? now.redFlags.filter((f) => f !== flagId) : [...now.redFlags, flagId],
      };
    });
  };

  const addPhotos = async (files: File[]) => {
    setPhotoError('');
    setBusy(true);
    let failed = 0;
    for (const file of files) {
      try {
        const id = `${apartment.id}-${crypto.getRandomValues(new Uint32Array(2)).join('')}`;
        await putPhoto(id, await shrinkPhoto(file));
        state.change(apartment.id, (now) => ({ photoIds: [...now.photoIds, id] }));
      } catch {
        failed++;
      }
    }
    setBusy(false);
    if (failed > 0) setPhotoError(`${failed} photo${failed > 1 ? 's' : ''} could not be saved. Try a JPEG, or free some space on this device.`);
  };

  return (
    <div className="mt-2 border-t border-slate-800/80 pt-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-10 w-full items-center gap-1.5 text-left font-semibold text-slate-200 hover:text-white"
      >
        <ClipboardCheck className="h-4 w-4 shrink-0 text-amber-300" aria-hidden />
        <span className="shrink-0">Viewing checklist</span>
        <span className="truncate font-normal text-slate-400">{summary}</span>
        <Chevron className="ml-auto h-4 w-4 shrink-0 text-slate-400" aria-hidden />
      </button>

      {open && (
        <div className="space-y-3 pb-1 pt-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-slate-300">
              Status
              <select value={v.status} onChange={(e) => set({ status: e.target.value as ViewingStatus })} className={`${FIELD} mt-0.5`}>
                {STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-slate-300">
              Viewing time
              <input type="datetime-local" value={v.viewingAt} onChange={(e) => set({ viewingAt: e.target.value })} className={`${FIELD} mt-0.5 [color-scheme:dark]`} />
            </label>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-200">
              <AlertTriangle className="h-3.5 w-3.5 text-rose-300" aria-hidden />
              Quick red flags (1-tap during viewing)
            </div>
            <div role="group" aria-label="Stroller and family red flags" className="flex flex-wrap gap-1.5">
              {RED_FLAGS.map((flag) => {
                const on = v.redFlags.includes(flag.id);
                return (
                  <button
                    key={flag.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleFlag(flag.id)}
                    className={`min-h-8 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      on
                        ? 'border-rose-400 bg-rose-500/25 text-rose-200'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {on ? `✕ ${flag.label}` : flag.label}
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="space-y-2">
            {CHECKS.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-100">{c.label}</span>
                  <span className="block text-slate-400">{c.hint}</span>
                </span>
                <span role="group" aria-label={c.label} className="flex shrink-0 overflow-hidden rounded-lg border border-slate-700">
                  {RATINGS.map((r) => {
                    const on = v.ratings[c.id] === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          state.change(apartment.id, (now) => {
                            const ratings = { ...now.ratings };
                            if (on) delete ratings[c.id];
                            else ratings[c.id] = r.id;
                            return { ratings };
                          })
                        }
                        className={`min-h-[36px] px-2.5 font-semibold ${on ? RATING_STYLE[r.id] : 'bg-slate-900 text-slate-300 hover:bg-slate-800'}`}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </span>
              </li>
            ))}
          </ul>

          <label className="flex min-h-10 items-center gap-2.5 text-slate-200">
            <input type="checkbox" checked={v.healthyHomes} onChange={(e) => set({ healthyHomes: e.target.checked })} className="h-4 w-4 accent-emerald-500" />
            I have seen the Healthy Homes statement
          </label>

          <label className="block text-slate-300">
            Notes
            <textarea value={v.notes} onChange={(e) => set({ notes: e.target.value })} rows={3} className={`${FIELD} mt-0.5`} />
          </label>

          <div>
            {v.photoIds.length > 0 && (
              <ul className="mb-2 grid grid-cols-3 gap-2">
                {v.photoIds.map((id, i) => (
                  <li key={id} className="relative">
                    <Photo id={id} label={`Photo ${i + 1} of ${apartment.name}`} className="h-20 w-full rounded-lg" />
                    {confirming === id ? (
                      <div className="absolute inset-x-1 bottom-1 flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            state.change(apartment.id, (now) => ({ photoIds: now.photoIds.filter((p) => p !== id) }));
                            deletePhoto(id).catch(() => undefined);
                            setConfirming('');
                          }}
                          className="min-h-8 flex-1 rounded bg-rose-600 px-1.5 font-semibold text-white hover:bg-rose-500"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming('')}
                          className="min-h-8 rounded bg-slate-900/95 px-2 font-semibold text-slate-200 hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-round-btn
                        aria-label={`Delete photo ${i + 1}`}
                        onClick={() => setConfirming(id)}
                        className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-slate-950/85 text-white hover:bg-rose-600"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length > 0) void addPhotos(files);
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-60"
            >
              <Camera className="h-4 w-4" aria-hidden />
              {busy ? 'Saving…' : 'Add photos'}
            </button>
            {photoError && <p role="alert" className="mt-1.5 text-amber-200">{photoError}</p>}
          </div>

          {state.saveFailed ? (
            <p role="alert" className="text-amber-200">This browser is not saving your changes. Copy your notes before you close the page.</p>
          ) : (
            <p className="text-slate-400">Saved on this device only. To move it to another device, open Viewings and save a backup.</p>
          )}
        </div>
      )}
    </div>
  );
};
