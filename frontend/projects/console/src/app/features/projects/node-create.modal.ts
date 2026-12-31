import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, DIALOG_DATA, DialogRef, Dialogs, Field, LBNode, apiErrorMessage, t, TranslatePipe } from '@picoalias/shared';
export interface NodeCreateData {
  projectId: string;
}

/**
 * "Add node", as a dialog.
 *
 * Either address may be blank but not both — a node with no address publishes nothing, and the
 * DNS plan it feeds would silently lose a record. The server enforces it too; checking here means
 * the operator finds out before the round trip, with the fields still in front of them.
 */
@Component({
  selector: 'app-node-create-modal',
  imports: [FormsModule, Field, TranslatePipe],
  template: `
    <form class="kit-form" (ngSubmit)="save()">
      <!-- "Name", as the Nodes table heads the column; the API field is still "label". -->
      <app-field [label]="'console.nodes.name' | t">
        <input name="label" [(ngModel)]="label" required autocomplete="off" [placeholder]="'console.nodes.name_placeholder' | t" />
      </app-field>
      <app-field label="IPv4">
        <input name="ipv4" class="kit-mono" [(ngModel)]="ipv4" placeholder="203.0.113.10" autocomplete="off" />
      </app-field>
      <app-field label="IPv6" [hint]="'console.nodes.address_hint' | t" [error]="error()">
        <input name="ipv6" class="kit-mono" [(ngModel)]="ipv6" [placeholder]="'console.nodes.ipv6_placeholder' | t" autocomplete="off" />
      </app-field>

      <footer class="kit-dialog-foot">
        <button type="button" (click)="ref.close()">{{ 'console.common.cancel' | t }}</button>
        <button class="kit-btn primary" type="submit" [disabled]="!valid() || saving()" [attr.aria-busy]="saving()">
          {{ 'console.nodes.add_node' | t }}
        </button>
      </footer>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './node-create.modal.css',
})
export class NodeCreateModalComponent {
  private readonly api = inject(ApiService);
  readonly ref = inject(DialogRef<LBNode>);
  readonly data = inject(DIALOG_DATA) as NodeCreateData;

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  // Signals, not plain fields: the submit button's [disabled] reads valid(), and under OnPush a
  // plain field changed by typing did not re-render it until the next change-detection pass — so
  // the first Enter after typing hit a still-disabled button and was ignored (review round 2).
  readonly label = signal('');
  readonly ipv4 = signal('');
  readonly ipv6 = signal('');

  readonly valid = computed(() => !!this.label().trim() && !!(this.ipv4().trim() || this.ipv6().trim()));

  save(): void {
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.api
      .post<LBNode>(`/projects/${this.data.projectId}/nodes`, {
        label: this.label().trim(),
        ipv4: this.ipv4().trim(),
        ipv6: this.ipv6().trim(),
      })
      .subscribe({
        next: (created) => this.ref.close(created),
        error: (err) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(err));
        },
      });
  }
}

export function openNodeCreateModal(dialogs: Dialogs, projectId: string): DialogRef<LBNode> {
  return dialogs.open<NodeCreateModalComponent, NodeCreateData, LBNode>(NodeCreateModalComponent, {
    title: t('console.nodes.add_node'),
    data: { projectId },
    width: 'var(--dialog-width-sm)',
  });
}
