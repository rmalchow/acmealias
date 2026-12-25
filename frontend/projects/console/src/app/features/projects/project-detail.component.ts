import { Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, OnChanges, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiKey, ApiService, CAAStatus, CAN_ADMIN_PROJECT, CAN_WRITE, CertificateState, DelegationStatus, Dialogs, Domain, EntityChip, HelpHintComponent, LBNode, NOT_PERMITTED, PageHeaderComponent, Project, RecordCheck, Tooltip, VerificationResult, apiErrorMessage, confirm, exactTime, may, t, TranslatePipe } from '@acme/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
import { toneOf } from '@acme/shared';
import { openDomainEditor } from '../domains/domain-editor.component';
import { ApiKeysPanelComponent } from '../apikeys/apikeys-panel.component';
import { ProjectUsagePanelComponent } from '../reporting/project-usage-panel.component';
import { DnsRecordsPanelComponent, RecordFocus } from './dns-records-panel.component';
import { InteractionsPanelComponent } from './interactions-panel.component';
import { openNodeCreateModal } from './node-create.modal';
import { openNodeEditModal } from './node-edit.modal';
import { openDelegationHelpModal } from './delegation-help.modal';
import { openCaaHelpModal } from './caa-help.modal';
import { openCertificateModal } from './certificate.modal';
import { openDomainSettings } from '../domains/domain-settings.modal';
import { StatusChip, activationChip, caaChip, certificateChip, delegationChip, domainCheckFor, dotTitle } from './domain-status';

/** The four steps from an empty project to one that answers challenges, in the order they happen. */
type StepId = 'domain' | 'cname' | 'key' | 'node';

