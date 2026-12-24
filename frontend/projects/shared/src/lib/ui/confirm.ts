import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject } from '@angular/core';
import { DIALOG_DATA, DialogRef, Dialogs } from './dialog';
import { TranslatePipe } from '../i18n/i18n';

export interface ConfirmOptions {
  title: string;
  /** Names the object and states the consequence: "example.org stops resolving." */
  message: string;
  /** Label of the button that goes through with it. Name the ACT — "Delete", not "OK". */
  okText?: string;
  /** Destructive actions get the danger look, and the focus starts on Cancel. */
  danger?: boolean;
  /** A machine name for the object (a key's identifier), shown muted under the message. */
  detail?: string;
}

@Component({
  selector: 'app-confirm',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <p class="kit-confirm-message">{{ o.message }}</p>
    @if (o.detail) {
      <p class="kit-mono kit-hint kit-confirm-detail">{{ o.detail }}</p>
    }
    <footer class="kit-dialog-foot">
      <button type="button" class="cancel" (click)="ref.close(false)">{{ 'common.cancel' | t }}</button>
      <button type="button" class="kit-btn primary ok" [class.danger]="o.danger" (click)="ref.close(true)">
        {{ o.okText ?? ('common.confirm' | t) }}
      </button>
    </footer>
  `,
  styleUrl: './confirm.css',
})
export class ConfirmDialog {
  protected readonly o = inject(DIALOG_DATA) as ConfirmOptions;
  protected readonly ref = inject(DialogRef<boolean>);

  constructor() {
    // The focus starts on the safe answer when the act destroys something, else on the act.
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => host.querySelector<HTMLButtonElement>(this.o.danger ? '.cancel' : '.ok')?.focus());
  }
}

/**
 * The one confirmation prompt in the consoles, replacing `window.confirm`, which a browser lets the user
 * suppress per origin: a person who once ticked "don't show these again" would delete on the first
 * click. Resolves true only for the act's own button; Cancel, Escape, the × and the backdrop all
 * resolve false.
 */
export function confirm(dialogs: Dialogs, o: ConfirmOptions): Promise<boolean> {
  return dialogs
    .open<ConfirmDialog, ConfirmOptions, boolean>(ConfirmDialog, { title: o.title, data: o, width: '28rem' })
    .closed.then((r) => r === true);
}
