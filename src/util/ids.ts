const ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';

export function randomId(len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

/** Game ids look like `gg-k3x9q2ma`. */
export const makeHostId = () => `gg-${randomId(8)}`;
export const isHostId = (s: string) => /^gg-[a-z0-9]{8}$/.test(s);

const CLIENT_KEY = 'gg.clientId';

/**
 * Stable player id for this tab. Kept in sessionStorage so a refresh rejoins as the
 * same player, while separate tabs on one machine (local dev) are separate players.
 */
export function clientId(): string {
  try {
    const existing = sessionStorage.getItem(CLIENT_KEY);
    if (existing) return existing;
    const id = `c-${randomId(12)}`;
    sessionStorage.setItem(CLIENT_KEY, id);
    return id;
  } catch {
    return `c-${randomId(12)}`;
  }
}
