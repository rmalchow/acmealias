import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { EmptyState } from '@picoalias/shared';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage, ApiService, CAN_ADMIN_PROJECT, Dialogs, EntityChip, may, OffsetPaging, openNameSlugModal, PageHeaderComponent, Pager, Project, SessionService, t, Tooltip, TranslatePipe } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
/** 19.1 — the project list: filter, page, and create through a modal (creation is ADMIN-only, D10). */
@Component({
  selector: 'app-project-list',
  imports: [RouterLink, FormsModule, DatePipe, PageHeaderComponent, Icon, Pager, Tooltip, EmptyState, TranslatePipe, DataList, DataCell, EntityChip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header [crumbs]="[{ label: projectsTitle }]" [title]="projectsTitle" [subtitle]="subtitle()" />

    @if (error(); as msg) {
      <p class="kit-notice bad">{{ msg }}</p>
    }

    <section class="kit-card">
      <div class="kit-toolbar">
        <div class="kit-bar-start">
          <label class="kit-search acme-grow">
            <kit-icon name="search" />
            <input
              type="search"
              name="q"
              [attr.aria-label]="'console.projects.filter' | t"
              [(ngModel)]="query"
              (ngModelChange)="onQueryChange()"
              [placeholder]="'console.projects.filter_placeholder' | t"
              autocomplete="off"
            />
          </label>
        </div>
        <!-- The tooltip sits on a wrapper: a disabled button gets no pointer events, and the
             reason it is disabled is the thing worth saying. -->
        <!-- One primary action per area: on an empty account it is in the empty state below. -->
        @if (!showIntro()) {
          <div class="kit-bar-end">
            <span [appTooltip]="canCreateProjects() ? null : NOT_PERMITTED_PROJECT">
              <button type="button" class="kit-btn primary" [disabled]="!canCreateProjects()" (click)="create()">
                <kit-icon name="plus" /> {{ 'console.projects.new' | t }}
              </button>
            </span>
          </div>
        }
      </div>

      <div class="kit-card-body">
        <kit-data-list [columns]="columns" [label]="projectsTitle" [attr.aria-busy]="paging.loading()">
          @for (p of paging.items(); track p.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.project">
                <app-chip kind="folder" [name]="p.name" [link]="['/projects', p.id]" [explain]="p.slug" [stretch]="true" />
              </kit-data-cell>
              <!-- No per-cell labels: stacked on a phone, the pills and the date flow on one line
                   under the name (.stack-inline), where a "CONTENTS" label would only push them apart. -->
              <kit-data-cell [column]="cols.contents">
                @if (p.nodeCount !== undefined && p.domainCount !== undefined) {
                  <span class="kit-pill">@if (!p.nodeCount) {<span class="kit-dot warn"></span>}{{ plural(p.nodeCount, 'node') }}</span>
                  <span class="kit-pill">@if (!p.domainCount) {<span class="kit-dot warn"></span>}{{ plural(p.domainCount, 'domain') }}</span>
                  @if (p.domainsWaiting) {
                    <a class="kit-pill warn" [routerLink]="['/projects', p.id]" [queryParams]="{ tab: 'domains' }"
                      [appTooltip]="'console.projects.waiting_tip' | t">{{ 'console.projects.waiting' | t: { n: p.domainsWaiting } }}</a>
                  }
                }
              </kit-data-cell>
              <kit-data-cell [column]="cols.created" [title]="p.createdAt | date: 'medium'">{{ p.createdAt | date: 'mediumDate' }}</kit-data-cell>
            </div>
          } @empty {
            @if (showIntro()) {
              <!--
                THE EMPTY ACCOUNT IS THE ONE SCREEN WITH NOTHING TO READ, and it is the first
                screen somebody sees. "No projects" alone answers no question: the person looking
                at it does not yet know what a project is. So the empty account gets one line
                saying what one is, and the button that makes one.

                It shows only when the account really is empty — not when a filter matched
                nothing, where the reader has already seen the list and needs their filter back
                rather than an explanation. Hence showIntro() rather than a bare length check.
              -->
              <app-empty-state icon="folders" [title]="'console.projects.none_yet' | t">
                {{ 'console.projects.intro' | t }}
                <span actions [appTooltip]="canCreateProjects() ? null : NOT_PERMITTED_PROJECT">
                  <button type="button" class="kit-btn primary" [disabled]="!canCreateProjects()" (click)="create()">
                    <kit-icon name="plus" /> {{ 'console.projects.new' | t }}
                  </button>
                </span>
              </app-empty-state>
            } @else {
              <div class="kit-empty">
                {{ loaded() ? ('console.projects.no_match' | t: { query: query.trim() }) : ('console.common.loading' | t) }}
              </div>
            }
          }
        </kit-data-list>
      </div>

      @if (paging.pages() > 1) {
        <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
      }
    </section>
  `,
})
export class ProjectListComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly dialogs = inject(Dialogs);
  private readonly router = inject(Router);
  readonly session = inject(SessionService);

  readonly projectsTitle = t('console.projects.title');

  /** The list's columns, declared once: the head and every row's cell read the same object. */
  readonly cols = {
    project: { key: 'project', label: t('console.projects.col_project'), width: 'minmax(12rem, 1.6fr)' },
    contents: { key: 'contents', label: t('console.projects.col_contents'), width: 'minmax(7rem, 1fr)' },
    created: { key: 'created', label: t('console.projects.col_created'), width: 'minmax(7rem, 1fr)' },
  } satisfies Record<string, KitColumn>;
  readonly columns = Object.values(this.cols);

  query = '';
  private debounce?: ReturnType<typeof setTimeout>;

  /** One page of projects, limit/offset against X-Total-Count (design D5). */
  readonly paging = new OffsetPaging<Project>((limit, offset) => {
    // The projects that need somebody (a domain waiting, or no node) first — sorted by the service,
    // because a sort within the page would leave page two's unfinished project behind page one.
    const params: Record<string, string | number> = { limit, offset, sort: 'attention' };
    if (this.query.trim()) params['q'] = this.query.trim();
    return this.api.list<Project>('/projects', params);
  });

  /**
   * Creating a project is governed by MEMBERSHIP of the account's unrestricted role rather than
   * by a grant (design P14) — an account is not an object a grant can name. There is no row to
   * ask about before the first project exists, so this reads the answer the service reports for
   * an existing one, and falls back to the profile's permissions for an empty account.
   */
  readonly canCreateProjects = computed(() => {
    const rows = this.paging.items();
    if (rows.length > 0) return may(rows[0], CAN_ADMIN_PROJECT);
    return this.session.me()?.permissions?.includes(CAN_ADMIN_PROJECT) ?? false;
  });

  /**
   * The explanation appears for an account with no projects at all, and NOT for a filter that
   * matched nothing: `total()` is the unfiltered count only while `query` is empty, and someone
   * who has filtered their way to zero rows has already seen what a project list looks like.
   *
   * `loaded()` is in the condition so the intro does not flash on first paint, when the count is
   * still 0 because nothing has come back yet.
   */
  readonly showIntro = computed(
    () => this.loaded() && this.paging.total() === 0 && this.query.trim() === '',
  );

  /**
   * A different sentence from the generic one, because this refusal has a different cause and a
   * different remedy: creating a project needs MEMBERSHIP of the account's unrestricted role
   * (design P14), which no grant can confer. Telling someone their permissions are short would
   * send them asking for a grant that cannot exist.
   */
  protected get NOT_PERMITTED_PROJECT(): string {
    return t('console.projects.not_permitted_create');
  }

  readonly error = computed(() => {
    const err = this.paging.error();
    return err ? apiErrorMessage(err) : null;
  });

  readonly subtitle = () => {
    const n = this.paging.total();
    return this.query
      ? t('console.projects.count_matching', { n, query: this.query })
      : t('console.projects.count', { n });
  };

  /** False until the first answer: only then may the empty row say "Loading…" (later loads keep the rows). */
  readonly loaded = signal(false);

  ngOnInit(): void {
    void this.paging.load().then(() => this.loaded.set(true));
  }

  /**
   * What is IN a project, which is what stops this list from being the least useful one in the
   * product (design L5).
   *
   * Before the collapse a row could at least say "3 load balancers"; a project is a concrete
   * thing now, and a list of concrete things has to say how big each one is. The two numbers are
   * the two questions somebody actually has: nodes is "how much infrastructure is this", domains
   * is "how much of my certificate estate depends on it" — the one that decides how carefully to
   * touch it. They come with the listing rather than a request per row.
   *
   * Two neutral pills: counts are facts, not states, and a tone is kept for something that needs
   * attention. Two things do (review round 3): domains waiting for their CNAME get a third, amber
   * pill that opens the project's Domains tab, and a count of ZERO carries an amber dot — a project
   * with no nodes or no domains is unfinished, and it must not look like the healthy rows. Undefined
   * counts are NOT zero — the single-project read omits them because it carries the nodes and
   * domains themselves — so a row without them shows no pills rather than two zeroes.
   */
  plural(n: number, word: 'node' | 'domain'): string {
    return word === 'node'
      ? t('console.projects.count_node', { n })
      : t('console.projects.count_domain', { n });
  }

  /**
   * Typing filters, but not on every keystroke: the filter runs server-side (it must — the rows
   * on screen are one page of many), so an unthrottled input would fire a request per character
   * and race its own answers.
   */
  onQueryChange(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.paging.reset(), 250);
  }

  create(): void {
    openNameSlugModal<Project>(this.dialogs, t('console.projects.new'), {
      path: '/projects',
      slugHint: t('console.projects.slug_hint'),
    }).closed.then((created) => {
      if (!created) return;
      // Straight into the new project: an empty project's next step (add a node, a domain) is on
      // its own page, not on this list.
      void this.router.navigate(['/projects', created.id]);
    });
  }
}
