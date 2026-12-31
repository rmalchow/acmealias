import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ApiService, CAN_ADMIN_PROJECT, CAN_WRITE, DIALOG_DATA, DelegationStatus, DialogRef, Dialogs, Domain, Project, RecordCheck, VerificationResult } from '@picoalias/shared';
import { DelegationHelpModalComponent } from './delegation-help.modal';
import { ProjectDetailComponent } from './project-detail.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from '../../messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

const ACCOUNT = '00000000-0000-7000-8000-0000000000a1';
const BASE = `/api/v1/accounts/${ACCOUNT}`;

function domain(over: Partial<Domain> = {}): Domain {
  return {
    id: 'd-1',
    projectId: '7',
    name: 'shop.example.com',
    challengeName: '_acme-challenge.shop.example.com',
    aliasId: 'a-1',
    aliasLabel: 'shop-example-com',
    createdAt: '2026-01-01T00:00:00Z',
    // Activated, which is what a domain in a working deployment looks like. The activation chip
    // reads these two directly, so a fixture that left them out would test the "waiting" state
    // on every row without meaning to.
    lastCheckedAt: '2026-01-02T00:00:00Z',
    lastSuccessAt: '2026-01-02T00:00:00Z',
    // What the DNS plan used to carry, on the domain itself (design G2). cnameTarget is what the
    // delegation dialog prints; expectedCaa is what decides whether there is a CAA dot at all,
    // and null here would silently test the "no issuer configured" row instead.
    observeTls: false,
    tlsTestHost: null,
    cnameTarget: 'shop-example-com.svc.example.net',
    // Where the CAA rdata belongs. The DNS panel needs an owner name to print a record at, and a
    // fixture without one silently tests the "no issuer configured" table instead.
    caaName: 'example.com',
    expectedCaa: ['0 issue "letsencrypt.org"', '0 issuewild "letsencrypt.org"'],
    ...over,
  };
}

function project(domains: Domain[] = [domain()]): Project {
  return {
    id: '7',
    slug: 'shop',
    name: 'Shop',
    createdAt: '2026-01-01T00:00:00Z',
    permittedActions: [],
    nodes: [],
    domains,
  } as unknown as Project;
}

function verification(over: Partial<VerificationResult> = {}): VerificationResult {
  return {
    resolver: '10.0.0.1:53',
    domains: [
      {
        domainId: 'd-1',
        name: 'shop.example.com',
        challengeName: '_acme-challenge.shop.example.com',
        aliasId: 'a-1',
        delegation: { name: '_acme-challenge.shop.example.com', status: 'correct' },
        caa: { name: 'example.com', status: 'blocking', found: 'someone.else' },
      },
    ],
    ...over,
  };
}

