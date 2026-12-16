import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { Icon } from '../../kit/icon';
import { Pager } from '../../kit/pager';
import { OffsetPaging } from '../../kit/paging';
import { SortButton, SortState } from '../../kit/sort';
import { Tooltip } from '../../kit/tooltip';
import type { Tone } from '../../kit/tone';
import { ago, day, exactTime } from '../../kit/when';
import { TranslatePipe, t } from '../../kit/i18n';
import { apiErrorMessage } from '../core/api.service';
import { API_ROOT } from '../core/api-root';
import { StaffUseCell, count, dots, trendOf } from './staff-card';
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
  imports: [FormsModule, RouterLink, Icon, Pager, SortButton, StaffPeriodSeg, StaffSortSelect, StaffUseCell, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kit-card flush">
      <div class="kit-toolbar">
        <label class="kit-search grow">
          <app-icon name="search" />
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

      <div class="kit-table-scroll" [attr.aria-busy]="paging.loading()">
        <table class="kit-table kit-table-stack" [style.--table-min]="tableMin()">
          <colgroup>
            <col />
            @if (!account()) { <col class="acme-col-account" /> }
            @if (!addedBy()) { <col class="acme-col-added-by" /> }
            <col class="acme-col-use" />
            <col class="acme-col-last" />
            <col class="acme-col-state" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" [attr.aria-sort]="sort.aria('name')"><app-sort [sort]="sort" key="name">{{ 'shared.domains.col_domain' | t }}</app-sort></th>
              @if (!account()) { <th scope="col">{{ 'shared.domains.col_account' | t }}</th> }
              @if (!addedBy()) { <th scope="col" [attr.aria-sort]="sort.aria('added')"><app-sort [sort]="sort" key="added">{{ 'shared.domains.col_added_by' | t }}</app-sort></th> }
              <th scope="col" class="num" [attr.aria-sort]="sort.aria('use')"><app-sort [sort]="sort" key="use">{{ 'shared.domains.col_challenges' | t }}</app-sort></th>
              <th scope="col" [attr.aria-sort]="sort.aria('last')"><app-sort [sort]="sort" key="last">{{ 'shared.domains.col_last_use' | t }}</app-sort></th>
              <th scope="col">{{ 'common.state' | t }}</th>
            </tr>
          </thead>
          <tbody>
            @for (d of paging.items(); track d.id) {
              <tr>
                <td>
                  <div class="stack-card">
                    <span class="line">
                      <a class="kit-row-link kit-clip strong" [routerLink]="['/domains', d.id]" [appTooltip]="d.names[0]">{{ d.names[0] }}</a>
                      @if (d.names.length > 1) {
                        <span class="kit-pill" tabindex="0" [appTooltip]="d.names.slice(1).join(', ')" [appTooltipTruncated]="false">+{{ d.names.length - 1 }}</span>
                      }
                      <span class="end m-only"><span class="kit-pill" [class]="'kit-pill ' + tone(d.state)">{{ label(d.state) }}</span></span>
                    </span>
                    <span class="sub wide-only"><span class="clip" [appTooltip]="d.project.slug + ' · ' + d.project.name">{{ d.project.slug }} · {{ d.project.name }}</span></span>
                    <!-- Stacked: where it lives (not the account on the account's own tab), then how often. -->
                    <span class="sub m-only"><span class="clip">{{ account() ? d.project.slug + ' · ' + d.project.name : d.account.name + ' · ' + d.project.slug }}</span></span>
                    <span class="sub m-only">{{ compactUse(d) }}</span>
                  </div>
                </td>
                @if (!account()) {
                  <td class="wide-only"><div class="cell">
                    <span class="line">
                      <a class="kit-clip" [routerLink]="['/accounts', d.account.id]" [appTooltip]="d.account.name">{{ d.account.name }}</a>
                      <span class="kit-pill">{{ d.account.kind }}</span>
                      @if (d.account.suspended) { <span class="kit-pill bad">{{ 'shared.state.suspended' | t }}</span> }
                    </span>
                    <a class="kit-clip kit-hint sub muted-link" [routerLink]="['/people', d.owner.id]" [appTooltip]="d.owner.displayName">{{ d.owner.email ?? d.owner.displayName }}</a></div>
                  </td>
                }
                @if (!addedBy()) {
                  <td class="wide-only"><div class="cell">
                    @if (d.addedBy.source === 'console' && d.addedBy.userId) {
                      <a class="kit-clip line" [routerLink]="['/people', d.addedBy.userId]" [appTooltip]="adder(d)">{{ adder(d) }}</a>
                    } @else {
                      <span class="kit-clip line">{{ adder(d) }}</span>
                    }
                    <span class="kit-hint sub" [appTooltip]="exact(d.createdAt)" [appTooltipTruncated]="false">{{ day(d.createdAt) }}</span></div>
                  </td>
                }
                <td class="num wide-only">
                  <app-staff-use-cell [daily]="d.use.daily" [n]="d.use.challenges" [previous]="d.use.previous" [days]="d.use.days">
                    @if (d.use.unqueried) { <span class="kit-pill warn">{{ 'shared.domains.unqueried' | t: { n: d.use.unqueried } }}</span> }
                    @if (d.use.challenges) { <span class="kit-hint">{{ 'shared.domains.queries' | t: { n: d.use.queries } }}</span> }
                  </app-staff-use-cell>
                </td>
                <td class="wide-only">
                  <span [class.kit-hint]="!d.use.lastPublishedAt" [appTooltip]="exact(d.use.lastPublishedAt)" [appTooltipTruncated]="false">{{ ago(d.use.lastPublishedAt) }}</span>
                </td>
                <td class="wide-only">
                  <span class="kit-pill" [class]="'kit-pill ' + tone(d.state)">{{ label(d.state) }}</span>
                </td>
              </tr>
            } @empty {
              <tr><td [attr.colspan]="columns()" class="kit-empty">{{ paging.loading() ? '\u00a0' : emptyText() }}</td></tr>
            }
          </tbody>
        </table>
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

  protected readonly columns = computed(() => 6 - (this.account() ? 1 : 0) - (this.addedBy() ? 1 : 0));
  /** Data-driven: the table minimum follows the columns shown. OPEN: inline (guideline 2.6); the spec reads it. */
  protected readonly tableMin = computed(() => `${62 - (this.account() ? 15 : 0) - (this.addedBy() ? 10 : 0)}rem`);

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

  /** The third line of a stacked card: "2 challenges · 40 min ago". */
  protected compactUse(d: StaffDomain): string {
    if (d.use.challenges) return dots(count(d.use.challenges, 'challenge'), d.use.unqueried ? t('shared.domains.unqueried', { n: d.use.unqueried }) : null, ago(d.use.lastPublishedAt));
    if (d.use.lastPublishedAt) return dots(t('shared.use.none_short', { days: d.use.days }), ago(d.use.lastPublishedAt));
    return t('shared.use.never');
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
