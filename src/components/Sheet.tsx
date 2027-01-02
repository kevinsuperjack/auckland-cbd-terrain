import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { settle, type Detent } from '../lib/sheet';

const PHONE = '(max-width: 767.98px), (max-height: 499.98px)';
/** A phone on its side: sheets sit at the left and use the whole height */
const SIDEWAYS = '(min-width: 600px) and (max-height: 499.98px)';
export const isSideways = () => typeof window !== 'undefined' && window.matchMedia(SIDEWAYS).matches;
/** Share of the screen above the tab bar that a half-open sheet takes; `--sheet-half` in index.css is the same */
export const halfShare = () => (isSideways() ? 0.96 : 0.54);
export const SIDE_SHEET_PX = 384;
const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  const sw = window.matchMedia(SIDEWAYS);
  mq.addEventListener('change', cb);
  sw.addEventListener('change', cb);
  window.addEventListener('resize', cb);
  return () => {
    mq.removeEventListener('change', cb);
    sw.removeEventListener('change', cb);
    window.removeEventListener('resize', cb);
  };
};
export const isPhone = () => typeof window !== 'undefined' && window.matchMedia(PHONE).matches;
/** True while the phone layout is showing (the same rule Tailwind calls below `md`) */
export const useIsPhone = () => useSyncExternalStore(subscribe, isPhone, () => false);

export const PEEK_PX = 80;
const HEIGHT: Record<Detent, string> = {
  peek: `${PEEK_PX}px`,
  half: 'min(calc(100dvh - var(--sheet-bottom) - 0.75rem - env(safe-area-inset-top, 0px)), calc((100dvh - var(--nav-height)) * var(--sheet-half)))',
  full: 'calc(100dvh - var(--sheet-bottom) - 0.75rem - env(safe-area-inset-top, 0px))',
  fit: 'auto',
};
const DRAG_START_PX = 6;

/** The list panels beside the map on a computer */
export const SIDE_PANEL =
  'absolute z-10 flex flex-col border border-slate-700 bg-slate-950/95 text-slate-100 shadow-2xl bottom-3 left-3 top-[7.5rem] w-80 rounded-xl overflow-hidden';
export const LIST_DETENTS: Detent[] = ['peek', 'half', 'full'];

export interface ListSheet {
  open: boolean;
  detent: Detent;
  onDetent: (d: Detent) => void;
}

interface SheetProps {
  /** Accessible name of the region */
  label: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** Buttons shown before the close button on a phone */
  actions?: React.ReactNode;
  closeLabel: string;
  onClose: () => void;
  /** Phone only: whether the sheet is up. On a computer the panel always shows. */
  open?: boolean;
  detent?: Detent;
  detents?: Detent[];
  onDetent?: (d: Detent) => void;
  /** Phone stacking order */
  z?: string;
  /** Classes on a computer, where this is an ordinary panel */
  desktopClass: string;
  /** Show the title and close button on a computer too */
  desktopHeader?: boolean;
  desktopClose?: boolean;
  /** Scroll area classes on a computer */
  desktopBodyClass?: string;
  children: React.ReactNode;
}

/**
 * One panel, two forms. On a phone it is a bottom sheet: drag it by the top edge, swipe it down to
 * shrink or close it, or use the close button. On a computer it is a normal panel.
 */
