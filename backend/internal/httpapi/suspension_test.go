package httpapi

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// setStaffSuspended writes an account's staff suspension directly.
//
// Straight to the column, because no route sets it yet: giving staff the power
// to suspend an account belongs to `staff-plane`. These tests are about what
// the service does WITH the flag.
func setStaffSuspended(t *testing.T, db *gorm.DB, accountID model.ID, suspended bool) {
	t.Helper()
	err := store.CrossAccount(context.Background(), db, func(tx *gorm.DB) error {
		return tx.Model(&model.Account{}).Where("id = ?", accountID).
			UpdateColumn("staff_suspended", suspended).Error
	})
	if err != nil {
		t.Fatalf("set staff_suspended to %v: %v", suspended, err)
	}
}

// TestIntegrationStaffSuspensionRefusesEveryMember is design C6 through the API:
// a suspended team account is refused with 403 for every member, the owner
// included, and the refusal says who suspended it rather than reading as a
// missing permission.
//
// The last act is the one that matters for operators: lifting the suspension
// takes effect WITHOUT a restart and without a new session.
func TestIntegrationStaffSuspensionRefusesEveryMember(t *testing.T) {
	v := newAdminEnv(t)
	// "fixture-owner" is the subject newAdminEnv gives the account's owner.
	owner := v.session("fixture-owner", roleAdmin)
	member := v.session("admin", roleAdmin)
	acct := "/api/v1/accounts/" + v.sc.AccountID().String()

	if rec := member.do(http.MethodGet, acct+"/projects", ""); rec.Code != http.StatusOK {
		t.Fatalf("before the suspension: %d %s, want 200", rec.Code, rec.Body.String())
	}

	setStaffSuspended(t, v.db, v.sc.AccountID(), true)

	for name, cl := range map[string]*client{"owner": owner, "member": member} {
		rec := cl.do(http.MethodGet, acct+"/projects", "")
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s reading inventory in a suspended account: %d %s, want 403", name, rec.Code, rec.Body.String())
		}
		rec = cl.do(http.MethodPost, acct+"/select", "")
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s selecting a suspended account: %d %s, want 403 — nothing a member does lifts it",
				name, rec.Code, rec.Body.String())
		}
		var body ErrorBody
		decode(t, rec, &body)
		if strings.Contains(strings.ToLower(body.Message), "permission") {
			t.Fatalf("the refusal %q reads as a permission failure; it is a suspension", body.Message)
		}
		if !strings.Contains(body.Message, "operator") {
			t.Fatalf("the refusal %q does not say who suspended the account", body.Message)
		}
	}

	// LISTED rather than omitted, and shown as suspended, so it does not seem
	// to have vanished (task 6.1b).
	rec := member.do(http.MethodGet, "/api/v1/accounts", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("list accounts: %d %s", rec.Code, rec.Body.String())
	}
	var listed []accountView
	decode(t, rec, &listed)
	var found *accountView
	for i := range listed {
		if listed[i].ID == v.sc.AccountID() {
			found = &listed[i]
		}
	}
	if found == nil {
		t.Fatal("a suspended account was omitted from the picker")
	}
	if !found.Suspended || found.SuspendedReason == "" {
		t.Fatalf("the picker shows the account as %+v; it must say it is suspended and why", *found)
	}

	setStaffSuspended(t, v.db, v.sc.AccountID(), false)
	if rec := member.do(http.MethodGet, acct+"/projects", ""); rec.Code != http.StatusOK {
		t.Fatalf("after lifting the suspension: %d %s, want 200 without a new session", rec.Code, rec.Body.String())
	}
}

// TestIntegrationChallengeIsRefusedForASuspendedAccount is task 4.4 and design
// C7: the challenge API refuses for a suspended account, after the alias is
// resolved and before anything is published.
//
// The status is 403, and the message is the assertion: it must say the key is
// valid and permitted, so that an operator does not go rotating a key or
// editing grants that are both working.
func TestIntegrationChallengeIsRefusedForASuspendedAccount(t *testing.T) {
	v := newEnv(t)
	setStaffSuspended(t, v.db, v.alias.AccountID, true)

	rec := post(v.e, "/present", `{"fqdn":"`+testFQDN+`.","value":"suspended"}`, v.ours)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("present for a suspended account: %d %s, want 403", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if !strings.Contains(body, "challenge-fixture") {
		t.Fatalf("the refusal %s does not name the account; it lands in the log of a machine whose owner has to understand it", body)
	}
	if !strings.Contains(body, "valid and permitted") || !strings.Contains(body, "operator") {
		t.Fatalf("the refusal %s must say the key is fine and who to contact", body)
	}

	// Nothing was published. The check sits after alias resolution and before
	// any write precisely so this is true.
	var n int64
	if err := store.CrossAccount(t.Context(), v.db, func(tx *gorm.DB) error {
		return tx.Model(&model.Challenge{}).Where("alias_id = ?", v.alias.ID).Count(&n).Error
	}); err != nil {
		t.Fatalf("count challenges: %v", err)
	}
	if n != 0 {
		t.Fatalf("%d challenge values were written by a refused publish", n)
	}

	// Cleanup is refused too: the check is in resolve, which both go through.
	if rec := post(v.e, "/cleanup", `{"fqdn":"`+testFQDN+`.","value":"suspended"}`, v.ours); rec.Code != http.StatusForbidden {
		t.Fatalf("cleanup for a suspended account: %d %s, want 403", rec.Code, rec.Body.String())
	}

	// And the key is unharmed: lift the suspension and the same key publishes.
	setStaffSuspended(t, v.db, v.alias.AccountID, false)
	if rec := post(v.e, "/present", `{"fqdn":"`+testFQDN+`.","value":"restored"}`, v.ours); rec.Code != http.StatusOK {
		t.Fatalf("present after lifting the suspension: %d %s, want 200 — the key was valid all along",
			rec.Code, rec.Body.String())
	}
}
