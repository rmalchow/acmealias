import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, map, tap } from 'rxjs';
import { API_ROOT, EntityChip, PageHeaderComponent, SortState, type StaffPeriod, type StaffUser, StaffUseCell, Tooltip, ago, apiErrorMessage, bindListToUrl, dots, exactTime, staffListWithHeaders, t, TranslatePipe, unfilteredCount, type Crumb } from '@picoalias/shared';
import { DataCell, DataList, Icon, Paging, Pager as KitPager } from '@pico/pico-uikit';
import type { Fetch, KitColumn } from '@pico/pico-uikit';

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
  imports: [FormsModule, Icon, PageHeaderComponent, KitPager, DataCell, DataList, EntityChip, StaffUseCell, Tooltip, TranslatePipe],
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="'admin.nav.people' | t" [subtitle]="subtitle()" />
    <section class="kit-card flush">
      <div class="kit-toolbar">
        <div class="kit-bar-start">
          <label class="kit-search kit-search-field">
            <kit-icon name="search" />
            <input type="search" name="q" size="16" [attr.aria-label]="'admin.people.filter_label' | t" [attr.placeholder]="'admin.list.filter' | t" autocomplete="off"
              [ngModel]="q()" (ngModelChange)="typed($event)" />
          </label>
        </div>
        <div class="kit-bar-end"><kit-pager [paging]="paging" /></div>
      </div>
      @if (error(); as e) { <p class="kit-notice bad acme-in-card" role="alert">{{ e }}</p> }
      <div class="kit-card-body" [attr.aria-busy]="paging.loading()">
        <kit-data-list [columns]="columns" [sort]="sort.kit()" (sortChange)="sort.fromKit($event)" [label]="'admin.nav.people' | t">
          @for (u of paging.items(); track u.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.person">
                <app-chip kind="user" [name]="u.displayName" [link]="['/people', u.id]" [explain]="u.email ?? '—'" [stretch]="true" />
              </kit-data-cell>
              <kit-data-cell [column]="cols.accounts">
                <div>{{ u.accounts }}</div>
                <div class="kit-hint">{{ 'admin.people.owns' | t: { n: u.owns } }}</div>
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
    </section>
  `,
  styleUrl: './people.component.css',
})
export class PeopleComponent implements OnDestroy {
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: t('admin.nav.people') }]);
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
  readonly sort = new SortState({ active: 'desc', changes: 'desc', name: 'asc', domains: 'desc' }, 'active', () => void this.paging.load());

  /** The list pages by cursor, as the kit's Paging does; the API pages by offset, so the cursor is the next offset. */
  readonly paging = new Paging<StaffUser>();
  private readonly fetchPage: Fetch<StaffUser> = (cursor, limit) => {
    const offset = Number(cursor ?? 0) || 0;
    return firstValueFrom(
      staffListWithHeaders<StaffUser>(this.http, this.root + '/users', {
        days: this.days(),
        ...this.sort.params(),
        limit,
        offset,
        ...(this.q().trim() ? { q: this.q().trim() } : {}),
      }).pipe(
        tap((page) => this.unfiltered.set(unfilteredCount(page.headers))),
        map((page) => {
          const next = offset + limit;
          return { items: page.items, total: page.total, next: next < page.total ? String(next) : null };
        }),
      ),
    );
  };

  protected readonly subtitle = computed(() => {
    const total = this.paging.total() ?? 0;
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
      { key: 'sort', value: () => this.sort.key(), read: (v) => this.sort.key.set(v), def: 'active' },
      { key: 'dir', value: () => (this.sort.key() === 'active' && this.sort.dir() === 'desc' ? null : this.sort.dir()), read: (v) => this.sort.dir.set(v === 'asc' ? 'asc' : 'desc') },
      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) },
    ]);
    void this.paging.load(this.fetchPage);
  }

  protected typed(v: string): void {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.paging.load(), 300);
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