/** The page's tabs: one subject each. The first is the default and has no `?tab=`. */
const TABS = [
  { id: 'overview', labelKey: 'console.project.tab_overview' },
  // The short label is the one a phone shows: five full labels do not fit 360px, and a tab row that
  // scrolls hides Settings past its edge (review round 3).
  { id: 'domains', labelKey: 'console.project.tab_domains', shortKey: 'console.project.tab_domains_short' },
  { id: 'keys', labelKey: 'console.project.tab_keys' },
  { id: 'activity', labelKey: 'console.project.tab_activity' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/**
 * A project: its nodes, its domain table, the API keys panel, and the reporting the project level
 * always had — usage over time.
 *
 * FIVE TABS WHERE THERE WAS ONE LONG PAGE (redesign-ui-idp-kit). Seven sections stacked in a column
 * made the operator scroll past the keys to find the domains and past the usage chart to find the
 * delete button. Each tab is one subject; the choice is in `?tab=` (router component-input binding),
 * so a tab can be linked and survives reload. Overview carries the setup checklist while the
 * project is incomplete, and the nodes.
 *
 * THE DNS PLAN PANEL IS GONE (design G2), and with it the record table, the zone-snippet
 * download, `Copy records` and `Run verification`. It described the whole project as a record set
 * and then joined back onto the domain rows by NAME, which is the indirection that made a
 * per-domain answer hard to give in the first place. Everything it carried is on the domain row
 * now: the CNAME target and the expected CAA entries come with the domain read, and the dots say
 * what is true of each. The two endpoints behind it no longer exist, so nothing here may call
 * them.
 *
 * This is the merge of two screens (change collapse-project-and-loadbalancer, design L6): the load
 * balancer screen was the REAL one — nodes, domains, the plan, the keys — and the project screen
 * was a list of links to it plus two reporting panels. What disappeared is the table of load
 * balancers, which had exactly one row in every deployment anybody ran.
 */
@Component({
  selector: 'app-project-detail',
  imports: [
    RouterLink,
    PageHeaderComponent,
    HelpHintComponent,
    Icon,
    Tooltip,
    ApiKeysPanelComponent,
    DnsRecordsPanelComponent,
    InteractionsPanelComponent,
    ProjectUsagePanelComponent,
    TranslatePipe,
    DataList,
    DataCell,
    EntityChip,
  ],
  template: `
    <!-- Two crumbs where there were three. "Projects › my-project › prod" is now
         "Projects › prod", which is the visible form of the whole change (design L6). -->
    <app-page-header
      [crumbs]="[{ label: ('console.projects.title' | t), link: '/projects' }, { label: project()?.slug ?? '…' }]"
      [title]="project()?.name ?? ('console.project.title' | t)"
      [subtitle]="subtitle()"
      [tabs]="true"
    >
      <nav pageTabs class="kit-tabs" [attr.aria-label]="'console.project.nav' | t">
        @for (t of TABS; track t.id) {
          <a [routerLink]="[]" [queryParams]="{ tab: t.id === 'overview' ? null : t.id }"
            [class.active]="current() === t.id" [attr.aria-current]="current() === t.id ? 'page' : null">
            @if ('shortKey' in t) {<span class="wide">{{ t.labelKey | t }}</span><span class="narrow">{{ t.shortKey | t }}</span>} @else {{{ t.labelKey | t }}}
          </a>
        }
      </nav>
    </app-page-header>

    @if (error(); as msg) {
      <p class="kit-notice bad">{{ msg }}</p>
    }

    <div class="kit-stack">
    @switch (current()) {
    @case ('overview') {
      <!--
        WHAT TO DO NEXT, as structure rather than prose: four steps, a pill each, and the next one's
        action is the only primary button on the page. It goes away once all four are done, which
        is the state an operator spends most of their time in. Hidden until the key count is known,
        so a complete project does not flash a checklist on every visit.
      -->
      <!--
        THE ONE PROBLEM DOMAIN, on the tab people land on (review round 2). Once the checklist is
        gone a project with five active domains and one waiting showed nothing here at all, and the
        one domain that cannot get a certificate was a blue pill two clicks away. One line, the
        domain's name, and the way to the record that fixes it. While the checklist still names the
        CNAME step it says this itself, so the line waits until then.
      -->
      @if (attention().length && nextStep() !== 'domain' && nextStep() !== 'cname') {
        <p class="kit-notice warn attention" role="status">
          <kit-icon name="warning" />
          @if (attention().length === 1) {
            <span>{{ 'console.project.attention_one' | t: { name: attention()[0].name } }}</span>
            <button type="button" class="kit-btn link" (click)="showRecord(attention()[0])">{{ 'console.project.show_record' | t }}</button>
          } @else {
            <span>{{ 'console.project.attention_many' | t: { n: attention().length } }}</span>
            <button type="button" class="kit-btn link" (click)="go('domains')">{{ 'console.project.show_domains' | t }}</button>
          }
        </p>
      }

      @if (project() && keyCount() !== null && nextStep()) {
        <section class="kit-card flush" aria-labelledby="setup-h">
          <header class="kit-card-head"><h2 id="setup-h">{{ 'console.project.setup' | t }}</h2></header>
          <ol class="steps">
            @for (s of steps(); track s.id; let i = $index) {
              <li [class.next]="s.id === nextStep()" [class.todo]="!s.done">
                <span class="n">{{ i + 1 }}</span>
                <span class="what">{{ s.label }}</span>
                <span class="kit-pill" [class.ok]="s.done">{{ s.done ? ('console.project.done' | t) : ('console.project.to_do' | t) }}</span>
                <span class="go">
                  @if (!s.done) {
                    @switch (s.id) {
                      @case ('domain') {
                        <span [appTooltip]="canWrite() ? null : NOT_PERMITTED">
                          <button type="button" class="kit-btn" [class.primary]="nextStep() === 'domain'" [disabled]="!canWrite()" (click)="addDomain()">{{ 'console.domains.add' | t }}</button>
                        </span>
                      }
                      @case ('cname') {
                        <button type="button" class="kit-btn" [class.primary]="nextStep() === 'cname'" (click)="showFirstRecord()">{{ 'console.project.show_record' | t }}</button>
                      }
                      @case ('key') {
                        <button type="button" class="kit-btn" [class.primary]="nextStep() === 'key'" (click)="go('keys')">{{ 'console.project.go_to_keys' | t }}</button>
                      }
                      @case ('node') {
                        <!-- The step's own action, like the other three: it opens the dialog. The
                             Nodes card's Add node stays plain, so the page has one primary. -->
                        <span [appTooltip]="canWrite() ? null : NOT_PERMITTED">
                          <button type="button" class="kit-btn" [class.primary]="nextStep() === 'node'" [disabled]="!canWrite()" (click)="createNode()">{{ 'console.nodes.add_node' | t }}</button>
                        </span>
                      }
                    }
                  }
                </span>
              </li>
            }
          </ol>
        </section>
      }

      <section class="kit-card flush" aria-labelledby="nodes-h">
        <header class="kit-card-head">
          <div>
            <!-- data-focus-fallback: deleting the last node removes the row whose button had the
                 focus, and the dialog hands it here rather than to the card's help button. -->
            <h2 id="nodes-h" data-focus-fallback>
              {{ 'console.project.nodes' | t }}
              <app-help-hint
                [heading]="'console.project.nodes' | t"
                [paragraphs]="[nodesHelp]"
              />
            </h2>
          </div>
          <!-- Not while the checklist's fourth step is still to do: that step has its own Add node,
               and two of them on one screen read as two different things (review round 5). -->
          @if (project()?.nodes?.length) {
            <div class="kit-actions">
              <span [appTooltip]="canWrite() ? null : NOT_PERMITTED">
                <button type="button" [disabled]="!canWrite()" (click)="createNode()">
                  <kit-icon name="plus" /> {{ 'console.nodes.add_node' | t }}
                </button>
              </span>
            </div>
          }
        </header>
        <div class="kit-card-body">
          <!-- One column for the node: its name, and its addresses as a muted second line. -->
          <kit-data-list class="nodes" [columns]="nodeColumns" [label]="'console.project.nodes' | t">
            @for (n of project()?.nodes ?? []; track n.id) {
              <div class="kit-row kit-data-row" role="row" [attr.data-node]="n.id">
                <kit-data-cell [column]="nodeCols.name">
                  <span>{{ n.label }}</span>
                  <span class="kit-mono kit-hint" [appTooltip]="addresses(n)">{{ addresses(n) }}</span>
                </kit-data-cell>
                <kit-data-cell [column]="nodeCols.actions" class="row-actions">
                  <button type="button" class="kit-btn icon" [disabled]="!canWrite()"
                    [appTooltip]="canWrite() ? ('console.project.edit_addresses' | t) : NOT_PERMITTED" [attr.aria-label]="'console.project.edit_addresses_of' | t: { label: n.label }" (click)="editNode(n)">
                    <kit-icon name="edit" />
                  </button>
                  <button type="button" class="kit-btn icon danger" [disabled]="!canWrite()"
                    [appTooltip]="canWrite() ? ('console.project.delete_node' | t) : NOT_PERMITTED" [attr.aria-label]="'console.project.delete_node_named' | t: { label: n.label }" (click)="deleteNode(n)">
                    <kit-icon name="delete" />
                  </button>
                </kit-data-cell>
              </div>
            } @empty {
              <div class="kit-empty">{{ project() ? ('console.project.no_nodes' | t) : ('console.common.loading' | t) }}</div>
            }
          </kit-data-list>
        </div>
      </section>

      <!--
        At the foot of Overview, under everything else, and framed in red while it can be used: it is
        the one control here that destroys the thing the screen is about. While it cannot, the card is
        a plain one with a quiet line — a red frame round a disabled button shouts about nothing
        (review round 5). It had a Settings tab of its own, which held
        nothing else (review round 4); an old ?tab=settings link lands here.

        Disabled rather than hidden for somebody without the grant, like every other control in this
        console (NOT_PERMITTED in @acme/shared): they learn where the capability lives. The server
        refuses it regardless — project.admin follows membership of the account's unrestricted role.

        And disabled while the project holds domains, because the API declines that delete
        (ErrNotEmpty, inventory.DeleteProject). The hint line itself then names the remedy — a
        reason only in a hover tooltip is a reason a touch screen and most people never see. The
        409 is still shown here should the list be stale.
      -->
      @if (project(); as p) {
        <section class="kit-card danger-zone" [class.armed]="!deleteBlocked()" aria-labelledby="delete-h">
          <div class="kit-card-body-padded danger-row">
            <div class="danger-text">
              <h2 id="delete-h">{{ 'console.project.delete_project' | t }}</h2>
              <p class="kit-hint">{{ deleteHint() }}</p>
              @if (deleteError(); as msg) {
                <p class="kit-notice bad">{{ msg }}</p>
              }
            </div>
            <span [appTooltip]="canAdmin() ? null : NOT_PERMITTED" [attr.tabindex]="canAdmin() ? null : 0">
              <button type="button" class="kit-btn" [class.danger]="!deleteBlocked()" [disabled]="!!deleteBlocked() || deleting()" [attr.aria-busy]="deleting()" (click)="deleteProject(p)">
                <kit-icon name="delete" /> {{ 'console.project.delete_project' | t }}
              </button>
            </span>
          </div>
        </section>
      }
    }

    @case ('domains') {
      <section class="kit-card flush" aria-labelledby="domains-h">
        <header class="kit-card-head">
          <div>
            <h2 id="domains-h">
              {{ 'console.project.domains' | t }}
              <app-help-hint
                [heading]="'console.project.domains' | t"
                [paragraphs]="domainsHelp"
              />
            </h2>
          </div>
          <div class="kit-actions">
            <!--
              ONE CHECK FOR THE WHOLE TAB (review round 2). There were three: Recheck here, and a
              Check DNS on each of the two record tables below, each asking a different subset and
              two of them recording nothing — three buttons for what a person experiences as one
              question, "is my DNS right now?". This one posts /projects/:id/verification with no
              ?records=, which looks up every domain's CNAME and CAA, records what it saw (so a domain
              whose record has just been published turns active in front of them) and reloads the
              rows. Never on a row: it was always a whole-project action.

              Not primary: the primary action on this card is adding a domain. This one is a refresh.
            -->
            <button type="button" class="kit-btn ghost" [disabled]="verifying() || !project()?.domains?.length" [attr.aria-busy]="verifying()"
              [appTooltip]="'console.project.check_dns_tip' | t" (click)="checkNow()">
              <kit-icon name="refresh" [class.spin]="verifying()" /> {{ 'console.project.check_dns' | t }}
            </button>
            <span [appTooltip]="canWrite() ? null : NOT_PERMITTED">
              <button type="button" class="kit-btn" [class.primary]="nextStep() === 'domain'" [disabled]="!canWrite() || !project()" (click)="addDomain()">
                <kit-icon name="plus" /> {{ 'console.domains.add' | t }}
              </button>
            </span>
          </div>
        </header>

        <!-- A failure somebody PRESSED for, under the table whose dots it concerns. A check nobody
             asked for still gets no banner (design D1) — it degrades the dots and never the page. -->
        @if (verifyError(); as msg) {
          <p class="kit-notice bad verify-error">{{ msg }}</p>
        }

        <div class="kit-card-body">
          <!-- The domain, its status with the live check dots beside it, and the actions. The delegation
               (challenge name → alias) is not repeated here: the records table below prints it whole, and the
               waiting pill leads to it. -->
          <kit-data-list class="domains" [columns]="domainColumns" [label]="'console.project.domains' | t">
            <!-- Waiting and not-resolving domains first: the row that needs somebody is the one they
                 should not have to look for. Sorted on the stored state only, so a check that has
                 not changed it moves nothing. -->
            @for (d of sortedDomains(); track d.id) {
              <div class="kit-row kit-data-row" role="row">
                <kit-data-cell [column]="domainCols.name">
                  <app-chip kind="client" icon="globe" [name]="d.name" />
                </kit-data-cell>
                <!-- What the SERVICE will do for this domain, from what it has stored — as opposed
                     to the live lookup in the next cell, which says what DNS says this second. The
                     two disagree for a few minutes after somebody publishes the record, and that
                     gap is what Check DNS is for (task 4.3). The "Last looked / Last seen"
                     timestamp is in the pill's tooltip, where it answers "how long has this been
                     true" without spending a line of every row on a date most rows never need.
                     One cell, one group: the pill and the dots after it, under the one Status heading. -->
                <kit-data-cell [column]="domainCols.status" class="status-cell">
                    <div class="status">
                  <span class="pill-slot">
                    @if (activation(d); as act) {
                      @if (act.colour === 'green') {
                        <span class="kit-pill" [class]="'kit-pill ' + tone(act.colour)" tabindex="0" [appTooltip]="act.tooltip + lookedAt(d)">{{ act.label }}</span>
                      } @else {
                        <!-- The state that needs somebody is also the way to the fix: it scrolls to
                             this domain's CNAME in the records table below and marks it. -->
                        <button type="button" [class]="'kit-pill ' + tone(act.colour)"
                          [appTooltip]="act.tooltip + lookedAt(d)" [attr.aria-label]="'console.project.show_cname_named' | t: { name: d.name, label: act.label }"
                          (click)="showRecord(d)">{{ act.label }} <kit-icon name="chevron-down" /></button>
                      }
                    }
                  </span>
                  <!-- A dot per record type this domain HAS: the type beside it, the verdict in the
                     tooltip, and a click that opens the dialog for that type alone (G3). The label
                     is the record TYPE and never the verdict — a table whose columns move as state
                     changes is a table nobody can scan.

                     A type this domain does not have gets NO dot rather than a grey one: CAA with
                     no issuer configured, TLS with the switch off. A grey dot would claim we meant
                     to look. And every dot is clickable, green included — a control that appears
                     only when something is wrong teaches people to read its presence as an alarm.
                     Each is a real <button>, so keyboard and screen reader reach it too. -->
                  @if (checks(d); as ch) {
                    <div class="dots">
                      <button type="button" class="dot-btn" [appTooltip]="title(ch.delegation)" [attr.aria-label]="'console.project.dot_cname_label' | t: { label: ch.delegation.label }" (click)="explainDelegation(d)">
                        <span class="kit-dot" [class]="'kit-dot ' + tone(ch.delegation.colour)"></span>{{ 'console.project.dot_cname' | t }}
                      </button>
                      @if (ch.caa; as caa) {
                        <button type="button" class="dot-btn" [appTooltip]="title(caa)" [attr.aria-label]="'console.project.dot_caa_label' | t: { label: caa.label }" (click)="explainCaa(d)">
                          <span class="kit-dot" [class]="'kit-dot ' + tone(caa.colour)"></span>{{ 'console.project.dot_caa' | t }}
                        </button>
                      }
                      @if (ch.tls; as tls) {
                        <button type="button" class="dot-btn" [appTooltip]="title(tls)" [attr.aria-label]="'console.project.dot_tls_label' | t: { label: tls.label }" (click)="explainCertificate(d)">
                          <span class="kit-dot" [class]="'kit-dot ' + tone(tls.colour)"></span>{{ 'console.project.dot_tls' | t }}
                        </button>
                      }
                    </div>
                  }
                  </div>
                </kit-data-cell>
                <kit-data-cell [column]="domainCols.actions" class="row-actions">
                    <!-- NO acme-dns CREDENTIALS ACTION HERE. Minting belongs where the other keys are
                       minted; a domain row is for looking at a domain. -->
                  <button type="button" class="kit-btn icon" [disabled]="!canWrite()"
                    [appTooltip]="canWrite() ? ('console.project.observation_settings' | t) : NOT_PERMITTED" [attr.aria-label]="'console.project.observation_settings_for' | t: { name: d.name }" (click)="domainSettings(d)">
                    <kit-icon name="shield" />
                  </button>
                  <button type="button" class="kit-btn icon danger" [disabled]="!canWrite()"
                    [appTooltip]="canWrite() ? ('console.project.delete_domain' | t) : NOT_PERMITTED" [attr.aria-label]="'console.project.delete_domain_named' | t: { name: d.name }" (click)="deleteDomain(d)">
                    <kit-icon name="delete" />
                  </button>
                </kit-data-cell>
              </div>
            } @empty {
              <div class="kit-empty">{{ project() ? ('console.project.no_domains' | t) : ('console.common.loading' | t) }}</div>
            }
          </kit-data-list>
        </div>
      </section>

      @if (project(); as p) {
        <!-- Under the domain table: it answers the question its dots raise — "what should this
             name have on it" — and a reader who has just found a red dot scrolls down, not up. -->
        <app-dns-records-panel
          [domains]="p.domains ?? []"
          [checks]="verification()?.domains ?? null"
          [focus]="recordFocus()"
        />
      }
    }

    @case ('keys') {
      @if (project(); as p) {
        <app-apikeys-panel [projectId]="p.id" [project]="p" [nodes]="p.nodes ?? []" />
      }
    }

    @case ('activity') {
      <!-- What PEOPLE changed in this project lives in the audit log; this tab is what CLIENTS did.
           One link across, filtered to this project. -->
      <p class="audit-link">
        <a routerLink="/audit" [queryParams]="{ project: id() }"><kit-icon name="history" /> {{ 'console.project.audit_log' | t }}</a>
      </p>
      @if (project(); as p) {
        <app-interactions-panel [projectId]="p.id" />
      }
      <!-- Reporting, folded in from the screen this one absorbed. Usage over time is project-level
           and has no per-domain view. The inventory-size panel is GONE: it plotted counts the page
           already states exactly, for the only moment that matters — now. -->
      <app-project-usage-panel [projectId]="id()" />
    }
    }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './project-detail.component.css',
})
export class ProjectDetailComponent implements OnChanges {
  private readonly api = inject(ApiService);
  private readonly dialogs = inject(Dialogs);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly id = input.required<string>();
  /** The tab, from `?tab=` (router component-input binding); absent is Overview. */
  readonly tab = input<string | undefined>();
  /**
   * The record row to bring into view, from `?record=` (a challenge or registrable name). The waiting
   * pills and the Overview line link here, so "show me the record" is one URL whichever tab it starts
   * from, and survives a reload.
   */
  readonly record = input<string | undefined>();

  /** The help text of the Nodes and Domains cards: resolved here, once the locale is set. */
  protected readonly nodesHelp = t('console.project.nodes_help');
  protected readonly domainsHelp = [t('console.project.domains_help_1'), t('console.project.domains_help_2')];
  /** The two lists' columns, declared once each: a list's head and every row's cell read the same object. */
  protected readonly nodeCols = {
    name: { key: 'name', label: t('console.common.name'), width: 'minmax(0, 1fr)' },
    actions: { key: 'actions', label: t('console.common.actions'), width: 'auto', align: 'end' },
  } satisfies Record<string, KitColumn>;
  protected readonly nodeColumns = Object.values(this.nodeCols);
  protected readonly domainCols = {
    name: { key: 'name', label: t('console.project.col_domain'), width: 'minmax(0, 1.4fr)' },
    status: { key: 'status', label: t('console.project.col_status'), width: 'minmax(0, 1fr)' },
    actions: { key: 'actions', label: t('console.common.actions'), width: 'auto', align: 'end' },
  } satisfies Record<string, KitColumn>;
  protected readonly domainColumns = Object.values(this.domainCols);

  protected readonly TABS = TABS;
  protected readonly current = computed<TabId>(() => TABS.find((t) => t.id === this.tab())?.id ?? 'overview');
  /** A chip's colour → the kit's tone class (design D8). */
  protected readonly tone = toneOf;

  readonly project = signal<Project | null>(null);
  /** The loaded project's id: changes on a new project, not on a reload of the same one (Check DNS). */
  private readonly loadedId = computed(() => this.project()?.id ?? null);
  /**
   * What was observed on the wire, per domain, keyed by domain id.
   *
   * One request per domain WITH THE SWITCH ON and none for the rest, which is what keeps this
   * from being a request per row: observation is opt-in, and a project where nobody has turned it
   * on makes no extra call at all. A domain still loading is simply absent from the map, and the
   * dot reads "not observed yet" until it arrives — the same thing it says for a switch turned on
   * a minute ago, and the same instruction, which is to wait.
   */
  readonly certificates = signal<Record<string, CertificateState>>({});
  readonly verification = signal<VerificationResult | null>(null);
  readonly verifying = signal(false);
  readonly verifyError = signal<string | null>(null);
  /**
   * The automatic check's request itself failed — the network, not the resolver.
   *
   * It is kept apart from `verifyError` on purpose: `verifyError` is a banner, and a banner is
   * the right answer to a button somebody pressed and the wrong one to a check that runs whenever
   * this screen opens. A lookup that fails degrades the rows it concerns and never the page
   * (design D1), so this only turns the chips into "could not check".
   */
  readonly checkFailed = signal(false);
  readonly error = signal<string | null>(null);

  protected readonly NOT_PERMITTED = NOT_PERMITTED;

  /** Whether this session may change this project's inventory — nodes and domains. */
  readonly canWrite = computed(() => may(this.project(), CAN_WRITE));

  /**
   * Whether this session may delete the project.
   *
   * A different permission from canWrite and deliberately so: emptying a project and destroying it
   * are not the same power. `project.admin` is not granted per object at all — it follows
   * membership of the account's unrestricted role (design P14), which is why somebody who may
   * delete every domain in a project may still not delete the project.
   */
  readonly canAdmin = computed(() => may(this.project(), CAN_ADMIN_PROJECT));

  /**
   * The record row a "waiting" pill or the Overview line asked to see: the DNS panel scrolls to it
   * and tints it for a moment. A new object per press, so pressing the same domain twice works.
   */
  readonly recordFocus = signal<RecordFocus | null>(null);
  private focusTimer: ReturnType<typeof setTimeout> | undefined;

  readonly deleting = signal(false);
  /**
   * Kept apart from `error`, which renders at the top of the page. The refusal this one carries —
   * a project that still holds domains — answers a button at the BOTTOM, and a message five
   * screens above the control that produced it is a message nobody reads.
   */
  readonly deleteError = signal<string | null>(null);

  /** The slug is in the breadcrumb right above, so the subtitle is the counts alone. */
  readonly subtitle = computed(() => {
    const p = this.project();
    if (!p) return null;
    const nodes = p.nodes?.length ?? 0;
    const domains = p.domains?.length ?? 0;
    return `${t('console.projects.count_node', { n: nodes })} · ${t('console.projects.count_domain', { n: domains })}`;
  });

  /**
   * How many project keys exist, for the checklist's third step; null until asked.
   *
   * The ONE request this page adds over the single-page version, and only on Overview: the checklist
   * cannot say whether a key exists without asking, and the keys panel that knows lives on another
   * tab. It is the same read that panel makes, and a failure leaves the step "to do", which is the
   * conservative answer.
   */
  readonly keyCount = signal<number | null>(null);

  /** The four steps from an empty project to one that answers challenges (domain → CNAME → key → node). */
  readonly steps = computed<{ id: StepId; label: string; done: boolean }[]>(() => {
    const p = this.project();
    const domains = p?.domains ?? [];
    return [
      { id: 'domain', label: t('console.project.step_domain'), done: domains.length > 0 },
      // Activation, from the stored stamps: the delegation has been seen at least once.
      { id: 'cname', label: t('console.project.step_cname'), done: domains.some((d) => !!d.lastSuccessAt) },
      { id: 'key', label: t('console.project.step_key'), done: (this.keyCount() ?? 0) > 0 },
      { id: 'node', label: t('console.project.step_node'), done: (p?.nodes?.length ?? 0) > 0 },
    ];
  });

  /**
   * The first step not done, or null once all are. Only its action is primary, wherever it appears
   * on the page — three filled buttons (Add node, Add domain, New key) made none of them the answer
   * to "what do I do now".
   */
  readonly nextStep = computed<StepId | null>(() => this.steps().find((s) => !s.done)?.id ?? null);

  /** How many domains stand between this project and its deletion. */
  readonly domainsLeft = computed(() => this.project()?.domains?.length ?? 0);

  /** The remedy while domains block the delete, or null when none do. */
  private readonly domainsRemedy = computed(() => {
    const n = this.domainsLeft();
    if (!n) return null;
    return t('console.project.delete_domains_first', { n });
  });

  /** Why Delete project is disabled, or null when it is not. */
  readonly deleteBlocked = computed(() => (this.canAdmin() ? this.domainsRemedy() : NOT_PERMITTED));

  /** The line under "Delete project": the remedy while domains block it, else what it destroys. */
  readonly deleteHint = computed(() => this.domainsRemedy() ?? t('console.project.delete_hint'));

  /**
   * The domains whose CNAME we have not seen (waiting) or no longer see (not resolving): the ones
   * that cannot get, or will not renew, a certificate. From the stored state, like their pills.
   */
  readonly attention = computed(() => (this.project()?.domains ?? []).filter((d) => activationChip(d).colour !== 'green'));

  /** The domain table's order: the domains that need somebody first, the rest as the API sent them. */
  readonly sortedDomains = computed(() => {
    const domains = this.project()?.domains ?? [];
    const needs = new Set(this.attention());
    return [...domains.filter((d) => needs.has(d)), ...domains.filter((d) => !needs.has(d))];
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.focusTimer));
    // The key count, read when Overview is shown for a loaded project — and again on every return
    // to it, because keys are made on the Keys tab and the checklist must not lag behind them.
    // `?record=` once the project (and so the records table) is there: mark that row.
    effect(() => {
      const name = this.record();
      if (!name || !this.loadedId() || this.current() !== 'domains') return;
      untracked(() => this.markRecord(name));
    });
    effect(() => {
      const id = this.project()?.id;
      if (!id || this.current() !== 'overview') return;
      untracked(() => this.loadKeyCount(id));
    });
  }

  private loadKeyCount(id: string): void {
    this.api.get<ApiKey[]>(`/projects/${id}/keys`).subscribe({
      next: (keys) => {
        if (this.project()?.id === id) this.keyCount.set(keys?.length ?? 0);
      },
      // A failure leaves the key step "to do", the conservative answer — and shows the checklist,
      // which also carries the only Add node while the project has none.
      error: () => {
        if (this.project()?.id === id) this.keyCount.set(0);
      },
    });
  }

  /** A node's addresses as one line: "192.0.2.10 · 2001:db8::10". */
  addresses(n: LBNode): string {
    return [n.ipv4, n.ipv6].filter(Boolean).join(' · ') || '—';
  }

  /** Switches tab, as the tab row's links do. */
  go(tab: TabId): void {
    void this.router.navigate([], { queryParams: { tab }, queryParamsHandling: 'merge' });
  }

  /**
   * From a domain that needs its CNAME to the record that fixes it: the Domains & DNS tab, the
   * record row scrolled into view and tinted for a moment (the DNS panel does the scrolling).
   */
  showRecord(d: Domain): void {
    // The same record asked for again leaves the URL as it is, so no input changes: mark it directly.
    if (this.current() === 'domains' && this.record() === d.challengeName) this.markRecord(d.challengeName);
    else void this.router.navigate([], { queryParams: { tab: 'domains', record: d.challengeName } });
  }

  /** Marks one record row: the panel scrolls to it, focuses it and tints it for a moment. */
  private markRecord(name: string): void {
    this.recordFocus.set({ name });
    clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => this.recordFocus.set(null), 2500);
  }

  /** The checklist's CNAME step: the first domain still waiting, or just the tab. */
  showFirstRecord(): void {
    const d = this.attention()[0];
    if (d) this.showRecord(d);
    else this.go('domains');
  }

  ngOnChanges(): void {
    // The id is a routed input and this component is reused across ids, so the previous
    // project's answers have to go before the new one's arrive — a stale chip is a claim about
    // somebody else's DNS.
    this.verification.set(null);
    this.checkFailed.set(false);
    this.certificates.set({});
    this.keyCount.set(null);
    this.load();
    // NO AUTOMATIC CHECK, which reverses design D1 and is worth stating rather than leaving as an
    // absence. D1 argued that opening the screen should ask DNS, because a customer who had
    // mistyped a CNAME would otherwise read "never validated" — a phrase that sounds like "nothing
    // has happened yet" and means "this will never work".
    //
    // What changed is that the screen now ANSWERS THE QUESTION WITHOUT ASKING DNS. The records a
    // domain needs are known from the project read alone, and the DNS panel prints all of them on
    // open; the check adds a second column saying what is published. D1's customer is no longer
    // staring at an empty screen wondering what to do — they are looking at the exact lines to
    // publish — so the argument for spending a query per name on every screen open, against a
    // recursor we do not own, on behalf of somebody who did not ask, is gone with it.
  }

  load(then?: () => void): void {
    // One request where there were two. The project read carries its own domains now, so the
    // second call that fetched the parent's name for a breadcrumb has nothing left to fetch.
    this.api.get<Project>(`/projects/${this.id()}`).subscribe({
      next: (p) => {
        this.project.set(p);
        this.loadCertificates(p);
        then?.();
      },
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  /**
   * What each observed domain's dot is coloured by.
   *
   * A FAILURE HERE IS SILENT. The state read is one request per observed domain and it colours a
   * dot; a banner for it would put the whole screen into an error state because one dot could not
   * be filled in, and the dot already has an honest answer for "we do not know", which is grey.
   * The screen is reused across ids, so a late answer is dropped rather than painted onto another
   * project's rows.
   */
  private loadCertificates(p: Project): void {
    const asked = this.id();
    for (const d of p.domains ?? []) {
      if (!d.observeTls) continue;
      this.api.get<CertificateState>(`/domains/${d.id}/certificate`).subscribe({
        next: (s) => {
          if (this.id() !== asked) return;
          this.certificates.update((m) => ({ ...m, [d.id]: s }));
        },
        error: () => undefined,
      });
    }
  }

  /**
   * Check DNS, the tab's one check — which is also what brings a domain online (design
   * domain-activation task 4.3).
   *
   * It posts, and the POST records what it saw. Pressing it is the difference between a customer
   * who has just published their CNAME waiting out the poller's interval and being answerable now.
   * There is no way to hurt yourself with it: a check that fails to see a delegation records only
   * that we looked, and never takes an active domain offline (A3). No `?records=`: it asks for
   * the CNAME and the CAA answers together, because there is one button (review round 2).
   *
   * A deployment with no resolver is not an error — the route answers "not checked" for every row
   * rather than refusing (design D4).
   */
  checkNow(): void {
    // The screen is reused across ids and this request takes as long as DNS does, so an answer can
    // arrive after somebody has navigated to another project. Dropping it is the whole fix: an
    // answer for the project somebody has just left would otherwise colour the dots of this one.
    const asked = this.id();
    this.verifying.set(true);
    this.verifyError.set(null);
    this.api.post<VerificationResult>(`/projects/${asked}/verification`).subscribe({
      next: (v) => {
        this.verifying.set(false);
        if (this.id() !== asked) return;
        this.checkFailed.set(false);
        this.verification.set(v);
        // The check has just changed the stored activation stamps, and the rows on screen still
        // carry the old ones. Reloading is what turns "waiting for delegation" into "active" in
        // front of the person who published the record ten seconds ago.
        this.load();
      },
      error: (err) => {
        this.verifying.set(false);
        if (this.id() !== asked) return;
        this.checkFailed.set(true);
        this.verifyError.set(apiErrorMessage(err));
      },
    });
  }

  /**
   * What the service will actually do for this domain, from the state it has stored (design
   * domain-activation A1). Deliberately not derived from the live check beside it: `/present`
   * consults the stored stamps and nothing else, so this is the only honest answer to "will a
   * renewal work right now".
   */
  activation(d: Domain): StatusChip {
    return activationChip(d);
  }

  /**
   * When we last looked, as a line appended to the activation chip's tooltip.
   *
   * It used to be a paragraph under the chip on every row. That spent a line of vertical space in
   * every row on a date that matters for the few rows where something is wrong, and it made the
   * row height depend on whether a domain had ever been checked — so a table of ten domains had
   * two different row heights for no reason a reader could name.
   *
   * The wording is unchanged and so is the reasoning behind it: "since when", never "how many
   * failures", because the question anybody actually asks is how long this has been true and the
   * timestamp answers it exactly (design A1). No deadline is stated, because there is none —
   * nothing is ever switched off for this (A3).
   */
  lookedAt(d: Domain): string {
    if (d.lastSuccessAt && this.stoppedResolving(d)) {
      return `\n${t('console.project.last_seen', { time: exactTime(d.lastSuccessAt) })}`;
    }
    if (d.lastCheckedAt) {
      return `\n${t('console.project.last_looked', { time: exactTime(d.lastCheckedAt) })}`;
    }
    return `\n${t('console.project.not_looked')}`;
  }

  /**
   * The last look did not find the delegation — we checked after we last saw it.
   *
   * This is what makes "since when" sayable from two timestamps and no counter: `lastSuccessAt`
   * is the moment it was last there, and its distance from now is the answer to the only question
   * anybody asks (design A1). It is never a countdown; nothing is switched off for it (A3).
   */
  stoppedResolving(d: Domain): boolean {
    if (!d.lastSuccessAt || !d.lastCheckedAt) return false;
    return Date.parse(d.lastCheckedAt) > Date.parse(d.lastSuccessAt);
  }

  /**
   * A dot per record type this domain HAS (design G3).
   *
   * Null is "no dot at all", never a grey one. CAA appears only where an issuer is configured for
   * the deployment — the domain says so by carrying `expectedCaa`, so this is answerable without
   * a check having run, and with no issuer there is nothing to authorise and so nothing about CAA
   * that is true or false here. TLS appears only where somebody turned the switch on: we have not
   * connected to anything, and a grey dot would claim we meant to.
   */
  checks(d: Domain): { delegation: StatusChip; caa: StatusChip | null; tls: StatusChip | null } {
    const a = this.answerFor(d);
    return {
      // Whether this domain has an alias at all is known from the row itself, not from the
      // check: without one there is no target, nothing is ever asked, and the dot would sit at
      // "not checked" forever unless it says why.
      delegation: delegationChip(a.delegation.status, !!d.aliasLabel),
      caa: d.expectedCaa?.length ? caaChip(a.caa?.status ?? (this.checkFailed() ? 'undetermined' : 'not-checked')) : null,
      // The band is the SERVICE's (G9). A domain whose state has not arrived is `unobserved`,
      // which is the same grey and the same instruction as one whose first pass has not run.
      tls: d.observeTls ? certificateChip(this.certificate(d)?.band ?? 'unobserved') : null,
    };
  }

  /** A dot's tooltip: the verdict, then the sentence behind it. The dot itself carries no word. */
  title(chip: StatusChip): string {
    return dotTitle(chip);
  }

  /** What was observed for this domain, or null while the read is in flight or has failed. */
  certificate(d: Domain): CertificateState | null {
    return this.certificates()[d.id] ?? null;
  }

  /**
   * This row's answer for both DNS record types, or the state we are in when none arrived.
   *
   * Three things are folded together here on purpose:
   *
   *   - A request that FAILED is "could not check" — we looked and could not. One still in
   *     flight, or a deployment without a resolver, is "not checked": we have not looked, and
   *     that must never read as a fault in the customer's setup (design D4).
   *   - A failed re-check degrades an answer we already have rather than leaving it standing.
   *     The previous answer is kept only for its SHAPE — which record types this domain has —
   *     because the alternative is the CAA dot vanishing from a row that said "blocks us" a
   *     second ago. Its statuses are not kept: an answer we could not refresh is not an answer.
   *   - THE TARGET IS NOT IN HERE ANY MORE. It used to be dug out of the project's DNS plan by
   *     matching the challenge name, so a dialog opened before the plan arrived could not say
   *     what to publish. It is a field on the domain now (task 11.2), which the dialogs read
   *     directly — which record a domain needs is knowable without asking DNS anything, and this
   *     is what keeps it that way.
   */
  private answerFor(d: Domain): { delegation: RecordCheck<DelegationStatus>; caa: RecordCheck<CAAStatus> | null } {
    const answered = domainCheckFor(d.id, this.verification());
    const failed = this.checkFailed();
    if (answered) {
      return {
        delegation: failed ? { ...answered.delegation, status: 'undetermined' } : answered.delegation,
        caa: answered.caa ? (failed ? { ...answered.caa, status: 'undetermined' } : answered.caa) : null,
      };
    }
    return {
      delegation: { name: d.challengeName, status: failed ? 'undetermined' : 'not-checked' },
      caa: null,
    };
  }

  /**
   * The three dialogs behind the three dots (design G7).
   *
   * One per record type, because a single dialog covering all of them has to lead with a section
   * the reader did not click on. Each carries THIS domain's own values: the general instructions
   * are in `docs/`, and what is missing at the moment somebody is confused is their own value,
   * which a documentation page cannot know.
   */
  explainDelegation(d: Domain): void {
    openDelegationHelpModal(this.dialogs, { domain: d, delegation: this.answerFor(d).delegation });
  }

  explainCaa(d: Domain): void {
    openCaaHelpModal(this.dialogs, { domain: d, caa: this.answerFor(d).caa });
  }

  explainCertificate(d: Domain): void {
    openCertificateModal(this.dialogs, {
      domain: d,
      // Nothing observed yet is an empty list rather than an absence the dialog has to test for,
      // and the server name is the one we would ask for — the test hostname on a wildcard.
      state: this.certificate(d) ?? {
        serverName: d.tlsTestHost || d.name,
        band: 'unobserved',
        addresses: [],
      },
    });
  }

  editNode(n: LBNode): void {
    void openNodeEditModal(this.dialogs, n).closed.then((updated) => {
      if (!updated) return;
      // The addresses are what an observation connects to, so the states this reloads are the
      // ones that just became about somewhere else.
      this.load();
    });
  }

  /**
   * Adds a node, then puts the focus on its row. Opened from the checklist, the button that opened
   * the dialog goes away with the step it belonged to, and the dialog's fallback would land on the
   * checklist's next button — a keyboard user sent back up the page, away from what they made.
   */
  createNode(): void {
    void openNodeCreateModal(this.dialogs, this.id()).closed.then((created) => {
      if (!created) return;
      this.load(() => afterNextRender(() => this.focusNode(created.id), { injector: this.injector }));
    });
  }

  /** The new node's first action, else its row; the Nodes heading when the row is not there. */
  private focusNode(id: string): void {
    const root = this.host.nativeElement;
    const row = Array.from(root.querySelectorAll<HTMLElement>('.kit-data-row[data-node]')).find((tr) => tr.dataset['node'] === id);
    const target = row?.querySelector<HTMLElement>('button:not([disabled])') ?? row ?? root.querySelector<HTMLElement>('#nodes-h');
    if (!target) return;
    if (!target.matches('button')) target.setAttribute('tabindex', '-1');
    target.focus();
  }

  addDomain(): void {
    void openDomainEditor(this.dialogs, this.project()!.id).closed.then((created) => {
      if (!created) return;
      this.load();
      // NO RE-CHECK. The answers are keyed by NAME, so a domain that has just been added simply
      // has none and its rows read "not checked yet" — which is true, and is the same thing the
      // screen says about every row before somebody presses the button. Re-running here would be
      // the automatic pass coming back through a side door, and it would spend a query on every
      // OTHER name to fill in the one that changed.
    });
  }

  async deleteNode(n: LBNode): Promise<void> {
    const ok = await confirm(this.dialogs, {
      title: t('console.project.delete_node_title', { label: n.label }),
      message: t('console.project.delete_node_message'),
      okText: t('console.common.delete'),
      danger: true,
    });
    if (!ok) return;
    this.api.delete(`/nodes/${n.id}`).subscribe({
      next: () => this.load(),
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  /**
   * The observation switch, opened from the row rather than only from "Add domain" — a switch
   * that could only be set at creation would be a switch nobody could turn on for a domain they
   * already have (design G-corrected 9.1). Reloads on save so the dot for this domain reflects
   * the new setting immediately rather than after the next poll.
   */
  domainSettings(d: Domain): void {
    void openDomainSettings(this.dialogs, d).closed.then((updated) => {
      if (!updated) return;
      this.load();
    });
  }

  async deleteDomain(d: Domain): Promise<void> {
    const ok = await confirm(this.dialogs, {
      title: t('console.project.delete_domain_title', { name: d.name }),
      message: t('console.project.delete_domain_message'),
      okText: t('console.common.delete'),
      danger: true,
    });
    if (!ok) return;
    this.api.delete(`/domains/${d.id}`).subscribe({
      next: () => {
        // The deleted domain's rows go with it, and any answer that was about it goes unread —
        // rows are matched by name, and the name is no longer on the screen.
        this.load();
      },
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  /**
   * Delete the project, then leave — the screen is about an object that no longer exists, and
   * reloading it would show its own 404.
   *
   * The list is navigated to rather than `history.back()`: this screen is reached from the
   * switcher and from a bookmark as well as from the list, and back would return some people to
   * the page they had just destroyed.
   */
  async deleteProject(p: Project): Promise<void> {
    if (!this.canAdmin() || this.deleting()) return;
    const ok = await confirm(this.dialogs, {
      title: t('console.project.delete_project_title', { name: p.name }),
      message: t('console.project.delete_project_message'),
      okText: t('console.common.delete'),
      danger: true,
    });
    if (!ok) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    this.api.delete(`/projects/${p.id}`).subscribe({
      next: () => {
        this.deleting.set(false);
        void this.router.navigate(['/projects']);
      },
      error: (err) => {
        this.deleting.set(false);
        this.deleteError.set(apiErrorMessage(err));
      },
    });
  }
}
