import { ChangeDetectionStrategy, Component, inject, input, OnChanges, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, HelpHintComponent, Tooltip, apiErrorMessage, day, t, TranslatePipe } from '@picoalias/shared';
import { DateRange } from '@picoalias/shared';
import { Outcome, UsageBucket, UsageResponse } from './reporting.models';

/** The words the legend and the bar labels give each outcome (the service names them in machine words). */
const OUTCOME_KEYS: Record<Outcome, string> = {
  validated: 'console.usage.outcome_validated',
  live: 'console.usage.outcome_live',
  pending: 'console.usage.outcome_pending',
  unqueried: 'console.usage.outcome_unqueried',
  abandoned: 'console.usage.outcome_abandoned',
};
/**
 * Attempts over time for one project, by outcome.
 *
 * The chart is stacked bars drawn in CSS. No charting library was added: the project has none,
 * nothing in this build is fetched from a CDN, and a stacked bar over a few dozen buckets is a
 * flex row with percentage heights. Each bar carries an aria-label naming its period and its
 * counts, so the series is readable without being seen.
 *
 * Two measures, one chart, never mixed — the help hint says how they differ (it used to be a line
 * under the heading, prose on every visit for a distinction read once). Switching the selector
 * redraws the same buckets with the other number; it does not refetch, because the response
 * carries both.
 */
