import { ChangeDetectionStrategy, Component, TemplateRef, computed, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icon } from '@pico/pico-uikit';
import type { IconName } from '@pico/pico-uikit';

/**
 * Where an info box remembers whether it is open.
 *
 * One key per box, namespaced, so two boxes on one screen are two decisions and a box that is
 * renamed starts open again rather than inheriting a stranger's state.
 */
const STORAGE_PREFIX = 'acme.infobox.';

const TONES = { info: 'info', warning: 'warn', error: 'bad', success: 'ok' } as const;
const ICONS_BY_TYPE: Record<'info' | 'warning' | 'error' | 'success', IconName> = {
  info: 'info',
  warning: 'warning',
  error: 'ban',
  success: 'circle-check',
};

/**
 * An info box that can be folded away to its heading, and stays that way.
 *
 * These boxes are all the same shape: a sentence or six explaining what a screen is, which is
 * exactly what somebody needs on their first visit and exactly what is in their way on their
 * fiftieth. The console had no answer to that — the text was either present for everybody forever
 * or written for nobody — so the boxes grew shorter than they should be, which is the wrong fix.
 * Collapsing is the right one: it lets the copy be as long as the subject needs while costing a
 * returning reader one line.
 *
 * OPEN BY DEFAULT, and that is the whole argument for which default. A box collapsed on first
 * sight is a box nobody opens, and some of these carry things a customer genuinely has to read
 * once — what a project key reaches, what a CAA record with an account URI prevents. The reader
 * closes it when they have read it; the console does not decide they have.
 *
 * The state is per browser and per box in localStorage, which is the right storage for exactly
 * this: a preference about presentation, worth nothing to anybody else, and free to be lost. A
 * private window, cleared site data or a second machine simply shows the box open again, which is
 * the same thing a first visit does. Every access is wrapped, because reading it THROWS rather
 * than returning null in some contexts.
 *
 * The body arrives as a TemplateRef rather than through <ng-content>, so it is only instantiated
 * while the box is open. Callers that only have a sentence pass `text` instead. Drawn as the kit's
 * `.kit-notice` in the tone of its type (redesign-ui-idp-kit, task 5.3).
 */
@Component({
  selector: 'app-info-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, Icon],
  template: `
    <div class="kit-notice acme-box" [class]="tone()" [class.collapsed]="!open()">
      <!--
        The heading IS the control: a separate chevron button beside it would be a second target for
        one action. aria-expanded makes that legible to a screen reader; the chevron is decoration.
      -->
      <button type="button" class="acme-toggle" [attr.aria-expanded]="open()" (click)="toggle()">
        <kit-icon class="lead" [name]="icon()" />
        <span class="acme-heading">{{ heading() }}</span>
        <kit-icon class="acme-chevron" name="chevron-down" />
      </button>
      @if (open()) {
        <div class="acme-text">
          @if (body(); as tpl) {
            <ng-container *ngTemplateOutlet="tpl" />
          } @else {
            {{ text() }}
          }
        </div>
      }
    </div>
  `,
  styleUrl: './info-box.component.css',
})
export class InfoBoxComponent {
  /** Distinguishes this box's remembered state from every other box's. Stable across releases. */
  readonly key = input.required<string>();
  readonly heading = input.required<string>();
  /** The body, for a caller that has markup. */
  readonly body = input<TemplateRef<unknown> | null>(null);
  /** The body, for a caller that has a sentence. Ignored when `body` is set. */
  readonly text = input('');
  /** `info` unless a caller has a reason. The names are the old alert's; they map onto the kit's tones. */
  readonly type = input<'info' | 'warning' | 'error' | 'success'>('info');
  protected readonly tone = computed(() => TONES[this.type()]);
  protected readonly icon = computed<IconName>(() => ICONS_BY_TYPE[this.type()]);

  private readonly closed = signal<Set<string>>(readClosed());

  readonly open = computed(() => !this.closed().has(this.key()));

  toggle(): void {
    const key = this.key();
    const next = new Set(this.closed());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.closed.set(next);
    write(key, !next.has(key));
  }
}

/**
 * Which boxes this browser has closed.
 *
 * Read once per component rather than kept in a service: there is no shared state to coordinate —
 * two boxes never disagree about one key, because a key belongs to one box — and a service would
 * be an injection every caller has to remember for a preference that fits in a string.
 */
function readClosed(): Set<string> {
  const out = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(STORAGE_PREFIX) && localStorage.getItem(k) === 'closed') {
        out.add(k.slice(STORAGE_PREFIX.length));
      }
    }
  } catch {
    // Storage can be unavailable or throw on access — a private window, blocked site data, a
    // thumbnail renderer. Every box then reads as open, which is what a first visit looks like.
  }
  return out;
}

function write(key: string, open: boolean): void {
  try {
    if (open) localStorage.removeItem(STORAGE_PREFIX + key);
    else localStorage.setItem(STORAGE_PREFIX + key, 'closed');
  } catch {
    // Nothing is remembered; the box still opens and closes for this visit.
  }
}
