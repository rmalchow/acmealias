import { TestBed } from '@angular/core/testing';
import { Sparkline } from './sparkline';

describe('Sparkline', () => {
  function render(inputs: Record<string, unknown>) {
    const f = TestBed.createComponent(Sparkline);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('draws one bar per day with challenges, none for a zero day, scaled to the busiest', () => {
    const el = render({ values: [0, 2, 0, 4], label: '6 in 4 days' });
    const rects = [...el.querySelectorAll('rect')];
    expect(rects.length).toBe(2);
    expect(Number(rects[1].getAttribute('height'))).toBeGreaterThan(Number(rects[0].getAttribute('height')));
    expect(el.querySelector('svg')!.getAttribute('aria-label')).toBe('6 in 4 days');
  });

  it('keeps its size whatever the values, so a table cell does not change', () => {
    const a = render({ values: [0, 0, 0] });
    const b = render({ values: [9, 100, 3] });
    expect(a.style.width).toBe('72px');
    expect(b.style.width).toBe('72px');
    expect(a.style.height).toBe('20px');
  });

  it('gives each bar its own tooltip when labelled', () => {
    const el = render({ values: [1, 0], labels: ['3 Dec · 1', '4 Dec · 0'], fluid: true });
    expect(el.querySelector('rect title')!.textContent).toBe('3 Dec · 1');
    expect(el.classList).toContain('acme-fluid');
  });
});
