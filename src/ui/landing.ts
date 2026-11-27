/** Landing screens: host a game, join a game, connecting and error states. */
import { MAX_NAME } from '../game/protocol';
import { el } from '../util/dom';

export type LandingResult = { kind: 'host'; name: string; key: string } | { kind: 'join'; name: string; hostId: string };

const NAME_KEY = 'gg.name';
const MAPS_KEY = 'gg.mapsKey';
export const KEY_GUIDE_URL = 'https://github.com/mrmg/groupguessr#getting-a-google-maps-key';

const stored = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const store = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: fine */
  }
};

function shell(root: HTMLElement, ...content: HTMLElement[]) {
  root.replaceChildren(
    el(
      'main',
      { class: 'landing' },
      el(
        'div',
        { class: 'card' },
        el('h1', {}, el('span', { class: 'logo', 'aria-hidden': 'true', text: 'G' }), 'GroupGuessr'),
        ...content,
      ),
    ),
  );
}

export function showLanding(root: HTMLElement, opts: { joinId: string | null; error?: string }): Promise<LandingResult> {
  return new Promise((resolve) => {
    const err = opts.error ? el('p', { class: 'error', role: 'alert', text: opts.error }) : null;
    const name = el('input', {
      id: 'name',
      autocomplete: 'nickname',
      maxlength: String(MAX_NAME),
      required: true,
      placeholder: 'e.g. Priya',
      value: stored(NAME_KEY),
    });
    const nameField = el('label', { class: 'field' }, el('span', { text: 'Your name' }), name);

    if (opts.joinId) {
      const hostId = opts.joinId;
      const form = el(
        'form',
        {},
        el('p', { class: 'lead', text: 'You’ve been invited to a game. Pick a name and jump in.' }),
        err,
        nameField,
        el('button', { class: 'primary', type: 'submit', text: 'Join game' }),
        el('p', { class: 'small dim' }, el('a', { href: '#', id: 'host-instead', text: 'Host a new game instead' })),
      );
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        store(NAME_KEY, name.value.trim());
        resolve({ kind: 'join', name: name.value, hostId });
      });
      shell(root, form);
      form.querySelector('#host-instead')!.addEventListener('click', (e) => {
        e.preventDefault();
        history.replaceState(null, '', location.pathname + location.search);
        void showLanding(root, { joinId: null }).then(resolve);
      });
      name.focus();
      return;
    }

    const key = el('input', {
      id: 'key',
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      required: true,
      placeholder: 'AIza…',
      value: stored(MAPS_KEY),
    });
    const form = el(
      'form',
      {},
      el('p', { class: 'lead', text: 'Explore Street View together and see where everyone is pointing.' }),
      err,
      nameField,
      el(
        'label',
        { class: 'field' },
        el('span', { text: 'Google Maps key' }),
        key,
        el(
          'small',
          { class: 'dim' },
          'Kept in this browser and passed to players when they join. Never stored on a server. ',
          el('a', { href: KEY_GUIDE_URL, target: '_blank', rel: 'noopener', text: 'How to get a key' }),
        ),
      ),
      el('button', { class: 'primary', type: 'submit', text: 'Host a game' }),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const k = key.value.trim();
      store(NAME_KEY, name.value.trim());
      store(MAPS_KEY, k);
      resolve({ kind: 'host', name: name.value, key: k });
    });
    shell(root, form);
    (name.value ? key : name).focus();
  });
}

export function showStatus(root: HTMLElement, message: string): void {
  shell(root, el('p', { class: 'status', role: 'status' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), message));
}
