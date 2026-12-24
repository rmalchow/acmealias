import { ChangeDetectionStrategy, Component, ElementRef, inject, input } from '@angular/core';
import { Icon } from '@pico/pico-uikit';
import { TranslatePipe, t } from '../i18n/i18n';
import { PAGE_SIZES, type OffsetPaging } from './paging';

/**
 * <app-pager [paging]="paging" />: under a paged table, in `.kit-table-foot`. The range ("26–50 of
 * 112"), the page size, previous, "Page 2 of 5", next. Every control keeps its place while paging, so
 * the next-button does not move under the pointer. Taken from the idp's pager, with a total to show
 * (the idp pages by cursor and has none).
 *
 * ‹ Page n of m › is one unit that never wraps apart; on a narrow screen the range and it share the
 * first line and the page size takes its own. An empty list (total 0) has nothing to page: the pager
 * hides but keeps its space, so the foot band does not change height when rows arrive. Paging with the
 * card's top scrolled away brings the card's top back into view — the new page starts at its first row,
 * not wherever the pointer was at the bottom of the old one.
 */
@Component({
  selector: 'app-pager',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'navigation', '[attr.aria-label]': 'pagesLabel', '[class.kit-pager-empty]': 'p().total() === 0', '[attr.aria-hidden]': 'p().total() === 0 || null' },
  template: `
    <span class="kit-pager-range">{{ p().range() }}</span>
    <select class="kit-pager-size" [attr.aria-label]="'pager.rows_per_page' | t" (change)="resize($event)">
      @for (n of sizes; track n) { <option [value]="n" [selected]="n === p().size()">{{ 'pager.per_page' | t: { n } }}</option> }
    </select>
    <span class="kit-pager-nav">
      <button type="button" class="kit-btn icon" [attr.aria-label]="'pager.previous' | t" [disabled]="!p().hasPrev() || p().loading()" (click)="go(-1)">
        <kit-icon name="chevron-left" />
      </button>
      <span class="kit-pager-where" aria-current="page">{{ 'pager.page_of' | t: { page: p().page(), pages: p().pages() } }}</span>
      <button type="button" class="kit-btn icon" [attr.aria-label]="'pager.next' | t" [disabled]="!p().hasNext() || p().loading()" (click)="go(1)">
        <kit-icon name="chevron-right" />
      </button>
    </span>
  `,
  styleUrl: './pager.css',
})
export class Pager {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly paging = input.required<OffsetPaging<unknown>>();
  protected readonly p = this.paging;
  protected readonly sizes = PAGE_SIZES;
  readonly pagesLabel = t('pager.pages');

  protected resize(e: Event): void {
    void this.paging().resize(Number((e.target as HTMLSelectElement).value));
  }

  protected go(step: -1 | 1): void {
    this.reveal();
    void (step < 0 ? this.paging().prev() : this.paging().forward());
  }

  /** Brings the list's card (or the pager's parent) back into view when its top is above the screen. */
  private reveal(): void {
    const el = this.host.nativeElement;
    const top = el.closest<HTMLElement>('.kit-card') ?? el.parentElement;
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView?.({ block: 'start' });
  }
}
