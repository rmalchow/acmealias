import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { CAAStatus, DIALOG_DATA, DialogRef, Dialogs, Domain, RecordCheck, t, TranslatePipe } from '@picoalias/shared';
import { CopyButton } from '@picoalias/shared';

/** What the CAA dot describes. `caa` is null until a check has answered for this domain. */
export interface CaaHelpData {
  domain: Domain;
  caa: RecordCheck<CAAStatus> | null;
}

/**
 * The prescription behind the CAA dot (design D5, G7).
 *
 * Two rules this dialog exists to keep, both carried over from the single dialog it was split out
 * of:
 *
 *   - THE FIX OFFERED FOR A BLOCKING CAA IS A CAA RECORD, NEVER A DELEGATION ONE (task 8.5). A
 *     delegation record offered as the cure sends somebody to the wrong file with the wrong value
 *     while issuance goes on being refused — and this dialog cannot make that mistake by
 *     accident, because it is the CAA dialog and has no delegation section to reach for.
 *   - It never prints what a failed lookup found. `found` on `undetermined` is our resolver's
 *     error text, addressed to an operator (design D4). What a BLOCKING set names is the
 *     customer's own zone content and is safe to print, which is why that one case does.
 */
@Component({
  selector: 'app-caa-help-modal',
  imports: [CopyButton, TranslatePipe],
  template: `
    <p>{{ meaning() }}</p>

    @if (data.caa?.status === 'blocking' && data.caa?.found) {
      <!-- Which tag is the offender is not something we can work out for somebody — a set can
           authorise us for plain issuance and not for wildcards — so show what is published and
           let them read it against the lines below. -->
      <p class="kit-hint acme-label">{{ 'console.caa.published_now' | t }}</p>
      <code class="kit-code acme-found">{{ data.caa?.found }}</code>
    }

    @if (lines(); as ls) {
      <p class="kit-hint acme-label">{{ data.caa?.status === 'blocking' ? ('console.caa.add_to_set' | t) : ('console.caa.entries_we_look_for' | t) }}{{ at() }}</p>
      @for (line of ls; track line) {
        <div class="kit-code"><span>{{ line }}</span><app-copy-button [value]="line" [label]="'console.caa.copy_entry' | t" /></div>
      }
      <!-- issue alone is not the fix. A present issuewild governs WILDCARD issuance instead of
           issue, so a set naming us for issue and somebody else for issuewild blocks us for
           exactly the case this service exists for — and somebody who added only the issue line
           would have added a line that was already there and stayed blocked (G7). The owner-name
           note, the "leave the others alone" note and this one are one list now. -->
      <ul class="kit-hint acme-notes">
        @if (!name()) {
          <li>{{ 'console.caa.belongs_at' | t: { root: 'example.com', host: 'shop.example.com' } }}</li>
        }
        <li>{{ 'console.caa.keep_existing' | t }}</li>
        <li>{{ 'console.caa.both_tags' | t: { wild: 'issuewild', issue: 'issue' } }}</li>
      </ul>
    } @else {
      <p class="kit-hint">{{ 'console.caa.no_issuer' | t }}</p>
    }

    <footer class="kit-dialog-foot">
      <button type="button" class="kit-btn primary" (click)="ref.close()">{{ 'console.common.close' | t }}</button>
    </footer>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './caa-help.modal.css',
})
export class CaaHelpModalComponent {
  readonly ref = inject(DialogRef<void>);
  readonly data = inject(DIALOG_DATA) as CaaHelpData;

  /**
   * The registrable name these entries belong at, when we have been told it.
   *
   * It arrives with a CHECK and not with the domain, so a dialog opened before the verification
   * has answered knows the entries but not the owner name. That is worth saying rather than
   * guessing at: deriving a registrable name from a hostname needs the public suffix list, which
   * the console does not carry and must not approximate.
   */
  name(): string | null {
    return this.data.caa?.name ?? null;
  }

  at(): string {
    const n = this.name();
    return n ? ' ' + t('console.caa.at_name', { name: n }) : '';
  }

  /**
   * Both tags, for every configured issuer — from the DOMAIN, which carries them whether or not a
   * lookup ever ran (task 10.2).
   *
   * The tags are no longer built here. `expectedCaa` is rendered rdata — `0 issue "x"` — because
   * the service is the one that knows which issuers are configured and how a CAA entry is spelled,
   * and one renderer means the dialog and the check cannot disagree about what they are looking
   * for. All that is left to do is put the owner name in front of it.
   */
  lines(): string[] | null {
    const rdata = this.data.domain.expectedCaa;
    if (!rdata || rdata.length === 0) return null;
    const n = this.name();
    return rdata.map((r) => (n ? `${n}. IN CAA ${r}` : `IN CAA ${r}`));
  }

  meaning(): string {
    switch (this.data.caa?.status) {
      case 'correct':
        return t('console.caa.meaning_correct');
      case 'not-published':
        return t('console.caa.meaning_not_published');
      case 'blocking':
        return t('console.caa.meaning_blocking');
      case 'undetermined':
        return t('console.caa.meaning_undetermined');
      default:
        return t('console.caa.meaning_unchecked');
    }
  }
}

/** Opens the explanation. It returns nothing: every fix it describes happens elsewhere. */
export function openCaaHelpModal(dialogs: Dialogs, data: CaaHelpData): DialogRef<void> {
  return dialogs.open<CaaHelpModalComponent, CaaHelpData, void>(CaaHelpModalComponent, {
    title: t('console.caa.title', { name: data.domain.name }),
    data,
    width: 'var(--dialog-width-md)',
  });
}
