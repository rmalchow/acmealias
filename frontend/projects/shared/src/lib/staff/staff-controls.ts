import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HttpClient, HttpParams, type HttpHeaders } from '@angular/common/http';
import { map, type Observable } from 'rxjs';
import type { OffsetPage } from '../../kit/paging';
import { TranslatePipe, t } from '../../kit/i18n';
import type { SortDir, SortState } from '../../kit/sort';
import type { StaffDomainStateCounts, StaffPeriod } from './staff.models';
import { type CountUnit, count } from './staff-card';

/**
 * `ApiService.rootList` with the response's headers kept: the domains list sends its state counts in
 * `X-State-Counts` beside `X-Total-Count`, so the pills above it cost no second request — and no second
 * recorded staff read (D8).
 */
export function staffListWithHeaders<T>(
  http: HttpClient,
  url: string,
  params: Record<string, string | number | boolean>,
): Observable<OffsetPage<T> & { headers: HttpHeaders }> {
  return http.get<T[]>(url, { params: new HttpParams({ fromObject: params }), observe: 'response' }).pipe(
    map((res) => {
      const items = res.body ?? [];
      const total = Number(res.headers.get('X-Total-Count') ?? items.length);
      return { items, total: Number.isFinite(total) ? total : items.length, headers: res.headers };
    }),
  );
}

/** `X-Unfiltered-Count`: how many rows the list has with no text or state filter; null when absent. */
export function unfilteredCount(headers: HttpHeaders): number | null {
  const v = headers.get('X-Unfiltered-Count');
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A list's subtitle count: "13 domains", or "0 of 13 domains" while a filter narrows it — so an empty
 * filtered list says how much there is to find, and the count follows the filter.
 */
export function countOf(total: number, unfiltered: number | null, filtered: boolean, unit: 'domain'): string {
  if (filtered && unfiltered !== null && unfiltered !== total) {
    // "0 of 13 domains": the noun follows the unfiltered count, as the count line always did.
    return t('shared.count.domain_of', { shown: total, n: unfiltered });
  }
  return count(total, unit);
}

/** `active=5,waiting=5,not-resolving=0,unqueried=1` → counts; null when the header is absent. */
export function parseStateCounts(header: string | null): StaffDomainStateCounts | null {
  if (!header) return null;
  const out: StaffDomainStateCounts = { active: 0, waiting: 0, 'not-resolving': 0, unqueried: 0 };
  for (const part of header.split(',')) {
    const [k, v] = part.split('=');
    if (k in out) out[k as keyof StaffDomainStateCounts] = Number(v) || 0;
  }
  return out;
}

/**
 * <app-staff-period [days]="days()" (daysChange)="setDays($event)" />: the 7/30/90-day choice every
 * staff list with use counts offers. Plain radios, one group per instance (`name` is an attribute, so
 * two lists on one screen do not share a group), no ngModel: the parent owns the value.
 */
@Component({
  selector: 'app-staff-period',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'kit-seg', role: 'radiogroup', '[attr.aria-label]': 'periodLabel' },
  imports: [TranslatePipe],
  template: `
    @for (p of periods; track p) {
      <label><input type="radio" [attr.name]="name" [value]="p" [checked]="days() === p" (change)="daysChange.emit(p)" />{{ 'shared.staff.period_days' | t: { n: p } }}</label>
    }
  `,
})
export class StaffPeriodSeg {
  readonly days = input.required<StaffPeriod>();
  readonly daysChange = output<StaffPeriod>();
  protected readonly periods: StaffPeriod[] = [7, 30, 90];
  readonly periodLabel = t('shared.staff.period');
  protected readonly name = 'days-' + Math.random().toString(36).slice(2, 8);
}

/** One choice of the narrow-screen sort select: a key, its direction, and how it reads. */
export interface SortChoice {
  key: string;
  dir: SortDir;
  /** A message key, or a text shown as it is when no message has that key. */
  label: string;
}

/**
 * <app-staff-sort-select [sort]="sort" [choices]="…" />: the sort, for a stacked table. Stacked (below
 * 37.5rem) a table's header row — where its sort buttons are — is only read out, so the list would have
 * no sort at all; this select takes its place in the toolbar there, and is not drawn on a wider
 * screen. It drives the same SortState, so both ways of sorting agree.
 */
@Component({
  selector: 'app-staff-sort-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <select [attr.aria-label]="sortLabel" [value]="current()" (change)="pick($event)">
      @for (c of choices(); track c.key + c.dir) { <option [value]="c.key + ':' + c.dir" [selected]="current() === c.key + ':' + c.dir">{{ c.label | t }}</option> }
    </select>
  `,
  styleUrl: './staff-controls.css',
})
export class StaffSortSelect {
  readonly sort = input.required<SortState>();
  readonly choices = input.required<SortChoice[]>();
  protected readonly current = computed(() => `${this.sort().key()}:${this.sort().dir()}`);
  protected readonly sortLabel = t('common.sort');

  protected pick(e: Event): void {
    const [key, dir] = (e.target as HTMLSelectElement).value.split(':') as [string, SortDir];
    const s = this.sort();
    if (key === s.key() && dir === s.dir()) return;
    // Arrive at (key, dir) through ONE toggle, so the list reloads once (one recorded read): stand on
    // the key with the other direction, and let toggle flip it and announce the change.
    s.key.set(key);
    s.dir.set(dir === 'asc' ? 'desc' : 'asc');
    s.toggle(key);
  }
}
