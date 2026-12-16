import { TestBed } from '@angular/core/testing';
import { ApiService, Interaction } from '@acme/shared';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { InteractionsPanelComponent } from './interactions-panel.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@acme/shared';
import { CONSOLE_MESSAGES } from '../../messages.generated';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

const URL = '/api/v1/accounts/00000000-0000-7000-8000-0000000000a1/projects/7/interactions';

/** The pager's state settles a few microtasks after the response is flushed. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
function interaction(over: Partial<Interaction> = {}): Interaction {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    aliasLabel: 'alias-1',
    challengeName: '_acme-challenge.shop.example.com',
    domainNames: ['shop.example.com'],
    keyId: 'key-1',
    clientIp: '203.0.113.9',
    fqdnForm: 'alias',
    publishedAt: '2026-01-01T00:00:00Z',
    withdrawnAt: '2026-01-01T00:00:05Z',
    firstQueriedAt: '2026-01-01T00:00:02Z',
    lastQueriedAt: '2026-01-01T00:00:02Z',
    queryCount: 1,
    outcome: 'validated',
    ...over,
  };
}

describe('InteractionsPanelComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [InteractionsPanelComponent],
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

  function create(projectId = 7) {
    const fixture = TestBed.createComponent(InteractionsPanelComponent);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    return fixture;
  }

  it('requests limit/offset against the project path and reads X-Total-Count', async () => {
    const fixture = create(7);

    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('offset')).toBe('0');
    req.flush([interaction()], { headers: { 'X-Total-Count': '3' } });
    await settle();

    expect(fixture.componentInstance.paging.total()).toBe(3);
  });

  it('falls back to the row count when X-Total-Count is missing', async () => {
    const fixture = create();
    http
      .expectOne((r) => r.url === URL)
      .flush([interaction(), interaction({ id: '00000000-0000-7000-8000-000000000002' })]);
    await settle();
    expect(fixture.componentInstance.paging.total()).toBe(2);
  });

  it('sends unqueried=true and resets to page one when the switch is toggled', async () => {
    const fixture = create();
    http.expectOne((r) => r.url === URL).flush([interaction()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    void fixture.componentInstance.paging.goTo(2);
    const paged = http.expectOne((r) => r.url === URL);
    expect(paged.request.params.get('offset')).toBe('25');
    paged.flush([interaction()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    fixture.componentInstance.onlyUnqueried = true;
    fixture.componentInstance.reload();
    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('unqueried')).toBe('true');
    expect(req.request.params.get('offset')).toBe('0');
    expect(fixture.componentInstance.paging.page()).toBe(1);
    req.flush([]);
  });

  it('debounces typing instead of firing a request per keystroke', () => {
    vi.useFakeTimers();
    const fixture = create();
    http.expectOne((r) => r.url === URL).flush([interaction()]);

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

  it('shows the "nothing published yet" empty state when unfiltered and empty', async () => {
    const fixture = create();
    http.expectOne((r) => r.url === URL).flush([]);
    await settle();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No challenges yet.');
    expect(fixture.nativeElement.textContent).not.toContain('Every publication was queried');
  });

  it('shows the "every publication was queried" empty state, distinct from the other one, under the unqueried filter', async () => {
    const fixture = create();
    http.expectOne((r) => r.url === URL).flush([interaction()]);
    await settle();
    fixture.detectChanges();

    fixture.componentInstance.onlyUnqueried = true;
    fixture.componentInstance.reload();
    http.expectOne((r) => r.url === URL).flush([]);
    await settle();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Every publication was queried');
    expect(fixture.nativeElement.textContent).not.toContain('No challenges yet.');
  });
});