describe('ProjectDetailComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectDetailComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        // The header renders breadcrumb and tab links, so the component needs a router even though
        // this spec never navigates.
        provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(ApiService).setAccount(ACCOUNT);
  });

  afterEach(() => {
    // A reload of the project re-renders the panels, which ask again; answer those too.
    answerPanels();
    http.verify();
  });

  /**
   * Opens the screen and answers everything but the verification, which the caller drives.
   *
   * ONE read of the project where there used to be two requests — the load balancer, then its
   * parent for a breadcrumb label. The screen and the object are the same thing now, so there is
   * no parent to look up, and this helper is where that shows.
   *
   * The two reporting panels folded in from the screen this one absorbed ask for their own
   * ranges as soon as they render, so they are answered here — emptily. They are not what this
   * spec is about, and an unanswered request fails http.verify() in afterEach.
   */
  function open(p: Project = project(), tab = 'domains') {
    const fixture = TestBed.createComponent(ProjectDetailComponent);
    fixture.componentRef.setInput('id', '7');
    // The page is in tabs now. The Domains tab is where everything this spec asserts is drawn:
    // the domain rows, their dots, Check DNS and the DNS panel.
    fixture.componentRef.setInput('tab', tab);
    fixture.detectChanges();
    http.expectOne(`${BASE}/projects/7`).flush(p);
    // NO PLAN READ. The endpoint it used to call no longer exists, and every call site of it was
    // a 404 that painted an error banner over an operation that had actually succeeded — which
    // is what "the delete button does not work" turned out to be (task 11.1).
    //
    // AND NO VERIFICATION READ, which is the newer half. Opening the screen asks DNS nothing at
    // all; the records a domain needs come from the project read above, and what is published at
    // those names is asked for by a button. A test that wants answers presses it with runCheck().
    // The key and interaction panels, and the usage chart, render on their own tabs once the
    // project has arrived and ask for their own rows. Under the zoneless TestBed (Angular 21
    // onwards) they render without being told to, so whatever asked is answered here, emptily:
    // not what this spec is about.
    fixture.detectChanges();
    answerPanels();
    return fixture;
  }

  function answerPanels() {
    reporting();
    for (const req of http.match((r) => r.url === `${BASE}/projects/7/keys`)) req.flush([]);
    for (const req of http.match((r) => r.url === `${BASE}/projects/7/interactions`)) {
      req.flush([], { headers: { 'X-Total-Count': '0' } });
    }
  }

  /**
   * Presses Check DNS and answers it: the POST that records what it saw, then the reload of the
   * project that shows the stamps it changed (answered with the project already on screen).
   *
   * It takes the fixture rather than reaching for the component so the call site reads like the
   * thing a person does — press, then the answer arrives — which is now the only way any row on
   * this screen acquires a colour.
   */
  function runCheck(fixture: ComponentFixture<ProjectDetailComponent>, answer = verification()) {
    const p = fixture.componentInstance.project();
    fixture.componentInstance.checkNow();
    const req = http.expectOne(`${BASE}/projects/7/verification`);
    req.flush(answer);
    http.expectOne(`${BASE}/projects/7`).flush(p);
    return req;
  }

  /**
   * The usage panel's own read, answered with "nothing recorded" — if it asked: the panel is on
   * the Activity tab, so a test on another tab sees none.
   *
   * There used to be a second, for the inventory-history panel. That panel is gone: it plotted how
   * many nodes and domains the project held over time, which is a chart of numbers this page states
   * exactly a few centimetres above for the only moment that matters.
   */
  function reporting() {
    for (const req of http.match((r) => r.url === `${BASE}/projects/7/usage`)) req.flush({ recorded: false, buckets: [] });
  }

  it('asks DNS nothing at all until somebody asks it to', () => {
    // This REVERSES design D1, which had the screen check on open. The argument for D1 was that a
    // customer with a mistyped CNAME would otherwise read "never validated" and learn nothing; the
    // records panel now prints the exact line to publish without asking anybody, so the empty
    // screen that argument was about does not exist. http.verify() in afterEach is what enforces
    // it: an automatic pass would show up as an unanswered request.
    const fixture = open();
    expect(fixture.componentInstance.verification()).toBeNull();
    expect(fixture.componentInstance.verifying()).toBe(false);
  });

  it('banners a failure and degrades the rows, because every check is one somebody pressed', () => {
    // The old split — no banner for the automatic pass, a banner for the press — had no automatic
    // pass left to draw itself against. A failure now always has somebody waiting on it.
    const fixture = open();
    fixture.componentInstance.checkNow();
    expect(fixture.componentInstance.verifying()).toBe(true);
    http.expectOne(`${BASE}/projects/7/verification`).flush('boom', { status: 500, statusText: 'Server Error' });

    expect(fixture.componentInstance.verifyError()).not.toBeNull();
    expect(fixture.componentInstance.verifying()).toBe(false);
    expect(fixture.componentInstance.checks(domain()).delegation.label).toBe('could not check');
  });

  it('degrades both chips on a failed re-check rather than dropping CAA or keeping a stale verdict', () => {
    // A row that said "blocks us" must not lose its CAA line because a later request failed, and
    // must not go on asserting the old answer either: the banner and the chips would then
    // disagree about whether anything is known.
    const fixture = open();
    runCheck(fixture);
    expect(fixture.componentInstance.checks(domain()).caa?.label).toBe('blocks us');

    fixture.componentInstance.checkNow();
    http.expectOne(`${BASE}/projects/7/verification`).flush('boom', { status: 503, statusText: 'Unavailable' });

    const chips = fixture.componentInstance.checks(domain());
    expect(chips.caa?.label).toBe('could not check');
    expect(chips.delegation.label).toBe('could not check');
  });

  // Check now (design domain-activation task 4.3): the same lookup, against the route that
  // RECORDS what it saw, followed by a reload — because the stamps on screen are what just
  // changed and the person pressing it is watching for exactly that.
  it('records what a check-now saw and reloads the rows it changed', () => {
    const fixture = open();
    fixture.componentInstance.checkNow();
    const req = http.expectOne(`${BASE}/projects/7/verification`);
    expect(req.request.method).toBe('POST');
    req.flush(verification());

    // The reload. Without it the row would still read "waiting for delegation" for a domain
    // the service has just activated.
    http.expectOne(`${BASE}/projects/7`).flush(project());
  });

  // ONE check for the tab (review round 2), where there were three: Recheck (the recorded POST)
  // and a GET per record table. It asks for everything — no ?records= — because there is one
  // button, and expectOne on the bare URL is what asserts that no kind was named.
  it('asks for every record type in the one recorded check', () => {
    const fixture = open();
    expect(runCheck(fixture).request.method).toBe('POST');
    expect(fixture.componentInstance.verifyError()).toBeNull();
    expect(fixture.componentInstance.checks(domain()).caa?.label).toBe('blocks us');
    expect(fixture.componentInstance.checks(domain()).delegation.label).toBe('configured correctly');
  });

  // Waiting is not broken (task 4.1). A domain added five minutes ago has never been seen, and
  // the chip has to say so as an expectation rather than as a fault.
  it('reads a never-seen delegation as waiting, and one that stopped resolving as still active', () => {
    const fixture = open();
    runCheck(fixture);
    const c: ProjectDetailComponent = fixture.componentInstance;

    expect(c.activation(domain({ lastCheckedAt: null, lastSuccessAt: null })).label).toBe('waiting for delegation');
    // Amber (review round 2): it is the state that stops certificates and the one the customer can
    // fix, so it is what stands out on the row — never red, never "failed".
    expect(c.activation(domain({ lastCheckedAt: '2026-02-01T00:00:00Z', lastSuccessAt: null })).colour).toBe('orange');
    expect(c.activation(domain()).label).toBe('active');

    // Checked after it was last seen: we looked and it was gone. It stays active — activation is
    // one-way (A3) — and the row says since when rather than counting down to anything.
    const broken = domain({ lastSuccessAt: '2026-02-01T00:00:00Z', lastCheckedAt: '2026-02-03T00:00:00Z' });
    expect(c.activation(broken).label).toBe('not resolving');
    expect(c.stoppedResolving(broken)).toBe(true);
    expect(c.stoppedResolving(domain())).toBe(false);

    // Check now is offered in both states a check can change (task 4.3). The second one is the
    // person who has just REPAIRED a delegation: gating on "never seen" alone left exactly them
    // with no way to ask, waiting a full settled interval for the chip to go green.
  });

  it('offers one Check DNS for the whole tab, not one per row or per table (reverses G18)', () => {
    // G18 put a Check now on every row and argued the condition away. The reversal is not a
    // rollback to the gated version: the control POSTs /projects/:id/verification, which looks up
    // EVERY domain in the project and records what it saw for all of them. Per row it read as
    // "check this domain" — a promise the request does not keep — and it spun a spinner on one
    // row while the others silently changed underneath it.
    //
    // What G18 was protecting survives: there is no condition. Recheck is offered whenever the
    // project has a domain at all, including when every one of them is active, because an active
    // domain whose certificate expires in nine days is exactly what somebody re-checks.
    const fixture = open();
    runCheck(fixture);
    fixture.detectChanges();
    answerPanels();

    expect(fixture.componentInstance.activation(domain()).label).toBe('active');
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Check DNS');
    // And exactly once, beside Add domain, rather than once per row or once per record table.
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>);
    expect(buttons.filter((b) => b.textContent?.includes('Check DNS')).length).toBe(1);
    expect(text).not.toContain('Recheck');
    expect(text).not.toContain('Check now');
  });

  it('keeps the timestamp, in the chip tooltip rather than in every row', () => {
    // The "Last looked" line under the chip cost a line of vertical space in every row for a date
    // that matters in the few rows where something is wrong — and it made row height depend on
    // whether a domain had ever been checked, so a table of ten had two row heights for no reason
    // a reader could name. The wording and the reasoning are unchanged (design A1): since when,
    // never how many failures, and no deadline because nothing is ever switched off for it (A3).
    const fixture = open();
    runCheck(fixture);
    const c: ProjectDetailComponent = fixture.componentInstance;

    expect(c.lookedAt(domain({ lastCheckedAt: null, lastSuccessAt: null }))).toContain('Not looked at yet');
    expect(c.lookedAt(domain())).toContain('Last looked');
    // Checked after it was last seen: the row says since when it stopped, not that we looked.
    const broken = domain({ lastSuccessAt: '2026-02-01T00:00:00Z', lastCheckedAt: '2026-02-03T00:00:00Z' });
    expect(c.lookedAt(broken)).toContain('Last seen');
  });

  it('shows a dot per record type this domain HAS, and none for the ones it does not', () => {
    // A type this domain does not have gets NO dot rather than a grey one (task 7.3): a grey dot
    // would claim we meant to look. TLS is off here and no issuer is configured on the second
    // row, so each is absent for its own reason.
    const fixture = open(project([domain(), domain({ id: 'd-2', name: 'blog.example.com', expectedCaa: null })]));
    runCheck(fixture);
    const c: ProjectDetailComponent = fixture.componentInstance;

    expect(c.checks(domain()).caa).not.toBeNull();
    expect(c.checks(domain()).tls).toBeNull();
    expect(c.checks(domain({ expectedCaa: null })).caa).toBeNull();
  });

  it('gives a wildcard and its apex one CNAME dot and separate TLS dots (task 12.1)', () => {
    // They share one alias and therefore one delegation, which is why both CNAME dots read the
    // same state. They are different names very often served by different certificates, so the
    // switch, the hostname and the TLS dot are each their own.
    const apex = domain({ id: 'd-1', name: 'example.com' });
    const wild = domain({ id: 'd-2', name: '*.example.com', observeTls: true, tlsTestHost: 'www.example.com' });
    const fixture = open(project([apex, wild]));
    // Only the observed one is asked about, which is what keeps the switch being off free.
    http.expectOne(`${BASE}/domains/d-2/certificate`).flush({
      serverName: 'www.example.com',
      band: 'urgent',
      addresses: [],
    });
    runCheck(
      fixture,
      verification({
        domains: [
          {
            domainId: 'd-1',
            name: 'example.com',
            challengeName: '_acme-challenge.example.com',
            aliasId: 'a-1',
            delegation: { name: '_acme-challenge.example.com', status: 'correct' },
          },
          {
            domainId: 'd-2',
            name: '*.example.com',
            challengeName: '_acme-challenge.example.com',
            aliasId: 'a-1',
            delegation: { name: '_acme-challenge.example.com', status: 'correct' },
          },
        ],
      }),
    );
    // The check reloads the project, which reads the observed domain's state again.
    http.expectOne(`${BASE}/domains/d-2/certificate`).flush({ serverName: 'www.example.com', band: 'urgent', addresses: [] });
    const c: ProjectDetailComponent = fixture.componentInstance;

    expect(c.checks(apex).delegation.colour).toBe('green');
    expect(c.checks(wild).delegation.colour).toBe('green');
    expect(c.checks(apex).tls).toBeNull();
    expect(c.checks(wild).tls?.colour).toBe('red');
  });

  it('names the next setup step on Overview, and makes only its action primary', () => {
    // A domain that has been seen (so the CNAME step is done), no key and no node: the key is next.
    const fixture = open(project(), 'overview');
    fixture.detectChanges();
    answerPanels();
    const c: ProjectDetailComponent = fixture.componentInstance;
    expect(c.keyCount()).toBe(0);
    expect(c.nextStep()).toBe('key');
    fixture.detectChanges();
    const primaries = fixture.nativeElement.querySelectorAll('button.kit-btn.primary');
    expect(primaries.length).toBe(1);
    expect(primaries[0].textContent).toContain('Go to keys');
  });

  it('makes the node step its own Add node, primary once it is next, and the Nodes card plain', () => {
    const fixture = open({ ...project(), permittedActions: [CAN_WRITE] } as Project, 'overview');
    // open() answered the key read with none; a key made since is what puts the node step next.
    fixture.componentInstance.keyCount.set(1);
    fixture.detectChanges();
    expect(fixture.componentInstance.nextStep()).toBe('node');
    const primaries = Array.from(fixture.nativeElement.querySelectorAll('button.kit-btn.primary') as NodeListOf<HTMLElement>);
    expect(primaries.length).toBe(1);
    expect(primaries[0].closest('.acme-steps')).not.toBeNull();
    expect(primaries[0].textContent?.trim()).toBe('Add node');
    // One Add node on the screen while the step is to do: the Nodes card's waits until there is a node.
    const addNodes = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLElement>).filter((b) => b.textContent?.trim() === 'Add node');
    expect(addNodes.length).toBe(1);
    expect(fixture.nativeElement.querySelector('section[aria-labelledby="nodes-h"] .kit-actions')).toBeNull();
    const open$ = vi.spyOn(TestBed.inject(Dialogs), 'open').mockReturnValue({ closed: Promise.resolve(undefined) } as unknown as DialogRef<unknown>);
    (primaries[0] as HTMLButtonElement).click();
    expect(open$).toHaveBeenCalled();
  });

  it('gives the Nodes card its Add node back once the project has a node', () => {
    const node = { id: 'n-1', label: 'edge-1', ipv4: '192.0.2.10', ipv6: '' };
    const fixture = open({ ...project(), nodes: [node], permittedActions: [CAN_WRITE] } as unknown as Project, 'overview');
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('section[aria-labelledby="nodes-h"] .kit-bar-end button') as HTMLElement;
    expect(btn.textContent).toContain('Add node');
  });

  it('puts the focus on the new node, not back on the checklist, after adding one from step 4', async () => {
    const fixture = open({ ...project(), permittedActions: [CAN_WRITE] } as Project, 'overview');
    fixture.componentInstance.keyCount.set(1);
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement);
    const node = { id: 'n-1', label: 'edge-1', ipv4: '192.0.2.10', ipv6: '' };
    vi.spyOn(TestBed.inject(Dialogs), 'open').mockReturnValue({ closed: Promise.resolve(node) } as unknown as DialogRef<unknown>);
    const step = fixture.nativeElement.querySelector('.acme-steps button.kit-btn.primary') as HTMLButtonElement;
    step.focus();
    step.click();
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne(`${BASE}/projects/7`).flush({ ...project(), nodes: [node], permittedActions: [CAN_WRITE] });
    fixture.detectChanges();
    await fixture.whenStable();
    const row = fixture.nativeElement.querySelector('.kit-data-row[data-node="n-1"]') as HTMLElement;
    expect(row.contains(document.activeElement)).toBe(true);
    fixture.nativeElement.remove();
  });

  it('has no Settings tab: Delete project is at the foot of Overview, where ?tab=settings lands', () => {
    const fixture = open(adminProject(), 'settings');
    const tabs = Array.from(fixture.nativeElement.querySelectorAll('nav.kit-tabs a') as NodeListOf<HTMLElement>).map((a) => a.textContent?.trim());
    expect(tabs).not.toContain('Settings');
    const cards = Array.from(fixture.nativeElement.querySelectorAll('.kit-stack > section') as NodeListOf<HTMLElement>);
    expect(cards[cards.length - 1].classList).toContain('acme-danger-zone');
  });

  // --- deleting the project ------------------------------------------------

  /**
   * Stands in for the confirmation dialog, which this spec is not testing.
   *
   * The kit's confirm resolves on the dialog ref's `closed`, so a ref carrying the answer is the
   * whole dialog as far as the component is concerned. Spying on `open` also keeps a real dialog
   * out of the DOM, which would otherwise outlive the fixture.
   */
  function answerConfirm(answer: boolean): ReturnType<typeof vi.fn> {
    const spy = vi.spyOn(TestBed.inject(Dialogs), 'open');
    spy.mockReturnValue({ closed: Promise.resolve(answer) } as unknown as DialogRef<unknown>);
    return spy;
  }

  function adminProject(): Project {
    return { ...project(), permittedActions: [CAN_ADMIN_PROJECT] } as Project;
  }

  /** The keys and interactions panels, answered emptily if they have asked (see answerPanels). */
  function panels(): void {
    answerPanels();
  }

  it('deletes the project and leaves for the list', async () => {
    const fixture = open(adminProject());
    runCheck(fixture);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    answerConfirm(true);

    await fixture.componentInstance.deleteProject(adminProject());
    panels();
    const req = http.expectOne(`${BASE}/projects/7`);
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    // The screen is about an object that no longer exists, so it must not stay on it — and it
    // must not reload it either, which would paint a 404 over a delete that worked.
    expect(navigate).toHaveBeenCalledWith(['/projects']);
    expect(fixture.componentInstance.deleting()).toBe(false);
  });

  it('asks first, and does nothing at all when the answer is no', async () => {
    const fixture = open(adminProject());
    runCheck(fixture);
    const confirm = answerConfirm(false);

    await fixture.componentInstance.deleteProject(adminProject());
    panels();

    expect(confirm).toHaveBeenCalled();
    // No DELETE: http.verify() in afterEach is what asserts it, and a request made here would
    // fail that instead of this line.
    expect(fixture.componentInstance.deleting()).toBe(false);
  });

  it('does not ask, let alone send, without project.admin', async () => {
    // The button is disabled for this session, but a disabled button is a courtesy and this is
    // the handler behind it. The server refuses regardless; the point here is that a screen
    // without the grant never gets as far as the confirmation.
    const fixture = open(project());
    runCheck(fixture);
    const confirm = answerConfirm(true);

    await fixture.componentInstance.deleteProject(project());
    panels();

    expect(confirm).not.toHaveBeenCalled();
    expect(fixture.componentInstance.canAdmin()).toBe(false);
  });

  it('disables Delete project while the project holds domains, and says why on the page', () => {
    // Said in the visible hint line, not only in a hover tooltip a touch screen never shows.
    const fixture = open(adminProject(), 'settings');
    expect(fixture.componentInstance.deleteBlocked()).toBe('Delete its 1 domain first');
    expect(fixture.nativeElement.querySelector('.acme-danger-text .kit-hint').textContent).toContain('Delete its 1 domain first');
    // Blocked, the card is a plain one and the button not a danger button: red only when it can act.
    expect(fixture.nativeElement.querySelector('.acme-danger-zone').classList).not.toContain('acme-armed');
    expect(fixture.nativeElement.querySelector('.acme-danger-zone button').classList).not.toContain('danger');
    const two = open({ ...adminProject(), domains: [domain(), domain({ id: 'd-2', name: 'b.example.com' })] } as Project, 'settings');
    expect(two.componentInstance.deleteHint()).toBe('Delete its 2 domains first');
    const empty = open({ ...adminProject(), domains: [] } as Project, 'settings');
    expect(empty.componentInstance.deleteBlocked()).toBeNull();
    expect(empty.componentInstance.deleteHint()).toContain('Cannot be undone');
    empty.detectChanges();
    expect(empty.nativeElement.querySelector('.acme-danger-zone').classList).toContain('acme-armed');
    expect(empty.nativeElement.querySelector('.acme-danger-zone button').classList).toContain('danger');
  });

  // --- the one domain that needs somebody -----------------------------------

  const waiting = () => domain({ id: 'd-2', name: 'waiting.example.com', challengeName: '_acme-challenge.waiting.example.com', lastCheckedAt: null, lastSuccessAt: null });

  it('lists the domains that need their CNAME first', () => {
    const fixture = open(project([domain(), waiting()]));
    expect(fixture.componentInstance.sortedDomains().map((d) => d.id)).toEqual(['d-2', 'd-1']);
    fixture.detectChanges();
    const first = fixture.nativeElement.querySelector('.domains .kit-data-row .kit-data-cell');
    expect(first.textContent).toContain('waiting.example.com');
  });

  it('names a waiting domain on Overview once the checklist is gone, with the way to its record', () => {
    const p = { ...project([domain(), waiting()]), nodes: [{ id: 'n-1', label: 'fra-1', ipv4: '192.0.2.1' }] } as unknown as Project;
    const fixture = open(p, 'overview');
    // A key exists: every setup step is done, so the checklist is gone.
    fixture.componentInstance.keyCount.set(1);
    fixture.detectChanges();
    expect(fixture.componentInstance.nextStep()).toBeNull();
    const line = fixture.nativeElement.querySelector('.acme-attention') as HTMLElement;
    expect(line.textContent).toContain('waiting.example.com');
    expect(line.textContent).toContain('needs its CNAME');

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (line.querySelector('button') as HTMLButtonElement).click();
    // The same way as the waiting pill: one URL names the tab and the record row to bring into view.
    expect(navigate).toHaveBeenCalledWith([], { queryParams: { tab: 'domains', record: '_acme-challenge.waiting.example.com' } });
  });

  it('marks the record named by ?record= once the Domains tab shows the project', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ProjectDetailComponent);
    fixture.componentRef.setInput('id', '7');
    fixture.componentRef.setInput('tab', 'domains');
    fixture.componentRef.setInput('record', '_acme-challenge.waiting.example.com');
    fixture.detectChanges();
    expect(fixture.componentInstance.recordFocus()).toBeNull(); // nothing to mark before the project arrives
    http.expectOne(`${BASE}/projects/7`).flush(project([domain(), waiting()]));
    fixture.detectChanges();
    answerPanels();
    expect(fixture.componentInstance.recordFocus()?.name).toBe('_acme-challenge.waiting.example.com');
    // The tint fades; the URL keeps naming the record.
    vi.advanceTimersByTime(2500);
    expect(fixture.componentInstance.recordFocus()).toBeNull();
    vi.useRealTimers();
  });

  it('makes the waiting pill the way to the record, and leaves the active pill a pill', () => {
    const fixture = open(project([domain(), waiting()]));
    fixture.detectChanges();
    const pills = fixture.nativeElement.querySelectorAll('button.kit-pill');
    expect(pills.length).toBe(1);
    expect(pills[0].textContent).toContain('waiting for delegation');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    pills[0].click();
    expect(navigate).toHaveBeenCalledWith([], { queryParams: { tab: 'domains', record: '_acme-challenge.waiting.example.com' } });
    // Pressed again for the record the URL already names: no navigation, the row is marked directly.
    fixture.componentRef.setInput('record', '_acme-challenge.waiting.example.com');
    fixture.componentInstance.recordFocus.set(null);
    navigate.mockClear();
    pills[0].click();
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.componentInstance.recordFocus()?.name).toBe('_acme-challenge.waiting.example.com');
  });

  it('prints the domain alone on its row: the delegation lives in the records table', () => {
    const fixture = open(project([domain()]));
    const cell = fixture.nativeElement.querySelector('.domains .kit-data-row .kit-data-cell') as HTMLElement;
    expect(cell.querySelector('.kit-chip-name')!.textContent?.trim()).toBe(domain().name);
    expect(cell.textContent).not.toContain('_acme-challenge');
  });

  it('gives the tab row a short label for narrow screens and the Nodes card a focus fallback', () => {
    const fixture = open(project([domain()]), 'overview');
    const tab = Array.from(fixture.nativeElement.querySelectorAll('nav.kit-tabs a') as NodeListOf<HTMLElement>)[1];
    expect(tab.querySelector('.wide')?.textContent).toBe('Domains & DNS');
    expect(tab.querySelector('.acme-narrow')?.textContent).toBe('DNS');
    // Deleting the last node removes the focused button's row; the dialog hands focus to the Nodes
    // heading (the card's Add node goes away with the last node: step 4 has its own).
    const fallback = fixture.nativeElement.querySelector('[data-focus-fallback]') as HTMLElement;
    expect(fallback.id).toBe('nodes-h');
  });

  it('shows a refusal beside the button rather than at the top of the page', async () => {
    // The refusal that actually happens: the API declines to delete a project that still holds
    // domains. It belongs next to the control that produced it — `error` renders five screens up.
    const fixture = open(adminProject());
    runCheck(fixture);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    answerConfirm(true);

    await fixture.componentInstance.deleteProject(adminProject());
    panels();
    http
      .expectOne(`${BASE}/projects/7`)
      .flush({ error: 'project "shop" still has 1 domain(s), delete them first' }, { status: 409, statusText: 'Conflict' });

    expect(fixture.componentInstance.deleteError()).toContain('delete them first');
    expect(fixture.componentInstance.error()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.componentInstance.deleting()).toBe(false);
  });

});


