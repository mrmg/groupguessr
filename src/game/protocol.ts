/**
 * Messages between joiners and the host. The host is authoritative.
 * Everything arriving over the wire is validated before use.
 */
import type { Aim } from '../geo/cursor-model';
import type { LatLng } from '../geo/geo';
import { isAchievementId, type AchievementId, type Earned } from './achievements';
import type { PlayerRoundResult, RoundScore, ScoringMode, Standing, Standings, TeamRoundResult } from './scoring';

export type Mode = 'street' | 'map';
export type Phase = 'lobby' | 'round' | 'reveal' | 'final';

export interface PlayerState {
  /** Street View pano id, or `lobby:x:z` in the lobby street. */
  pano: string;
  latLng: LatLng;
  aim: Aim | null;
  mode: Mode;
  /** Where my mouse is on the guess map, while I'm over it. Others see it on their own maps. */
  mapCursor: LatLng | null;
}

export interface Badge {
  id: AchievementId;
  /** How many times it's been earned this session. */
  n: number;
  /** Latest specific reason this player earned it (optional). */
  detail?: string;
}

export interface RosterEntry {
  id: string;
  name: string;
  color: string;
  ink: string;
  connected: boolean;
  host: boolean;
  /** Achievements earned this session. */
  badges: Badge[];
}

export interface Settings {
  rounds: number;
  /** 0 means no time limit. */
  roundSeconds: number;
  scoring: ScoringMode;
}

export const ROUND_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const TIME_CHOICES = [0, 60, 120, 180, 300] as const;
export const SCORING_CHOICES: readonly ScoringMode[] = ['points', 'miles', 'team'];
export const DEFAULT_SETTINGS: Settings = { rounds: 5, roundSeconds: 120, scoring: 'points' };

export interface RoundInfo {
  /** 1-based. */
  index: number;
  total: number;
  panoId: string;
  /** The answer. Sent so players can be placed there; never shown before the reveal. */
  latLng: LatLng;
  heading: number;
  /** Time left when the message was sent, or null with no time limit. */
  remainingMs: number | null;
}

export interface RevealInfo {
  index: number;
  total: number;
  score: RoundScore;
  /** Name of the country the answer is in, if known. */
  answerCountry: string | null;
  earned: Earned[];
}

export interface FinalInfo {
  scoring: ScoringMode;
  standings: Standings;
  /** Everything earned during this game, including end-of-game awards. */
  earned: Earned[];
}

export interface MyPin {
  latLng: LatLng;
  locked: boolean;
}

export interface ChatLine {
  id: string;
  name: string;
  color: string;
  text: string;
  at: number;
}

export type ToHost =
  | { t: 'hello'; name: string; clientId: string }
  | { t: 'state'; state: PlayerState }
  | { t: 'pin'; latLng: LatLng | null; locked: boolean }
  | { t: 'chat'; text: string };

export type FromHost =
  | {
      t: 'welcome';
      you: string;
      mapsKey: string;
      roster: RosterEntry[];
      states: Record<string, PlayerState>;
      phase: Phase;
      settings: Settings;
      round: RoundInfo | null;
      locked: string[];
      /** Only ever sent to its owner: their own pin, so a refresh mid-round keeps it. */
      yourPin: MyPin | null;
      reveal: RevealInfo | null;
      final: FinalInfo | null;
      chat: ChatLine[];
    }
  | { t: 'roster'; roster: RosterEntry[] }
  | { t: 'state'; id: string; state: PlayerState }
  | { t: 'settings'; settings: Settings }
  | { t: 'lobby'; settings: Settings }
  | { t: 'round'; round: RoundInfo }
  | { t: 'locked'; ids: string[] }
  | { t: 'reveal'; reveal: RevealInfo }
  | { t: 'final'; final: FinalInfo }
  | { t: 'chat'; line: ChatLine }
  | { t: 'ended'; reason: string };

export const MAX_NAME = 20;
export const MAX_CHAT = 200;
const MAX_RAW_NAME = 40;
const MAX_ID = 64;
const MAX_TEXT = 400;
const MAX_LIST = 32;

export function cleanName(s: string): string {
  const n = s.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
  return n || 'Player';
}

