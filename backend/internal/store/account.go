package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// What an account IS, as opposed to what is inside it: whether it works and how
// it comes into existence (design C1, C6).
//
// Everything here reads and writes `accounts`, which is the one table a Scope
// cannot filter — it has an id where every other table has an account_id — so
// every query below is written inside CrossAccount, as every other read of that
// table in this package is.

// Usable answers "does this account work", and it is the ONLY place that
// question is answered (design C6).
//
//	usable(account) = kind == personal  OR  NOT staff_suspended
//
// Staff suspension is the one reason an account stops working. It is an
// operator's tool: nothing a member of the account can do lifts it, which is
// why every caller refuses with 403 rather than with anything that suggests a
// remedy on the member's side.
//
// One consequence is worth naming rather than discovering: because the personal
// clause comes FIRST and short-circuits, a staff suspension does not stop a
// personal account. That is design C6 as written, and it is left as written.
// When `staff-plane` gives somebody the power to set that column it will also be
// the change that decides what it means for a personal account, and this is the
// one line it has to edit.
//
// A nil account is not usable. That is not a real state — every caller has just
// read the row — and it answers false rather than panicking because the failure
// mode of the alternative is a permitted request.
func Usable(acc *model.Account) bool {
	if acc == nil {
		return false
	}
	if acc.Kind == model.AccountKindPersonal {
		return true
	}
	return !acc.StaffSuspended
}

// SuspensionReason says WHY an account does not work, in a sentence a caller can
// show. It returns "" for a usable account.
func SuspensionReason(acc *model.Account) string {
	switch {
	case Usable(acc):
		return ""
	case acc == nil:
		return "the account could not be read"
	default:
		return "the account has been suspended by the operator of this service"
	}
}

// ErrPersonalAccountHasNoRoster is the refusal to answer for roles, members or
// invitations in a personal account (design C9).
//
// It is a refusal rather than an empty collection on purpose: an empty list
// reads as "there are none yet", which invites a client to offer an Add button
// for something that can never exist. "There cannot be any" is a different
// sentence with a different remedy, and only one of the two is true here.
//
// It is NOT a permission failure, and the distinction matters at the surface:
// somebody told they lack permission goes looking for whoever can grant it, and
// in an account of one there is nobody (C11).
var ErrPersonalAccountHasNoRoster = errors.New("store: a personal account has no roles or members; it is one person's own workspace")

// ErrAccountSuspended is the refusal to act in a team account the operator has
// suspended — see SuspensionReason.
var ErrAccountSuspended = errors.New("store: the account is suspended")

// PersonalAccountRole is the single role a personal account holds, and the name
// is deliberately not one of DefaultRoles' four: it is not part of a vocabulary
// anybody edits, and seeing it in a query should not read as "the team default
// set, minus three".
const PersonalAccountRole = "OWNER"

// EnsurePersonalAccount returns the user's personal account, materializing it on
// the first call (design C1, task 3.1).
//
// There is no route that creates one and no form asking for a name: a user has a
// personal account because they are a user, so this runs at sign-in and nowhere
// else. Calling it again is a read.
//
// IDEMPOTENCE IS NOT THE READ — IT IS THE INDEX. Two concurrent first sign-ins
// for the same person both find no row and both insert one; the check below
// loses that race by construction. What actually enforces "at most one" is
// the schema's `unique (owner_user_id) where kind = 'personal'`, so the
// insert's unique violation is caught and turned back into a second read rather
// than reported (C2). The happy path is merely the common case.
//
// # Why the account has a role and a membership when C9 says it has neither
//
// A personal account holds one unrestricted role and one membership, for its
// owner. That looks like a contradiction of C9 and is not: C9 is about the
// roster as a THING THE TENANT HAS — screens, invitations, an Add button — and
// those are refused at the API surface (ErrPersonalAccountHasNoRoster). The rows
// underneath are how the owner has any authority at all, because every
// authorization path in the service reads authority out of account_members.
//
// The alternative was to special-case the owner in authz.SubjectForUser: no
// rows, and "owner of a personal account" is unrestricted by definition. It was
// rejected because the special case does not stay in one place — AccountsForUser
// joins account_members to build the picker, IsMember gates selection, and
// ListMembers, the audit actor and the grant subset rule all read the same rows.
// One kind of account whose authority came from somewhere else would be a second
// authorization model running beside the real one, in the accounts nobody tests.
func EnsurePersonalAccount(ctx context.Context, db *gorm.DB, user *model.User) (*model.Account, error) {
	if user == nil || user.ID == model.NilID {
		return nil, errors.New("store: a personal account needs the user it belongs to")
	}
	find := func(tx *gorm.DB) (*model.Account, error) {
		var acc model.Account
		err := tx.First(&acc, "owner_user_id = ? AND kind = ?", user.ID, model.AccountKindPersonal).Error
		if err != nil {
			return nil, err
		}
		return &acc, nil
	}

	var out *model.Account
	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		existing, err := find(tx)
		switch {
		case err == nil:
			out = existing
			return nil
		case !errors.Is(err, gorm.ErrRecordNotFound):
			return fmt.Errorf("look for an existing personal account: %w", err)
		}
		acc, err := createPersonalAccount(tx, user)
		if err == nil {
			out = acc
			return nil
		}
		if !isUniqueViolation(err) {
			return err
		}
		// The other sign-in won. Its transaction has committed by the time ours
		// sees the violation, so the row is there to be read — and reading it is
		// the whole answer, because both callers wanted the same account rather
		// than one each.
		return fmt.Errorf("%w", errRetryPersonal)
	})
	if errors.Is(err, errRetryPersonal) {
		err = CrossAccount(ctx, db, func(tx *gorm.DB) error {
			acc, err := find(tx)
			if err != nil {
				return fmt.Errorf("re-read after a concurrent materialization: %w", err)
			}
			out = acc
			return nil
		})
	}
	if err != nil {
		return nil, fmt.Errorf("store: personal account for user %s: %w", user.ID, err)
	}
	return out, nil
}

