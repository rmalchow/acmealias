import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { KIT_PAGER_TEXTS } from '@pico/pico-uikit';
import { API_ROOT } from '../core/api-root';
import { provideLocale } from '../i18n/i18n';
import { KIT_MESSAGES } from '../i18n/messages.generated';
import { SHARED_MESSAGES } from '../messages.generated';
import { StaffDomainsTable } from './staff-domains-table';
import type { StaffDomain } from './staff.models';

function row(over: Partial<StaffDomain> = {}): StaffDomain {
  return {
    id: 'alias-1',
    names: ['demo.example.com', '*.demo.example.com'],
    state: 'active',
    createdAt: '2026-11-02T10:00:00Z',
    account: { id: 'acct-1', name: 'Admin Example', kind: 'personal', suspended: false },
    project: { id: 'p-1', slug: 'demo', name: 'Demo Project' },
    owner: { id: 'u-1', displayName: 'Admin Example', email: 'admin@example.com' },
    addedBy: { source: 'cli', userId: null, displayName: null },
    use: {
      days: 30, challenges: 12, unqueried: 1, queries: 41, lastPublishedAt: '2026-12-09T08:00:00Z',
      daily: [...Array<number>(27).fill(0), 2, 0, 10], previous: 9,
    },
    ...over,
  };
}

const DOMAINS = (r: { url: string }) => r.url === '/api/admin/domains';
const settle = () => new Promise((r) => setTimeout(r));

