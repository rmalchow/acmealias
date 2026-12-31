package store

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// personalAccount inserts a personal account for a user the way the
// materialization path of C1 will: no slug the tenant chose, no roles, a name
// derived from the person.
func personalAccount(t *testing.T, db *gorm.DB, owner model.ID, slug string) model.Account {
	t.Helper()
	acc := model.Account{
		ID: model.NewID(), Slug: slug, Name: "Personal",
		Kind: model.AccountKindPersonal, OwnerUserID: owner,
	}
	if err := CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Create(&acc).Error
	}); err != nil {
		t.Fatalf("create personal account: %v", err)
	}
	return acc
}

// TestIntegrationOnePersonalAccountPerUser is design C2's limit, asserted where
// it is actually enforced. The personal account is implicit — no request asks
// for one — so the only way a second could appear is a race between two first
// sign-ins, and a check in Go loses that race by construction. This is the
// partial unique index doing the work instead.
func TestIntegrationOnePersonalAccountPerUser(t *testing.T) {
	db, _ := isolatedDB(t)
	owner := seedUser(t, db, "u-personal")

	personalAccount(t, db, owner, "personal-one")

	err := CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Create(&model.Account{
			ID: model.NewID(), Slug: "personal-two", Name: "Personal",
			Kind: model.AccountKindPersonal, OwnerUserID: owner,
		}).Error
	})
	if err == nil {
		t.Fatal("a second personal account was created; the partial unique index is not enforcing C2")
	}

	// Team accounts are deliberately unlimited: creating one must not consume
	// the personal slot.
	for _, slug := range []string{"team-one", "team-two"} {
		if _, err := CreateAccountWithOwner(context.Background(), db, slug, slug, owner); err != nil {
			t.Fatalf("create team account %q: %v", slug, err)
		}
	}
}

// TestIntegrationConcurrentPersonalAccounts is the race C1 names: two first
// sign-ins for the same person at the same moment. One insert wins, the other is
// refused by the database, and the user ends with exactly one account.
func TestIntegrationConcurrentPersonalAccounts(t *testing.T) {
	db, _ := isolatedDB(t)
	owner := seedUser(t, db, "u-racing")

	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			errs[i] = CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
				return tx.Create(&model.Account{
					ID: model.NewID(), Slug: "racing-" + string(rune('a'+i)), Name: "Personal",
					Kind: model.AccountKindPersonal, OwnerUserID: owner,
				}).Error
			})
		}(i)
	}
	wg.Wait()

	created := 0
	for _, err := range errs {
		if err == nil {
			created++
		}
	}
	if created != 1 {
		t.Fatalf("%d of 2 concurrent materializations succeeded, want exactly 1 (errors: %v)", created, errs)
	}

	var n int64
	if err := CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).
			Where("owner_user_id = ? AND kind = ?", owner, model.AccountKindPersonal).
			Count(&n).Error
	}); err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 1 {
		t.Fatalf("user owns %d personal accounts, want 1", n)
	}
}

// TestIntegrationAccountKindIsImmutable covers C1's other half. Nobody may write
// kind after creation — not the service, not the CLI, not a repair script — so
// the refusal is the database's.
func TestIntegrationAccountKindIsImmutable(t *testing.T) {
	db, _ := isolatedDB(t)
	owner := seedUser(t, db, "u-immutable")
	acc := personalAccount(t, db, owner, "personal-immutable")

	err := CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).
			Where("id = ?", acc.ID).
			Update("kind", model.AccountKindTeam).Error
	})
	if err == nil {
		t.Fatal("a personal account was reclassified as a team account")
	}

	team, err2 := CreateAccountWithOwner(context.Background(), db, "team-immutable", "Team", owner)
	if err2 != nil {
		t.Fatalf("create team account: %v", err2)
	}
	err = CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).
			Where("id = ?", team.ID).
			Update("kind", model.AccountKindPersonal).Error
	})
	if err == nil {
		t.Fatal("a team account was reclassified as a personal account")
	}
}

