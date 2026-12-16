import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { Toggle } from './toggle';

@Component({
  imports: [Toggle, FormsModule],
  template: `<app-toggle name="on" [(ngModel)]="on">{{ label }}</app-toggle>`,
})
class Host {
  readonly label = 'Observe';
  readonly on = signal(true);
}

describe('Toggle', () => {
  it('is a switch that works with ngModel both ways', async () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    const box: HTMLInputElement = f.nativeElement.querySelector('input');
    expect(box.getAttribute('role')).toBe('switch');
    expect(box.checked).toBe(true);

    box.click();
    expect(f.componentInstance.on()).toBe(false);
    f.detectChanges();
    await f.whenStable();

    f.componentInstance.on.set(true);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(box.checked).toBe(true);
  });
});
