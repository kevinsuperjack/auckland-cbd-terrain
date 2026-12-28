/** Resting heights of a phone sheet. `fit` is as tall as its content, up to a limit. */
export type Detent = 'peek' | 'half' | 'full' | 'fit';

export interface DetentStop {
  id: Detent;
  height: number;
}

/** How far a flick carries on after the finger lifts, in milliseconds of its speed */
const GLIDE_MS = 200;
/** Faster than this (px per ms) always moves at least one stop */
const FLICK = 0.45;

/**
 * Where a sheet comes to rest when the finger lifts.
 * @param height sheet height at release
 * @param velocity px per ms, positive when the sheet is growing
 * @param from the stop it was dragged from
 * @returns the stop to rest at, or 'closed'
 */
export function settle(height: number, velocity: number, stops: DetentStop[], from: Detent): Detent | 'closed' {
  const all: { id: Detent | 'closed'; height: number }[] = [
    { id: 'closed' as const, height: 0 },
    ...[...stops].sort((a, b) => a.height - b.height),
  ];
  const aim = height + velocity * GLIDE_MS;
  const nearest = all.reduce((best, s) => (Math.abs(s.height - aim) < Math.abs(best.height - aim) ? s : best));
  if (nearest.id === from && Math.abs(velocity) > FLICK) {
    const i = all.findIndex((s) => s.id === from) + Math.sign(velocity);
    return all[Math.max(0, Math.min(all.length - 1, i))].id;
  }
  return nearest.id;
}
