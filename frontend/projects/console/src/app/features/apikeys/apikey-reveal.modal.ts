import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ApiKeyCreated, DIALOG_DATA, DialogRef, Dialogs, t, TranslatePipe } from '@picoalias/shared';
import { CopyButton } from '@picoalias/shared';

/**
 * The once-only reveal of a freshly minted key: its IDENTIFIER and its SECRET.
 *
 * The one hard rule of this screen (spec "Secret is acknowledged before dismissal"): the secret
 * is shown exactly once and the dialog cannot be dismissed until the operator explicitly says
 * they have stored it. There is no recovery path — the service keeps only a hash — so that
 * checkbox is the only thing standing between "shown" and "lost". Hence no close button in the
 * corner, no dismissal on Esc, and no dismissal by clicking the backdrop: the dialog is opened
 * not dismissible.
 *
 * The service's own `notice` sentence is not shown: the one warning line says the same in fewer
 * words.
 */
@Component({
  selector: 'app-apikey-reveal-modal',
  imports: [CopyButton, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="kit-notice warn">{{ 'console.keys.reveal_once' | t }}</p>

    <!--
      TWO VALUES, NOT ONE, and the identifier is here because a client needs both AT THE SAME
      MOMENT. Everything that authenticates against this service does it with HTTP Basic — lego's
      httpreq, acme-dns, curl — where the identifier is the username and the secret is the
      password. The identifier is NOT secret and stays visible on the key's row afterwards; it is
      repeated here because somebody who has just minted a key is about to paste both into a
      configuration file, and sending them to another screen for half of it is how the wrong half
      gets pasted.
    -->
    <div class="acme-value">
      <span class="kit-hint">{{ 'console.keys.identifier_username' | t }}</span>
      <div class="kit-code">
        <span class="acme-text">{{ data.key.identifier }}</span>
        <app-copy-button [value]="data.key.identifier" [label]="'console.keys.copy_identifier' | t" />
      </div>
    </div>
    <div class="acme-value">
      <span class="kit-hint">{{ 'console.keys.secret_password' | t }}</span>
      <div class="kit-code">
        <!-- Wrapped, never clipped: a value somebody must copy by hand when the clipboard is
             denied has to be entirely on screen. -->
        <span class="acme-text">{{ data.secret }}</span>
        <app-copy-button [value]="data.secret" [label]="'console.keys.copy_secret' | t" />
      </div>
    </div>

    <label class="kit-check acme-ack">
      <input type="checkbox" name="ack" [checked]="acknowledged()" (change)="acknowledged.set($any($event.target).checked)" />
      {{ 'console.keys.stored_both' | t }}
    </label>

    <footer class="kit-dialog-foot">
      <button type="button" class="kit-btn primary" [disabled]="!acknowledged()" (click)="ref.close()">{{ 'console.keys.done' | t }}</button>
    </footer>
  `,
  styleUrl: './apikey-reveal.modal.css',
})
export class ApiKeyRevealModalComponent {
  readonly ref = inject(DialogRef<void>);
  readonly data = inject(DIALOG_DATA) as ApiKeyCreated;
  readonly acknowledged = signal(false);
}

/** Opens the reveal. Every escape route is closed but the acknowledged Done button. */
export function openApiKeyRevealModal(dialogs: Dialogs, created: ApiKeyCreated) {
  return dialogs.open<ApiKeyRevealModalComponent, ApiKeyCreated, void>(ApiKeyRevealModalComponent, {
    title: t('console.keys.reveal_title'),
    data: created,
    width: 'var(--dialog-width-sm)',
    dismissible: false,
  });
}
