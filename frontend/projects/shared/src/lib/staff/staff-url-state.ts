import { effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { OffsetPaging } from '../ui/paging';
import type { SortDir, SortState } from '../ui/sort';

/** One piece of a list's state kept in the address: its query parameter, how to read it back, its value now. */
export interface UrlField {
  key: string;
  /** The value now; the default (or null, '', false) leaves the parameter out. */
  value: () => string | number | boolean | null;
  /** Restores the value from the address (called once, before the first load). */
  read: (v: string) => void;
  /** The value that needs no parameter. */
  def?: string | number | boolean | null;
}

/** What bindListToUrl returns: `restore` reads the list's state back from the address. */
export interface UrlBinding {
  restore(): void;
}

/**
 * Keeps a staff list's state — filter text, state, period, sort, page — in the query string, so Back
 * from a drill-down returns to the list as it was left, and a filtered list can be linked.
 *
 *     constructor() {
 *       bindListToUrl([...listFields(this.paging, this.sort, { key: 'use', dir: 'desc' }),
 *                      { key: 'q', value: () => this.q(), read: (v) => this.q.set(v) }]);
 *       void this.paging.load();   // after: the page comes from the address
 *     }
 *
 * Call it in an injection context, before the first load: it reads the parameters at once, then writes
 * every change back with `replaceUrl`, so typing and paging do not each leave a history entry. Only its
 * own keys are written (merged), so a screen's `?tab=` and a list on that tab share one address; a tab
 * link that sets only `tab` drops the previous tab's list state, which is the point — each tab starts
 * as itself.
 *
 * A list on one tab of a drill-down, whose component outlives the tab, passes `when` (its tab is
 * open): it then reads nothing until the screen calls `restore()` as the tab opens, right before its
 * first load, and writes only while `when` holds — so two tabs' lists never fight over `page`.
 */
export function bindListToUrl(fields: UrlField[], when?: () => boolean): UrlBinding {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const restored = signal(false);
  const restore = () => {
    const given = route.snapshot.queryParamMap;
    for (const f of fields) {
      const v = given.get(f.key);
      if (v !== null && v !== '') f.read(v);
    }
    restored.set(true);
  };
  if (!when) restore();
  effect(() => {
    if ((when && !when()) || !restored()) return;
    const want: Record<string, string | null> = {};
    for (const f of fields) {
      const v = f.value();
      want[f.key] = v === null || v === '' || v === false || v === (f.def ?? null) ? null : String(v);
    }
    untracked(() => {
      const now = route.snapshot.queryParamMap;
      if (Object.entries(want).every(([k, v]) => now.get(k) === v)) return;
      void router.navigate([], { relativeTo: route, queryParams: want, queryParamsHandling: 'merge', replaceUrl: true });
    });
  });
  return { restore };
}

/** The fields every paged, sorted list has: `sort`, `dir`, `page`, `size`. */
export function listFields(paging: OffsetPaging<unknown>, sort?: SortState, defaults?: { key: string; dir: SortDir }): UrlField[] {
  const out: UrlField[] = [
    { key: 'page', value: () => paging.page(), read: (v) => paging.page.set(Math.max(1, Number(v) || 1)), def: 1 },
    { key: 'size', value: () => paging.size(), read: (v) => paging.size.set(Number(v) || 25), def: 25 },
  ];
  if (sort && defaults) {
    out.push(
      { key: 'sort', value: () => sort.key(), read: (v) => sort.key.set(v), def: defaults.key },
      // The direction is written whenever it is not the default key's default, so a key with its own
      // first direction still round-trips.
      { key: 'dir', value: () => (sort.key() === defaults.key && sort.dir() === defaults.dir ? null : sort.dir()), read: (v) => sort.dir.set(v === 'asc' ? 'asc' : 'desc') },
    );
  }
  return out;
}
