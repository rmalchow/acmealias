import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, LOCALE_ID, OnInit, signal, untracked, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet, formatDate } from '@angular/common';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { ApiService, AuditEntry, EntityChip, Project, OffsetPaging, PageHeaderComponent, Pager, Tooltip, TranslatePipe, apiErrorMessage, roleLabel, t } from '@picoalias/shared';
import type { ChipKind } from '@picoalias/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { IconName, KitColumn } from '@pico/pico-uikit';
import { Member, Role } from '../roles/roles.models';
import { ACTION_GROUPS, OBJECT_TYPES, eventLabel, fieldLabel, isInternalField, objectIcon, objectTypeLabel } from './audit-vocab';

/** One line of an entry's expanded state: a field, its value, and for an update what it was. */
interface FieldRow {
  key: string;
  label: string;
  value: string;
  before?: string;
  changed: boolean;
  /** Bookkeeping (ids, prefixes, kinds): shown only with "All fields", unless it changed. */
  internal: boolean;
  /** A project id, rendered as a link to the project. */
  projectId?: string;
  /** A project that no longer exists: said muted. */
  gone?: boolean;
}

/** What a row is about: its name, and for a key the id beside it and whether it is a system key. */
interface Subject {
  text: string;
  full: string;
  /** Machine-made names (a challenge record's label, a key without a note): muted monospace. */
  mono: boolean;
  /** A key's identifier after its note, muted monospace. */
  suffix?: string;
  system?: boolean;
}

/** The filters, as they travel in the URL: `?action=apikey.revoke&project=…`. */
const QUERY = {
  from: 'from',
  to: 'to',
  projectId: 'project',
  action: 'action',
  actor: 'actor',
  objectType: 'object',
  actionClass: 'class',
} as const;
type FilterKey = keyof typeof QUERY;

