import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { CAAStatus, DelegationStatus, Domain, DomainCheck, HelpHintComponent, Tooltip, t, TranslatePipe } from '@acme/shared';
import { CopyButton } from '@acme/shared';
import { toneOf } from '@acme/shared';
import { DataCell, DataList, Icon } from '@pico/pico-uikit';
import type { KitColumn } from '@pico/pico-uikit';
import { StatusChip, activationChip, caaChip, delegationChip, dotTitle } from './domain-status';

/** One DNS list's columns: the three by name, and the list in order. */
type DnsCols = { name: KitColumn; value: KitColumn; found: KitColumn; all: KitColumn[] };

/** A request to bring one record row into view and mark it: a new object per press, so pressing the
 *  same domain twice scrolls twice. */
export interface RecordFocus {
  name: string;
}

/**
 * One row of a record table: the name, what belongs there, and — once somebody has asked — what is
 * actually there.
 *
 * `expected` is a list because a CAA row is two lines, `issue` and `issuewild`; joining them into
 * one string would produce a zone file that does not parse.
 *
 * `chip` is null until a check has run. It is not "unknown as a status": there is a genuine
 * difference between a row nobody has looked at and a row we looked at and could not resolve, and
 * a fifth grey state would have hidden it.
 */
interface RecordRow {
  name: string;
  /** What goes in a provider's "target" / "value" box: the rdata alone, one per record. */
  values: string[];
  /** The same records as whole zone-file lines, for a zone file or an API that takes one. */
  expected: string[];
  found: string;
  chip: StatusChip | null;
  /** The domains this one record is for, so a table of two rows explains eight domains. */
  covers: string[];
  /** A covered domain is waiting or not resolving by its stored state: urgent before any check. */
  pending?: boolean;
}

/**
 * THE DNS PANEL, BACK — for two record types, and answering DNS only when asked.
 *
 * A panel like this existed and was deleted (design G2). Most of it should stay deleted: it
 * rendered a whole PLAN, address records for every node included, and those could only ever
 * discover that a customer disagreed with addresses the same customer had typed into the Nodes
 * panel — a check whose only possible finding is that somebody contradicted themselves. It also
 * carried a verdict column restating the dots on the domain rows above it.
 *
 * What went with it was the one thing nothing else does: PRINT THE RECORD. A dot says a name is
 * wrong; it does not say what the line should read. That was tolerable while the answer was one
 * CNAME whose target already sits on the domain row, and it is not tolerable now that the CAA
 * answer is a two-line record carrying a parameter most people have never published.
 *
 * So: no A, no AAAA, no zone download, no verdict column. Two tables, each printing the record a
 * name needs beside the record it has.
 *
 * WHAT IS SHOWN WITHOUT ASKING DNS ANYTHING. Both tables render in full from the project read
 * alone — every name, every line to publish. That is the half a customer setting a domain up
 * actually needs, and it is knowable without a single lookup, so it must not wait behind one. The
 * Found column and the dots are the other half, they cost a query per name against somebody's
 * recursor, and they appear when the button is pressed and not before. Nothing on this screen
 * queries DNS on its own any more.
 *
 * The two tables are separate because the two questions are. A delegation is per DOMAIN and is
 * judged by whether it is there. CAA is per REGISTRABLE NAME — one set covers every host under it,
 * so eight domains under example.com are one row — and is judged by how little it leaves open. One
 * table with a Type column would have made those look like one list with a filter on it.
 */