export function cleanChat(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;
const isId = (v: unknown): v is string => isStr(v, MAX_ID) && v.length > 0;
const isNum = (v: unknown, lo = -Infinity, hi = Infinity): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isInt = (v: unknown, lo: number, hi: number): v is number => isNum(v, lo, hi) && Number.isInteger(v);

function latLng(v: unknown): LatLng | null {
  if (!isObj(v) || !isNum(v.lat, -90, 90) || !isNum(v.lng, -180, 180)) return null;
  return { lat: v.lat, lng: v.lng };
}

/** `undefined` means invalid; null is a valid "none". */
function optLatLng(v: unknown): LatLng | null | undefined {
  if (v === null) return null;
  return latLng(v) ?? undefined;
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
  const mc = optLatLng(v.mapCursor ?? null);
  if (!ll || a === undefined || mc === undefined) return null;
  return { pano: v.pano, latLng: ll, aim: a, mode: v.mode, mapCursor: mc };
}

function list<T>(v: unknown, item: (x: unknown) => T | null, max = MAX_LIST): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (const e of v) {
    const r = item(e);
    if (r === null) return null;
    out.push(r);
  }
  return out;
}

function badge(v: unknown): Badge | null {
  if (!isObj(v) || !isAchievementId(v.id) || !isInt(v.n, 1, 10_000)) return null;
  if (v.detail !== undefined && !isStr(v.detail, 200)) return null;
  return v.detail ? { id: v.id, n: v.n, detail: v.detail } : { id: v.id, n: v.n };
}

function earned(v: unknown): Earned | null {
  if (!isObj(v) || !isId(v.player) || !isAchievementId(v.id)) return null;
  if (v.detail !== undefined && !isStr(v.detail, 200)) return null;
  return v.detail ? { player: v.player, id: v.id, detail: v.detail } : { player: v.player, id: v.id };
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
  const badges = list(v.badges ?? [], badge, 64);
  if (!badges) return null;
  return { id: v.id, name: v.name, color: v.color, ink: v.ink, connected: v.connected, host: v.host, badges };
}

const isScoring = (v: unknown): v is ScoringMode => v === 'points' || v === 'miles' || v === 'team';

export function settings(v: unknown): Settings | null {
  if (!isObj(v) || !isInt(v.rounds, 1, 10) || !isInt(v.roundSeconds, 0, 3600) || !isScoring(v.scoring)) return null;
  return { rounds: v.rounds, roundSeconds: v.roundSeconds, scoring: v.scoring };
}

function roundInfo(v: unknown): RoundInfo | null {
  if (!isObj(v) || !isInt(v.index, 1, 100) || !isInt(v.total, 1, 100) || !isStr(v.panoId, 200) || v.panoId.length === 0) return null;
  const ll = latLng(v.latLng);
  if (!ll || !isNum(v.heading, -720, 720)) return null;
  if (v.remainingMs !== null && !isNum(v.remainingMs, 0, 3_600_000)) return null;
  return { index: v.index, total: v.total, panoId: v.panoId, latLng: ll, heading: v.heading, remainingMs: v.remainingMs };
}

const optNum = (v: unknown): number | null | undefined => (v === null ? null : isNum(v, 0) ? v : undefined);

function playerResult(v: unknown): PlayerRoundResult | null {
  if (!isObj(v) || !isId(v.id) || !isNum(v.points, 0, 5000)) return null;
  const pin = optLatLng(v.pin);
  const km = optNum(v.km);
  const miles = optNum(v.miles);
  if (pin === undefined || km === undefined || miles === undefined) return null;
  return { id: v.id, pin, km, miles, points: v.points };
}

function teamResult(v: unknown): TeamRoundResult | null | undefined {
  if (v === null) return null;
  if (!isObj(v) || !isNum(v.km, 0) || !isNum(v.miles, 0) || !isNum(v.points, 0, 5000)) return undefined;
  const mid = latLng(v.midpoint);
  return mid ? { midpoint: mid, km: v.km, miles: v.miles, points: v.points } : undefined;
}

function revealInfo(v: unknown): RevealInfo | null {
  if (!isObj(v) || !isInt(v.index, 1, 100) || !isInt(v.total, 1, 100) || !isObj(v.score)) return null;
  const answer = latLng(v.score.answer);
  const results = list(v.score.results, playerResult, 256);
  const team = teamResult(v.score.team);
  const got = list(v.earned ?? [], earned, 500);
  const country = v.answerCountry ?? null;
  if (!answer || !results || team === undefined || !got || (country !== null && !isStr(country, 100))) return null;
  return { index: v.index, total: v.total, score: { answer, results, team }, answerCountry: country, earned: got };
}

function standing(v: unknown): Standing | null {
  if (!isObj(v) || !isId(v.id) || !isInt(v.rank, 1, 1000) || !isNum(v.points, 0) || !isNum(v.miles, 0)) return null;
  return { id: v.id, rank: v.rank, points: v.points, miles: v.miles };
}

