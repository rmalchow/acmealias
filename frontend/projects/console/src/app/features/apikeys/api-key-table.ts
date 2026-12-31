import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { KeyRestrictions, KeyRestrictionsLike, KeyStatus, KeyStatusLike } from './api-key-cells';
import { EntityChip, roleLabel, t, Tooltip, TranslatePipe } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';

/** The part of an API key a row of the key table reads. Structural, so the kit does not import the models. */
export interface ApiKeyRowLike extends KeyStatusLike, KeyRestrictionsLike {
  id: string;
  identifier: string;
  note: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  roleName?: string | null;
  grants?: { summary?: string }[];
}

/**
 * <app-api-key-table [keys]="ks" (rotate)="…" (revoke)="…" />: the key list, one table for both kinds
 * (a project's keys and the account's system keys), so the two read the same.
 *
 * Revoked keys are history, not inventory: they sit last, collapsed under "Revoked (N)" below the
 * live ones, with no actions (a revoked key has nothing to revoke, and rotating one would mint a new
 * ACTIVE key from a credential somebody turned off). Both tables share one colgroup, so opening the
 * revoked list moves no column.
 */
@Component({
  selector: 'app-api-key-table',
  imports: [DatePipe, NgTemplateOutlet, Icon, KeyRestrictions, KeyStatus, Tooltip, TranslatePipe, DataList, DataCell, EntityChip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <kit-data-list [columns]="columns()" [label]="label()">
      @for (k of live(); track k.id) {
        <ng-container *ngTemplateOutlet="row; context: { $implicit: k }" />
      } @empty {
        <div class="kit-empty">{{ revoked().length ? ('console.keys.no_active' | t) : empty() }}</div>
      }
    </kit-data-list>

    @if (revoked().length) {
      <details class="kit-details acme-revoked">
        <summary>{{ 'console.keys.revoked_summary' | t: { n: revoked().length } }}</summary>
        <kit-data-list [columns]="columns()" [label]="label()">
          @for (k of revoked(); track k.id) {
            <ng-container *ngTemplateOutlet="row; context: { $implicit: k }" />
          }
        </kit-data-list>
      </details>
    }

    <ng-template #row let-k>
      <div class="kit-row kit-data-row" role="row" [class.acme-inactive]="!k.active">
        <!-- The note is what a person recognises a key by; the identifier, the one PUBLIC value a client needs
             (its HTTP Basic username), is the explain line. Never a fragment of the secret. -->
        <kit-data-cell [column]="cols.key">
          <app-chip kind="client" icon="key" [name]="k.note || ('console.keys.no_note' | t)" [explain]="k.identifier" />
        </kit-data-cell>
        @if (showRole()) {
          <kit-data-cell [column]="cols.role">
            @if (k.roleName) {
              <span class="kit-pill acme-role-pill" [appTooltip]="k.roleName">{{ roleLabel(k.roleName) }}</span>
            } @else if (k.grants?.length) {
              <!-- A key made before there were two kinds, holding its own grants. It still works and
                   is shown as it is. -->
              <span class="kit-hint" [appTooltip]="grantSummary(k)">{{ 'console.keys.own_grants' | t }}</span>
            } @else {
              <span class="kit-hint">{{ 'console.keys.none' | t }}</span>
            }
          </kit-data-cell>
        }
        <kit-data-cell [column]="cols.restrictions"><app-key-restrictions [key]="k" /></kit-data-cell>
        <kit-data-cell [column]="cols.status">
          <span><app-key-status [key]="k" /></span>
          <!-- When it was last used, and for a key still in force when it stops. A revoked key says
               when it was revoked: its expiry is moot, and "Never used" is not what it is now. -->
          @if (k.disabledAt) {
            <span class="kit-hint" [appTooltip]="k.lastUsedAt ? ('console.keys.revoked_tip_last_used' | t: { date: (k.disabledAt | date: 'medium') ?? '', last: (k.lastUsedAt | date: 'medium') ?? '' }) : ('console.keys.revoked_tip' | t: { date: (k.disabledAt | date: 'medium') ?? '' })">{{ k.disabledAt | date: 'MMM d' }}</span>
          } @else {
            <span class="kit-hint" [appTooltip]="k.lastUsedAt ? ('console.keys.last_used_tip' | t: { date: (k.lastUsedAt | date: 'medium') ?? '' }) : null">
              {{ k.lastUsedAt ? ('console.keys.used_on' | t: { date: (k.lastUsedAt | date: 'MMM d') ?? '' }) : ('console.keys.never_used' | t) }} · {{ k.expiresAt ? ('console.keys.expires_on' | t: { date: (k.expiresAt | date: 'MMM d, y') ?? '' }) : ('console.keys.expires_never' | t) }}
            </span>
          }
        </kit-data-cell>
        <!-- Icons, with the words in the tooltip and the aria-label. Nothing on a revoked key. -->
        <kit-data-cell [column]="cols.actions" class="acme-row-actions">
          @if (!k.disabledAt) {
            <button type="button" class="kit-btn icon" [disabled]="!canWrite()"
              [appTooltip]="canWrite() ? ('console.keys.rotate' | t) : disabledReason()" [attr.aria-label]="'console.keys.rotate_aria' | t: { identifier: k.identifier }" (click)="rotate.emit(k)">
              <kit-icon name="rotate-cw" />
            </button>
            <button type="button" class="kit-btn icon danger" [disabled]="!canWrite()"
              [appTooltip]="canWrite() ? ('console.keys.revoke' | t) : disabledReason()" [attr.aria-label]="'console.keys.revoke_aria' | t: { identifier: k.identifier }" (click)="revoke.emit(k)">
              <kit-icon name="delete" />
            </button>
          }
        </kit-data-cell>
      </div>
    </ng-template>
  `,
  styleUrl: './api-key-table.css',
})
export class ApiKeyTable {
  readonly keys = input.required<ApiKeyRowLike[]>();
  /** System keys hold a role; project keys do not. */
  readonly showRole = input(false);
  readonly canWrite = input(true);
  /** The tooltip of a disabled action. */
  readonly disabledReason = input('');
  readonly empty = input(t('console.keys.no_keys'));
  /** The table's name for screen readers: the heading of the panel it sits in, already translated. */
  readonly label = input.required<string>();

  readonly rotate = output<ApiKeyRowLike>();
  readonly revoke = output<ApiKeyRowLike>();

  protected readonly roleLabel = roleLabel;
  /** The columns, declared once for the head and every row. The role column is for system keys only. */
  protected readonly cols = {
    key: { key: 'key', label: t('console.keys.col_key'), width: 'minmax(12rem, 1.6fr)' },
    role: { key: 'role', label: t('console.keys.col_role'), width: '10rem' },
    restrictions: { key: 'restrictions', label: t('console.keys.col_restrictions'), width: 'minmax(9rem, 1.1fr)' },
    status: { key: 'status', label: t('console.keys.col_status'), width: '13rem' },
    actions: { key: 'actions', label: '', width: '6.5rem', align: 'end' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = computed<KitColumn[]>(() => {
    const c = this.cols;
    return this.showRole()
      ? [c.key, c.role, c.restrictions, c.status, c.actions]
      : [c.key, c.restrictions, c.status, c.actions];
  });
  /** Active first, then expired; each group keeps the service's order. */
  protected readonly live = computed(() => {
    const ks = this.keys().filter((k) => !k.disabledAt);
    return [...ks.filter((k) => k.active), ...ks.filter((k) => !k.active)];
  });
  protected readonly revoked = computed(() => this.keys().filter((k) => !!k.disabledAt));

  protected grantSummary(k: ApiKeyRowLike): string {
    return (k.grants ?? []).map((g) => g.summary ?? '').filter(Boolean).join('; ');
  }
}
