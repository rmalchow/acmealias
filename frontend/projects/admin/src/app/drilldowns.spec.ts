import { KIT_PAGER_TEXTS } from '@pico/pico-uikit';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { API_ROOT, KIT_MESSAGES, SHARED_MESSAGES, type StaffChange, type StaffDomain, provideLocale } from '@picoalias/shared';
import { StaffChangesComponent, verbOf } from './changes-table.component';
import { DomainComponent } from './domain.component';
import { StaffLogComponent } from './staff-log.component';
import { AccountsComponent } from './accounts.component';
import { ADMIN_MESSAGES } from './messages';

// The texts the app shows (app.config.ts loads the same sets): the specs assert the English.
provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES);

const settle = () => new Promise((r) => setTimeout(r));
const at = (path: string) => (r: { url: string }) => r.url === `/api/admin${path}`;

function change(over: Partial<StaffChange> = {}): StaffChange {
  return {
    id: 'c1', occurredAt: '2026-12-09T08:00:00Z',
    actor: { source: 'console', subject: 'idp|ada', displayName: 'Ada Lovelace', userId: 'u-ada' },
    action: 'lb_node.create', objectType: 'lb_node', objectLabel: 'ux-f3-node', objectId: 'n1',
    aliasId: null, account: { id: 'acct-1', name: 'Acme Web' }, projectId: null, ...over,
  };
}

const domain: StaffDomain = {
  id: 'alias-1', names: ['demo.example.com', '*.demo.example.com'], state: 'active', createdAt: '2026-11-02T10:00:00Z',
  account: { id: 'acct-1', name: 'Internal', kind: 'team', suspended: false },
  project: { id: 'p-1', slug: 'demo', name: 'Demo Project' },
  owner: { id: 'u-1', displayName: 'Owner', email: 'owner@example.com' },
  addedBy: { source: 'cli', userId: null, displayName: null },
  use: { days: 30, challenges: 3, unqueried: 1, queries: 24, lastPublishedAt: '2026-12-09T07:00:00Z', daily: [...Array<number>(29).fill(0), 3], previous: 1 },
};

