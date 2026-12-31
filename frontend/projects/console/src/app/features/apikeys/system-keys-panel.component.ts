import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { ApiKey, ApiService, apiErrorMessage, Dialogs, HelpHintComponent, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';
import { ApiKeyRowLike, ApiKeyTable } from './api-key-table';
import { Role } from '../roles/roles.models';
import { openApiKeyCreateModal } from './apikey-create.modal';
import { openApiKeyRevealModal } from './apikey-reveal.modal';
import { revokeKey, rotateKey } from './key-actions';

/**
 * System keys: the members of this account that are not people.
 *
 * WHY THIS IS IN SETTINGS AND NOT ON A PROJECT (design K8). A system key outlives every project
 * in the account; a project key dies with its project. Putting both on one screen would make that
 * difference invisible, and somebody would discover it by having their automation revoked when a
 * project was deleted. So the two kinds sit where the thing they belong to sits — and this one
 * belongs beside the roster, because a system key is a member that happens not to be a person.
 *
 * IT HOLDS A ROLE, NOT GRANTS (design K6). That is what buys the whole role machinery: the subset
 * rule, the role editor, the audit vocabulary, and the property somebody actually wants when they
 * realise the automation has too much authority — edit the role, and every key holding it changes
 * at once. A fleet of keys carrying their own grants can only be audited one key at a time and
 * adjusted one key at a time, which is what this replaces.
 *
 * IT LOOKS LIKE THE PROJECT KEY LIST ON PURPOSE: the same section head (title, one line, "New
 * key"), the same create dialog (with a Role select added) and the same table, so a person who
 * has made one kind of key knows how to make the other.
 *
 * TEAM ACCOUNTS ONLY, and the route guard on Settings is what makes that true rather than a
 * condition here — exactly as it is for roles and members. A personal account has no roles, so
 * there is nothing for such a key to hold; the service refuses with "there cannot be one here"
 * rather than a permission error, because in an account of one there is nobody to ask.
 */
@Component({
  selector: 'app-system-keys-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ApiKeyTable, HelpHintComponent, Icon, TranslatePipe],
  template: `
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div class="kit-bar-start">
          <h2>
            {{ 'console.keys.system_keys_title' | t }}
            <app-help-hint
              [heading]="'console.keys.system_keys_title' | t"
              [paragraphs]="[
                'console.keys.system_keys_hint' | t,
                'console.keys.system_help_what' | t,
                'console.keys.system_help_role' | t,
                'console.keys.system_help_account' | t,
                'console.keys.system_help_rotate' | t
              ]"
            />
          </h2>
        </div>
        <div class="kit-bar-end">
          <button type="button" class="kit-btn primary" (click)="create()"><kit-icon name="plus" /> {{ 'console.keys.new_key' | t }}</button>
        </div>
      </header>

      @if (error(); as msg) {
        <p class="kit-notice bad">{{ msg }}</p>
      }

      <app-api-key-table [keys]="keys()" [showRole]="true" [empty]="'console.keys.no_system_keys' | t" [label]="'console.keys.system_keys_title' | t"
        (rotate)="rotate($event)" (revoke)="revoke($event)" />
    </section>
  `,
  styleUrl: './system-keys-panel.component.css',
})
export class SystemKeysPanelComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly dialogs = inject(Dialogs);

  readonly keys = signal<ApiKey[]>([]);
  readonly roles = signal<Role[]>([]);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
    this.api.get<Role[]>('/roles').subscribe({
      next: (rs) => this.roles.set(rs),
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  private load(): void {
    this.api.get<ApiKey[]>('/keys').subscribe({
      next: (ks) => this.keys.set(ks),
      error: (err) => this.error.set(apiErrorMessage(err)),
    });
  }

  create(): void {
    openApiKeyCreateModal(this.dialogs, { roles: this.roles() }).closed.then((created) => {
      if (!created) return;
      openApiKeyRevealModal(this.dialogs, created);
      this.load();
    });
  }

  rotate(k: ApiKeyRowLike): void {
    rotateKey(this.dialogs, this.api, k).then(
      (changed) => {
        if (changed) this.load();
      },
      (err) => this.error.set(apiErrorMessage(err)),
    );
  }

  revoke(k: ApiKeyRowLike): void {
    revokeKey(this.dialogs, this.api, k).then(
      (changed) => {
        if (changed) this.load();
      },
      (err) => this.error.set(apiErrorMessage(err)),
    );
  }
}
