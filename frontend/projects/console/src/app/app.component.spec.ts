import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Account, type Me, SessionService } from '@picoalias/shared';
import { Theme } from '@pico/pico-uikit';
import { AppComponent } from './app.component';
import { AccountsService } from './features/accounts/accounts.service';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@picoalias/shared';
import { CONSOLE_MESSAGES } from './messages';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

function account(over: Partial<Account>): Account {
  return {
    id: 'acct-1',
    slug: 'acme',
    name: 'Acme',
    createdAt: '2026-01-01T00:00:00Z',
    selected: true,
    kind: 'team',
    owner: true,
    suspended: false,
    ...over,
  };
}

/** A signed-in session. */
function signedIn(staff: Partial<Me> = {}): void {
  TestBed.inject(SessionService).me.set({
    subject: 'idp|1',
    displayName: 'Reader',
    groups: [],
    roles: [],
    permissions: [],
    selectedAccountId: 'acct-1',
    ...staff,
  });
}

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideRouter([{ path: 'accounts', children: [] }]),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
  });

  it('shows no navigation on the picker, even with an account selected', async () => {
    // The picker's question is which account you want to be in. Wearing the current one's
    // navigation above it answers a different question and offers a click that leaves the screen
    // you came to use — and this is a real state, not a theoretical one, because the mark leads
    // here from inside an account.
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({})]);
    // Awaited: navigation is asynchronous, and the component seeds itself from the router's
    // CURRENT url at construction. Creating it first would read '/' and pass for the wrong reason.
    await TestBed.inject(Router).navigateByUrl('/accounts');
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.nav()).toEqual([]);
  });

  it('sends the mark to the account picker', () => {
    // The mark is the way OUT of wherever you are, and out of an account is the picker — the one
    // screen that answers "which account am I about to work in" before showing anything belonging
    // to one. NOT /projects: that is a shortcut to the current account's work, which is what the
    // navigation already is.
    //
    // Asserted on the rendered href rather than on the input, because what breaks this is somebody
    // changing the shell's default and the console forgetting to override it: the input would still
    // read the right value in one file while the anchor pointed elsewhere.
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({})]);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const brand: HTMLAnchorElement = fixture.nativeElement.querySelector('a.brand');
    expect(brand, 'the bar has no brand link at all').toBeTruthy();
    expect(brand.getAttribute('href')).toBe('/accounts');
  });

  it('lists the same places in a personal account, with no entry for team accounts', () => {
    // Adding a team account is the switcher's job; the sidebar is the map of this account.
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({ kind: 'personal' })]);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.nav().map((i) => i.label)).toEqual(['Projects', 'Audit', 'Settings']);
  });

  it('offers the account screens in a team account', () => {
    // Live challenges is deliberately absent from both — deferred, not dropped (task 6.2d).
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({})]);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.nav().map((i) => i.label)).toEqual(['Projects', 'Audit', 'Settings']);
  });

  it('changes the navigation when the account changes, without a reload', () => {
    // The switch is a signal write, not a page load (task 6.2c). If this ever needs a reload to
    // pass, the switcher has grown one back.
    signedIn();
    const accounts = TestBed.inject(AccountsService);
    accounts.accounts.set([account({ kind: 'personal' })]);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const first = fixture.componentInstance.nav();

    accounts.accounts.set([account({ kind: 'team' })]);
    fixture.detectChanges();
    expect(fixture.componentInstance.nav()).not.toBe(first);
    expect(fixture.componentInstance.nav().map((i) => i.label)).toEqual(['Projects', 'Audit', 'Settings']);
  });

  it('offers nothing but the one screen a suspended account has', () => {
    // Not the console in read-only: the account has one screen, the suspended notice.
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({ suspended: true })]);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.nav()).toEqual([]);
  });

  it('prompts when the session has expired', () => {
    signedIn();
    TestBed.inject(AccountsService).accounts.set([account({})]);
    TestBed.inject(SessionService).expired.set(true);
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    // The prompt is a kit dialog, appended to document.body — not inside the component's element.
    expect(document.body.textContent).toContain('session has expired');
    // And not dismissible: there is nothing to go back to, so it has no ×.
    const dialog = [...document.querySelectorAll('dialog.kit-dialog')].find((d) => d.textContent!.includes('session has expired'));
    expect(dialog?.querySelector('.kit-dialog-x')).toBeNull();
  });

  // admin-console, "A staff member is shown the way to the staff console": an item in the user menu
  // leading to the address /me gave, in a new tab — and for everybody else no item at all, not a
  // disabled one, so the staff console is not advertised to customers (staff-activity D5).
  describe('the staff console item', () => {
    function userMenu(): HTMLElement {
      TestBed.inject(AccountsService).accounts.set([account({})]);
      const fixture = TestBed.createComponent(AppComponent);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      el.querySelector<HTMLButtonElement>('.acme-user-menu button[aria-haspopup="menu"]')!.click();
      fixture.detectChanges();
      return el.querySelector<HTMLElement>('.acme-user-menu [role="menu"]')!;
    }

    it('is in the user menu for staff, opening the staff console in a new tab', () => {
      signedIn({ staff: true, staffConsoleUrl: 'http://admin.localhost' });
      const link = [...userMenu().querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')].find((a) => a.textContent?.includes('Staff console'));
      expect(link).toBeDefined();
      expect(link!.getAttribute('href')).toBe('http://admin.localhost');
      expect(link!.getAttribute('target')).toBe('_blank');
      expect(link!.getAttribute('rel')).toBe('noopener');
    });

    it('offers the other theme as one item, and switches to it', () => {
      signedIn({ staff: false, staffConsoleUrl: null });
      const theme = TestBed.inject(Theme);
      theme.choice.set('light');
      const menu = userMenu();
      expect(menu.querySelector('[role="menuitemradio"]')).toBeNull();
      const item = [...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find((b) => b.textContent?.includes('Dark mode'));
      expect(item).toBeDefined();
      expect(menu.textContent).not.toContain('Light mode');
      item!.click();
      expect(theme.mode()).toBe('dark');
      theme.choice.set(null);
    });

    it('is absent, not disabled, for somebody who is not staff', () => {
      signedIn({ staff: false, staffConsoleUrl: null });
      const menu = userMenu();
      expect(menu.textContent).not.toContain('Staff console');
      expect(menu.querySelector('[href*="admin"]')).toBeNull();
    });
  });
});
