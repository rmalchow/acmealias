import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map, startWith } from 'rxjs';
import {
  Footer, Icon as KitIcon, KIT_LANGUAGE, KitGlobalSearch, KitLangMenu, Theme, TopBar, type IconName, type LangOption, type ThemeBrand, type KitSearchResult } from '@pico/pico-uikit';
import { AccountSwitcherComponent } from './features/accounts/account-switcher.component';
import { AccountsService } from './features/accounts/accounts.service';
import { DialogRef, Dialogs, InstanceTheme, Menu, OFFERED_LANGUAGES, SessionService, SignedOutComponent, Toasts, currentLocale, pickLanguage, t, TranslatePipe, type NavItem } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';
import { Avatar } from '@pico/pico-uikit';

/**
 * The navigation lists the places inside the selected account, the same for both kinds
 * (redesign-ui-idp-kit, "Navigation follows the selected account"). Which account you are in, and
 * adding a team account, are the account switcher's business in the top bar, not the sidebar's: the
 * sidebar answers "where in this account am I", and it should not change shape because the account
 * is personal. What only a team account has (members, roles, system keys) is a part of Settings,
 * absent for a personal account, which says there once what a team account adds.
 *
 * `Live challenges` is in neither list and its route still exists: deferred, not dropped (6.2d).
 */
// The labels are keys, turned into text when the navigation is computed: a module constant is read before
// provideLocale has chosen the language.
type NavEntry = Omit<NavItem, 'label' | 'icon'> & { labelKey: string; icon: IconName };

export const PERSONAL_NAV: NavEntry[] = [
  { path: '/projects', labelKey: 'console.nav.projects', icon: 'folders' },
  { path: '/audit', labelKey: 'console.nav.audit', icon: 'history' },
  { path: '/settings', labelKey: 'console.nav.settings', icon: 'cog' },
];

export const TEAM_NAV: NavEntry[] = [
  { path: '/projects', labelKey: 'console.nav.projects', icon: 'folders' },
  { path: '/audit', labelKey: 'console.nav.audit', icon: 'history' },
  { path: '/settings', labelKey: 'console.nav.settings', icon: 'cog' },
];


/**
 * "Your session has expired": a dialog there is nothing to go back from, so it is not dismissible —
 * no ×, no Escape, no click outside (design D3). The only way on is signing in again; the request
 * that failed was not carried out, and closing the prompt would leave a screen whose every action
 * fails the same way.
 */
