import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService, OffsetPaging, PageHeaderComponent, Pager, SessionService, type StaffRead, Toggle, Tooltip, ago, apiErrorMessage, bindListToUrl, dots, exactTime, listFields, t, TranslatePipe } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';

/**
 * What each recorded view was, in the words of the screen it came from. A tab of an account or a
 * person is named as its tab ("people"), because the About column already names whose.
 */
const VIEWS: Record<string, string> = {
  domains: 'admin.view.domains',
  domain: 'admin.view.domain',
  'domain-publications': 'admin.view.publications',
  accounts: 'admin.view.accounts',
  account: 'admin.view.account',
  'account-members': 'admin.view.people',
  users: 'admin.view.people',
  user: 'admin.view.person',
  'user-accounts': 'admin.view.accounts',
  changes: 'admin.view.changes',
  reads: 'admin.view.staff_log',
};

/**
 * The parameters worth reading back: what was typed or picked. Paging, sort and the period are not —
 * every list sends them, so they would fill the column with the same words.
 */
const SHOWN = ['q', 'state', 'actor'];

/**
 * The staff log (staff-activity D8, D11): every look any member of staff took, newest first — so staff
 * see each other. A row says who, which view, what it was about (a domain, an account, a person, or the
 * filter typed), and how many rows came back.
 *
 * Every request writes one record, which is right for the record and noise to read, so the service
 * folds them into entries: one look at an account, a person or a domain (its screen and its tabs,
 * no pause over five minutes) is one entry whose View column lists the views it took in; paging or
 * re-sorting one list is one entry with `×4` (the When tooltip spans either). "Targeted only" leaves
 * out the lists that were about nobody in particular. An account's or a person's screen links here
 * with `?account=` / `?user=`: who looked at this one; the pill in the toolbar says so and clears it.
 * The filters and the page are in the query string. Stacked, an entry is a two-line card.
 *
 * The staff-member filter offers "everyone", the person signed in, and anybody else who appears in
 * the rows seen so far; there is no list of staff to ask for, because staff are whoever the identity
 * provider says is in the admin group at sign-in.
 */
