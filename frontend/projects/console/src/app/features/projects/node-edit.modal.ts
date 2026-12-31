import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, DIALOG_DATA, DialogRef, Dialogs, Field, LBNode, apiErrorMessage, t, TranslatePipe } from '@picoalias/shared';
/**
 * Editing a node's addresses.
 *
 * Only the addresses: the label is identity — it names the node in the DNS plan an operator has
 * already handed to a customer, and renaming it would silently invalidate that. Changing an
 * address is the opposite: it is the routine act of replacing a machine, and the plan is
 * *supposed* to change with it.
 *
 * Clearing both is refused. A node with no address contributes nothing to the plan, so the A and
 * AAAA records for every domain in the project would quietly lose a target while the node still
 * appears to exist.
 */
@Component({
  selector: 'app-node-edit-modal',
  imports: [FormsModule, Field, TranslatePipe],
  template: `
    <form class="kit-form" (ngSubmit)="save()">
      <app-field label="IPv4">
        <input name="ipv4" class="kit-mono" [(ngModel)]="ipv4" placeholder="203.0.113.10" autocomplete="off" />
      </app-field>
      <!-- The old second paragraph ("records already published keep pointing at the old address")
           is the hint: one line, under the field it is about. -->
      <app-field label="IPv6" [hint]="'console.nodes.address_hint_keep' | t" [error]="error()">
        <input name="ipv6" class="kit-mono" [(ngModel)]="ipv6" [placeholder]="'console.nodes.ipv6_placeholder' | t" autocomplete="off" />
      </app-field>

      <footer class="kit-dialog-foot">
        <button type="button" (click)="ref.close()">{{ 'console.common.cancel' | t }}</button>
        <button class="kit-btn primary" type="submit" [disabled]="!valid() || saving()" [attr.aria-busy]="saving()">
          {{ 'console.common.save' | t }}
        </button>
      </footer>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './node-edit.modal.css',
})
export class NodeEditModalComponent {
  private readonly api = inject(ApiService);
  readonly ref = inject(DialogRef<LBNode>);
  readonly data = inject(DIALOG_DATA) as LBNode;

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  // Signals, so the submit button's [disabled] follows typing at once under OnPush (see the
  // create dialog): a plain field left the first Enter hitting a stale, disabled button.
  readonly ipv4 = signal(this.data.ipv4 ?? '');
  readonly ipv6 = signal(this.data.ipv6 ?? '');

  readonly valid = computed(() => !!(this.ipv4().trim() || this.ipv6().trim()));

  save(): void {
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.api
      .patch<LBNode>(`/nodes/${this.data.id}`, { ipv4: this.ipv4().trim(), ipv6: this.ipv6().trim() })
      .subscribe({
        next: (updated) => this.ref.close(updated),
        error: (err) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(err));
        },
      });
  }
}

export function openNodeEditModal(dialogs: Dialogs, node: LBNode): DialogRef<LBNode> {
  return dialogs.open<NodeEditModalComponent, LBNode, LBNode>(NodeEditModalComponent, {
    title: t('console.nodes.edit_title', { label: node.label }),
    data: node,
    width: 'var(--dialog-width-sm)',
  });
}
