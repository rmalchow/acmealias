import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SessionService, TranslatePipe } from '@picoalias/shared';
import { Icon } from '@pico/pico-uikit';

/**
 * Signed in through the staff application, and not staff (staff-activity D11): who this is, the
 * groups the identity provider sent, the groups that are needed, and sign-out. Two rows of pills are
 * the whole diagnosis of a wrong groups claim — compare them — so there is no paragraph.
 */
@Component({
  selector: 'app-refusal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, TranslatePipe],
  template: `
    <section class="acme-refusal" aria-labelledby="refusal-title">
      <kit-icon name="shield" class="acme-mark" />
      <h1 id="refusal-title">{{ 'admin.refusal.title' | t }}</h1>
      <dl>
        <dt>{{ name() }}</dt>
        <dd>
          @for (g of groups(); track g) { <span class="kit-pill">{{ g }}</span> } @empty { <span class="kit-hint">{{ 'admin.refusal.no_groups' | t }}</span> }
        </dd>
        <dt>{{ 'admin.refusal.needs' | t }}</dt>
        <dd>
          @for (g of needed(); track g) { <span class="kit-pill info">{{ g }}</span> } @empty { <span class="kit-hint">{{ 'admin.refusal.no_admin_group' | t }}</span> }
        </dd>
      </dl>
      <button type="button" class="kit-btn primary" (click)="session.signOut()"><kit-icon name="logout" />{{ 'admin.sign_out' | t }}</button>
    </section>
  `,
  styleUrl: './refusal.component.css',
})
export class RefusalComponent {
  protected readonly session = inject(SessionService);
  protected readonly name = computed(() => this.session.me()?.displayName ?? '');
  protected readonly groups = computed(() => this.session.me()?.groups ?? []);
  protected readonly needed = computed(() => this.session.me()?.adminGroups ?? []);
}
