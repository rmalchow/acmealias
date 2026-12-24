import { DestroyRef, Directive, ElementRef, effect, inject, input } from '@angular/core';
import { hasPopover, place, type Side } from './place';

let seq = 0;

// When the last key that moves focus was pressed. A tooltip opens on focus only right after one, so
// focus a script moves (a dialog focusing its first button, focus returning to an opener) stays quiet
// even where the browser would draw a focus ring for it.
const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
let navKeyAt = Number.NEGATIVE_INFINITY;
let listening = false;
function listen(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('keydown', (e) => NAV_KEYS.has(e.key) && (navKeyAt = Date.now()), true);
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/**
 * [appTooltip]="'Delete example.org'": a short text shown on hover AND on keyboard focus, after a short
 * delay, and announced through aria-describedby (design D4; admin-console: "An icon action is still
 * announced"). It is a manual popover in the top layer, so a table's overflow never clips it and it
 * never takes light dismiss away from an open menu. An icon-only button still needs its own
 * aria-label: the tooltip describes, the label names.
 *
 * A tooltip that repeats text already on screen (a clipped cell's full value) adds nothing while the
 * text fits, so it shows only when its text is actually cut off: when the host is or contains a
 * `.kit-clip` and has text of its own, or when the tooltip's text is the host's whole text (measured on
 * the host, its .kit-clip parts and the .kit-clip cell around it).
 * `appTooltipTruncated` forces the rule on (true) or off (false). It opens on keyboard focus
 * (:focus-visible right after a Tab or an arrow key), never on focus moved by a script.
 */
@Directive({
  selector: '[appTooltip]',
  host: {
    '(mouseenter)': 'later()',
    '(focusin)': 'focused($event)',
    '(mouseleave)': 'hide()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
    '(click)': 'hide()',
  },
})
export class Tooltip {
  readonly appTooltip = input<string | null | undefined>('');
  readonly appTooltipSide = input<Side>('top');
  /** Show only when the text is cut off: null decides from the markup (see above). */
  readonly appTooltipTruncated = input<boolean | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly id = `app-tip-${++seq}`;
  private tip: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stop: (() => void) | null = null;

  constructor() {
    listen();
    // The description is linked even before the tooltip first shows, so a screen reader hears it on
    // the first focus. The element itself is made on demand and kept hidden.
    effect(() => {
      const text = this.appTooltip();
      if (text) {
        this.element().textContent = text;
        this.host.setAttribute('aria-describedby', this.id);
      } else {
        this.host.removeAttribute('aria-describedby');
        this.hide();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.hide();
      this.tip?.remove();
    });
  }

  protected focused(e: FocusEvent): void {
    const target = e.target instanceof Element ? e.target : this.host;
    let visible = true;
    try {
      visible = target.matches(':focus-visible');
    } catch {
      // a browser without :focus-visible: the key check alone decides
    }
    if (visible && Date.now() - navKeyAt < 1000) this.later();
  }

  protected later(): void {
    if (!this.appTooltip()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.show(), 300);
  }

  private show(): void {
    if (!this.needed()) return;
    const tip = this.element();
    tip.hidden = false;
    if (hasPopover(tip)) {
      try {
        tip.showPopover();
      } catch {
        // already open
      }
    }
    this.stop?.();
    this.stop = place(this.host, tip, this.appTooltipSide());
  }

  hide(): void {
    clearTimeout(this.timer);
    this.stop?.();
    this.stop = null;
    if (!this.tip) return;
    if (hasPopover(this.tip) && this.tip.matches(':popover-open')) this.tip.hidePopover();
    this.tip.hidden = true;
  }

  /** False when the tooltip would only repeat text that fits on screen. */
  private needed(): boolean {
    const own = norm(this.host.textContent);
    const clipped = this.clipped();
    let rule = this.appTooltipTruncated();
    if (rule === null) {
      const clips = this.host.matches('.kit-clip, .kit-clip-lines') || !!this.host.querySelector('.kit-clip');
      rule = !!own && (clips || own === norm(this.appTooltip()));
    }
    if (!rule) return true;
    return [this.host, ...clipped].some((el) => el.scrollWidth > el.clientWidth);
  }

  /** The .kit-clip boxes the host's text is cut in: around it, itself, or inside it. */
  private clipped(): HTMLElement[] {
    const out: HTMLElement[] = [];
    const around = this.host.closest<HTMLElement>('.kit-clip, .kit-clip-lines');
    if (around) out.push(around, ...(Array.from(around.children) as HTMLElement[]));
    out.push(...Array.from(this.host.querySelectorAll<HTMLElement>('.kit-clip, .kit-clip > *, .kit-clip-lines > *')));
    return out;
  }

  private element(): HTMLElement {
    if (!this.tip) {
      const tip = document.createElement('div');
      tip.id = this.id;
      tip.className = 'kit-tooltip';
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('popover', 'manual');
      tip.hidden = true;
      document.body.append(tip);
      this.tip = tip;
    }
    return this.tip;
  }
}
