import { ChangeDetectionStrategy, Component, computed, input, signal, type WritableSignal } from '@angular/core';
import { Icon } from '@pico/pico-uikit';
import type { KitSort } from '@pico/pico-uikit';

export type SortDir = 'asc' | 'desc';

/**
 * One server-side sort over a list (staff-activity D10): a key, a direction, and each key's own first
 * direction — a count or a date is most useful largest or newest first, a name A to Z.
 *
 *     readonly sort = new SortState({ use: 'desc', name: 'asc' }, 'use', () => void this.paging.reset());
 *     …this.api.rootList('/domains', { ...this.sort.params(), limit, offset })
 *
 * Choosing the current key again flips it; choosing another starts at that key's first direction.
 * Either way `changed` runs, which is where a list goes back to page one.
 */
export class SortState {
  readonly key: WritableSignal<string>;
  readonly dir: WritableSignal<SortDir>;

  constructor(
    private readonly first: Readonly<Record<string, SortDir>>,
    initial: string,
    private readonly changed: () => void = () => undefined,
  ) {
    this.key = signal(initial);
    this.dir = signal(first[initial] ?? 'asc');
  }

  toggle(key: string): void {
    if (key === this.key()) this.dir.update((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      this.key.set(key);
      this.dir.set(this.first[key] ?? 'asc');
    }
    this.changed();
  }

  /** For `<th [attr.aria-sort]>`: what a screen reader says about the column. */
  aria(key: string): 'ascending' | 'descending' | 'none' {
    if (key !== this.key()) return 'none';
    return this.dir() === 'asc' ? 'ascending' : 'descending';
  }

  params(): { sort: string; dir: SortDir } {
    return { sort: this.key(), dir: this.dir() };
  }

  /** The sort in force, for a `kit-data-list`'s `[sort]` (its head draws the arrow from it). */
  readonly kit = computed<KitSort>(() => ({ key: this.key(), dir: this.dir() }));

  /**
   * A press on a sortable head of a `kit-data-list`. The kit works out the direction the press asks for
   * (the same column flips, another starts ascending); a column that is new starts at its own first
   * direction here, as `toggle` does, so a count still opens largest first.
   */
  fromKit(s: KitSort): void {
    if (s.key === this.key()) this.dir.set(s.dir);
    else {
      this.key.set(s.key);
      this.dir.set(this.first[s.key] ?? 'asc');
    }
    this.changed();
  }
}

/**
 * <th scope="col" [attr.aria-sort]="sort.aria('use')"><app-sort [sort]="sort" key="use">Challenges</app-sort></th>:
 * a sortable column header. Its arrow is always drawn, faint until the column is the sort, so the
 * header does not change width when it becomes one.
 */
@Component({
  selector: 'app-sort',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <button type="button" class="kit-sort" [class.acme-on]="on()" (click)="sort().toggle(key())">
      <span class="kit-clip"><ng-content /></span>
      <kit-icon [name]="on() && sort().dir() === 'asc' ? 'chevron-up' : 'chevron-down'" />
    </button>
  `,
})
export class SortButton {
  readonly sort = input.required<SortState>();
  readonly key = input.required<string>();
  protected readonly on = computed(() => this.sort().key() === this.key());
}
