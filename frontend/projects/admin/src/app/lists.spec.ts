import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { API_ROOT, KIT_MESSAGES, SHARED_MESSAGES, SessionService, type Me, provideLocale } from '@acme/shared';
import { AccountsComponent } from './accounts.component';
import { PeopleComponent } from './people.component';
import { StaffLogComponent } from './staff-log.component';
import { DomainsComponent } from './domains.component';
import { ADMIN_MESSAGES } from './messages.generated';

// The texts the app shows (app.config.ts loads the same sets): the specs assert the English.
provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES);

const account = {
  id: 'acct-1', name: 'Acme Web', slug: 'acme-web', kind: 'team', suspended: false, createdAt: '2026-03-03T00:00:00Z',
  owner: { id: 'u-1', displayName: 'Ada Lovelace', email: 'ada@example.com' }, members: 3, projects: 2, domains: 4,
  use: { days: 30, challenges: 9, lastPublishedAt: null },
};
const settle = () => new Promise((r) => setTimeout(r));
const at = (path: string) => (r: { url: string }) => r.url === `/api/admin${path}`;

/**
 * The staff lists are filtered, sorted and paged by the service (staff-console): each sends
 * limit/offset/sort/dir (and q once typed), states the X-Total-Count total, and goes back to page one
 * when the sort changes.
 */
