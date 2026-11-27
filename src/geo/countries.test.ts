/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildCountryIndex, type Topology } from './countries';

const topo = JSON.parse(readFileSync(new URL('../../public/data/countries-50m.json', import.meta.url), 'utf8')) as Topology;
const idx = buildCountryIndex(topo);
const name = (lat: number, lng: number, tol = 0) => idx.lookup({ lat, lng }, tol)?.name ?? null;

describe('country lookup', () => {
  it('finds the country a point is in', () => {
    expect(name(51.5074, -0.1278)).toBe('United Kingdom');
    expect(name(48.8566, 2.3522)).toBe('France');
    expect(name(39.0, -98.0)).toBe('United States of America'); // Kansas (Manhattan's coast is too fine for 1:50m)
    expect(name(-33.8688, 151.2093)).toBe('Australia');
    expect(name(35.6762, 139.6503)).toBe('Japan');
    expect(name(-15.79, -47.88)).toBe('Brazil'); // Brasília
    expect(name(49.6116, 6.1319)).toBe('Luxembourg');
    expect(name(64.1466, -21.9426)).toBe('Iceland');
  });
  it('handles holes: Lesotho inside South Africa', () => {
    expect(name(-29.31, 27.48)).toBe('Lesotho');
    expect(name(-26.2, 28.04)).toBe('South Africa');
  });
  it('handles countries across the antimeridian', () => {
    expect(name(66.0, 172.0)).toBe('Russia'); // Chukotka, west of 180°
    expect(name(66.0, -175.0)).toBe('Russia'); // Chukotka, east of 180°
    expect(name(-17.8, 178.0)).toBe('Fiji');
    expect(name(62.0, 100.0)).toBe('Russia');
  });
  it('snaps points just off a coarse coastline to the nearest country, within a tolerance', () => {
    expect(name(-22.9068, -43.1729)).toBeNull(); // Rio sits on a bay the 1:50m coast misses
    expect(name(-22.9068, -43.1729, 25)).toBe('Brazil');
    expect(name(40.7128, -74.006, 25)).toBe('United States of America');
    expect(name(0, -30, 25)).toBeNull(); // mid-Atlantic stays at sea
    expect(name(-19.15, 180, 25)).toBe('Fiji'); // either side of the date line
    expect(name(-19.15, -180, 25)).toBe('Fiji');
  });
  it('returns null at sea', () => {
    expect(name(0, -30)).toBeNull();
    expect(name(50.2, -1.5)).toBeNull(); // English Channel
  });
  it('knows which countries share a border', () => {
    const fr = idx.lookup({ lat: 48.8566, lng: 2.3522 })!;
    const n = [...idx.neighbours(fr.id)].map((id) => idx.byId(id)?.name);
    expect(n).toEqual(expect.arrayContaining(['Belgium', 'Germany', 'Spain', 'Switzerland', 'Italy']));
    expect(n).not.toContain('United Kingdom');
    const uk = idx.lookup({ lat: 51.5, lng: -0.12 })!;
    expect([...idx.neighbours(uk.id)].map((id) => idx.byId(id)?.name)).toContain('Ireland');
  });
});
