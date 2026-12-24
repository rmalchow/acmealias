import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
import { Pager } from '../ui/pager';
import { OffsetPaging } from '../ui/paging';
import { SortState } from '../ui/sort';
import { EntityChip } from '../ui/entity-chip';
import { Tooltip } from '../ui/tooltip';
import type { Tone } from '../ui/tone';
import { ago, day, exactTime } from '../ui/when';
import { TranslatePipe, t } from '../i18n/i18n';
import { apiErrorMessage } from '../core/api.service';
import { API_ROOT } from '../core/api-root';
import { StaffUseCell, trendOf } from './staff-card';
import { type SortChoice, StaffPeriodSeg, StaffSortSelect, countOf, parseStateCounts, staffListWithHeaders, unfilteredCount } from './staff-controls';
import { bindListToUrl, listFields } from './staff-url-state';
import type { StaffDomain, StaffDomainFilterState, StaffDomainState, StaffDomainStateCounts, StaffPeriod } from './staff.models';

/** The activation states, in the customer console's tones (D7). */
export const STAFF_DOMAIN_STATES: { value: StaffDomainState; label: string; tone: Tone }[] = [
  { value: 'active', label: 'shared.state.active', tone: 'ok' },
  { value: 'waiting', label: 'shared.state.waiting', tone: 'info' },
  { value: 'not-resolving', label: 'shared.state.not_resolving', tone: 'warn' },
];

/** The state pills above the list, which are its state filter: the three states, then unqueried. */
const STATE_FILTERS: { value: StaffDomainFilterState; label: string; tone: Tone; hint: string }[] = [
  ...STAFF_DOMAIN_STATES.map((s) => ({ ...s, hint: '' })),
  { value: 'unqueried', label: 'shared.state.unqueried', tone: 'warn', hint: 'shared.domains.unqueried_hint' },
];

/** Who created a row's domain: a person (linked), the command line, the service, or nobody known. */
export function addedByLabel(d: StaffDomain): string {
  switch (d.addedBy.source) {
    case 'console':
      return d.addedBy.displayName ?? t('shared.domains.added_person');
    case 'cli':
      return t('shared.domains.added_cli');
    case 'system':
      return t('shared.domains.added_service');
    default:
      return '—';
  }
}

/** "+3" / "−2" against the previous period, or "" when there is nothing to compare. */
export function trend(d: StaffDomain): string {
  return trendOf(d.use.challenges, d.use.previous);
}

/**
 * <app-staff-domains-table [account]="id" />: every challenge name, across accounts (staff-activity
 * D11) — the Domains screen, and the Domains tab of an account and of a person, which fix `account`
 * or `addedBy`. It is the card: a toolbar (filter, state pills, period), the table and the pager, so
 * the three places look and behave the same.
 *
 * One row is one challenge name, the unit every staff count uses; a domain sharing it (the wildcard
 * counterpart) is its `+1`. Each cell is at most two lines — the fact read first in ink, its companion
 * muted under it. Challenges is a bar per day of the period beside the count; a row with no
 * challenges says "—" rather than a column of zeros that read like data. The state pills say how many
 * rows are in each state and are the state filter. A drill-down hides the column it is about (an
 * account's tab has no Account column, a person's no Added by). The widths come from the <colgroup>,
 * so a page of long names does not move a column, and the previous rows stay (dimmed, aria-busy) while
 * the next ones load. Stacked on a narrow screen a row is a three-line card (staff-card.ts), and a
 * select stands in for the header's sort buttons. Its filter, state, period, sort and page are in the
 * query string (bindListToUrl), so Back from a domain returns to the list as it was.
 */
