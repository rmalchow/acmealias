import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { OffsetPaging, type OffsetPage } from './paging';
import { Pager } from './pager';
import { SortState } from './sort';
import { ago } from './when';

/**
 * "Tables never jump" (staff-activity D11, task 8.5), held as behaviour rather than as a style: the
 * previous rows stay on screen, marked busy, until the next page replaces them; an empty result keeps
 * the header row and the pager's row; the column widths are the <colgroup>'s, whatever the rows hold.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Pager],
  template: `
    <div class="kit-table-scroll" [attr.aria-busy]="paging.loading()">
      <table class="kit-table">
        <colgroup><col /><col /></colgroup>
        <thead><tr><th scope="col">{{ cols[0] }}</th><th scope="col">{{ cols[1] }}</th></tr></thead>
        <tbody>
          @for (r of paging.items(); track r) {
            <tr><td class="kit-clip">{{ r }}</td><td>{{ ok }}</td></tr>
          } @empty {
            <tr><td colspan="2" class="kit-empty">{{ paging.loading() ? '\u00a0' : nothing }}</td></tr>
          }
        </tbody>
      </table>
    </div>
    <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
  `,
})
class Host {
  readonly cols = ['Name', 'State'];
  readonly ok = 'ok';
  readonly nothing = 'Nothing.';
  readonly answers: Subject<OffsetPage<string>>[] = [];
  readonly paging = new OffsetPaging<string>(() => {
    const s = new Subject<OffsetPage<string>>();
    this.answers.push(s);
    return s;
  }, 10);
}

const settle = () => new Promise((r) => setTimeout(r));

describe('Tables keep their shape', () => {
  function answer(host: Host, items: string[], total: number) {
    const s = host.answers.at(-1)!;
    s.next({ items, total });
    s.complete();
  }

  it('keeps the previous rows, marked busy, until the next page arrives', async () => {
    const fixture = TestBed.createComponent(Host);
    const host = fixture.componentInstance;
    void host.paging.load();
    answer(host, ['a', 'b'], 30);
    await settle();
    fixture.detectChanges();

    void host.paging.forward();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.kit-table-scroll')!.getAttribute('aria-busy')).toBe('true');
    expect([...el.querySelectorAll('tbody td.kit-clip')].map((td) => td.textContent)).toEqual(['a', 'b']);

    answer(host, ['c'], 30);
    await settle();
    fixture.detectChanges();
    expect(el.querySelector('.kit-table-scroll')!.getAttribute('aria-busy')).toBe('false');
    expect([...el.querySelectorAll('tbody td.kit-clip')].map((td) => td.textContent)).toEqual(['c']);
  });

  it('keeps the header row and the pager when empty, and the widths across pages', async () => {
    const fixture = TestBed.createComponent(Host);
    const host = fixture.componentInstance;
    void host.paging.load();
    answer(host, [], 0);
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('thead th').length).toBe(2);
    expect(el.querySelector('td.kit-empty')!.textContent).toContain('Nothing.');
    expect(el.querySelector('app-pager')).not.toBeNull();

    const widths = () => [...el.querySelectorAll('col')].map((c) => (c as HTMLElement).style.width);
    const before = widths();
    void host.paging.reset();
    answer(host, ['a-very-long-name-that-would-widen-a-content-sized-column.example.com'], 1);
    await settle();
    fixture.detectChanges();
    expect(widths()).toEqual(before);
  });
});

describe('SortState', () => {
  it('flips the current key and starts another at its own first direction, calling back each time', () => {
    const changed = vi.fn();
    const s = new SortState({ use: 'desc', name: 'asc' }, 'use', changed);
    expect(s.params()).toEqual({ sort: 'use', dir: 'desc' });
    s.toggle('use');
    expect(s.params()).toEqual({ sort: 'use', dir: 'asc' });
    s.toggle('name');
    expect(s.params()).toEqual({ sort: 'name', dir: 'asc' });
    expect(s.aria('name')).toBe('ascending');
    expect(s.aria('use')).toBe('none');
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

describe('ago', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  it('says how long ago, and an absent time as absent', () => {
    expect(ago(null, now)).toBe('—');
    expect(ago('2026-12-09T11:59:30Z', now)).toBe('now');
    expect(ago('2026-12-09T10:00:00Z', now)).toBe('2h ago');
    expect(ago('2026-12-06T12:00:00Z', now)).toBe('3d ago');
  });
});
