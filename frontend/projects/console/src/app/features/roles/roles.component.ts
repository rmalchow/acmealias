import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, ApiService, confirm, Dialogs, NOT_PERMITTED, Notices, roleLabel, SessionService, t, Tooltip, TranslatePipe } from '@acme/shared';
import { Icon } from '@pico/pico-uikit';
import { openRoleEditor } from './role-editor.modal';
import { Invitation } from '../invitations/invitations.models';
import { InvitationsService } from '../invitations/invitations.service';
import { GRANT_AREAS, GrantArea, Member, Role } from './roles.models';

/**
 * Roles and membership: who may do what, in this account (tasks 9.2 and 9.4).
 *
 * A SECTION OF SETTINGS, not a screen of its own (task 6.5a) — hence no page header and no h1.
 * It renders only inside a team account: the routes below refuse in a personal one, where there
 * is nobody to give a role to (design C9), and the route guard on Settings is what keeps it out
 * of there rather than a condition in here.
 *
 * Two rules the screen has to make visible rather than merely obey.
 *
 * The unrestricted role is rendered as uneditable, and its last member's removal is not offered.
 * It confers everything in the account by definition, so editing it would mean editing what
 * "everything" means; and an account with no unrestricted member is one nobody can administer,
 * which no screen should be able to produce by accident. The service refuses both regardless —
 * this is about not offering an action that will be refused.
 *
 * The roster is readable by any member without a grant. Knowing who else is in the room is not a
 * privilege, and a roster nobody can see is how an account ends up with a member nobody remembers
 * adding.
 */