@Component({
  selector: 'app-staff-domains-table',
  imports: [FormsModule, RouterLink, Icon, Pager, DataCell, DataList, EntityChip, StaffPeriodSeg, StaffSortSelect, StaffUseCell, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kit-card">
      <div class="kit-toolbar">
        <label class="kit-search grow">
          <kit-icon name="search" />
          <input type="search" name="q" [attr.aria-label]="'shared.domains.filter_label' | t" [attr.placeholder]="'shared.domains.filter' | t" autocomplete="off"
            [ngModel]="q()" (ngModelChange)="typed($event)" />
        </label>
        <app-staff-sort-select [sort]="sort" [choices]="sortChoices" />
        <app-staff-period class="end" [days]="days()" (daysChange)="setDays($event)" />
        <div class="states" role="group" [attr.aria-label]="'common.state' | t">
          @for (s of stateFilters; track s.value) {
            <button type="button" class="kit-pill state" [class]="'kit-pill state ' + s.tone" [class.zero]="!countOf(s.value)"
              [attr.aria-pressed]="state() === s.value" [appTooltip]="s.hint | t" [appTooltipTruncated]="false" (click)="pickState(s.value)">
              <span class="n">{{ counts() ? countOf(s.value) : '\u00a0' }}</span>&ngsp;{{ s.label | t }}
            </button>
          }
        </div>
      </div>

      @if (error(); as e) { <p class="kit-notice bad in-card" role="alert">{{ e }}</p> }

      <div class="kit-card-body" [attr.aria-busy]="paging.loading()">
        <kit-data-list [columns]="columns()" [sort]="sort.kit()" (sortChange)="sort.fromKit($event)" [label]="'shared.domains.col_domain' | t">
          @for (d of paging.items(); track d.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.domain">
                <app-chip kind="client" icon="globe" [name]="d.names[0]" [link]="['/domains', d.id]" [path]="d.project.slug" [stretch]="true">
                  @if (d.names.length > 1) {
                    <span class="kit-pill" tabindex="0" [appTooltip]="d.names.slice(1).join(', ')" [appTooltipTruncated]="false">+{{ d.names.length - 1 }}</span>
                  }
                </app-chip>
              </kit-data-cell>
              @if (!account()) {
                <kit-data-cell [column]="cols.account">
                  <app-chip [kind]="d.account.kind === 'team' ? 'group' : 'user'" [name]="d.account.name" [link]="['/accounts', d.account.id]">
                    <span class="kit-pill">{{ d.account.kind }}</span>
                    @if (d.account.suspended) { <span class="kit-pill bad">{{ 'shared.state.suspended' | t }}</span> }
                  </app-chip>
                  <a class="kit-hint muted-link" [routerLink]="['/people', d.owner.id]" [appTooltip]="d.owner.displayName">{{ d.owner.email ?? d.owner.displayName }}</a>
                </kit-data-cell>
              }
              @if (!addedBy()) {
                <kit-data-cell [column]="cols.added">
                  @if (d.addedBy.source === 'console' && d.addedBy.userId) {
                    <app-chip kind="user" [name]="adder(d)" [link]="['/people', d.addedBy.userId]" />
                  } @else {
                    <span>{{ adder(d) }}</span>
                  }
                  <span class="kit-hint" [appTooltip]="exact(d.createdAt)" [appTooltipTruncated]="false">{{ day(d.createdAt) }}</span>
                </kit-data-cell>
              }
              <kit-data-cell [column]="cols.use">
                <app-staff-use-cell [daily]="d.use.daily" [n]="d.use.challenges" [previous]="d.use.previous" [days]="d.use.days">
                  @if (d.use.unqueried) { <span class="kit-pill warn">{{ 'shared.domains.unqueried' | t: { n: d.use.unqueried } }}</span> }
                  @if (d.use.challenges) { <span class="kit-hint">{{ 'shared.domains.queries' | t: { n: d.use.queries } }}</span> }
                </app-staff-use-cell>
              </kit-data-cell>
              <kit-data-cell [column]="cols.last">
                <span [class.kit-hint]="!d.use.lastPublishedAt" [appTooltip]="exact(d.use.lastPublishedAt)" [appTooltipTruncated]="false">{{ ago(d.use.lastPublishedAt) }}</span>
              </kit-data-cell>
              <kit-data-cell [column]="cols.state">
                <span class="kit-pill" [class]="'kit-pill ' + tone(d.state)">{{ label(d.state) }}</span>
              </kit-data-cell>
            </div>
          } @empty {
            <div class="kit-empty">{{ paging.loading() ? '\u00a0' : emptyText() }}</div>
          }
        </kit-data-list>
      </div>

      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>
  `,
  styleUrl: './staff-domains-table.css',
})
export class StaffDomainsTable implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly root = inject(API_ROOT);

  /** Only this account's rows (the account screen's Domains tab); hides the Account column. */
  readonly account = input<string | null>(null);
  /** Only rows with a domain this person added (the person screen's Domains tab); hides Added by. */
  readonly addedBy = input<string | null>(null);

  protected readonly stateFilters = STATE_FILTERS;
  protected readonly sortChoices: SortChoice[] = [
    { key: 'use', dir: 'desc', label: 'shared.sort.most_used' },
    { key: 'last', dir: 'desc', label: 'shared.sort.recent' },
    { key: 'name', dir: 'asc', label: 'shared.sort.name' },
    { key: 'added', dir: 'desc', label: 'shared.sort.newest' },
  ];

  readonly q = signal('');
  readonly state = signal<StaffDomainFilterState | null>(null);
  readonly days = signal<StaffPeriod>(30);
  /** How many rows are in each state under the other filters (X-State-Counts); null before the first answer. */
  readonly counts = signal<StaffDomainStateCounts | null>(null);
  /** How many rows there are with no text or state filter (X-Unfiltered-Count), for "0 of 13". */
  readonly unfiltered = signal<number | null>(null);

  readonly sort = new SortState({ use: 'desc', last: 'desc', name: 'asc', added: 'desc' }, 'use', () => void this.paging.reset());

  readonly paging = new OffsetPaging<StaffDomain>((limit, offset) =>
    staffListWithHeaders<StaffDomain>(this.http, this.root + '/domains', {
      days: this.days(),
      ...this.sort.params(),
      limit,
      offset,
      ...(this.q().trim() ? { q: this.q().trim() } : {}),
      ...(this.state() ? { state: this.state()! } : {}),
      ...(this.account() ? { account: this.account()! } : {}),
      ...(this.addedBy() ? { addedBy: this.addedBy()! } : {}),
    }).pipe(
      tap((page) => {
        this.counts.set(parseStateCounts(page.headers.get('X-State-Counts')));
        this.unfiltered.set(unfilteredCount(page.headers));
      }),
    ),
  );

  /** "13 domains", or "0 of 13 domains" while the filter text or a state narrows the list. */
  readonly countLine = computed(() => countOf(this.paging.total(), this.unfiltered(), !!(this.q().trim() || this.state()), 'domain'));

  /** The list's columns, declared once: the head and every row's cell read the same object. A drill-down hides the one it is about. */
  protected readonly cols = {
    domain: { key: 'name', label: t('shared.domains.col_domain'), width: 'minmax(14rem, 1.6fr)', sortable: true },
    account: { key: 'account', label: t('shared.domains.col_account'), width: 'minmax(12rem, 1fr)' },
    added: { key: 'added', label: t('shared.domains.col_added_by'), width: 'minmax(9rem, 0.8fr)', sortable: true },
    use: { key: 'use', label: t('shared.domains.col_challenges'), width: '11.5rem', align: 'end', sortable: true },
    last: { key: 'last', label: t('shared.domains.col_last_use'), width: '8.5rem', sortable: true },
    state: { key: 'state', label: t('common.state'), width: '8.5rem' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = computed<KitColumn[]>(() => {
    const c = this.cols;
    return [c.domain, ...(this.account() ? [] : [c.account]), ...(this.addedBy() ? [] : [c.added]), c.use, c.last, c.state];
  });

  protected readonly error = computed(() => {
    const e = this.paging.error();
    return e ? apiErrorMessage(e) : null;
  });

  /** What an empty list says: that the filter matched nothing, or that there is nothing at all. */
  protected readonly emptyText = computed(() => {
    if (this.q().trim() || this.state()) return t('shared.domains.empty_match');
    if (this.addedBy()) return t('shared.domains.empty_added');
    if (this.account()) return t('shared.domains.empty_account');
    return t('shared.domains.empty_none');
  });

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    bindListToUrl([
      ...listFields(this.paging, this.sort, { key: 'use', dir: 'desc' }),
      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) },
      { key: 'state', value: () => this.state(), read: (v) => this.state.set(STATE_FILTERS.some((s) => s.value === v) ? (v as StaffDomainFilterState) : null) },
      { key: 'days', value: () => this.days(), read: (v) => this.days.set(([7, 30, 90].includes(Number(v)) ? Number(v) : 30) as StaffPeriod), def: 30 },
    ]);
    // The fixed filters are inputs: the first load (at the page the address names), and a new one,
    // from page one, when the screen changes them.
    let first = true;
    effect(() => {
      this.account();
      this.addedBy();
      untracked(() => void (first ? this.paging.load() : this.paging.reset()));
      first = false;
    });
  }

  /**
   * Typing filters after a pause, not per keystroke: every request is a recorded staff read (D8), and
   * a log line per letter would bury the reads that matter.
   */
  protected typed(v: string): void {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.paging.reset(), 300);
  }

  protected setDays(p: StaffPeriod): void {
    this.days.set(p);
    void this.paging.reset();
  }

  /** A state pill filters to its state; pressing the pressed one shows every state again. */
  protected pickState(s: StaffDomainFilterState): void {
    this.state.set(this.state() === s ? null : s);
    void this.paging.reset();
  }

  protected countOf(s: StaffDomainFilterState): number {
    return this.counts()?.[s] ?? 0;
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
  protected readonly day = day;
  protected readonly adder = addedByLabel;
  protected tone(s: StaffDomainState): Tone {
    return STAFF_DOMAIN_STATES.find((x) => x.value === s)?.tone ?? '';
  }
  protected label(s: StaffDomainState): string {
    const key = STAFF_DOMAIN_STATES.find((x) => x.value === s)?.label;
    return key ? t(key) : s;
  }
}
