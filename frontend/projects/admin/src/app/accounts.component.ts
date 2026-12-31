import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom, map, tap } from 'rxjs';
import { API_ROOT, EntityChip, PageHeaderComponent, SortState, type StaffAccount, type StaffPeriod, StaffUseCell, Tooltip, ago, apiErrorMessage, bindListToUrl, day, exactTime, staffListWithHeaders, t, TranslatePipe, unfilteredCount, type Crumb } from '@picoalias/shared';
import { DataCell, DataList, Icon, Paging, Pager as KitPager } from '@pico/pico-uikit';
import type { Fetch, KitColumn } from '@pico/pico-uikit';

/**
 * Every account (staff-activity D11): who owns it, how many people and domains it holds, how much it
 * was used and whether any of its domains needs a look. An account is described by its kind and, when
 * stopped, `suspended` — and by nothing else.
 *
 * The owner is the account cell's second line, not a column of its own: name and owner are read
 * together. A personal account is named after its owner, so its second line is only the address, and
 * its generated slug (`personal-01a2…`) is never shown. Domains counts challenge names, the rows of
 * the Domains list. Challenges is the Domains list's cell: a bar per day, the count, the change, and
 * under it a warn pill for domains not resolving or with an unqueried challenge — the same unusual
 * the Domains list flags, so it is visible one level up. Stacked, a row is a three-line card.
 */
