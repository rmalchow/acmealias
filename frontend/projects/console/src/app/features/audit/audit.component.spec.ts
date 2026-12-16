import { TestBed } from '@angular/core/testing';
import { ApiService, AuditEntry } from '@acme/shared';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideRouter, Router } from '@angular/router';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuditComponent } from './audit.component';
import { ACTION_GROUPS } from './audit-vocab';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@acme/shared';
import { CONSOLE_MESSAGES } from '../../messages.generated';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);
function entry(over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    occurredAt: '2026-01-01T00:00:00Z',
    actorSubject: 'user-1',
    actorName: 'Reader',
    actorGroups: [],
    actorRoles: ['READ_ONLY'],
    actorSource: 'oidc',
    requestId: null,
    clientIp: null,
    action: 'project.create',
    objectType: 'project',
    objectId: '00000000-0000-7000-8000-000000000001',
    objectLabel: 'shop',
    projectId: '00000000-0000-7000-8000-000000000001',
    ...over,
  };
}

const AUDIT = (r: { url: string }) => r.url === '/api/v1/accounts/00000000-0000-7000-8000-0000000000a1/audit';
/** OffsetPaging settles on a promise: let it before reading what it stored. */
const settle = () => new Promise((r) => setTimeout(r));

describe('AuditComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AuditComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    // Every account-scoped call names its account in the path, so the client has to
    // have one before a component can make any.
    TestBed.inject(ApiService).setAccount('00000000-0000-7000-8000-0000000000a1');
  });

  // The Project column's slug lookup, and the roster and roles that name members and roles;
  // answered empty, so ids show shortened.
  afterEach(() => {
    http.match((r) => /\/(projects|members|roles)$/.test(r.url)).forEach((r) => r.flush([]));
    http.verify();
  });

  it('requests limit/offset and reads X-Total-Count for the pager', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();

    const req = http.expectOne(AUDIT);
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.get('offset')).toBe('0');
    req.flush([entry()], { headers: { 'X-Total-Count': '412' } });
    await settle();

    expect(fixture.componentInstance.paging.total()).toBe(412);
  });

  it('draws no footer band under a log with nothing in it', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([], { headers: { 'X-Total-Count': '0' } });
    await settle();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.kit-table-foot')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('No entry matches these filters.');
  });

  it('cuts a subject after its dots and slashes, the places a stacked row may wrap it', () => {
    const c = TestBed.createComponent(AuditComponent).componentInstance as unknown as { breaks(v: string): string[] };
    expect(c.breaks('static.shop.example.com')).toEqual(['static.', 'shop.', 'example.', 'com']);
    expect(c.breaks('shop-prod/edge-fra-1')).toEqual(['shop-prod/', 'edge-fra-1']);
  });

  it('falls back to the row count when X-Total-Count is missing', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([entry(), entry({ id: '00000000-0000-7000-8000-000000000002' })]);
    await settle();
    expect(fixture.componentInstance.paging.total()).toBe(2);
  });

  // The native date inputs already give a local calendar day, YYYY-MM-DD; it goes over as it is,
  // never through a Date and toISOString(), which shifts to UTC and can name the wrong day.
  it('sends the date range as the local YYYY-MM-DD days from/to', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([]);
    await settle();

    fixture.componentInstance.from = '2026-01-01';
    fixture.componentInstance.to = '2026-01-31';
    void fixture.componentInstance.reload();

    const req = http.expectOne(AUDIT);
    expect(req.request.params.get('from')).toBe('2026-01-01');
    expect(req.request.params.get('to')).toBe('2026-01-31');
    req.flush([]);
  });

  it('omits from/to when no range is set', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    const req = http.expectOne(AUDIT);
    expect(req.request.params.has('from')).toBe(false);
    expect(req.request.params.has('to')).toBe(false);
    req.flush([]);
  });

  it('applying a filter resets to page one', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    void fixture.componentInstance.paging.goTo(5);
    const paged = http.expectOne(AUDIT);
    expect(paged.request.params.get('offset')).toBe('200');
    paged.flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    fixture.componentInstance.actor = 'someone';
    void fixture.componentInstance.reload();
    const filtered = http.expectOne(AUDIT);
    expect(filtered.request.params.get('offset')).toBe('0');
    expect(filtered.request.params.get('actor')).toBe('someone');
    expect(fixture.componentInstance.paging.page()).toBe(1);
    filtered.flush([]);
  });

  // The two selects call reload() from (ngModelChange), so they must land on page one
  // for the same reason the text filters do: page 5 of the old result set means nothing
  // in the new one, and an empty page reads as "nothing happened".
  it('sends objectType and actionClass, from page one', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    void fixture.componentInstance.paging.goTo(5);
    http.expectOne(AUDIT).flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    fixture.componentInstance.objectType = 'api_key';
    void fixture.componentInstance.reload();
    const byType = http.expectOne(AUDIT);
    expect(byType.request.params.get('objectType')).toBe('api_key');
    expect(byType.request.params.get('offset')).toBe('0');
    byType.flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    void fixture.componentInstance.paging.goTo(3);
    http.expectOne(AUDIT).flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    fixture.componentInstance.actionClass = 'credential';
    void fixture.componentInstance.reload();
    const byClass = http.expectOne(AUDIT);
    expect(byClass.request.params.get('actionClass')).toBe('credential');
    expect(byClass.request.params.get('offset')).toBe('0');
    expect(fixture.componentInstance.paging.page()).toBe(1);
    byClass.flush([]);
  });

  it('omits both new filters until they are set, and clear() drops them again', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    const first = http.expectOne(AUDIT);
    expect(first.request.params.has('objectType')).toBe(false);
    expect(first.request.params.has('actionClass')).toBe(false);
    first.flush([]);
    await settle();

    fixture.componentInstance.objectType = 'domain';
    fixture.componentInstance.actionClass = 'config';
    void fixture.componentInstance.clear();
    const cleared = http.expectOne(AUDIT);
    expect(cleared.request.params.has('objectType')).toBe(false);
    expect(cleared.request.params.has('actionClass')).toBe(false);
    cleared.flush([]);
  });
  // The filters live in the URL: a link, a reload and Back all reopen the same view.
  it('honours every filter in the URL on load', async () => {
    await TestBed.inject(Router).navigateByUrl('/?from=2026-01-01&to=2026-01-31&project=p1&action=apikey.revoke&actor=kim&object=api_key&class=credential');
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    const req = http.expectOne(AUDIT);
    const p = req.request.params;
    expect([p.get('from'), p.get('to'), p.get('projectId'), p.get('action'), p.get('actor'), p.get('objectType'), p.get('actionClass')]).toEqual([
      '2026-01-01', '2026-01-31', 'p1', 'apikey.revoke', 'kim', 'api_key', 'credential',
    ]);
    req.flush([]);
  });

  it('writes a filter change into the URL, replacing the history entry', async () => {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([]);
    await settle();

    const nav = vi.spyOn(router, 'navigate');
    fixture.componentInstance.action = 'apikey.create';
    void fixture.componentInstance.reload();
    http.expectOne(AUDIT).flush([]);
    expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true, queryParams: expect.objectContaining({ action: 'apikey.create', actor: null }) }));
    await settle();
    // The screen's own URL update comes back through the route and must not load a second time.
    http.expectNone(AUDIT);
  });

  // A key entry is named by the note somebody gave it, not by its identifier.
  it('names a key by its note, with the identifier and the kind beside it', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([
      entry({ action: 'apikey.revoke', objectType: 'api_key', objectLabel: 'k_3afa06e6', projectId: null, before: { note: 'gateway renewals', kind: 'system' }, after: { note: 'gateway renewals', kind: 'system' } }),
    ]);
    await settle();
    fixture.detectChanges();
    const cell = (fixture.nativeElement as HTMLElement).querySelector('.object')!;
    expect(cell.querySelector('.name')!.textContent!.trim()).toBe('gateway renewals');
    expect(cell.querySelector('.suffix')!.textContent!.trim()).toBe('k_3afa06e6');
    expect(cell.querySelector('.kit-pill')!.textContent!.trim()).toBe('system');
  });

  it('says recorded values in words and keeps bookkeeping behind All fields', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([
      entry({
        action: 'apikey.create', objectType: 'api_key', objectLabel: 'k_1', projectId: null,
        after: { note: 'n', networks: [], roleId: 'r1', roleName: 'CONFIG_ADMIN', createdAt: '2026-12-09T06:10:04.325568Z', displayPrefix: 'vogpGH' },
      }),
    ]);
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('td.detail button')!.click();
    fixture.detectChanges();
    const labels = () => [...el.querySelectorAll('.panel dt')].map((d) => d.textContent!.trim());
    const values = [...el.querySelectorAll('.panel dd')].map((d) => d.textContent!.trim());
    expect(labels().filter((l) => l === 'Role').length).toBe(1);
    expect(values).toContain('none');
    expect(values).toContain('Config admin');
    expect(values.some((v) => v.includes('T06:10'))).toBe(false);
    expect(labels()).not.toContain('Display prefix');
    [...el.querySelectorAll<HTMLButtonElement>('.panel .meta button')].find((b) => b.textContent!.includes('All fields'))!.click();
    fixture.detectChanges();
    expect(labels()).toContain('Display prefix');
  });

  // Review round 4: under a Project filter, "in shop" says nothing and costs the subject its room.
  it('names the project only when the Project filter does not already', async () => {
    const PID = '00000000-0000-7000-8000-0000000000p1';
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/projects')).flush([{ id: PID, slug: 'shop', name: 'Shop' }]);
    const node = entry({ action: 'lb_node.create', objectType: 'lb_node', objectLabel: 'edge-1', projectId: PID });
    http.expectOne(AUDIT).flush([node]);
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.event .where')!.textContent).toContain('shop');
    // Stacked, the same project sits on the muted line under the subject.
    expect(el.querySelector('.sub')!.textContent).toContain('shop');

    fixture.componentInstance.projectId = PID;
    void fixture.componentInstance.reload();
    http.expectOne(AUDIT).flush([node]);
    await settle();
    fixture.detectChanges();
    expect(el.querySelector('.event .where')).toBeNull();
    expect(el.querySelector('.sub')!.textContent).not.toContain('shop');
  });

  it('says a deleted project by the name the log recorded, else as a deleted project', async () => {
    const GONE = '00000000-0000-7000-8000-0000000000g1';
    const OTHER = '00000000-0000-7000-8000-0000000000g2';
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/projects')).flush([]);
    http.expectOne(AUDIT).flush([
      entry({ id: 'e1', action: 'lb_node.delete', objectType: 'lb_node', objectLabel: 'edge-1', projectId: GONE }),
      entry({ id: 'e2', action: 'project.delete', objectType: 'project', objectId: GONE, objectLabel: 'old-shop', projectId: GONE, before: { slug: 'old-shop' } }),
      entry({ id: 'e3', action: 'lb_node.delete', objectType: 'lb_node', objectLabel: 'edge-2', projectId: OTHER }),
    ]);
    await settle();
    fixture.detectChanges();
    const wheres = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.event .where')].map((w) => w.textContent!.trim());
    expect(wheres).toEqual(['in old-shop', 'in deleted project']);
  });

  it('labels the address the request came from, and a recorded label as the Name', async () => {
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    http.expectOne(AUDIT).flush([entry({ action: 'lb_node.create', objectType: 'lb_node', clientIp: '192.0.2.7', after: { label: 'edge-1' } })]);
    await settle();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('td.detail button')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.panel .meta')!.textContent).toContain('From 192.0.2.7');
    expect([...el.querySelectorAll('.panel dt')].map((d) => d.textContent!.trim())).toContain('Name');
  });

  it('keeps the page in the URL and opens on the page it names', async () => {
    await TestBed.inject(Router).navigateByUrl('/?page=3');
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate');
    const fixture = TestBed.createComponent(AuditComponent);
    fixture.detectChanges();
    const first = http.expectOne(AUDIT);
    expect(first.request.params.get('offset')).toBe('100');
    first.flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    await settle();

    void fixture.componentInstance.paging.goTo(4);
    http.expectOne(AUDIT).flush([entry()], { headers: { 'X-Total-Count': '1000' } });
    fixture.detectChanges();
    await settle();
    expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true, queryParams: expect.objectContaining({ page: 4 }) }));
  });

  it('offers each event once in the filter', () => {
    const labels = ACTION_GROUPS.flatMap((g) => g.actions.map((a) => a.labelKey));
    expect(new Set(labels).size).toBe(labels.length);
  });
});