@Component({
  selector: 'app-roles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, Icon, Tooltip, TranslatePipe],
  template: `
    @if (error(); as e) {
      <p class="kit-notice bad" role="alert">{{ e }}</p>
    }

    @if (part() !== 'people') {
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div>
          <h2>{{ 'console.roles.heading_roles' | t }}</h2>
          <p class="kit-hint">{{ 'console.roles.roles_hint' | t }}</p>
        </div>
        <div class="kit-actions">
          <button type="button" class="kit-btn primary" (click)="newRole()">
            <kit-icon name="plus" />
            {{ 'console.roles.new_role' | t }}
          </button>
        </div>
      </header>
      @if (rolesError(); as e) {
        <p class="kit-notice bad in-card" role="alert">{{ e }}</p>
      }
      <div class="kit-table-scroll">
        <!-- A matrix, one column per area of the product and one pill per level held in it, so every
             row is one line high and the eye can run down a column: who may edit keys? A scoped grant
             (one project, say) is an outlined pill; its tooltip says where. -->
        <table class="kit-table kit-table-stack stack-actions-top matrix" [style.--table-min]="(20 + areas().length * 7.5) + 'rem'">
          <colgroup>
            <col />
            @for (a of areas(); track a.labelKey) {
              <col [class.acme-roles-col-9-5rem]="a.levels.length > 1" [class.acme-roles-col-6rem]="a.levels.length <= 1" />
            }
            <col class="actions" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'console.roles.col_role' | t }}</th>
              @for (a of areas(); track a.labelKey) {
                <th scope="col">{{ a.labelKey | t }}</th>
              }
              <th scope="col"><span class="visually-hidden">{{ 'console.roles.col_actions' | t }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (r of roles(); track r.id) {
              <tr>
                <!-- Name over description, each one line: the role's code is the name's tooltip. -->
                <td class="kit-clip role-name">
                  <strong [appTooltip]="r.name">{{ roleLabel(r.name) }}</strong>
                  <span class="kit-hint" [appTooltip]="r.description">{{ r.description || '\u00a0' }}</span>
                </td>
                @if (r.unrestricted) {
                  <td [attr.colspan]="areas().length" [attr.data-label]="'console.roles.grants' | t">
                    <span class="kit-pill span" [appTooltip]="'console.roles.everything_tip' | t">{{ 'console.roles.everything' | t }}</span>
                  </td>
                } @else {
                  @for (a of areas(); track a.labelKey) {
                    <!-- An area the role holds nothing in: a muted dash in the matrix, and no line at
                         all when stacked, where a bare label read as a value that failed to load. -->
                    <td class="cell" [class.none]="!held(r, a).length" [attr.data-label]="a.labelKey | t">
                      <span class="levels">
                        @for (l of held(r, a); track l.action) {
                          <span class="kit-pill" [class]="l.tone" [class.scoped]="l.scope" [appTooltip]="(l.titleKey | t) + (l.scope ? ' — ' + l.scope : '')">{{ l.labelKey | t }}</span>
                        } @empty {
                          <span class="kit-hint" [attr.aria-label]="'console.roles.none' | t">—</span>
                        }
                      </span>
                    </td>
                  }
                }
                <td class="row-actions">
                  <!--
                    Nothing for the unrestricted role, not merely disabled buttons: there is nothing
                    to edit. The role's authority is a property of the account, not a list of rows
                    someone could shorten.
                  -->
                  @if (!r.unrestricted) {
                    <button type="button" class="kit-btn icon" [attr.aria-label]="'console.roles.edit_named' | t: { name: roleLabel(r.name) }" [appTooltip]="'console.roles.edit_named' | t: { name: roleLabel(r.name) }" (click)="edit(r)">
                      <kit-icon name="edit" />
                    </button>
                    <button type="button" class="kit-btn icon danger" [attr.aria-label]="'console.roles.delete_named' | t: { name: roleLabel(r.name) }" [appTooltip]="'console.roles.delete_named' | t: { name: roleLabel(r.name) }" (click)="remove(r)">
                      <kit-icon name="delete" />
                    </button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td [attr.colspan]="areas().length + 2" class="kit-empty">{{ loaded() ? ('console.roles.no_roles' | t) : ('console.roles.loading' | t) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </section>
    }

    @if (part() !== 'roles') {
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div>
          <h2>{{ 'console.roles.heading_members' | t }}</h2>
          <p class="kit-hint">{{ 'console.roles.members_hint' | t }}</p>
        </div>
      </header>
      @if (membersError(); as e) {
        <p class="kit-notice bad in-card" role="alert">{{ e }}</p>
      }
      <div class="kit-table-scroll">
        <table class="kit-table kit-table-stack stack-actions-top members">
          <colgroup>
            <col />
            <col class="acme-roles-col-24rem" />
            <col class="actions-1" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'console.roles.col_person' | t }}</th>
              <th scope="col">{{ 'console.roles.col_role' | t }}</th>
              <th scope="col"><span class="visually-hidden">{{ 'console.roles.col_actions' | t }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (m of members(); track m.id) {
              <tr>
                <!--
                  Name, and the address under it. The identity-provider SUBJECT used to be here
                  and is gone: it is an opaque string nobody recognises, it was the widest thing in
                  the row, and the value an administrator actually matches a person against is the
                  address they sent the invitation to. The subject is still on the wire for anything
                  that needs to identify a row precisely.

                  The address line is conditional: a member added by subject from the command line
                  has no address until they first sign in.
                -->
                <td class="person">
                  <span class="who">
                    <strong class="kit-clip" [appTooltip]="m.displayName">{{ m.displayName }}</strong>
                    @if (!removable(m)) {
                      <!--
                        Two different refusals, said differently on purpose: they send somebody to
                        two different actions. One wants a second administrator appointed; the other
                        wants the account transferred, and appointing administrators will never help.
                      -->
                      <span class="kit-pill" tabindex="0" [appTooltip]="whyNotRemovable(m).why">{{ whyNotRemovable(m).label }}</span>
                    }
                  </span>
                  @if (m.email) {
                    <span class="kit-hint kit-clip" [appTooltip]="m.email">{{ m.email }}</span>
                  }
                </td>
                <td data-label="Role">
                  <!--
                    THE ROLE READS AS TEXT until somebody means to change it. A live select on every
                    row offered a change on the owner's row and the reader's own, and one stray
                    wheel or keystroke away from a role change on anybody else's. The pencil opens
                    the select with Save and Cancel in the same place, at the same width, and only
                    Save changes anything.

                    It also serves a member who holds no role yet — the second half of joining — and
                    that state keeps its pill, because it is worth naming: such a member is IN the
                    account and authorised for nothing in it. Moving somebody between roles is the
                    same act, so nobody has to be removed and added back to get a new role.
                  -->
                  <span class="assign">
                    @if (editing() === m.id) {
                      <select
                        [ngModel]="draft()"
                        (ngModelChange)="draft.set($event)"
                        [name]="'assign-' + m.id"
                        [attr.aria-label]="'console.roles.role_of' | t: { name: m.displayName }"
                      >
                        <option [ngValue]="''" disabled>{{ 'console.roles.choose_role' | t }}</option>
                        @for (r of roles(); track r.id) {
                          <option [ngValue]="r.id">{{ roleLabel(r.name) }}</option>
                        }
                      </select>
                      <button type="button" class="kit-btn primary" [disabled]="!draft() || draft() === m.roleId || saving()" (click)="assign(m)">{{ 'console.roles.save' | t }}</button>
                      <button type="button" class="kit-btn ghost" (click)="cancelEdit()">{{ 'console.common.cancel' | t }}</button>
                    } @else {
                      <span class="current">
                        @if (roleOf(m); as r) {
                          <span class="kit-clip" [appTooltip]="r.name">{{ roleLabel(r.name) }}</span>
                        } @else {
                          <span class="kit-pill info">{{ 'console.roles.no_role_yet' | t }}</span>
                        }
                      </span>
                      @if (isSelf(m)) {
                        <!--
                          No pencil, and a lock that says why. The authority to change roles is the
                          unrestricted role itself, so an administrator editing their own membership
                          is using a power to alter the source of that power — and the mundane
                          version, picking the wrong row and locking yourself out, is the one that
                          actually happens. The service refuses it too.
                        -->
                        <span class="lock" tabindex="0" [attr.aria-label]="'console.roles.own_role_lock' | t" [appTooltip]="'console.roles.own_role_lock' | t">
                          <kit-icon name="lock" />
                        </span>
                      } @else if (m.owner) {
                        <span class="lock" tabindex="0" [attr.aria-label]="'console.roles.owner_lock' | t" [appTooltip]="'console.roles.owner_lock' | t">
                          <kit-icon name="lock" />
                        </span>
                      } @else {
                        <!-- Disabled with the reason, not hidden, for a reader who may not change roles. -->
                        <button type="button" class="kit-btn icon" [disabled]="!unrestricted()" [attr.aria-label]="'console.roles.change_role_of' | t: { name: m.displayName }" [appTooltip]="unrestricted() ? ('console.roles.change_role' | t) : NOT_PERMITTED" (click)="startEdit(m)">
                          <kit-icon name="edit" />
                        </button>
                      }
                    }
                  </span>
                  @if (rowError(); as re) {
                    @if (re.id === m.id) {
                      <p class="kit-field-error row-error" role="alert">{{ re.message }}</p>
                    }
                  }
                </td>
                <td class="row-actions">
                  @if (removable(m)) {
                    <button type="button" class="kit-btn icon danger" [attr.aria-label]="'console.roles.remove_named' | t: { name: m.displayName }" [appTooltip]="'console.roles.remove_named' | t: { name: m.displayName }" (click)="removeMember(m)">
                      <kit-icon name="delete" />
                    </button>
                  }
                </td>
              </tr>
            } @empty {
              <!--
                Membership is rows we wrote, and only that (design P18): the branch that derived
                it from identity-provider groups is gone, so an empty roster is now genuinely an
                account with one person in it rather than a deployment answering elsewhere.
              -->
              <tr><td colspan="3" class="kit-empty">{{ loaded() ? ('console.roles.nobody' | t) : ('console.roles.loading' | t) }}</td></tr>
            }
          </tbody>
        </table>
      </div>

      <!--
        INVITING IS THE WAY IN, so it is the one form under the roster. It asks for an ADDRESS AND
        NOTHING ELSE: an invitation offers membership and names no role (the API takes none), and
        what the new person may do is decided once they are in the account — rather than a
        fortnight early, against a list of roles that may have changed by then.
      -->
      @if (unrestricted()) {
        <form class="kit-card-foot" (ngSubmit)="invite()">
          <!-- A real label, not only a placeholder that is gone once somebody types. -->
          <label class="invite-label" for="invite-email">{{ 'console.roles.email' | t }}</label>
          <input id="invite-email" class="email" type="email" name="inviteEmail" [(ngModel)]="inviteEmail" [placeholder]="'console.roles.email_placeholder' | t" autocomplete="off" />
          <!-- One label in both states, so the button keeps its width; disabled while sending. -->
          <button type="submit" class="kit-btn primary" [disabled]="!inviteEmail() || inviting()" [attr.aria-busy]="inviting()"><kit-icon name="mail" /> {{ 'console.roles.invite' | t }}</button>
        </form>
        @if (inviteError(); as e) {
          <p class="kit-notice bad in-card" role="alert">{{ e }}</p>
        }
      }

      <!-- The expert path, for somebody the identity provider knows and this service has not seen:
           added straight into a role by subject. Out of the way of the common case. -->
      <details class="kit-details band">
        <summary>{{ 'console.roles.add_by_subject' | t }}</summary>
        <form class="add-subject" (ngSubmit)="addMember()">
          <input class="subject" name="subject" [(ngModel)]="memberSubject" [placeholder]="'console.roles.subject_placeholder' | t" [attr.aria-label]="'console.roles.subject_label' | t" autocomplete="off" />
          <select [(ngModel)]="memberRole" name="role" [attr.aria-label]="'console.roles.col_role' | t">
            <option [ngValue]="''" disabled>{{ 'console.roles.role_placeholder' | t }}</option>
            @for (r of roles(); track r.id) {
              <option [ngValue]="r.id">{{ roleLabel(r.name) }}</option>
            }
          </select>
          <button type="submit" [disabled]="!memberSubject() || !memberRole()">{{ 'console.roles.add_member' | t }}</button>
        </form>
      </details>
    </section>

    <!--
      NO CARD WHEN THERE IS NOTHING IN IT. This list is empty in most accounts most of the time,
      because an invitation lives here only while somebody has not answered it; it appears with the
      first one sent from the form above.

      An invitation that has been accepted, declined or revoked is not here: it has been ANSWERED,
      and an acceptance shows up in the member list above.
    -->
    @if (invitations().length) {
    <section class="kit-card flush">
      <header class="kit-card-head">
        <div>
          <h2>{{ 'console.roles.pending_invitations' | t }}</h2>
        </div>
      </header>
      @if (invitesError(); as e) {
        <p class="kit-notice bad in-card" role="alert">{{ e }}</p>
      }
      <div class="kit-table-scroll">
        <table class="kit-table kit-table-stack stack-actions-top">
          <colgroup>
            <col />
            <col class="date" />
            <col class="date" />
            <col class="actions" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{{ 'console.roles.col_address' | t }}</th>
              <th scope="col">{{ 'console.roles.col_last_sent' | t }}</th>
              <th scope="col">{{ 'console.roles.col_expires' | t }}</th>
              <th scope="col"><span class="visually-hidden">{{ 'console.roles.col_actions' | t }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (i of invitations(); track i.id) {
              <tr>
                <!-- The address over who sent it. -->
                <td class="kit-clip-lines">
                  <span [appTooltip]="i.email">{{ i.email }}</span>
                  <span class="kit-hint" [appTooltip]="i.invitedBy">{{ 'console.roles.invited_by' | t: { name: i.invitedBy } }}</span>
                </td>
                <td class="kit-nowrap" [attr.data-label]="'console.roles.col_last_sent' | t">{{ i.lastSentAt | date: 'mediumDate' }}</td>
                <td class="kit-nowrap" [attr.data-label]="'console.roles.col_expires' | t">{{ i.expiresAt | date: 'mediumDate' }}</td>
                <td class="row-actions">
                  <!--
                    ANY ADMINISTRATOR, not only whoever sent it. An invitation is the account's
                    business rather than the inviter's — the person who needs it cancelled is
                    usually whoever noticed the address was wrong — and the service agrees:
                    revokeInvitation authorises on the unrestricted role and never consults
                    invited_by.

                    Re-send is what somebody clicks when told "I never got it". It kills the
                    previous link, which matters: the message that was never got is exactly the one
                    that might have gone somewhere unintended.
                  -->
                  @if (unrestricted()) {
                    <button type="button" class="kit-btn icon" [attr.aria-label]="'console.roles.resend_to' | t: { email: i.email }" [appTooltip]="'console.roles.resend_to' | t: { email: i.email }" (click)="resend(i)">
                      <kit-icon name="mail" />
                    </button>
                    <button type="button" class="kit-btn icon danger" [attr.aria-label]="'console.roles.cancel_to' | t: { email: i.email }" [appTooltip]="'console.roles.cancel_invitation' | t" (click)="revoke(i)">
                      <kit-icon name="x" />
                    </button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
    }
    }
  `,
  styleUrl: './roles.component.css',
})
export class RolesComponent implements OnInit {
  /** Which half to show: the roles, the people (members and invitations), or both. */
  readonly part = input<'all' | 'roles' | 'people'>('all');
  private readonly api = inject(ApiService);
  private readonly notices = inject(Notices);
  private readonly session = inject(SessionService);
  private readonly dialogs = inject(Dialogs);

