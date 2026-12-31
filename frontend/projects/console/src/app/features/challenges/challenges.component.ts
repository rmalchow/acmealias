import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, ChallengeEntry, EntityChip, OffsetPaging, PageHeaderComponent, Pager, TranslatePipe, Tooltip, apiErrorMessage, t } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
/**
 * 19.5 — what is answerable right now. The screen that answers "is a renewal happening at this
 * moment", which is otherwise invisible (D11): alias, age and the key that published it.
 */
@Component({
  selector: 'app-challenges',
  imports: [DatePipe, FormsModule, PageHeaderComponent, Icon, Pager, Tooltip, TranslatePipe, DataList, DataCell, EntityChip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header [crumbs]="[{ label: ('console.challenges.title' | t) }]" [title]="'console.challenges.title' | t" [subtitle]="subtitle()" />

    @if (error(); as msg) {
      <p class="kit-notice bad">{{ msg }}</p>
    }

    <section class="kit-card">
      <div class="kit-toolbar">
        <label class="kit-search acme-grow">
          <kit-icon name="search" />
          <input
            type="search"
            name="q"
            [attr.aria-label]="'console.challenges.filter' | t"
            [(ngModel)]="query"
            (ngModelChange)="onQueryChange()"
            [placeholder]="'console.challenges.filter_placeholder' | t"
            autocomplete="off"
          />
        </label>
        <button type="button" class="end" [disabled]="paging.loading()" (click)="load()">
          <kit-icon name="refresh" /> {{ 'console.challenges.refresh' | t }}
        </button>
      </div>

      <div class="kit-card-body">
        <kit-data-list [columns]="columns" [label]="'console.challenges.title' | t" [attr.aria-busy]="paging.loading()">
          @for (c of paging.items(); track c.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.challenge">
                <app-chip kind="client" icon="refresh" [name]="c.aliasLabel" [explain]="c.challengeName" />
              </kit-data-cell>
              <kit-data-cell [column]="cols.value" class="kit-mono" [appTooltip]="c.value">{{ c.value }}</kit-data-cell>
              <kit-data-cell [column]="cols.publishedBy" [appTooltip]="c.publishedBy ?? ''">
                @if (c.publishedBy) {
                  <span class="kit-mono">{{ c.publishedBy }}</span>
                } @else {
                  <span class="kit-hint">{{ 'console.challenges.unknown' | t }}</span>
                }
              </kit-data-cell>
              <kit-data-cell [column]="cols.expires">
                <span [title]="c.expiresAt | date: 'medium'">{{ c.expiresAt | date: 'short' }}</span>
                <span class="kit-hint">{{ 'console.challenges.published_ago' | t: { n: c.ageSeconds } }}</span>
              </kit-data-cell>
            </div>
          } @empty {
            <div class="kit-empty">
              @if (!loaded()) {
                {{ 'console.challenges.loading' | t }}
              } @else if (query.trim()) {
                {{ 'console.challenges.no_match' | t }}
              } @else {
                {{ 'console.challenges.none_live' | t }}
              }
            </div>
          }
        </kit-data-list>
      </div>

      @if (paging.pages() > 1) {
        <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
      }
    </section>
  `,
})
export class ChallengesComponent implements OnInit {
  private readonly api = inject(ApiService);

  /** The list's columns, declared once: the head and every row's cell read the same object. */
  readonly cols = {
    challenge: { key: 'challenge', label: t('console.challenges.col_challenge'), width: 'minmax(12rem, 1.6fr)' },
    value: { key: 'value', label: t('console.challenges.col_value'), width: 'minmax(7rem, 1fr)' },
    publishedBy: { key: 'publishedBy', label: t('console.challenges.col_published_by'), width: 'minmax(7rem, 1fr)' },
    expires: { key: 'expires', label: t('console.challenges.col_expires'), width: 'minmax(7rem, 1fr)' },
  } satisfies Record<string, KitColumn>;
  readonly columns = Object.values(this.cols);

  query = '';
  private debounce?: ReturnType<typeof setTimeout>;

  /** One page of live challenges, limit/offset against X-Total-Count (design D5). */
  readonly paging = new OffsetPaging<ChallengeEntry>((limit, offset) => {
    const params: Record<string, string | number> = { limit, offset };
    if (this.query.trim()) params['q'] = this.query.trim();
    return this.api.list<ChallengeEntry>('/challenges', params);
  });

  readonly error = computed(() => {
    const err = this.paging.error();
    return err ? apiErrorMessage(err) : null;
  });

  readonly subtitle = () => {
    return t('console.challenges.answerable', { n: this.paging.total() });
  };

  /** False until the first answer: only then may the empty row say "Loading…" (later loads keep the rows). */
  readonly loaded = signal(false);

  ngOnInit(): void {
    void this.paging.load().then(() => this.loaded.set(true));
  }

  /** Typing filters after a pause, and a new filter starts at page one. */
  onQueryChange(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.paging.reset(), 250);
  }

  /** Reads the current page again (the Refresh button). */
  load(): void {
    void this.paging.load();
  }
}
