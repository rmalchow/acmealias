import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, input, output, signal, viewChild,
} from '@angular/core';

/**
 * A button that opens a menu (design D4, D7): the user menu and the account switcher.
 *
 *     <app-menu label="Ada Lovelace, account menu">
 *       <ng-container trigger><kit-avatar …/> Ada</ng-container>
 *       <button role="menuitem" (click)="signOut()">Sign out</button>
 *     </app-menu>
 *
 * Whatever is projected with role="menuitem" is an item; so is a role="menuitemradio" (a choice such as
 * the theme, drawn as a .kit-seg of buttons), which leaves the menu open so the pick is seen to take. Arrow keys, Home and End move between them;
 * Escape and Tab close and return focus to the button; a click outside closes; choosing an item closes.
 * Taken from the idp's UserMenu, with the items left to the caller. Anything else projected (a filter
 * field, a heading, a separator) is shown as it is.
 */
const ITEMS = '[role=menuitem]:not([disabled]), [role=menuitemradio]:not([disabled]), [role=menuitemcheckbox]:not([disabled])';

@Component({
  selector: 'app-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)' },
  template: `
    <button
      #button
      type="button"
      class="kit-btn kit-menu-trigger"
      [class]="triggerClass()"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      [attr.aria-label]="label() || null"
      [disabled]="disabled()"
      (click)="toggle()"
      (keydown)="buttonKey($event)"
    >
      <ng-content select="[trigger]" />
    </button>
    @if (open()) {
      <div #menu class="kit-menu" [class.start]="align() === 'start'" role="menu" tabindex="-1" [attr.aria-label]="label() || null"
        (keydown)="menuKey($event)" (click)="picked($event)">
        <ng-content />
      </div>
    }
  `,
  styleUrl: './menu.css',
})
export class Menu {
  /** The menu's accessible name, also the trigger's when its content is not text. */
  readonly label = input('');
  /** Which edge of the trigger the menu lines up with. */
  readonly align = input<'start' | 'end'>('end');
  /** Extra classes for the trigger button (e.g. 'ghost'). */
  readonly triggerClass = input('');
  readonly disabled = input(false);
  /** Fires when the menu opens, e.g. to focus a filter field instead of the first item. */
  readonly opened = output<void>();

  readonly open = signal(false);
  private readonly button = viewChild.required<ElementRef<HTMLButtonElement>>('button');
  private readonly menu = viewChild<ElementRef<HTMLElement>>('menu');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected toggle(): void {
    if (this.open()) this.close(false);
    else this.show(false);
  }

  private show(focusFirst: boolean): void {
    this.open.set(true);
    this.opened.emit();
    if (focusFirst) afterNextRender(() => this.items()[0]?.focus(), { injector: this.injector });
  }

  /** Closes; returns the focus to the button when asked (Escape, an item chosen). */
  close(refocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    if (refocus) this.button().nativeElement.focus();
  }

  private items(): HTMLElement[] {
    return [...(this.menu()?.nativeElement.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
  }

  protected buttonKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !this.open())) {
      e.preventDefault();
      this.show(true);
    } else if (e.key === 'Escape') {
      this.close(true);
    }
  }

  protected menuKey(e: KeyboardEvent): void {
    const items = this.items();
    const i = items.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        items[(i + 1) % items.length]?.focus();
        break;
      case 'ArrowUp':
        e.preventDefault();
        items[(i - 1 + items.length) % items.length]?.focus();
        break;
      case 'Home':
        e.preventDefault();
        items[0]?.focus();
        break;
      case 'End':
        e.preventDefault();
        items.at(-1)?.focus();
        break;
      case 'Escape':
        e.preventDefault();
        this.close(true);
        break;
      case 'Tab':
        this.close(true);
        break;
    }
  }

  protected picked(e: Event): void {
    const item = (e.target as HTMLElement).closest('[role=menuitem]');
    if (item && !item.hasAttribute('disabled')) this.close(true);
  }

  protected outside(e: Event): void {
    if (this.open() && !this.host.contains(e.target as Node)) this.close(false);
  }
}
