import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { PicoAliasMark } from './pico-alias-mark';
import { Icon } from '@pico/pico-uikit';
import { TranslatePipe, t } from '../i18n/i18n';
import { SessionService } from '../core/session.service';
import { InstanceTheme } from '../core/instance-theme';

/**
 * What somebody sees when they are not signed in.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS RATHER THAN A REDIRECT
 * ─────────────────────────────────────────────────────────────────────────────
 * Until now an unauthenticated first load called `location.assign('/api/v1/auth/login')` from the
 * HTTP interceptor, so a stranger who typed the console's address was thrown, without a word, onto
 * a DIFFERENT HOSTNAME running DIFFERENT SOFTWARE that looks like a login page.
 *
 * That is the exact shape of a phishing redirect, and a careful person is right to hesitate at it.
 * The people most likely to stop are the ones who have been trained to check the address bar —
 * which is to say the security-minded operators this product is for.
 *
 * One screen fixes it. It is served from the address they typed, it is wearing the product's own
 * chrome, it says what is about to happen, and the hand-off is something THEY press. The identity
 * provider is then a step they chose rather than a page they were thrown at.
 *
 * It also gives sign-up somewhere to live. A redirect has exactly one destination and no room for a
 * second sentence, so "or create an account" had nowhere to be said.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE BUTTON, NOT TWO
 * ─────────────────────────────────────────────────────────────────────────────
 * "Log in" and "Sign up" are two buttons everywhere else in the world, and here they would be two
 * buttons that do the identical thing: the identity provider decides which form to show, and a
 * person who has an account and pressed "Sign up" ends up signed in anyway. Two controls with one
 * behaviour is a promise the page cannot keep — so it is one control, labelled with both, which is
 * also literally what happens next.
 *
 * A sign-up link from outside the app does NOT land here; it links straight to the redirect. Somebody
 * who has already pressed a button saying what they want should not be shown a second button
 * saying it again.
 */
@Component({
  selector: 'app-signed-out',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PicoAliasMark, Icon, TranslatePipe],
  template: `
    <main class="acme-out">
      @if (instance.logoUrl(); as src) {
        <img class="acme-logo" [src]="src" alt="" />
      } @else {
        <pico-alias-mark size="3rem" />
      }
      <h1>{{ product() ?? instance.wordmark() }}</h1>
      <p>{{ blurb() }}</p>
      <button type="button" class="kit-btn primary acme-large" (click)="session.signIn()">
        <kit-icon name="log-in" />
        {{ action() }}
      </button>
      <p class="acme-where">{{ 'shared.signed_out.continue_at' | t: { idp: idpLabel() } }}</p>
    </main>
  `,
  styleUrl: './signed-out.component.css',
})
export class SignedOutComponent {
  protected readonly session = inject(SessionService);
  protected readonly instance = inject(InstanceTheme);

  /** The name shown above the blurb; the instance's wordmark when none is given. */
  readonly product = input<string | null>(null);
  readonly blurb = input<string>(t('shared.signed_out.blurb'));

  /** The button's label. The staff console says "Sign in": nobody signs up to be staff. */
  readonly action = input<string>(t('shared.signed_out.action'));

  /** The hostname the hand-off lands on, so the page can name it. */
  readonly idpLabel = input<string>(t('shared.signed_out.idp'));
}
