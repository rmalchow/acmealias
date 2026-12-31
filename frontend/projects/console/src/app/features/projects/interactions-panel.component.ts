import { ChangeDetectionStrategy, Component, computed, inject, input, OnChanges, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, ApiService, EntityChip, HelpHintComponent, Interaction, OffsetPaging, Pager, t, Tooltip, TranslatePipe } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
import type { Tone } from '@picoalias/shared';
import { Toggle } from '@pico/pico-uikit';
/**
 * Recent interactions: every challenge this project published, who published it and from where, and
 * whether the CA ever came to look.
 *
 * This is the panel that answers the question the rest of the console cannot. A renewal that
 * never happened leaves no trace in the live challenge view — nothing is live — and only a thin
 * one in the audit trail, because nobody changed any inventory. It shows up here as a
 * publication with a query count of zero, which almost always means the customer's
 * `_acme-challenge` CNAME is missing or points somewhere else. Hence the "never queried" filter:
 * it turns "renewals are failing somewhere" into a list of domains to go and fix.
 */
@Component({
  selector: 'app-interactions-panel',
  imports: [DatePipe, FormsModule, HelpHintComponent, Icon, Pager, Toggle, Tooltip, TranslatePipe, DataList, DataCell, EntityChip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div class="kit-bar-start">
          <h2>
            {{ 'console.interactions.heading' | t }}
            <app-help-hint
              [heading]="'console.interactions.heading' | t"
              [paragraphs]="helpParagraphs"
            />
          </h2>
        </div>
        <div class="kit-bar-end">
          <button type="button" [disabled]="paging.loading()" (click)="load()"><kit-icon name="refresh" /> {{ 'console.common.refresh' | t }}</button>
        </div>
      </header>

      <div class="kit-toolbar">
        <label class="kit-search acme-grow">
          <kit-icon name="search" />
          <input
            type="search"
            name="q"
            [attr.aria-label]="'console.interactions.filter' | t"
            [(ngModel)]="query"
            (ngModelChange)="onQueryChange()"
            [placeholder]="'console.interactions.filter_placeholder' | t"
            autocomplete="off"
          />
        </label>
        <kit-toggle [checked]="onlyUnqueried" (changed)="onlyUnqueried = $event; reload()">{{ 'console.interactions.never_queried_only' | t }}</kit-toggle>
      </div>

      @if (error(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      <!-- One row per challenge the project published. The domains are client chips; the
           source and outcome cells keep their two-line shape. -->
      <kit-data-list class="acme-interactions" [columns]="columns" [label]="'console.interactions.heading' | t" [attr.aria-busy]="paging.loading()">
        @for (i of paging.items(); track i.id) {
          <div class="kit-row kit-data-row" role="row">
            <kit-data-cell [column]="cols.when">
              <div class="kit-clip-lines">
                <span [title]="i.publishedAt | date: 'medium'">{{ i.publishedAt | date: 'short' }}</span>
                <span class="kit-hint">{{ lifetime(i) }}</span>
              </div>
            </kit-data-cell>
            <kit-data-cell [column]="cols.domains">
              @for (d of i.domainNames; track d) {
                <app-chip kind="client" [name]="d" />
              } @empty {
                <span class="kit-hint">{{ 'console.interactions.no_domains' | t }}</span>
              }
              <div class="kit-hint kit-mono">{{ i.aliasLabel }}</div>
            </kit-data-cell>
            <!-- Who published, from where, and how they named us: one source, one cell. -->
            <kit-data-cell [column]="cols.source">
              <div class="kit-clip-lines">
                <span class="kit-mono" [appTooltip]="i.clientIp">{{ i.clientIp ?? '—' }}</span>
                <span class="kit-hint">
                  <span class="kit-mono" [appTooltip]="'console.interactions.key_tip' | t: { id: i.keyId ?? ('console.interactions.unknown' | t) }">{{ i.keyId ?? ('console.interactions.no_key' | t) }}</span>
                  · <span [appTooltip]="formHint(i)" tabindex="0">{{ i.fqdnForm }}</span>
                </span>
              </div>
            </kit-data-cell>
            <!-- The verdict, and the queries it rests on. -->
            <kit-data-cell [column]="cols.outcome">
              <div class="kit-clip-lines">
                <span><span class="kit-pill" [class]="outcomeTone(i.outcome)" [appTooltip]="outcomeHint(i.outcome)" tabindex="0">{{ i.outcome }}</span></span>
                <span class="kit-hint">
                  @if (i.queryCount) {
                    {{ 'console.interactions.queries' | t: { n: i.queryCount, time: (i.firstQueriedAt | date: 'shortTime') ?? '' } }}
                  } @else {
                    {{ 'console.interactions.never_queried' | t }}
                  }
                </span>
              </div>
            </kit-data-cell>
          </div>
        }
      </kit-data-list>
      <!-- The empty line sits under the table rather than in a row of it: the table may be wider than
           a phone, and a message centred across it would start off-screen. -->
      @if (!paging.items().length) {
        <p class="kit-empty">
          @if (!loaded()) {
            {{ 'console.common.loading' | t }}
          } @else if (onlyUnqueried) {
            {{ 'console.interactions.all_queried' | t }}
          } @else if (query.trim()) {
            {{ 'console.interactions.no_match' | t }}
          } @else {
            {{ 'console.interactions.none_yet' | t }}
          }
        </p>
      }

      @if (paging.pages() > 1) {
        <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
      }
    </section>
  `,
  styleUrl: './interactions-panel.component.css',
})
export class InteractionsPanelComponent implements OnChanges {
  private readonly api = inject(ApiService);

  readonly projectId = input.required<string>();

  readonly helpParagraphs = [
    t('console.interactions.help_1'),
    t('console.interactions.help_2'),
    t('console.interactions.help_3'),
    t('console.interactions.help_4'),
  ];

  query = '';
  onlyUnqueried = false;
  private debounce?: ReturnType<typeof setTimeout>;

  /** One page of publications, limit/offset against X-Total-Count (design D5). */
  readonly paging = new OffsetPaging<Interaction>((limit, offset) => {
    const params: Record<string, string | number> = { limit, offset };
    if (this.query.trim()) params['q'] = this.query.trim();
    if (this.onlyUnqueried) params['unqueried'] = 'true';
    return this.api.list<Interaction>(`/projects/${this.projectId()}/interactions`, params);
  });

  readonly error = computed(() => {
    const err = this.paging.error();
    return err ? apiErrorMessage(err) : null;
  });

  /** False until the first answer: only then may the empty row say "Loading…" (later loads keep the rows). */
  readonly loaded = signal(false);

  ngOnChanges(): void {
    void this.paging.load().then(() => this.loaded.set(true));
  }

  onQueryChange(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.reload(), 250);
  }

  /** A filter changed: back to page one. */
  reload(): void {
    void this.paging.reset();
  }

  /** Reads the current page again (the Refresh button). */
  load(): void {
    void this.paging.load();
  }

  /** How long the value stayed published — the shape of a healthy validation is seconds. */
  lifetime(i: Interaction): string {
    if (!i.withdrawnAt) return t('console.interactions.still_published');
    const ms = new Date(i.withdrawnAt).getTime() - new Date(i.publishedAt).getTime();
    if (ms < 1000) return t('console.interactions.withdrawn_immediately');
    const s = Math.round(ms / 1000);
    return s < 90
      ? t('console.interactions.withdrawn_seconds', { n: s })
      : t('console.interactions.withdrawn_minutes', { n: Math.round(s / 60) });
  }

  /** The four columns, declared once: the list's head and every row's cell read the same objects. */
  protected readonly cols = {
    when: { key: 'when', label: t('console.interactions.col_when'), width: 'minmax(9rem, 0.8fr)' },
    domains: { key: 'domains', label: t('console.interactions.col_domains'), width: 'minmax(0, 1.6fr)' },
    source: { key: 'source', label: t('console.interactions.col_source'), width: 'minmax(11rem, 1fr)' },
    outcome: { key: 'outcome', label: t('console.interactions.col_outcome'), width: 'minmax(10rem, 0.9fr)' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = Object.values(this.cols);

  formHint(i: Interaction): string {
    switch (i.fqdnForm) {
      case 'alias':
        return t('console.interactions.form_alias');
      case 'acme-dns':
        // Worth spelling out, because the row will end differently from the others and somebody
        // reading the column should know why before they go looking for a bug.
        return t('console.interactions.form_acme_dns');
      default:
        return t('console.interactions.form_own');
    }
  }

  outcomeTone(outcome: Interaction['outcome']): Tone {
    switch (outcome) {
      case 'validated':
        return 'ok';
      case 'unqueried':
        return 'bad';
      case 'live':
        return 'info';
      default:
        return 'warn';
    }
  }

  outcomeHint(outcome: Interaction['outcome']): string {
    switch (outcome) {
      case 'validated':
        // An acme-dns client withdraws nothing, so for those it means the value expired after
        // being queried, which is the same good ending.
        return t('console.interactions.outcome_validated');
      case 'unqueried':
        return t('console.interactions.outcome_unqueried');
      case 'live':
        return t('console.interactions.outcome_live');
      default:
        return t('console.interactions.outcome_pending');
    }
  }
}
