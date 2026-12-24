import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { KeyRestrictions, KeyRestrictionsLike, KeyStatus, KeyStatusLike } from './api-key-cells';
import { roleLabel, t, Tooltip, TranslatePipe } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';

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
  imports: [DatePipe, NgTemplateOutlet, Icon, KeyRestrictions, KeyStatus, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #cols>
      <colgroup>
        <col />
        @if (showRole()) {
          <col class="key-role" />
        }
        <col class="key-restrictions" />
        <col class="key-status" />
        <col class="actions" />
      </colgroup>
    </ng-template>

    <ng-template #head>
      <thead>
        <tr>
          <th scope="col">{{ 'console.keys.col_key' | t }}</th>
          @if (showRole()) {
            <th scope="col">{{ 'console.keys.col_role' | t }}</th>
          }
          <th scope="col">{{ 'console.keys.col_restrictions' | t }}</th>
          <th scope="col">{{ 'console.keys.col_status' | t }}</th>
          <th scope="col"><span class="visually-hidden">{{ 'console.keys.col_actions' | t }}</span></th>
        </tr>
      </thead>
    </ng-template>

    <ng-template #row let-k>
      <tr [class.inactive]="!k.active">
        <!-- The identifier, the one PUBLIC value a client needs (its HTTP Basic username); never a
             fragment of the secret. The note is what a person recognises a key by. -->
        <td class="kit-clip">
          <span [appTooltip]="k.note">{{ k.note || ('console.keys.no_note' | t) }}</span>
          <span class="kit-mono kit-hint" [appTooltip]="k.identifier">{{ k.identifier }}</span>
        </td>
        @if (showRole()) {
          <td [attr.data-label]="'console.keys.col_role' | t">
            @if (k.roleName) {
              <span class="kit-pill role-pill" [appTooltip]="k.roleName">{{ roleLabel(k.roleName) }}</span>
            } @else if (k.grants?.length) {
              <!-- A key made before there were two kinds, holding its own grants. It still works and
                   is shown as it is. -->
              <span class="kit-hint" [appTooltip]="grantSummary(k)">{{ 'console.keys.own_grants' | t }}</span>
            } @else {
              <span class="kit-hint">{{ 'console.keys.none' | t }}</span>
            }
          </td>
        }
        <td [attr.data-label]="'console.keys.col_restrictions' | t"><app-key-restrictions [key]="k" /></td>
        <td [attr.data-label]="'console.keys.col_status' | t">
          <span class="kit-clip-lines">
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
          </span>
        </td>
        <!-- Icons, with the words in the tooltip and the aria-label. Nothing on a revoked key. -->
        <td class="row-actions">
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
        </td>
      </tr>
    </ng-template>

    <div class="kit-table-scroll">
      <table class="kit-table kit-table-stack stack-actions-top" [class.with-role]="showRole()">
        <ng-container *ngTemplateOutlet="cols" />
        <ng-container *ngTemplateOutlet="head" />
        <tbody>
          @for (k of live(); track k.id) {
            <ng-container *ngTemplateOutlet="row; context: { $implicit: k }" />
          } @empty {
            <tr><td class="kit-empty" [attr.colspan]="colCount()">{{ revoked().length ? ('console.keys.no_active' | t) : empty() }}</td></tr>
          }
        </tbody>
      </table>
    </div>

    @if (revoked().length) {
      <details class="kit-details revoked">
        <summary>{{ 'console.keys.revoked_summary' | t: { n: revoked().length } }}</summary>
        <div class="kit-table-scroll">
          <table class="kit-table kit-table-stack stack-actions-top" [class.with-role]="showRole()">
            <ng-container *ngTemplateOutlet="cols" />
            <ng-container *ngTemplateOutlet="head" />
            <tbody>
              @for (k of revoked(); track k.id) {
                <ng-container *ngTemplateOutlet="row; context: { $implicit: k }" />
              }
            </tbody>
          </table>
        </div>
      </details>
    }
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

  readonly rotate = output<ApiKeyRowLike>();
  readonly revoke = output<ApiKeyRowLike>();

  protected readonly roleLabel = roleLabel;
  protected readonly colCount = computed(() => (this.showRole() ? 5 : 4));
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