@Component({
  selector: 'app-staff-accounts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Icon, PageHeaderComponent, KitPager, DataCell, DataList, EntityChip, StaffUseCell, Tooltip, TranslatePipe],
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="'admin.nav.accounts' | t" [subtitle]="subtitle()" />
    <section class="kit-card flush">
      <div class="kit-toolbar">
        <div class="kit-bar-start">
          <label class="kit-search kit-search-field">
            <kit-icon name="search" />
            <input type="search" name="q" size="16" [attr.aria-label]="'admin.accounts.filter_label' | t" [attr.placeholder]="'admin.list.filter' | t" autocomplete="off"
              [ngModel]="q()" (ngModelChange)="typed($event)" />
          </label>
        </div>
        <div class="kit-bar-end"><kit-pager [paging]="paging" /></div>
      </div>
      @if (error(); as e) { <p class="kit-notice bad acme-in-card" role="alert">{{ e }}</p> }
      <div class="kit-card-body" [attr.aria-busy]="paging.loading()">
        <kit-data-list [columns]="columns" [sort]="sort.kit()" (sortChange)="sort.fromKit($event)" [label]="'admin.nav.accounts' | t">
          @for (a of paging.items(); track a.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.account">
                <app-chip [kind]="a.kind === 'team' ? 'group' : 'user'" [name]="a.name" [link]="['/accounts', a.id]" [stretch]="true">
                  <span class="kit-pill">{{ a.kind }}</span>
                  @if (a.suspended) { <span class="kit-pill bad">{{ 'admin.status.suspended' | t }}</span> }
                </app-chip>
                <div class="kit-hint owner-line"><a class="acme-owner" [routerLink]="['/people', a.owner.id]" [appTooltip]="ownerLine(a)">{{ ownerLine(a) }}</a></div>
              </kit-data-cell>
              <kit-data-cell [column]="cols.members">{{ a.members }}</kit-data-cell>
              <kit-data-cell [column]="cols.domains" [class.kit-hint]="!a.domains">{{ a.domains || '—' }}</kit-data-cell>
              <kit-data-cell [column]="cols.use">
                <app-staff-use-cell [daily]="a.use.daily ?? []" [n]="a.use.challenges" [previous]="a.use.previous ?? 0" [days]="a.use.days">
                  @if (a.domainStates?.notResolving; as n) { <span class="kit-pill warn" [appTooltip]="'admin.account.not_resolving_tip' | t" [appTooltipTruncated]="false">{{ 'admin.account.not_resolving' | t: { n: n } }}</span> }
                  @if (a.domainStates?.unqueried; as n) { <span class="kit-pill warn" [appTooltip]="'admin.account.unqueried_tip' | t" [appTooltipTruncated]="false">{{ 'admin.account.unqueried' | t: { n: n } }}</span> }
                </app-staff-use-cell>
              </kit-data-cell>
              <kit-data-cell [column]="cols.last">
                <span [class.kit-hint]="!a.use.lastPublishedAt" [appTooltip]="exact(a.use.lastPublishedAt)" [appTooltipTruncated]="false">{{ ago(a.use.lastPublishedAt) }}</span>
              </kit-data-cell>
              <kit-data-cell [column]="cols.since">
                <span [appTooltip]="exact(a.createdAt)" [appTooltipTruncated]="false">{{ day(a.createdAt) }}</span>
              </kit-data-cell>
            </div>
          } @empty {
            <div class="kit-empty">{{ paging.loading() ? '\u00a0' : ((q().trim() ? 'admin.accounts.none_match' : 'admin.accounts.none') | t) }}</div>
          }
        </kit-data-list>
      </div>
    </section>
  `,
  styleUrl: './accounts.component.css',
})
export class AccountsComponent implements OnDestroy {
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: t('admin.nav.accounts') }]);
  private readonly http = inject(HttpClient);
  private readonly root = inject(API_ROOT);
  /** The list's columns, declared once: the head and every row's cell read the same object. */
  protected readonly cols = {
    account: { key: 'name', label: t('admin.col.account'), width: 'minmax(14rem, 1.6fr)', sortable: true },
    members: { key: 'members', label: t('admin.col.people'), width: '7rem', align: 'end', sortable: true },
    domains: { key: 'domains', label: t('admin.col.domains'), width: '7.5rem', align: 'end', sortable: true },
    use: { key: 'use', label: t('admin.col.challenges'), width: '11.5rem', align: 'end', sortable: true },
    last: { key: 'last', label: t('admin.col.last_use'), width: '7.5rem', sortable: true },
    since: { key: 'created', label: t('admin.col.since'), width: '7.5rem', sortable: true },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = Object.values(this.cols);

  readonly q = signal('');
  readonly days = signal<StaffPeriod>(30);
  readonly unfiltered = signal<number | null>(null);
  readonly sort = new SortState({ use: 'desc', last: 'desc', name: 'asc', created: 'desc', domains: 'desc', members: 'desc' }, 'use', () => void this.paging.load());

  /** The list pages by cursor, as the kit's Paging does; the API pages by offset, so the cursor is the next offset. */
  readonly paging = new Paging<StaffAccount>();
  private readonly fetchPage: Fetch<StaffAccount> = (cursor, limit) => {
    const offset = Number(cursor ?? 0) || 0;
    return firstValueFrom(
      staffListWithHeaders<StaffAccount>(this.http, this.root + '/accounts', {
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
    const counted = narrowed ? t('admin.accounts.count_of', { total, n: unfiltered }) : t('admin.accounts.count', { n: total });
    return `${counted} · ${t('admin.period.last_days', { days: this.days() })}`;
  });
  protected readonly error = computed(() => {
    const e = this.paging.error();
    return e ? apiErrorMessage(e) : null;
  });

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    bindListToUrl([
      { key: 'sort', value: () => this.sort.key(), read: (v) => this.sort.key.set(v), def: 'use' },
      { key: 'dir', value: () => (this.sort.key() === 'use' && this.sort.dir() === 'desc' ? null : this.sort.dir()), read: (v) => this.sort.dir.set(v === 'asc' ? 'asc' : 'desc') },
      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) },
    ]);
    void this.paging.load(this.fetchPage);
  }

  /** After a pause: each request is a recorded staff read (D8). */
  protected typed(v: string): void {
    this.q.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.paging.load(), 300);
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  /** "Ada Lovelace · ada@example.com"; a personal account bears its owner's name already. */
  protected ownerLine(a: StaffAccount): string {
    const email = a.owner.email ?? '';
    if (a.kind === 'personal' && a.owner.displayName === a.name) return email || a.owner.displayName;
    return [a.owner.displayName, email].filter(Boolean).join(' · ');
  }

  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
  protected readonly day = day;
}