export const Sheet: React.FC<SheetProps> = ({
  label, title, sub, actions, closeLabel, onClose, open = true, detent = 'fit', detents = ['fit'], onDetent,
  z = 'z-30', desktopClass, desktopHeader = false, desktopClose = true, desktopBodyClass = '', children,
}) => {
  const phone = useIsPhone();
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; h: number; on: boolean; at: number; lastY: number; v: number } | null>(null);
  const suppressClick = useRef(false);
  const closingRef = useRef(false);
  const timersRef = useRef<{ click?: number; close?: number }>({});

  const live = useRef({ detent, detents, onDetent, onClose });
  useLayoutEffect(() => {
    live.current = { detent, detents, onDetent, onClose };
  });

  useEffect(() => {
    if (open) {
      closingRef.current = false;
      if (timersRef.current.close) {
        window.clearTimeout(timersRef.current.close);
        timersRef.current.close = undefined;
      }
    } else if (phone && root.current?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  }, [open, phone]);

  useEffect(() => {
    return () => {
      if (timersRef.current.click) window.clearTimeout(timersRef.current.click);
      if (timersRef.current.close) window.clearTimeout(timersRef.current.close);
    };
  }, []);

  const begin = (x: number, y: number) => {
    drag.current = { x, y, h: root.current?.offsetHeight ?? 0, on: false, at: performance.now(), lastY: y, v: 0 };
  };
  /** @returns true while the sheet is following the finger */
  const move = (y: number) => {
    const d = drag.current;
    const el = root.current;
    if (!d || !el) return false;
    if (!d.on) {
      if (Math.abs(y - d.y) < DRAG_START_PX) return false;
      d.on = true;
      setDragging(true);
    }
    const now = performance.now();
    if (now > d.at) d.v = 0.6 * d.v + 0.4 * ((d.lastY - y) / (now - d.at));
    d.at = now;
    d.lastY = y;
    const grow = d.y - y;
    if (live.current.detent === 'fit') {
      el.style.transform = `translateY(${Math.max(0, -grow)}px)`; // its height belongs to the content
    } else {
      const max = window.innerHeight - 12 - (window.innerHeight - el.getBoundingClientRect().bottom);
      el.style.height = `${Math.max(0, Math.min(max, d.h + grow))}px`;
    }
    return true;
  };
  const end = () => {
    const d = drag.current;
    const el = root.current;
    drag.current = null;
    if (timersRef.current.click) window.clearTimeout(timersRef.current.click);
    timersRef.current.click = window.setTimeout(() => {
      suppressClick.current = false; // a later keyboard or screen reader press must still work
    }, 100);
    if (!d?.on || !el) return;
    const { detent: from, detents: ids, onDetent: change, onClose: close } = live.current;
    const v = performance.now() - d.at > 80 ? 0 : d.v; // held still before letting go
    const height = Math.max(0, d.h + d.y - d.lastY);
    let to: Detent | 'closed';
    if (from === 'fit') {
      to = settle(Math.min(height, d.h), v, [{ id: 'fit', height: d.h }], from);
    } else {
      const bottom = window.innerHeight - el.getBoundingClientRect().bottom;
      const room = window.innerHeight - bottom;
      const px: Record<Detent, number> = { peek: PEEK_PX, half: room * halfShare(), full: room - 12, fit: d.h };
      to = settle(height, v, ids.map((id) => ({ id, height: px[id] })), from);
    }
    if (to === 'closed') closingRef.current = true;
    // Put the resting style back first; the transition then runs from where the finger left it
    setDragging(false);
    requestAnimationFrame(() => {
      if (to === 'closed') {
        el.style.height = HEIGHT[from];
        el.style.transform = 'translateY(110%)';
        if (timersRef.current.close) window.clearTimeout(timersRef.current.close);
        timersRef.current.close = window.setTimeout(() => {
          closingRef.current = false;
          close();
        }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
      } else {
        el.style.transform = '';
        el.style.height = HEIGHT[to];
        if (to !== from) change?.(to);
      }
    });
  };

  // Pulling the content down when it is already at the top moves the sheet instead
  useEffect(() => {
    const el = body.current;
    if (!phone || !el) return;
    let mode: 'undecided' | 'scroll' | 'drag' = 'scroll';
    const start = (e: TouchEvent) => {
      if (drag.current?.on) return; // a second finger does not interrupt a drag
      const target = e.target as HTMLElement;
      mode =
        e.touches.length > 1 || target.closest('input[type="range"], [data-no-sheet-drag], svg')
          ? 'scroll'
          : 'undecided';
      for (let n: HTMLElement | null = target; mode === 'undecided' && n; n = n.parentElement) {
        if (n.scrollTop > 0) mode = 'scroll';
        if (n === el) break;
      }
      if (mode === 'undecided') begin(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onMove = (e: TouchEvent) => {
      const d = drag.current;
      if (mode === 'scroll' || !d) return;
      const { clientX: x, clientY: y } = e.touches[0];
      if (mode === 'undecided') {
        const down = y - d.y;
        if (Math.abs(down) < DRAG_START_PX && Math.abs(x - d.x) < DRAG_START_PX) return;
        mode = down > Math.abs(x - d.x) ? 'drag' : 'scroll';
        if (mode === 'scroll') {
          drag.current = null;
          return;
        }
      }
      if (e.cancelable) e.preventDefault();
      move(y);
    };
    const stop = (e: TouchEvent) => {
      if (e.touches.length > 0 && drag.current?.on) return; // one finger is still down
      if (mode === 'drag') end();
      drag.current = null;
      mode = 'scroll';
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', stop);
    el.addEventListener('touchcancel', stop);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', stop);
      el.removeEventListener('touchcancel', stop);
      drag.current = null;
      setDragging(false); // the phone was turned during a drag
    };
  }, [phone]);

  // Drags write to the style directly, so React must set it again whenever the resting height changes
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || dragging || closingRef.current) return;
    el.style.height = phone ? HEIGHT[detent] : '';
    el.style.transform = '';
  }, [phone, detent, dragging, open]);

  const steps = detents.length > 1;
  const taller = detents[detents.indexOf(detent) + 1];
  const showHeader = phone || desktopHeader;
  const sectionInert = phone && !open;
  const bodyInert = phone && (!open || (detent === 'peek' && !dragging));

  useLayoutEffect(() => {
    if (root.current) root.current.inert = sectionInert;
    if (body.current) body.current.inert = bodyInert;
  }, [sectionInert, bodyInert]);

  return (
    <section
      ref={root}
      aria-label={label}
      data-sheet={phone ? (open ? detent : 'closed') : undefined}
      onKeyDown={(e) => {
        if (phone && open && e.key === 'Escape') onClose();
      }}
      className={
        phone
          ? `phone-sheet no-print fixed inset-x-0 ${z} flex flex-col overflow-hidden rounded-t-[20px] border-t border-white/10 bg-slate-950 text-slate-100 ${dragging ? '' : 'phone-sheet-moves'} ${open ? '' : 'phone-sheet-closed'}`
          : desktopClass
      }
    >
      {showHeader && (
        <div
          className={phone ? 'shrink-0 touch-none select-none' : 'shrink-0'}
          onPointerDown={(e) => {
            if (!phone || e.button !== 0 || drag.current?.on) return; // a second finger does not restart a drag
            suppressClick.current = false;
            begin(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!phone || !drag.current) return;
            if (move(e.clientY) && !suppressClick.current) {
              suppressClick.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }}
          onPointerUp={end}
          onPointerCancel={end}
          onClickCapture={(e) => {
            // The end of a drag is not a tap on whatever was under the finger
            if (suppressClick.current) {
              e.stopPropagation();
              e.preventDefault();
              suppressClick.current = false;
            }
          }}
        >
          {phone && <div aria-hidden className="mx-auto mt-1.5 h-[5px] w-9 rounded-full bg-slate-500" />}
          <div className={`flex items-center gap-1 ${phone ? 'h-[58px] pl-4 pr-2' : 'border-b border-slate-800 py-2 pl-3 pr-2'}`}>
            <div className="relative min-w-0 flex-1">
              <Heading title={title} sub={sub} phone={phone} />
              {phone && steps && (
                <button
                  type="button"
                  data-round-btn
                  aria-label={`${label} panel: ${taller ? 'expand' : 'shrink'}`}
                  className="absolute inset-0 rounded-lg"
                  onClick={() => onDetent?.(taller ?? detents[0])}
                />
              )}
            </div>
            {phone && actions}
            {(phone || desktopClose) && (
              <button
                type="button"
                data-round-btn
                onClick={onClose}
                aria-label={closeLabel}
                className={`flex shrink-0 items-center justify-center rounded-full ${phone ? 'h-11 w-11' : 'h-8 w-8 hover:bg-slate-800'}`}
              >
                <span className={phone ? 'flex h-[30px] w-[30px] items-center justify-center rounded-full bg-slate-800 text-slate-200' : ''}>
                  <X className="h-4 w-4" aria-hidden />
                </span>
              </button>
            )}
          </div>
        </div>
      )}
      <div
        ref={body}
        data-sheet-body
        className={
          phone
            ? `min-h-0 flex-1 overflow-y-auto overscroll-contain ${detent === 'peek' && !dragging ? 'invisible' : ''}`
            : desktopBodyClass
        }
      >
        {children}
      </div>
    </section>
  );
};

const Heading: React.FC<{ title: React.ReactNode; sub?: React.ReactNode; phone: boolean }> = ({ title, sub, phone }) => (
  <>
    <h2 className={`truncate font-bold ${phone ? 'text-[16px] leading-snug' : 'text-sm'}`}>{title}</h2>
    {sub && <p className={`truncate text-slate-400 ${phone ? 'text-[12px]' : 'text-xs'}`}>{sub}</p>}
  </>
);
