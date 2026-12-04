/**
 * Persistent top-left GroupGuessr banner shown across every screen (lobby,
 * gameplay, between-rounds reveal, and final standings):
 *   [G] GroupGuessr  ·  [🏆 3/17]  ·  [Invite] (host)
 *
 * Clicking the achievements chip opens a session-scoped "Your achievements"
 * panel listing every award you've unlocked this session (with what you earned
 * it for) plus every remaining achievement and how to earn it.
 */
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId } from '../game/achievements';
import type { GameClient } from '../game/client';
import type { Badge } from '../game/protocol';
import { el } from '../util/dom';
import { achievementPopover } from './achievement-popover';
import { copyInvite } from './hud';

const TROPHY_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3.5h8v3.7a4 4 0 0 1-8 0V3.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M6 5H3.8a1.3 1.3 0 0 0-1.3 1.3v.5A2.7 2.7 0 0 0 5.2 9.5H6M14 5h2.2a1.3 1.3 0 0 1 1.3 1.3v.5a2.7 2.7 0 0 1-2.7 2.7H14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10 11.2v3.3M7.2 16.5h5.6M8.5 14.5h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

const LINK_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.5 11.5 11.5 8.5M7 9.2 5.4 10.8a2.8 2.8 0 0 0 4 4L11 13.2M13 10.8l1.6-1.6a2.8 2.8 0 0 0-4-4L9 6.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

export interface AppBarOptions {
  client: GameClient;
  inviteLink: string | null;
}

export class AppBar {
  readonly root: HTMLDivElement;
  readonly achBtn: HTMLButtonElement;
  private countEl: HTMLSpanElement;
  private deltaEl: HTMLSpanElement;
  private drawer: HTMLElement;
  private toastEl: HTMLDivElement;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private pulseTimer: ReturnType<typeof setTimeout> | undefined;
  private drawerOpen = false;
  private recentIds = new Set<AchievementId>();

