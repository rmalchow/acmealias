import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { API_ROOT, KIT_MESSAGES, type Me, SHARED_MESSAGES, SessionService, provideLocale } from '@picoalias/shared';
import { ThemePage, type Look } from './theme.component';
import { ADMIN_MESSAGES } from './messages';

// The texts the app shows (app.config.ts loads the same sets): the specs assert the English.
provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES);

const settle = () => new Promise((r) => setTimeout(r));
/** The appearance is read and changed on the staff API, as picogit's is on its admin API. */
const at = (r: { url: string; method: string }) => r.url === '/api/admin/appearance';

const look: Look = {
  wordmark: 'Acme Web', default_wordmark: 'PicoAlias', accent: '#1e7d3a', default_accent: '#0b5cad', logo: null, rev: 3,
  brand: { wordmark: 'Acme Web', logo_url: null, accent: '#1e7d3a', background_url: null },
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

  it('shows the saved wordmark, and an empty one shows the default name as its placeholder', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(at).flush({ ...look, wordmark: '', brand: { ...look.brand, wordmark: 'PicoAlias' } });
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector<HTMLInputElement>('#theme-wordmark')!.value).toBe('');
    expect(el.querySelector<HTMLInputElement>('#theme-wordmark')!.placeholder).toBe('PicoAlias');
  });

  it('sends the rev it was read at and only the field that changed, then shows the answer', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(at).flush(look);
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

    const patch = http.expectOne(at);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ rev: 3, wordmark: 'Mint Ops' });
    patch.flush({ ...look, wordmark: 'Mint Ops', rev: 4, brand: { ...look.brand, wordmark: 'Mint Ops' } });
    await settle();
    f.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#theme-wordmark')!.value).toBe('Mint Ops');
  });

  it('offers Reset only while the accent differs from the default, and Save then sends the default', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(at).flush(look);
    await settle();
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.acme-accent-reset')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('button.kit-btn:not(.ghost):not(.primary)')!.click();
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.acme-accent-reset')!.click();
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button.kit-btn.primary')!.click();

    const patch = http.expectOne(at);
    expect(patch.request.body).toEqual({ rev: 3, accent: '#0b5cad' });
    patch.flush({ ...look, accent: '#0b5cad', rev: 4, brand: { ...look.brand, accent: '#0b5cad' } });
    await settle();
    f.detectChanges();
    expect(el.querySelector('.acme-accent-reset')).toBeNull();
  });

  it('hides Reset when the accent is already the default', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(at).flush({ ...look, accent: '#0b5cad', brand: { ...look.brand, accent: '#0b5cad' } });
    await settle();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.acme-accent-reset')).toBeNull();
  });

  it('a staff member who may not read the appearance sees the read-only note', async () => {
    const f = TestBed.createComponent(ThemePage);
    f.detectChanges();
    http.expectOne(at).flush({ error: { code: 'forbidden', message: 'no' } }, { status: 403, statusText: 'Forbidden' });
    await settle();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.kit-card-body-padded')!.textContent).toContain('Only staff administrators');
  });
});
