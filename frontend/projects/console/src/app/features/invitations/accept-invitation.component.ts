import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute, Router } from "@angular/router";
import { apiErrorMessage, day, t, TranslatePipe } from "@picoalias/shared";
import { Icon } from '@pico/pico-uikit';
import { AccountsService } from "../accounts/accounts.service";
import { InvitationsService } from "./invitations.service";
import { InvitationOffer } from "./invitations.models";

/**
 * The screen an invitation link lands on.
 *
 * It renders for a session that belongs to NOTHING, which is the state the person arriving here is
 * usually in: they signed up because they were invited, and at that instant they are a member of
 * no team account. So this route sits outside the account guard, and every call it makes goes to
 * the unscoped prefix.
 *
 * THE QUESTION IS "JOIN <ACCOUNT>?" AND NOT "JOIN <ACCOUNT> AS <ROLE>?". An invitation names no
 * role: joining and being given one are two steps, and the second happens after somebody with the
 * account in front of them decides. Saying so here would be inventing an answer the offer does not
 * contain.
 *
 * TWO ANSWERS, NOT ONE AND A WAY OUT OF THE PAGE. Declining is offered as plainly as accepting,
 * because to the account those two outcomes and silence are three different things that a closed
 * tab makes into one: fourteen days of nothing tells an administrator neither that the message was
 * never seen nor that the person said no, and the two call for opposite responses.
 *
 * THE TOKEN IS TAKEN OUT OF THE ADDRESS BAR IMMEDIATELY. It arrives as a query parameter because a
 * link in an email has nowhere else to put it, and it stays in the browser's history and in the
 * Referer header of every subsequent request for as long as it is there. `replaceState` is what
 * makes that window one paint long rather than the life of the tab.
 */
@Component({
  selector: "app-accept-invitation",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    <div class="acme-invite">
      @if (loading()) {
        <p class="kit-hint">{{ 'console.invitations.looking_up' | t }}</p>
      } @else {
        @if (offer(); as o) {
          <section class="kit-card">
            <kit-icon name="mail" class="acme-mark" />
            <h1>{{ 'console.invitations.join_question' | t: { account: o.account } }}</h1>
            <p>{{ 'console.invitations.invited_as' | t }} <strong>{{ o.email }}</strong>.</p>
            <!--
              Said before they click, not after they are confused. Joining and being given a role
              are two steps, and somebody who accepts and then finds an account they cannot do
              anything in has met a bug as far as they are concerned.
            -->
            <p class="kit-hint">{{ 'console.invitations.no_role_yet' | t }}</p>
            <div class="kit-actions">
              <button type="button" class="kit-btn primary" [disabled]="busy()" (click)="accept()">
                <kit-icon name="check" />{{ busy() ? ('console.invitations.joining' | t) : ('console.invitations.join_account' | t: { account: o.account }) }}
              </button>
              <button type="button" [disabled]="busy()" (click)="decline()">{{ 'console.invitations.decline' | t }}</button>
            </div>
            <p class="kit-hint acme-expiry">{{ 'console.invitations.lapses_on' | t: { date: expiry(o) } }}</p>
          </section>
        } @else {
          @if (error(); as e) {
            <!--
              One message for every reason a token does not work — unknown, expired, revoked,
              already answered. The service answers them all alike on purpose, so this screen
              cannot distinguish them and must not pretend to.
            -->
            <section class="kit-card">
              <h1>{{ 'console.invitations.cannot_use' | t }}</h1>
              <p class="kit-notice warn">{{ e }}</p>
              <div class="kit-actions">
                <button type="button" (click)="goToAccounts()">{{ 'console.invitations.go_to_accounts' | t }}</button>
              </div>
            </section>
          }
        }
      }
    </div>
  `,
  styleUrl: './accept-invitation.component.css',
})
export class AcceptInvitationComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly invitations = inject(InvitationsService);
  private readonly accounts = inject(AccountsService);

  protected readonly offer = signal<InvitationOffer | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);

  private token = "";

  ngOnInit(): void {
    this.token = this.route.snapshot.queryParamMap.get("token") ?? "";
    // Out of the address bar before anything else happens. History and Referer are the two places
    // a URL leaks to that nobody thinks about, and this URL carries a credential.
    if (this.token) {
      history.replaceState(null, "", "/invitations/accept");
    }
    void this.load();
  }

  private async load(): Promise<void> {
    if (!this.token) {
      this.loading.set(false);
      this.error.set(t("console.invitations.no_token"));
      return;
    }
    try {
      this.offer.set(await this.invitations.resolve(this.token));
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected expiry(o: InvitationOffer): string {
    return day(o.expiresAt);
  }

  protected async accept(): Promise<void> {
    this.busy.set(true);
    try {
      const joined = await this.invitations.accept(this.token);
      // The service has already made this the session's selection. The console has to catch up
      // rather than choose — `select` re-posts the selection, points the API at the account and
      // reloads both the session and the account list, which is what makes the next screen render
      // the account just joined rather than the one the session was in a moment ago.
      await this.accounts.select(joined.accountId);
      await this.invitations.refreshMine();
      await this.router.navigateByUrl("/projects");
    } catch (err) {
      this.error.set(apiErrorMessage(err));
      this.offer.set(null);
    } finally {
      this.busy.set(false);
    }
  }

  protected async decline(): Promise<void> {
    this.busy.set(true);
    try {
      await this.invitations.decline(this.token);
      await this.invitations.refreshMine();
      await this.router.navigateByUrl("/accounts");
    } catch (err) {
      this.error.set(apiErrorMessage(err));
      this.offer.set(null);
    } finally {
      this.busy.set(false);
    }
  }

  protected goToAccounts(): void {
    void this.router.navigateByUrl("/accounts");
  }
}
