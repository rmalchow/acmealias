import { AfterContentInit, ChangeDetectionStrategy, Component, ElementRef, effect, inject, input, signal } from '@angular/core';
import { TranslatePipe } from '../i18n/i18n';

let seq = 0;

/**
 * <app-field label="Slug" hint="Lower case…" [error]="slugError()"><input name="slug" [(ngModel)]="slug" /></app-field>:
 * one form row (design D6). It links the label to the projected control (giving the control an id
 * if it has none), points the control's aria-describedby at the hint and the error, and sets
 * aria-invalid while there is an error. It replaces nz-form-item / nz-form-label / nz-form-control.
 */
@Component({
  selector: 'app-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <label [attr.for]="controlId()">{{ label() }}@if (optional()) { <span class="kit-field-optional">{{ 'common.optional' | t }}</span> }</label>
    <ng-content />
    @if (error()) {
      <p class="kit-field-error" [id]="errorId">{{ error() }}</p>
    } @else if (hint()) {
      <p class="kit-hint kit-field-hint" [id]="hintId">{{ hint() }}</p>
    }
  `,
  styleUrl: './field.css',
})
export class Field implements AfterContentInit {
  readonly label = input.required<string>();
  readonly hint = input<string | null | undefined>('');
  readonly error = input<string | null | undefined>('');
  readonly optional = input(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly base = `app-field-${++seq}`;
  protected readonly controlId = signal(`${this.base}-control`);
  protected readonly hintId = `${this.base}-hint`;
  protected readonly errorId = `${this.base}-error`;
  private readonly control = signal<HTMLElement | null>(null);

  constructor() {
    effect(() => {
      const c = this.control();
      if (!c) return;
      const error = this.error();
      const hint = this.hint();
      if (error) c.setAttribute('aria-invalid', 'true');
      else c.removeAttribute('aria-invalid');
      const by = error ? this.errorId : hint ? this.hintId : null;
      if (by) c.setAttribute('aria-describedby', by);
      else c.removeAttribute('aria-describedby');
    });
  }

  ngAfterContentInit(): void {
    const c = this.host.querySelector<HTMLElement>('input, select, textarea');
    if (!c) return;
    if (c.id) this.controlId.set(c.id);
    else c.id = this.controlId();
    this.control.set(c);
  }
}
