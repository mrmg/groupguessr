/**
 * The one Google Map each player creates per session (billed per map load), reused
 * for guessing during rounds and for the reveal. Markers are plain DOM elements
 * positioned by an OverlayView, so we don't need a Map ID or extra libraries.
 */
import type { LatLng } from '../geo/geo';
import { arrowSvg, el } from '../util/dom';

export interface MapMarker {
  key: string;
  latLng: LatLng;
  el: HTMLElement;
}

export interface Layer {
  setMarkers(markers: MapMarker[]): void;
  redraw(): void;
}

export interface LineOptions {
  weight?: number;
  opacity?: number;
  dashed?: boolean;
  zIndex?: number;
}

const PIN_PATH = 'M10 25C10 25 1.5 15.6 1.5 9.6a8.5 8.5 0 0 1 17 0C18.5 15.6 10 25 10 25Z';

export function pinEl(fill: string, label?: string, ink = '#fff'): HTMLElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 26');
  svg.innerHTML = `<path d="${PIN_PATH}" fill="${fill}" stroke="#fff" stroke-width="1.6"/><circle cx="10" cy="9.6" r="3" fill="#fff"/>`;
  const root = el('div', { class: 'map-pin' });
  root.append(svg);
  if (label) {
    const tag = el('span', { class: 'tag', text: label });
    tag.style.background = fill;
    tag.style.color = ink;
    root.append(tag);
  }
  return root;
}

/** Prominent shared-midpoint pin for Team mode where teammates' lines converge. */
export function teamPinEl(label = 'Team'): HTMLElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 30');
  svg.innerHTML =
    '<path d="M12 29C12 29 2 18.2 2 11.2a10 10 0 0 1 20 0C22 18.2 12 29 12 29Z" fill="#111827" stroke="#fff" stroke-width="1.8"/><circle cx="12" cy="11.2" r="5" fill="#10b981" stroke="#fff" stroke-width="1.4"/><circle cx="12" cy="11.2" r="1.8" fill="#fff"/>';
  const root = el('div', { class: 'map-pin map-pin-team' });
  root.append(svg);
  const tag = el('span', { class: 'tag team-tag', text: label });
  root.append(tag);
  return root;
}

export function flagEl(): HTMLElement {
  const root = el('div', { class: 'map-flag', title: 'The answer' });
  root.innerHTML =
    '<svg viewBox="0 0 28 32" aria-hidden="true"><path d="M5 30V3" stroke="#111827" stroke-width="2.4" stroke-linecap="round"/><path d="M6 3h17l-4 6 4 6H6z" fill="#ef4444" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  return root;
}

export function mapCursorEl(name: string, color: string, ink: string): HTMLElement {
  const root = el('div', { class: 'mcur' }, arrowSvg(), el('span', { class: 'tag', text: name }));
  root.style.setProperty('--c', color);
  root.style.setProperty('--ink', ink);
  return root;
}

export class WorldMap {
  readonly el: HTMLDivElement;
  readonly map: google.maps.Map;
  private layers: Layer[] = [];
  private lines: google.maps.Polyline[] = [];

  constructor() {
    this.el = el('div', { class: 'world-map' });
    this.map = new google.maps.Map(this.el, {
      center: { lat: 20, lng: 0 },
      zoom: 1,
      minZoom: 1,
      disableDefaultUI: true,
      zoomControl: true,
      clickableIcons: false,
      keyboardShortcuts: false,
      gestureHandling: 'greedy',
      draggableCursor: 'crosshair',
      backgroundColor: '#a7cfe6',
      styles: [
        { featureType: 'poi', stylers: [{ visibility: 'off' }] },
        { featureType: 'transit', stylers: [{ visibility: 'off' }] },
      ],
    });
  }

  /** Move the map into another container (guess panel ↔ reveal screen) without reloading it. */
  mountIn(container: HTMLElement): void {
    if (this.el.parentElement !== container) container.append(this.el);
    google.maps.event.trigger(this.map, 'resize');
  }

  reset(): void {
    this.map.setCenter({ lat: 20, lng: 0 });
    this.map.setZoom(1);
    this.clearLines();
  }

  fit(points: LatLng[], padding: number | google.maps.Padding = 60): void {
    if (points.length === 0) return;
    if (points.length === 1) {
      this.map.setCenter(points[0]!);
      this.map.setZoom(5);
      return;
    }
    const b = new google.maps.LatLngBounds();
    for (const p of points) b.extend(p);
    this.map.fitBounds(b, padding);
  }

  line(from: LatLng, to: LatLng, color: string, style?: LineOptions): void {
    const opts: google.maps.PolylineOptions = {
      map: this.map,
      path: [from, to],
      geodesic: true,
      clickable: false,
      zIndex: style?.zIndex,
    };
    if (style?.dashed) {
      opts.strokeOpacity = 0;
      opts.icons = [
        {
          icon: {
            path: 'M 0,-1 0,1',
            strokeColor: color,
            strokeOpacity: style.opacity ?? 0.65,
            strokeWeight: style.weight ?? 2,
            scale: 3,
          },
          offset: '0',
          repeat: '12px',
        },
      ];
    } else {
      opts.strokeColor = color;
      opts.strokeOpacity = style?.opacity ?? 0.85;
      opts.strokeWeight = style?.weight ?? 2.5;
    }
    this.lines.push(new google.maps.Polyline(opts));
  }

  clearLines(): void {
    for (const l of this.lines) l.setMap(null);
    this.lines = [];
  }

  /** A set of DOM markers kept in place as the map pans and zooms. */
  layer(): Layer {
    const map = this.map;
    class DomLayer extends google.maps.OverlayView {
      private markers: MapMarker[] = [];
      private root = el('div', { class: 'map-layer' });
      override onAdd() {
        this.getPanes()?.floatPane.append(this.root);
      }
      override onRemove() {
        this.root.remove();
      }
      override draw() {
        const proj = this.getProjection();
        if (!proj) return;
        for (const m of this.markers) {
          const p = proj.fromLatLngToDivPixel(m.latLng);
          if (p) m.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`;
        }
      }
      setMarkers(markers: MapMarker[]) {
        const keep = new Set(markers.map((m) => m.el));
        for (const old of this.markers) if (!keep.has(old.el)) old.el.remove();
        for (const m of markers) if (m.el.parentElement !== this.root) this.root.append(m.el);
        this.markers = markers;
        this.draw();
      }
      redraw() {
        this.draw();
      }
    }
    const layer = new DomLayer();
    layer.setMap(map);
    this.layers.push(layer);
    return layer;
  }
}