// TestIntegrationPersonalAccountIsNotTransferable is C1's immutable owner, at
// both levels: the sentence a caller reads, and the trigger under it that a
// caller writing raw SQL still meets.
func TestIntegrationPersonalAccountIsNotTransferable(t *testing.T) {
	db, _ := isolatedDB(t)
	ctx := context.Background()
	owner := seedUser(t, db, "u-owner")
	recipient := seedUser(t, db, "u-recipient")
	acc := personalAccount(t, db, owner, "personal-transfer")
	sc := Scope{accountID: acc.ID}

	if err := TransferOwnership(ctx, db, sc, recipient); !errors.Is(err, ErrPersonalAccountFixed) {
		t.Fatalf("transfer = %v, want ErrPersonalAccountFixed", err)
	}

	err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).
			Where("id = ?", acc.ID).
			Update("owner_user_id", recipient).Error
	})
	if err == nil {
		t.Fatal("a personal account changed hands through a direct write")
	}
}

// TestIntegrationTeamAccountTransfers is the case that is allowed, so that the
// refusals above are not passing because transfer is broken outright.
func TestIntegrationTeamAccountTransfers(t *testing.T) {
	db, _ := isolatedDB(t)
	ctx := context.Background()
	owner := seedUser(t, db, "u-team-owner")
	recipient := seedUser(t, db, "u-team-recipient")

	acc, err := CreateAccountWithOwner(ctx, db, "team-transfer", "Team", owner)
	if err != nil {
		t.Fatalf("create team account: %v", err)
	}
	sc := Scope{accountID: acc.ID}
	if err := TransferOwnership(ctx, db, sc, recipient); err != nil {
		t.Fatalf("transfer: %v", err)
	}

	after, err := GetAccount(ctx, db, sc)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	if after.OwnerUserID != recipient {
		t.Fatalf("owner = %s, want %s", after.OwnerUserID, recipient)
	}
}

// TestUsableIsTheWholeRule is design C6 as one table.
//
// It takes no database, deliberately: the point of Usable is that "does this
// account work" has exactly one answer everywhere it is asked, so the answer has
// to be a pure function of the row.
func TestUsableIsTheWholeRule(t *testing.T) {
	personal := func(staff bool) *model.Account {
		return &model.Account{Kind: model.AccountKindPersonal, StaffSuspended: staff}
	}
	team := func(staff bool) *model.Account {
		return &model.Account{Kind: model.AccountKindTeam, StaffSuspended: staff}
	}
	cases := []struct {
		name string
		acc  *model.Account
		want bool
	}{
		{"a team account works", team(false), true},
		{"a staff-suspended team account does not", team(true), false},
		{"a personal account works", personal(false), true},

		// The personal clause short-circuits, so a staff suspension does not
		// stop a personal account. See the note in Usable: what suspension
		// means for a personal account is staff-plane's decision.
		{"a personal account is not stopped by a staff suspension", personal(true), true},

		// Not a state anything produces; answered false rather than panicking,
		// because the failure mode of the alternative is a permitted request.
		{"a missing account is not usable", nil, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Usable(tc.acc); got != tc.want {
				t.Fatalf("Usable = %v, want %v", got, tc.want)
			}
			reason := SuspensionReason(tc.acc)
			if tc.want && reason != "" {
				t.Fatalf("a usable account carries the reason %q", reason)
			}
			if !tc.want && reason == "" {
				t.Fatal("an unusable account carries no reason")
			}
		})
	}
	if got := SuspensionReason(team(true)); !strings.Contains(got, "operator") {
		t.Fatalf("reason %q does not say who suspended the account", got)
	}
}

