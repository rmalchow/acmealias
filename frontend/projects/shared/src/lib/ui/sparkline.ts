import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** One drawn bar of a sparkline, in the SVG's own units. */
interface Bar {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
}

/**
 * <app-sparkline [values]="d.use.daily" label="12 challenges in 30 days" />: a series of counts as a
 * row of small bars, oldest left — how often something happened, at a glance, beside the number that
 * says how much (staff-activity D11, "how often").
 *
 * Bars, not a line: the series is counts per day, mostly zero with spikes, and a line through zeros
 * draws slopes between days that never happened. Each bar is anchored to a faint baseline; a zero day
 * draws nothing above it, a non-zero day at least 2 units, so one is visibly not none. One series, so
 * no legend and one colour, the primary token; text stays in text inks around it.
 *
 * The size is fixed (`width` × `height`, CSS pixels) so a table cell never changes with the data —
 * tables never jump. `fluid` stretches it to its container's width instead (a drill-down's chart).
 * `labels` (one per value) become each bar's own tooltip; `label` is what a screen reader hears for
 * the whole, so the bars themselves are not read one by one.
 */
@Component({
  selector: 'app-sparkline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.acme-fluid]': 'fluid()', '[style.height.px]': 'height()', '[style.width.px]': 'fluid() ? null : width()' },
  template: `
    <svg [attr.viewBox]="'0 0 ' + vw() + ' ' + height()" preserveAspectRatio="none" role="img" [attr.aria-label]="label()" focusable="false">
      <line class="kit-sparkline-base" x1="0" [attr.x2]="vw()" [attr.y1]="height() - 0.5" [attr.y2]="height() - 0.5" />
      @for (b of bars(); track $index) {
        <rect [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" [attr.rx]="b.w > 4 ? 1.5 : 0">
          @if (b.title) { <title>{{ b.title }}</title> }
        </rect>
      }
    </svg>
  `,
  styleUrl: './sparkline.css',
})
export class Sparkline {
  readonly values = input.required<readonly number[]>();
  readonly label = input('');
  /** One tooltip per value (optional), e.g. "3 Dec · 2 challenges". */
  readonly labels = input<readonly string[] | null>(null);
  readonly width = input(72);
  readonly height = input(20);
  readonly fluid = input(false);

  /** A fluid chart draws in a wide coordinate space and is stretched; a fixed one in its pixels. */
  protected readonly vw = computed(() => (this.fluid() ? Math.max(this.values().length * 8, 1) : this.width()));

  protected readonly bars = computed<Bar[]>(() => {
    const vals = this.values();
    const n = vals.length;
    if (n === 0) return [];
    const max = Math.max(...vals, 0);
    const slot = this.vw() / n;
    // A gap between bars while there is room for one; at 90 days in 72 px the bars touch.
    const gap = slot >= 3 ? Math.min(2, slot / 3) : 0;
    const top = this.height() - 1; // above the baseline
    const labels = this.labels();
    const out: Bar[] = [];
    vals.forEach((v, i) => {
      if (!(v > 0) || max === 0) return;
      const h = Math.max(2, (v / max) * top);
      out.push({ x: i * slot + gap / 2, y: top - h, w: Math.max(slot - gap, 0.5), h, title: labels?.[i] ?? '' });
    });
    return out;
  });
}
