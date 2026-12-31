import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { DIALOG_DATA, DelegationStatus, DialogRef, Dialogs, Domain, RecordCheck, t, TranslatePipe } from '@picoalias/shared';
import { CopyButton } from '@picoalias/shared';

/** What the CNAME dot describes, handed to the modal so it needs no fetch of its own. */
export interface DelegationHelpData {
  domain: Domain;
  delegation: RecordCheck<DelegationStatus>;
}

/**
 * The prescription behind the CNAME dot (design D5, G7).
 *
 * One of three dialogs where there was one covering every record type. A single dialog has to
 * lead with a section the reader did not click on: somebody who clicks the CAA dot because CAA is
 * the thing that is red should not have to scroll past a delegation that is fine.
 *
 * THE RECORD IS PRINTED IN EVERY STATE, green included, where it names the record in effect
 * (G7). It comes from the DOMAIN's own `cnameTarget` and not from a check, which is what lets
 * this dialog answer "what do I publish" on a deployment that never configured a verification
 * resolver — which record a domain needs is knowable without asking DNS anything.
 *
 * Read-only and dismiss-only: every fix it describes happens in somebody else's DNS.
 *
 * One thing it deliberately refuses: it never shows what a FAILED lookup found. `found` on
 * `undetermined` is our resolver's error text, addressed to an operator, and pasting it at a
 * customer reads as a verdict on their zone when it is a verdict on our lookup (design D4).
 */
@Component({
  selector: 'app-delegation-help-modal',
  imports: [CopyButton, TranslatePipe],
  template: `
    <p>{{ meaning() }}</p>

    @if (data.delegation.status === 'incorrect') {
      <p class="kit-hint acme-label">{{ 'console.caa.published_now' | t }}</p>
      <code class="kit-code acme-found">{{ data.delegation.found || ('console.delegation.other_than_below' | t) }}</code>
    }

    @if (record(); as r) {
      <p class="kit-hint acme-label">{{ data.delegation.status === 'correct' ? ('console.delegation.the_record' | t) : ('console.delegation.publish_this' | t) }}</p>
      <!-- The record is the point of the dialog: a block of its own to select and paste. -->
      <div class="kit-code"><span>{{ r }}</span><app-copy-button [value]="r" [label]="'console.delegation.copy_record' | t" /></div>
    } @else {
      <p class="kit-hint">{{ 'console.delegation.no_alias' | t }}</p>
    }

    @if (data.delegation.status === 'incorrect') {
      <!-- The cause a customer will not guess, and the only one this product creates on its own:
           an alias is never re-labelled, but deleting a domain and adding it again issues a NEW
           one (design D2). -->
      <p class="kit-notice info">
        {{ 'console.delegation.usually_deleted' | t }}
      </p>
    }

    <footer class="kit-dialog-foot">
      <button type="button" class="kit-btn primary" (click)="ref.close()">{{ 'console.common.close' | t }}</button>
    </footer>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './delegation-help.modal.css',
})
export class DelegationHelpModalComponent {
  readonly ref = inject(DialogRef<void>);
  readonly data = inject(DIALOG_DATA) as DelegationHelpData;

  /**
   * The whole record, ready to paste, or null when this domain has no alias to point at.
   *
   * The target is the domain's own field rather than the check's `expected`, so this is the same
   * sentence whether or not a lookup ever ran (design G2, task 11.2).
   */
  record(): string | null {
    const target = this.data.domain.cnameTarget;
    return target ? `${this.data.domain.challengeName}. IN CNAME ${target}.` : null;
  }

  meaning(): string {
    switch (this.data.delegation.status) {
      case 'correct':
        return t('console.delegation.meaning_correct');
      case 'missing':
        return t('console.delegation.meaning_missing');
      case 'incorrect':
        return t('console.delegation.meaning_incorrect');
      case 'undetermined':
        return t('console.delegation.meaning_undetermined');
      default:
        return t('console.delegation.meaning_unchecked');
    }
  }
}

/** Opens the explanation. It returns nothing: every fix it describes happens elsewhere. */
export function openDelegationHelpModal(dialogs: Dialogs, data: DelegationHelpData): DialogRef<void> {
  return dialogs.open<DelegationHelpModalComponent, DelegationHelpData, void>(DelegationHelpModalComponent, {
    title: t('console.delegation.title', { name: data.domain.name }),
    data,
    // Wide enough that a challenge name and an alias target sit on one line: a record split
    // across two lines is a record somebody mis-copies.
    width: 'var(--dialog-width-md)',
  });
}
