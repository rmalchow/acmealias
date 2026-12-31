import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService, type Crumb, EntityChip, OffsetPaging, PageHeaderComponent, Pager, STAFF_DOMAIN_STATES, Sparkline, type StaffDomain, type StaffPeriod, StaffPeriodSeg, type StaffPublication, type Tone, Tooltip, addedByLabel, ago, apiErrorMessage, bindListToUrl, day, dots, exactTime, listFields, currentLocale, t, TranslatePipe } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
import { StaffChangesComponent } from './changes-table.component';

type Tab = 'publications' | 'changes';

const OUTCOMES: Record<StaffPublication['outcome'], { label: string; tone: Tone }> = {
  queried: { label: 'admin.status.queried', tone: 'ok' },
  unqueried: { label: 'admin.status.unqueried', tone: 'warn' },
  open: { label: 'admin.status.open', tone: 'info' },
};

/**
 * One challenge name (staff-activity D11, "how often"): its names and state in the page head; a card
 * with its use in the period — the figures, a bar per day, where it lives — and under it two tabs, right
 * above the table they switch: its publications (when, for which names, how each ended and how often it
 * was queried; never the value, the key or the client address, D9) and its recorded changes. No
 * subtitle: the card's Account and Project rows already say where it lives. The period and the
 * publications page are in the query string.
 *
 * Every request is one recorded read about this domain, with its account as the target (D8): the
 * domain itself, once per period, and the open tab's list.
 */
