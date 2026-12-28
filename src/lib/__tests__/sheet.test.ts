import { describe, expect, it } from 'vitest';
import { settle, type DetentStop } from '../sheet';

const stops: DetentStop[] = [
  { id: 'peek', height: 76 },
  { id: 'half', height: 400 },
  { id: 'full', height: 760 },
];

describe('settle', () => {
  it('returns to the nearest height after a slow drag', () => {
    expect(settle(370, 0, stops, 'half')).toBe('half');
    expect(settle(150, 0, stops, 'half')).toBe('peek');
    expect(settle(650, 0, stops, 'half')).toBe('full');
    expect(settle(20, 0, stops, 'peek')).toBe('closed');
  });

  it('moves one step on a short quick flick', () => {
    expect(settle(380, -0.6, stops, 'half')).toBe('peek');
    expect(settle(420, 0.6, stops, 'half')).toBe('full');
    expect(settle(70, -0.6, stops, 'peek')).toBe('closed');
  });

  it('closes a sheet that has no small size when it is pulled well down', () => {
    const list = stops.slice(1);
    expect(settle(150, 0, list, 'half')).toBe('closed');
    expect(settle(300, 0, list, 'half')).toBe('half');
  });

  it('does not go past the tallest size', () => {
    expect(settle(760, 2, stops, 'full')).toBe('full');
  });
});
