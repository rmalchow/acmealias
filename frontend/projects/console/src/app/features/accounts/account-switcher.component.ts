import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Menu, SessionService, accountLabel, apiErrorMessage, t, TranslatePipe } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';
import { AccountsService } from './accounts.service';
import { accountIconName, filterAccounts } from './account-view';

/**
 * The account this session is acting in, and a way to change it (design C12): an `app-menu` in the
 * top bar.
 *
 * It is ALWAYS rendered, including for the user who has only their personal account, so the bar
 * does not change shape the moment a second account arrives — the one moment a person is least sure
 * what they just did. With one account the menu still opens: it lists that account, "All accounts"
 * and "Add a team account". That is also why there is no separate "+" beside it any more: adding a
 * team account is one of the switcher's items (admin-console, "The account switcher offers the team
 * account").
 *
 * The FILTER appears at five, not at two: below that the whole list is on screen and a filter
 * field is a control that costs a keystroke to dismiss and finds nothing you could not already see.
 * Five is where a list stops being scannable at a glance.
 *
 * The PERSONAL account is shown as a profile icon and the word "Personal", not by its name. Its
 * name is derived from its owner's address, so rendering it here puts the signed-in person's
 * identity next to the user menu that already says it. "Personal" is also what the person calls it.
 *
 * A SUSPENDED account is listed, marked and disabled, never omitted (task 6.1b): the service
 * refuses to select it for anybody, and an account that vanished would look like a bug.
 */
@Component({
  selector: 'app-account-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Icon, Menu, TranslatePipe],
  template: `
    <app-menu
      #menu
      align="end"
      triggerClass="ghost"
      [label]="menuLabel()"
      [disabled]="switching()"
      (opened)="opened()"
    >
      <span trigger class="current">
        @if (current(); as a) {
          <kit-icon [name]="icon(a)" />
          <span class="name" [attr.title]="label(a)">{{ label(a) }}</span>
        } @else {
          <!-- No selection: the picker is the only screen reachable in that state. -->
          <span class="name">{{ 'console.accounts.picker_title' | t }}</span>
        }
        <kit-icon name="chevron-down" class="chev" />
      </span>

      @if (error(); as e) {
        <p class="kit-notice bad" role="alert">{{ e }}</p>
      }

      <!-- A filter rather than a scroll, once there are enough accounts to scroll. -->
      @if (searchable()) {
        <label class="kit-search filter">
          <kit-icon name="search" />
          <input
            #filter
            type="search"
            name="q"
            [attr.aria-label]="'console.accounts.filter' | t"
            [placeholder]="'console.accounts.filter' | t"
            autocomplete="off"
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
        </label>
      }

      @for (a of shown(); track a.id) {
        <button
          type="button"
          role="menuitem"
          [attr.aria-checked]="a.id === current()?.id"
          [disabled]="a.suspended"
          (click)="choose(a.id)"
        >
          <kit-icon [name]="icon(a)" />
          <span class="item-name">{{ label(a) }}</span>
          @if (a.suspended) {
            <span class="kit-pill warn">{{ 'console.accounts.suspended' | t }}</span>
          }
          @if (a.id === current()?.id) {
            <kit-icon name="check" class="tick" />
          }
        </button>
      } @empty {
        <p class="menu-head">{{ 'console.accounts.no_match' | t: { query: query() } }}</p>
      }

      <div role="separator"></div>
      <a role="menuitem" routerLink="/accounts"><kit-icon name="layout" />{{ 'console.accounts.all' | t }}</a>
      <a role="menuitem" routerLink="/accounts/new"><kit-icon name="plus" />{{ 'console.accounts.add_team' | t }}</a>
      <!-- Staff only, absent for everybody else (staff-activity D5); a new tab, as the staff console signs in on its own. -->
      @if (staffConsoleUrl(); as url) {
        <div role="separator"></div>
        <a role="menuitem" class="staff" [href]="url" target="_blank" rel="noopener"><kit-icon name="shield" />{{ 'console.user.staff_console' | t }}<kit-icon class="ext" name="external-link" /></a>
      }
    </app-menu>
  `,
  styleUrl: './account-switcher.component.css',
})
export class AccountSwitcherComponent {
  protected readonly accounts = inject(AccountsService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly menu = viewChild.required<Menu>('menu');
  private readonly filter = viewChild<ElementRef<HTMLInputElement>>('filter');

  protected readonly switching = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly query = signal('');

  protected readonly current = computed(() => this.accounts.current());
  private readonly session = inject(SessionService);
  /** Where the staff console is, for staff only (staff-activity D5). */
  protected readonly staffConsoleUrl = computed(() => this.session.me()?.staffConsoleUrl ?? null);
  protected readonly menuLabel = computed(() => {
    const a = this.current();
    return a ? t('console.accounts.switcher_label', { account: accountLabel(a) }) : t('console.accounts.picker_title');
  });

  /**
   * The filter appears at five accounts.
   *
   * Below that the whole list is visible at once, and a filter field is then a control that has
   * to be dismissed to see what it was covering. Five is where scanning stops working.
   */
  protected readonly searchable = computed(() => this.accounts.accounts().length >= 5);

  protected readonly shown = computed(() => filterAccounts(this.accounts.accounts(), this.query()));

  /**
   * What an account is called and shown as.
   *
   * From `shared`, because the PICKER renders the same pair and the two are on screen together
   * once an account is selected — a rule kept in two places is one that will be edited in one.
   */
  protected readonly label = accountLabel;
  protected readonly icon = accountIconName;

  /** A fresh list each time it opens; with a filter, the focus goes to it rather than the first item. */
  protected opened(): void {
    this.query.set('');
    this.error.set(null);
    if (this.searchable()) afterNextRender(() => this.filter()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * There is no ngOnInit here. The list is loaded before the first render (app.config's
   * initializer) because the navigation is computed from the selected account's kind, and a list
   * that arrives afterwards means a navbar that changes shape after the page has settled.
   */
  protected async choose(id: string): Promise<void> {
    if (this.switching() || id === this.current()?.id) return;
    this.error.set(null);
    this.switching.set(true);
    try {
      await this.accounts.select(id);
      // No location.reload(). The switch changes what the navigation contains (task 6.2c), and a
      // reload would throw away the very thing that has to re-render. Everything below the shell
      // belongs to the account that just changed, so this navigates to that account's front
      // screen; the shell re-mounts the outlet on the selection itself, which is what deals with
      // switching while already standing on it.
      await this.router.navigateByUrl('/projects');
    } catch (err) {
      // A refused switch — a membership revoked, an account suspended since the list loaded —
      // leaves the session where it was, and says why in the service's own words, in the menu it was
      // picked from (reopened: choosing an item closed it).
      this.error.set(apiErrorMessage(err));
      this.menu().open.set(true);
    } finally {
      this.switching.set(false);
    }
  }
}
