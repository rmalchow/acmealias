import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { Icon } from '@pico/pico-uikit';
import { TranslatePipe, t } from '../i18n/i18n';
import { Tooltip } from './tooltip';

/**
 * <app-copy-button [value]="secret" label="Copy secret" />: the icon button beside a `.kit-code`
 * value. It writes the value to the clipboard and shows a check for two seconds. Clipboard access
 * can be denied; the value is on screen to select by hand, so a refusal changes nothing visible.
 */
@Component({
  selector: 'app-copy-button',
  imports: [Icon, Tooltip, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="kit-btn icon" [attr.aria-label]="label()" [appTooltip]="copied() ? ('common.copied' | t) : label()" (click)="copy()">
      <kit-icon [name]="copied() ? 'check' : 'copy'" />
    </button>
  `,
  styleUrl: './copy-button.css',
})
export class CopyButton {
  readonly value = input.required<string>();
  readonly label = input(t('common.copy'));

  protected readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected copy(): void {
    navigator.clipboard?.writeText(this.value()).then(
      () => {
        this.copied.set(true);
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.copied.set(false), 2000);
      },
      () => undefined,
    );
  }
}
