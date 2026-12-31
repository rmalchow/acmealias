import { Component, computed, inject, input, OnChanges, signal, ChangeDetectionStrategy } from '@angular/core';
import { apiErrorMessage, ApiKey, ApiKeyCreated, ApiService, CAN_WRITE_KEYS, Dialogs, HelpHintComponent, LBNode, may, NOT_PERMITTED, Project, Tooltip, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { ApiKeyRowLike, ApiKeyTable } from './api-key-table';
import { openApiKeyCreateModal } from './apikey-create.modal';
import { openApiKeyRevealModal } from './apikey-reveal.modal';
import { revokeKey, rotateKey } from './key-actions';

/**
 * This project's keys.
 *
 * PROJECT keys only, and that is design K8 rather than a filter that happens to be convenient. A
 * project key is bound to this project and is deleted with it; a system key belongs to the account
 * and outlives every project in it. Listing both here would leave somebody asking, later and
 * angrily, why deleting a project revoked their automation — and the answer would be a rule they
 * had no way to see. System keys are in the account's settings, beside roles and members.
 *
 * Creation and the once-only reveal are both modals; the reveal's rule (acknowledge before
 * dismissal) lives in ApiKeyRevealModalComponent, which is also what `rotate` opens — a rotation mints a
 * secret exactly like a creation does, and it must not be dismissible either.
 */
@Component({
  selector: 'app-apikeys-panel',
  imports: [ApiKeyTable, HelpHintComponent, Icon, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div class="kit-bar-start">
          <h2>
            {{ 'console.keys.project_keys_title' | t }}
            <!-- The reference text, out of the way of somebody who came for the rows. The rotation
                 sentence is the load-bearing one: rotating does NOT revoke, and somebody who
                 assumes otherwise leaves a live key they think is dead. -->
            <app-help-hint
              [heading]="'console.keys.project_keys_title' | t"
              [paragraphs]="[
                'console.keys.project_keys_hint' | t,
                'console.keys.help_resolver' | t,
                'console.keys.help_scope' | t,
                'console.keys.help_rotate' | t
              ]"
            />
          </h2>
        </div>
        <div class="kit-bar-end">
          <button type="button" class="kit-btn primary" [disabled]="!canWrite()" [appTooltip]="canWrite() ? null : NOT_PERMITTED" (click)="create()">
            <kit-icon name="plus" /> {{ 'console.keys.new_key' | t }}
          </button>
        </div>
      </header>

      @if (error(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      <app-api-key-table [keys]="keys()" [canWrite]="canWrite()" [disabledReason]="NOT_PERMITTED" [label]="'console.keys.project_keys_title' | t"
        (rotate)="rotate($event)" (revoke)="revoke($event)" />
    </section>
  `,
  styleUrl: './apikeys-panel.component.css',
})
export class ApiKeysPanelComponent implements OnChanges {
  private readonly api = inject(ApiService);
  private readonly dialogs = inject(Dialogs);

  readonly projectId = input.required<string>();
  /** The row this panel belongs to, for the per-object permission answer it carries. */
  readonly project = input<Project | null>(null);
  readonly nodes = input<LBNode[]>([]);

  readonly keys = signal<ApiKey[]>([]);
  readonly error = signal<string | null>(null);

  /**
   * Whether keys may be minted here, answered for THIS project rather than for the
   * caller's role. The panel is handed the row it belongs to, so the answer travels with it.
   */
  readonly canWrite = computed(() => may(this.project(), CAN_WRITE_KEYS));
  protected readonly NOT_PERMITTED = NOT_PERMITTED;

  ngOnChanges(): void {
    this.load();
  }

  private load(): void {
    this.api.get<ApiKey[]>(`/projects/${this.projectId()}/keys`).subscribe({
      next: (ks) => this.keys.set(ks),
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  create(): void {
    openApiKeyCreateModal(this.dialogs, { projectId: this.projectId(), nodes: this.nodes() })
      .closed.then((created) => {
        if (!created) return;
        this.reveal(created);
        this.load();
      });
  }

  rotate(k: ApiKeyRowLike): void {
    rotateKey(this.dialogs, this.api, k).then(
      (changed) => {
        if (changed) this.load();
      },
      (err) => this.error.set(apiErrorMessage(err)),
    );
  }

  revoke(k: ApiKeyRowLike): void {
    revokeKey(this.dialogs, this.api, k).then(
      (changed) => {
        if (changed) this.load();
      },
      (err) => this.error.set(apiErrorMessage(err)),
    );
  }

  private reveal(created: ApiKeyCreated): void {
    openApiKeyRevealModal(this.dialogs, created);
  }
}
