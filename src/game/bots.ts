/**
 * Practice players for testing on your own: add `?bots=3` to the host's URL.
 * Bot 1 stands on your start panorama; the others stand 15 m, 30 m, … away.
 * They wave their cursors around so you can check scaling, rings and lines.
 */
import { LOCAL_PEER, type Hub } from './hub';
import type { StartSpot } from './protocol';

const NAMES = ['Robo Rita', 'Bot Bob', 'Cyborg Cy', 'Droid Di', 'Unit Una', 'Mech Mo'];

export function botCount(search = location.search): number {
  const n = Number(new URLSearchParams(search).get('bots'));
  return Number.isFinite(n) ? Math.max(0, Math.min(NAMES.length, Math.floor(n))) : 0;
}

export function startBots(hub: Hub, count: number, getStart: () => StartSpot | null): () => void {
  const peers = Array.from({ length: count }, (_, i) => `${LOCAL_PEER}-bot${i}`);
  peers.forEach((peer, i) => hub.receive(peer, { t: 'hello', name: NAMES[i]!, clientId: `bot-${i}` }));
  const t0 = performance.now();
  const timer = setInterval(() => {
    const start = getStart();
    if (!start) return;
    const t = (performance.now() - t0) / 1000;
    peers.forEach((peer, i) => {
      const dist = i * 15;
      const bearing = (i * 70 * Math.PI) / 180;
      const lat = start.latLng.lat + (dist * Math.cos(bearing)) / 111_195;
      const lng = start.latLng.lng + (dist * Math.sin(bearing)) / (111_195 * Math.cos((start.latLng.lat * Math.PI) / 180));
      hub.receive(peer, {
        t: 'state',
        state: {
          pano: i === 0 ? start.panoId : `${start.panoId}~bot${i}`,
          latLng: { lat, lng },
          aim: {
            heading: (((i * 90 + 40 * Math.sin(t * 0.4 + i)) % 360) + 360) % 360,
            pitch: 8 * Math.sin(t * 0.7 + i * 2),
          },
          mode: 'street',
        },
      });
    });
  }, 1000 / 15);
  return () => clearInterval(timer);
}