@Component({
  selector: 'app-dns-records-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HelpHintComponent, Tooltip, CopyButton, TranslatePipe, DataList, DataCell, Icon],
  template: `
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div class="kit-bar-start">
          <h2>
            {{ 'console.dns.heading' | t }}
            <app-help-hint
              [heading]="'console.dns.heading' | t"
              [paragraphs]="helpParagraphs"
            />
          </h2>
        </div>
      </header>

      @if (!rowCount()) {
        <p class="kit-empty">{{ 'console.dns.add_domain' | t }}</p>
      }

      <!--
        THREE COLUMNS, EACH ONE THING TO COPY OR READ (review round 2). The record used to be one
        zone-file line in a code box, which is what a zone file wants and not what a provider's form
        wants: those ask for the name and the target in two boxes. So the name and the value are
        columns of their own, each with its own copy button, and the whole line is one secondary copy
        per table. Names wrap at dots only (see segments()) and are never clipped: a challenge name
        cut short is one somebody copies wrong. Found is the pill alone; what was found is in its
        tooltip, so a check changes a colour and never a row height.
      -->
      @for (t of tables(); track t.kind) {
        <div class="kit-toolbar">
          <h3>
            {{ t.title }}
            @if (t.kind === 'delegation') {
              <app-help-hint
                [heading]="'console.dns.delegation' | t"
                [paragraphs]="delegationHelpParagraphs"
              />
            } @else {
              <app-help-hint
                #caaHelp
                [heading]="'console.dns.caa' | t"
                [paragraphs]="caaHelpParagraphs"
              >
                <p class="title">{{ 'console.dns.account_url_title' | t }}</p>
              <!-- It names us as the party the record defends against: the delegation is exactly what
                   would make such issuance possible, and saying so plainly is the point. -->
              <p>{{ 'console.dns.account_url_body' | t }}</p>
              <p>{{ 'console.dns.traefik' | t: { file: 'acme.json', placeholder: 'YOUR-ACME-ACCOUNT-URL' } }}</p>
              <div class="kit-code cmd"><span>{{ accountUriCommand }}</span><app-copy-button [value]="accountUriCommand" [label]="'console.dns.copy_command' | t" /></div>
              <p>{{ 'console.dns.other_clients' | t: { lego: 'accounts/…/account.json', certbot: '/etc/letsencrypt/accounts/', certmanager: 'status.acme.uri' } }}</p>
                          </app-help-hint>
              <span class="kit-pill optional">{{ 'console.dns.optional' | t }}</span>
            }
          </h3>
          <span class="end zone kit-hint">
            {{ 'console.dns.zone_file' | t }}
            <app-copy-button [value]="zoneFile(t.rows)" [label]="'console.dns.copy_zone' | t: { table: t.title }" />
          </span>
        </div>
        <!-- The same columns on both lists, so Delegation and CAA line up under each other, and fixed
             widths so a check that fills the Found column moves nothing. -->
        <kit-data-list class="records" [class.delegation]="t.kind === 'delegation'" [class.caa]="t.kind === 'caa'"
          [columns]="colsFor(t.valueHead).all" [label]="t.title">
          @for (r of t.rows; track r.name) {
            <div class="kit-row kit-data-row" role="row" [attr.data-record]="r.name" [class.flash]="focused() === r.name" tabindex="-1">
              <kit-data-cell [column]="colsFor(t.valueHead).name" class="name">
              <div class="copyable">
                <span class="kit-mono wrap">@for (s of segments(r.name); track $index) {@if (s.trim()) {<span class="seg">{{ s }}</span><wbr />} @else {{{ s }}}}</span>
                <app-copy-button [value]="r.name" [label]="'console.dns.copy_name' | t: { name: r.name }" />
              </div>
              <div class="kit-hint kit-clip covers" [appTooltip]="'console.dns.covers_tip' | t: { list: r.covers.join(', ') }">{{ r.covers.join(', ') }}</div>
              </kit-data-cell>
              <kit-data-cell [column]="colsFor(t.valueHead).value">
              <div class="values">
                <!-- A placeholder in the value (accounturi=YOUR-ACME-ACCOUNT-URL) is marked where it
                     sits, and one "replace" pill under the values opens how to find the real one
                     (one per row, and under rather than beside so the value keeps its width): a value copied as printed would be published wrong. -->
                @for (v of r.values; track v) {
                  <div class="copyable">
                    <span class="kit-mono wrap">@for (s of pieces(v); track $index) {@if (s.parts) {<span class="seg">@for (x of s.parts; track $index) {@if (x.ph) {<mark class="ph">{{ x.t }}</mark>} @else {{{ x.t }}}}</span><wbr />} @else {{{ s.t }}}}</span>
                    <app-copy-button [value]="v" [label]="'console.dns.copy_value' | t: { what: t.valueHead, name: r.name }" />
                  </div>
                }
                @if (hasPlaceholder(r)) {
                  <button type="button" class="kit-pill warn replace" [appTooltip]="'console.dns.replace_tip' | t" (click)="openCaaHelp($event)">{{ 'console.dns.replace' | t }}</button>
                }
              </div>
              </kit-data-cell>
              <kit-data-cell [column]="colsFor(t.valueHead).found">
              <div>
                @if (r.chip; as chip) {
                  <span class="kit-pill" [class]="tone(chip)" [appTooltip]="foundTitle(r, chip)" tabindex="0">{{ chip.label }}</span>
                } @else {
                  <!-- Before anybody has pressed the button: a neutral pill of the same shape as
                       the verdict that replaces it, so the check changes a colour, not a layout. -->
                  <span class="kit-pill">{{ 'console.dns.not_checked' | t }}</span>
                }
              </div>
              </kit-data-cell>
            </div>
          }
        </kit-data-list>
      }

      @if (rowCount()) {
        <!-- The whole zone file, every line of both lists, CLOSED until somebody wants to read or copy it at once. -->
        <fieldset class="kit-form-section zone-file">
          <legend>
            <span class="zone-head">
              <button type="button" class="zone-toggle" [attr.aria-expanded]="zoneOpen()" (click)="zoneOpen.set(!zoneOpen())">
                <kit-icon [name]="zoneOpen() ? 'chevron-down' : 'chevron-right'" />
                {{ 'console.dns.zone_section' | t }}
              </button>
              <app-copy-button [value]="zoneText()" [label]="'console.dns.copy_zone_all' | t" />
            </span>
          </legend>
          @if (zoneOpen()) {
            <textarea class="zone-text" rows="6" readonly spellcheck="false" [attr.aria-label]="'console.dns.zone_section' | t" [value]="zoneText()"></textarea>
          }
        </fieldset>
      }

      @if (caa().length) {
        <!--
          Under the CAA table and CLOSED: "where do I get an account URL" is one answer for the whole
          project, needed once, by the few who publish CAA at all. Traefik gets the worked example —
          its account URI is the hardest to find (inside a JSON file most people only ever chmod 600);
          the others get a pointer.
        -->
      }
    </section>
  `,
  styleUrl: './dns-records-panel.component.css',
})
export class DnsRecordsPanelComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The CAA help, which also says how to find the ACME account URL; the "replace" pill opens it. */
  private readonly caaHelp = viewChild<HelpHintComponent>('caaHelp');
  protected openCaaHelp(e: Event): void {
    // Next to the pill that was pressed, not up by the table's "?".
    this.caaHelp()?.show(e.currentTarget as HTMLElement);
  }

  /** A shell command, not prose: the same text in every language, so it is code here and not a message. */
  /** The three columns, declared once per value head: the head and every row read the same objects. */
  private readonly colCache = new Map<string, DnsCols>();
  protected colsFor(valueHead: string): DnsCols {
    let cols = this.colCache.get(valueHead);
    if (!cols) {
      const named = {
        name: { key: 'name', label: t('console.dns.col_name'), width: 'minmax(0, 1fr)' },
        value: { key: 'value', label: valueHead, width: 'minmax(0, 1.4fr)' },
        found: { key: 'found', label: t('console.dns.col_found'), width: '10.5rem' },
      } satisfies Record<string, KitColumn>;
      cols = { ...named, all: Object.values(named) };
      this.colCache.set(valueHead, cols);
    }
    return cols;
  }
  protected readonly accountUriCommand = "jq -r '.[].Account.Registration.uri' acme.json";

  readonly helpParagraphs = [
    t('console.dns.help_1'),
    t('console.dns.help_2'),
  ];
  readonly delegationHelpParagraphs = [
    t('console.dns.delegation_help_1'),
    t('console.dns.delegation_help_2'),
    t('console.dns.delegation_help_3'),
  ];
  readonly caaHelpParagraphs = [
    t('console.dns.caa_help_1'),
    t('console.dns.caa_help_2'),
  ];

  /** The project's domains. Everything in the Name and Value columns comes from here. */
  readonly domains = input<Domain[]>([]);
  /** The last check's answers, per domain; null until somebody has pressed Check DNS. */
  readonly checks = input<DomainCheck[] | null>(null);
  /** The row to scroll to and mark — set by a "waiting for delegation" pill on the domain table. */
  readonly focus = input<RecordFocus | null>(null);

  /** The token the service puts where the customer's ACME account URL belongs (inventory.AccountURIPlaceholder). */
  protected readonly PLACEHOLDER = 'YOUR-ACME-ACCOUNT-URL';
  protected hasPlaceholder(r: RecordRow): boolean {
    return r.values.some((v) => v.includes(this.PLACEHOLDER));
  }

  /**
   * A value cut like segments(), each piece further split around the placeholder so the template can
   * mark it. The placeholder has no dot or space, so it never straddles two pieces and the value still
   * wraps only where it did (never between `accounturi=` and the token).
   */
  protected pieces(text: string): { t: string; parts?: { t: string; ph: boolean }[] }[] {
    return this.segments(text).map((t) =>
      t.trim()
        ? { t, parts: t.split(this.PLACEHOLDER).flatMap((x, i) => [...(i ? [{ t: this.PLACEHOLDER, ph: true }] : []), ...(x ? [{ t: x, ph: false }] : [])]) }
        : { t },
    );
  }

  /** The marked row's name, for the template. */
  protected readonly focused = computed(() => this.focus()?.name ?? null);

  /**
   * A name or value cut into the pieces it may wrap between: each piece ends at a dot, and runs of
   * spaces are pieces of their own. The template puts a <wbr> after every piece and keeps each one
   * on a line, so `_acme-challenge.static.shop.example.com` wraps as `_acme-challenge.static.` /
   * `shop.example.com` and never as `_acme-chal` / `lenge…` (a browser also breaks at hyphens).
   */
  protected segments(text: string): string[] {
    return text.match(/[^.\s]*\.|\s+|[^.\s]+/g) ?? [];
  }
  /** A chip's colour as a kit tone: green → ok, orange → warn, red → bad, default → neutral. */
  protected tone(chip: StatusChip): string {
    return toneOf(chip.colour);
  }
  /** The pill's tooltip: the verdict and its sentence, then what was found — the value is not on the row. */
  protected foundTitle(r: RecordRow, chip: StatusChip): string {
    return r.found ? `${dotTitle(chip)}\n${t('console.dns.found_line', { found: r.found })}` : dotTitle(chip);
  }
  /** Whether the zone file section is open; it starts closed. */
  protected readonly zoneOpen = signal(false);
  /** Every line of both lists, as one zone file. */
  protected readonly zoneText = computed(() => this.tables().flatMap((t) => t.rows.flatMap((r) => r.expected)).join('\n'));
  /** Every line of one table, as a zone file takes them. */
  protected zoneFile(rows: RecordRow[]): string {
    return rows.flatMap((r) => r.expected).join('\n');
  }

  /** The two tables, each only when it has rows: the template draws both from one block. */
  /**
   * Once a check has answered, the rows that need somebody come first — wrong (red), then missing
   * (amber), then could-not-check — so a table of twenty does not hide its one bad record. Before a
   * check the domains' stored state stands in: a waiting or not-resolving domain's record leads, as
   * its domain does in the table above. A stable sort: rows of one
   * verdict keep their order, and a check that changes nothing moves nothing.
   */
  protected readonly tables = computed(() =>
    [
      { kind: 'delegation', title: t('console.dns.delegation'), valueHead: t('console.dns.col_target'), rows: byUrgency(this.delegations()) },
      { kind: 'caa', title: t('console.dns.caa'), valueHead: t('console.dns.col_value'), rows: byUrgency(this.caa()) },
    ].filter((x) => x.rows.length),
  );

  constructor() {
    // Scroll the marked row into view once it is drawn. The tab may have only just switched, so
    // the row may not exist yet in this turn; a timeout lets it render first.
    effect(() => {
      const name = this.focused();
      if (!name) return;
      setTimeout(() => {
        const row = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('.kit-data-row[data-record]')).find(
          (tr) => tr.dataset['record'] === name,
        );
        row?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        // Focus too, so the keyboard is where the eye was sent: Tab goes on to this row's copy buttons.
        row?.focus({ preventScroll: true });
      });
    });
  }

  /**
   * Whether each table has an answer yet, asked per table rather than per panel.
   *
   * A row's chip is the honest source: it is null exactly when no answer covers that name, which is
   * true both before any check and for a table the last answer did not cover. Reading a panel-wide
   * flag instead would have called a table checked that nobody had checked.
   */
  readonly delegationChecked = computed(() => this.delegations().some((r) => r.chip !== null));
  readonly caaChecked = computed(() => this.caa().some((r) => r.chip !== null));
  readonly rowCount = computed(() => this.delegations().length + this.caa().length);

  /**
   * One row per challenge NAME, not per domain: a wildcard and its base derive the same
   * `_acme-challenge` name, so `*.example.com` and `example.com` are one record. Two rows saying
   * so would be two places to publish it and one of them wrong.
   *
   * A domain whose alias has gone missing carries an empty `cnameTarget` and is skipped — there is
   * no record to print, and a row saying to publish a CNAME to nothing would be an instruction the
   * customer cannot follow for a fault that is ours.
   */
  readonly delegations = computed<RecordRow[]>(() => {
    const answers = this.byName((c) => c.delegation);
    const rows = new Map<string, RecordRow>();
    for (const d of this.domains()) {
      if (!d.cnameTarget) continue;
      const pending = activationChip(d).colour !== 'green';
      const existing = rows.get(d.challengeName);
      if (existing) {
        existing.covers.push(d.name);
        existing.pending ||= pending;
        continue;
      }
      const answer = answers.get(d.challengeName);
      rows.set(d.challengeName, {
        name: d.challengeName,
        values: [`${d.cnameTarget}.`],
        expected: [zoneLine(d.challengeName, 'CNAME', `${d.cnameTarget}.`)],
        found: answer?.found ?? '',
        chip: answer ? delegationChip(answer.status as DelegationStatus) : null,
        covers: [d.name],
        pending,
      });
    }
    return [...rows.values()];
  });

  /**
   * One row per registrable name. Empty, and so absent from the screen entirely, when the
   * deployment configures no issuer: there is then nothing to authorise, and a table asking a
   * customer to publish a record naming no authority would be worse than no table.
   */
  readonly caa = computed<RecordRow[]>(() => {
    const answers = this.byName((c) => c.caa);
    const rows = new Map<string, RecordRow>();
    for (const d of this.domains()) {
      if (!d.caaName || !d.expectedCaa?.length) continue;
      const existing = rows.get(d.caaName);
      if (existing) {
        existing.covers.push(d.name);
        continue;
      }
      const answer = answers.get(d.caaName);
      rows.set(d.caaName, {
        name: d.caaName,
        values: [...d.expectedCaa],
        expected: d.expectedCaa.map((rdata) => zoneLine(d.caaName, 'CAA', rdata)),
        found: answer?.found ?? '',
        chip: answer ? caaChip(answer.status as CAAStatus) : null,
        covers: [d.name],
      });
    }
    return [...rows.values()];
  });

  /**
   * The last check's answers, indexed by the NAME they are about.
   *
   * By name and not by domain id because that is the key the rows are grouped on: a check answers
   * per domain, several domains share one challenge name and every domain under one registrable
   * name shares one CAA set, and the answer for each of those is the same answer. Indexing by name
   * is what lets a row hold one verdict instead of picking one of eight identical ones.
   */
  private byName(pick: (c: DomainCheck) => { name: string; status: string; found?: string } | undefined) {
    const out = new Map<string, { name: string; status: string; found?: string }>();
    for (const c of this.checks() ?? []) {
      const answer = pick(c);
      // `not-checked` IS THE ABSENCE OF AN ANSWER, and dropping it here keeps a row that nobody
      // looked at on the neutral "not checked" pill. The service builds its reply from what a
      // domain needs rather than from what was asked, so a reply can carry a CAA row reading
      // not-checked because nobody looked; keeping it would give that row a verdict pill for a
      // check that never ran.
      //
      // The same status arrives when the deployment configured no verification resolver, and it
      // collapses into the same thing correctly: nobody looked, and the row says so.
      if (answer && answer.status !== 'not-checked') out.set(answer.name, answer);
    }
    return out;
  }
}