  protected readonly roles = signal<Role[]>([]);
  protected readonly members = signal<Member[]>([]);
  protected readonly error = signal<string | null>(null);
  /** A refused action, shown in the card it came from: errors stay next to what failed. */
  protected readonly rolesError = signal<string | null>(null);
  protected readonly membersError = signal<string | null>(null);
  protected readonly invitesError = signal<string | null>(null);
  /** A refused invitation, shown under the form it came from. */
  protected readonly inviteError = signal<string | null>(null);
  protected readonly roleLabel = roleLabel;
  protected readonly NOT_PERMITTED = NOT_PERMITTED;

  /**
   * The matrix's columns. Projects (project.admin) only when some role holds it: no default role
   * does, and a column that is empty in every row is noise.
   */
  protected readonly areas = computed(() => {
    const projectAdmin = this.roles().some((r) => !r.unrestricted && r.grants.some((g) => g.action === 'project.admin'));
    return GRANT_AREAS.filter((a) => a.labelKey !== 'console.roles.area.projects' || projectAdmin);
  });

  /**
   * The levels a role holds in one area, each with where it applies when that is not the whole
   * account. A grant of every action ("*") holds every level.
   */
  protected held(r: Role, a: GrantArea): { action: string; labelKey: string; tone: string; titleKey: string; scope: string }[] {
    const out = [];
    for (const l of a.levels) {
      const gs = r.grants.filter((g) => g.action === l.action || g.action === '*');
      if (!gs.length) continue;
      const wide = gs.some((g) => g.type === '*' && !g.objectId);
      const scope = wide ? '' : gs.map((g) => g.summary || `${g.type}${g.objectId ? ' ' + g.objectId : ''}`).join('; ');
      out.push({ ...l, scope });
    }
    return out;
  }
  /** False until the first load answers, so an empty table says "Loading…" rather than "none". */
  protected readonly loaded = signal(false);


