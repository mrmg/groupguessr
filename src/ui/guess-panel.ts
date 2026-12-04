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
  private ringKey = '';
  private hovered = false;
  private cursor: LatLng | null = null;
  private wasOpen = false;

  constructor(
    stage: HTMLElement,
    private map: WorldMap,
    private client: GameClient,
    /** Whether my map panel is open (hovered, focused or tapped open) and where my mouse is on it. */
    private onMapState: (open: boolean, cursor: LatLng | null) => void,
    private onPinPlaced?: () => void,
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
      this.onPinPlaced?.();
      this.update();
    });
    map.map.addListener('mousemove', (e: google.maps.MapMouseEvent) => {
      if (!this.active || !e.latLng) return;
      this.cursor = { lat: e.latLng.lat(), lng: e.latLng.lng() };
      this.publish();
    });
    map.map.addListener('mouseout', () => {
      this.cursor = null;
      this.publish();
    });
    // "Open" follows the panel itself, not just the map canvas (the Guess button counts too).
    this.root.addEventListener('pointerenter', () => ((this.hovered = true), this.publish()));
    this.root.addEventListener('pointerleave', () => {
      this.hovered = false;
      this.cursor = null;
      this.publish();
    });
    this.root.addEventListener('focusin', () => this.publish());
    this.root.addEventListener('focusout', () => setTimeout(() => this.publish(), 0));
    this.btn.addEventListener('click', () => {
      if (!this.pin) return;
      this.locked = !this.locked;
      this.client.sendPin(this.pin, this.locked);
      this.update();
    });
    // Touch screens can't hover: tap to open, tap the scene to close.
    this.root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        this.root.classList.add('open');
        this.publish();
      }
    });
    stage.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.root.contains(e.target as Node)) {
        this.root.classList.remove('open');
        this.publish();
      }
    });
    client.on('locked', () => this.update());
    client.on('roster', () => this.update());
  }

  private isOpen(): boolean {
    return this.active && (this.hovered || this.root.classList.contains('open') || this.root.contains(document.activeElement));
  }

  private publish() {
    const open = this.isOpen();
    if (!open) this.cursor = null;
    if (open || this.wasOpen) this.onMapState(open, this.cursor);
    this.wasOpen = open;
  }

  /** A fresh round: no pin, map zoomed out, panel back in the corner. */
  startRound(): void {
    this.root.classList.remove('open');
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
    this.root.classList.remove('open');
    this.cursor = null;
    this.ringKey = '';
    this.root.style.boxShadow = '';
    this.root.style.removeProperty('--rings');
    this.root.title = '';
    this.wasOpen = true;
    this.publish();
    this.layer.setMarkers([]);
    this.lastOthers = '';
  }

  /** Called every frame: keep my pin (and, in team games, others' map cursors) on the map. */
  frame(): void {
    if (!this.active) return;
    const team = this.client.settings.scoring === 'team';
    const markers: MapMarker[] = [];
    if (this.pin) markers.push({ key: 'me', latLng: this.pin, el: this.myPin });
    let sig = this.pin ? `${this.pin.lat},${this.pin.lng}` : '';

    // Everyone else with their map open: a coloured ring each around my map (rings only outside team games).
    const watching = [...this.client.states]
      .map(([id, s]) => ({ who: this.client.player(id), s }))
      .filter(({ who, s }) => who?.connected && s.mode === 'map');
    const ringKey = team ? '' : watching.map(({ who }) => who!.color).join(',');
    if (ringKey !== this.ringKey) {
      this.ringKey = ringKey;
      const rings = watching.map(({ who }, i) => `0 0 0 ${(i + 1) * 4}px ${who!.color}`);
      this.root.style.boxShadow = rings.length ? [...rings, '0 6px 18px rgba(0,0,0,.2)'].join(', ') : '';
      this.root.style.setProperty('--rings', `${rings.length * 4}px`);
      this.root.title = rings.length ? `On their maps: ${watching.map(({ who }) => who!.name).join(', ')}` : '';
      this.root.classList.toggle('watched', rings.length > 0);
    }

    for (const [id, s] of this.client.states) {
      const who = this.client.player(id);
      if (!team || !who?.connected || s.mode !== 'map' || !s.mapCursor) continue;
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
