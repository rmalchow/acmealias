import { TestBed } from '@angular/core/testing';
import { ApiService, ChallengeEntry } from '@acme/shared';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChallengesComponent } from './challenges.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@acme/shared';
import { CONSOLE_MESSAGES } from '../../messages.generated';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

const URL = '/api/v1/accounts/00000000-0000-7000-8000-0000000000a1/challenges';

/** The pager's state settles a few microtasks after the response is flushed. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
function entry(over: Partial<ChallengeEntry> = {}): ChallengeEntry {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    aliasLabel: 'alias-1',
    challengeName: '_acme-challenge.shop.example.com',
    value: 'abc',
    publishedBy: 'key-1',
    createdAt: '2026-01-01T00:00:00Z',
    expiresAt: '2026-01-01T00:05:00Z',
    ageSeconds: 12,
    ...over,
  };
}

describe('ChallengesComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChallengesComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    // Every account-scoped call names its account in the path, so the client has to
    // have one before a component can make any.
    TestBed.inject(ApiService).setAccount('00000000-0000-7000-8000-0000000000a1');
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  it('requests limit/offset and reads X-Total-Count for the pager', async () => {
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();

    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('offset')).toBe('0');
    req.flush([entry()], { headers: { 'X-Total-Count': '9' } });
    await settle();

    expect(fixture.componentInstance.paging.total()).toBe(9);
  });

  it('falls back to the row count when X-Total-Count is missing', async () => {
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([entry(), entry({ id: '00000000-0000-7000-8000-000000000002' })]);
    await settle();
    expect(fixture.componentInstance.paging.total()).toBe(2);
  });

  it('changing the filter resets to page one', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();
    // A total large enough that page 2 exists.
    http.expectOne((r) => r.url === URL).flush([entry()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    void fixture.componentInstance.paging.goTo(2);
    const paged = http.expectOne((r) => r.url === URL);
    expect(paged.request.params.get('offset')).toBe('25');
    paged.flush([entry()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    fixture.componentInstance.query = 'shop';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(250);
    // Exactly one read, for the first page.
    const filtered = http.expectOne((r) => r.url === URL);
    expect(filtered.request.params.get('offset')).toBe('0');
    expect(fixture.componentInstance.paging.page()).toBe(1);
    filtered.flush([]);
  });

  it('debounces typing instead of firing a request per keystroke', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([entry()]);

    fixture.componentInstance.query = 's';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(100);
    fixture.componentInstance.query = 'shop';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(200);
    http.expectNone((r) => r.url === URL);

    vi.advanceTimersByTime(50);
    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('q')).toBe('shop');
    req.flush([]);
  });

  it('shows the quiet empty state when nothing is answerable and no filter is set', async () => {
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([]);
    await settle();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No challenge is live right now');
    expect(fixture.nativeElement.textContent).not.toContain('No live challenge matches this filter');
  });

  it('shows the filtered empty state, distinct from the quiet one, when a filter matches nothing', async () => {
    const fixture = TestBed.createComponent(ChallengesComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([entry()]);
    await settle();
    fixture.detectChanges();

    fixture.componentInstance.query = 'nomatch';
    fixture.componentInstance.load();
    http.expectOne((r) => r.url === URL).flush([]);
    await settle();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No live challenge matches this filter');
    expect(fixture.nativeElement.textContent).not.toContain('No challenge is live right now');
  });
});