@Component({
  selector: 'app-session-expired',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <p>{{ 'console.session.expired_body' | t }}</p>
    <footer class="kit-dialog-foot">
      <button type="button" class="kit-btn primary" (click)="session.signIn()">{{ 'console.session.sign_in_again' | t }}</button>
    </footer>
  `,
})
export class SessionExpiredComponent {
  protected readonly session = inject(SessionService);
}

/** The picker is `/accounts` itself; `/accounts/new` (creating a team account) is a page like any other. */
const isPicker = (url: string) => /^\/accounts(?:[?#]|$)/.test(url);

@Component({
  selector: 'app-root',
  imports: [
    SignedOutComponent,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    Avatar,
    Icon,
    KitIcon,
    Footer,
    KitGlobalSearch,
    KitLangMenu,
    TopBar,
    Toasts,
    Menu,
    AccountSwitcherComponent,
    TranslatePipe,
  ],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly session = inject(SessionService);
  readonly accounts = inject(AccountsService);
  readonly theme = inject(Theme);
  private readonly router = inject(Router);
  private readonly dialogs = inject(Dialogs);

  /** A chosen search result opens its kind's page. Only projects are searched so far; the others return none. */
  protected open(provider: string, result: KitSearchResult): void {
    if (provider === t('console.search.projects')) void this.router.navigate(['/projects', result.id]);
  }
  private expiredRef: DialogRef<void> | null = null;
  /** The language the console's texts are in: the kit's menus follow it (USAGE.md section 27). */
  readonly lang = currentLocale();
  /** The language is read when the page loads (provideLocale), so the switch keeps the pick and loads the page again. */
  switchLanguage(tag: string): void {
    pickLanguage(tag);
    location.reload();
  }
  /** English only today; the menu lists what i18n/languages.json offers. */
  readonly languages: readonly LangOption[] = OFFERED_LANGUAGES.map((l) => ({ tag: l.tag, name: l.name }));
  private readonly instance = inject(InstanceTheme);
  /** The customer bar: the instance's logo and wordmark on the light or dark bar the scheme picks; the default mark takes the accent. */
  readonly brand = computed<ThemeBrand>(() => ({ wordmark: this.instance.wordmark(), logo_url: this.instance.logoUrl(), topbar: 'follow' }));

  constructor() {
    inject(KIT_LANGUAGE).set(this.lang);
    // The theme is public branding, so it is read for everybody, signed in or not. A failed read keeps the factory default.
    void this.instance.reload().catch(() => undefined);
    // The expiry prompt follows the session's flag: opened once when it turns true, closed if it
    // is ever cleared (a fresh sign-in in another tab).
    effect(() => {
      if (this.session.expired()) {
        this.expiredRef ??= this.dialogs.open(SessionExpiredComponent, {
          title: t('console.session.expired_title'),
          dismissible: false,
          width: 'var(--dialog-width-sm)',
        });
      } else if (this.expiredRef) {
        this.expiredRef.close();
        this.expiredRef = null;
      }
    });
  }

  /**
   * What the user menu says under the name: the roles held IN THE SELECTED ACCOUNT, named by
   * whoever owns it. The identity-provider groups that used to grant them are printed nowhere any
   * more, because they grant nothing (design C10). A personal account has no roles at all — its
   * owner's authority is the account (design C9) — so it says nothing there.
   */
  readonly rolesHere = computed(() => {
    const account = this.accounts.current();
    if (!account || account.kind !== 'team') return [];
    return this.session.me()?.roles ?? [];
  });

  /**
   * The navigation of the SELECTED ACCOUNT, recomputed when the selection changes — which is
   * what task 6.2c asks for and what the switcher's `location.reload()` used to prevent. The
   * account list is loaded before the first render (app.config's initializer), so this is right
   * the first time rather than flickering from one shape into the other.
   *
   * Nothing while no account is selected: the picker is the only screen reachable from that
   * state, and a row of links that all redirect back to it is worse than no row at all — which
   * is what an empty list gets, the shell rendering no navigation rather than an empty rule
   * across the page. Nothing either while the account is suspended: that account has exactly one
   * screen.
   *
   * And nothing ON the picker, even when an account IS selected. That screen's question is which
   * account you want to be in; wearing the current one's navigation above it answers a different
   * question and invites a click that would leave the screen you came to use. The picker is
   * reachable with a selection — the mark leads there — so this is a real state and not a
   * theoretical one.
   */
  readonly nav = computed<NavItem[]>(() => {
    if (this.onPicker()) return [];
    const account = this.accounts.current();
    if (!account || account.suspended) return [];
    const items = account.kind === 'personal' ? PERSONAL_NAV : TEAM_NAV;
    return items.map((e) => ({ path: e.path, icon: e.icon, label: t(e.labelKey) }));
  });

  /**
   * Whether the picker is the screen on show.
   *
   * From the router rather than from the selection, because the two are independent: a session
   * with an account selected can be standing on the picker, which is exactly the case this
   * exists for.
   *
   * `startWith` seeds it from the router's current URL, so the first render is right rather than
   * rendering the navigation and then withdrawing it once a navigation event arrives.
   */
  private readonly onPicker = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => isPicker(e.urlAfterRedirects)),
      startWith(isPicker(this.router.url)),
    ),
    { initialValue: isPicker(this.router.url) },
  );

  /**
   * A member of this account who holds no role, and therefore may do nothing in it.
   *
   * THE SCREEN HAS TO SAY THIS OR IT LIES. Row-level security empties rather than fails, so what
   * such a member actually gets from every listing is zero rows and no error — arithmetically
   * correct, and indistinguishable from an account with nothing in it. Without this strip the
   * first thing a newly joined colleague sees is a product that appears to be broken, and the
   * conclusion they draw is about us rather than about a role nobody has assigned yet.
   *
   * It sits in the shell rather than on one screen because it is a condition of the ACCOUNT, true on every screen in it, and putting it on the
   * project list would leave the audit page and the settings page still lying.
   *
   * A personal account is excluded because it has no roles at all — its owner's authority is the
   * account (design C9) — and a suspended one because it has exactly one screen of its own.
   */
  readonly noRoleHere = computed(() => {
    const account = this.accounts.current();
    if (!account || account.kind !== 'team' || account.suspended) return null;
    if (this.onPicker()) return null;
    const me = this.session.me();
    if (!me || me.selectedAccountId !== account.id) return null;
    return me.roles.length === 0 ? account : null;
  });

  /**
   * What the routed screen belongs to. The outlet is keyed on it (see the template), so a switch
   * between two accounts re-mounts the screen even when the URL does not change — which is the
   * other half of dropping the reload: every screen fetches for one account, and the one it
   * fetched for has just gone.
   */
  readonly accountKey = computed(() => this.accounts.current()?.id ?? 'none');

}