@Component({
  selector: 'app-staff-domain',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon, PageHeaderComponent, Pager, DataCell, DataList, EntityChip, Sparkline, StaffChangesComponent, StaffPeriodSeg, Tooltip, TranslatePipe],
  template: `
    <app-page-header [crumbs]="crumbs()" [title]="domain()?.names?.[0] ?? '\u00a0'">
      @if (domain(); as d) {
        <ng-container pageBadges>
          <span class="kit-pill" [class]="'kit-pill ' + stateTone(d)">{{ stateLabel(d) | t }}</span>
          @if (d.names.length > 1) {
            <span class="kit-pill" tabindex="0" [appTooltip]="d.names.slice(1).join(', ')" [appTooltipTruncated]="false">+{{ d.names.length - 1 }}</span>
          }
        </ng-container>
      }
    </app-page-header>

    @if (error(); as e) {
      <p class="kit-notice bad" role="alert">{{ e }}</p>
    } @else {
      <section class="kit-card acme-use" [attr.aria-busy]="loading()">
        <div class="kit-card-body-padded acme-use-body">
        <div class="acme-figures">
          <div class="acme-fig"><span class="acme-n">{{ d()?.use?.challenges ?? '\u00a0' }}</span><span class="kit-hint">{{ 'admin.figure.challenges' | t }}</span></div>
          <div class="acme-fig"><span class="acme-n">{{ d()?.use?.queries ?? '\u00a0' }}</span><span class="kit-hint">{{ 'admin.figure.queries' | t }}</span></div>
          <div class="acme-fig" [class.warn]="!!d()?.use?.unqueried"><span class="acme-n">{{ d()?.use?.unqueried ?? '\u00a0' }}</span><span class="kit-hint">{{ 'admin.status.unqueried' | t }}</span></div>
          <div class="acme-fig"><span class="acme-n" [appTooltip]="exact(d()?.use?.lastPublishedAt ?? null)" [appTooltipTruncated]="false">{{ d() ? ago(d()!.use.lastPublishedAt) : '\u00a0' }}</span><span class="kit-hint">{{ 'admin.figure.last_use' | t }}</span></div>
          <div class="acme-fig"><span class="acme-n">{{ d() ? signed(d()!.use.challenges - d()!.use.previous) : '\u00a0' }}</span><span class="kit-hint">{{ 'admin.domain.vs_days' | t: { days: days() } }}</span></div>
          <app-staff-period class="acme-period" [days]="days()" (daysChange)="days.set($event)" />
        </div>
        <app-sparkline class="acme-chart" [values]="d()?.use?.daily ?? zeros()" [labels]="dayLabels()" [fluid]="true" [height]="64"
          [label]="tr('admin.domain.chart_label', { n: d()?.use?.challenges ?? 0, days: days() })" />
        <div class="acme-axis kit-hint"><span>{{ 'admin.domain.days_ago' | t: { days: days() } }}</span><span>{{ 'admin.domain.today' | t }}</span></div>
        @if (d(); as x) {
          <dl class="acme-where">
            <dt>{{ 'admin.col.account' | t }}</dt>
            <dd class="acme-row"><a class="kit-clip" [routerLink]="['/accounts', x.account.id]">{{ x.account.name }}</a><span class="kit-pill">{{ x.account.kind }}</span>
              @if (x.account.suspended) { <span class="kit-pill bad">{{ 'admin.status.suspended' | t }}</span> }</dd>
            <dt>{{ 'admin.col.project' | t }}</dt>
            <dd class="kit-clip" [appTooltip]="x.project.name">{{ x.project.slug }} · {{ x.project.name }}</dd>
            <dt>{{ 'admin.col.added' | t }}</dt>
            <dd>
              @if (x.addedBy.source === 'console' && x.addedBy.userId) {
                <a [routerLink]="['/people', x.addedBy.userId]">{{ adder(x) }}</a>
              } @else { {{ adder(x) }} }
              <span class="kit-hint" [appTooltip]="exact(x.createdAt)" [appTooltipTruncated]="false">· {{ day(x.createdAt) }}</span>
            </dd>
          </dl>
        }
        </div>
      </section>

      <!-- The tabs sit right above the table they switch; the period above belongs to the card. -->
      <nav class="kit-tabs acme-tabs" [attr.aria-label]="'admin.domain.nav_label' | t">
        @for (t of tabs; track t.id) {
          <a [routerLink]="[]" [queryParams]="{ tab: t.id === 'publications' ? null : t.id, days: days() === 30 ? null : days() }" [attr.aria-current]="current() === t.id ? 'page' : null">
            <kit-icon [name]="t.icon" />{{ t.label }}
          </a>
        }
      </nav>

      @switch (current()) {
        @case ('changes') {
          <app-staff-changes [domain]="id()" />
        }
        @default {
          <section class="kit-card">
            <div class="kit-card-body" [attr.aria-busy]="pubs.loading()">
              <kit-data-list [columns]="columns" [label]="'admin.tab.publications' | t">
                @for (p of pubs.items(); track p.id) {
                  <div class="kit-row kit-data-row" role="row">
                    <kit-data-cell [column]="cols.published">
                      <span [appTooltip]="exact(p.publishedAt)" [appTooltipTruncated]="false">{{ ago(p.publishedAt) }}</span>
                    </kit-data-cell>
                    <kit-data-cell [column]="cols.names">
                      <span class="acme-names">
                        @for (n of p.names; track n) {
                          <app-chip kind="client" icon="globe" [name]="n" />
                        } @empty {
                          <span class="kit-hint">—</span>
                        }
                      </span>
                    </kit-data-cell>
                    <kit-data-cell [column]="cols.outcome">
                      <span class="kit-pill" [class]="'kit-pill ' + outcome(p).tone">{{ outcome(p).label | t }}</span>
                    </kit-data-cell>
                    <kit-data-cell [column]="cols.queries" [class.kit-hint]="!p.queries">{{ p.queries || '—' }}</kit-data-cell>
                    <kit-data-cell [column]="cols.closed">
                      @if (p.abandoned) {
                        <span class="kit-pill warn" [appTooltip]="exact(p.closedAt)" [appTooltipTruncated]="false">{{ 'admin.status.abandoned' | t }}</span>
                      } @else if (p.closedAt) {
                        <span [appTooltip]="exact(p.closedAt)" [appTooltipTruncated]="false">{{ ago(p.closedAt) }}</span>
                      } @else {
                        <span class="kit-hint">—</span>
                      }
                    </kit-data-cell>
                  </div>
                } @empty {
                  <div class="kit-empty">{{ pubs.loading() ? '\u00a0' : ('admin.domain.never_published' | t) }}</div>
                }
              </kit-data-list>
            </div>
            <div class="kit-table-foot"><app-pager [paging]="pubs" /></div>
          </section>
        }
      }
    }
  `,
  styleUrl: './domain.component.css',
})
export class DomainComponent {
  private readonly api = inject(ApiService);

  /** The path's `:id` (the challenge name's alias id) and `?tab=`. */
  readonly id = input.required<string>();
  readonly tab = input<string | undefined>();