// TestIntegrationPersonalAccountIsMaterializedOnce is task 3.1: a user has a
// personal account because they are a user, and calling again is a read.
func TestIntegrationPersonalAccountIsMaterializedOnce(t *testing.T) {
	db, _ := migratedDB(t)
	ctx := context.Background()
	user, err := FindOrCreateUser(ctx, db, "u-materialize", "Ada Lovelace", "")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}

	first, err := EnsurePersonalAccount(ctx, db, user)
	if err != nil {
		t.Fatalf("materialize: %v", err)
	}
	second, err := EnsurePersonalAccount(ctx, db, user)
	if err != nil {
		t.Fatalf("materialize again: %v", err)
	}
	if first.ID != second.ID {
		t.Fatalf("two calls produced two accounts, %s and %s", first.ID, second.ID)
	}
	if first.Kind != model.AccountKindPersonal {
		t.Fatalf("kind %q, want personal", first.Kind)
	}
	// The name is derived from the person (task 3.1a). Nobody chose it, and no
	// route can change it.
	if first.Name != "Ada Lovelace" {
		t.Fatalf("name %q, want the user's own", first.Name)
	}
	// It is not slug-addressable: the slug exists because the column is NOT NULL
	// UNIQUE, and it must not be the person's name in a URL-shaped string.
	if first.Slug == "" || first.Slug == user.DisplayName || first.Slug == user.Subject {
		t.Fatalf("slug %q is guessable from the person; a personal account is not slug-addressable", first.Slug)
	}

	// The owner is a MEMBER, and unrestricted. Without that the account exists
	// and its owner has no authority in it — every authorization path in the
	// service reads authority out of account_members.
	sc := Scope{accountID: first.ID}
	ms, err := MembershipsFor(ctx, db, first.ID, user.ID)
	if err != nil {
		t.Fatalf("memberships: %v", err)
	}
	if len(ms) != 1 {
		t.Fatalf("%d memberships, want exactly one — the owner and nobody else", len(ms))
	}
	role, err := UnrestrictedRole(ctx, db, sc)
	if err != nil {
		t.Fatalf("unrestricted role: %v", err)
	}
	if role.Name != PersonalAccountRole {
		t.Fatalf("role %q, want %q — a personal account is not seeded with the team default set", role.Name, PersonalAccountRole)
	}
	roles, err := RolesFor(ctx, db, sc)
	if err != nil {
		t.Fatalf("roles: %v", err)
	}
	if len(roles) != 1 {
		t.Fatalf("%d roles in a personal account, want one; it has nobody to give a role to (design C9)", len(roles))
	}
}

// TestIntegrationConcurrentMaterializationProducesOneAccount is C2's race
// through the production path rather than through raw inserts.
//
// Two first sign-ins for the same person at the same instant both find no row
// and both try to insert one. The check in Go loses that race by construction;
// the partial unique index is what enforces the limit, and this asserts that
// EnsurePersonalAccount turns the loser's violation back into the winner's
// account rather than into an error the sign-in would fail on.
func TestIntegrationConcurrentMaterializationProducesOneAccount(t *testing.T) {
	db, _ := migratedDB(t)
	ctx := context.Background()
	user, err := FindOrCreateUser(ctx, db, "u-materialize-race", "Racer", "")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}

	const n = 4
	var wg sync.WaitGroup
	got := make([]*model.Account, n)
	errs := make([]error, n)
	start := make(chan struct{})
	for i := range got {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			got[i], errs[i] = EnsurePersonalAccount(ctx, db, user)
		}(i)
	}
	close(start)
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("materialization %d failed: %v — a losing race must read the winner's account, not fail the sign-in", i, err)
		}
		if got[i].ID != got[0].ID {
			t.Fatalf("materialization %d produced account %s, %d produced %s", i, got[i].ID, 0, got[0].ID)
		}
	}

	var n64 int64
	if err := CrossAccount(ctx, db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).
			Where("owner_user_id = ? AND kind = ?", user.ID, model.AccountKindPersonal).
			Count(&n64).Error
	}); err != nil {
		t.Fatalf("count: %v", err)
	}
	if n64 != 1 {
		t.Fatalf("%d personal accounts after %d concurrent sign-ins, want 1", n64, n)
	}
}
