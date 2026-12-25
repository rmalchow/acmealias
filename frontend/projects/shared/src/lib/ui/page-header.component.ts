import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../i18n/i18n';

/** One crumb in the trail. A null `link` is the current page: text, never a link. */
export interface Crumb {
  label: string;
  link?: string | unknown[] | null;
}

/**
 * The top of every screen: four rows of fixed height (redesign-ui-idp-kit, design D7), so the first
 * row of real content starts at the same height on every page, and moving between Projects and the
 * audit log does not shift what the operator is about to click.
 *
 *   breadcrumb    1.5rem    <nav aria-label="Breadcrumb"><ol>
 *   headline      2.5rem    the h1, [pageBadges] (state pills) beside it, and [pageActions] at its end
 *   subheadline   1.5rem    reserved even when empty; `subtitle`, or [pageSubtitle] when it holds a link
 *   tabs          2.5rem    [pageTabs]; reserved only when the screen has tabs (`tabs`)
 *
 * Below 37.5rem the tabs drop their icons and close up, so three tabs with counts fit 360px instead of
 * the last one clipping ("Chan…"); a row that still does not fit scrolls sideways (the kit's .kit-tabs).
 */
@Component({
  selector: 'app-page-header',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="acme-page-head">
      <nav class="acme-crumbs" [attr.aria-label]="'shared.page.breadcrumb' | t">
        <ol>
          @for (c of crumbs(); track $index; let last = $last) {
            <li>
              @if (c.link && !last) {
                <a [routerLink]="c.link">{{ c.label }}</a>
              } @else {
                <span [attr.aria-current]="last ? 'page' : null">{{ c.label }}</span>
              }
            </li>
          }
        </ol>
      </nav>
      <div class="acme-head-row">
        <h1>{{ title() }}</h1>
        <span class="acme-badges"><ng-content select="[pageBadges]" /></span>
        <div class="acme-actions"><ng-content select="[pageActions]" /></div>
      </div>
      <p class="acme-subtitle">{{ subtitle() }}<ng-content select="[pageSubtitle]" /></p>
      @if (tabs()) {
        <div class="acme-tabs"><ng-content select="[pageTabs]" /></div>
      }
    </header>
  `,
  styleUrl: './page-header.component.css',
})
export class PageHeaderComponent {
  readonly crumbs = input<Crumb[]>([]);
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  /** Whether the screen has a row of tabs under the subheadline. */
  readonly tabs = input(false);
}
