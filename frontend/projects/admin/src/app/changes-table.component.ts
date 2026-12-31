import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService, type ChipKind, EntityChip, OffsetPaging, Pager, type StaffChange, type Tone, Tooltip, TranslatePipe, ago, bindListToUrl, exactTime, listFields, t } from '@picoalias/shared';
import { DataCell, DataList } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';

/** An audit actor as staff read it: a person by name, or which machinery it was. */
export function actorLabel(c: StaffChange): string {
  // The command line records the operating-system user and host (`unknown@3ff25b3bcb27`): which
  // machine is in the tooltip; the column says what it was.
  if (c.actor.source === 'cli') return t('admin.actor.command_line');
  if (c.actor.source === 'system') return t('admin.actor.service');
  return c.actor.displayName ?? c.actor.subject ?? '—';
}

/** What happened, as a toned verb: making something is ok, removing it bad, a credential change warn. */
export function verbOf(action: string): { verb: string; tone: Tone } {
  const v = action.slice(action.lastIndexOf('.') + 1);
  switch (v) {
    case 'create':
      return { verb: t('admin.verb.created'), tone: 'ok' };
    case 'add':
      return { verb: t('admin.verb.added'), tone: 'ok' };
    case 'delete':
      return { verb: t('admin.verb.deleted'), tone: 'bad' };
    case 'remove':
      return { verb: t('admin.verb.removed'), tone: 'bad' };
    case 'rotate':
      return { verb: t('admin.verb.rotated'), tone: 'warn' };
    case 'revoke':
      return { verb: t('admin.verb.revoked'), tone: 'warn' };
    case 'update':
      return { verb: t('admin.verb.changed'), tone: '' };
    default:
      return { verb: v.replace(/_/g, ' '), tone: '' };
  }
}

/** An audit object type in words. */
const TYPES: Record<string, string> = {
  lb_node: 'admin.type.lb_node',
  api_key: 'admin.type.api_key',
  alias: 'admin.type.alias',
  domain: 'admin.type.domain',
  project: 'admin.type.project',
  account: 'admin.type.account',
  member: 'admin.type.member',
  role: 'admin.type.role',
  invitation: 'admin.type.invitation',
  grant: 'admin.type.grant',
};
export function typeOf(objectType: string): string {
  return TYPES[objectType] ? t(TYPES[objectType]) : objectType.replace(/_/g, ' ');
}

/**
 * <app-staff-changes [account]="id" />, [user] or [domain]: recorded changes, newest first, as staff
 * may read them — when, who, and what: one column with the verb as a toned pill, the object's label,
 * and its type in words ("created ux-f3-node node"). No before/after state and no client address: the
 * service sends neither (D9).
 *
 * The columns follow the scope, so a drill-down never repeats its own subject: a person's changes have
 * no Person column, and only a person's (which span accounts) have an Account column. A domain's label
 * links to its screen while the domain is still known. Stacked, an entry is a two-line card: what
 * happened, then who, when and (for a person) where. Its page is in the query string.
 */
