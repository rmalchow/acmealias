import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiKeyCreated, ApiService, DIALOG_DATA, DialogRef, Dialogs, Field, HelpHintComponent, LBNode, TranslatePipe, apiErrorMessage, roleLabel, t } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { Role } from '../roles/roles.models';
import { Toggle } from '@pico/pico-uikit';

export interface ApiKeyCreateData {
  /** The project a project key is bound to. Absent: a system key, which holds a role instead. */
  projectId?: string;
  /**
   * The project's nodes — and this modal now uses them only to SAY what the switch below would
   * permit. It does not copy them anywhere.
   */
  nodes?: LBNode[];
  /** The roles a system key may hold (design K6: a system key holds a role, not grants). */
  roles?: Role[];
}

/**
 * "New project key", as a modal.
 *
 * The key it creates is bound to the project and dies with it, and its authority is that
 * project's challenge answering. There is nothing to compose: the grant grammar is still there
 * for the expert case, and it is not what almost every key is for.
 *
 * THE ADDRESS LIMIT IS A SWITCH, AND THAT IS THE CHANGE. It used to copy the node addresses into
 * the CIDR list, which is the obvious implementation and reintroduces the exact problem the
 * feature exists to remove: the copy is right until somebody adds a node, and then the new node
 * publishes, is refused for its address, and the symptom is a renewal that silently does not
 * happen — surfacing weeks later as an expired certificate nobody connects to the node added
 * last month. On means "only from this project's nodes", resolved when a request arrives.
 *
 * The hand-typed CIDR list stays, for the cases the switch cannot express: a NAT gateway, an
 * egress range, a bastion. It is a different thing from the switch and is not mixed with it.
 *
 * THE SAME DIALOG MAKES A SYSTEM KEY, so the two kinds are made the same way: without a project it
 * asks for a role (required: a key needs one before it can exist) and drops the node switch, which
 * has no project to follow.
 */
