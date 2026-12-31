import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Account, accountLabel, apiErrorMessage, day, PageHeaderComponent, t, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { AccountsService } from './accounts.service';
import { accountIconName, filterAccounts } from './account-view';
import { InvitationsService } from '../invitations/invitations.service';
import { InvitationOffer } from '../invitations/invitations.models';

/**
 * The picker: which account do you want to work in (design P19, C1).
 *
 * This is the front door now. Sign-in no longer selects an account, so every session arrives
 * here once — the least-travelled path in the console became the most-travelled one — and it is
 * NEVER EMPTY: a user has a personal account because they are a user, materialized at their
 * first sign-in. "No account selected" therefore means "you have not yet said which" and never
 * "you have nothing", which is the distinction P19 refused to blur when it declined to answer
 * that state with an empty result.
 *
 * Every account is one card with the same rows — icon and name, then what is in it — so the two
 * kinds are told apart at a glance by the icon (a person, a group) rather than by prose. No kind pill:
 * on the personal card it repeated the title ("Personal" under "Personal"), and a pill on one card
 * only would be inconsistent; a pill appears only for a state that needs saying (Suspended). The
 * personal account comes first (C1): it is the one everybody has.
 *
 * A suspended account is listed and marked rather than omitted (task 6.1b), so it does not seem to
 * have vanished, and its card is disabled: the service refuses to select it for anybody.
 */
@Component({
  selector: 'app-select-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Icon, PageHeaderComponent, TranslatePipe],
  template: `
    <div class="acme-column">
      <app-page-header [title]="'console.accounts.picker_title' | t" />
      <div class="acme-picker">

      <!--
        Invitations, above the accounts, because somebody who has one is here BECAUSE of it.
        The link in the mail is the path we advertise and it is the path that fails: the message
        lands in spam, a corporate gateway rewrites the URL and breaks it, somebody reads it on a
        phone and signs in on a laptop. Without this, arriving with no team account means an empty
        product and an instruction to go and find an email (design V11).

        It grants nothing the link grants. Both require being signed in as the invited address, and
        being signed in as it is stronger evidence than holding a message sent to it. The accept
        screen shows the same offer in the same card.
      -->
      @for (i of invitations.mine(); track i.accountId) {
        <section class="kit-card acme-invite">
          <kit-icon name="mail" class="acme-invite-icon" />
          <div class="acme-invite-text">
            <strong>{{ 'console.invitations.invited_to' | t: { account: i.account } }}</strong>
            <span class="kit-hint">{{ 'console.invitations.as_until' | t: { email: i.email, expires: expiry(i) } }}</span>
          </div>
          <div class="kit-actions">
            <button type="button" class="kit-btn primary" [disabled]="busy()" (click)="join(i)">{{ 'console.invitations.join' | t }}</button>
            <button type="button" [disabled]="busy()" (click)="refuse(i)">{{ 'console.invitations.decline' | t }}</button>
          </div>
        </section>
      }

      @if (accounts.accounts().length > 0) {
        <!-- A filter rather than a scroll, once there are enough of them to scroll (C12). -->
        @if (accounts.accounts().length > 5) {
          <label class="kit-search acme-filter">
            <kit-icon name="search" />
            <input
              type="search"
              name="q"
              [attr.aria-label]="'console.accounts.filter' | t"
              [placeholder]="'console.accounts.filter' | t"
              autocomplete="off"
              [ngModel]="query()"
              (ngModelChange)="query.set($event)"
            />
          </label>
        }

        <div class="acme-cards">
          @for (a of shown(); track a.id) {
            <!--
              The whole card is the control: a button, so it is focusable and Enter/Space choose it.
              The icon and the word come from accountLabel/accountIcon in shared, the same pair the
              switcher renders.
            -->
            <button type="button" class="kit-card acme-acct" [attr.title]="a.kind === 'team' ? a.slug : null" [disabled]="a.suspended" (click)="choose(a)">
              <span class="acme-acct-icon"><kit-icon [name]="icon(a)" /></span>
              <span class="acme-acct-body">
                <span class="acme-acct-name">
                  @if (a.kind === 'team') { <span class="acme-visually-hidden">{{ 'console.accounts.team_account' | t }} </span> }{{ label(a) }}
                </span>
                <span class="acme-acct-meta">
                  @if (a.suspended) {
                    <span class="kit-pill warn">{{ 'console.accounts.suspended' | t }}</span>
                  }
                  <!--
                    What is in the account, so the cards tell accounts apart rather than just name
                    them. Rendered only when the service counted — the field is absent, not zero, on
                    the responses that do not count (see Account.projectCount).
                  -->
                  @if (summary(a); as s) {
                    <span class="kit-hint">{{ s }}</span>
                  }
                </span>
              </span>
              <kit-icon name="chevron-right" class="acme-acct-go" />
            </button>
          } @empty {
            <p class="kit-empty">{{ 'console.accounts.no_match' | t: { query: query() } }}</p>
          }
        </div>
      } @else {
        <!--
          This should not happen: a personal account is materialized at first sign-in, so every
          signed-in caller belongs to at least one. It is rendered honestly rather than papered
          over with an invitation to create something — the account the user is missing is one
          they cannot ask for.
        -->
        <p class="kit-notice bad">{{ 'console.accounts.none_found' | t }}</p>
      }

      @if (error(); as e) {
        <p class="kit-notice bad" role="alert">{{ e }}</p>
      }

      <a class="kit-btn primary" routerLink="/accounts/new"><kit-icon name="plus" />{{ 'console.accounts.add_team' | t }}</a>
      </div>
    </div>
  `,
  styleUrl: './select-account.component.css',
})
export class SelectAccountComponent implements OnInit {
  protected readonly accounts = inject(AccountsService);
  protected readonly invitations = inject(InvitationsService);
  private readonly router = inject(Router);