describe('StaffDomainsTable', () => {
  beforeAll(() => void provideLocale(KIT_MESSAGES, SHARED_MESSAGES));

  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StaffDomainsTable],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_ROOT, useValue: '/api/admin' },
        { provide: KIT_PAGER_TEXTS, useValue: () => ({ label: 'Pages', size: 'Rows per page', prev: 'Previous page', next: 'Next page' }) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function render(inputs: Record<string, string> = {}) {
    const fixture = TestBed.createComponent(StaffDomainsTable);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return fixture;
  }

  it('asks the staff tree for a page with the period and the sort, and reads the total', async () => {
    const fixture = render();
    const req = http.expectOne(DOMAINS);
    const p = req.request.params;
    expect([p.get('limit'), p.get('offset'), p.get('days'), p.get('sort'), p.get('dir')]).toEqual(['25', '0', '30', 'use', 'desc']);
    expect(p.has('q')).toBe(false);
    req.flush([row()], { headers: { 'X-Total-Count': '73' } });
    await settle();
    fixture.detectChanges();
    expect(fixture.componentInstance.paging.total()).toBe(73);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('demo.example.com');
    expect(el.textContent).toContain('+1');
    expect(el.textContent).toContain('Command line');
    expect(el.querySelector('app-sparkline')).not.toBeNull();
    expect(el.textContent).toContain('12 challenges');
    expect(el.textContent).toContain('41 queries');
    expect(el.textContent).toContain('1 unqueried');
    expect(el.querySelector('kit-pager')).not.toBeNull();
  });

  it('sends the fixed account or adder of a drill-down', () => {
    render({ account: 'acct-9' });
    const req = http.expectOne(DOMAINS);
    expect(req.request.params.get('account')).toBe('acct-9');
    req.flush([]);
  });

  it('filters by typed text after a pause, from page one', async () => {
    vi.useFakeTimers();
    try {
      const fixture = render();
      http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
      await vi.advanceTimersByTimeAsync(0);
      void fixture.componentInstance.paging.forward();
      http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
      await vi.advanceTimersByTimeAsync(0);
      void fixture.componentInstance.paging.forward();
      http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
      await vi.advanceTimersByTimeAsync(0);

      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[type=search]')!;
      input.value = 'acme shop';
      input.dispatchEvent(new Event('input'));
      http.expectNone(DOMAINS);
      await vi.advanceTimersByTimeAsync(300);
      const req = http.expectOne(DOMAINS);
      expect(req.request.params.get('q')).toBe('acme shop');
      expect(req.request.params.get('offset')).toBe('0');
      req.flush([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('toggles a sort from its header and returns to page one', async () => {
    const fixture = render();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    void fixture.componentInstance.paging.forward();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    void fixture.componentInstance.paging.forward();
    const third = http.expectOne(DOMAINS);
    expect(third.request.params.get('offset')).toBe('50');
    third.flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    fixture.detectChanges();

    const header = (label: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.kit-column-head button.kit-sort')].find((b) => b.textContent?.includes(label))!;
    header('Challenges').click();
    let req = http.expectOne(DOMAINS);
    expect([req.request.params.get('sort'), req.request.params.get('dir'), req.request.params.get('offset')]).toEqual(['use', 'asc', '0']);
    req.flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    fixture.detectChanges();

    header('Domain').click();
    req = http.expectOne(DOMAINS);
    expect([req.request.params.get('sort'), req.request.params.get('dir')]).toEqual(['name', 'asc']);
    req.flush([]);
  });

  it('sends the state, from page one', async () => {
    const fixture = render();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    fixture.detectChanges();
    const pill = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=group] button.kit-pill')].find((b) => b.textContent?.includes('waiting'))!;
    pill.click();
    let req = http.expectOne(DOMAINS);
    expect(req.request.params.get('state')).toBe('waiting');
    req.flush([]);
    await settle();
    fixture.detectChanges();
  });

  it('keeps its column widths across pages', async () => {
    const fixture = render();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '100' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const widths = () => el.querySelector<HTMLElement>('.kit-data-list')!.style.getPropertyValue('--kit-cols');
    const before = widths();
    void fixture.componentInstance.paging.forward();
    http.expectOne(DOMAINS).flush([row({ id: 'alias-2', names: ['a-much-longer-name-than-the-first.customer.example.org'] })], { headers: { 'X-Total-Count': '100' } });
    await settle();
    fixture.detectChanges();
    expect(widths()).toEqual(before);
  });

  it('shows the state counts as pills that filter, and a pressed pill again clears it', async () => {
    const fixture = render();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '13', 'X-State-Counts': 'active=7,waiting=5,not-resolving=0,unqueried=1' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const pills = () => [...el.querySelectorAll<HTMLButtonElement>('[role=group] button.kit-pill')];
    expect(pills().map((b) => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['7 active', '5 waiting', '0 not resolving', '1 unqueried']);
    pills()[3].click();
    let req = http.expectOne(DOMAINS);
    expect(req.request.params.get('state')).toBe('unqueried');
    req.flush([row()], { headers: { 'X-Total-Count': '1', 'X-State-Counts': 'active=7,waiting=5,not-resolving=0,unqueried=1' } });
    await settle();
    fixture.detectChanges();
    expect(pills()[3].getAttribute('aria-pressed')).toBe('true');
    pills()[3].click();
    req = http.expectOne(DOMAINS);
    expect(req.request.params.has('state')).toBe(false);
    req.flush([]);
  });

  it('says "—" for a row without challenges, not a column of zeros', async () => {
    const fixture = render();
    const idle = row({ use: { days: 30, challenges: 0, unqueried: 0, queries: 0, lastPublishedAt: null, daily: Array<number>(30).fill(0), previous: 0 } });
    http.expectOne(DOMAINS).flush([idle], { headers: { 'X-Total-Count': '1' } });
    await settle();
    fixture.detectChanges();
    const cell = (fixture.nativeElement as HTMLElement).querySelector('.kit-data-row .kit-data-cell.end')!;
    // The cell's label (its column name, hidden on a wide screen) comes first; the value is the rest.
    expect(cell.textContent?.replace('Challenges', '').trim()).toBe('—');
    expect(cell.querySelector('app-sparkline')).toBeNull();
    expect(cell.textContent).not.toContain('queries');
  });

  it('leaves out the column a drill-down is about, and says what an empty list means', async () => {
    const fixture = render({ addedBy: 'u-7' });
    http.expectOne(DOMAINS).flush([], { headers: { 'X-Total-Count': '0' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const heads = [...el.querySelectorAll('.kit-col-head')].map((h) => h.textContent?.trim());
    expect(heads).toEqual(['Domain', 'Account', 'Challenges', 'Last use', 'State']);
    expect(el.querySelector('.kit-empty')!.textContent?.trim()).toBe('Added no domains.');
    expect(el.querySelector('kit-pager')).not.toBeNull();
  });

  it('links a row to the domain drill-down', async () => {
    const fixture = render({ account: 'acct-1' });
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '1' } });
    await settle();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('a.kit-row-link')!.getAttribute('href')).toBe('/domains/alias-1');
    expect([...el.querySelectorAll('.kit-col-head')].map((h) => h.textContent?.trim())).not.toContain('Account');
  });

  it("on an account's tab, a row does not repeat the account", async () => {
    const fixture = render({ account: 'acct-1' });
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '1' } });
    await settle();
    fixture.detectChanges();
    const dataRow = (fixture.nativeElement as HTMLElement).querySelector(".kit-data-row")!;
    // The domain's chip says where it lives (its project); the account is not in the row at all.
    expect(dataRow.querySelector(".kit-chip-path")!.textContent?.trim()).toBe("demo");
    expect(dataRow.textContent).not.toContain("Admin Example");
  });

  it('says "0 of 13 domains" while a filter narrows it', async () => {
    const fixture = render();
    http.expectOne(DOMAINS).flush([row()], { headers: { 'X-Total-Count': '13', 'X-Unfiltered-Count': '13' } });
    await settle();
    expect(fixture.componentInstance.countLine()).toBe('13 domains');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[role=group] button.kit-pill')!.click();
    http.expectOne(DOMAINS).flush([], { headers: { 'X-Total-Count': '0', 'X-Unfiltered-Count': '13' } });
    await settle();
    expect(fixture.componentInstance.countLine()).toBe('0 of 13 domains');
  });
});
