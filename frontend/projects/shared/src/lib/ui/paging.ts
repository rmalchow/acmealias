import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';

/** The page sizes the pager offers. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;

/** One page of a list endpoint: the rows, and the size of the whole filtered set (X-Total-Count). */
export interface OffsetPage<T> {
  items: T[];
  total: number;
}

/**
 * A server-paged list's state (design D5): limit/offset against an endpoint that reports the total in
 * X-Total-Count, which `ApiService.list` already turns into `{ items, total }`. It replaces nz-table's
 * `(nzQueryParams)` wiring:
 *
 *     readonly paging = new OffsetPaging<Project>((limit, offset) =>
 *       this.api.list<Project>('/projects', { limit, offset, ...(this.query ? { q: this.query } : {}) }));
 *     ngOnInit() { void this.paging.load(); }
 *     onFilterChange() { void this.paging.reset(); }   // back to page one
 *
 * An answer that arrives after a newer request was made is dropped, so typing fast in a filter never
 * shows the rows of an older query. Pages count from 1.
 */
export class OffsetPaging<T> {
  readonly items = signal<T[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly size = signal<number>(25);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);

  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.size())));
  readonly hasPrev = computed(() => this.page() > 1);
  readonly hasNext = computed(() => this.page() < this.pages());
  /** "26–50 of 112", or "" for an empty list. */
  readonly range = computed(() => {
    const t = this.total();
    if (t === 0) return '';
    const from = (this.page() - 1) * this.size() + 1;
    return `${from}–${Math.min(t, from + this.items().length - 1)} of ${t}`;
  });

  private seq = 0;

  constructor(
    private readonly fetch: (limit: number, offset: number) => Observable<OffsetPage<T>>,
    size = 25,
  ) {
    this.size.set(size);
  }

  /** Loads the current page again (after a create or a delete, say). */
  async load(): Promise<void> {
    const mine = ++this.seq;
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(this.fetch(this.size(), (this.page() - 1) * this.size()));
      if (mine !== this.seq) return;
      this.items.set(res.items);
      this.total.set(res.total);
      // A delete can leave the current page past the end: step back to the last one there is.
      if (res.items.length === 0 && this.page() > 1 && res.total > 0) {
        this.page.set(this.pages());
        return this.load();
      }
    } catch (err) {
      if (mine === this.seq) this.error.set(err);
    } finally {
      if (mine === this.seq) this.loading.set(false);
    }
  }

  goTo(page: number): Promise<void> {
    this.page.set(Math.min(Math.max(1, page), this.pages()));
    return this.load();
  }
  prev(): Promise<void> {
    return this.goTo(this.page() - 1);
  }
  forward(): Promise<void> {
    return this.goTo(this.page() + 1);
  }

  /** A new page size starts at page one. */
  resize(size: number): Promise<void> {
    this.size.set(size);
    this.page.set(1);
    return this.load();
  }

  /** The filter changed: back to page one. */
  reset(): Promise<void> {
    this.page.set(1);
    return this.load();
  }
}
