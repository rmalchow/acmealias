import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon } from '@pico/pico-uikit';
import type { IconName } from '@pico/pico-uikit';

/**
 * <app-empty-state icon="projects" title="No projects yet">One line.<button actions …/></app-empty-state>:
 * what a list says when there is nothing in it AND the next step is obvious (an empty account, a new
 * project). An icon, a short title, at most one muted line (the content), and the action that fills
 * the list ([actions]). A list that is empty because a filter matched nothing does not use this: one
 * muted `.kit-empty` line is enough there.
 */
@Component({
  selector: 'app-empty-state',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <kit-icon class="kit-empty-mark" [name]="icon()" />
    <p class="kit-empty-title">{{ title() }}</p>
    <p class="kit-hint kit-empty-line"><ng-content /></p>
    <div class="kit-actions"><ng-content select="[actions]" /></div>
  `,
  styleUrl: './empty-state.css',
})
export class EmptyState {
  readonly icon = input<IconName>('info');
  readonly title = input.required<string>();
}