  protected readonly memberSubject = signal('');
  protected readonly memberRole = signal('');

  private readonly invites = inject(InvitationsService);
  protected readonly invitations = signal<Invitation[]>([]);
  protected readonly inviteEmail = signal('');
  protected readonly inviting = signal(false);

  /**
   * Whether the person looking at this may issue, revoke and re-send — which is membership of the
   * account's unrestricted role, the owner and the administrators.
   *
   * Hiding the controls is a courtesy and NOT the enforcement. The service refuses the same
   * requests from the same people whatever this returns; what this prevents is offering somebody
   * a button that will answer 403.
   */
  protected readonly unrestricted = computed(() => {
    const held = this.session.me()?.roles ?? [];
    return this.roles().some((r) => r.unrestricted && held.includes(r.name));
  });

  ngOnInit(): void {
    void this.load();
  }

  /**
   * What the acting user holds, which is what the composer may offer. Empty means everything:
   * a member of the unrestricted role holds every action in the account.
   */
  protected heldActions(): string[] {
    return this.session.me()?.permissions ?? [];
  }

  /**
   * Whether a membership may be removed. The last member of the unrestricted role may not: the
   * service refuses it under a row lock, and offering the button would be offering a refusal.
   */
  protected removable(m: Member): boolean {
    // A membership holding no role can always go. It cannot be the last member of the unrestricted
    // role, since it is a member of no role at all, and somebody invited by mistake has to be
    // removable before anybody gets round to giving them one.
    if (!m.roleId) return true;
    const role = this.roles().find((r) => r.id === m.roleId);
    if (!role?.unrestricted) return true;
    // The owner never leaves the unrestricted role: they own the account and would otherwise own
    // something they could no longer administer, invite into, or read the roster of. The way out
    // is a transfer, not a removal.
    if (m.owner) return false;
    return this.members().filter((other) => other.roleId === role.id).length > 1;
  }