describe('Staff drill-downs', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([]), { provide: API_ROOT, useValue: '/api/admin' }, { provide: KIT_PAGER_TEXTS, useValue: () => ({ label: 'Pages', size: 'Rows per page', prev: 'Previous page', next: 'Next page' }) }],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('tones what a change did', () => {
    expect(verbOf('domain.create')).toEqual({ verb: 'created', tone: 'ok' });
    expect(verbOf('project.delete')).toEqual({ verb: 'deleted', tone: 'bad' });
    expect(verbOf('apikey.rotate').tone).toBe('warn');
    expect(verbOf('apikey.revoke').tone).toBe('warn');
  });

  it('changes: one What column, a linked person, the command line by name, no Account column in an account', async () => {
    const f = TestBed.createComponent(StaffChangesComponent);
    f.componentRef.setInput('account', 'acct-1');
    f.detectChanges();
    const req = http.expectOne(at('/changes'));
    expect(req.request.params.get('account')).toBe('acct-1');
    req.flush([
      change(),
      change({ id: 'c2', actor: { source: 'cli', subject: null, displayName: 'unknown@3ff25b3bcb27', userId: null }, action: 'apikey.create', objectType: 'api_key', objectLabel: '' }),
    ]);
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect([...el.querySelectorAll('.kit-col-head')].map((h) => h.textContent?.trim())).toEqual(['When', 'Person', 'What']);
    const rows = [...el.querySelectorAll<HTMLElement>('.kit-data-row')];
    expect(rows[0].querySelector('a')!.getAttribute('href')).toBe('/people/u-ada');
    expect(rows[0].querySelector('.acme-what')!.textContent?.replace(/\s+/g, ' ').trim()).toBe('created ux-f3-node node');
    expect(rows[0].querySelector('.acme-what .kit-pill')!.classList).toContain('ok');
    expect(rows[1].textContent).toContain('Command line');
    expect(rows[1].textContent).not.toContain('unknown@');
    expect(rows[1].querySelector('.acme-what')!.textContent?.replace(/\s+/g, ' ').trim()).toBe('created API key');
  });

  it("changes: a person's have no Person column but an Account column", () => {
    const f = TestBed.createComponent(StaffChangesComponent);
    f.componentRef.setInput('user', 'u-ada');
    f.detectChanges();
    http.expectOne(at('/changes')).flush([]);
    f.detectChanges();
    expect([...(f.nativeElement as HTMLElement).querySelectorAll('.kit-col-head')].map((h) => h.textContent?.trim())).toEqual(['When', 'What', 'Account']);
  });

  it('domain: reads the domain with its period, then the open tab; the period reloads only the domain', async () => {
    const f = TestBed.createComponent(DomainComponent);
    f.componentRef.setInput('id', 'alias-1');
    f.detectChanges();
    const d = http.expectOne(at('/domains/alias-1'));
    expect(d.request.params.get('days')).toBe('30');
    d.flush(domain);
    http.expectOne(at('/domains/alias-1/publications')).flush(
      [{ id: 'i1', publishedAt: '2026-12-09T07:00:00Z', names: ['demo.example.com'], outcome: 'unqueried', closedAt: '2026-12-09T07:01:00Z', abandoned: false, queries: 0, firstQueriedAt: null }],
      { headers: { 'X-Total-Count': '1' } },
    );
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('h1')!.textContent).toBe('demo.example.com');
    expect(el.querySelectorAll('.acme-chart rect').length).toBe(1);
    expect(el.querySelector('.kit-data-row .kit-pill.warn')!.textContent).toBe('unqueried');
    el.querySelector<HTMLInputElement>('.acme-period input[value="7"]')!.click();
    f.detectChanges();
    const again = http.expectOne(at('/domains/alias-1'));
    expect(again.request.params.get('days')).toBe('7');
    again.flush({ ...domain, use: { ...domain.use, days: 7, daily: Array<number>(7).fill(0) } });
  });

  it('staff log: a run reads ×N; targeted only and the account of a screen filter on the service', async () => {
    const f = TestBed.createComponent(StaffLogComponent);
    f.componentRef.setInput('account', 'acct-1');
    f.detectChanges();
    let req = http.expectOne(at('/reads'));
    expect(req.request.params.get('account')).toBe('acct-1');
    req.flush([{ id: 'r1', occurredAt: '2026-12-09T08:00:00Z', firstAt: '2026-12-09T07:58:00Z', times: 4,
      actor: { subject: 'idp|x', displayName: 'X' }, view: 'domains', params: {}, targetAccount: { id: 'acct-1', name: 'Acme Web' },
      targetUser: null, targetDomain: null, resultCount: 12 }], { headers: { 'X-Total-Count': '1' } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.acme-times')!.textContent).toBe('×4');
    expect(el.querySelector('.acme-about')!.textContent).toContain('Acme Web');
    el.querySelector<HTMLInputElement>('kit-toggle input')!.click();
    req = http.expectOne(at('/reads'));
    expect([req.request.params.get('targeted'), req.request.params.get('offset')]).toEqual(['true', '0']);
    req.flush([]);
  });

  it('accounts: the owner is the second line, a personal slug is not shown, Domains and People sort', async () => {
    const f = TestBed.createComponent(AccountsComponent);
    f.detectChanges();
    http.expectOne(at('/accounts')).flush([{
      id: 'a1', name: 'Ada Lovelace', slug: 'personal-01a2abcdef', kind: 'personal', suspended: false, createdAt: '2026-03-03T00:00:00Z',
      owner: { id: 'u-1', displayName: 'Ada Lovelace', email: 'ada@example.com' }, members: 1, projects: 0, domains: 0,
      use: { days: 30, challenges: 0, lastPublishedAt: null },
    }], { headers: { 'X-Total-Count': '1' } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.textContent).not.toContain('personal-01a2');
    expect(el.querySelector('a.acme-owner')!.textContent?.trim()).toBe('ada@example.com');
    expect([...el.querySelectorAll('.kit-col-head')].map((h) => h.textContent?.trim())).not.toContain('Owner');
    [...el.querySelectorAll<HTMLButtonElement>('.kit-column-head button.kit-sort')].find((b) => b.textContent?.includes('Domains'))!.click();
    const req = http.expectOne(at('/accounts'));
    expect([req.request.params.get('sort'), req.request.params.get('dir')]).toEqual(['domains', 'desc']);
    req.flush([]);
  });

  it("changes: a domain's label links to the domain while it is known", async () => {
    const f = TestBed.createComponent(StaffChangesComponent);
    f.componentRef.setInput('account', 'acct-1');
    f.detectChanges();
    http.expectOne(at('/changes')).flush([
      change({ action: 'domain.create', objectType: 'domain', objectLabel: 'demo.example.com', aliasId: 'alias-1' }),
      change({ id: 'c2', action: 'domain.delete', objectType: 'domain', objectLabel: 'gone.example.com', aliasId: null }),
    ]);
    await settle();
    f.detectChanges();
    const rows = [...(f.nativeElement as HTMLElement).querySelectorAll('.kit-data-row')];
    expect(rows[0].querySelector('.acme-what a')!.getAttribute('href')).toBe('/domains/alias-1');
    expect(rows[1].querySelector('.acme-what a')).toBeNull();
  });

  it('staff log: one look at an account lists its views, without ×N or one row count', async () => {
    const f = TestBed.createComponent(StaffLogComponent);
    f.detectChanges();
    http.expectOne(at('/reads')).flush([{ id: 'r1', occurredAt: '2026-12-09T08:00:00Z', firstAt: '2026-12-09T07:58:00Z', times: 3,
      views: ['account', 'domains', 'account-members'], actor: { subject: 'idp|x', displayName: 'X' }, view: 'account-members', params: {},
      targetAccount: { id: 'acct-1', name: 'Acme Web' }, targetUser: null, targetDomain: null, resultCount: 2 }], { headers: { 'X-Total-Count': '1' } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    const wide = el.querySelector('.kit-data-cell .acme-pills')!;
    expect([...wide.querySelectorAll('.kit-pill')].map((p) => p.textContent)).toEqual(['account', 'domains', 'people']);
    expect(el.querySelector('.acme-times')).toBeNull();
    // The rows cell (right-aligned) holds no count for a look through several views: a dash, after its label.
    expect(el.querySelector('.kit-data-cell.end')!.textContent?.replace('Rows', '').trim()).toBe('—');
    // What the look was about: the account, a plain link (the read row carries no account kind for a chip).
    expect(el.querySelector('.kit-data-row a')!.getAttribute('href')).toBe('/accounts/acct-1');
  });

  it('domain: the tabs sit under the summary card, right above their table, and no subtitle repeats the card', async () => {
    const f = TestBed.createComponent(DomainComponent);
    f.componentRef.setInput('id', 'alias-1');
    f.detectChanges();
    http.expectOne(at('/domains/alias-1')).flush(domain);
    http.expectOne(at('/domains/alias-1/publications')).flush([], { headers: { 'X-Total-Count': '0' } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.acme-subtitle')!.textContent?.trim()).toBe('');
    const card = el.querySelector('section.acme-use')!;
    const tabs = el.querySelector('nav.kit-tabs')!;
    expect(card.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tabs.nextElementSibling!.matches('section.kit-card')).toBe(true);
  });
});