/** 19.6 — the audit trail: a date range, the field filters, and a page at a time. */
@Component({
  selector: 'app-audit',
  imports: [FormsModule, RouterLink, DatePipe, NgTemplateOutlet, PageHeaderComponent, Icon, Pager, Tooltip, TranslatePipe, DataList, DataCell, EntityChip],
  template: `
    <app-page-header [title]="'console.audit.title' | t" [subtitle]="subtitle()" />

    <section class="kit-card">
      <!-- On a narrow screen the filters fold behind one button, so the first screen shows entries. -->
      <button type="button" class="kit-btn ghost acme-filters-toggle" [attr.aria-expanded]="filtersOpen()" (click)="filtersOpen.set(!filtersOpen())">
        <kit-icon name="filter" /> {{ 'console.audit.filters' | t }}{{ activeCount() ? ' (' + activeCount() + ')' : '' }}
        <kit-icon [name]="filtersOpen() ? 'chevron-up' : 'chevron-down'" />
      </button>

      <form class="kit-toolbar acme-filters" [class.acme-open]="filtersOpen()" (ngSubmit)="reload()">
        <!-- Dates go over as the native input's own YYYY-MM-DD. The service reads a bare date at
             the START of that day for from and at the END of it for to, which is what an operator
             naming a day means — and it keeps the browser's timezone out of a filter expressed in
             local days. Each bound works alone. -->
        <label>{{ 'console.audit.from' | t }}<input type="date" name="from" [(ngModel)]="from" (change)="reload()" /></label>
        <label>{{ 'console.audit.to' | t }}<input type="date" name="to" [(ngModel)]="to" (change)="reload()" /></label>
        <label>{{ 'console.audit.project' | t }}
          <select name="projectId" [(ngModel)]="projectId" (ngModelChange)="reload()">
            <option value="">{{ 'console.audit.any' | t }}</option>
            @for (p of projects(); track p.id) {
              <option [value]="p.id">{{ p.slug }}</option>
            }
          </select>
        </label>
        <!-- Chosen from the vocabulary rather than typed: a typo'd action returns an empty page that
             reads as "nothing happened" — the one answer an audit screen must never give by accident. -->
        <label>{{ 'console.audit.event' | t }}
          <select name="action" [(ngModel)]="action" (ngModelChange)="reload()">
            <option value="">{{ 'console.audit.any' | t }}</option>
            @for (g of actionGroups; track g.labelKey) {
              <optgroup [label]="g.labelKey | t">
                @for (a of g.actions; track a.value) {
                  <option [value]="a.value">{{ a.labelKey | t }}</option>
                }
              </optgroup>
            }
          </select>
        </label>
        <label>{{ 'console.audit.actor' | t }}<input name="actor" [(ngModel)]="actor" [placeholder]="'console.audit.actor_placeholder' | t" autocomplete="off" (change)="reload()" /></label>

        <div class="kit-actions end">
          <button type="button" class="kit-btn ghost" [attr.aria-expanded]="more()" (click)="more.set(!more())">
            <kit-icon [name]="more() ? 'chevron-up' : 'chevron-down'" />
            {{ 'console.audit.more' | t }}{{ !more() && extraCount() ? ' (' + extraCount() + ')' : '' }}
          </button>
          <!-- Hidden, not removed, while nothing is set: its space stays, so nothing beside it moves. -->
          <button type="button" class="kit-btn ghost" [class.acme-unset]="!activeCount()" [attr.aria-hidden]="!activeCount()" [tabindex]="activeCount() ? 0 : -1" (click)="clear()">{{ 'console.audit.clear' | t }}</button>
        </div>

        @if (more()) {
          <div class="acme-extra">
          <!-- Both are chosen from a fixed list rather than typed: the API rejects an unknown
               action class with a 400, and a typo'd object type returns an empty page. -->
          <label>{{ 'console.audit.object' | t }}
            <select name="objectType" [(ngModel)]="objectType" (ngModelChange)="reload()">
              <option [ngValue]="null">{{ 'console.audit.any' | t }}</option>
              @for (o of objectTypes; track o.value) {
                <option [ngValue]="o.value">{{ o.labelKey | t }}</option>
              }
            </select>
          </label>
          <label>{{ 'console.audit.class' | t }}
            <select name="actionClass" [(ngModel)]="actionClass" (ngModelChange)="reload()">
              <option [ngValue]="null">{{ 'console.audit.any' | t }}</option>
              <option ngValue="config">{{ 'console.audit.class_setup' | t }}</option>
              <option ngValue="credential">{{ 'console.audit.class_credentials' | t }}</option>
            </select>
          </label>
          </div>
        }
      </form>

      @if (error(); as msg) {
        <p class="kit-notice bad acme-in-card" role="alert">{{ msg }}</p>
      }

      <!-- While the result spans pages, the list keeps the height of a full page, so the pager does not ride
           up on the last one. A one-page result is as tall as its rows. -->
      <div class="kit-card-body" #table [attr.aria-busy]="paging.loading()"
        [style.min-height.px]="paging.total() > paging.size() ? fullPage() : null">
        <kit-data-list [columns]="columns" [label]="'console.audit.title' | t">
          <!-- Every row is one line high (two when stacked), whatever it carries: a role, a project,
               a long name all clip on their line, so a page of entries is a fixed height. -->
          @for (e of paging.items(); track e.id) {
            <div class="kit-row kit-data-row" role="row" [class.acme-open]="opened() === e.id">
              <kit-data-cell [column]="cols.when" class="when" [appTooltip]="(e.occurredAt | date: 'medium') ?? ''">{{ e.occurredAt | date: 'MMM d, HH:mm' }}</kit-data-cell>
              <!-- The actor is a person's chip; the roles they acted with follow it, only when there are any. -->
              <kit-data-cell [column]="cols.actor" class="acme-actor">
                <app-chip kind="user" [name]="actorLabel(e)" [appTooltip]="e.actorSubject ?? ''" />
                @if (actorRoles(e); as roles) {
                  <span class="kit-hint acme-roles" [appTooltip]="e.actorRoles.join(', ')">· {{ roles }}</span>
                }
              </kit-data-cell>
              <!-- What happened, in one column: an icon for the kind of object, the event in words
                   (the identifier in the tooltip), the object, and the project it is in. -->
              <kit-data-cell [column]="cols.event" class="event-cell">
                <div class="acme-event">
                  <span class="acme-what" [appTooltip]="e.action">
                    <kit-icon [name]="icon(e.objectType)" [label]="typeLabel(e.objectType)" />
                    {{ eventLabel(e.action) }}
                  </span>
                  <span class="acme-object">
                    @if (subject(e); as s) {
                      @if (chipOf(e); as c) {
                        <app-chip [kind]="c.kind" [icon]="c.icon" [name]="s.text" [explain]="s.suffix ?? null">
                          @if (s.system) {
                            <span class="kit-pill" [appTooltip]="'console.audit.system_key_tip' | t">{{ 'console.audit.system' | t }}</span>
                          }
                        </app-chip>
                      } @else {
                        <strong class="acme-name" [appTooltip]="s.full">@for (p of breaks(s.text); track $index) {{{ p }}<wbr />}</strong>
                      }
                    } @else {
                      <span class="kit-mono kit-hint acme-name" [appTooltip]="e.objectLabel">{{ shortId(e.objectLabel) }}</span>
                    }
                    <!-- The project, unless the Project filter already says it. -->
                    @if (whereShown(e); as pid) {
                      <span class="kit-hint acme-where">{{ 'console.audit.in' | t }} <ng-container *ngTemplateOutlet="whereTpl; context: { $implicit: e, pid: pid }" /></span>
                    }
                  </span>
                </div>
              </kit-data-cell>
              <kit-data-cell [column]="cols.details" class="acme-row-actions">
                <button type="button" class="kit-btn icon" [attr.aria-expanded]="opened() === e.id"
                  [attr.aria-label]="'console.audit.details_of' | t: { event: eventLabel(e.action) }" [appTooltip]="'console.audit.details' | t"
                  (click)="toggle(e.id)">
                  <kit-icon [name]="opened() === e.id ? 'chevron-up' : 'chevron-down'" />
                </button>
              </kit-data-cell>
            </div>
            @if (opened() === e.id) {
              <!-- One panel of fields: what it was created with, what was deleted, or for a
                   change every field with the changed ones marked and their old value beside.
                   The bookkeeping (ids, prefixes, kinds) waits behind "All fields". -->
              <div class="kit-data-detail acme-panel">
                <span class="kit-hint acme-heading">{{ panelHeading(e) }}</span>
                @if (fields(e); as rows) {
                  @if (rows.length) {
                    <dl class="kit-dl">
                      @for (f of rows; track f.key) {
                        @if (allFields() || !f.internal || f.changed) {
                          <dt [class.acme-changed]="f.changed">{{ f.label }}</dt>
                          <dd [class.acme-changed]="f.changed" [class.kit-mono]="f.internal" [class.kit-hint]="f.gone">
                            @if (f.changed && f.before !== undefined) {
                              <span class="acme-old">{{ f.before }}</span> →
                            }
                            @if (f.projectId) {
                              <a [routerLink]="['/projects', f.projectId]">{{ f.value }}</a>
                            } @else {
                              {{ f.value }}
                            }
                          </dd>
                        }
                      }
                      @if (allFields() && e.requestId) {
                        <dt>{{ 'console.audit.request' | t }}</dt>
                        <dd class="kit-mono">{{ e.requestId }}</dd>
                      }
                    </dl>
                  } @else {
                    <span class="kit-hint">{{ 'console.audit.no_fields' | t }}</span>
                  }
                  <p class="kit-hint acme-meta">
                    @if (e.clientIp) {
                      <span>{{ 'console.audit.from' | t }} <span class="kit-mono">{{ e.clientIp }}</span></span>
                    }
                    @if (hasHidden(e, rows)) {
                      <button type="button" class="kit-btn ghost small" [attr.aria-pressed]="allFields()" (click)="allFields.set(!allFields())">
                        {{ 'console.audit.all_fields' | t }} <kit-icon [name]="allFields() ? 'chevron-up' : 'chevron-down'" />
                      </button>
                    }
                  </p>
                }
              </div>
            }
          } @empty {
            <div class="kit-empty">{{ paging.loading() ? '\u00a0' : ('console.audit.no_match' | t) }}</div>
          }
        </kit-data-list>
      </div>

      <!-- No band under a table with nothing in it: the empty row already says so (review round 5). -->
      @if (paging.total() > 0) {
        <div class="kit-table-foot">
          <app-pager [paging]="paging" />
        </div>
      }
    </section>

    <!-- A project by name: a live one filters to it; a deleted one is said muted, by the name the log
         recorded for it when there is one. -->
    <ng-template #whereTpl let-e let-pid="pid">
      @if (projectSlug(pid); as slug) {
        <button type="button" class="kit-btn link" [appTooltip]="'console.audit.only_project' | t: { project: slug }" (click)="filterProject(pid)">{{ slug }}</button>
      } @else {
        <span class="acme-gone" [class.kit-mono]="!projectsKnown()" [appTooltip]="pid">{{ projectsKnown() ? (goneName(pid) ?? ('console.audit.deleted_project' | t)) : pid.slice(0, 8) }}</span>
      }
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './audit.component.css',
})
export class AuditComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly locale = inject(LOCALE_ID);
  private readonly destroyRef = inject(DestroyRef);

  /** Two dates as the native inputs give them, YYYY-MM-DD; empty when unset. */
  from = '';
  to = '';
  actor = '';
  action = '';
  projectId = '';
  objectType: string | null = null;
  actionClass: string | null = null;

  /** Whether the two less used filters show. Starts closed; Clear leaves it as it is. */
  protected readonly more = signal(false);
  /** Below 48rem the filters are behind a toggle; above it they always show. */
  protected readonly filtersOpen = signal(false);

  readonly objectTypes = OBJECT_TYPES;
  protected readonly actionGroups = ACTION_GROUPS;
  protected readonly eventLabel = eventLabel;
  protected readonly icon = objectIcon;
  protected readonly typeLabel = objectTypeLabel;

  /** The list's columns, declared once: the head and every row's cell read the same object. */
  protected readonly cols = {
    when: { key: 'when', label: t('console.audit.when'), width: '8.5rem' },
    actor: { key: 'actor', label: t('console.audit.actor'), width: 'minmax(10rem, 1fr)' },
    event: { key: 'event', label: t('console.audit.event'), width: 'minmax(14rem, 2fr)' },
    details: { key: 'details', label: '', width: '2.5rem', align: 'end' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = Object.values(this.cols);

  /**
   * The chip an object draws as, for the kinds the kit has one for (chips.html): a project is a folder,
   * a domain, a challenge and a key are clients, a member and an invitation are people. Any other kind
   * stays text.
   */
  protected chipOf(e: AuditEntry): { kind: ChipKind; icon: IconName } | null {
    switch (e.objectType) {
      case 'project': return { kind: 'folder', icon: 'folders' };
      case 'domain': return { kind: 'client', icon: 'globe' };
      case 'alias': return { kind: 'client', icon: 'refresh' };
      case 'api_key': return { kind: 'client', icon: 'key' };
      case 'member': return { kind: 'user', icon: 'user' };
      case 'invitation': return { kind: 'user', icon: 'mail' };
      default: return null;
    }
  }

  readonly paging = new OffsetPaging<AuditEntry>((limit, offset) => this.api.list<AuditEntry>('/audit', this.params(limit, offset)), 50);

  readonly error = computed(() => {
    const err = this.paging.error();
    return err ? apiErrorMessage(err) : null;
  });

  /** Kept in a signal so the subtitle changes with the filters that were last applied. */
  private readonly applied = signal(false);

  readonly subtitle = computed(() => {
    const n = this.paging.total();
    return this.applied() ? t('console.audit.entries_matching', { n }) : t('console.audit.entries', { n });
  });

  /** The account's projects, so the Project column and filter speak slugs rather than ids. */
  protected readonly projects = signal<Project[]>([]);
  /** Until the projects are in, an unknown id is not yet a deleted project. */
  protected readonly projectsKnown = signal(false);
  private readonly slugs = computed(() => new Map(this.projects().map((p) => [p.id, p.slug])));
  protected projectSlug(id: string): string | undefined {
    return this.slugs().get(id);
  }

  /**
   * The roster and the roles of a team account, so a member entry names the person rather than
   * their identity-provider subject, and a roleId reads as the role. A personal account answers
   * these with a refusal, and the entries then show the shortened identifiers.
   */
  private readonly members = signal<Member[]>([]);
  private readonly roles = signal<Role[]>([]);

  /** The one entry whose details are open, as a full-width row under it. */
  protected readonly opened = signal<string | null>(null);
  /** Whether the open entry shows its bookkeeping fields too. Closed again for the next entry. */
  protected readonly allFields = signal(false);
  protected toggle(id: string): void {
    this.allFields.set(false);
    this.opened.update((cur) => (cur === id ? null : id));
  }

  private readonly table = viewChild<ElementRef<HTMLElement>>('table');
  /** The height of a full page of rows, measured when one is on screen with nothing open. */
  protected readonly fullPage = signal<number | null>(null);
  private measuredSize = 0;

  /** Set once the URL has been read, so the page number is not written back before it is. */
  private urlReady = false;

  constructor() {
    // The pager moves the page; the URL follows, replacing the entry like a filter change does.
    effect(() => {
      const page = this.paging.page();
      untracked(() => {
        if (!this.urlReady) return;
        const inUrl = Math.max(1, Number(this.route.snapshot.queryParamMap.get('page')) || 1);
        if (inUrl === page) return;
        void this.router.navigate([], { relativeTo: this.route, queryParams: { ...this.query(), page: page > 1 ? page : null }, replaceUrl: true });
      });
    });
    afterRenderEffect(() => {
      const items = this.paging.items();
      const size = this.paging.size();
      if (size !== this.measuredSize) {
        this.measuredSize = size;
        this.fullPage.set(null);
      }
      const el = this.table()?.nativeElement;
      if (!el || this.opened() !== null || items.length !== size) return;
      const h = el.offsetHeight;
      if (h > 0) this.fullPage.set(h);
    });
  }

  ngOnInit(): void {
    // The filters live in the URL, so a filtered view can be linked, reloaded and gone Back to. The
    // first answer is the page's own URL; later ones are Back/Forward, the sidebar's plain /audit and
    // a project page's ?project= link. The screen's own URL updates come back here equal to what is
    // already set, and change nothing.
    // The page number travels too (`?page=3`), so a reload or a shared link lands on the same page;
    // a number past the end steps back to the last page there is.
    let first = true;
    const sub = this.route.queryParamMap.subscribe((q) => {
      const changed = this.adopt(q);
      const page = Math.max(1, Math.floor(Number(q.get('page'))) || 1);
      if (changed || first) {
        first = false;
        this.applied.set(this.filtered());
        this.opened.set(null);
        this.paging.page.set(page);
        void this.paging.load();
        this.urlReady = true;
      } else if (page !== this.paging.page()) {
        this.opened.set(null);
        this.paging.page.set(page);
        void this.paging.load();
      }
    });
    this.destroyRef.onDestroy(() => sub.unsubscribe());
    // A deleted project's entries keep their id, which then shows shortened: the log outlives it.
    firstValueFrom(this.api.list<Project>('/projects', { limit: 500 })).then(
      (page) => {
        this.projects.set(page.items);
        this.projectsKnown.set(true);
      },
      () => undefined,
    );
    firstValueFrom(this.api.get<Member[]>('/members')).then(
      (ms) => this.members.set(ms),
      () => undefined,
    );
    firstValueFrom(this.api.get<Role[]>('/roles')).then(
      (rs) => this.roles.set(rs),
      () => undefined,
    );
  }

  /** Takes the filters from the URL; true when any differed from what is set. */
  private adopt(q: ParamMap): boolean {
    let changed = false;
    for (const key of Object.keys(QUERY) as FilterKey[]) {
      const raw = q.get(QUERY[key]) ?? '';
      const next = key === 'objectType' || key === 'actionClass' ? raw || null : raw;
      if (this[key] !== next) {
        (this as unknown as Record<FilterKey, string | null>)[key] = next;
        changed = true;
      }
    }
    return changed;
  }

  /** The filters as query parameters, unset ones absent. */
  private query(): Record<string, string | null> {
    const out: Record<string, string | null> = {};
    for (const key of Object.keys(QUERY) as FilterKey[]) {
      const v = (this[key] ?? '').trim();
      out[QUERY[key]] = v || null;
    }
    out['page'] = null;
    return out;
  }

  /**
   * The names deleted projects had, from the project entries on this page (a project's own entries
   * carry its slug in their state), so a node removed with its project still says which one.
   */
  private readonly goneNames = computed(() => {
    const names = new Map<string, string>();
    for (const e of this.paging.items()) {
      if (e.objectType !== 'project' || !e.objectId) continue;
      const st = asRecord(e.after) ?? asRecord(e.before);
      const n = st?.['slug'] ?? st?.['name'] ?? e.objectLabel;
      if (typeof n === 'string' && n) names.set(e.objectId, n);
    }
    return names;
  });
  protected goneName(id: string): string | undefined {
    return this.goneNames().get(id);
  }

  /** The row's project, unless the Project filter already names it: "in shop-prod" under a
   *  shop-prod filter says nothing and costs the subject its room. */
  protected whereShown(e: AuditEntry): string | null {
    // A project's own entries name it already as their subject.
    if (e.objectType === 'project') return null;
    const pid = this.projectOf(e);
    return pid && pid !== this.projectId ? pid : null;
  }

  /** The "in shop-prod" of a row: show only that project's entries. */
  protected filterProject(id: string): void {
    this.projectId = id;
    void this.reload();
  }

  /** Who did it: the person's name; a command-line or system actor without one says so plainly
   *  rather than showing a synthetic subject (the subject stays in the tooltip). */
  protected actorLabel(e: AuditEntry): string {
    // adminctl records itself as "unknown@<host id>": a machine label, not a person.
    const synthetic = !e.actorName || e.actorName.startsWith('unknown@');
    if (!synthetic) return e.actorName!;
    if (e.actorSource === 'cli') return t('console.audit.actor_cli');
    if (e.actorSource === 'system') return t('console.audit.actor_system');
    return e.actorSubject || t('console.audit.actor_unknown');
  }

  /** The roles the actor held, in words ("Config admin"); empty when none were recorded. */
  protected actorRoles(e: AuditEntry): string {
    return e.actorRoles.map(roleLabel).join(', ');
  }

  /**
   * What the row is about.
   *
   * A member entry is labelled with the identity-provider subject (64 hex characters, or a
   * membership id): that is the person's name and address from the roster when they are still in
   * it, and otherwise null, so the cell shows a shortened, muted id.
   *
   * A key entry is labelled with the key's identifier, which nobody recognises; the note they gave
   * it is in the entry's state, so the note leads and the identifier follows, muted. A system key
   * says so with a pill: it belongs to the account, not to a project.
   */
  protected subject(e: AuditEntry): Subject | null {
    if (e.objectType === 'member') {
      const m = this.members().find((x) => x.subject === e.objectLabel || x.userId === e.objectId || x.id === e.objectId);
      if (m) return { text: m.displayName, full: m.email ? `${m.displayName} <${m.email}>` : m.displayName, mono: false };
      return null;
    }
    if (e.objectType === 'api_key') {
      const state = keyState(e);
      const note = typeof state?.['note'] === 'string' ? state['note'].trim() : '';
      const system = state?.['kind'] === 'system';
      if (note) return { text: note, full: note, mono: false, suffix: e.objectLabel, system };
      return e.objectLabel ? { text: e.objectLabel, full: e.objectLabel, mono: true, system } : null;
    }
    if (!e.objectLabel) return null;
    // A challenge record's label is a random name we made up: muted, so the domains around it lead.
    return { text: e.objectLabel, full: e.objectLabel, mono: e.objectType === 'alias' };
  }

  /** The project a row is in: the entry's own, or for a project key the one in its state. */
  protected projectOf(e: AuditEntry): string | null {
    if (e.projectId) return e.projectId;
    if (e.objectType !== 'api_key') return null;
    const pid = keyState(e)?.['projectId'];
    return typeof pid === 'string' && pid ? pid : null;
  }

  /**
   * A name cut after each dot and slash, the places a stacked row may wrap it
   * (`static.shop.` / `example.com`, `shop-prod/` / `edge-fra-1`) — never at a hyphen inside a label.
   */
  protected breaks(v: string): string[] {
    return v.match(/[^./]*[./]|[^./]+/g) ?? [v];
  }

  protected shortId(v: string): string {
    return v.length > 12 ? `${v.slice(0, 8)}…` : v;
  }

  protected panelHeading(e: AuditEntry): string {
    const hasBefore = e.before !== undefined && e.before !== null;
    const hasAfter = e.after !== undefined && e.after !== null;
    if (hasBefore && hasAfter) return t('console.audit.changed');
    if (hasBefore) return t('console.audit.deleted');
    return e.action.endsWith('.create') ? t('console.audit.created_with') : t('console.audit.details');
  }

  /** Whether "All fields" would show anything more. */
  protected hasHidden(e: AuditEntry, rows: FieldRow[]): boolean {
    return !!e.requestId || rows.some((f) => f.internal && !f.changed);
  }

  /**
   * The fields of an entry's before/after as rows. `id` is dropped (it is the object's own), and so
   * is `roleId` beside a `roleName`: both say "Role", and the name already says which.
   */
  protected fields(e: AuditEntry): FieldRow[] {
    const before = asRecord(e.before);
    const after = asRecord(e.after);
    const both = !!before && !!after;
    const all = [...new Set([...Object.keys(after ?? {}), ...Object.keys(before ?? {})])];
    const keys = all.filter((k) => k !== 'id' && !(k === 'roleId' && all.includes('roleName')));
    // The bookkeeping goes last, so "All fields" adds to the end of the list rather than between.
    const ordered = [...keys.filter((k) => !isInternalField(k)), ...keys.filter((k) => isInternalField(k))];
    return ordered.map((key) => {
      const now = after && key in after ? after[key] : before?.[key];
      const was = before?.[key];
      const changed = both && JSON.stringify(was) !== JSON.stringify(after?.[key]);
      const row: FieldRow = { key, label: fieldLabel(key), value: this.show(key, now), changed, internal: isInternalField(key) };
      if (changed) row.before = this.show(key, was);
      if (key === 'projectId' && typeof now === 'string') {
        if (this.projectSlug(now)) row.projectId = now;
        else row.gone = this.projectsKnown();
      }
      return row;
    });
  }

  /**
   * One value in words: a project id as its slug, a role id as the role, a time as the When column
   * says it, an empty list as "none", nothing as a dash.
   */
  private show(key: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (key === 'projectId' && typeof v === 'string') {
      return this.projectSlug(v) ?? this.goneName(v) ?? (this.projectsKnown() ? t('console.audit.deleted_project') : v);
    }
    if (key === 'roleId' && typeof v === 'string') {
      const r = this.roles().find((x) => x.id === v);
      return r ? roleLabel(r.name) : v;
    }
    if (key === 'roleName' && typeof v === 'string') return roleLabel(v);
    if (typeof v === 'boolean') return v ? t('console.audit.yes') : t('console.audit.no');
    if (typeof v === 'string' && ISO_TIME.test(v)) {
      const t = new Date(v);
      return Number.isNaN(t.getTime()) ? v : formatDate(t, 'MMM d, HH:mm', this.locale);
    }
    if (Array.isArray(v)) {
      if (!v.length) return t('console.audit.none');
      if (v.every((x) => typeof x === 'string' || typeof x === 'number')) return v.join(', ');
      // Grants carry a summary in words; anything else is shown as it was recorded.
      const summaries = v.map((x) => asRecord(x)?.['summary']);
      if (summaries.every((s) => typeof s === 'string' && s)) return summaries.join('; ');
      return JSON.stringify(v);
    }
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  /**
   * Any filter change starts from page one: page 4 of the old result set means nothing in the new
   * one. The URL follows, replacing the current history entry, so Back leaves the screen rather than
   * stepping through every filter that was tried.
   */
  reload(): Promise<void> {
    this.applied.set(this.filtered());
    this.opened.set(null);
    void this.router.navigate([], { relativeTo: this.route, queryParams: this.query(), replaceUrl: true });
    return this.paging.reset();
  }

  clear(): Promise<void> {
    this.from = this.to = '';
    this.actor = this.action = this.projectId = '';
    this.objectType = this.actionClass = null;
    return this.reload();
  }

  /** How many of the filters behind "More" are set, so a closed toggle still says so. */
  protected extraCount(): number {
    return [this.objectType, this.actionClass].filter(Boolean).length;
  }

  /** How many filters are set at all, for the narrow screen's closed Filters button and Clear. */
  protected activeCount(): number {
    return [this.from, this.to, this.actor.trim(), this.action, this.projectId, this.objectType, this.actionClass].filter(Boolean).length;
  }

  private filtered(): boolean {
    return !!(this.from || this.to || this.actor || this.action || this.projectId || this.objectType || this.actionClass);
  }

  private params(limit: number, offset: number): Record<string, string | number> {
    const params: Record<string, string | number> = { limit, offset };
    if (this.from) params['from'] = this.from;
    if (this.to) params['to'] = this.to;
    if (this.actor.trim()) params['actor'] = this.actor.trim();
    if (this.action.trim()) params['action'] = this.action.trim();
    if (this.projectId.trim()) params['projectId'] = this.projectId.trim();
    if (this.objectType) params['objectType'] = this.objectType;
    if (this.actionClass) params['actionClass'] = this.actionClass;
    return params;
  }
}

/** "2026-12-09T06:10:04.325568Z": a recorded time. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** A key entry's recorded state: after it, or for a revocation without one, before it. */
function keyState(e: AuditEntry): Record<string, unknown> | null {
  return asRecord(e.after) ?? asRecord(e.before);
}