@Component({
  selector: 'app-staff-log',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Icon, PageHeaderComponent, Pager, Toggle, Tooltip, TranslatePipe],
  template: `
    <app-page-header [title]="'admin.nav.staff_log' | t" [subtitle]="subtitle()" />
    <section class="kit-card flush">
      <div class="kit-toolbar">
        <select name="actor" [attr.aria-label]="'admin.col.staff_member' | t" [ngModel]="actor()" (ngModelChange)="pick($event)">
          <option [ngValue]="null">{{ 'admin.log.everyone' | t }}</option>
          @for (s of staff(); track s.subject) { <option [ngValue]="s.subject">{{ s.name }}</option> }
        </select>
        <app-toggle [checked]="targeted()" (changed)="setTargeted($event)">{{ 'admin.log.targeted' | t }}</app-toggle>
        @if (account() || user()) {
          <span class="kit-pill info about">
            {{ aboutName() }}
            <button type="button" class="clear" [attr.aria-label]="'admin.log.clear_about' | t" [appTooltip]="'admin.log.clear_about' | t" (click)="clearAbout()"><kit-icon name="x" /></button>
          </span>
        }
      </div>
      @if (error(); as e) { <p class="kit-notice bad in-card" role="alert">{{ e }}</p> }
      <div class="kit-table-scroll" [attr.aria-busy]="paging.loading()">
        <table class="kit-table kit-table-stack acme-staff-log-min-50rem">
          <colgroup>
            <col class="acme-staff-log-col-8rem" />
            <col class="acme-staff-log-col-12rem" />
            <col class="acme-staff-log-col-17rem" />
            <col />
            <col class="acme-staff-log-col-5rem" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'admin.col.when' | t }}</th>
              <th scope="col">{{ 'admin.col.staff_member' | t }}</th>
              <th scope="col">{{ 'admin.col.view' | t }}</th>
              <th scope="col">{{ 'admin.col.about' | t }}</th>
              <th scope="col" class="num">{{ 'admin.col.rows' | t }}</th>
            </tr>
          </thead>
          <tbody>
            @for (r of paging.items(); track r.id) {
              <tr>
                <td>
                  <span class="wide-only" [appTooltip]="when(r)" [appTooltipTruncated]="false">{{ ago(r.occurredAt) }}</span>
                  <div class="m-only stack-card">
                    <span class="line">
                      <span class="kit-hint when" [appTooltip]="when(r)" [appTooltipTruncated]="false">{{ ago(r.occurredAt) }}</span>
                      <button type="button" class="kit-btn link" (click)="pick(r.actor.subject)">{{ r.actor.displayName }}</button>
                    </span>
                    <span class="sub">
                      <!-- One view pill; a look through several names the first and "+3" (all in the tooltip). -->
                      <span class="kit-pill">{{ view(viewsOf(r)[0]) }}</span>
                      @if (viewsOf(r).length > 1) { <span class="kit-pill" tabindex="0" [appTooltip]="viewsHint(r)" [appTooltipTruncated]="false">+{{ viewsOf(r).length - 1 }}</span> }
                      @if (extra(r); as x) { <span class="times">×{{ x }}</span> }
                      @if (about(r); as a) { <span>→</span><a class="clip" [routerLink]="a.link">{{ a.name }}</a> }
                      @else if (filters(r); as f) { <span class="clip kit-mono">{{ f }}</span> }
                      @if (rows(r) !== null) { <span class="rows">{{ 'admin.log.rows' | t: { n: rows(r)! } }}</span> }
                    </span>
                  </div>
                </td>
                <td class="kit-clip wide-only">
                  <button type="button" class="kit-btn link" [appTooltip]="'admin.log.only' | t: { name: r.actor.displayName }" [appTooltipTruncated]="false" (click)="pick(r.actor.subject)">{{ r.actor.displayName }}</button>
                </td>
                <td class="wide-only">
                  <span class="pills" [appTooltip]="viewsHint(r)" [appTooltipTruncated]="false">
                    @for (v of viewsOf(r); track v) { <span class="kit-pill">{{ view(v) }}</span> }
                    @if (extra(r); as x) { <span class="kit-hint times">×{{ x }}</span> }
                  </span>
                </td>
                <td class="kit-clip wide-only">
                  @if (about(r); as a) {
                    <a [routerLink]="a.link" [appTooltip]="a.name">{{ a.name }}</a>
                  } @else if (filters(r); as f) {
                    <span class="kit-mono kit-hint" [appTooltip]="f">{{ f }}</span>
                  } @else {
                    <span class="kit-hint">—</span>
                  }
                </td>
                <td class="num wide-only" [class.kit-hint]="rows(r) === null">{{ rows(r) ?? '—' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="kit-empty">{{ paging.loading() ? '\u00a0' : emptyText() }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>
  `,
  styleUrl: './staff-log.component.css',
})
export class StaffLogComponent {
  private readonly api = inject(ApiService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  /** `?account=` / `?user=`: only reads about this account or person (from their screens). */
  readonly account = input<string | undefined>();
  readonly user = input<string | undefined>();

  readonly actor = signal<string | null>(null);
  readonly targeted = signal(false);

  readonly paging = new OffsetPaging<StaffRead>((limit, offset) =>
    this.api.rootList<StaffRead>('/reads', {
      limit,
      offset,
      ...(this.actor() ? { actor: this.actor()! } : {}),
      ...(this.targeted() ? { targeted: true } : {}),
      ...(this.account() ? { account: this.account()! } : {}),
      ...(this.user() ? { user: this.user()! } : {}),
    }),
  );

  /** Everybody seen so far, the signed-in person first. */
  private readonly seen = signal(new Map<string, string>());
  protected readonly staff = computed(() => {
    const me = this.session.me();
    const all = new Map<string, string>();
    if (me) all.set(me.subject, me.displayName);
    for (const r of this.paging.items()) all.set(r.actor.subject, r.actor.displayName);
    for (const [k, v] of this.seen()) all.set(k, v);
    return [...all].map(([subject, name]) => ({ subject, name }));
  });

  /** The account's or person's name, from the rows about it. */
  protected readonly aboutName = computed(() => {
    const r = this.paging.items()[0];
    if (this.account()) return r?.targetAccount?.name ?? t('admin.log.this_account');
    return r?.targetUser?.displayName ?? t('admin.log.this_person');
  });

  protected readonly subtitle = computed(() => {
    const n = this.paging.total();
    return t('admin.log.entries', { n });
  });
  protected readonly emptyText = computed(() =>
    this.actor() || this.targeted() || this.account() || this.user() ? t('admin.log.no_match') : t('admin.log.nothing'),
  );
  protected readonly error = computed(() => {
    const e = this.paging.error();
    return e ? apiErrorMessage(e) : null;
  });

  constructor() {
    bindListToUrl([
      ...listFields(this.paging),
      { key: 'actor', value: () => this.actor(), read: (v) => this.actor.set(v) },
      { key: 'targeted', value: () => this.targeted(), read: (v) => this.targeted.set(v === 'true') },
    ]);
    // `account` and `user` are inputs: the first load (at the page the address names), and a new
    // one, from page one, when they change.
    let first = true;
    effect(() => {
      this.account();
      this.user();
      untracked(() => void (first ? this.paging.load() : this.paging.reset()));
      first = false;
    });
  }

  protected pick(subject: string | null): void {
    // Remember who was offered, so filtering to one person does not drop the others from the select.
    const known = new Map(this.seen());
    for (const s of this.staff()) known.set(s.subject, s.name);
    this.seen.set(known);
    this.actor.set(subject);
    void this.paging.reset();
  }

  protected setTargeted(on: boolean): void {
    this.targeted.set(on);
    void this.paging.reset();
  }

  protected clearAbout(): void {
    void this.router.navigate([], { queryParams: { account: null, user: null }, queryParamsHandling: 'merge' });
  }

  protected view(v: string): string {
    return VIEWS[v] ? t(VIEWS[v]) : v;
  }

  /** The views an entry took in, oldest first (one, for a run of one list). */
  protected viewsOf(r: StaffRead): string[] {
    return r.views?.length ? r.views : [r.view];
  }

  /** `×N` when the entry stands for more reads than it names views (paging one list, reloading). */
  protected extra(r: StaffRead): number | null {
    return r.times > this.viewsOf(r).length ? r.times : null;
  }

  protected viewsHint(r: StaffRead): string {
    return dots(this.viewsOf(r).map((v) => this.view(v)).join(', '), r.times > 1 ? t('admin.log.reads', { n: r.times }) : null);
  }

  /** What one look was about: its domain, account or person, linked. */
  protected about(r: StaffRead): { name: string; link: string[] } | null {
    if (r.targetDomain) return { name: r.targetDomain.name ?? r.targetDomain.id, link: ['/domains', r.targetDomain.id] };
    if (r.targetAccount) return { name: r.targetAccount.name ?? r.targetAccount.id, link: ['/accounts', r.targetAccount.id] };
    if (r.targetUser) return { name: r.targetUser.displayName ?? r.targetUser.id, link: ['/people', r.targetUser.id] };
    return null;
  }

  /** How many rows came back — for one view; a look through several has no one count. */
  protected rows(r: StaffRead): number | null {
    return this.viewsOf(r).length === 1 ? r.resultCount : null;
  }

  /** The time of the entry; of a run, its first and last read. */
  protected when(r: StaffRead): string {
    if (r.times > 1 && r.firstAt !== r.occurredAt) return `${exactTime(r.firstAt)} – ${exactTime(r.occurredAt)}`;
    return exactTime(r.occurredAt);
  }

  /** The filter, for a read about no one account or person: `q=acme shop · state=waiting`. */
  protected filters(r: StaffRead): string {
    const p = r.params ?? {};
    return SHOWN.filter((k) => p[k]).map((k) => `${k}=${p[k]}`).join(' · ');
  }

  protected readonly ago = (iso: string | null) => ago(iso);
}