  /**
   * Why a membership cannot be removed, in the caller's terms.
   *
   * The two reasons are kept apart because their remedies are unrelated: one is fixed by appointing
   * a second administrator, the other only by transferring the account. Collapsing them into "this
   * member cannot be removed" would send half the readers to do something that cannot work.
   *
   * The owner comes first because when the owner is also the only administrator both hold, and
   * appointing a second one still would not release the removal.
   */
  protected whyNotRemovable(m: Member): { label: string; why: string } {
    if (m.owner) {
      return {
        label: t('console.roles.why_owner_label'),
        why: t('console.roles.why_owner'),
      };
    }
    return {
      label: t('console.roles.why_admin_label'),
      why: t('console.roles.why_admin'),
    };
  }

  /** The member whose role is being edited, the role picked for them, and a refusal of it. */
  protected readonly editing = signal<string | null>(null);
  protected readonly draft = signal('');
  protected readonly saving = signal(false);
  protected readonly rowError = signal<{ id: string; message: string } | null>(null);

  protected roleOf(m: Member): Role | undefined {
    return m.roleId ? this.roles().find((r) => r.id === m.roleId) : undefined;
  }

  protected startEdit(m: Member): void {
    this.rowError.set(null);
    this.draft.set(m.roleId ?? '');
    this.editing.set(m.id);
  }

