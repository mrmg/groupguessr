/**
 * Bottom-right guess map, as in the mock: grows while you hover it, click to
 * place your pin, then Guess to lock in (and undo until the round ends).
 * Your pin goes to the host only. Other players' map cursors appear here while
 * they have their own map open.
 */
import type { LatLng } from '../geo/geo';
import type { GameClient } from '../game/client';
import { el } from '../util/dom';
import { mapCursorEl, pinEl, type Layer, type MapMarker, type WorldMap } from './world-map';

export class GuessPanel {
  readonly root: HTMLDivElement;
  private view: HTMLDivElement;
  private note: HTMLSpanElement;
  private btn: HTMLButtonElement;
  private pin: LatLng | null = null;
  private locked = false;
  private active = false;
  private layer: Layer;
  private myPin = pinEl('#111827');
  private cursorEls = new Map<string, HTMLElement>();
  private lastOthers = '';

  constructor(
    stage: HTMLElement,
    private map: WorldMap,
    private client: GameClient,
    private onCursor: (latLng: LatLng | null) => void,
  ) {
    this.view = el('div', { class: 'mapview' });
    this.note = el('span', { class: 'note dim' });
    this.btn = el('button', { class: 'guess', type: 'button', disabled: true, text: 'Place your pin' });
    this.root = el('div', { class: 'hud chip map' }, this.view, el('div', { class: 'mapfoot' }, this.note, this.btn));
    stage.append(this.root);
    this.layer = map.layer();

    map.map.addListener('click', (e: google.maps.MapMouseEvent) => {
      if (!this.active || this.locked || !e.latLng) return;
      this.pin = { lat: e.latLng.lat(), lng: e.latLng.lng() };
      this.client.sendPin(this.pin, false);
      this.update();
    });
    map.map.addListener('mousemove', (e: google.maps.MapMouseEvent) => {
      if (this.active && e.latLng) this.onCursor({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    map.map.addListener('mouseout', () => this.active && this.onCursor(null));
    this.root.addEventListener('pointerleave', () => this.active && this.onCursor(null));
    this.btn.addEventListener('click', () => {
      if (!this.pin) return;
      this.locked = !this.locked;
      this.client.sendPin(this.pin, this.locked);
      this.update();
    });
    // Touch screens can't hover: tap to open, tap the scene to close.
    this.root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.root.classList.add('open');
    });
    stage.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.root.contains(e.target as Node)) this.root.classList.remove('open');
    });
    client.on('locked', () => this.update());
    client.on('roster', () => this.update());
  }

  /** A fresh round: no pin, map zoomed out, panel back in the corner. */
  startRound(): void {
    // After a refresh mid-round the host hands back my own pin.
    const mine = this.client.myPin;
    this.pin = mine?.latLng ?? null;
    this.locked = mine?.locked ?? false;
    this.active = true;
    for (const c of this.cursorEls.values()) c.remove();
    this.cursorEls.clear();
    this.map.mountIn(this.view);
    this.map.reset();
    this.update();
  }

  /** The round is over: stop taking clicks and hand the map to the reveal. */
  stop(): void {
    this.active = false;
    this.onCursor(null);
    this.layer.setMarkers([]);
    this.lastOthers = '';
  }

  /** Called every frame: keep my pin and others' map cursors on the map. */
  frame(): void {
    if (!this.active) return;
    const markers: MapMarker[] = [];
    if (this.pin) markers.push({ key: 'me', latLng: this.pin, el: this.myPin });
    let sig = this.pin ? `${this.pin.lat},${this.pin.lng}` : '';
    for (const [id, s] of this.client.states) {
      const who = this.client.player(id);
      if (!who?.connected || s.mode !== 'map' || !s.mapCursor) continue;
      let cel = this.cursorEls.get(id);
      if (!cel) this.cursorEls.set(id, (cel = mapCursorEl(who.name, who.color, who.ink)));
      // Names and colours can change if someone rejoins.
      cel.style.setProperty('--c', who.color);
      cel.style.setProperty('--ink', who.ink);
      const tag = cel.querySelector('.tag');
      if (tag && tag.textContent !== who.name) tag.textContent = who.name;
      markers.push({ key: id, latLng: s.mapCursor, el: cel });
      sig += `|${id}:${s.mapCursor.lat},${s.mapCursor.lng}`;
    }
    if (sig !== this.lastOthers) {
      this.lastOthers = sig;
      this.layer.setMarkers(markers);
    }
  }

  private update() {
    const here = this.client.roster.filter((r) => r.connected);
    const connected = here.length;
    const n = here.filter((r) => this.client.locked.has(r.id)).length;
    this.note.textContent = `${n} of ${connected} locked in · pins stay hidden until the reveal`;
    this.btn.disabled = !this.pin || !this.active;
    this.btn.textContent = !this.pin ? 'Place your pin' : this.locked ? 'Locked in · undo' : 'Guess';
    this.btn.classList.toggle('locked', this.locked);
  }
}
