import { Component, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Menu } from './menu';

@Component({
  imports: [Menu],
  template: `
    <app-menu [label]="menu">
      <span trigger>{{ name }}</span>
      <button role="menuitem">{{ items[0] }}</button>
      <button role="menuitem">{{ items[1] }}</button>
      <button role="menuitem">{{ items[2] }}</button>
    </app-menu>
    <p class="outside">{{ outside }}</p>
  `,
})
class Host {
  readonly menu = 'Account menu';
  readonly name = 'Ada';
  readonly items = ['Profile', 'Theme', 'Sign out'];
  readonly outside = 'elsewhere';
}

@Component({
  imports: [Menu],
  template: `
    <app-menu [label]="menu">
      <span trigger>{{ name }}</span>
      <button role="menuitem">{{ items[0] }}</button>
      <div class="kit-seg"><button role="menuitemradio" aria-checked="true">{{ themes[0] }}</button><button role="menuitemradio" aria-checked="false">{{ themes[1] }}</button></div>
    </app-menu>
  `,
})
class RadioHost {
  readonly menu = 'User menu';
  readonly name = 'Ada';
  readonly items = ['Profile'];
  readonly themes = ['System', 'Dark'];
}

describe('Menu', () => {
  async function setup(host: Type<object> = Host) {
    const f = TestBed.createComponent(host);
    document.body.append(f.nativeElement);
    f.detectChanges();
    await f.whenStable();
    const trigger: HTMLButtonElement = f.nativeElement.querySelector('.kit-menu-trigger');
    const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const items = () => [...f.nativeElement.querySelectorAll('[role=menuitem]')] as HTMLElement[];
    const settle = async () => {
      f.detectChanges();
      await f.whenStable();
    };
    return { f, trigger, key, items, settle };
  }

  it('opens on ArrowDown with the first item focused, and moves with the arrows, Home and End', async () => {
    const { trigger, key, items, settle } = await setup();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.focus();
    key(trigger, 'ArrowDown');
    await settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.textContent).toBe('Profile');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('Theme');
    key(document.activeElement!, 'ArrowUp');
    key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement?.textContent).toBe('Sign out');
    key(document.activeElement!, 'Home');
    expect(document.activeElement?.textContent).toBe('Profile');
    key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(items()[2]);
  });

  it('closes on Escape and gives the focus back to the trigger', async () => {
    const { trigger, key, settle, f } = await setup();
    trigger.focus();
    key(trigger, 'ArrowDown');
    await settle();
    key(document.activeElement!, 'Escape');
    await settle();
    expect(f.nativeElement.querySelector('[role=menu]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on a click outside, and when an item is chosen', async () => {
    const { trigger, settle, f, items } = await setup();
    trigger.click();
    await settle();
    f.nativeElement.querySelector('.outside').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(f.nativeElement.querySelector('[role=menu]')).toBeNull();

    trigger.click();
    await settle();
    items()[1].click();
    await settle();
    expect(f.nativeElement.querySelector('[role=menu]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('steps through radio items too, and stays open when one is picked', async () => {
    const { f, trigger, key, settle } = await setup(RadioHost);
    trigger.focus();
    key(trigger, 'ArrowDown');
    await settle();
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('System');
    (document.activeElement as HTMLElement).click();
    await settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(f.nativeElement.querySelector('[role=menu]')).not.toBeNull();
  });
});
