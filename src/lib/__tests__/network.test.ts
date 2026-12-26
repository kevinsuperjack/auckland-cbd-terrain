import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import apartments from '../../data/apartments.json';
import destinations from '../../data/destinations.json';
import {
  buildNetwork,
  FLAG_STEPS,
  networkToGeoJson,
  routeOnNetwork,
  samplePath,
  streetNamesIn,
  type StreetNetworkData,
} from '../network';

const LAT = -36.85;
const M_LAT = 1 / 111_195;
const M_LNG = M_LAT / Math.cos((LAT * Math.PI) / 180);
const pt = (x: number, y: number, z: number): [number, number, number] => [174.76 + x * M_LNG, LAT + y * M_LAT, z];

// A(0,0) to B(100,0): direct street is steep, the detour via y=60 is flat, and the stairs are shortest of all
function toy(): StreetNetworkData {
  return {
    slopeWindowM: 10,
    suspectPct: 25,
    nodes: [pt(0, 0, 0), pt(50, 0, 7), pt(100, 0, 0), pt(0, 60, 0), pt(100, 60, 0), pt(300, 0, 0), pt(320, 0, 0)],
    ways: [['Hill St', 'residential', 0], ['Flat St', 'residential', 0], ['Stairs', 'steps', FLAG_STEPS]],
    edges: [[0, 1, 0, 14], [1, 2, 0, -14], [0, 3, 1, 0], [3, 4, 1, 0], [4, 2, 1, 0], [0, 2, 2, 0], [2, 5, 2, 0], [5, 6, 1, 0]],
  };
}
const place = (id: string, x: number, y: number) => ({ id, lng: pt(x, y, 0)[0], lat: pt(x, y, 0)[1] });

describe('network', () => {
  it('goes over the hill when shortest is asked for, around it when flattest is, and never up the stairs', () => {
    const net = buildNetwork(toy());
    const short = routeOnNetwork(net, place('a', 0, 0), place('b', 100, 0), 0)!;
    const flat = routeOnNetwork(net, place('a', 0, 0), place('b', 100, 0), 1)!;
    expect(short.distanceM).toBeCloseTo(100, 0);
    expect(short.outboundAscentM).toBeCloseTo(7, 0);
    expect(flat.distanceM).toBeCloseTo(220, 0);
    expect(flat.outboundAscentM).toBeCloseTo(0, 1);
  });

  it('does not route to a place only reachable by stairs, or outside the mapped area', () => {
    const net = buildNetwork(toy());
    const viaStairs = routeOnNetwork(net, place('a', 0, 0), place('c', 310, 0), 0);
    expect(viaStairs).toBeNull();
    expect(routeOnNetwork(net, place('a', 0, 0), place('far', 5000, 0), 0)).toBeNull();
  });

  it('handles start and end on the same street segment', () => {
    const r = routeOnNetwork(buildNetwork(toy()), place('a', 20, 60), place('b', 80, 60), 0.5)!;
    expect(r.distanceM).toBeCloseTo(60, 0);
  });

  it('measures slope along the path, so a switchback ramp does not read as a cliff', () => {
    const samples = samplePath([pt(0, 0, 0), pt(50, 0, 2.5), pt(50, 1, 2.5), pt(0, 1, 5)]);
    for (let i = 1; i < samples.length; i++) {
      const grade = (samples[i].elevationM - samples[i - 1].elevationM) / (samples[i].distanceM - samples[i - 1].distanceM);
      expect(Math.abs(grade)).toBeLessThan(0.055);
    }
  });

  it('starts from the street named in the address rather than a closer rear lane', () => {
    expect(streetNamesIn('53 Cook St / 15 Union Street')).toEqual(['cook street', 'union street']);
    const net = buildNetwork(toy());
    const rear = { ...place('a', 50, 55), address: '10 Hill Street' };
    const r = routeOnNetwork(net, { ...rear, address: '10 Hill St' }, place('b', 100, 60), 0)!;
    expect(r).toBeTruthy();
    const data = toy();
    data.ways[0][0] = 'Hill Street';
    const named = routeOnNetwork(buildNetwork(data), rear, place('b', 100, 60), 0)!;
    expect(named.points[0].lat).toBeCloseTo(LAT, 5);
  });

  it('flags implausible slopes and steps', () => {
    const data = toy();
    data.edges[0][3] = 60;
    const f = networkToGeoJson(buildNetwork(data)).features;
    expect(f[0].properties.suspect).toBe(true);
    expect(f[5].properties.steps).toBe(true);
    expect(f[5].properties.suspect).toBe(false);
  });

  it('on real data: the flattest route never climbs more, or has more >10% slope, than the shortest', () => {
    const net = buildNetwork(JSON.parse(readFileSync('public/data/street-network.json', 'utf8')));
    for (const a of apartments) {
      for (const d of destinations) {
        const s = routeOnNetwork(net, a, d, 0)!;
        const f = routeOnNetwork(net, a, d, 1)!;
        const label = `${a.id} to ${d.id}`;
        expect(f.outboundAscentM + f.outboundDescentM, label).toBeLessThanOrEqual(s.outboundAscentM + s.outboundDescentM + 0.51);
        expect(f.steepDistance10PctM, label).toBeLessThanOrEqual(s.steepDistance10PctM + 0.51);
      }
    }
  }, 30_000);
});