// errRetryPersonal escapes the first transaction so the re-read happens in a new
// one. It cannot happen inside the failed transaction: the unique violation has
// already aborted it, and every statement after that is refused by PostgreSQL
// until it rolls back.
var errRetryPersonal = errors.New("store: personal account was materialized concurrently")

// createPersonalAccount writes the row, its single role and its single
// membership. It runs inside the caller's cross-account transaction.
func createPersonalAccount(tx *gorm.DB, user *model.User) (*model.Account, error) {
	acc := model.Account{
		ID:          model.NewID(),
		Kind:        model.AccountKindPersonal,
		OwnerUserID: user.ID,
		Name:        personalAccountName(user),
	}
	// A personal account is NOT slug-addressable (C1) — there is nothing to
	// disambiguate, since a user has exactly one — but `accounts.slug` is still
	// `not null unique`, so a value has to exist. It is derived from the
	// identifier rather than from the person: a slug built from a display name
	// or an email would put the user's name into a URL-shaped, guessable string
	// that the CLI's --account happily accepts, and would collide the first time
	// two people share a name.
	//
	// Making the column nullable was the alternative. It was rejected as a
	// bigger change than the problem: `slug` is unique-not-null in the schema,
	// three lookups treat it as the human handle for an account, and
	// relaxing it would make "an account has a slug" something every one of them
	// has to re-check.
	acc.Slug = "personal-" + strings.ReplaceAll(acc.ID.String(), "-", "")
	if err := tx.Create(&acc).Error; err != nil {
		return nil, fmt.Errorf("create personal account: %w", err)
	}
	role := model.Role{
		AccountID:    acc.ID,
		Name:         PersonalAccountRole,
		Description:  "The owner of this personal account",
		Unrestricted: true,
	}
	if err := tx.Create(&role).Error; err != nil {
		return nil, fmt.Errorf("create the owner role: %w", err)
	}
	member := model.AccountMember{AccountID: acc.ID, UserID: user.ID, RoleID: &role.ID}
	if err := tx.Create(&member).Error; err != nil {
		return nil, fmt.Errorf("create the owner membership: %w", err)
	}
	return &acc, nil
}

// personalAccountName derives the account's name from the user (task 3.1a).
//
// It is not part of the tenant's vocabulary and is not renameable: there is
// nothing to disambiguate. The console labels the entry by KIND rather than by
// this string — the picker shows "Personal" — so this is what shows up in an
// audit trail and a support conversation, where the person's own name is what
// makes the row legible.
func personalAccountName(user *model.User) string {
	if n := strings.TrimSpace(user.DisplayName); n != "" {
		return n
	}
	return user.Subject
}

// isUniqueViolation reports whether err is PostgreSQL's 23505.
//
// Matched on the message rather than on a driver error type, because this
// package deliberately does not import the pgx error package — the store speaks
// gorm, and one string match is a smaller dependency than a driver type that
// then has to be true of every future driver. The cost is that a message change
// makes the concurrent materialization report an error instead of retrying,
// which is loud rather than silent, and TestIntegrationPersonalAccountRace is
// what would notice.
func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "SQLSTATE 23505") ||
		strings.Contains(msg, "duplicate key value violates unique constraint")
}