function finalInfo(v: unknown): FinalInfo | null {
  if (!isObj(v) || !isScoring(v.scoring) || !isObj(v.standings)) return null;
  // Everyone who played any round in a long session, not just who's here now.
  const players = list(v.standings.players, standing, 256);
  const got = list(v.earned ?? [], earned, 2000);
  if (!got) return null;
  const t = v.standings.team;
  let team: Standings['team'];
  if (t === null) team = null;
  else if (isObj(t) && isNum(t.points, 0) && isNum(t.miles, 0)) team = { points: t.points, miles: t.miles };
  else return null;
  return players && { scoring: v.scoring, standings: { players, team }, earned: got };
}

function chatLine(v: unknown): ChatLine | null {
  if (!isObj(v) || !isId(v.id) || !isStr(v.name, MAX_RAW_NAME) || !isStr(v.color, 32) || !isStr(v.text, MAX_CHAT) || !isNum(v.at, 0))
    return null;
  return { id: v.id, name: v.name, color: v.color, text: v.text, at: v.at };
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
    case 'pin': {
      const ll = optLatLng(raw.latLng);
      if (ll === undefined || typeof raw.locked !== 'boolean') return null;
      return { t: 'pin', latLng: ll, locked: raw.locked && ll !== null };
    }
    case 'chat': {
      if (!isStr(raw.text, MAX_CHAT * 2)) return null;
      const text = cleanChat(raw.text);
      return text ? { t: 'chat', text } : null;
    }
    default:
      return null;
  }
}

const PHASES: readonly unknown[] = ['lobby', 'round', 'reveal', 'final'];

export function parseFromHost(raw: unknown): FromHost | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 'welcome': {
      const r = list(raw.roster, rosterEntry);
      const s = settings(raw.settings);
      const locked = list(raw.locked, (x) => (isId(x) ? x : null));
      const chat = list(raw.chat, chatLine, 100);
      if (!isId(raw.you) || !isStr(raw.mapsKey, 200) || !r || !s || !locked || !chat || !isObj(raw.states) || !PHASES.includes(raw.phase))
        return null;
      const round = raw.round === null ? null : roundInfo(raw.round);
      let yourPin: MyPin | null = null;
      if (raw.yourPin !== null && raw.yourPin !== undefined) {
        const yp = raw.yourPin;
        const ll = isObj(yp) ? latLng(yp.latLng) : null;
        if (!isObj(yp) || !ll || typeof yp.locked !== 'boolean') return null;
        yourPin = { latLng: ll, locked: yp.locked };
      }
      const reveal = raw.reveal === null ? null : revealInfo(raw.reveal);
      const final = raw.final === null ? null : finalInfo(raw.final);
      if ((raw.round !== null && !round) || (raw.reveal !== null && !reveal) || (raw.final !== null && !final)) return null;
      const states: Record<string, PlayerState> = Object.create(null);
      for (const [id, st] of Object.entries(raw.states)) {
        const ps = playerState(st);
        if (!ps || !isId(id)) return null;
        states[id] = ps;
      }
      return {
        t: 'welcome',
        you: raw.you,
        mapsKey: raw.mapsKey,
        roster: r,
        states,
        phase: raw.phase as Phase,
        settings: s,
        round,
        locked,
        yourPin,
        reveal,
        final,
        chat,
      };
    }
    case 'roster': {
      const r = list(raw.roster, rosterEntry);
      return r && { t: 'roster', roster: r };
    }
    case 'state': {
      const s = playerState(raw.state);
      return s && isId(raw.id) ? { t: 'state', id: raw.id, state: s } : null;
    }
    case 'settings':
    case 'lobby': {
      const s = settings(raw.settings);
      return s && { t: raw.t, settings: s };
    }
    case 'round': {
      const r = roundInfo(raw.round);
      return r && { t: 'round', round: r };
    }
    case 'locked': {
      const ids = list(raw.ids, (x) => (isId(x) ? x : null));
      return ids && { t: 'locked', ids };
    }
    case 'reveal': {
      const r = revealInfo(raw.reveal);
      return r && { t: 'reveal', reveal: r };
    }
    case 'final': {
      const f = finalInfo(raw.final);
      return f && { t: 'final', final: f };
    }
    case 'chat': {
      const l = chatLine(raw.line);
      return l && { t: 'chat', line: l };
    }
    case 'ended':
      return isStr(raw.reason) ? { t: 'ended', reason: raw.reason } : null;
    default:
      return null;
  }
}
