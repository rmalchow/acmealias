import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { tap } from 'rxjs';
import { API_ROOT, EntityChip, OffsetPaging, PageHeaderComponent, Pager, type SortChoice, SortState, type StaffPeriod, StaffPeriodSeg, type StaffUser, StaffSortSelect, StaffUseCell, Tooltip, ago, apiErrorMessage, bindListToUrl, dots, exactTime, listFields, staffListWithHeaders, t, TranslatePipe, unfilteredCount } from '@acme/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';

/**
 * Every person the service knows (staff-activity D11): how many accounts they are in and own, the
 * domains they added that still exist, how much they changed in the period — a bar per day, the
 * count, the change, as the Domains list's challenges — and when they were last active, signing in or
 * changing something (both times in its tooltip). A time never recorded reads "—", not a date.
 * Stacked, a row is a three-line card.
 */
@Component({
  selector: 'app-staff-people',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Icon, PageHeaderComponent, Pager, DataCell, DataList, EntityChip, StaffPeriodSeg, StaffSortSelect, StaffUseCell, Tooltip, TranslatePipe],
  template: `
    <app-page-header [title]="'admin.nav.people' | t" [subtitle]="subtitle()" />
    <section class="kit-card">
      <div class="kit-toolbar">
        <label class="kit-search grow">
          <kit-icon name="search" />
          <input type="search" name="q" [attr.aria-label]="'admin.people.filter_label' | t" [placeholder]="'admin.list.filter' | t" autocomplete="off"
            [ngModel]="q()" (ngModelChange)="typed($event)" />
        </label>
        <app-staff-sort-select [sort]="sort" [choices]="sortChoices" />
        <app-staff-period class="end" [days]="days()" (daysChange)="setDays($event)" />
      </div>
      @if (error(); as e) { <p class="kit-notice bad in-card" role="alert">{{ e }}</p> }
      <div class="kit-card-body" [attr.aria-busy]="paging.loading()">
        <kit-data-list [columns]="columns" [sort]="sort.kit()" (sortChange)="sort.fromKit($event)" [label]="'admin.nav.people' | t">
          @for (u of paging.items(); track u.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.person">
                <app-chip kind="user" [name]="u.displayName" [link]="['/people', u.id]" [explain]="u.email ?? '—'" [stretch]="true" />
              </kit-data-cell>
              <kit-data-cell [column]="cols.accounts">
                <span>{{ u.accounts }}</span>
                <span class="kit-hint">{{ 'admin.people.owns' | t: { n: u.owns } }}</span>
              </kit-data-cell>
              <kit-data-cell [column]="cols.domains" [class.kit-hint]="!u.domainsAdded">{{ u.domainsAdded || '—' }}</kit-data-cell>
              <kit-data-cell [column]="cols.changes">
                <app-staff-use-cell [daily]="u.activity?.daily ?? []" [n]="u.activity?.changes ?? 0" [previous]="u.activity?.previous ?? 0" [days]="days()" unit="change" />
              </kit-data-cell>
              <kit-data-cell [column]="cols.active">
                <span [class.kit-hint]="!u.lastActiveAt" [appTooltip]="activeHint(u)" [appTooltipTruncated]="false">{{ ago(u.lastActiveAt) }}</span>
              </kit-data-cell>
            </div>
          } @empty {
            <div class="kit-empty">{{ paging.loading() ? '\u00a0' : ((q().trim() ? 'admin.people.none_match' : 'admin.people.none') | t) }}</div>
          }
        </kit-data-list>
      </div>
      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>
  `,
  styleUrl: './people.component.css',
})
export class PeopleComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly root = inject(API_ROOT);

  readonly q = signal('');
  readonly days = signal<StaffPeriod>(30);
  readonly unfiltered = signal<number | null>(null);
  /** The list's columns, declared once: the head and every row's cell read the same object. */
  protected readonly cols = {
    person: { key: 'name', label: t('admin.col.person'), width: 'minmax(14rem, 1.6fr)', sortable: true },
    accounts: { key: 'accounts', label: t('admin.col.accounts'), width: '7rem', align: 'end' },
    domains: { key: 'domains', label: t('admin.col.domains'), width: '7.5rem', align: 'end', sortable: true },
    changes: { key: 'changes', label: t('admin.col.changes'), width: '11.5rem', align: 'end', sortable: true },
    active: { key: 'active', label: t('admin.col.last_active'), width: '8.5rem', sortable: true },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = Object.values(this.cols);
  protected readonly sortChoices: SortChoice[] = [
    { key: 'active', dir: 'desc', label: t('admin.sort.active_lately') },
    { key: 'changes', dir: 'desc', label: t('admin.sort.most_changes') },
    { key: 'domains', dir: 'desc', label: t('admin.sort.most_domains') },
    { key: 'name', dir: 'asc', label: t('admin.sort.name_az') },
  ];
  readonly sort = new SortState({ active: 'desc', changes: 'desc', name: 'asc', domains: 'desc' }, 'active', () => void this.paging.reset());

  readonly paging = new OffsetPaging<StaffUser>((limit, offset) =>
    staffListWithHeaders<StaffUser>(this.http, this.root + '/users', {
      days: this.days(),
      ...this.sort.params(),
      limit,
      offset,
      ...(this.q().trim() ? { q: this.q().trim() } : {}),
    }).pipe(tap((page) => this.unfiltered.set(unfilteredCount(page.headers)))),
  );

  protected readonly subtitle = computed(() => {
    const total = this.paging.total();
    const unfiltered = this.unfiltered();
    const narrowed = !!this.q().trim() && unfiltered !== null && unfiltered !== total;
    const counted = narrowed ? t('admin.people.count_of', { total, n: unfiltered }) : t('admin.people.count', { n: total });
    return `${counted} · ${t('admin.period.last_days', { days: this.days() })}`;
  });
  protected readonly error = computed(() => {
    const e = this.paging.error();
    return e ? apiErrorMessage(e) : null;
  });

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    bindListToUrl([
      ...listFields(this.paging, this.sort, { key: 'active', dir: 'desc' }),
      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) },
      { key: 'days', value: () => this.days(), read: (v) => this.days.set(([7, 30, 90].includes(Number(v)) ? Number(v) : 30) as StaffPeriod), def: 30 },
    ]);
    void this.paging.load();
  }

  protected typed(v: string): void {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.paging.reset(), 300);
  }

  protected setDays(p: StaffPeriod): void {
    this.days.set(p);
    void this.paging.reset();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  /** "Signed in 9 Dec 2026, 08:10 · changed 8 Dec 2026, 14:02". */
  protected activeHint(u: StaffUser): string {
    return dots(
      u.lastSignedInAt ? t('admin.people.signed_in', { when: exactTime(u.lastSignedInAt) }) : t('admin.people.never_signed_in'),
      u.lastChangeAt ? t('admin.people.changed', { when: exactTime(u.lastChangeAt) }) : null,
    );
  }

  protected readonly ago = (iso: string | null) => ago(iso);
}
