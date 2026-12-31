import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, DIALOG_DATA, DialogRef, Dialogs, Domain, Field, apiErrorMessage, coveredByWildcard, domainNameProblem, t, TranslatePipe } from '@picoalias/shared';
import { Toggle } from '@pico/pico-uikit';

export interface DomainSettingsData {
  domain: Domain;
}

/**
 * The observation switch, in its own dialog because `domain-editor.component.ts` is create-only
 * (design G-corrected 9.1) and a switch that can only be set at creation is a switch nobody can
 * turn on for a domain they already have — which, five minutes after "Add domain" closes, is
 * every domain.
 *
 * Template-driven with a `clientProblem()` getter, matching the create dialog: there is no
 * reactive form anywhere in this feature, and introducing one for two fields is a second idiom
 * for nothing.
 */
@Component({
  selector: 'app-domain-settings-modal',
  imports: [FormsModule, Field, Toggle, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="kit-form" (ngSubmit)="submit()">
      <div>
        <kit-toggle [checked]="observeTls" (changed)="observeTls = $event">{{ 'console.domains.observe_tls' | t }}</kit-toggle>
        <p class="kit-hint acme-toggle-hint">{{ 'console.domains.observe_tls_hint' | t }}</p>
      </div>

      @if (isWildcard() && observeTls) {
        <app-field [label]="'console.domains.tls_host' | t" [hint]="'console.domains.tls_host_hint' | t" [error]="clientProblem()">
          <input
            [(ngModel)]="tlsTestHost"
            name="tlsTestHost"
            [placeholder]="'console.domains.tls_host_placeholder' | t: { host: stripStar(data.domain.name) }"
            autocomplete="off"
            required
          />
        </app-field>
      }

      @if (serverError(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      <footer class="kit-dialog-foot">
        <button type="button" (click)="ref.close()">{{ 'console.common.cancel' | t }}</button>
        <button class="kit-btn primary" type="submit" [disabled]="saving() || !!clientProblem()">
          {{ saving() ? ('console.domains.saving' | t) : ('console.domains.save' | t) }}
        </button>
      </footer>
    </form>
  `,
  styleUrl: './domain-settings.modal.css',
})
export class DomainSettingsModalComponent {
  private readonly api = inject(ApiService);
  readonly ref = inject(DialogRef<Domain>);
  readonly data = inject(DIALOG_DATA) as DomainSettingsData;

  readonly saving = signal(false);
  readonly serverError = signal<string | null>(null);

  /** Seeded from what is actually stored — never a guess (G8, task 2.4). */
  observeTls = this.data.domain.observeTls;
  tlsTestHost = this.data.domain.tlsTestHost ?? '';

  readonly isWildcard = computed(() => this.data.domain.name.startsWith('*.'));

  stripStar(name: string): string {
    return name.startsWith('*.') ? name.slice(2) : name;
  }

  /**
   * Only asks anything of the hostname field on a wildcard with the switch on — a plain domain
   * is observed as itself, and the switch off has nothing left to validate (9.3: the field is
   * kept, not read, once the switch is off).
   *
   * This is a courtesy check only. `coveredByWildcard` mirrors `dnsname.Covers` (2.3), but the
   * service re-runs the same rule and its refusal — not a second client-side matcher — is what a
   * customer sees if the two ever disagree.
   */
  clientProblem(): string | null {
    if (!this.isWildcard() || !this.observeTls) return null;
    const host = this.tlsTestHost.trim();
    if (!host) return t('console.domains.tls_host_required');
    const syntax = domainNameProblem(host);
    if (syntax) return syntax;
    if (!coveredByWildcard(this.data.domain.name, host)) {
      return t('console.domains.tls_host_not_covered', { host, name: this.data.domain.name });
    }
    return null;
  }

  submit(): void {
    if (this.saving() || this.clientProblem()) return;
    this.saving.set(true);
    this.serverError.set(null);
    // Turning the switch off leaves the stored hostname alone (A/2.5, task 9.3): omitting the
    // field is how the API spells "do not touch it", so the field is sent only while it is the
    // thing in force.
    const body: { observeTls: boolean; tlsTestHost?: string } = { observeTls: this.observeTls };
    if (this.isWildcard() && this.observeTls) body.tlsTestHost = this.tlsTestHost.trim();
    this.api.patch<Domain>(`/domains/${this.data.domain.id}`, body).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.ref.close(updated);
      },
      error: (err) => {
        this.saving.set(false);
        this.serverError.set(apiErrorMessage(err));
      },
    });
  }
}

/** Opens it; `closed` resolves to the updated domain, or undefined if nothing was saved. */
export function openDomainSettings(dialogs: Dialogs, domain: Domain) {
  return dialogs.open<DomainSettingsModalComponent, DomainSettingsData, Domain>(DomainSettingsModalComponent, {
    title: t('console.domains.observe_title', { name: domain.name }),
    data: { domain },
    width: 'var(--dialog-width-sm)',
  });
}
