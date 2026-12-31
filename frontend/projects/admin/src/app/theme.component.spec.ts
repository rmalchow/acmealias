import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { API_ROOT, KIT_MESSAGES, type Me, SHARED_MESSAGES, SessionService, provideLocale, type InstanceThemeState } from '@picoalias/shared';
import { ThemePage } from './theme.component';
import { ADMIN_MESSAGES } from './messages';

// The texts the app shows (app.config.ts loads the same sets): the specs assert the English.
provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES);

const settle = () => new Promise((r) => setTimeout(r));
const at = (path: string) => (r: { url: string }) => r.url === `/api/admin${path}`;
// The read is the public one (the shared theme service reads it for everyone); the saves go to the staff API.
const readTheme = (r: { url: string; method: string }) => r.method === 'GET' && r.url === '/api/v1/theme';

const saved: InstanceThemeState = {
  wordmark: 'Acme Web', accent: '#1e7d3a', logo: null,
  factory: { wordmark: 'PicoAlias', accent: '#0b5cad' },
  own: { wordmark: true, accent: true, logo: false },
};

describe('Instance theme page', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([]),
        { provide: API_ROOT, useValue: '/api/admin' },
      ],
    });
    TestBed.inject(SessionService).me.set({ displayName: 'Ada', staff: true } as unknown as Me);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('shows the saved wordmark, and an empty field shows the factory default as its hint', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(readTheme).flush({ ...saved, own: { ...saved.own, wordmark: false } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector<HTMLInputElement>('#theme-wordmark')!.value).toBe('');
    expect(el.textContent).toContain('PicoAlias');
  });

  it('saves only the field that changed, then reads the theme back', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(readTheme).flush(saved);
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;

    el.querySelector<HTMLButtonElement>('button.kit-btn:not(.ghost):not(.primary)')!.click();
    f.detectChanges();
    const wordmark = el.querySelector<HTMLInputElement>('#theme-wordmark')!;
    wordmark.value = 'Mint Ops';
    wordmark.dispatchEvent(new Event('input'));
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button.kit-btn.primary')!.click();

    const patch = http.expectOne(at('/theme'));
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ wordmark: 'Mint Ops' });
    patch.flush({});
    await settle();
    http.expectOne(readTheme).flush({ ...saved, wordmark: 'Mint Ops' });
    await settle();
    f.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#theme-wordmark')!.value).toBe('Mint Ops');
  });
});
