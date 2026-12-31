package httpapi

import (
	"fmt"
	"net/http"
	"time"

	"github.com/labstack/echo/v4"
	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/authz"
	"git.rand0m.me/share/picoalias/backend/internal/dnsname"
	"git.rand0m.me/share/picoalias/backend/internal/inventory"
	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// The routes reachable with no account selected (design P19), and the ones that
// administer an account from inside it.

type accountView struct {
	ID        model.ID  `json:"id"`
	Slug      string    `json:"slug"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
	// Selected says which of these the session is currently acting in, so the
	// console can render the switcher without a second request.
	Selected bool `json:"selected"`
	// Kind is what the console navigates by (design C11): a personal account
	// gets Projects and a way to create a team account, a team account gets
	// Projects, Members, Roles, Audit and Settings. It is sent rather than inferred from the absence of something,
	// because "this account has no members" and "this account cannot have
	// members" are the distinction the whole of C9 turns on.
	Kind model.AccountKind `json:"kind"`
	// Owner says whether the reader is the person this account answers to. It
	// is what the console needs to know whether to offer the transfer, and it is
	// answered here rather than by comparing user identifiers in the browser —
	// the console has no user id, only a subject.
	Owner bool `json:"owner"`
	// ProjectCount, NodeCount and DomainCount are how much is IN the account.
	//
	// They travel with the listing because the picker is where somebody chooses
	// between accounts, and a slug tells them nothing: two accounts look alike
	// until one of them says it holds five projects and thirty-one domains. A
	// count of zero is sent as zero — a new account genuinely holds nothing, and
	// how to SAY that is the console's job, not this type's.
	//
	// POINTERS, so that "not asked for" and "none" stay different answers. Only
	// the LISTING counts; the response to creating an account returns the same
	// shape without them, and a plain int there would report
	// zero projects for an account that has forty. The same reason projectView
	// carries its two counts this way.
	ProjectCount *int `json:"projectCount,omitempty"`
	NodeCount    *int `json:"nodeCount,omitempty"`
	DomainCount  *int `json:"domainCount,omitempty"`
	// Suspended travels with the LISTING and not only with the selected
	// account, because a suspended account is shown in the picker as suspended
	// rather than omitted: an account that vanishes looks like a bug.
	Suspended bool `json:"suspended"`
	// SuspendedReason is the sentence to show beside it. Empty when usable.
	SuspendedReason string `json:"suspendedReason,omitempty"`
}

// toAccount renders one account for the picker, from the reader's point of view.
func toAccount(acc model.Account, selected bool, viewerID model.ID) accountView {
	return accountView{
		ID: acc.ID, Slug: acc.Slug, Name: acc.Name, CreatedAt: acc.CreatedAt,
		Selected: selected,
		Kind:     acc.Kind,
		Owner:    acc.OwnerUserID == viewerID,
		// Suspended is the negation of the one predicate (design C6) rather
		// than a second reading of the same column, so the two cannot disagree
		// the day another clause is added.
		Suspended:       !store.Usable(&acc),
		SuspendedReason: store.SuspensionReason(&acc),
	}
}

// toAccountListed is toAccount plus what is in the account, for the picker.
//
// Separate rather than an argument, so a caller that has no counts cannot pass
// zeroes by accident — the only way to report a count here is to have one.
func toAccountListed(l store.AccountListing, selected bool, viewerID model.ID) accountView {
	v := toAccount(l.Account, selected, viewerID)
	v.ProjectCount, v.NodeCount, v.DomainCount = &l.ProjectCount, &l.NodeCount, &l.DomainCount
	return v
}

// listAccounts answers with the accounts this person belongs to.
//
// It is one of the four things reachable with no selection, and it is the one
// that makes the others usable: a session with no account needs somewhere to
// find out which accounts it could select.
func (a *admin) listAccounts(c echo.Context) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	ctx := c.Request().Context()
	user, err := store.FindOrCreateUser(ctx, a.db(), sess.Subject, sess.DisplayName, "")
	if err != nil {
		return err
	}
	accounts, err := store.AccountsForUser(ctx, a.db(), user.ID)
	if err != nil {
		return err
	}
	// No fallback, and no longer any need for one. There used to be one here for
	// the internal edition, which derived membership from a group claim and
	// wrote no account_members rows (design P18) — so the roster was empty and
	// the deployment's single account had to be substituted in.
	//
	// This list cannot be empty now: a personal account is materialized at
	// sign-in (task 3.1), so every signed-in caller belongs to at least one
	// account and "no account selected" means "you have not yet said which"
	// rather than "you have nothing" (task 7.6). If it ever IS empty, that is a
	// materialization that did not happen, and an empty picker is the honest
	// rendering of it — substituting something in would hide the bug behind an
	// account the user does not actually belong to, which is what the removed
	// fallback did.
	//
	// A SUSPENDED account is listed, and shown as suspended (task 6.1b), so
	// that it does not seem to have vanished. It cannot be selected.
	out := make([]accountView, 0, len(accounts))
	for _, acc := range accounts {
		selected := sess.SelectedAccountID != nil && *sess.SelectedAccountID == acc.ID
		out = append(out, toAccountListed(acc, selected, user.ID))
	}
	return c.JSON(http.StatusOK, out)
}

// createAccount creates a team account, with the caller as its owner and first
// unrestricted member, and selects it (task 5.4).
//
// The account, its default roles, its owner's membership and the audit entry
// commit together or not at all.
func (a *admin) createAccount(c echo.Context) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	// Closed by default. Creating an account means creating a tenant, and a
	// deployment that authenticates an entire organization does not want every
	// person in it able to do that. The route exists in every deployment and
	// answers a refusal, rather than being absent — a route that is only hidden
	// is still reachable by anyone who reads the bundle.
	if !a.opts.Config.AllowAccountCreation {
		return echo.NewHTTPError(http.StatusForbidden, map[string]string{
			"message": "creating accounts is not enabled on this deployment",
			"code":    "account_creation_closed",
		})
	}
	var body struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	}
	if err := bind(c, &body); err != nil {
		return err
	}
	if err := dnsname.ValidateLabel(body.Slug); err != nil {
		return fmt.Errorf("account slug: %w", err)
	}
	if body.Name == "" {
		return fmt.Errorf("%w: account name is empty", inventory.ErrInvalid)
	}
	ctx := c.Request().Context()
	user, err := store.FindOrCreateUser(ctx, a.db(), sess.Subject, sess.DisplayName, "")
	if err != nil {
		return err
	}

	// One transaction, opened here rather than through a.mutate: mutate resolves
	// the scope from the session's SELECTION, and the account being created has
	// not been selected and does not yet exist.
	//
	// The audit entry is written onto THIS transaction, with a.recordOn. An
	// earlier version handed it to a.mutateAs from inside here, which ignores
	// the transaction it is nested in and opens a second one from the pool — so
	// the entry committed independently, and before the account they describe.
	// It only appeared to work because audit_entries.account_id carries no
	// foreign key, and it took a second connection out of the pool while holding
	// the first, which deadlocks on a pool of one. What the comment claimed —
	// "together or not at all" — is true now that it is one transaction.
	var acc *model.Account
	err = a.db().WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		created, err := store.CreateAccountWithOwner(ctx, tx, body.Slug, body.Name, user.ID)
		if err != nil {
			return err
		}
		acc = created
		id := created.ID
		// No roles on the actor: the authority exercised here is being a signed
		// in person on a deployment that allows account creation, and there is
		// no account to have held a role in a moment ago. Recording an invented
		// one would be worse than recording none.
		actor := authz.ConsoleActor(c, nil).InAccount(id)
		return a.recordOn(ctx, tx, actor, []authz.Event{{
			Action: authz.ActionAccountCreate, ObjectType: authz.ObjectAccount,
			ObjectID: &id, ObjectLabel: created.Slug,
			After: map[string]any{
				"slug": created.Slug, "name": created.Name,
				"kind": string(created.Kind),
			},
		}})
	})
	if err != nil {
		return err
	}
	// Select it immediately: someone who just created an account meant to act in
	// it, and leaving them unselected would put a screen between them and the
	// thing they came to do. Outside the transaction, because a selection that
	// survived a rolled-back creation would point at nothing.
	if err := store.SelectAccount(ctx, a.db(), sess.ID, &acc.ID); err != nil {
		return err
	}
	return c.JSON(http.StatusCreated, toAccount(*acc, true, user.ID))
}

// transferAccount hands a team account to somebody else (task 3.6).
//
// Three things happen together and cannot be separated: the owner column moves,
// the recipient gets an unrestricted membership if they did not have one, and
// the change is recorded. An owner who is not a member is an owner who cannot
// open their own account; a transfer nobody can see afterwards is the one change
// where "who has this now" is the entire question.
//
// The refusals — a personal account is never transferred, and nobody ends up
// with two — live in store.TransferOwnership and, under it, in the schema's
// accounts_kind_is_immutable trigger and accounts_one_personal_per_owner index
// (design C1, C2).
func (a *admin) transferAccount(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	ctx := c.Request().Context()
	acc, err := store.GetAccount(ctx, a.db(), sc)
	if err != nil {
		return err
	}
	if _, err := a.requireOwner(c, acc, "transferring the account"); err != nil {
		return err
	}
	var body struct {
		Subject string `json:"subject"`
	}
	if err := bind(c, &body); err != nil {
		return err
	}
	if body.Subject == "" {
		return fmt.Errorf("%w: subject is empty; name the identity-provider subject of the new owner", inventory.ErrInvalid)
	}
	// The recipient is named by IdP subject, as addMember names one, because
	// that is the only identifier a future sign-in will match. Someone who has
	// never signed in is created here: the account has to be able to change
	// hands before the new owner's first visit.
	recipient, err := store.FindOrCreateUser(ctx, a.db(), body.Subject, body.Subject, "")
	if err != nil {
		return err
	}
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		if err := store.TransferOwnership(ctx, tx, sc, recipient.ID); err != nil {
			return nil, err
		}
		// The membership, in the same transaction — store.TransferOwnership
		// says in its own doc comment that establishing it is the caller's job,
		// precisely so that it lands here where the transaction is.
		//
		// UNRESTRICTED membership, not any membership. This used to ask
		// IsMember, which answers "is in the account at all": handing the
		// account to somebody already in it as READ_ONLY left an owner who
		// could not administer it, and after task 0.3 that is not merely
		// awkward but a violation of the invariant the store now enforces.
		if err := store.EnsureUnrestrictedMember(ctx, tx, sc, recipient.ID); err != nil {
			return nil, err
		}
		id := acc.ID
		return []authz.Event{{
			Action: authz.ActionAccountTransfer, ObjectType: authz.ObjectAccount,
			ObjectID: &id, ObjectLabel: acc.Slug,
			Before: map[string]any{"ownerUserId": acc.OwnerUserID},
			After:  map[string]any{"ownerUserId": recipient.ID, "ownerSubject": body.Subject},
		}}, nil
	}); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

// selectAccount switches the session into one account.
//
// Membership is re-evaluated here rather than trusted from whenever the session
// was established (design P19): a membership revoked mid-session takes effect at
// the switch, which is a lever that did not exist when roles were global.
func (a *admin) selectAccount(c echo.Context) error {
	sess := authz.SessionFromContext(c)
	if sess == nil {
		return echo.ErrUnauthorized
	}
	// "none" clears the selection: leaving an account without signing out of the
	// service. Selection is nullable precisely so this is a state rather than an
	// error (design P19), and a person who has finished with one account should
	// not have to end their session to reach the picker.
	if c.Param("accountId") == "none" {
		if err := store.SelectAccount(c.Request().Context(), a.db(), sess.ID, nil); err != nil {
			return err
		}
		return c.NoContent(http.StatusNoContent)
	}
	accountID, err := model.ParseID(c.Param("accountId"))
	if err != nil {
		return fmt.Errorf("%w: accountId must be an identifier", inventory.ErrInvalid)
	}
	ctx := c.Request().Context()
	ok, err := a.mayAct(c, sess, accountID)
	if err != nil {
		return err
	}
	if !ok {
		// Not-found rather than forbidden: whether an account exists is not
		// something a non-member should learn by asking.
		return echo.NewHTTPError(http.StatusNotFound, "no such account")
	}
	// A suspended account cannot be selected by anybody, the owner included:
	// a staff suspension is lifted by the operator, not by anything a member
	// does in the account. Refused as SUSPENDED rather than as forbidden,
	// because "you do not have permission" sends somebody to ask an
	// administrator for a grant that would not help.
	_, acc, err := store.AccountForSelection(ctx, a.db(), accountID)
	if err != nil {
		return err
	}
	if !store.Usable(acc) {
		return fmt.Errorf("%w: %s", store.ErrAccountSuspended, store.SuspensionReason(acc))
	}
	if err := store.SelectAccount(ctx, a.db(), sess.ID, &accountID); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

// mayAct reports whether a session's person may act in one account.
//
// One source, and that is the whole of it (design P18, task 2.4): a row in
// account_members. There used to be a second — a membership derived per request
// from the identity provider's group claim, for a deployment that had one
// account and no rows — and removing it (design C10) turns a rule with an
// exception into a rule.
func (a *admin) mayAct(c echo.Context, sess *model.Session, accountID model.ID) (bool, error) {
	ctx := c.Request().Context()
	user, err := store.FindOrCreateUser(ctx, a.db(), sess.Subject, sess.DisplayName, "")
	if err != nil {
		return false, err
	}
	return store.IsMember(ctx, a.db(), accountID, user.ID)
}

// --- roles, membership and grants (task 7.2) -------------------------------

type roleView struct {
	ID           model.ID    `json:"id"`
	Name         string      `json:"name"`
	Description  string      `json:"description"`
	Unrestricted bool        `json:"unrestricted"`
	Grants       []grantView `json:"grants"`
}

func toRole(r model.Role) roleView {
	v := roleView{ID: r.ID, Name: r.Name, Description: r.Description, Unrestricted: r.Unrestricted, Grants: []grantView{}}
	for _, g := range r.Grants {
		parsed := authz.GrantFromRow(model.APIKeyGrant{
			AccountID: g.AccountID, ObjectType: g.ObjectType, ObjectID: g.ObjectID,
			Action: g.Action, Inheritable: g.Inheritable, ID: g.ID,
		})
		v.Grants = append(v.Grants, grantView{
			Type: g.ObjectType, ObjectID: g.ObjectID,
			Action: g.Action, Inheritable: g.Inheritable, Summary: parsed.String(),
		})
	}
	return v
}

func (a *admin) listRoles(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "listing roles"); err != nil {
		return err
	}
	roles, err := store.RolesFor(c.Request().Context(), a.db(), sc)
	if err != nil {
		return err
	}
	out := make([]roleView, 0, len(roles))
	for _, r := range roles {
		out = append(out, toRole(r))
	}
	return c.JSON(http.StatusOK, out)
}

// subsetCheck is the write-time rule as the store takes it: one grant at a time,
// against a single grant the writer holds (task 4.3).
//
// NOT gated on the account kind, and this is the one thing in this file most
// likely to be deleted by accident (design C9, task 3.4). It is shared with the
// API-key path, and the grant model stays live in a PERSONAL account: a key
// narrower than its holder is good practice in an account of one, and the subset
// rule applies to it exactly as it does in a team account. Roles are how PEOPLE
// get authority and exist only where there are people to give them to; grants
// are also how a KEY is scoped, and every account has keys. Removing the roles
// screen from a personal account must not touch either of the two functions
// below.
func (a *admin) subsetCheck(c echo.Context, sc store.Scope) (store.GrantCheck, error) {
	writer, err := a.subject(c)
	if err != nil {
		return nil, err
	}
	return func(g store.Grant) error {
		parsed := authz.GrantFromRow(model.APIKeyGrant{
			AccountID: sc.AccountID(), ObjectType: g.ObjectType, ObjectID: g.ObjectID,
			Action: g.Action, Inheritable: g.Inheritable,
		})
		return authz.CheckSubset(writer, parsed)
	}, nil
}

// grantsFromBody turns the request's grants into rows, refusing any the writer
// does not itself hold (the subset rule).
func (a *admin) grantsFromBody(c echo.Context, sc store.Scope, in []grantView) ([]model.RoleGrant, error) {
	writer, err := a.subject(c)
	if err != nil {
		return nil, err
	}
	out := make([]model.RoleGrant, 0, len(in))
	for _, g := range in {
		row := model.RoleGrant{
			AccountID: sc.AccountID(), ObjectType: g.Type, ObjectID: g.ObjectID,
			Action: g.Action, Inheritable: g.Inheritable,
		}
		parsed := authz.GrantFromRow(model.APIKeyGrant{
			AccountID: row.AccountID, ObjectType: row.ObjectType, ObjectID: row.ObjectID,
			Action: row.Action, Inheritable: row.Inheritable,
		})
		if err := authz.CheckSubset(writer, parsed); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, nil
}

func (a *admin) createRole(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "creating a role"); err != nil {
		return err
	}
	if err := a.authorizeUnrestricted(c, "administering roles"); err != nil {
		return err
	}
	var body struct {
		Name        string      `json:"name"`
		Description string      `json:"description"`
		Grants      []grantView `json:"grants"`
	}
	if err := bind(c, &body); err != nil {
		return err
	}
	if body.Name == "" {
		return fmt.Errorf("%w: role name is empty", inventory.ErrInvalid)
	}
	grants, err := a.grantsFromBody(c, sc, body.Grants)
	if err != nil {
		return err
	}
	check, err := a.subsetCheck(c, sc)
	if err != nil {
		return err
	}
	r := &model.Role{Name: body.Name, Description: body.Description, Grants: grants}
	var out roleView
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		if err := store.CreateRole(c.Request().Context(), tx, sc, r, check); err != nil {
			return nil, err
		}
		out = toRole(*r)
		return []authz.Event{{
			Action: authz.ActionRoleCreate, ObjectType: authz.ObjectRole,
			ObjectID: &r.ID, ObjectLabel: r.Name, After: out,
		}}, nil
	}); err != nil {
		return err
	}
	return c.JSON(http.StatusCreated, out)
}

func (a *admin) updateRole(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "editing a role"); err != nil {
		return err
	}
	if err := a.authorizeUnrestricted(c, "administering roles"); err != nil {
		return err
	}
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	var body struct {
		Name        string      `json:"name"`
		Description string      `json:"description"`
		Grants      []grantView `json:"grants"`
	}
	if err := bind(c, &body); err != nil {
		return err
	}
	grants, err := a.grantsFromBody(c, sc, body.Grants)
	if err != nil {
		return err
	}
	check, err := a.subsetCheck(c, sc)
	if err != nil {
		return err
	}
	ctx := c.Request().Context()
	var out roleView
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		existing, err := store.RolesFor(ctx, tx, sc, id)
		if err != nil {
			return nil, err
		}
		if len(existing) == 0 {
			return nil, gorm.ErrRecordNotFound
		}
		before := toRole(existing[0])
		r := &model.Role{ID: id, Name: body.Name, Description: body.Description, Grants: grants}
		if err := store.UpdateRole(ctx, tx, sc, r, check); err != nil {
			return nil, err
		}
		after, err := store.RolesFor(ctx, tx, sc, id)
		if err != nil {
			return nil, err
		}
		out = toRole(after[0])
		return []authz.Event{{
			Action: authz.ActionRoleUpdate, ObjectType: authz.ObjectRole,
			ObjectID: &id, ObjectLabel: out.Name, Before: before, After: out,
		}}, nil
	}); err != nil {
		return err
	}
	return c.JSON(http.StatusOK, out)
}

func (a *admin) deleteRole(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "deleting a role"); err != nil {
		return err
	}
	if err := a.authorizeUnrestricted(c, "administering roles"); err != nil {
		return err
	}
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	ctx := c.Request().Context()
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		existing, err := store.RolesFor(ctx, tx, sc, id)
		if err != nil {
			return nil, err
		}
		if len(existing) == 0 {
			return nil, gorm.ErrRecordNotFound
		}
		before := toRole(existing[0])
		if err := store.DeleteRole(ctx, tx, sc, id); err != nil {
			return nil, err
		}
		return []authz.Event{{
			Action: authz.ActionRoleDelete, ObjectType: authz.ObjectRole,
			ObjectID: &id, ObjectLabel: before.Name, Before: before,
		}}, nil
	}); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

type memberView struct {
	ID          model.ID `json:"id"`
	UserID      model.ID `json:"userId"`
	Subject     string   `json:"subject"`
	DisplayName string   `json:"displayName"`
	// Email is what a roster is actually read by. A display name comes from the
	// identity provider and is often a first name or a duplicate; the address is
	// the thing an administrator recognises, and it is the value an invitation
	// was sent to, so a row that shows both closes the loop between "I invited
	// somebody" and "this person is here".
	//
	// Empty for a user this service has never seen sign in — the address is
	// learned from the id token (oidcauth records it on every sign-in), so a
	// member added by subject from the CLI has none until they arrive. The
	// console renders the name alone in that case rather than an empty bracket.
	Email string `json:"email,omitempty"`
	// RoleID and RoleName are absent for a member who holds no role — somebody
	// who accepted an invitation and is waiting for one (account-invitations
	// V6). `omitempty` rather than a zero identifier, so the console can tell
	// "no role" from "a role whose name failed to load"; it renders the former
	// as a state to act on rather than as a blank cell.
	RoleID   *model.ID `json:"roleId,omitempty"`
	RoleName string    `json:"roleName,omitempty"`
	// Owner is true for the membership of the person who owns the account.
	//
	// It is on the MEMBER and not only on the account because the two answer
	// different questions: accountView.Owner says "are YOU the owner", which is
	// what the navigation needs, and this says "is THIS row the owner", which is
	// what the roster needs to stop offering a Remove button that the service
	// refuses with ErrOwnerMustBeUnrestricted (task 0.3).
	Owner bool `json:"owner"`
}

// listMembers is readable by any member of the account without a grant (task
// 7.4b): knowing who else is in the room is not a privilege, and a roster
// nobody can see is how an account ends up with a member nobody remembers
// adding.
func (a *admin) listMembers(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "listing members"); err != nil {
		return err
	}
	ctx := c.Request().Context()
	ms, err := store.ListMembers(ctx, a.db(), sc)
	if err != nil {
		return err
	}
	acc, err := store.GetAccount(ctx, a.db(), sc)
	if err != nil {
		return err
	}
	out := make([]memberView, 0, len(ms))
	for _, m := range ms {
		v := memberView{ID: m.ID, UserID: m.UserID, RoleID: m.RoleID, Owner: m.UserID == acc.OwnerUserID}
		if m.User != nil {
			v.Subject, v.DisplayName = m.User.Subject, m.User.DisplayName
			if m.User.Email != nil {
				v.Email = *m.User.Email
			}
		}
		if m.Role != nil {
			v.RoleName = m.Role.Name
		}
		out = append(out, v)
	}
	return c.JSON(http.StatusOK, out)
}

func (a *admin) addMember(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	// The nearest thing this service has to an invitation, and the place task
	// 3.3's "no invitations in a personal account" therefore lands: there is no
	// invitation table, no pending state and no email — a member is added by
	// naming their identity-provider subject. When invitations do arrive they
	// arrive behind this same refusal.
	if err := a.requireTeamAccount(c, sc, "adding a member"); err != nil {
		return err
	}
	if err := a.authorizeUnrestricted(c, "changing membership"); err != nil {
		return err
	}
	var body struct {
		Subject string   `json:"subject"`
		RoleID  model.ID `json:"roleId"`
	}
	if err := bind(c, &body); err != nil {
		return err
	}
	if body.Subject == "" {
		return fmt.Errorf("%w: subject is empty", inventory.ErrInvalid)
	}
	ctx := c.Request().Context()
	user, err := store.FindOrCreateUser(ctx, a.db(), body.Subject, body.Subject, "")
	if err != nil {
		return err
	}
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		if err := store.AddMember(ctx, tx, sc, user.ID, body.RoleID); err != nil {
			return nil, err
		}
		return []authz.Event{{
			Action: authz.ActionMemberAdd, ObjectType: authz.ObjectMember,
			ObjectID: &user.ID, ObjectLabel: body.Subject,
			After: map[string]any{"subject": body.Subject, "roleId": body.RoleID},
		}}, nil
	}); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}

func (a *admin) removeMember(c echo.Context) error {
	sc, err := a.scope(c)
	if err != nil {
		return err
	}
	if err := a.requireTeamAccount(c, sc, "removing a member"); err != nil {
		return err
	}
	if err := a.authorizeUnrestricted(c, "changing membership"); err != nil {
		return err
	}
	id, err := idParam(c, "id")
	if err != nil {
		return err
	}
	ctx := c.Request().Context()
	if err := a.mutate(c, func(tx *gorm.DB) ([]authz.Event, error) {
		ms, err := store.ListMembers(ctx, tx, sc)
		if err != nil {
			return nil, err
		}
		var found *model.AccountMember
		for i := range ms {
			if ms[i].ID == id {
				found = &ms[i]
			}
		}
		if found == nil {
			return nil, gorm.ErrRecordNotFound
		}
		if err := store.RemoveMember(ctx, tx, sc, found.UserID, found.RoleID); err != nil {
			return nil, err
		}
		label := found.UserID.String()
		if found.User != nil {
			label = found.User.Subject
		}
		return []authz.Event{{
			Action: authz.ActionMemberRemove, ObjectType: authz.ObjectMember,
			ObjectID: &found.UserID, ObjectLabel: label,
			Before: map[string]any{"subject": label, "roleId": found.RoleID},
		}}, nil
	}); err != nil {
		return err
	}
	return c.NoContent(http.StatusNoContent)
}