  constructor(
    parent: HTMLElement,
    private opts: AppBarOptions,
  ) {
    const logo = el('span', { class: 'logo app-logo', 'aria-hidden': 'true', text: 'G' });
    const title = el('b', { class: 'app-brand-name', text: 'GroupGuessr' });

    const trophyIcon = el('span', { class: 'ach-btn-icon', 'aria-hidden': 'true' });
    trophyIcon.innerHTML = TROPHY_SVG;
    this.countEl = el('span', { class: 'ach-btn-count', text: `0/${ACHIEVEMENT_IDS.length}` });
    this.deltaEl = el('span', { class: 'ach-btn-delta', 'aria-hidden': 'true' });
    this.deltaEl.hidden = true;

    this.achBtn = el(
      'button',
      {
        class: 'btn ach-tray-btn',
        type: 'button',
        title: 'View your session achievements',
        'aria-label': 'Your achievements',
        'aria-expanded': 'false',
        'aria-haspopup': 'dialog',
      },
      trophyIcon,
      el('span', { class: 'ach-btn-label', text: 'Achievements' }),
      this.countEl,
      this.deltaEl,
    );
    this.achBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setOpen(!this.drawerOpen);
    });

    const bar = el('div', { class: 'hud chip app-brand' }, logo, title, el('i', { class: 'app-brand-sep', 'aria-hidden': 'true' }), this.achBtn);

    if (opts.inviteLink) {
      const link = opts.inviteLink;
      const linkIcon = el('span', { class: 'invite-icon', 'aria-hidden': 'true' });
      linkIcon.innerHTML = LINK_SVG;
      const copy = el(
        'button',
        { class: 'btn app-invite-btn', type: 'button', title: `Copy invite link: ${link}`, 'aria-label': 'Copy invite link' },
        linkIcon,
        el('span', { class: 'invite-label', text: 'Invite' }),
      );
      copy.addEventListener('click', (e) => {
        e.stopPropagation();
        void copyInvite(link, (m) => this.toast(m));
      });
      bar.append(copy);
    }

    this.drawer = el('section', {
      class: 'ach-drawer',
      role: 'dialog',
      'aria-label': 'Your session achievements',
    });
    this.drawer.hidden = true;
    this.drawer.dataset.open = 'false';
    this.drawer.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.toastEl = el('div', { class: 'hud chip app-bar-toast', role: 'status', 'aria-live': 'polite' });
    this.toastEl.hidden = true;

    this.root = el('div', { class: 'app-bar-wrap' }, bar, this.drawer, this.toastEl);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    parent.append(this.root);

    document.addEventListener('pointerdown', (e) => {
      if (!this.drawerOpen) return;
      const t = e.target as Node | null;
      if (t && (this.drawer.contains(t) || this.achBtn.contains(t))) return;
      this.setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.drawerOpen) this.setOpen(false);
    });

    opts.client.on('welcome', () => this.sync());
    opts.client.on('roster', () => this.sync());
    this.sync();
  }

  /** Highlight newly unlocked achievements on the top-left button with a golden pulse. */
  pulseUnlock(newIds: readonly AchievementId[]): void {
    if (newIds.length === 0) return;
    this.recentIds = new Set(newIds);
    this.sync();
    this.deltaEl.textContent = `+${newIds.length}`;
    this.deltaEl.hidden = false;
    this.achBtn.classList.remove('ach-pulse');
    void this.achBtn.offsetWidth;
    this.achBtn.classList.add('ach-pulse');
    clearTimeout(this.pulseTimer);
    this.pulseTimer = setTimeout(() => {
      this.achBtn.classList.remove('ach-pulse');
      this.deltaEl.hidden = true;
    }, 4500);
  }

  setOpen(open: boolean): void {
    if (this.drawerOpen === open) return;
    this.drawerOpen = open;
    this.achBtn.setAttribute('aria-expanded', String(open));
    this.achBtn.classList.toggle('active', open);
    if (open) {
      achievementPopover.close(true);
      this.renderDrawer();
      this.drawer.hidden = false;
      this.drawer.dataset.open = 'false';
      void this.drawer.offsetWidth;
      this.drawer.dataset.open = 'true';
    } else {
      this.drawer.dataset.open = 'false';
      setTimeout(() => {
        if (!this.drawerOpen && this.drawer.dataset.open === 'false') this.drawer.hidden = true;
      }, 150);
    }
  }

  setVisible(visible: boolean): void {
    if (!visible) this.setOpen(false);
    this.root.hidden = !visible;
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), ms);
  }

  private myBadges(): Badge[] {
    const c = this.opts.client;
    if (!c.you) return [];
    return c.player(c.you)?.badges ?? [];
  }

  sync(): void {
    const badges = this.myBadges();
    const unlocked = badges.length;
    const total = ACHIEVEMENT_IDS.length;
    const countText = `${unlocked}/${total}`;
    if (this.countEl.textContent !== countText) this.countEl.textContent = countText;
    this.achBtn.classList.toggle('has-badges', unlocked > 0);
    this.achBtn.setAttribute('aria-label', `Your achievements: ${unlocked} of ${total} unlocked this session`);
    if (this.drawerOpen) this.renderDrawer();
  }

  private renderDrawer(): void {
    const badges = this.myBadges();
    const byId = new Map<AchievementId, Badge>(badges.map((b) => [b.id, b]));
    const unlockedCount = byId.size;
    const total = ACHIEVEMENT_IDS.length;
    const pct = Math.round((unlockedCount / total) * 100);

    const closeBtn = el('button', {
      class: 'ach-pop-close',
      type: 'button',
      'aria-label': 'Close your achievements',
      text: '×',
    });
    closeBtn.addEventListener('click', () => this.setOpen(false));

    const header = el(
      'div',
      { class: 'ach-drawer-head' },
      el(
        'div',
        { class: 'ach-drawer-title-wrap' },
        el(
          'div',
          { class: 'ach-drawer-title-row' },
          el('h2', { text: 'Your achievements' }),
          el('span', { class: 'ach-drawer-count', text: `${unlockedCount} / ${total}` }),
        ),
        el('p', { class: 'ach-drawer-note dim', text: 'Tracked for this session only — earn them again next time you play.' }),
      ),
      closeBtn,
    );

    const barFill = el('div', { class: 'ach-progress-fill' });
    barFill.style.transform = `scaleX(${pct / 100})`;
    const progress = el('div', { class: 'ach-progress', 'aria-hidden': 'true' }, barFill);

    const body = el('div', { class: 'ach-drawer-body' });

    // Section 1: Unlocked this session (most recently earned first).
    const unlockedList = [...byId.values()].sort((a, b) => Number(this.recentIds.has(b.id)) - Number(this.recentIds.has(a.id)));
    body.append(el('div', { class: 'ach-drawer-sec-title', text: `Unlocked this session (${unlockedCount})` }));

    if (unlockedList.length === 0) {
      body.append(
        el('p', {
          class: 'ach-drawer-empty dim',
          text: 'No achievements unlocked yet this session. Place pins and play rounds to collect them!',
        }),
      );
    } else {
      const list = el('div', { class: 'ach-drawer-list' });
      for (const b of unlockedList) {
        const def = ACHIEVEMENTS[b.id];
        const isRecent = this.recentIds.has(b.id);
        list.append(
          el(
            'div',
            { class: isRecent ? 'ach-drawer-item unlocked recent' : 'ach-drawer-item unlocked' },
            el('span', { class: 'ach-drawer-icon', 'aria-hidden': 'true', text: def.icon }),
            el(
              'div',
              { class: 'ach-drawer-copy' },
              el(
                'div',
                { class: 'ach-drawer-top' },
                el('b', { text: def.name }),
                b.n > 1 ? el('span', { class: 'ach-drawer-mult', text: `×${b.n}` }) : null,
                isRecent ? el('span', { class: 'earned-you-pill', text: 'New' }) : null,
                el('span', { class: 'ach-pop-cat', text: def.category }),
              ),
              b.detail ? el('div', { class: 'ach-drawer-detail', text: b.detail }) : null,
              el('div', { class: 'ach-drawer-howto', text: def.howTo }),
            ),
          ),
        );
      }
      body.append(list);
    }

    // Section 2: Still to unlock.
    const lockedIds = ACHIEVEMENT_IDS.filter((id) => !byId.has(id));
    if (lockedIds.length > 0) {
      body.append(el('div', { class: 'ach-drawer-sec-title', text: `Still to unlock (${lockedIds.length})` }));
      const list = el('div', { class: 'ach-drawer-list' });
      for (const id of lockedIds) {
        const def = ACHIEVEMENTS[id];
        list.append(
          el(
            'div',
            { class: 'ach-drawer-item locked' },
            el('span', { class: 'ach-drawer-icon', 'aria-hidden': 'true', text: def.icon }),
            el(
              'div',
              { class: 'ach-drawer-copy' },
              el(
                'div',
                { class: 'ach-drawer-top' },
                el('b', { text: def.name }),
                el('span', { class: 'ach-pop-cat', text: def.category }),
              ),
              el('div', { class: 'ach-drawer-howto', text: def.howTo }),
            ),
          ),
        );
      }
      body.append(list);
    }

    this.drawer.replaceChildren(header, progress, body);
  }
}
