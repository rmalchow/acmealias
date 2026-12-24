import { Subject, of } from 'rxjs';
import { OffsetPaging, type OffsetPage } from './paging';

describe('OffsetPaging', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

  it('asks for limit and offset and reads the total', async () => {
    const fetch = vi.fn((limit: number, offset: number) => of({ items: rows(Math.min(limit, 60 - offset)), total: 60 }));
    const p = new OffsetPaging<number>(fetch, 25);
    await p.load();
    expect(fetch).toHaveBeenLastCalledWith(25, 0);
    expect(p.pages()).toBe(3);
    expect(p.range()).toBe('1–25 of 60');
    await p.goTo(3);
    expect(fetch).toHaveBeenLastCalledWith(25, 50);
    expect(p.range()).toBe('51–60 of 60');
    expect(p.hasNext()).toBe(false);
  });

  it('goes back to page one on reset and on resize', async () => {
    const fetch = vi.fn(() => of({ items: rows(10), total: 100 }));
    const p = new OffsetPaging<number>(fetch, 10);
    await p.load();
    await p.goTo(4);
    await p.reset();
    expect(p.page()).toBe(1);
    await p.goTo(4);
    await p.resize(50);
    expect(fetch).toHaveBeenLastCalledWith(50, 0);
  });

  it('drops an answer that arrives after a newer request', async () => {
    const first = new Subject<OffsetPage<string>>();
    const second = new Subject<OffsetPage<string>>();
    const queue = [first, second];
    const p = new OffsetPaging<string>(() => queue.shift()!, 25);
    const a = p.load();
    const b = p.load();
    second.next({ items: ['new'], total: 1 });
    second.complete();
    await b;
    first.next({ items: ['old'], total: 1 });
    first.complete();
    await a;
    expect(p.items()).toEqual(['new']);
  });

  it('steps back when a delete empties the last page', async () => {
    let total = 26;
    const p = new OffsetPaging<number>((limit, offset) => of({ items: rows(Math.max(0, Math.min(limit, total - offset))), total }), 25);
    await p.goTo(2);
    total = 25;
    await p.load();
    expect(p.page()).toBe(1);
    expect(p.items().length).toBe(25);
  });
});
