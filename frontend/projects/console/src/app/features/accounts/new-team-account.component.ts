import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Account, Dialogs, InfoBoxComponent, NOT_IN_PERSONAL_ACCOUNT, PageHeaderComponent, TranslatePipe, openNameSlugModal, t } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { AccountsService } from './accounts.service';

/**
 * What a team account is, and a way to create one (tasks 6.1c, 6.2b, design C12).
 *
 * ONE room with several doors: "Add a team account" in the account switcher, on the picker, and in
 * a personal account's settings all arrive here.
 *
 * It is outside the account guard. Creating an account needs no account selected — it is one of
 * the things reachable from the picker (design P19), and it is how a user with only their
 * personal account gets a second one.
 *
 * It says what a team account is for before the button, in three rows rather than paragraphs: a
 * team account is not a bigger personal account, it is a different object with people in it (C1).
 * The two kinds differ in collaboration and in nothing else worth a sentence here.
 */
@Component({
  selector: 'app-new-team-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, PageHeaderComponent, InfoBoxComponent, TranslatePipe],
  template: `
    <app-page-header [title]="'console.team.title' | t" [subtitle]="'console.team.subtitle' | t" />

    <div class="acme-up">
      @if (from()) {
        <!--
          Somebody followed a link to a screen a personal account does not have. The sentence is
          NOT the permissions one (design C11, task 6.4): being told your permissions are short
          would send the owner of an account of one looking for whoever can widen them, and there
          is nobody — the remedy is a different kind of account, which is the page they are on.
        -->
        <app-info-box key="team-only" [heading]="NOT_IN_PERSONAL_ACCOUNT" [body]="asked" />
        <ng-template #asked>
          <code>{{ from() }}</code> {{ 'console.team.belongs' | t }}
        </ng-template>
      }

      <ul class="kit-card acme-rows">
        <li><kit-icon name="users" /><strong>{{ 'console.team.people' | t }}</strong><span class="kit-hint">{{ 'console.team.people_hint' | t }}</span></li>
        <li><kit-icon name="shield" /><strong>{{ 'console.team.roles' | t }}</strong><span class="kit-hint">{{ 'console.team.roles_hint' | t }}</span></li>
        <li><kit-icon name="folders" /><strong>{{ 'console.team.projects' | t }}</strong><span class="kit-hint">{{ 'console.team.projects_hint' | t }}</span></li>
      </ul>

      <!-- The shared name-and-slug dialog asks for the rest (design D6). -->
      <button type="button" class="kit-btn primary" (click)="create()">{{ 'console.team.create' | t }}</button>
    </div>
  `,
  styleUrl: './new-team-account.component.css',
})
export class NewTeamAccountComponent {
  private readonly dialogs = inject(Dialogs);
  private readonly router = inject(Router);
  private readonly accounts = inject(AccountsService);

  /**
   * The screen somebody asked for and did not get, when a guard sent them here. Bound from the
   * query string by the router's component-input binding; absent when they came by the
   * switcher or the picker, which is the ordinary way in.
   */
  readonly from = input<string | undefined>();

  protected readonly NOT_IN_PERSONAL_ACCOUNT = NOT_IN_PERSONAL_ACCOUNT;

  protected create(): void {
    void openNameSlugModal<Account>(this.dialogs, t('console.team.create_title'), {
      create: (slug, name) => this.accounts.create(slug, name),
    }).closed.then((created) => {
      // The service selects a freshly created account for its owner, so the honest next screen is
      // the account itself rather than this one with a message on it.
      if (created) void this.router.navigateByUrl('/projects');
    });
  }
}
