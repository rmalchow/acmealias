import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { ApiService, HelpHintComponent, PageHeaderComponent, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { Member } from '../roles/roles.models';
import { AccountsService } from '../accounts/accounts.service';
import { RolesComponent } from '../roles/roles.component';
import { SystemKeysPanelComponent } from '../apikeys/system-keys-panel.component';

/**
 * Settings: what administers the ACCOUNT, as opposed to the inventory it holds (task 6.5).
 *
 * Two things live here — the account itself, and who is in it with which role — and they are
 * together because they answer one question that Projects does not: what is this
 * account and who runs it. The roles and members screen used to be a top-level entry beside
 * Projects; it is a section here now (task 6.5a), which is why it renders no heading of its own.
 *
 * A personal account gets the Account tab only: it has no members and no roles because there is
 * nobody to give one to (design C9), and the service refuses the roster routes there with a 409
 * saying so.
 */
@Component({
  selector: 'app-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, HelpHintComponent, Icon, PageHeaderComponent, RolesComponent, SystemKeysPanelComponent, TranslatePipe],
  template: `
    @if (account(); as a) {
      <app-page-header [title]="'console.settings.title' | t" [subtitle]="a.name" [tabs]="tabs().length > 1">
        <!-- Four tabs instead of one long page: each is one subject, and the tab row says where
             you are. The choice is in the query string, so a tab can be linked and survives reload. -->
        <nav pageTabs class="kit-tabs" [attr.aria-label]="'console.settings.title' | t">
          @for (t of tabs(); track t.id) {
            <a [routerLink]="[]" [queryParams]="{ tab: t.id === 'account' ? null : t.id }"
              [class.active]="current() === t.id" [attr.aria-current]="current() === t.id ? 'page' : null">{{ t.labelKey | t }}</a>
          }
        </nav>
      </app-page-header>

      @switch (current()) {
      @case ('account') {
      <section class="acme-cols">
        <section class="kit-card">
          <div class="kit-card-head"><div class="kit-bar-start"><h2>{{ 'console.settings.account' | t }}</h2></div></div>
          <div class="kit-card-body-padded"><dl class="kit-dl acme-account-facts">
            <dt>{{ 'console.settings.name' | t }}</dt>
            <dd>{{ a.name }}</dd>
            <dt>{{ 'console.settings.slug' | t }}</dt>
            <dd><code>{{ a.slug }}</code></dd>
            <dt>{{ 'console.settings.created' | t }}</dt>
            <dd>{{ a.createdAt | date: 'MMM d, y, HH:mm' }}</dd>
            <dt>{{ 'console.settings.owner' | t }}</dt>
            <!-- The owner's name, from the roster (any member may read it); "You" when it is the reader. -->
            <dd>{{ a.owner ? ('console.settings.you' | t) : (ownerName() ?? '—') }}</dd>
          </dl></div>
        </section>

        @if (a.kind === 'personal') {
          <!-- What a team account adds, said once, here (redesign-ui-idp-kit: "A personal account's
               settings say what a team account adds"). Collaboration, not a step up. -->
          <section class="kit-card acme-team">
            <div class="kit-card-head"><div class="kit-bar-start"><h2>{{ 'console.settings.working_with_others' | t }}<app-help-hint [heading]="'console.settings.working_with_others' | t" [paragraphs]="[('console.settings.team_explainer' | t)]" /></h2></div></div>
            <div class="kit-card-body-padded">
            <a class="kit-btn primary" routerLink="/accounts/new"><kit-icon name="users" /> {{ 'console.accounts.add_team' | t }}</a>
            </div>
          </section>
        }
      </section>

      <!-- Its own two headings, Roles and Members, carry this part; a third above them would
           only name the pair. -->
      }
      @case ('members') { <app-roles part="people" /> }
      @case ('roles') { <app-roles part="roles" /> }
      @case ('keys') {

      <!--
        And the members that are not people (design K8). It sits after the roster rather than with
        the inventory because that is what it is: a system key holds a role, so it belongs beside
        the roles it can hold. A key for one project's challenge answering is made on that
        project's page, dies with the project, and is deliberately not offered here.
      -->
      <app-system-keys-panel />
      }
      }
    }
  `,
  styleUrl: './settings.component.css',
})
export class SettingsComponent {
  private readonly accounts = inject(AccountsService);
  private readonly api = inject(ApiService);

  /**
   * Who owns a team account the reader does not own. The account row says only whether the READER
   * is the owner; the roster marks the one member who is, so the name comes from there.
   */
  protected readonly ownerName = signal<string | null>(null);

  constructor() {
    effect(() => {
      const a = this.account();
      this.ownerName.set(null);
      if (!a || a.owner || a.kind !== 'team') return;
      this.api.get<Member[]>('/members').subscribe({
        next: (ms) => this.ownerName.set(ms.find((m) => m.owner)?.displayName ?? null),
        error: () => undefined,
      });
    });
  }

  protected readonly account = computed(() => this.accounts.current());

  /** The tab, from `?tab=` (router component-input binding); absent is the Account tab. */
  readonly tab = input<string | undefined>();
  protected readonly TABS = [
    { id: 'account', labelKey: 'console.settings.account' },
    { id: 'members', labelKey: 'console.settings.tab_members' },
    { id: 'roles', labelKey: 'console.settings.tab_roles' },
    { id: 'keys', labelKey: 'console.settings.tab_keys' },
  ] as const;
  /** A personal account has only the Account tab: members, roles and system keys are a team's. */
  protected readonly tabs = computed(() => (this.account()?.kind === 'team' ? this.TABS : this.TABS.slice(0, 1)));
  protected readonly current = computed(() => this.tabs().find((t) => t.id === this.tab())?.id ?? 'account');
}
