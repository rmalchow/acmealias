import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService, type Crumb, OffsetPaging, PageHeaderComponent, Pager, type StaffAccount, StaffDomainsTable, type StaffMember, Tooltip, ago, apiErrorMessage, bindListToUrl, day, dots, exactTime, listFields, roleLabel, t, TranslatePipe } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';
import { StaffChangesComponent } from './changes-table.component';

type Tab = 'domains' | 'people' | 'changes';

/**
 * One account (staff-activity D11): its name with its kind and suspension as pills, its owner and age
 * on the line under (the owner linked), and three tabs — its domains (the shared table, fixed to this
 * account), its people, its changes. Only the open tab asks for anything, so every look is one recorded
 * read about this account (D8); the staff log shows a look and its tabs as one entry.
 */
@Component({
  selector: 'app-staff-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, Icon, PageHeaderComponent, Pager, StaffDomainsTable, StaffChangesComponent, Tooltip, TranslatePipe],
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="account()?.name ?? '\u00a0'" [tabs]="true">
      @if (account(); as a) {
        <ng-container pageBadges>
          <span class="kit-pill">{{ a.kind }}</span>
          @if (a.suspended) { <span class="kit-pill bad">{{ 'admin.status.suspended' | t }}</span> }
        </ng-container>
      }
      @if (account(); as a) {
        <!-- The count first and the owner last: on a narrow screen the line clips at its end. -->
        <span pageSubtitle>{{ projects(a) }} · {{ 'admin.role.owner' | t }} <a [routerLink]="['/people', a.owner.id]">{{ a.owner.displayName }}</a></span>
      }
      <a pageActions class="kit-btn icon" [routerLink]="['/log']" [queryParams]="{ account: id() }" [attr.aria-label]="'admin.account.reads' | t" [appTooltip]="'admin.account.reads' | t"><kit-icon name="scroll-text" /></a>
      <nav pageTabs class="kit-tabs" [attr.aria-label]="'admin.account.nav_label' | t">
        @for (t of tabs; track t.id) {
          <a [routerLink]="[]" [queryParams]="{ tab: t.id === 'domains' ? null : t.id }" [attr.aria-current]="current() === t.id ? 'page' : null">
            <kit-icon [name]="t.icon" />{{ t.label }}
            @if (count(t.id); as c) { <span class="kit-pill">{{ c.n }}</span> }
          </a>
        }
      </nav>
    </app-page-header>

    @if (error(); as e) {
      <p class="kit-notice bad" role="alert">{{ e }}</p>
    } @else {
      @switch (current()) {
        @case ('people') {
          <section class="kit-card flush">
            <div class="kit-table-scroll" [attr.aria-busy]="members.loading()">
              <table class="kit-table kit-table-stack acme-account-min-40rem">
                <colgroup>
                  <col />
                  <col class="acme-account-col-12rem" />
                  <col class="acme-account-col-8-5rem" />
                  <col class="acme-account-col-8-5rem" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">{{ 'admin.col.person' | t }}</th>
                    <th scope="col">{{ 'admin.col.role' | t }}</th>
                    <th scope="col">{{ 'admin.col.joined' | t }}</th>
                    <th scope="col">{{ 'admin.col.last_sign_in' | t }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (m of members.items(); track m.user.id) {
                    <tr>
                      <td>
                        <div class="stack-card">
                          <span class="line">
                            <a class="kit-row-link kit-clip strong" [routerLink]="['/people', m.user.id]" [appTooltip]="m.user.displayName">{{ m.user.displayName }}</a>
                            <span class="end m-only"><ng-container *ngTemplateOutlet="rolePills; context: { $implicit: m }" /></span>
                          </span>
                          <span class="sub"><span class="clip">{{ m.user.email ?? '—' }}</span></span>
                          <span class="sub m-only">{{ dots(tr('admin.joined', { when: day(m.joinedAt) }), m.lastSignedInAt ? tr('admin.account.signed_in', { when: ago(m.lastSignedInAt) }) : tr('admin.account.never_signed_in')) }}</span>
                        </div>
                      </td>
                      <td class="wide-only"><ng-container *ngTemplateOutlet="rolePills; context: { $implicit: m }" /></td>
                      <td class="wide-only"><span [appTooltip]="exact(m.joinedAt)" [appTooltipTruncated]="false">{{ day(m.joinedAt) }}</span></td>
                      <td class="wide-only"><span [appTooltip]="exact(m.lastSignedInAt)" [appTooltipTruncated]="false">{{ ago(m.lastSignedInAt) }}</span></td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="kit-empty">{{ members.loading() ? '\u00a0' : ('admin.account.no_members' | t) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="kit-table-foot"><app-pager [paging]="members" /></div>
          </section>
        }
        @case ('changes') {
          <app-staff-changes [account]="id()" />
        }
        @default {
          <app-staff-domains-table [account]="id()" />
        }
      }
    }

    <ng-template #rolePills let-m>
      <span class="pills">
        @if (m.owner) { <span class="kit-pill info">{{ 'admin.role.owner' | t }}</span> }
        @if (m.role && !(m.owner && m.role.toLowerCase() === 'owner')) { <span class="kit-pill" [appTooltip]="m.role" [appTooltipTruncated]="false">{{ role(m.role) }}</span> }
        @if (!m.owner && !m.role) { <span class="kit-hint">—</span> }
      </span>
    </ng-template>
  `,
  styleUrl: './account.component.css',
})
export class AccountComponent {
  private readonly api = inject(ApiService);

  /** The path's `:id` and the `?tab=` query parameter (router component-input binding). */
  readonly id = input.required<string>();
  readonly tab = input<string | undefined>();

  protected readonly tabs: { id: Tab; label: string; icon: 'globe' | 'users' | 'history' }[] = [
    { id: 'domains', label: t('admin.tab.domains'), icon: 'globe' },
    { id: 'people', label: t('admin.tab.people'), icon: 'users' },
    { id: 'changes', label: t('admin.tab.changes'), icon: 'history' },
  ];
  protected readonly current = computed<Tab>(() => (this.tab() === 'people' || this.tab() === 'changes' ? this.tab() as Tab : 'domains'));

  protected readonly account = signal<StaffAccount | null>(null);
  protected readonly error = signal<string | null>(null);

  readonly members = new OffsetPaging<StaffMember>((limit, offset) =>
    this.api.rootList<StaffMember>(`/accounts/${this.id()}/members`, { limit, offset }),
  );

  protected readonly crumbs = computed<Crumb[]>(() => [
    { label: t('admin.nav.accounts'), link: '/accounts' },
    { label: this.account()?.name ?? '…' },
  ]);

  protected projects(a: StaffAccount): string {
    return t('admin.count.project', { n: a.projects });
  }

  /** Every tab with a count shows it, zero included; Changes has none to show. Boxed so 0 renders. */
  protected count(t: Tab): { n: number } | null {
    const a = this.account();
    if (!a) return null;
    if (t === 'people') return { n: a.members };
    if (t === 'domains') return { n: a.domains };
    return null;
  }

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
    // The People tab's page is in the query string, like every staff list's — while that tab is open.
    const url = bindListToUrl(listFields(this.members), () => this.current() === 'people');
    let first = true;
    effect(() => {
      if (this.current() === 'people') {
        this.id();
        untracked(() => {
          if (first) url.restore();
          void (first ? this.members.load() : this.members.reset());
          first = false;
        });
      }
    });
  }

  private async load(id: string): Promise<void> {
    this.error.set(null);
    try {
      const a = await firstValueFrom(this.api.rootGet<StaffAccount>(`/accounts/${id}`));
      if (id === this.id()) this.account.set(a);
    } catch (err) {
      if (id === this.id()) {
        this.account.set(null);
        this.error.set(apiErrorMessage(err));
      }
    }
  }

  protected readonly role = roleLabel;
  protected readonly dots = dots;
  protected readonly tr = t;
  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
  protected readonly day = day;
}
