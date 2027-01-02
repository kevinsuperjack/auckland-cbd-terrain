import { useEffect, useRef, useState } from 'react';
import type { Apartment } from '../types';

const BATCH_MS = 20;

/**
 * Works something out for a long list in short bursts, so the page keeps responding. `compute` must be stable
 * (useCallback); a new one starts again. Passing null pauses computation while preserving the last completed result
 * until `items` or a non-null `compute` actually changes.
 */
export function useBatched<T>(items: Apartment[], compute: ((item: Apartment) => T | null) | null) {
  const [state, setState] = useState<{ values: Record<string, T>; done: number }>({ values: {}, done: 0 });
  const lastKeyRef = useRef<{ items: Apartment[]; compute: ((item: Apartment) => T | null) | null }>({
    items,
    compute: null,
  });

  useEffect(() => {
    if (lastKeyRef.current.items !== items) {
      lastKeyRef.current = { items, compute: null };
      setState({ values: {}, done: 0 });
    }
    if (!compute || items.length === 0) return;
    if (lastKeyRef.current.compute === compute && lastKeyRef.current.items === items) return;

    lastKeyRef.current = { items, compute };
    setState({ values: {}, done: 0 });
    const values: Record<string, T> = {};
    let i = 0;
    let shown = performance.now();
    let timer = 0;
    const run = () => {
      const start = performance.now();
      while (i < items.length && performance.now() - start < BATCH_MS) {
        const value = compute(items[i]);
        if (value !== null) values[items[i].id] = value;
        i++;
      }
      if (i >= items.length) {
        setState({ values, done: i });
        return;
      }
      // Only the count while working: redrawing the list for each result would take longer than the work
      if (performance.now() - shown > 300) {
        shown = performance.now();
        setState((s) => ({ ...s, done: i }));
      }
      timer = window.setTimeout(run, 0);
    };
    timer = window.setTimeout(run, 0);
    return () => window.clearTimeout(timer);
  }, [items, compute]);
  return state;
}
