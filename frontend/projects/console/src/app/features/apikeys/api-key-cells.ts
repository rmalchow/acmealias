import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { t, Tooltip, TranslatePipe } from '@picoalias/shared';

/** The part of an API key the status pill reads. Structural, so the kit does not import the models. */
export interface KeyStatusLike {
  disabledAt: string | null;
  active: boolean;
}

/**
 * <app-key-status [key]="k" />: a key's state as a tone pill. Revoked wins over expired: a revoked
 * key is one somebody turned off, which matters more than that its date has also passed. Revoked is
 * neutral, not an alarm: it was done on purpose, and there is nothing left to fix.
 */
@Component({
  selector: 'app-key-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="kit-pill" [class.ok]="state() === 'active'">{{ label() }}</span>`,
})
export class KeyStatus {
  readonly key = input.required<KeyStatusLike>();
  protected readonly state = computed(() => {
    const k = this.key();
    return k.disabledAt ? 'revoked' : k.active ? 'active' : 'expired';
  });
  protected readonly label = computed(() => {
    const s = this.state();
    return s === 'revoked' ? t('console.keys.state_revoked') : s === 'active' ? t('console.keys.state_active') : t('console.keys.state_expired');
  });
}

/** The part of an API key the restrictions cell reads. */
export interface KeyRestrictionsLike {
  restrictToNodes?: boolean;
  networks: string[];
  lastRefusedIp?: string | null;
  lastRefusedAt?: string | null;
}

/**
 * <app-key-restrictions [key]="k" />: where a key may be used from, as small neutral pills ("Nodes"
 * for the project-nodes switch, one per CIDR), or "Any address".
 *
 * The address we last REFUSED is shown under them when there is one. Behind NAT or an egress gateway
 * it is not the address configured on the node, and without it the operator has a key that looks
 * correctly configured and refuses everything (design K5). A key never refused says nothing.
 */
@Component({
  selector: 'app-key-restrictions',
  imports: [DatePipe, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="acme-pills">
      @if (key().restrictToNodes) {
        <span class="kit-pill" [appTooltip]="'console.keys.restrict_nodes_tip' | t">{{ 'console.keys.restrict_nodes' | t }}</span>
      }
      @for (n of key().networks; track n) {
        <span class="kit-pill kit-mono">{{ n }}</span>
      }
      @if (!key().restrictToNodes && !key().networks.length) {
        <span class="kit-hint">{{ 'console.keys.any_address' | t }}</span>
      }
    </span>
    @if (key().lastRefusedIp) {
      <span class="acme-refused" [appTooltip]="'console.keys.refused_tip' | t">
        {{ 'console.keys.refused_from' | t }} <span class="kit-mono">{{ key().lastRefusedIp }}</span>
        @if (key().lastRefusedAt) {
          · {{ key().lastRefusedAt | date: 'medium' }}
        }
      </span>
    }
  `,
  styleUrl: './api-key-cells.css',
})
export class KeyRestrictions {
  readonly key = input.required<KeyRestrictionsLike>();
}
