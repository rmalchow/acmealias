import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { t, Tooltip, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { ACTIONS, ANY, Grant, OBJECT_TYPES } from './roles.models';

/**
 * Composes the grants a role or a key holds (task 9.3).
 *
 * It offers only what the acting user holds. That is a convenience, not a control: the service
 * refuses a grant the writer does not hold whatever this renders, one grant at a time against a
 * single held grant. Offering less than the service would accept is safe; offering more would
 * produce a form that submits and is refused, which teaches people to distrust the form.
 *
 * The coverage test the service applies is deliberately an under-approximation — it will not
 * assemble two held grants to cover one proposed grant — so this mirrors that by comparing
 * against each held grant separately rather than against their union.
 */
@Component({
  selector: 'app-grant-composer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Icon, Tooltip, TranslatePipe],
  template: `
    <div class="kit-table-scroll">
      <table class="kit-table acme-grant-min-28rem">
        <colgroup>
          <col class="acme-grant-col-14rem" />
          <col />
          <col class="actions-1" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{{ 'console.roles.applies_to' | t }}</th>
            <th scope="col">{{ 'console.roles.col_action' | t }}</th>
            <th scope="col"><span class="acme-visually-hidden">{{ 'console.roles.col_actions' | t }}</span></th>
          </tr>
        </thead>
        <tbody>
          @for (g of grants(); track $index) {
            <tr>
              <!-- The scope in one column: the type and the object on one line, and under it whether it reaches
                   what that object contains (moot for the whole account). -->
              <td class="kit-clip-lines">
                <span [appTooltip]="label(g.type) + (g.objectId ? ' ' + g.objectId : '')">
                  {{ label(g.type) }}
                  @if (g.objectId) { <span class="kit-mono">{{ g.objectId }}</span> } @else if (g.type !== '*') { <span class="kit-hint">{{ 'console.roles.any_object' | t }}</span> }
                </span>
                @if (g.type !== '*') {
                  <span class="kit-hint">{{ g.inheritable ? ('console.roles.inherits' | t) : ('console.roles.only_itself' | t) }}</span>
                }
              </td>
              <td class="kit-clip" [appTooltip]="actionLabel(g.action)">{{ actionLabel(g.action) }}</td>
              <td class="acme-row-actions">
                <button type="button" class="kit-btn icon danger" [attr.aria-label]="'console.roles.remove_grant' | t" [appTooltip]="'console.roles.remove_grant' | t" (click)="remove($index)">
                  <kit-icon name="delete" />
                </button>
              </td>
            </tr>
          } @empty {
            <!-- A role with no grants confers nothing, which is a valid thing to save: it is how a
                 role is parked without deleting it. -->
            <tr><td colspan="3" class="kit-empty">{{ 'console.roles.no_grants' | t }}</td></tr>
          }
        </tbody>
      </table>
    </div>

    <form class="acme-add" (ngSubmit)="add()">
      <select [(ngModel)]="draftType" name="type" [attr.aria-label]="'console.roles.applies_to' | t">
        @for (o of types; track o.value) {
          <option [ngValue]="o.value">{{ o.labelKey | t }}</option>
        }
      </select>
      <input name="objectId" [(ngModel)]="draftObjectId" [placeholder]="'console.roles.object_id_placeholder' | t" [attr.aria-label]="'console.roles.object_id' | t" autocomplete="off" />
      <select [(ngModel)]="draftAction" name="action" [attr.aria-label]="'console.roles.col_action' | t">
        <option [ngValue]="''" disabled>{{ 'console.roles.choose_action' | t }}</option>
        @for (a of offeredActions(); track a.value) {
          <option [ngValue]="a.value">{{ a.labelKey | t }}</option>
        }
      </select>
      <label class="kit-check">
        <input type="checkbox" name="inheritable" [(ngModel)]="draftInheritable" />
        {{ 'console.roles.reaches_contained' | t }}
      </label>
      <button type="submit" [disabled]="!draftType() || !draftAction()">
        <kit-icon name="plus" />
        {{ 'console.roles.add_grant' | t }}
      </button>
    </form>
  `,
  styleUrl: './grant-composer.component.css',
})
export class GrantComposerComponent {
  /** The grants being composed. Two-way, so the parent saves what is on screen. */
  readonly grants = model.required<Grant[]>();

  /**
   * What the acting user holds, so the composer offers no more than that. Empty means "offer
   * everything" — which is right for an unrestricted writer, who holds everything in the account.
   */
  readonly held = input<string[]>([]);

  protected readonly types = OBJECT_TYPES;

  protected readonly draftType = model<string>(ANY);
  protected readonly draftObjectId = model<string>('');
  protected readonly draftAction = model<string>('');
  protected readonly draftInheritable = model<boolean>(true);

  /**
   * The actions on offer: those the writer holds, or all of them for a writer who holds
   * everything. A writer holding a wildcard action is offered the wildcard.
   */
  protected readonly offeredActions = computed(() => {
    const held = this.held();
    if (held.length === 0 || held.includes(ANY)) return ACTIONS;
    return ACTIONS.filter((a) => a.value === ANY || held.includes(a.value));
  });

  protected label(type: string): string {
    const known = OBJECT_TYPES.find((o) => o.value === type);
    return known ? t(known.labelKey) : type;
  }

  protected actionLabel(action: string): string {
    const known = ACTIONS.find((a) => a.value === action);
    return known ? t(known.labelKey) : action;
  }

  protected add(): void {
    const id = this.draftObjectId().trim();
    this.grants.update((gs) => [
      ...gs,
      {
        type: this.draftType(),
        objectId: id === '' ? null : id,
        action: this.draftAction(),
        inheritable: this.draftInheritable(),
      },
    ]);
    this.draftObjectId.set('');
    this.draftAction.set('');
  }

  protected remove(i: number): void {
    this.grants.update((gs) => gs.filter((_, n) => n !== i));
  }
}