describe('Staff lists', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_ROOT, useValue: '/api/admin' },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function header(el: HTMLElement, label: string): HTMLButtonElement {
    return [...el.querySelectorAll<HTMLButtonElement>('th button.kit-sort')].find((b) => b.textContent?.includes(label))!;
  }

  it('Domains states the total and the period in its page head', async () => {
    const fixture = TestBed.createComponent(DomainsComponent);
    fixture.detectChanges();
    http.expectOne(at('/domains')).flush([], { headers: { 'X-Total-Count': '12' } });
    await settle();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.subtitle')?.textContent).toBe('12 domains · last 30 days');
  });

  it('Accounts pages, sorts and filters through the service', async () => {
    vi.useFakeTimers();
    try {
      const fixture = TestBed.createComponent(AccountsComponent);
      fixture.detectChanges();
      let req = http.expectOne(at('/accounts'));
      expect(Object.fromEntries(req.request.params.keys().map((k) => [k, req.request.params.get(k)]))).toEqual({
        days: '30', sort: 'use', dir: 'desc', limit: '25', offset: '0',
      });
      req.flush([], { headers: { 'X-Total-Count': '80' } });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('.subtitle')?.textContent).toBe('80 accounts · last 30 days');

      void fixture.componentInstance.paging.goTo(2);
      // A row, not an empty page: an empty page past the first sends the pager back to the last one.
      http.expectOne(at('/accounts')).flush([account], { headers: { 'X-Total-Count': '80' } });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();

      header(el, 'Since').click();
      req = http.expectOne(at('/accounts'));
      expect([req.request.params.get('sort'), req.request.params.get('dir'), req.request.params.get('offset')]).toEqual(['created', 'desc', '0']);
      req.flush([], { headers: { 'X-Total-Count': '80' } });
      await vi.advanceTimersByTimeAsync(0);

      const input = el.querySelector<HTMLInputElement>('input[type=search]')!;
      input.value = 'acme';
      input.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(300);
      req = http.expectOne(at('/accounts'));
      expect([req.request.params.get('q'), req.request.params.get('offset')]).toEqual(['acme', '0']);
      req.flush([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('People sorts by last active first, with its period, and toggles on a second click', async () => {
    const fixture = TestBed.createComponent(PeopleComponent);
    fixture.detectChanges();
    let req = http.expectOne(at('/users'));
    expect([req.request.params.get('sort'), req.request.params.get('dir'), req.request.params.get('days')]).toEqual(['active', 'desc', '30']);
    req.flush([], { headers: { 'X-Total-Count': '1' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.subtitle')?.textContent).toBe('1 person · last 30 days');
    header(el, 'Last active').click();
    req = http.expectOne(at('/users'));
    expect([req.request.params.get('sort'), req.request.params.get('dir')]).toEqual(['active', 'asc']);
    req.flush([]);
  });

  it('Staff log filters by a staff member, from page one', async () => {
    TestBed.inject(SessionService).me.set({ subject: 'idp|me', displayName: 'Me Myself', groups: [] } as unknown as Me);
    const fixture = TestBed.createComponent(StaffLogComponent);
    fixture.detectChanges();
    let req = http.expectOne(at('/reads'));
    expect(req.request.params.has('actor')).toBe(false);
    req.flush(
      [{ id: 'r1', occurredAt: '2026-12-09T08:00:00Z', actor: { subject: 'idp|other', displayName: 'Other Staff' }, view: 'account',
        params: {}, targetAccount: { id: 'acct-1', name: 'Acme Web' }, targetUser: null, resultCount: 1 }],
      { headers: { 'X-Total-Count': '60' } },
    );
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Acme Web');
    const options = [...el.querySelectorAll('select[name=actor] option')].map((o) => o.textContent?.trim());
    expect(options).toEqual(['Everyone', 'Me Myself', 'Other Staff']);

    el.querySelector<HTMLButtonElement>('td .kit-btn.link')!.click();
    req = http.expectOne(at('/reads'));
    expect([req.request.params.get('actor'), req.request.params.get('offset')]).toEqual(['idp|other', '0']);
    req.flush([]);
  });

  it('keeps a list in the address: reads it on arrival, writes changes back without a history entry', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/?q=acme&sort=name&dir=asc&page=2&days=7');
    const fixture = TestBed.createComponent(AccountsComponent);
    fixture.detectChanges();
    let req = http.expectOne(at('/accounts'));
    const p = req.request.params;
    expect([p.get('q'), p.get('sort'), p.get('dir'), p.get('offset'), p.get('days')]).toEqual(['acme', 'name', 'asc', '25', '7']);
    req.flush([account], { headers: { 'X-Total-Count': '40', 'X-Unfiltered-Count': '80' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector<HTMLInputElement>('input[type=search]')!.value).toBe('acme');
    expect(el.querySelector('.subtitle')?.textContent).toBe('40 of 80 accounts · last 7 days');

    const nav = vi.spyOn(router, 'navigate');
    header(el, 'Domains').click();
    req = http.expectOne(at('/accounts'));
    req.flush([], { headers: { 'X-Total-Count': '40', 'X-Unfiltered-Count': '80' } });
    await settle();
    fixture.detectChanges();
    await settle();
    expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true, queryParamsHandling: 'merge' }));
    expect(router.url).toContain('sort=domains');
    expect(router.url).toContain('q=acme');
    expect(router.url).not.toContain('page=');
  });

  it('Accounts flags what needs a look in its Challenges cell', async () => {
    const fixture = TestBed.createComponent(AccountsComponent);
    fixture.detectChanges();
    http.expectOne(at('/accounts')).flush([{
      ...account, use: { days: 30, challenges: 9, lastPublishedAt: '2026-12-09T07:00:00Z', daily: [...Array<number>(29).fill(0), 9], previous: 4 },
      domainStates: { notResolving: 2, unqueried: 0 },
    }], { headers: { 'X-Total-Count': '1' } });
    await settle();
    fixture.detectChanges();
    const cell = (fixture.nativeElement as HTMLElement).querySelector('td.num app-staff-use-cell')!.closest('td')!;
    expect(cell.querySelector('app-sparkline')).not.toBeNull();
    expect(cell.textContent).toContain('+5');
    expect([...cell.querySelectorAll('.kit-pill.warn')].map((p) => p.textContent?.trim())).toEqual(['2 not resolving']);
    // Stacked, the card names the flag and the counts in one line each.
    const card = (fixture.nativeElement as HTMLElement).querySelector('.stack-card')!;
    expect(card.querySelector('.end .kit-pill.warn')!.textContent).toBe('2 not resolving');
    expect(card.textContent).toContain('4 domains · 9 challenges · ');
  });
});
