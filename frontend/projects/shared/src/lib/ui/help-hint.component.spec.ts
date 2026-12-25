import { TestBed } from '@angular/core/testing';
import { HelpHintComponent } from './help-hint.component';

/**
 * jsdom has no Popover API, so the box's showPopover/hidePopover are stood in for: each fires the
 * toggle event the browser would, and :popover-open is answered from a flag.
 */
function withPopover(pop: HTMLElement): void {
  let open = false;
  const fire = (newState: string) => {
    const e = new Event('toggle') as Event & { newState: string };
    e.newState = newState;
    pop.dispatchEvent(e);
  };
  Object.assign(pop, {
    showPopover: () => {
      open = true;
      fire('open');
    },
    hidePopover: () => {
      open = false;
      fire('closed');
    },
  });
  const matches = pop.matches.bind(pop);
  Object.assign(pop, { matches: (sel: string) => (sel === ':popover-open' ? open : matches(sel)) });
}

describe('HelpHintComponent', () => {
  function create() {
    const fixture = TestBed.createComponent(HelpHintComponent);
    fixture.componentRef.setInput('heading', 'CAA');
    fixture.detectChanges();
    const pop = fixture.nativeElement.querySelector('.kit-help-pop') as HTMLElement;
    withPopover(pop);
    document.body.appendChild(fixture.nativeElement);
    return { fixture, pop, trigger: fixture.nativeElement.querySelector('button.acme-hint') as HTMLElement };
  }

  function at(el: HTMLElement, left: number, top: number): void {
    el.getBoundingClientRect = () => ({ left, top, width: 40, height: 20, right: left + 40, bottom: top + 20, x: left, y: top, toJSON: () => ({}) });
  }

  it('opens next to the element it was shown from, not next to its "?"', () => {
    const { fixture, pop, trigger } = create();
    at(trigger, 100, 100);
    const pill = document.createElement('button');
    document.body.appendChild(pill);
    at(pill, 400, 300);
    fixture.componentInstance.show(pill);
    // Below the pill: its top + height + the gap.
    expect(pop.style.top).toBe('326px');
    pop.hidePopover();
    // The "?" itself opens it at the "?" again.
    trigger.click();
    expect(pop.style.top).toBe('126px');
    pill.remove();
    fixture.nativeElement.remove();
  });
});
