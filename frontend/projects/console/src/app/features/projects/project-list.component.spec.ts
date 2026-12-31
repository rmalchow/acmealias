import { TestBed } from '@angular/core/testing';
import { ApiService, Project } from '@picoalias/shared';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ProjectListComponent } from './project-list.component';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from '../../messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

const URL = '/api/v1/accounts/00000000-0000-7000-8000-0000000000a1/projects';

/** The pager's state settles a few microtasks after the response is flushed. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}
function project(over: Partial<Project> = {}): Project {
  return {
    id: '00000000-0000-7000-8000-000000000001',
    slug: 'shop',
    name: 'Shop',
    createdAt: '2026-01-01T00:00:00Z',
    permittedActions: [],
    // What the LISTING carries: the counts, not the contents.
    nodeCount: 2,
    domainCount: 3,
    ...over,
  };
}

describe('ProjectListComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectListComponent],
      providers: [
        provideRouter([]),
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

  it('requests limit/offset from the page state and reads X-Total-Count for the pager', async () => {
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();

    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('offset')).toBe('0');
    // The service orders it, projects needing attention first, so the order holds across pages.
    expect(req.request.params.get('sort')).toBe('attention');
    req.flush([project()], { headers: { 'X-Total-Count': '137' } });
    await settle();

    expect(fixture.componentInstance.paging.total()).toBe(137);
  });

  it('falls back to the row count when X-Total-Count is missing', async () => {
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();

    const req = http.expectOne((r) => r.url === URL);
    req.flush([project(), project({ id: '00000000-0000-7000-8000-000000000002' })]);
    await settle();

    expect(fixture.componentInstance.paging.total()).toBe(2);
  });

  it('changing the filter resets to page one', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();
    // A total large enough that page 3 exists.
    http.expectOne((r) => r.url === URL).flush([project()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    // Page forward, as if the operator had paged into the old result set.
    void fixture.componentInstance.paging.goTo(3);
    const paged = http.expectOne((r) => r.url === URL);
    expect(paged.request.params.get('offset')).toBe('50');
    paged.flush([project()], { headers: { 'X-Total-Count': '100' } });
    await settle();

    // Now type a filter, the way an operator actually would. Exactly one read, for page one.
    fixture.componentInstance.query = 'acme';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(250);
    const filtered = http.expectOne((r) => r.url === URL);
    expect(filtered.request.params.get('offset')).toBe('0');
    expect(fixture.componentInstance.paging.page()).toBe(1);
    filtered.flush([]);
  });

  it('debounces typing instead of firing a request per keystroke', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([project()]);

    fixture.componentInstance.query = 'a';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(100);
    fixture.componentInstance.query = 'ac';
    fixture.componentInstance.onQueryChange();
    vi.advanceTimersByTime(100);
    fixture.componentInstance.query = 'acme';
    fixture.componentInstance.onQueryChange();

    // Less than the 250ms debounce has elapsed since the last keystroke: nothing sent yet.
    vi.advanceTimersByTime(200);
    http.expectNone((r) => r.url === URL);

    vi.advanceTimersByTime(50);
    const req = http.expectOne((r) => r.url === URL);
    expect(req.request.params.get('q')).toBe('acme');
    req.flush([]);
  });

  it('marks the project that needs attention: a warn pill for waiting domains, a dot on a zero count', async () => {
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();
    http.expectOne((r) => r.url === URL).flush([
      project({ slug: 'healthy', domainsWaiting: 0 }),
      project({ id: '00000000-0000-7000-8000-000000000002', slug: 'shop-prod', domainsWaiting: 1 }),
      project({ id: '00000000-0000-7000-8000-000000000003', slug: 'intranet', nodeCount: 0, domainsWaiting: 0 }),
    ]);
    await settle();
    fixture.detectChanges();

    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.kit-data-row'));
    const [healthy, waiting, empty] = rows;
    // A healthy row carries no tone at all.
    expect(healthy.querySelector('.kit-pill.warn, .kit-dot')).toBeNull();
    // The waiting count is a warn pill that leads to the project's domains.
    const pill = waiting.querySelector<HTMLAnchorElement>('a.kit-pill.warn')!;
    expect(pill.textContent?.trim()).toBe('1 waiting');
    expect(pill.getAttribute('href')).toContain('tab=domains');
    // "0 nodes" is visibly unfinished; the non-zero count beside it is not.
    const pills = Array.from(empty.querySelectorAll('.kit-pill'));
    expect(pills[0].textContent?.trim()).toBe('0 nodes');
    expect(pills[0].querySelector('.kit-dot.warn')).not.toBeNull();
    expect(pills[1].querySelector('.kit-dot')).toBeNull();
  });
});