@Component({
  selector: 'app-apikey-create-modal',
  imports: [FormsModule, Field, HelpHintComponent, Icon, Toggle, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="kit-form" (ngSubmit)="save()">
      <app-field [label]="'console.keys.field_note' | t">
        <input name="note" [(ngModel)]="note" [placeholder]="'console.keys.note_placeholder' | t" autocomplete="off" />
      </app-field>

      @if (system) {
        <app-field [label]="'console.keys.field_role' | t">
          <select name="roleId" [(ngModel)]="roleId" required>
            <option [ngValue]="null" disabled>{{ 'console.keys.choose_role' | t }}</option>
            @for (r of data.roles ?? []; track r.id) {
              <option [ngValue]="r.id">{{ roleLabel(r.name) }}</option>
            }
          </select>
        </app-field>
      }

      <!-- A short list instead of a typed duration: the service still takes Go durations, and these
           are the ones people pick. -->
      <app-field [label]="'console.keys.field_expires' | t">
        <select name="expiresIn" [(ngModel)]="expiresIn">
          @for (o of expiryOptions; track o.value) {
            <option [ngValue]="o.value">{{ o.labelKey | t }}</option>
          }
        </select>
      </app-field>

      @if (!system) {
      <div>
        @if (nodeAddresses().length) {
          <div class="acme-pin">
            <kit-toggle [checked]="restrictToNodes" (changed)="restrictToNodes = $event">{{ 'console.keys.only_from_nodes' | t }}</kit-toggle>
            <app-help-hint
              [heading]="'console.keys.only_from_nodes' | t"
              [paragraphs]="[
                'console.keys.now_addresses' | t: { addresses: nodeAddresses().join(', ') },
                'console.keys.nodes_follow' | t,
                'console.keys.nodes_nat' | t
              ]"
            />
          </div>
        } @else {
          <!--
            Design K4: the switch is not offered as an inert control here. "Only from my nodes"
            with no nodes means "from nowhere", which is the correct reading and a trap if it is
            only correct — somebody's first act on a new project may well be to make a key before
            adding a node, and they would meet a refusal that reads as a broken key.
          -->
          <p class="kit-hint acme-pin-hint">{{ 'console.keys.add_node_hint' | t }}</p>
        }
      </div>
      }

      <app-field [label]="'console.keys.allowed_networks' | t" [optional]="true">
        @if (networks().length) {
          <div class="acme-chips">
            @for (n of networks(); track n; let i = $index) {
              <span class="kit-pill kit-mono">
                {{ n }}
                <button type="button" class="acme-chip-x" [attr.aria-label]="'console.keys.remove_network' | t: { network: n }" (click)="removeNetwork(i)"><kit-icon name="x" /></button>
              </span>
            }
          </div>
        }
        <div class="acme-cidr-row">
          <input
            name="cidr"
            class="kit-mono"
            [(ngModel)]="cidrInput"
            placeholder="203.0.113.0/24"
            autocomplete="off"
            (keydown.enter)="$event.preventDefault(); addNetworkFromInput()"
          />
          <button type="button" (click)="addNetworkFromInput()">{{ 'console.keys.add' | t }}</button>
          <app-help-hint [heading]="'console.keys.allowed_networks' | t" [paragraphs]="[('console.keys.cidr_help' | t)]" />
        </div>
      </app-field>

      @if (error(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      <footer class="kit-dialog-foot">
        <button type="button" (click)="ref.close()">{{ 'console.common.cancel' | t }}</button>
        <button class="kit-btn primary" type="submit" [disabled]="saving() || (system && !roleId)">{{ 'console.keys.create' | t }}</button>
      </footer>
    </form>
  `,
  styleUrl: './apikey-create.modal.css',
})
export class ApiKeyCreateModalComponent {
  private readonly api = inject(ApiService);
  readonly ref = inject(DialogRef<ApiKeyCreated>);
  readonly data = inject(DIALOG_DATA) as ApiKeyCreateData;

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly networks = signal<string[]>([]);

  /** No project: a system key. */
  readonly system = !this.data.projectId;
  protected readonly roleLabel = roleLabel;
  roleId: string | null = null;

  note = '';
  /** A Go duration as the service takes it; '' is never. */
  expiresIn = '';
  protected readonly expiryOptions = [
    { value: '', labelKey: 'console.keys.expiry_never' },
    { value: '720h', labelKey: 'console.keys.expiry_30' },
    { value: '2160h', labelKey: 'console.keys.expiry_90' },
    { value: '8760h', labelKey: 'console.keys.expiry_year' },
  ];
  cidrInput = '';
  /**
   * The common case, as one boolean sent to the service. Nothing is copied out of `nodes` — that
   * list is read only to say what the switch would permit today.
   */
  restrictToNodes = false;

  /**
   * What the switch permits AT THIS MOMENT, for the sentence under it. Bare addresses rather than
   * /32 and /128, because the switch compares addresses and not prefixes — writing a mask here
   * would suggest a list that could be edited, which is the thing this replaced.
   */
  readonly nodeAddresses = computed(() => {
    const addrs: string[] = [];
    for (const n of this.data.nodes ?? []) {
      if (n.ipv4) addrs.push(n.ipv4);
      if (n.ipv6) addrs.push(n.ipv6);
    }
    return addrs;
  });

  addNetwork(cidr: string): void {
    if (!this.networks().includes(cidr)) this.networks.update((ns) => [...ns, cidr]);
  }

  addNetworkFromInput(): void {
    const v = this.cidrInput.trim();
    if (!v) return;
    this.addNetwork(v);
    this.cidrInput = '';
  }

  removeNetwork(i: number): void {
    this.networks.update((ns) => ns.filter((_, idx) => idx !== i));
  }

  save(): void {
    if (this.saving() || (this.system && !this.roleId)) return;
    this.saving.set(true);
    this.error.set(null);
    const req = this.system
      ? this.api.post<ApiKeyCreated>('/keys', {
          note: this.note,
          roleId: this.roleId,
          expiresIn: this.expiresIn,
          networks: this.networks(),
        })
      : this.api.post<ApiKeyCreated>(`/projects/${this.data.projectId}/keys`, {
          note: this.note,
          expiresIn: this.expiresIn,
          restrictToNodes: this.restrictToNodes,
          networks: this.networks(),
        });
    req
      .subscribe({
        next: (created) => this.ref.close(created),
        error: (err) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(err));
        },
      });
  }
}

export function openApiKeyCreateModal(dialogs: Dialogs, data: ApiKeyCreateData) {
  return dialogs.open<ApiKeyCreateModalComponent, ApiKeyCreateData, ApiKeyCreated>(ApiKeyCreateModalComponent, {
    title: data.projectId ? t('console.keys.new_project') : t('console.keys.new_system'),
    data,
    width: 'var(--dialog-width-sm)',
  });
}