  protected cancelEdit(): void {
    this.rowError.set(null);
    this.editing.set(null);
  }

  /**
   * Whether this row is the person reading it.
   *
   * Compared on SUBJECT, which is the only identifier /me and a member row share — /me answers who
   * you are to the identity provider, and the roster carries the same string per member. Comparing
   * membership ids would not work at all here, and comparing user ids would need a second read.
   *
   * Memberships are per-role, so one person can hold several rows in one account; every one of
   * them is theirs, and each is disabled.
   */
  protected isSelf(m: Member): boolean {
    const me = this.session.me()?.subject;
    return !!me && m.subject === me;
  }

  /**
   * Points a member at a role — the second half of accepting an invitation, and every change
   * after it. Only Save calls it; picking in the select changes nothing.
   *
   * A PUT on the membership rather than a POST to /members, because they joined already: adding
   * them again would claim they joined at this moment, which the roster and the audit trail both
   * contradict. The service refuses a change to one's own membership, and that row offers no
   * editor, so this method is not the only thing standing between an administrator and their own
   * authority.
   *
   * Moving the account's last administrator out of the unrestricted role is asked about first, as
   * the danger it is; the service refuses it anyway, and its refusal is shown in the row.
   */
  protected async assign(m: Member): Promise<void> {
    const roleId = this.draft();
    if (!roleId || roleId === m.roleId) return;
    const from = this.roleOf(m);
    const to = this.roles().find((r) => r.id === roleId);
    if (from?.unrestricted && !to?.unrestricted && this.members().filter((o) => o.roleId === from.id).length === 1) {
      const ok = await confirm(this.dialogs, {
        title: t('console.roles.move_title', { name: m.displayName, role: roleLabel(from.name) }),
        message: t('console.roles.move_message'),
        okText: t('console.roles.change_role'),
        danger: true,
      });
      if (!ok) return;
    }
    this.rowError.set(null);
    this.saving.set(true);
    try {
      await firstValueFrom(this.api.put<void>(`/members/${m.id}/role`, { roleId }));
      this.editing.set(null);
      await this.load();
    } catch (err) {
      this.rowError.set({ id: m.id, message: apiErrorMessage(err) });
    } finally {
      this.saving.set(false);
    }
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      const [roles, members, invitations] = await Promise.all([
        firstValueFrom(this.api.get<Role[]>('/roles')),
        firstValueFrom(this.api.get<Member[]>('/members')),
        this.invites.outstanding(),
      ]);
      this.roles.set(roles);
      this.members.set(members);
      this.invitations.set(invitations);
    } catch (err) {
      this.error.set(apiErrorMessage(err));
    } finally {
      this.loaded.set(true);
    }
  }


  /** Opens the editor for a new role. */
  protected newRole(): void {
    this.open(null);
  }

  /** Opens the editor for an existing one. */
  protected edit(r: Role): void {
    this.open(r);
  }

  private open(role: Role | null): void {
    void openRoleEditor(this.dialogs, { role, held: this.heldActions() }).closed.then((written) => {
      if (written) void this.load();
    });
  }

  protected async remove(r: Role): Promise<void> {
    const ok = await confirm(this.dialogs, {
      title: t('console.roles.delete_title', { name: roleLabel(r.name) }),
      message: t('console.roles.delete_message'),
      okText: t('console.roles.delete'),
      danger: true,
    });
    if (!ok) return;
    this.rolesError.set(null);
    try {
      await firstValueFrom(this.api.delete<void>(`/roles/${r.id}`));
      await this.load();
    } catch (err) {
      this.rolesError.set(apiErrorMessage(err));
    }
  }

  protected async addMember(): Promise<void> {
    this.membersError.set(null);
    try {
      await firstValueFrom(
        this.api.post<void>('/members', { subject: this.memberSubject(), roleId: this.memberRole() }),
      );
      this.memberSubject.set('');
      await this.load();
    } catch (err) {
      this.membersError.set(apiErrorMessage(err));
    }
  }

  protected async invite(): Promise<void> {
    this.inviting.set(true);
    this.inviteError.set(null);
    try {
      await this.invites.invite(this.inviteEmail());
      this.inviteEmail.set('');
      this.notices.say(t('console.roles.invitation_sent'));
      await this.load();
    } catch (err) {
      // Shown verbatim, including the rate-limit refusal, which names the limit and when to retry.
      // "You are doing that too much" without a time is an instruction to retry in a loop.
      this.inviteError.set(apiErrorMessage(err));
    } finally {
      this.inviting.set(false);
    }
  }

  protected async resend(i: Invitation): Promise<void> {
    this.invitesError.set(null);
    try {
      await this.invites.resend(i.id);
      this.notices.say(t('console.roles.sent_again', { email: i.email }));
      await this.load();
    } catch (err) {
      this.invitesError.set(apiErrorMessage(err));
    }
  }

  /**
   * Cancels a pending invitation. Any administrator may, not only whoever sent it.
   *
   * Confirmed, unlike Re-send beside it, because it is the destructive one: the link in the
   * message stops working, so a person who is midway through accepting is stopped without being
   * told, and getting them back in means inviting them again. Named `revoke` after the API route
   * and labelled Cancel in the table, which is the word for what it does to something still
   * waiting for an answer.
   */
  protected async revoke(i: Invitation): Promise<void> {
    const ok = await confirm(this.dialogs, {
      title: t('console.roles.cancel_title', { email: i.email }),
      message: t('console.roles.cancel_message'),
      okText: t('console.roles.cancel_invitation'),
      danger: true,
    });
    if (!ok) return;
    this.invitesError.set(null);
    try {
      await this.invites.revoke(i.id);
      this.notices.say(t('console.roles.cancelled', { email: i.email }));
      await this.load();
    } catch (err) {
      this.invitesError.set(apiErrorMessage(err));
    }
  }

  protected async removeMember(m: Member): Promise<void> {
    const ok = await confirm(this.dialogs, {
      title: t('console.roles.remove_title', { name: m.displayName }),
      message: t('console.roles.remove_message'),
      okText: t('console.roles.remove'),
      danger: true,
    });
    if (!ok) return;
    this.membersError.set(null);
    try {
      await firstValueFrom(this.api.delete<void>(`/members/${m.id}`));
      await this.load();
    } catch (err) {
      this.membersError.set(apiErrorMessage(err));
    }
  }
}