  protected readonly tabs: { id: Tab; label: string; icon: 'history' | 'globe' }[] = [
    { id: 'publications', label: t('admin.tab.publications'), icon: 'globe' },
    { id: 'changes', label: t('admin.tab.changes'), icon: 'history' },
  ];
  protected readonly current = computed<Tab>(() => (this.tab() === 'changes' ? 'changes' : 'publications'));

  readonly days = signal<StaffPeriod>(30);
  protected readonly domain = signal<StaffDomain | null>(null);
  protected readonly d = this.domain;
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);

  readonly pubs = new OffsetPaging<StaffPublication>((limit, offset) =>
    this.api.rootList<StaffPublication>(`/domains/${this.id()}/publications`, { limit, offset }),
  );

  /** The publications list's columns, declared once: the head and every row's cell read the same object. */
  protected readonly cols = {
    published: { key: 'published', label: t('admin.col.published'), width: '8.5rem' },
    names: { key: 'names', label: t('admin.col.for'), width: 'minmax(14rem, 1.6fr)' },
    outcome: { key: 'outcome', label: t('admin.col.outcome'), width: '8rem' },
    queries: { key: 'queries', label: t('admin.col.queries'), width: '6rem', align: 'end' },
    closed: { key: 'closed', label: t('admin.col.closed'), width: '8.5rem' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = Object.values(this.cols);

  protected readonly crumbs = computed<Crumb[]>(() => [
    { label: t('admin.nav.domains'), link: '/domains' },
    { label: this.domain()?.names[0] ?? '…' },
  ]);

  protected readonly zeros = computed(() => Array<number>(this.days()).fill(0));
  /** Each bar's tooltip: "3 Dec · 2". A bar is the 24 hours ending that many days before now. */
  protected readonly dayLabels = computed(() => {
    const n = this.days();
    const vals = this.domain()?.use.daily ?? [];
    const now = Date.now();
    return Array.from({ length: n }, (_, i) => {
      const date = new Date(now - (n - 1 - i) * 86_400_000);
      return `${new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short' }).format(date)} · ${vals[i] ?? 0}`;
    });
  });

  constructor() {
    bindListToUrl([{ key: 'days', value: () => this.days(), read: (v) => this.days.set(([7, 30, 90].includes(Number(v)) ? Number(v) : 30) as StaffPeriod), def: 30 }]);
    effect(() => {
      const id = this.id();
      const days = this.days();
      untracked(() => void this.load(id, days));
    });
    // The Publications tab's page is in the query string while that tab is open.
    const url = bindListToUrl(listFields(this.pubs), () => this.current() === 'publications');
    let first = true;
    effect(() => {
      if (this.current() === 'publications') {
        this.id();
        untracked(() => {
          if (first) url.restore();
          void (first ? this.pubs.load() : this.pubs.reset());
          first = false;
        });
      }
    });
  }

  private async load(id: string, days: StaffPeriod): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    try {
      const d = await firstValueFrom(this.api.rootGet<StaffDomain>(`/domains/${id}`, { days }));
      if (id === this.id() && days === this.days()) this.domain.set(d);
    } catch (err) {
      if (id === this.id()) {
        this.domain.set(null);
        this.error.set(apiErrorMessage(err));
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected stateTone(d: StaffDomain): Tone {
    return STAFF_DOMAIN_STATES.find((s) => s.value === d.state)?.tone ?? '';
  }
  protected stateLabel(d: StaffDomain): string {
    return STAFF_DOMAIN_STATES.find((s) => s.value === d.state)?.label ?? d.state;
  }
  protected outcome(p: StaffPublication) {
    return OUTCOMES[p.outcome];
  }
  /** The third line of a stacked publication: "3 queries · closed 2 h ago". */
  protected summary(p: StaffPublication): string {
    return dots(
      p.queries ? t('admin.count.query', { n: p.queries }) : t('admin.domain.no_queries'),
      p.closedAt ? t('admin.domain.closed', { when: ago(p.closedAt) }) : t('admin.status.open'),
    );
  }

  protected signed(n: number): string {
    return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0';
  }

  protected readonly adder = addedByLabel;
  protected readonly dots = dots;
  protected readonly tr = t;
  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
  protected readonly day = day;
}
