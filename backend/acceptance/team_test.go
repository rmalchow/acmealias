//go:build acceptance

package acceptance

import (
	"encoding/json"
	"net/http"
	"testing"
)

// The team account, end to end (task 7.4).

type roleRef struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Unrestricted bool   `json:"unrestricted"`
}

type auditRow struct {
	Action      string `json:"action"`
	ObjectLabel string `json:"objectLabel"`
}

// TestTheTeamAccountArc walks the other half of the model: an account that is
// created by naming it and holds other people.
//
// The whole arc in one test, because it is one arc and the steps only mean
// anything in order: create, build, invite, and the invited person working in
// it. Splitting it would mean either several tests sharing hidden state or
// several tests each creating an account.
func TestTheTeamAccountArc(t *testing.T) {
	owner := mustSignIn(t, adminUser, devPassword)
	// The person to be invited signs in FIRST, and not for convenience: a member
	// is named by identity-provider subject, and picoidp's provider hashes it
	// (sub_mode: hashed_user_id), so nobody knows what to write down until that
	// person has signed in once. It is the same fact that makes
	// development/scripts/seed.sh own its account with a stand-in.
	member := mustSignIn(t, configAdminUser, devPassword)

	// --- 1. creating one, by name and nothing else ----------------------------
	slug := unique("acc-team")
	var account accountView
	status, raw, err := owner.do(http.MethodPost, "/api/v1/accounts",
		map[string]any{"slug": slug, "name": "Acceptance (team)"})
	if err != nil {
		t.Fatalf("creating a team account: %v", err)
	}
	if status == http.StatusForbidden {
		t.Fatalf("POST /api/v1/accounts was refused: %s\n"+
			"this deployment has account creation closed; the dev stack sets "+
			"PICOALIAS_ALLOW_ACCOUNT_CREATION=true in development/.env, which is what makes "+
			"the console's Create team account reachable at all", raw)
	}
	if status != http.StatusCreated {
		t.Fatalf("creating a team account: got %d, want 201: %s", status, raw)
	}
	if err := json.Unmarshal(raw, &account); err != nil {
		t.Fatalf("decoding the created account: %v", err)
	}
	switch {
	case account.Kind != "team":
		t.Fatalf("the created account has kind %q, want team", account.Kind)
	case account.Suspended:
		t.Fatalf("the account is suspended the moment it is created (%s)", account.SuspendedReason)
	case !account.Owner:
		t.Fatalf("%s created the account and does not own it", adminUser)
	case !account.Selected:
		t.Fatalf("the account was not selected after being created; somebody who has just " +
			"created an account meant to work in it")
	}
	// The service selected it as part of creating it, so this session is already
	// acting in it — recorded here rather than re-selected, because re-selecting
	// would hide it if it stopped doing so.
	owner.account = account.ID
	owner.accountBySlug(t, slug) // and it is in the picker

	// --- 2. inventory, and a key that can publish for it ---------------------
	var project projectRef
	if err := owner.json(http.MethodPost, owner.acct("/projects"),
		map[string]string{"slug": "team", "name": "Acceptance (team)"},
		http.StatusCreated, &project); err != nil {
		t.Fatalf("creating a project in the new account: %v", err)
	}
	// Under example.com, the zone the fake internet serves, because the domain
	// has to be able to ACTIVATE: a domain whose delegation has never been seen
	// is offline and /present refuses it (domain-activation A1). The name stays
	// unique per run.
	var domain domainRef
	if err := owner.json(http.MethodPost, owner.acct("/projects/"+project.ID+"/domains"),
		map[string]string{"name": slug + ".example.com"}, http.StatusCreated, &domain); err != nil {
		t.Fatalf("creating a domain: %v", err)
	}
	key := mintKey(t, owner, project.ID, "acceptance: team account", nil)
	const value = "acceptance-team-account-value"
	alias := aliasNameFor(domain.AliasLabel)

	publish := func(what string) int {
		return present(t, "/"+what, key.Key.Identifier, key.Secret, domain.ChallengeName, value, nil)
	}
	// Nobody has published the delegation yet, so the refusal here is about the
	// DOMAIN and says so with 409 (domain-activation A4).
	if got := publish("present"); got != http.StatusConflict {
		t.Fatalf("publishing for an account whose domain has no delegation yet: got %d, "+
			"want 409 (domain-activation A4)", got)
	}
	// The customer's half of the setup, and the check that records it.
	onboardDomain(t, owner, project.ID, domain)

	if got := publish("present"); got != http.StatusOK {
		t.Fatalf("publishing for a team account: got %d, want 200", got)
	}
	if got := publish("cleanup"); got != http.StatusOK {
		t.Fatalf("withdrawing for a team account: got %d, want 200", got)
	}

	// --- 3. inviting somebody, which is what a team account is for -----------
	var roles []roleRef
	if err := owner.getJSON(owner.acct("/roles"), &roles); err != nil {
		t.Fatalf("listing the new account's roles: %v", err)
	}
	// The four default roles are seeded into every new team account (task 2.5):
	// the same names the deleted configuration used to grant globally, now rows
	// this account's owner may edit or delete.
	var admin roleRef
	for _, r := range roles {
		if r.Name == "ADMIN" {
			admin = r
		}
	}
	if admin.ID == "" || !admin.Unrestricted {
		t.Fatalf("the new team account was not seeded with an unrestricted ADMIN role; it has %v", roles)
	}
	if err := owner.json(http.MethodPost, owner.acct("/members"),
		map[string]any{"subject": member.subject, "roleId": admin.ID},
		http.StatusNoContent, nil); err != nil {
		t.Fatalf("adding %s to the account: %v", configAdminUser, err)
	}

	// The grammar has one word for the one object, and the word it lost is
	// REFUSED rather than accepted and ignored. Asserted here, through the API
	// an operator actually writes grants with, because that is where a stale
	// runbook or a copied example would put it: a role that silently held an
	// unevaluable grant would read as authority somebody was given, and the
	// first person to find out is the one who cannot do what it says.
	if status, body, err := owner.do(http.MethodPost, owner.acct("/roles"), map[string]any{
		"name":        unique("acceptance-stale-grammar"),
		"description": "a role written against the grammar before the collapse",
		"grants": []map[string]any{
			{"type": "load_balancer", "objectId": project.ID, "action": "inventory.write", "inheritable": true},
		},
	}); err != nil {
		t.Fatalf("writing a grant naming the removed object type: %v", err)
	} else if status != http.StatusBadRequest {
		t.Errorf("a grant naming load_balancer was answered %d, want 400 — there is no such "+
			"object type, and storing one would be authority nothing can evaluate: %s", status, body)
	}

	// The member's picker now offers it — an account they did not create and do
	// not own — and they can act in it.
	memberView := member.accountBySlug(t, slug)
	if memberView.Owner {
		t.Errorf("%s was invited into the account and is reported as its owner", configAdminUser)
	}
	member.selectInto(t, memberView)
	if err := member.getJSON(member.acct("/projects"), &[]projectRef{}); err != nil {
		t.Fatalf("%s listing projects in the account they were invited into: %v", configAdminUser, err)
	}

	// --- 4. the invited person publishes with a key of their own --------------
	memberKey := mintKey(t, member, project.ID, "acceptance: team member", nil)
	memberPublish := func(what string) int {
		return present(t, "/"+what, memberKey.Key.Identifier, memberKey.Secret, domain.ChallengeName, value, nil)
	}
	if got := memberPublish("present"); got != http.StatusOK {
		t.Fatalf("%s publishing with a key they created in the team account: got %d, want 200", configAdminUser, got)
	}
	if got := memberPublish("cleanup"); got != http.StatusOK {
		t.Fatalf("%s withdrawing with a key they created in the team account: got %d, want 200", configAdminUser, got)
	}
	if vals, _, err := txtValues(serviceDNS, alias); err != nil {
		t.Fatalf("querying %s: %v", alias, err)
	} else if len(vals) != 0 {
		t.Errorf("%s still answers %v after the cleanup", alias, vals)
	}

	// --- 5. and it was written down once --------------------------------------
	var trail []auditRow
	if err := owner.getJSON(owner.acct("/audit?limit=200"), &trail); err != nil {
		t.Fatalf("reading the account's audit trail: %v", err)
	}
	var creates int
	for _, e := range trail {
		if e.Action == "account.create" {
			creates++
		}
	}
	if creates != 1 {
		t.Errorf("the trail holds %d account.create entries, want 1", creates)
	}

	// --- 6. certificate observation: the state and the history ----------------
	//
	// It runs last because it restarts the api to force an observation pass.
	state := observeDomain(t, owner, project.ID, domain.ID)
	if len(state.Addresses) == 0 {
		t.Fatalf("nothing was observed for %s in a team account", domain.Name)
	}
	history := historyRows(t, owner, domain.ID)
	if len(history) == 0 {
		t.Fatalf("the observation history of %s is empty in a team account, while its state "+
			"carries %d address(es) — the two read the same rows", domain.Name, len(state.Addresses))
	}
	// THE SAME OBJECTS, and that is the assertion rather than a formality: the
	// console renders one dialog from both reads, so a history row that dropped
	// a field or keyed an address differently would render as a blank line
	// underneath a populated one.
	seen := map[string]bool{}
	for _, h := range history {
		seen[h.key()] = true
	}
	for _, a := range state.Addresses {
		if !seen[a.key()] {
			t.Errorf("the state reports %s/%s on node %s and the history has no row for it: %+v",
				a.Address, a.Family, a.NodeLabel, history)
		}
	}
	if h := history[0]; h.Outcome == "" || h.Band == "" || h.ObservedAt.IsZero() {
		t.Errorf("a history row is missing the fields that make it readable: %+v — outcome, "+
			"band and observedAt are what a row IS", h)
	}
}
