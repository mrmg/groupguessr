/**
 * Rich animated tooltip/popover for inspecting any achievement badge or row
 * (yours or another player's). Opens on hover (with instant switching between
 * adjacent badges) and pins open on click/tap or keyboard activation.
 */
import { ACHIEVEMENTS, type AchievementId } from '../game/achievements';
import { el } from '../util/dom';

export interface AchievementEarner {
  name: string;
  color: string;
  isYou?: boolean;
  count?: number;
  detail?: string;
}

export interface AchievementPopoverData {
  id: AchievementId;
  /** Optional header context, e.g. "Earned this round" or "Earned ×2 this session". */
  context?: string;
  /** One or more players who earned it, with specific earn details when available. */
  earners?: AchievementEarner[];
}

class AchievementPopoverController {
  private root: HTMLDivElement | null = null;
  private anchor: HTMLElement | null = null;
  private pinned = false;
  private open = false;
  private showTimer: ReturnType<typeof setTimeout> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private lastClosedAt = 0;

  private ensureRoot(): HTMLDivElement {
    if (this.root && this.root.isConnected) return this.root;
    const pop = el('div', { class: 'ach-popover', role: 'dialog', 'aria-live': 'polite' });
    pop.hidden = true;
    pop.dataset.open = 'false';
    pop.addEventListener('pointerenter', () => {
      clearTimeout(this.hideTimer);
    });
    pop.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'touch' && !this.pinned) this.scheduleClose();
    });
    pop.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.append(pop);
    this.root = pop;

    document.addEventListener('pointerdown', (e) => {
      if (!this.open) return;
      const t = e.target as Node | null;
      if (t && (pop.contains(t) || this.anchor?.contains(t))) return;
      this.close(true);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open) this.close(true);
    });
    window.addEventListener('resize', () => {
      if (this.open && this.anchor) this.position(this.anchor);
    });
    window.addEventListener(
      'scroll',
      () => {
        if (this.open && this.anchor) this.position(this.anchor);
      },
      true,
    );
    return pop;
  }

  /** Show immediately (e.g. click/tap) or after a short hover warm-up delay. */
  show(anchor: HTMLElement, data: AchievementPopoverData, opts: { pin?: boolean; immediate?: boolean } = {}): void {
    clearTimeout(this.hideTimer);
    clearTimeout(this.showTimer);

    const isToggleOff = opts.pin && this.open && this.pinned && this.anchor === anchor;
    if (isToggleOff) {
      this.close(true);
      return;
    }

    const warm = this.open || performance.now() - this.lastClosedAt < 400;
    const renderNow = () => {
      const pop = this.ensureRoot();
      this.anchor = anchor;
      this.pinned = Boolean(opts.pin);
      this.open = true;
      pop.dataset.instant = warm && !opts.pin ? 'true' : 'false';
      this.renderContent(pop, data);
      pop.hidden = false;
      this.position(anchor);
      // Trigger smooth enter transition when opening fresh.
      if (warm) {
        pop.dataset.open = 'true';
      } else {
        pop.dataset.open = 'false';
        void pop.offsetWidth;
        pop.dataset.open = 'true';
      }
    };

    if (opts.immediate || opts.pin || warm) renderNow();
    else this.showTimer = setTimeout(renderNow, 170);
  }

  scheduleClose(anchor?: HTMLElement): void {
    clearTimeout(this.showTimer);
    if (this.pinned) return;
    if (anchor && this.anchor !== anchor) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.close(false), 120);
  }

  close(force = true): void {
    clearTimeout(this.showTimer);
    clearTimeout(this.hideTimer);
    if (!force && this.pinned) return;
    const pop = this.root;
    this.pinned = false;
    this.open = false;
    this.anchor = null;
    this.lastClosedAt = performance.now();
    if (!pop) return;
    pop.dataset.instant = 'false';
    pop.dataset.open = 'false';
    const ref = pop;
    setTimeout(() => {
      if (!this.open && ref.dataset.open === 'false') ref.hidden = true;
    }, 130);
  }

  private renderContent(pop: HTMLDivElement, data: AchievementPopoverData): void {
    const def = ACHIEVEMENTS[data.id];
    const closeBtn = this.pinned
      ? el('button', { class: 'ach-pop-close', type: 'button', 'aria-label': 'Close achievement details', text: '×' })
      : null;
    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close(true);
    });

    const head = el(
      'div',
      { class: 'ach-pop-head' },
      el('span', { class: 'ach-pop-icon', 'aria-hidden': 'true', text: def.icon }),
      el(
        'div',
        { class: 'ach-pop-titles' },
        el('div', { class: 'ach-pop-name', text: def.name }),
        el(
          'div',
          { class: 'ach-pop-meta' },
          el('span', { class: 'ach-pop-cat', text: def.category }),
          data.context ? el('span', { class: 'ach-pop-ctx', text: data.context }) : null,
        ),
      ),
      closeBtn,
    );

    const howTo = el(
      'div',
      { class: 'ach-pop-rule' },
      el('div', { class: 'ach-pop-label', text: 'How it’s earned' }),
      el('p', { text: def.howTo }),
    );

    const children: (HTMLElement | null)[] = [head];

    if (data.earners && data.earners.length > 0) {
      const details = data.earners.map((e) => e.detail).filter((d): d is string => Boolean(d));
      const uniqueDetails = new Set(details);
      const sharedDetail = data.earners.length > 1 && details.length === data.earners.length && uniqueDetails.size === 1 ? details[0]! : null;

      if (sharedDetail) {
        const chips = el('div', { class: 'ach-earner-chips' });
        for (const earner of data.earners) {
          const dot = el('span', { class: 'dot' });
          dot.style.background = earner.color;
          const nameEl = el('span', { class: 'ach-earner-name', text: earner.isYou ? `${earner.name} (you)` : earner.name });
          nameEl.style.color = earner.color;
          const countEl = earner.count && earner.count > 1 ? el('span', { class: 'ach-earner-count', text: `×${earner.count}` }) : null;
          chips.append(el('span', { class: 'ach-earner-chip' }, dot, nameEl, countEl));
        }
        children.push(
          el(
            'div',
            { class: 'ach-pop-why' },
            el('div', { class: 'ach-pop-label', text: 'Earned for' }),
            el('div', { class: 'ach-shared-detail', text: sharedDetail }),
            chips,
          ),
        );
      } else {
        const list = el('ul', { class: 'ach-pop-earners' });
        for (const earner of data.earners) {
          const dot = el('span', { class: 'dot' });
          dot.style.background = earner.color;
          const nameEl = el('span', { class: 'ach-earner-name', text: earner.isYou ? `${earner.name} (you)` : earner.name });
          nameEl.style.color = earner.color;
          const countEl = earner.count && earner.count > 1 ? el('span', { class: 'ach-earner-count', text: `×${earner.count}` }) : null;
          const rowTop = el('div', { class: 'ach-earner-top' }, dot, nameEl, countEl);
          const detailEl = earner.detail ? el('div', { class: 'ach-earner-detail', text: earner.detail }) : null;
          list.append(el('li', { class: earner.isYou ? 'is-you' : '' }, rowTop, detailEl));
        }
        children.push(
          el(
            'div',
            { class: 'ach-pop-why' },
            el('div', { class: 'ach-pop-label', text: data.earners.length === 1 ? 'Earned for' : 'Earned by' }),
            list,
          ),
        );
      }
    }

    children.push(howTo);
    pop.replaceChildren(...children.filter((x): x is HTMLElement => x !== null));
  }

  private position(anchor: HTMLElement): void {
    const pop = this.root;
    if (!pop) return;
    if (!anchor.isConnected) {
      this.close(true);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    // Keep left-opening popovers clear of the whole roster or sidebar card instead of overlapping names.
    const hostPanel = anchor.closest<HTMLElement>('.roster, .results-side');
    const leftEdge = hostPanel ? hostPanel.getBoundingClientRect().left : rect.left;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;
    const gap = 8;

    // Measure natural size cleanly without changing layout-animated props.
    pop.style.left = '0px';
    pop.style.top = '0px';
    const pw = pop.offsetWidth || 280;
    const ph = pop.offsetHeight || 150;

    // Prefer opening to the left when anchored on the right half of the screen (Roster / Results sidebar)
    // and there is plenty of horizontal space; otherwise open below or above.
    const spaceLeft = leftEdge - margin - gap;
    const spaceRight = vw - rect.right - margin - gap;
    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;

    let left: number;
    let top: number;
    let side: 'left' | 'right' | 'top' | 'bottom';

    if (rect.left > vw * 0.5 && spaceLeft >= pw) {
      side = 'left';
      left = leftEdge - gap - pw;
      top = Math.max(margin, Math.min(vh - ph - margin, rect.top + rect.height / 2 - ph / 2));
    } else if (spaceBelow >= ph || spaceBelow >= spaceAbove) {
      side = 'bottom';
      left = Math.max(margin, Math.min(vw - pw - margin, rect.left + rect.width / 2 - pw / 2));
      top = Math.min(vh - ph - margin, rect.bottom + gap);
    } else if (spaceAbove >= ph) {
      side = 'top';
      left = Math.max(margin, Math.min(vw - pw - margin, rect.left + rect.width / 2 - pw / 2));
      top = Math.max(margin, rect.top - gap - ph);
    } else if (spaceRight >= pw) {
      side = 'right';
      left = rect.right + gap;
      top = Math.max(margin, Math.min(vh - ph - margin, rect.top + rect.height / 2 - ph / 2));
    } else {
      side = 'bottom';
      left = Math.max(margin, Math.min(vw - pw - margin, rect.left + rect.width / 2 - pw / 2));
      top = Math.max(margin, Math.min(vh - ph - margin, rect.bottom + gap));
    }

    pop.dataset.side = side;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }
}

export const achievementPopover = new AchievementPopoverController();

/** Wire hover, focus and click/tap interactions on any badge or achievement button. */
export function bindAchievementTrigger(trigger: HTMLElement, getData: () => AchievementPopoverData): void {
  trigger.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'touch') return;
    achievementPopover.show(trigger, getData(), { pin: false });
  });
  trigger.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    achievementPopover.scheduleClose(trigger);
  });
  trigger.addEventListener('focus', () => {
    if (trigger.matches(':focus-visible')) {
      achievementPopover.show(trigger, getData(), { pin: false, immediate: true });
    }
  });
  trigger.addEventListener('blur', () => {
    achievementPopover.scheduleClose(trigger);
  });
  trigger.addEventListener('pointerdown', (e) => e.stopPropagation());
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    achievementPopover.show(trigger, getData(), { pin: true, immediate: true });
  });
}
