import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Account, type Me, SessionService, accountLabel } from '@acme/shared';
import { AccountSwitcherComponent } from './account-switcher.component';
import { AccountsService } from './accounts.service';
import { KIT_MESSAGES, SHARED_MESSAGES, provideLocale } from '@acme/shared';
import { CONSOLE_MESSAGES } from '../../messages.generated';

provideLocale(KIT_MESSAGES, SHARED_MESSAGES, CONSOLE_MESSAGES);

function account(over: Partial<Account>): Account {
  return {
    id: 'acct-1',
    slug: 'acme',
    name: 'Acme',
    createdAt: '2026-01-01T00:00:00Z',
    selected: false,
    kind: 'team',
    owner: true,
    suspended: false,
    ...over,
  };
}

/** n team accounts, the first of them selected. */
function team(n: number): Account[] {
  return Array.from({ length: n }, (_, i) =>
    account({ id: `acct-${i}`, slug: `team-${i}`, name: `Team ${i}`, selected: i === 0 }),
  );
}

describe('AccountSwitcherComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AccountSwitcherComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
  });

  function render(accounts: Account[]) {
    TestBed.inject(AccountsService).accounts.set(accounts);
    const fixture = TestBed.createComponent(AccountSwitcherComponent);
    fixture.detectChanges();
    return fixture;
  }

  /** The filter lives in the open menu, so the menu is opened first. */
  function open(fixture: ReturnType<typeof render>): HTMLElement {
    const el: HTMLElement = fixture.nativeElement;
    el.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click();
    fixture.detectChanges();
    return el;
  }

  // The threshold, from both sides. Below five the whole list is on screen and a search field is a
  // control that has to be dismissed to see what it was covering; at five, scanning stops working.
  it('offers no search below five accounts', () => {
    const el = open(render(team(4)));
    expect(el.querySelector('[role="menu"]'), 'the menu did not open').not.toBeNull();
    expect(el.querySelector('input[type="search"]')).toBeNull();
  });

  it('offers search at five accounts', () => {
    const el = open(render(team(5)));
    expect(el.querySelector('input[type="search"]')).not.toBeNull();
  });

  // The naming rule itself lives in shared (accountLabel) and is asserted with it. What this pins
  // is that the switcher USES it — the failure being a component that grows its own copy back and
  // then disagrees with the picker sitting on the same page.
  it('names accounts through the shared rule', () => {
    const fixture = render(team(1));
    const c = fixture.componentInstance as unknown as { label: typeof accountLabel };
    expect(c.label).toBe(accountLabel);
    expect(c.label({ kind: 'personal', name: 'dana@corp.example' } as Account)).toBe('Personal');
    expect(c.label({ kind: 'team', name: 'Acme Ltd' } as Account)).toBe('Acme Ltd');
  });

  // admin-console, "The account switcher offers the team account": the accounts, a way to see all
  // of them, and a way to add a team account — with one account as much as with many.
  it('lists the accounts, all accounts and adding a team account', () => {
    const el = open(render(team(1)));
    const items = [...el.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent!.trim());
    expect(items).toEqual(['Team 0', 'All accounts', 'Add a team account']);
    expect(el.querySelector('[role="menuitem"][aria-checked="true"]')!.textContent).toContain('Team 0');
    expect(el.querySelector('a[href="/accounts/new"]')).not.toBeNull();
  });

  // admin-console: the account switcher carries the same "Staff console" item as the user menu, for
  // staff only (staff-activity D5), after "Add a team account" behind a separator.
  it('offers the staff console to staff, in a new tab', () => {
    TestBed.inject(SessionService).me.set({ staff: true, staffConsoleUrl: 'http://admin.localhost' } as Me);
    const el = open(render(team(1)));
    const items = [...el.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent!.trim());
    expect(items).toEqual(['Team 0', 'All accounts', 'Add a team account', 'Staff console']);
    const link = el.querySelector<HTMLAnchorElement>('a[href="http://admin.localhost"]')!;
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
  });

  it('shows no staff console item, enabled or disabled, to anybody else', () => {
    TestBed.inject(SessionService).me.set({ staff: false, staffConsoleUrl: null } as Me);
    const el = open(render(team(1)));
    expect(el.textContent).not.toContain('Staff console');
  });
});
