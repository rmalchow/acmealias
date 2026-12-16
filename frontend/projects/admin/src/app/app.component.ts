import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Title } from '@angular/platform-browser';
import {
  Avatar, Icon, Menu, type NavItem, SessionService, ShellComponent, SignedOutComponent, Theme, TranslatePipe, t,
} from '@acme/shared';
import { RefusalComponent } from './refusal.component';

/** Where a member of staff can go (staff-activity D11): the four lists. */
export function staffNav(): NavItem[] {
  return [
    { path: '/domains', label: t('admin.nav.domains'), icon: 'globe' },
    { path: '/accounts', label: t('admin.nav.accounts'), icon: 'building' },
    { path: '/people', label: t('admin.nav.people'), icon: 'team' },
    { path: '/log', label: t('admin.nav.staff_log'), icon: 'eye' },
  ];
}

/**
 * The staff console's frame: the customer console's shell, told apart by its violet accent and the
 * Staff badge (redesign-ui-idp-kit D7) — a member of staff has both open, and two consoles that look
 * identical is how somebody reads the wrong one.
 *
 * Three states, decided by `/api/admin/me`:
 *   - nobody signed in: the shared signed-out screen, whose button starts the STAFF application's
 *     sign-in (/api/admin/auth/login, through API_ROOT);
 *   - signed in, not staff: the bar and the refusal screen, and nothing else — no navigation and no
 *     router outlet, so not one data request is made (staff-console, "refuses a non-staff session");
 *   - staff: the navigation and the screens.
 */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, ShellComponent, SignedOutComponent, Avatar, Icon, Menu, RefusalComponent, TranslatePipe],
  template: `
    @if (session.signedOut()) {
      <app-signed-out [blurb]="'admin.signed_out.blurb' | t" [action]="'admin.signed_out.action' | t" idpLabel="auth.localhost" />
    } @else if (session.me(); as me) {
      <app-shell home="/" [badge]="'admin.staff_badge' | t" tone="staff" [nav]="me.staff ? nav : []">
        <div shellIdentity class="identity">
          <app-menu class="user-menu" triggerClass="ghost" [label]="'admin.user_menu' | t: { name: me.displayName }">
            <span trigger class="who">
              <app-avatar [name]="me.displayName" />
              <span class="who-name">{{ me.displayName }}</span>
            </span>
            <div class="menu-me">
              <strong>{{ me.displayName }}</strong>
              <span class="kit-pill" [class.info]="me.staff">{{ me.staff ? ('admin.status.staff' | t) : ('admin.status.not_staff' | t) }}</span>
            </div>
            <div role="separator"></div>
            <!-- One item that offers the other mode; the effective mode includes the system's. -->
            <button type="button" role="menuitem" (click)="theme.toggle()">
              <app-icon [name]="theme.mode() === 'dark' ? 'sun' : 'moon'" />{{ theme.mode() === 'dark' ? ('admin.theme.light' | t) : ('admin.theme.dark' | t) }}
            </button>
            <div role="separator"></div>
            <button type="button" role="menuitem" (click)="session.signOut()"><app-icon name="logout" />{{ 'admin.sign_out' | t }}</button>
          </app-menu>
        </div>
        @if (me.staff) {
          <router-outlet />
        } @else {
          <app-refusal />
        }
      </app-shell>
    }
  `,
  styleUrl: './app.component.css',
})
export class AppComponent {
  protected readonly session = inject(SessionService);
  protected readonly theme = inject(Theme);
  protected readonly nav = staffNav();

  constructor() {
    // The browser's tab title is a text too (ci-ux 5.1): it is set here, not in index.html.
    inject(Title).setTitle(t('admin.page_title'));
  }
}
