import { ChangeDetectionStrategy, Component, forwardRef, input, model, output, signal } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * <app-toggle [(ngModel)]="enabled" name="enabled">Observe certificates</app-toggle>, or
 * <app-toggle [checked]="on" (changed)="set($event)">: a boolean setting as a switch (design D6). A
 * native checkbox with role="switch" under the look, so keyboard, form and screen reader work as
 * usual. It is a ControlValueAccessor, so the screens' template-driven forms keep `[(ngModel)]`;
 * `label` names it when no text is projected. The idp's Toggle plus the accessor.
 */
@Component({
  selector: 'app-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => Toggle), multi: true }],
  template: `
    <label>
      <input type="checkbox" role="switch" [checked]="checked()" [disabled]="isDisabled()"
        [attr.aria-label]="label() || null" (change)="flip($any($event.target).checked)" (blur)="touched()" />
      <span class="acme-track" aria-hidden="true"></span>
      <span class="acme-text"><ng-content /></span>
    </label>
  `,
  styleUrl: './toggle.css',
})
export class Toggle implements ControlValueAccessor {
  readonly checked = model(false);
  readonly disabled = input(false);
  readonly label = input('');
  /** Fires on a change by the user, with the new value. */
  readonly changed = output<boolean>();

  private readonly formDisabled = signal(false);
  protected readonly isDisabled = () => this.disabled() || this.formDisabled();
  private onChange: (v: boolean) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  protected flip(v: boolean): void {
    this.checked.set(v);
    this.onChange(v);
    this.changed.emit(v);
  }

  protected touched(): void {
    this.onTouched();
  }

  writeValue(v: unknown): void {
    this.checked.set(!!v);
  }
  registerOnChange(fn: (v: boolean) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.formDisabled.set(d);
  }
}