/**
 * red → 0, orange → 1, default (could not check) → 2, green and unchecked → 3. An unchecked row of a
 * domain the service has not seen delegated (waiting, not resolving) counts as missing, so before a
 * check the records come in the domain table's order: the ones that need somebody first.
 */
function urgency(r: RecordRow): number {
  if (!r.chip) return r.pending ? 1 : 3;
  return ({ red: 0, orange: 1, default: 2 } as Record<string, number>)[r.chip.colour] ?? 3;
}

function byUrgency(rows: RecordRow[]): RecordRow[] {
  return [...rows].sort((a, b) => urgency(a) - urgency(b));
}

/**
 * A whole zone-file line rather than the rdata alone.
 *
 * Rdata by itself is what an API returns; a line carrying the owner name, a TTL and the type is
 * what somebody publishes. Most DNS interfaces ask for the parts in separate boxes, and splitting
 * a full line into a form is easy — where a reader handed `0 issue "…"` and four empty boxes has
 * to know that CAA rdata has three fields and which is which.
 *
 * The trailing dot on the CNAME target is load-bearing. Without it a provider that appends the
 * zone turns the alias into `k7f2q.edgedns.cloud.shop.example.com`, which is the commonest way a
 * delegation gets published wrong.
 */
function zoneLine(name: string, type: string, rdata: string): string {
  return `${name}.  300  IN  ${type}  ${rdata}`;
}
