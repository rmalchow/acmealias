import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Theme } from '@pico/pico-uikit';
import { API_ROOT, KIT_MESSAGES, SHARED_MESSAGES, type Me, SessionService, provideLocale } from '@acme/shared';
import { signal } from '@angular/core';
import { AppComponent } from './app.component';
import { InstanceTheme } from './instance-theme';
import { ADMIN_MESSAGES } from './messages';

// The texts the app shows (app.config.ts loads the same sets): the specs assert the English.
provideLocale(KIT_MESSAGES, SHARED_MESSAGES, ADMIN_MESSAGES);

/** A staff-plane session as `/api/admin/me` answers it: no account, no roles. */
function staffMe(staff: boolean): Me {
  return {
    subject: 'idp|admin',
    displayName: 'Admin Example',
    groups: ['acme-admin', 'authentik Admins'],
    staff,
    adminGroups: ['acmealias-admins'],
  } as unknown as Me;
}

/**
 * The staff console's frame: the Staff badge (admin-console: told apart at a glance), and the three
 * states `/api/admin/me` decides — signed out, signed in and refused, staff.
 */
describe('Staff AppComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_ROOT, useValue: '/api/admin' },
        // The shell's brand is the instance theme; this spec is about the shell, so the theme is a fixed factory default.
        { provide: InstanceTheme, useValue: { brand: signal({ wordmark: 'AcmeAlias', logo_url: null, topbar: 'accent' }), accent: signal('#55ffdd'), reload: () => Promise.resolve() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function render() {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('marks its bar as the staff console and lists the five staff screens', () => {
    TestBed.inject(SessionService).me.set(staffMe(true));
    const el = render();
    expect(el.querySelector('kit-top-bar .kit-sub')?.textContent?.trim()).toBe('Staff');
    const nav = [...el.querySelectorAll('nav.kit-nav a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(nav).toEqual([
      ['Domains', '/domains'],
      ['Accounts', '/accounts'],
      ['People', '/people'],
      ['Staff log', '/log'],
      ['Theme', '/theme'],
    ]);
  });

  it('refuses a non-staff session with one screen: name, groups, required groups, sign-out — and asks for no data', () => {
    TestBed.inject(SessionService).me.set(staffMe(false));
    const el = render();
    const refusal = el.querySelector('app-refusal')!;
    expect(refusal).not.toBeNull();
    expect(refusal.textContent).toContain('Admin Example');
    const pills = (sel: string) => [...refusal.querySelectorAll(sel)].map((p) => p.textContent?.trim());
    expect(pills('dd:nth-of-type(1) .kit-pill')).toEqual(['acme-admin', 'authentik Admins']);
    expect(pills('dd:nth-of-type(2) .kit-pill')).toEqual(['acmealias-admins']);
    expect([...refusal.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Sign out']);
    expect(el.querySelector('aside.kit-sidenav')).toBeNull();
    expect(el.querySelector('router-outlet')).toBeNull();
    // afterEach's verify(): not one request was made.
  });

  it('shows the signed-out screen when nobody is signed in, whose button starts the staff sign-in', async () => {
    const session = TestBed.inject(SessionService);
    const load = session.load();
    http.expectOne('/api/admin/me').flush(null, { status: 401, statusText: 'Unauthorized' });
    await load;
    const el = render();
    expect(el.querySelector('app-signed-out')).not.toBeNull();
    expect(el.querySelector('kit-top-bar')).toBeNull();
  });

  it('offers the other theme mode and sign-out in the user menu', () => {
    TestBed.inject(SessionService).me.set(staffMe(true));
    const theme = TestBed.inject(Theme);
    theme.choice.set('light');
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const userButton = () => root.querySelector<HTMLButtonElement>('kit-user-menu button[aria-haspopup="menu"]')!;
    userButton().click();
    fixture.detectChanges();
    const items = () => [...root.querySelectorAll<HTMLElement>('[role=menu] [role^=menuitem]')];
    expect(items().map((b) => b.textContent?.trim())).toEqual(['Dark mode', 'Sign out']);
    items()[0].click();
    fixture.detectChanges();
    expect(theme.mode()).toBe('dark');
    userButton().click();
    fixture.detectChanges();
    expect(items()[0].textContent?.trim()).toBe('Light mode');
  });
});
