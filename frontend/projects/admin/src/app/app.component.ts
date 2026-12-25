import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Title } from '@angular/platform-browser';
import {
  Footer, Icon as KitIcon, KIT_LANGUAGE, KitGlobalSearch, KitLangMenu, Theme, TopBar, UserMenu,
  type IconName, type KitSearchResult, type LangOption, type ThemeBrand,
} from '@pico/pico-uikit';
import {
  API_ROOT, InstanceTheme, OFFERED_LANGUAGES, SessionService, SignedOutComponent, Toasts, TranslatePipe, currentLocale, logoutUrl, pickLanguage, t,
} from '@acme/shared';
import { RefusalComponent } from './refusal.component';
import { searchKinds } from './search-providers';

/** One destination of the staff navigation: its route, its text and its kit icon. */
export interface StaffNavItem {
  path: string;
  label: string;
  icon: IconName;
}

/** Where a member of staff can go (staff-activity D11): the four lists. */
export function staffNav(): StaffNavItem[] {
  return [
    { path: '/domains', label: t('admin.nav.domains'), icon: 'globe' },
    { path: '/accounts', label: t('admin.nav.accounts'), icon: 'building' },
    { path: '/people', label: t('admin.nav.people'), icon: 'users' },
    { path: '/log', label: t('admin.nav.staff_log'), icon: 'scroll-text' },
    { path: '/theme', label: t('admin.nav.theme'), icon: 'palette' },
  ];
}

/**
 * The staff console's frame: the kit's shell (pico-uikit USAGE.md, sections 11, 13, 21, 26), told apart by its accent
 * bar and the Staff badge (redesign-ui-idp-kit D7). A member of staff has both open, and two consoles that look
 * identical is how somebody reads the wrong one.
 *
 * Three states, decided by `/api/admin/me`:
 *   - nobody signed in: the shared signed-out screen, whose button starts the STAFF application's
 *     sign-in (/api/admin/auth/login, through API_ROOT);
 *   - signed in, not staff: the bar and the refusal screen, and nothing else: no navigation and no
 *     router outlet, so not one data request is made (staff-console, "refuses a non-staff session");
 *   - staff: the navigation and the screens.
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink, RouterLinkActive, RouterOutlet, SignedOutComponent, RefusalComponent, TranslatePipe, Toasts,
    TopBar, KitGlobalSearch, KitLangMenu, UserMenu, KitIcon, Footer,
  ],
  template: `
    @if (session.signedOut()) {
      <app-signed-out [blurb]="'admin.signed_out.blurb' | t" [action]="'admin.signed_out.action' | t" idpLabel="auth.localhost" />
    } @else if (session.me(); as me) {
      <kit-top-bar href="/" name="AcmeAlias" [brand]="brand()" [style.--accent]="accent()" [sub]="'admin.staff_badge' | t" [skipLabel]="'shared.shell.skip' | t" skipTarget="main">
        <kit-global-search [label]="'admin.search.label' | t" (chosen)="open($event.provider, $event.result)" />
        <kit-lang-menu end [languages]="languages" [current]="lang" (choose)="switchLanguage($event)" [buttonLabel]="'shared.shell.language' | t"
          [menuLabel]="'shared.shell.languages' | t" />
        <kit-user-menu end [user]="{ display_name: me.displayName, avatar_url: null }" [accountLabel]="'admin.user_menu' | t: { name: me.displayName }"
          [profileHref]="''" [profileLabel]="'admin.menu.profile' | t" [adminHref]="''" [adminLabel]="'admin.menu.administration' | t"
          [dark]="theme.mode() === 'dark'" [darkLabel]="'admin.theme.dark' | t" [lightLabel]="'admin.theme.light' | t"
          [signOutHref]="signOutHref" [signOutLabel]="'admin.sign_out' | t" (themeSwitch)="theme.toggle()" />
      </kit-top-bar>

      @if (me.staff) {
        <div class="kit-shell">
          <aside class="kit-sidenav" [attr.aria-label]="'admin.shell.sections' | t">
            <nav class="kit-nav" [attr.aria-label]="'admin.shell.sections' | t">
              @for (item of nav; track item.path) {
                <a [routerLink]="item.path" routerLinkActive="is-current" ariaCurrentWhenActive="page">
                  <kit-icon [name]="item.icon" /> {{ item.label }}
                </a>
              }
            </nav>
          </aside>
          <main id="main" class="kit-shell-main">
            <router-outlet />
          </main>
        </div>
      } @else {
        <main id="main" class="kit-shell-main">
          <app-refusal />
        </main>
      }

      <kit-footer name="AcmeAlias" />
    }
    <app-toasts />
  `,
  styleUrl: './app.component.css',
})
export class AppComponent {
  protected readonly session = inject(SessionService);
  protected readonly theme = inject(Theme);
  private readonly router = inject(Router);
  protected readonly nav = staffNav();
  private readonly instance = inject(InstanceTheme);
  /** The staff bar: the instance's logo and wordmark, on the accent bar. */
  protected readonly brand = computed<ThemeBrand>(() => ({ wordmark: this.instance.wordmark(), logo_url: this.instance.logoUrl(), topbar: 'accent' }));
  protected readonly accent = this.instance.accent;

  /** The sign-out link: the same address the session's sign-out goes to, which a menu item can link to. */
  protected readonly signOutHref = logoutUrl(inject(API_ROOT));
  /** The language the texts are in; the kit's menus follow it (USAGE.md section 27). */
  protected readonly lang = currentLocale();
  /** English only today; the menu lists what i18n/languages.json offers. */
  protected readonly languages: readonly LangOption[] = OFFERED_LANGUAGES.map((l) => ({ tag: l.tag, name: l.name }));

  constructor() {
    inject(KIT_LANGUAGE).set(this.lang);
    // The browser's tab title is a text too (ci-ux 5.1): it is set here, not in index.html.
    inject(Title).setTitle(t('admin.page_title'));
    // Only staff read the theme. A failed read leaves the factory default on the bar.
    effect(() => {
      if (this.session.me()?.staff) void this.instance.reload().catch(() => undefined);
    });
  }

  /** The language is read when the page loads (provideLocale), so the switch keeps the pick and loads the page again. */
  protected switchLanguage(tag: string): void {
    pickLanguage(tag);
    location.reload();
  }

  /** A search result opens its kind's page. The kit names the provider by its label (USAGE.md section 21, rule 6). */
  protected open(provider: string, result: KitSearchResult): void {
    const kind = searchKinds().find((k) => k.label === provider);
    if (kind) void this.router.navigate([kind.route, result.id]);
  }
}
