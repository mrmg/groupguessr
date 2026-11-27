/**
 * Practice players for testing on your own: add `?bots=3` to the host's URL.
 * In the lobby they stand along the street; in rounds bot 1 stands on your
 * panorama and the others 15 m, 30 m, … away. They wave their cursors about,
 * and pin a guess somewhere near the answer after a few seconds.
 */
import type { GameClient } from './client';
import { LOCAL_PEER, type Hub } from './hub';

const NAMES = ['Robo Rita', 'Bot Bob', 'Cyborg Cy', 'Droid Di', 'Unit Una', 'Mech Mo'];
const M_PER_DEG = 111_195;

export function botCount(search = location.search): number {
  const n = Number(new URLSearchParams(search).get('bots'));
  return Number.isFinite(n) ? Math.max(0, Math.min(NAMES.length, Math.floor(n))) : 0;
}

export function startBots(hub: Hub, count: number, view: GameClient): () => void {
  const peers = Array.from({ length: count }, (_, i) => `${LOCAL_PEER}-bot${i}`);
  peers.forEach((peer, i) => hub.receive(peer, { t: 'hello', name: NAMES[i]!, clientId: `bot-${i}` }));
  const t0 = performance.now();
  let roundKey = '';
  let pinAt: number[] = [];
  const timer = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const round = view.phase === 'round' ? view.round : null;
    const key = round ? `${round.index}:${round.panoId}` : '';
    if (key !== roundKey) {
      roundKey = key;
      pinAt = peers.map(() => t + 4 + Math.random() * 8);
    }
    peers.forEach((peer, i) => {
      const aim = {
        heading: (((i * 90 + 40 * Math.sin(t * 0.4 + i)) % 360) + 360) % 360,
        pitch: 8 * Math.sin(t * 0.7 + i * 2),
      };
      if (view.phase === 'lobby') {
        // Stand on the lobby street's nodes (every 12 m along x = 0).
        const z = (i + 1) * 12;
        hub.receive(peer, {
          t: 'state',
          state: { pano: `lobby:0:${z}`, latLng: { lat: z / M_PER_DEG, lng: 0 }, aim, mode: 'street', mapCursor: null },
        });
        return;
      }
      if (!round) return;
      const dist = i * 15;
      const bearing = (i * 70 * Math.PI) / 180;
      const lat = round.latLng.lat + (dist * Math.cos(bearing)) / M_PER_DEG;
      const lng = round.latLng.lng + (dist * Math.sin(bearing)) / (M_PER_DEG * Math.cos((round.latLng.lat * Math.PI) / 180));
      hub.receive(peer, {
        t: 'state',
        state: { pano: i === 0 ? round.panoId : `${round.panoId}~bot${i}`, latLng: { lat, lng }, aim, mode: 'street', mapCursor: null },
      });
      if (t >= pinAt[i]!) {
        pinAt[i] = Infinity;
        const off = () => (Math.random() - 0.5) * 20;
        hub.receive(peer, {
          t: 'pin',
          latLng: { lat: Math.max(-85, Math.min(85, round.latLng.lat + off())), lng: ((round.latLng.lng + off() + 540) % 360) - 180 },
          locked: true,
        });
      }
    });
  }, 1000 / 15);
  return () => clearInterval(timer);
}
