import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService, OffsetPaging, Pager, type StaffChange, type Tone, Tooltip, TranslatePipe, ago, bindListToUrl, exactTime, listFields, t } from '@acme/shared';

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
  imports: [NgTemplateOutlet, RouterLink, Pager, Tooltip, TranslatePipe],
  template: `
    <section class="kit-card flush">
      <div class="kit-table-scroll" [attr.aria-busy]="paging.loading()">
        <table
          class="kit-table kit-table-stack"
          [class.acme-changes-min-40rem]="showPerson()"
          [class.acme-changes-min-30rem]="!showPerson()"
        >
          <colgroup>
            <col class="acme-changes-col-8rem" />
            @if (showPerson()) { <col class="acme-changes-col-12rem" /> }
            <col />
            @if (showAccount()) { <col class="acme-changes-col-12rem" /> }
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'admin.col.when' | t }}</th>
              @if (showPerson()) { <th scope="col">{{ 'admin.col.person' | t }}</th> }
              <th scope="col">{{ 'admin.col.what' | t }}</th>
              @if (showAccount()) { <th scope="col">{{ 'admin.col.account' | t }}</th> }
            </tr>
          </thead>
          <tbody>
            @for (c of paging.items(); track c.id) {
              <tr>
                <td>
                  <span class="wide-only" [appTooltip]="exact(c.occurredAt)" [appTooltipTruncated]="false">{{ ago(c.occurredAt) }}</span>
                  <div class="m-only stack-card">
                    <span class="line">
                      <span class="kit-pill" [class]="'kit-pill ' + verb(c.action).tone">{{ verb(c.action).verb }}</span>
                      <ng-container *ngTemplateOutlet="label; context: { $implicit: c }" />
                      <span class="kit-hint type">{{ type(c.objectType) }}</span>
                    </span>
                    <span class="sub">
                      @if (showPerson()) {
                        @if (c.actor.userId) { <a [routerLink]="['/people', c.actor.userId]">{{ actor(c) }}</a> } @else { <span>{{ actor(c) }}</span> }
                        <span>·</span>
                      }
                      <span [appTooltip]="exact(c.occurredAt)" [appTooltipTruncated]="false">{{ ago(c.occurredAt) }}</span>
                      @if (showAccount() && c.account; as a) { <span>·</span><a class="clip" [routerLink]="['/accounts', a.id]">{{ a.name ?? a.id }}</a> }
                    </span>
                  </div>
                </td>
                @if (showPerson()) {
                  <td class="kit-clip wide-only">
                    @if (c.actor.userId) {
                      <a [routerLink]="['/people', c.actor.userId]" [appTooltip]="actor(c)">{{ actor(c) }}</a>
                    } @else {
                      <span [appTooltip]="c.actor.displayName ?? actor(c)" [appTooltipTruncated]="false">{{ actor(c) }}</span>
                    }
                  </td>
                }
                <td class="wide-only">
                  <span class="what">
                    <span class="kit-pill" [class]="'kit-pill ' + verb(c.action).tone">{{ verb(c.action).verb }}</span>&ngsp;
                    <ng-container *ngTemplateOutlet="label; context: { $implicit: c }" />&ngsp;
                    <span class="kit-hint type">{{ type(c.objectType) }}</span>
                  </span>
                </td>
                @if (showAccount()) {
                  <td class="kit-clip wide-only">
                    @if (c.account; as a) { <a [routerLink]="['/accounts', a.id]" [appTooltip]="a.name ?? a.id">{{ a.name ?? a.id }}</a> } @else { — }
                  </td>
                }
              </tr>
            } @empty {
              <tr><td [attr.colspan]="columns()" class="kit-empty">{{ paging.loading() ? '\u00a0' : ('admin.changes.none' | t) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="kit-table-foot"><app-pager [paging]="paging" /></div>
    </section>

    <!-- The object's label: a domain's links to its screen while the domain is known (aliasId). -->
    <ng-template #label let-c>
      @if (c.objectLabel) {
        @if (c.aliasId && c.aliasId !== domain()) {
          <a class="kit-clip label" [routerLink]="['/domains', c.aliasId]" [appTooltip]="c.objectLabel">{{ c.objectLabel }}</a>
        } @else {
          <span class="kit-clip label" [appTooltip]="c.objectLabel">{{ c.objectLabel }}</span>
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
  protected readonly columns = computed(() => 2 + (this.showPerson() ? 1 : 0) + (this.showAccount() ? 1 : 0));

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

  protected readonly actor = actorLabel;
  protected readonly verb = verbOf;
  protected readonly type = typeOf;
  protected readonly ago = (iso: string | null) => ago(iso);
  protected readonly exact = exactTime;
}
