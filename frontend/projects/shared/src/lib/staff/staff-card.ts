import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Sparkline } from '../../kit/sparkline';
import { Tooltip } from '../../kit/tooltip';
import { t } from '../../kit/i18n';

/*
 * Narrow screens (staff-activity, "Narrow screens"): a staff table stacked below 37.5rem would be a
 * grid of label/value lines, five or six per row — a staff log of 25 entries 4,500 px tall. Instead
 * every staff list's row becomes a compact card of two or three lines, and the pattern is one:
 *
 *     <td>                                    the row's first cell holds both layouts
 *       …the wide cell's own content, each element .wide-only…
 *       <div class="m-only stack-card">
 *         <span class="line">name, pills <span class="end">a state pill</span></span>
 *         <span class="sub">where it lives</span>
 *         <span class="sub">{{ dots(count(3, 'account'), …) }}</span>
 *       </div>
 *     </td>
 *     <td class="wide-only">…</td>            every other cell
 *
 * The classes are global (lib/staff/staff-cards.css, loaded by the staff console's styles.css), so each
 * screen writes its lines and none restyles them. Each layout shows only its own, so a screen reader
 * meets only the visible one. The words below make the lines.
 */

/** The counted nouns a staff list says: "12 domains", "1 domain" (shared.count.* in i18n/en/app/shared.json). */
export type CountUnit = 'account' | 'challenge' | 'change' | 'domain';

const COUNTED: Record<CountUnit, string> = {
  account: 'shared.count.account',
  challenge: 'shared.count.challenge',
  change: 'shared.count.change',
  domain: 'shared.count.domain',
};

/** The plural noun of a unit, for a sentence that has no number of its own ("No challenges in 30 days"). */
const NOUNS: Record<CountUnit, string> = {
  account: 'shared.noun.accounts',
  challenge: 'shared.noun.challenges',
  change: 'shared.noun.changes',
  domain: 'shared.noun.domains',
};

/** "12 domains", "1 domain": the number is formatted in the app's language by the message runtime. */
export function count(n: number, unit: CountUnit): string {
  return t(COUNTED[unit], { n });
}

/** The plural noun alone, for a sentence that already has its number. */
export function nounOf(unit: CountUnit): string {
  return t(NOUNS[unit]);
}

/** The parts that are there, joined by " · ". */
export function dots(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(' · ');
}

/** "+3" / "−2" against the previous period, or "" when there is nothing to compare. */
export function trendOf(n: number, previous: number | null | undefined): string {
  const delta = n - (previous ?? 0);
  if (delta === 0 || (n === 0 && !previous)) return '';
  return delta > 0 ? `+${delta}` : `−${-delta}`;
}

/**
 * <app-staff-use-cell [daily]="d.use.daily" [n]="d.use.challenges" [previous]="d.use.previous"
 * [days]="30" unit="challenge">second line</app-staff-use-cell>: the "how often" cell every staff list
 * has — a bar per day of the period, the count, the change against the period before — with a second
 * line the list fills (queries, a warn pill). Zero is not data: a row with none in the period shows a
 * muted "—", so the rows that were used are the only ones with figures. Fixed size, so the column
 * never moves with the data.
 */
@Component({
  selector: 'app-staff-use-cell',
  imports: [Sparkline, Tooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'cell' },
  template: `
    @if (n()) {
      <span class="line" [appTooltip]="hint()" [appTooltipTruncated]="false">
        <app-sparkline [values]="daily()" [label]="hint()" />
        <span class="count">{{ n() }}</span>
        <span class="kit-hint delta">{{ delta() }}</span>
      </span>
    } @else {
      <span class="line kit-hint" [appTooltip]="none()" [appTooltipTruncated]="false">—</span>
    }
    <span class="sub"><ng-content /></span>
  `,
  styleUrl: './staff-card.css',
})
export class StaffUseCell {
  readonly daily = input.required<readonly number[]>();
  readonly n = input.required<number>();
  readonly previous = input<number>(0);
  readonly days = input.required<number>();
  /** The plural noun of what is counted: "challenges", "changes". */
  readonly unit = input<CountUnit>('challenge');

  protected readonly delta = computed(() => trendOf(this.n(), this.previous()));
  /** The tooltip and what a screen reader hears for the cell. */
  protected readonly hint = computed(() => {
    const busiest = Math.max(0, ...(this.daily() ?? []));
    return t('shared.use.hint', {
      used: count(this.n(), this.unit()),
      days: this.days(),
      busiest,
      before: this.previous() ?? 0,
    });
  });
  /** The tooltip of a row with no use in the period. */
  protected readonly none = computed(() => t('shared.use.none', { unit: nounOf(this.unit()), days: this.days() }));
}