@Component({
  selector: 'app-staff-changes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, DataCell, DataList, EntityChip, Pager, Tooltip, TranslatePipe],
  template: `
    <section class="kit-card">
      <div class="kit-card-body" [attr.aria-busy]="paging.loading()">
        <kit-data-list [columns]="columns()" [label]="'admin.tab.changes' | t">
          @for (c of paging.items(); track c.id) {
            <div class="kit-row kit-data-row" role="row">
              <kit-data-cell [column]="cols.when">
                <span [appTooltip]="exact(c.occurredAt)" [appTooltipTruncated]="false">{{ ago(c.occurredAt) }}</span>
              </kit-data-cell>
              @if (showPerson()) {
                <kit-data-cell [column]="cols.person">
                  @if (c.actor.userId) {
                    <app-chip kind="user" [name]="actor(c)" [link]="['/people', c.actor.userId]" [appTooltip]="c.actor.displayName ?? actor(c)" />
                  } @else {
                    <app-chip kind="user" [name]="actor(c)" [appTooltip]="c.actor.displayName ?? actor(c)" />
                  }
                </kit-data-cell>
              }
              <kit-data-cell [column]="cols.what">
                <span class="acme-what">
                  <span class="kit-pill" [class]="'kit-pill ' + verb(c.action).tone">{{ verb(c.action).verb }}</span>&ngsp;
                  <ng-container *ngTemplateOutlet="label; context: { $implicit: c }" />&ngsp;
                  <span class="kit-hint acme-type">{{ type(c.objectType) }}</span>
                </span>
              </kit-data-cell>
              @if (showAccount()) {
                <kit-data-cell [column]="cols.account">
                  @if (c.account; as a) { <a [routerLink]="['/accounts', a.id]" [appTooltip]="a.name ?? a.id">{{ a.name ?? a.id }}</a> } @else { — }
                </kit-data-cell>
              }
            </div>
          } @empty {
            <div class="kit-empty">{{ paging.loading() ? '\u00a0' : ('admin.changes.none' | t) }}</div>
          }
        </kit-data-list>
      </div>
      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>

    <!-- The object's label. A domain or a challenge is a client chip, linked to its screen while the domain is
         known (aliasId); any other object is named in text. -->
    <ng-template #label let-c>
      @if (c.objectLabel) {
        @if (chipKind(c.objectType); as kind) {
          @if (c.aliasId && c.aliasId !== domain()) {
            <app-chip [kind]="kind" icon="refresh" [name]="c.objectLabel" [link]="['/domains', c.aliasId]" />
          } @else {
            <app-chip [kind]="kind" icon="refresh" [name]="c.objectLabel" />
          }
        } @else {
          <span class="acme-label" [appTooltip]="c.objectLabel">{{ c.objectLabel }}</span>
        }
      }
    </ng-template>
  `,
  styleUrl: './changes-table.component.css',
})
export class StaffChangesComponent {
  private readonly api = inject(ApiService);
  readonly account = input<string | null>(null);
  readonly user = input<string | null>(null);
  /** A challenge name (alias id): its own changes and its domains'. */
  readonly domain = input<string | null>(null);

  protected readonly showPerson = computed(() => !this.user());
  protected readonly showAccount = computed(() => !!this.user() && !this.account() && !this.domain());

  readonly paging = new OffsetPaging<StaffChange>((limit, offset) =>
    this.api.rootList<StaffChange>('/changes', {
      limit,
      offset,
      ...(this.account() ? { account: this.account()! } : {}),
      ...(this.user() ? { user: this.user()! } : {}),
      ...(this.domain() ? { domain: this.domain()! } : {}),
    }),
  );

  constructor() {
    bindListToUrl(listFields(this.paging));
    // The scope is an input: the first load (at the page the address names), and from page one when
    // it changes.
    let first = true;
    effect(() => {
      this.account();
      this.user();
      this.domain();
      untracked(() => void (first ? this.paging.load() : this.paging.reset()));
      first = false;
    });
  }

  /** The list's columns, by the scope: a drill-down never repeats its own subject (see the class comment). */
  protected readonly cols = {
    when: { key: 'when', label: t('admin.col.when'), width: '8rem' },
    person: { key: 'person', label: t('admin.col.person'), width: 'minmax(10rem, 1fr)' },
    what: { key: 'what', label: t('admin.col.what'), width: 'minmax(16rem, 2fr)' },
    account: { key: 'account', label: t('admin.col.account'), width: '12rem' },
  } satisfies Record<string, KitColumn>;
  protected readonly columns = computed<KitColumn[]>(() => {
    const c = this.cols;
    return [c.when, ...(this.showPerson() ? [c.person] : []), c.what, ...(this.showAccount() ? [c.account] : [])];
  });

  /** The chip kind of an object that is a named entity the kit has a chip for; null for the rest (text). */
  protected chipKind(objectType: string): ChipKind | null {
    return objectType === 'domain' || objectType === 'alias' ? 'client' : null;
  }

  protected readonly actor = actorLabel;
  protected readonly verb = verbOf;
  protected readonly type = typeOf;
  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
}
