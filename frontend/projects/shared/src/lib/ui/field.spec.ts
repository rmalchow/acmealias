import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Field } from './field';

@Component({
  imports: [Field],
  template: `<app-field label="Slug" hint="Lower case" [error]="error()"><input name="slug" /></app-field>`,
})
class Host {
  readonly error = signal<string | null>(null);
}

describe('Field', () => {
  it('links the label to the control and describes it with the hint, then the error', async () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    await f.whenStable();
    const label: HTMLLabelElement = f.nativeElement.querySelector('label');
    const input: HTMLInputElement = f.nativeElement.querySelector('input');
    expect(input.id).not.toBe('');
    expect(label.htmlFor).toBe(input.id);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('Lower case');
    expect(input.hasAttribute('aria-invalid')).toBe(false);

    f.componentInstance.error.set('That slug is taken.');
    f.detectChanges();
    await f.whenStable();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('That slug is taken.');
  });
});