@Component({
  selector: 'app-project-usage-panel',
  imports: [DatePipe, FormsModule, HelpHintComponent, Tooltip, DateRange, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div class="kit-bar-start">
          <h2>
            {{ 'console.usage.title' | t }}
            <app-help-hint
              [heading]="'console.usage.title' | t"
              [paragraphs]="[
                'console.usage.help_1' | t,
                'console.usage.help_2' | t,
                'console.usage.help_3' | t,
                'console.usage.help_4' | t,
                'console.usage.help_5' | t
              ]"
            />
          </h2>
        </div>
      </header>

      <!-- The controls only once there is something to draw: a range and a measure over nothing
           are choices that change nothing (review round 5). -->
      @if (usage()?.recorded) {
        <div class="kit-toolbar">
          <app-date-range [(from)]="from" [(to)]="to" (changed)="load()" />
          <div class="kit-seg" role="radiogroup" [attr.aria-label]="'console.usage.count' | t">
            <label><input type="radio" name="measure" value="issuance" [(ngModel)]="measure" /> {{ 'console.usage.issuance' | t }}</label>
            <label><input type="radio" name="measure" value="challenge" [(ngModel)]="measure" /> {{ 'console.usage.challenge' | t }}</label>
          </div>
          <div class="kit-seg" role="radiogroup" [attr.aria-label]="'console.usage.bucket' | t">
            <label><input type="radio" name="bucket" value="day" [(ngModel)]="bucket" (ngModelChange)="load()" /> {{ 'console.usage.daily' | t }}</label>
            <label><input type="radio" name="bucket" value="month" [(ngModel)]="bucket" (ngModelChange)="load()" /> {{ 'console.usage.monthly' | t }}</label>
          </div>
        </div>
      }

      @if (error(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      @if (!error() && !usage()) {
        <p class="kit-empty">{{ 'console.usage.loading' | t }}</p>
      }

      <!-- A separate block rather than an @else if: Angular allows the "as" alias only on a
           primary @if. -->
      @if (!error() && usage(); as u) {
        @if (!u.recorded) {
          <!-- Not a zero, and deliberately not drawn as one: nothing has been recorded for this
               project, and history cannot be backfilled (the help hint says so). One muted line,
               like the interactions panel's empty state above. -->
          <p class="kit-empty">{{ 'console.usage.none_yet' | t }}</p>
        } @else {
          <div class="acme-body">
            <div class="acme-chart" role="group" [attr.aria-label]="(bucket === 'month' ? 'console.usage.chart_month' : 'console.usage.chart_day') | t">
              @for (b of u.buckets; track b.start) {
                <div class="acme-col">
                  <div class="acme-bar" role="img" [attr.aria-label]="barLabel(b)" [appTooltip]="barLabel(b)" [style.height.%]="heightPercent(b)">
                    @for (o of outcomes; track o) {
                      @if (count(b, o); as n) {
                        <span class="acme-seg" [class]="'o-' + o" [style.flex]="n"></span>
                      }
                    }
                  </div>
                  <div class="acme-tick">{{ b.start | date: tickFormat() }}</div>
                </div>
              }
            </div>

            <ul class="acme-legend">
              @for (o of outcomes; track o) {
                <li><span class="acme-swatch" [class]="'o-' + o"></span>{{ outcomeLabel(o) }} <b>{{ totalFor(o) }}</b></li>
              }
            </ul>

            <p class="kit-hint acme-total">{{ (measure === 'issuance' ? 'console.usage.total_issuance' : 'console.usage.total_challenge') | t: { n: total() } }}</p>
          </div>
        }
      }
    </section>
  `,
  styleUrl: './project-usage-panel.component.css',
})
export class ProjectUsagePanelComponent implements OnChanges {
  private readonly api = inject(ApiService);

  readonly projectId = input.required<string>();

  readonly outcomes: Outcome[] = ['validated', 'live', 'pending', 'unqueried', 'abandoned'];

  readonly usage = signal<UsageResponse | null>(null);
  readonly error = signal<string | null>(null);

  measure: 'issuance' | 'challenge' = 'issuance';
  bucket: 'day' | 'month' = 'day';
  /** Last 30 days: long enough to show a renewal pattern, short enough to read. */
  from = isoDate(new Date(Date.now() - 29 * 86_400_000));
  to = isoDate(new Date());

  ngOnChanges(): void {
    this.load();
  }

  count(b: UsageBucket, o: Outcome): number {
    const counts = this.measure === 'issuance' ? b.issuanceAttempts : b.challengeAttempts;
    return counts[o] ?? 0;
  }

  bucketTotal(b: UsageBucket): number {
    return this.measure === 'issuance' ? b.issuanceAttemptsTotal : b.challengeAttemptsTotal;
  }

  /**
   * A method rather than a `computed`: the scale depends on `measure`, which is a
   * template-driven field and not a signal, so a cached value would keep the previous
   * measure's scale after the selector changes.
   */
  private max(): number {
    return Math.max(1, ...(this.usage()?.buckets ?? []).map((b) => this.bucketTotal(b)));
  }

  heightPercent(b: UsageBucket): number {
    return (this.bucketTotal(b) / this.max()) * 100;
  }

  tickFormat(): string {
    return this.bucket === 'month' ? 'MMM yyyy' : 'd MMM';
  }

  outcomeLabel(o: Outcome): string {
    return t(OUTCOME_KEYS[o]);
  }
  barLabel(b: UsageBucket): string {
    const parts = this.outcomes
      .filter((o) => this.count(b, o) > 0)
      .map((o) => t('console.usage.part', { n: this.count(b, o), outcome: this.outcomeLabel(o) }));
    const when = day(b.start);
    if (!parts.length) return t('console.usage.bar_none', { when });
    const noun = t(this.measure === 'issuance' ? 'console.usage.noun_issuance' : 'console.usage.noun_challenge');
    return t('console.usage.bar_with', { when, total: this.bucketTotal(b), noun, parts: parts.join(', ') });
  }

  totalFor(o: Outcome): number {
    return (this.usage()?.buckets ?? []).reduce((sum, b) => sum + this.count(b, o), 0);
  }

  total(): number {
    return (this.usage()?.buckets ?? []).reduce((sum, b) => sum + this.bucketTotal(b), 0);
  }

  load(): void {
    // A date input can be cleared; the old picker could not. Half a range asks nothing.
    if (!this.from || !this.to) return;
    this.error.set(null);
    this.api
      .get<UsageResponse>(`/projects/${this.projectId()}/usage`, {
        from: this.from,
        to: this.to,
        bucket: this.bucket,
      })
      .subscribe({
        next: (u) => this.usage.set(u),
        error: (err) => this.error.set(apiErrorMessage(err)),
      });
  }
}

/**
 * The local calendar date, not `toISOString()` — which converts to UTC and would ask for the
 * previous day for anyone east of Greenwich after their local midnight.
 */
export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
