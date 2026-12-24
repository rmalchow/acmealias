import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Tooltip } from './tooltip';

@Component({
  imports: [Tooltip],
  template: `<button appTooltip="{{ tip }}" [attr.aria-label]="verb">{{ glyph }}</button>`,
})
class Host {
  readonly tip = 'Delete example.org';
  readonly verb = 'Delete';
  readonly glyph = 'x';
}

@Component({
  imports: [Tooltip],
  template: `<span class="kit-clip" [appTooltip]="host">{{ host }}</span><span class="pill" [appTooltip]="scope">{{ perm }}</span>`,
})
class Clipped {
  readonly host = 'shop.example.org';
  readonly scope = 'Can read domains';
  readonly perm = 'domains:read';
}

/** Gives an element a layout jsdom does not compute. */
function size(el: HTMLElement, scrollWidth: number, clientWidth: number): void {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
}

const tipOf = (el: Element) => document.getElementById(el.getAttribute('aria-describedby')!)!;

describe('Tooltip', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('links its text through aria-describedby before it is ever shown', async () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const b: HTMLButtonElement = f.nativeElement.querySelector('button');
    const tip = document.getElementById(b.getAttribute('aria-describedby')!)!;
    expect(tip.textContent).toBe('Delete example.org');
    expect(tip.getAttribute('role')).toBe('tooltip');
    expect(tip.hidden).toBe(true);
  });

  it('shows on keyboard focus after the delay, and hides on Escape', () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const b: HTMLButtonElement = f.nativeElement.querySelector('button');
    const tip = document.getElementById(b.getAttribute('aria-describedby')!)!;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    b.focus();
    vi.advanceTimersByTime(299);
    expect(tip.hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tip.hidden).toBe(false);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tip.hidden).toBe(true);
  });

  it('stays hidden on focus a script moves, with no focus key pressed just before', () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const b: HTMLButtonElement = f.nativeElement.querySelector('button');
    vi.advanceTimersByTime(5000);
    b.focus();
    vi.advanceTimersByTime(400);
    expect(tipOf(b).hidden).toBe(true);
  });

  it('repeats a clipped text only when it is actually cut off', () => {
    const f = TestBed.createComponent(Clipped);
    f.detectChanges();
    const clip: HTMLElement = f.nativeElement.querySelector('.kit-clip');
    size(clip, 120, 120);
    clip.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(300);
    expect(tipOf(clip).hidden).toBe(true);

    size(clip, 180, 120);
    clip.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(300);
    expect(tipOf(clip).hidden).toBe(false);
  });

  it('always shows a text that says more than the host', () => {
    const f = TestBed.createComponent(Clipped);
    f.detectChanges();
    const pill: HTMLElement = f.nativeElement.querySelector('.pill');
    pill.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(300);
    expect(tipOf(pill).hidden).toBe(false);
  });

  it('removes its element when the host goes', () => {
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    const id = f.nativeElement.querySelector('button').getAttribute('aria-describedby');
    f.destroy();
    expect(document.getElementById(id)).toBeNull();
  });
});
