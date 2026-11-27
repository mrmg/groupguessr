/**
 * Messages between joiners and the host. The host is authoritative.
 * Everything arriving over the wire is validated before use.
 */
import type { Aim } from '../geo/cursor-model';
import type { LatLng } from '../geo/geo';

export type Mode = 'street' | 'map';

export interface PlayerState {
  pano: string;
  latLng: LatLng;
  aim: Aim | null;
  mode: Mode;
}

export interface RosterEntry {
  id: string;
  name: string;
  color: string;
  ink: string;
  connected: boolean;
  host: boolean;
}

export interface StartSpot {
  panoId: string;
  latLng: LatLng;
}

export type ToHost = { t: 'hello'; name: string; clientId: string } | { t: 'state'; state: PlayerState };

export type FromHost =
  | {
      t: 'welcome';
      you: string;
      mapsKey: string;
      roster: RosterEntry[];
      start: StartSpot | null;
      states: Record<string, PlayerState>;
    }
  | { t: 'roster'; roster: RosterEntry[] }
  | { t: 'start'; start: StartSpot }
  | { t: 'state'; id: string; state: PlayerState }
  | { t: 'ended'; reason: string };

export const MAX_NAME = 20;
const MAX_RAW_NAME = 40;
const MAX_ID = 64;
const MAX_TEXT = 400;

export function cleanName(s: string): string {
  const n = s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
  return n || 'Player';
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;
const isId = (v: unknown): v is string => isStr(v, MAX_ID) && v.length > 0;
const isNum = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

function latLng(v: unknown): LatLng | null {
  if (!isObj(v) || !isNum(v.lat, -90, 90) || !isNum(v.lng, -180, 180)) return null;
  return { lat: v.lat, lng: v.lng };
}

function aim(v: unknown): Aim | null | undefined {
  if (v === null) return null;
  if (!isObj(v) || !isNum(v.heading, -720, 720) || !isNum(v.pitch, -90, 90)) return undefined;
  return { heading: v.heading, pitch: v.pitch };
}

function playerState(v: unknown): PlayerState | null {
  if (!isObj(v) || !isStr(v.pano, 200) || v.pano.length === 0 || (v.mode !== 'street' && v.mode !== 'map')) return null;
  const ll = latLng(v.latLng);
  const a = aim(v.aim);
  if (!ll || a === undefined) return null;
  return { pano: v.pano, latLng: ll, aim: a, mode: v.mode };
}

function rosterEntry(v: unknown): RosterEntry | null {
  if (
    !isObj(v) ||
    !isId(v.id) ||
    !isStr(v.name, MAX_RAW_NAME) ||
    !isStr(v.color, 32) ||
    !isStr(v.ink, 32) ||
    typeof v.connected !== 'boolean' ||
    typeof v.host !== 'boolean'
  )
    return null;
  return { id: v.id, name: v.name, color: v.color, ink: v.ink, connected: v.connected, host: v.host };
}

function roster(v: unknown): RosterEntry[] | null {
  if (!Array.isArray(v) || v.length > 32) return null;
  const out: RosterEntry[] = [];
  for (const e of v) {
    const r = rosterEntry(e);
    if (!r) return null;
    out.push(r);
  }
  return out;
}

function startSpot(v: unknown): StartSpot | null {
  if (!isObj(v) || !isStr(v.panoId, 200) || v.panoId.length === 0) return null;
  const ll = latLng(v.latLng);
  return ll && { panoId: v.panoId, latLng: ll };
}

export function parseToHost(raw: unknown): ToHost | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 'hello':
      if (!isStr(raw.name, MAX_RAW_NAME) || !isId(raw.clientId)) return null;
      return { t: 'hello', name: cleanName(raw.name), clientId: raw.clientId };
    case 'state': {
      const s = playerState(raw.state);
      return s && { t: 'state', state: s };
    }
    default:
      return null;
  }
}

export function parseFromHost(raw: unknown): FromHost | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 'welcome': {
      const r = roster(raw.roster);
      if (!isId(raw.you) || !isStr(raw.mapsKey, 200) || !r || !isObj(raw.states)) return null;
      const start = raw.start === null ? null : startSpot(raw.start);
      if (raw.start !== null && !start) return null;
      const states: Record<string, PlayerState> = Object.create(null);
      for (const [id, s] of Object.entries(raw.states)) {
        const ps = playerState(s);
        if (!ps || !isId(id)) return null;
        states[id] = ps;
      }
      return { t: 'welcome', you: raw.you, mapsKey: raw.mapsKey, roster: r, start, states };
    }
    case 'roster': {
      const r = roster(raw.roster);
      return r && { t: 'roster', roster: r };
    }
    case 'start': {
      const s = startSpot(raw.start);
      return s && { t: 'start', start: s };
    }
    case 'state': {
      const s = playerState(raw.state);
      return s && isId(raw.id) ? { t: 'state', id: raw.id, state: s } : null;
    }
    case 'ended':
      return isStr(raw.reason) ? { t: 'ended', reason: raw.reason } : null;
    default:
      return null;
  }
}
