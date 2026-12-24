import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { Pager } from './pager';
import { OffsetPaging } from './paging';
import { provideLocale } from '../i18n/i18n';
import { KIT_MESSAGES } from '../i18n/messages.generated';

describe('Pager', () => {
  beforeAll(() => void provideLocale(KIT_MESSAGES));

  function render(total: number) {
    const paging = new OffsetPaging<number>(() => of({ items: total ? [1] : [], total }), 10);
    const f = TestBed.createComponent(Pager);
    f.componentRef.setInput('paging', paging);
    return { f, paging };
  }

  it('hides on an empty list but keeps its place', async () => {
    const { f, paging } = render(0);
    await paging.load();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.classList).toContain('kit-pager-empty');
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps previous, the page and next together in one group', async () => {
    const { f, paging } = render(35);
    await paging.load();
    f.detectChanges();
    const nav = (f.nativeElement as HTMLElement).querySelector('.kit-pager-nav')!;
    expect([...nav.children].map((c) => c.getAttribute('aria-label') ?? c.textContent?.trim())).toEqual(['Previous page', 'Page 1 of 4', 'Next page']);
  });

  it('brings the card back into view when paging with its top scrolled away', async () => {
    const card = document.createElement('section');
    card.className = 'kit-card';
    document.body.appendChild(card);
    const { f, paging } = render(35);
    card.appendChild(f.nativeElement);
    await paging.load();
    f.detectChanges();
    card.getBoundingClientRect = () => ({ top: -400 }) as DOMRect;
    card.scrollIntoView = vi.fn();
    (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click();
    expect(card.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(paging.page()).toBe(2);
    card.remove();
  });
});
