import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Icon } from '../../kit/icon';
import { hasPopover, place } from '../../kit/place';
import { t } from '../../kit/i18n';

let seq = 0;

/**
 * The question mark beside a headline, and the box it opens.
 *
 * A POPOVER RATHER THAN A TOOLTIP, because of what it has to hold: two or three sentences explaining
 * what a whole panel is, with a title. A BUTTON, so it is reachable by keyboard and announced as
 * something that can be operated. It opens on click, and on hover for a pointer; Escape or a click
 * outside closes it (the Popover API's light dismiss, design D4).
 *
 * The copy lives at the call site, next to the panel it describes.
 */
@Component({
  selector: 'app-help-hint',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      #trigger
      type="button"
      class="hint"
      [attr.aria-label]="whatIsThis()"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="id"
      (click)="toggle()"
      (mouseenter)="show()"
    >
      <app-icon name="question-circle" />
    </button>
    <div #pop class="kit-help-pop" [id]="id" popover="auto" role="dialog" [attr.aria-label]="heading()" (toggle)="toggled($event)">
      <p class="title">{{ heading() }}</p>
      @for (p of paragraphs(); track $index) {
        <p>{{ p }}</p>
      }
      <ng-content />
    </div>
  `,
  styleUrl: './help-hint.component.css',
})
export class HelpHintComponent {
  /** The box's title: normally the headline the icon sits beside. */
  readonly heading = input.required<string>();
  /** One string per paragraph. */
  readonly paragraphs = input<string[]>([]);
  // Richer content (a command with a copy button, a list) is projected after the paragraphs; a
  // <p class="title"> in it reads as a subheading.

  protected readonly id = `app-help-${++seq}`;
  protected readonly whatIsThis = () => t('shared.help.what_is_this', { heading: this.heading() });
  protected readonly open = signal(false);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly pop = viewChild.required<ElementRef<HTMLElement>>('pop');
  private stop: (() => void) | null = null;
  /** What the open box is placed against: the "?" unless show() was given another element. */
  private anchor: HTMLElement | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop?.());
  }

  /**
   * Opens the box; public so a control elsewhere (a "replace" pill) can point at this help. Given
   * that control as `anchor`, the box opens next to it rather than next to the "?" — which may be a
   * screen away, so the box would appear somewhere the reader is not looking.
   */
  show(anchor?: HTMLElement): void {
    const pop = this.pop().nativeElement;
    if (!hasPopover(pop)) return;
    if (pop.matches(':popover-open')) {
      // A hover over the "?" leaves an open box where it is; another control moves it to itself.
      if (anchor && anchor !== this.anchor) {
        this.anchor = anchor;
        this.follow();
      }
      return;
    }
    this.anchor = anchor ?? null;
    pop.showPopover();
  }

  protected toggle(): void {
    const pop = this.pop().nativeElement;
    if (!hasPopover(pop)) return;
    if (pop.matches(':popover-open')) pop.hidePopover();
    else {
      this.anchor = null;
      pop.showPopover();
    }
  }

  protected toggled(e: Event): void {
    const opened = (e as ToggleEvent).newState === 'open';
    this.open.set(opened);
    if (opened) this.follow();
    else {
      this.stop?.();
      this.stop = null;
      this.anchor = null;
    }
  }

  /** Places the box against its anchor, kept inside the page's content column (<main>) where it fits. */
  private follow(): void {
    this.stop?.();
    const anchor = this.anchor?.isConnected ? this.anchor : this.trigger().nativeElement;
    this.stop = place(anchor, this.pop().nativeElement, 'bottom', { within: anchor.closest('main') });
  }
}