  protected readonly query = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  ngOnInit(): void {
    // Unlike the account list — loaded before the first paint by app.config's initializer — this
    // is fetched on arrival, because it is the one thing on this screen that changes without the
    // person doing anything: somebody else issues it.
    void this.invitations.refreshMine();
  }

  protected expiry(i: InvitationOffer): string {
    return day(i.expiresAt);
  }

  /**
   * Accepting from here rather than from the link.
   *
   * There is no token, and none is needed: the invitation is bound to the ADDRESS, and this
   * session is authenticated as it. The token only ever addressed the row.
   */
  protected async join(i: InvitationOffer): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      if (!i.id) return;
      const joined = await this.invitations.acceptById(i.id);
      // The service has already made the joined account this session's selection; `select`
      // re-posts it, points the API at it and reloads both the session and the account list, so
      // the screen after this one belongs to the account just joined.
      await this.accounts.select(joined.accountId);
      await this.invitations.refreshMine();
      await this.router.navigateByUrl('/projects');
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async refuse(i: InvitationOffer): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      if (!i.id) return;
      await this.invitations.declineById(i.id);
      await this.invitations.refreshMine();
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** What each account is called and shown as, from the one rule both this and the switcher use. */
  protected readonly label = accountLabel;
  protected readonly icon = accountIconName;

  /**
   * What is in the account, as one line, or null when the service did not count.
   *
   * An EMPTY account says "No projects" rather than three zeroes. "0 projects · 0 nodes · 0
   * domains" is a row of noughts somebody has to read three times to learn one thing, and it is
   * the state a brand-new account is in — the commonest thing this card will ever show.
   *
   * Singulars are worth the two lines. "1 projects" is the detail that makes an interface feel
   * unfinished, and the picker is the first screen after signing in.
   */
  protected summary(a: Account): string | null {
    if (a.projectCount === undefined) return null;
    const p = a.projectCount;
    const n = a.nodeCount ?? 0;
    const d = a.domainCount ?? 0;
    if (p === 0 && n === 0 && d === 0) return t('console.accounts.summary.none');
    return t('console.accounts.summary.all', {
      projects: t('console.accounts.count.project', { n: p }),
      nodes: t('console.accounts.count.node', { n: n }),
      domains: t('console.accounts.count.domain', { n: d }),
    });
  }

  /** Personal first, filtered by the rule the switcher uses too. */
  protected readonly shown = computed(() => filterAccounts(this.accounts.accounts(), this.query()));

  // The list is loaded before the first render by app.config's initializer, so there is no
  // ngOnInit here: this screen and the shell's navigation read the same signal, and a second
  // fetch on arrival would only be a second chance for them to disagree.

  protected async choose(account: Account): Promise<void> {
    this.error.set(null);
    try {
      await this.accounts.select(account.id);
      await this.router.navigateByUrl('/projects');
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    }
  }
}