/**
 * The one rule carried over from the dialog this one was split out of (task 8.9): a lookup that
 * FAILED never has its `found` printed. That field holds our resolver's error text, addressed to
 * an operator, and showing it reads as a verdict on the customer's zone when it is a verdict on
 * our lookup.
 */
describe('DelegationHelpModalComponent', () => {
  function render(delegation: RecordCheck<DelegationStatus>) {
    // The data differs per case and is an injection token, so the module is rebuilt each time
    // rather than configured once in a beforeEach.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DelegationHelpModalComponent],
      providers: [
        { provide: DialogRef, useValue: { close: () => undefined } },
        { provide: DIALOG_DATA, useValue: { domain: domain(), delegation } },
      ],
    });
    const fixture = TestBed.createComponent(DelegationHelpModalComponent);
    fixture.detectChanges();
    return fixture.nativeElement.textContent as string;
  }

  it('never prints what a failed lookup found', () => {
    const text = render({
      name: '_acme-challenge.shop.example.com',
      status: 'undetermined',
      found: 'query CNAME _acme-challenge.shop.example.com: dial udp 10.0.0.1:53: i/o timeout',
    });
    expect(text).not.toContain('i/o timeout');
    expect(text).not.toContain('10.0.0.1');
  });

  it('prints the record in every state, green included, from the domain and not from a check', () => {
    // Which record a domain needs is knowable without asking DNS anything (G2), so this is the
    // same sentence on a deployment that never configured a verification resolver.
    for (const status of ['correct', 'missing', 'not-checked'] as DelegationStatus[]) {
      const text = render({ name: '_acme-challenge.shop.example.com', status });
      expect(text).toContain('_acme-challenge.shop.example.com. IN CNAME shop-example-com.svc.example.net.');
    }
  });

  it('keeps the deleted-and-re-added explanation for a record that points elsewhere', () => {
    const text = render({ name: '_acme-challenge.shop.example.com', status: 'incorrect', found: 'old-alias.svc.example.net' });
    expect(text).toContain('deleted and added again');
    expect(text).toContain('old-alias.svc.example.net');
  });
});
