import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { AddressObservation, ApiService, CertificateState, DIALOG_DATA, DialogRef, Dialogs, Domain, Tooltip, t, TranslatePipe } from '@picoalias/shared';
import { toneOf } from '@picoalias/shared';
import { certificateChip } from './domain-status';

/** What the TLS dot describes: the domain, and the state that coloured the dot. */
export interface CertificateModalData {
  domain: Domain;
  state: CertificateState;
}

/**
 * What we saw when we connected (design G7, G10).
 *
 * IT PRINTS NO RECORD, because there is nothing in DNS to fix. Everything else in this feature
 * ends in a line somebody publishes; this one ends in a certificate somebody deploys, and telling
 * them to add a record would be an instruction to the wrong system.
 *
 * THE DOT IS THE WORST ADDRESS; THIS IS EVERY ADDRESS (G10). They are listed in node order with
 * the families together within each node, so "renewed on IPv4 and not on IPv6" is one glance
 * rather than a comparison the reader has to construct — which is the failure that is invisible
 * to a dual-stack visitor, including the customer checking in their own browser.
 *
 * THE HOSTNAME IS NAMED IN EVERY STATE (task 8.7). A wildcard is observed under a test hostname
 * somebody chose, and a hostname that has gone stale shows red for a name nobody deployed. Naming
 * it at the top is what makes that dot explain itself the moment it is opened.
 */
