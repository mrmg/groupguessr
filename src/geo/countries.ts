/**
 * Which country is a point in, and which countries border it? Uses the Natural Earth
 * 1:50m borders from world-atlas (public/data/countries-50m.json, TopoJSON), decoded
 * here so we need no extra libraries and no paid geocoding API.
 */
import type { LatLng } from './geo';

export interface Topology {
  type: 'Topology';
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: [number, number][][];
  objects: {
    countries: {
      type: 'GeometryCollection';
      geometries: {
        type: 'Polygon' | 'MultiPolygon' | null;
        id?: string;
        arcs?: number[][] | number[][][];
        properties?: { name?: string };
      }[];
    };
  };
}

export interface Country {
  id: string;
  name: string;
}

export interface CountryIndex {
  /**
   * The country containing `p`. If it's just off the coast (the 1:50m coastline is coarse),
   * the nearest country within `toleranceKm` counts instead.
   */
  lookup(p: LatLng, toleranceKm?: number): Country | null;
  neighbours(id: string): ReadonlySet<string>;
  byId(id: string): Country | undefined;
}

type Ring = [number, number][];
interface Shape {
  country: Country;
  /** Each polygon: outer ring first, then holes. */
  polygons: Ring[][];
  bbox: [number, number, number, number];
}

function decodeArcs(topo: Topology): Ring[] {
  const t = topo.transform;
  return topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]): [number, number] => {
      if (!t) return [dx, dy];
      x += dx;
      y += dy;
      return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]];
    });
  });
}

function ringFrom(indexes: number[], arcs: Ring[]): Ring {
  const out: Ring = [];
  for (const i of indexes) {
    const arc = i >= 0 ? arcs[i]! : [...arcs[~i]!].reverse();
    out.push(...(out.length ? arc.slice(1) : arc));
  }
  return unwrap(out);
}

/**
 * Rings that cross the antimeridian (e.g. Russia's far east, Fiji) jump from about +180
 * to about -180. Shift such rings into 0..360 so planar ray casting works; lookups then
 * also try the point's longitude + 360.
 */
function unwrap(ring: Ring): Ring {
  const crosses = ring.some((p, i) => i > 0 && Math.abs(p[0] - ring[i - 1]![0]) > 180);
  return crosses ? ring.map(([x, y]): [number, number] => [x < 0 ? x + 360 : x, y]) : ring;
}

/** Distance in km from a point to a ring's edges, using a local flat approximation. */
function distToRingKm(x: number, y: number, ring: Ring): number {
  const kx = 111.32 * Math.cos((y * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1]!;
    const [bx, by] = ring[i]!;
    const ux = (bx - ax) * kx;
    const uy = (by - ay) * ky;
    const px = (x - ax) * kx;
    const py = (y - ay) * ky;
    const len = ux * ux + uy * uy;
    const t = len > 0 ? Math.max(0, Math.min(1, (px * ux + py * uy) / len)) : 0;
    const d = Math.hypot(px - t * ux, py - t * uy);
    if (d < best) best = d;
  }
  return best;
}

/** Even-odd ray casting in lng/lat space. */
function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function buildCountryIndex(topo: Topology): CountryIndex {
  const arcs = decodeArcs(topo);
  const shapes: Shape[] = [];
  const byId = new Map<string, Country>();
  const arcOwners = new Map<number, Set<string>>();

  for (const g of topo.objects.countries.geometries) {
    if (!g.type || !g.arcs) continue;
    const name = g.properties?.name ?? 'Unknown';
    const country: Country = { id: g.id ?? `name:${name}`, name };
    byId.set(country.id, country);
    const polys = (g.type === 'Polygon' ? [g.arcs as number[][]] : (g.arcs as number[][][])).map((poly) =>
      poly.map((ring) => {
        for (const i of ring) {
          const key = i >= 0 ? i : ~i;
          let owners = arcOwners.get(key);
          if (!owners) arcOwners.set(key, (owners = new Set()));
          owners.add(country.id);
        }
        return ringFrom(ring, arcs);
      }),
    );
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const poly of polys)
      for (const [x, y] of poly[0] ?? []) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    shapes.push({ country, polygons: polys, bbox: [minX, minY, maxX, maxY] });
  }

  const neighbours = new Map<string, Set<string>>();
  for (const owners of arcOwners.values()) {
    if (owners.size < 2) continue;
    for (const a of owners)
      for (const b of owners) {
        if (a === b) continue;
        let set = neighbours.get(a);
        if (!set) neighbours.set(a, (set = new Set()));
        set.add(b);
      }
  }
  const none: ReadonlySet<string> = new Set();

  return {
    lookup({ lat, lng }, toleranceKm = 0) {
      // Rings across the date line are stored in 0..360, so try the point's other longitude copies too.
      const xs = lng < 0 ? [lng, lng + 360] : [lng, lng - 360];
      for (const x of xs) {
        for (const s of shapes) {
          const [x0, y0, x1, y1] = s.bbox;
          if (x < x0 || x > x1 || lat < y0 || lat > y1) continue;
          for (const [outer, ...holes] of s.polygons) {
            if (outer && inRing(x, lat, outer) && !holes.some((h) => inRing(x, lat, h))) return s.country;
          }
        }
      }
      if (toleranceKm <= 0) return null;
      // Not inside any country: take the nearest coast within the tolerance.
      const dLat = toleranceKm / 110;
      const dLng = toleranceKm / (111 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
      let best: Country | null = null;
      let bestKm = toleranceKm;
      for (const x of xs) {
        for (const s of shapes) {
          const [x0, y0, x1, y1] = s.bbox;
          if (x < x0 - dLng || x > x1 + dLng || lat < y0 - dLat || lat > y1 + dLat) continue;
          for (const poly of s.polygons) {
            const d = distToRingKm(x, lat, poly[0] ?? []);
            if (d <= bestKm) {
              bestKm = d;
              best = s.country;
            }
          }
        }
      }
      return best;
    },
    neighbours: (id) => neighbours.get(id) ?? none,
    byId: (id) => byId.get(id),
  };
}

let loading: Promise<CountryIndex | null> | null = null;

/** Fetch and index the borders once. Resolves to null if they can't be loaded (country achievements are then skipped). */
export function loadCountries(url = `${import.meta.env.BASE_URL}data/countries-50m.json`): Promise<CountryIndex | null> {
  return (loading ??= fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<Topology>) : Promise.reject(new Error(String(r.status)))))
    .then(buildCountryIndex)
    .catch((e: unknown) => {
      console.warn('Country borders unavailable; country achievements are off.', e);
      return null;
    }));
}
