import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { API_ROOT, OffsetPaging, PageHeaderComponent, Pager, type SortChoice, SortButton, SortState, type StaffAccount, type StaffPeriod, StaffPeriodSeg, StaffSortSelect, StaffUseCell, Tooltip, ago, apiErrorMessage, bindListToUrl, day, dots, exactTime, listFields, staffListWithHeaders, t, TranslatePipe, unfilteredCount } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';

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
  imports: [FormsModule, RouterLink, Icon, PageHeaderComponent, Pager, SortButton, StaffPeriodSeg, StaffSortSelect, StaffUseCell, Tooltip, TranslatePipe],
  template: `
    <app-page-header [title]="'admin.nav.accounts' | t" [subtitle]="subtitle()" />
    <section class="kit-card flush">
      <div class="kit-toolbar">
        <label class="kit-search grow">
          <kit-icon name="search" />
          <input type="search" name="q" [attr.aria-label]="'admin.accounts.filter_label' | t" [placeholder]="'admin.list.filter' | t" autocomplete="off"
            [ngModel]="q()" (ngModelChange)="typed($event)" />
        </label>
        <app-staff-sort-select [sort]="sort" [choices]="sortChoices" />
        <app-staff-period class="end" [days]="days()" (daysChange)="setDays($event)" />
      </div>
      @if (error(); as e) { <p class="kit-notice bad in-card" role="alert">{{ e }}</p> }
      <div class="kit-table-scroll" [attr.aria-busy]="paging.loading()">
        <table class="kit-table kit-table-stack acme-accounts-min-56rem">
          <colgroup>
            <col />
            <col class="acme-accounts-col-7rem" />
            <col class="acme-accounts-col-7-5rem" />
            <col class="acme-accounts-col-11-5rem" />
            <col class="acme-accounts-col-7-5rem" />
            <col class="acme-accounts-col-7-5rem" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" [attr.aria-sort]="sort.aria('name')"><app-sort [sort]="sort" key="name">{{ 'admin.col.account' | t }}</app-sort></th>
              <th scope="col" class="num" [attr.aria-sort]="sort.aria('members')"><app-sort [sort]="sort" key="members">{{ 'admin.col.people' | t }}</app-sort></th>
              <th scope="col" class="num" [attr.aria-sort]="sort.aria('domains')"><app-sort [sort]="sort" key="domains">{{ 'admin.col.domains' | t }}</app-sort></th>
              <th scope="col" class="num" [attr.aria-sort]="sort.aria('use')"><app-sort [sort]="sort" key="use">{{ 'admin.col.challenges' | t }}</app-sort></th>
              <th scope="col" [attr.aria-sort]="sort.aria('last')"><app-sort [sort]="sort" key="last">{{ 'admin.col.last_use' | t }}</app-sort></th>
              <th scope="col" [attr.aria-sort]="sort.aria('created')"><app-sort [sort]="sort" key="created">{{ 'admin.col.since' | t }}</app-sort></th>
            </tr>
          </thead>
          <tbody>
            @for (a of paging.items(); track a.id) {
              <tr>
                <td>
                  <div class="stack-card">
                    <span class="line">
                      <a class="kit-row-link kit-clip strong" [routerLink]="['/accounts', a.id]" [appTooltip]="a.kind === 'team' ? a.name + ' · ' + a.slug : a.name">{{ a.name }}</a>
                      <span class="kit-pill">{{ a.kind }}</span>
                      @if (a.suspended) { <span class="kit-pill bad">{{ 'admin.status.suspended' | t }}</span> }
                      @if (flag(a); as f) { <span class="end m-only"><span class="kit-pill warn">{{ f }}</span></span> }
                    </span>
                    <span class="sub"><a class="clip owner" [routerLink]="['/people', a.owner.id]" [appTooltip]="ownerLine(a)">{{ ownerLine(a) }}</a></span>
                    <span class="sub m-only">{{ compact(a) }}</span>
                  </div>
                </td>
                <td class="num wide-only">{{ a.members }}</td>
                <td class="num wide-only" [class.kit-hint]="!a.domains">{{ a.domains || '—' }}</td>
                <td class="num wide-only">
                  <app-staff-use-cell [daily]="a.use.daily ?? []" [n]="a.use.challenges" [previous]="a.use.previous ?? 0" [days]="a.use.days">
                    @if (a.domainStates?.notResolving; as n) { <span class="kit-pill warn" [appTooltip]="'admin.account.not_resolving_tip' | t" [appTooltipTruncated]="false">{{ 'admin.account.not_resolving' | t: { n: n } }}</span> }
                    @if (a.domainStates?.unqueried; as n) { <span class="kit-pill warn" [appTooltip]="'admin.account.unqueried_tip' | t" [appTooltipTruncated]="false">{{ 'admin.account.unqueried' | t: { n: n } }}</span> }
                  </app-staff-use-cell>
                </td>
                <td class="wide-only"><span [class.kit-hint]="!a.use.lastPublishedAt" [appTooltip]="exact(a.use.lastPublishedAt)" [appTooltipTruncated]="false">{{ ago(a.use.lastPublishedAt) }}</span></td>
                <td class="wide-only"><span [appTooltip]="exact(a.createdAt)" [appTooltipTruncated]="false">{{ day(a.createdAt) }}</span></td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="kit-empty">{{ paging.loading() ? '\u00a0' : ((q().trim() ? 'admin.accounts.none_match' : 'admin.accounts.none') | t) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>
  `,
  styleUrl: './accounts.component.css',
})
export class AccountsComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly root = inject(API_ROOT);
  protected readonly sortChoices: SortChoice[] = [
    { key: 'use', dir: 'desc', label: t('admin.sort.most_used') },
    { key: 'last', dir: 'desc', label: t('admin.sort.recently_used') },
    { key: 'domains', dir: 'desc', label: t('admin.sort.most_domains') },
    { key: 'members', dir: 'desc', label: t('admin.sort.most_people') },
    { key: 'name', dir: 'asc', label: t('admin.sort.name_az') },
    { key: 'created', dir: 'desc', label: t('admin.sort.newest') },
  ];

  readonly q = signal('');
  readonly days = signal<StaffPeriod>(30);
  readonly unfiltered = signal<number | null>(null);
  readonly sort = new SortState({ use: 'desc', last: 'desc', name: 'asc', created: 'desc', domains: 'desc', members: 'desc' }, 'use', () => void this.paging.reset());

  readonly paging = new OffsetPaging<StaffAccount>((limit, offset) =>
    staffListWithHeaders<StaffAccount>(this.http, this.root + '/accounts', {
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
      ...listFields(this.paging, this.sort, { key: 'use', dir: 'desc' }),
      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) },
      { key: 'days', value: () => this.days(), read: (v) => this.days.set(([7, 30, 90].includes(Number(v)) ? Number(v) : 30) as StaffPeriod), def: 30 },
    ]);
    void this.paging.load();
  }

  /** After a pause: each request is a recorded staff read (D8). */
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

  /** "Ada Lovelace · ada@example.com"; a personal account bears its owner's name already. */
  protected ownerLine(a: StaffAccount): string {
    const email = a.owner.email ?? '';
    if (a.kind === 'personal' && a.owner.displayName === a.name) return email || a.owner.displayName;
    return [a.owner.displayName, email].filter(Boolean).join(' · ');
  }

  /** Stacked, the one warn pill a card has room for: what most needs a look. */
  protected flag(a: StaffAccount): string | null {
    const s = a.domainStates;
    if (s?.notResolving) return t('admin.account.not_resolving', { n: s.notResolving });
    if (s?.unqueried) return t('admin.account.unqueried', { n: s.unqueried });
    return null;
  }

  /** The third line of a stacked card: "12 domains · 3 challenges · 1 h ago". */
  protected compact(a: StaffAccount): string {
    return dots(
      t('admin.count.domain', { n: a.domains }),
      a.use.challenges ? t('admin.count.challenge', { n: a.use.challenges }) : null,
      a.use.lastPublishedAt ? ago(a.use.lastPublishedAt) : t('admin.account.never_used'),
    );
  }

  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
  protected readonly day = day;
}