@Component({
  selector: 'app-certificate-modal',
  imports: [DatePipe, Tooltip, TranslatePipe],
  template: `
    <p>{{ verdict().tooltip }}</p>
    <p class="kit-hint">
      {{ 'console.cert.observed_as' | t: { name: data.state.serverName } }}
    </p>

    <h3>{{ 'console.cert.addresses' | t }}</h3>
    @for (o of addresses(); track o.nodeId + o.family) {
      <div class="acme-address">
        <p class="acme-head">
          <span class="kit-dot" [class]="'kit-dot ' + tone(band(o).colour)" [attr.aria-label]="band(o).label" role="img"></span>
          <strong>{{ o.nodeLabel || ('console.cert.unknown_node' | t) }}</strong>
          <span class="kit-mono">{{ o.address }}</span>
          <span class="kit-hint">{{ o.family }}</span>
          <span class="kit-hint acme-stamp">{{ o.observedAt | date: 'medium' }}</span>
        </p>
        @if (o.outcome === 'observed') {
          <dl class="kit-dl">
            <dt>{{ 'console.cert.expires' | t }}</dt>
            <dd>{{ o.notAfter | date: 'medium' }} · {{ remaining(o) }}</dd>
            <dt>{{ 'console.cert.issuer' | t }}</dt>
            <dd>{{ o.issuer || ('console.cert.not_stated' | t) }}</dd>
            <dt>{{ 'console.cert.covers_name' | t }}</dt>
            <dd>{{ o.coversServerName ? ('console.cert.covers_yes' | t) : ('console.cert.covers_no' | t) }}</dd>
            <dt>{{ 'console.cert.chain' | t }}</dt>
            <!-- Recorded and shown, and it colours nothing (G12, task 12.5). We complete the
                 handshake without verifying, so that an expired or untrusted chain is a finding
                 rather than the same "could not look" a firewall drop produces — and an untrusted
                 chain is routine in a test deployment whose root nobody installed. -->
            <dd>{{ o.chainTrusted ? ('console.cert.chain_trusted' | t) : ('console.cert.chain_untrusted' | t) }}</dd>
          </dl>
        } @else {
          <!-- Our failure, never a verdict on the node: we cannot tell our own transit, a firewall
               dropping us or a listener not on 443 apart from a broken node. -->
          <p class="kit-hint">{{ 'console.cert.failure_note' | t: { reason: failure(o) } }}</p>
        }
      </div>
    } @empty {
      <p class="kit-hint">{{ 'console.cert.not_observed' | t }}</p>
    }

    <h3>{{ 'console.cert.history' | t }}</h3>
    @if (historyProblem(); as msg) {
      <!-- The service's own sentence, not a second copy of it kept here (task 8.8). A refusal
           this console restated would be the copy that goes stale the day the wording changes. -->
      <p class="kit-hint">{{ msg }}</p>
    } @else if (history() === null) {
      <p class="kit-hint">{{ 'console.common.loading' | t }}</p>
    } @else {
      <div class="kit-table-scroll">
        <table class="kit-table acme-cert-min-28rem">
          <colgroup>
            <col class="acme-cert-col-9rem" />
            <col />
            <col class="acme-cert-col-7rem" />
            <col class="acme-cert-col-6rem" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'console.cert.col_when' | t }}</th>
              <th scope="col">{{ 'console.cert.col_node' | t }}</th>
              <th scope="col">{{ 'console.cert.col_outcome' | t }}</th>
              <th scope="col">{{ 'console.cert.expires' | t }}</th>
            </tr>
          </thead>
          <tbody>
            @for (o of history()!; track o.observedAt + o.nodeId + o.family) {
              <tr>
                <td class="kit-nowrap">{{ o.observedAt | date: 'short' }}</td>
                <td class="kit-clip-lines">
                  <span>{{ o.nodeLabel || '—' }}</span>
                  <span class="kit-mono kit-hint" [appTooltip]="o.address">{{ o.address }}</span>
                </td>
                <td class="kit-clip">{{ o.outcome }}</td>
                <td class="kit-nowrap">{{ o.notAfter ? (o.notAfter | date: 'shortDate') : '—' }}</td>
              </tr>
            } @empty {
              <tr><td class="kit-empty" colspan="4">{{ 'console.cert.nothing_recorded' | t }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    }

    <footer class="kit-dialog-foot">
      <button type="button" class="kit-btn primary" (click)="ref.close()">{{ 'console.common.close' | t }}</button>
    </footer>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './certificate.modal.css',
})
export class CertificateModalComponent implements OnInit {
  readonly ref = inject(DialogRef<void>);
  readonly data = inject(DIALOG_DATA) as CertificateModalData;
  protected readonly tone = toneOf;
  private readonly api = inject(ApiService);

  readonly history = signal<AddressObservation[] | null>(null);
  readonly historyProblem = signal<string | null>(null);

  /** The history, on every account; a failure is reported as a load that failed. */
  ngOnInit(): void {
    this.api.get<AddressObservation[]>(`/domains/${this.data.domain.id}/certificate/history`).subscribe({
      next: (rows) => this.history.set(rows ?? []),
      error: () => this.historyProblem.set(t('console.cert.history_failed')),
    });
  }

  verdict() {
    return certificateChip(this.data.state.band);
  }

  band(o: AddressObservation) {
    return certificateChip(o.band);
  }

  /**
   * Every address, in node order with the families together within each node (G10).
   *
   * Sorted by the LABEL rather than by the identifier the service happens to order by, because
   * the reader is comparing the machines they named, and a v7 uuid's ordering is creation time.
   */
  addresses(): AddressObservation[] {
    return [...this.data.state.addresses].sort(
      (a, b) => a.nodeLabel.localeCompare(b.nodeLabel) || a.family.localeCompare(b.family),
    );
  }

  /** How long is left, in the words somebody would use. The BAND is the service's; this is prose. */
  remaining(o: AddressObservation): string {
    if (!o.notAfter) return t('console.cert.remaining_unknown');
    const days = Math.floor((Date.parse(o.notAfter) - Date.now()) / 86_400_000);
    if (days < 0) return t('console.cert.expired_ago', { n: -days });
    if (days === 0) return t('console.cert.expires_today');
    return t('console.cert.days_left', { n: days });
  }

  /**
   * Our classification of a handshake that did not happen, in our words.
   *
   * Never the transport's error text (G11): it names our source address and our resolver, is
   * written for an operator, and reads as a verdict on the customer's machine when it is a
   * verdict on our attempt.
   */
  failure(o: AddressObservation): string {
    switch (o.outcome) {
      case 'refused':
        return t('console.cert.fail_refused');
      case 'timed-out':
        return t('console.cert.fail_timed_out');
      case 'rejected':
        return t('console.cert.fail_rejected');
      case 'unreadable':
        return t('console.cert.fail_unreadable');
      default:
        return t('console.cert.fail_other');
    }
  }
}

/** Opens the observation. It returns nothing: the fix, where there is one, is a deployment. */
export function openCertificateModal(dialogs: Dialogs, data: CertificateModalData): DialogRef<void> {
  return dialogs.open<CertificateModalComponent, CertificateModalData, void>(CertificateModalComponent, {
    title: t('console.cert.title', { name: data.domain.name }),
    data,
    width: 'var(--dialog-width-md)',
  });
}
