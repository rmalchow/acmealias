package store

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/model"
)

func TestIntegrationProjectRoundTrip(t *testing.T) {
	db, sc := scopedDB(t)
	ctx := context.Background()

	p := &model.Project{Slug: "acme-shop", Name: "Acme Shop"}
	if err := CreateProject(ctx, db, sc, p); err != nil {
		t.Fatalf("create: %v", err)
	}
	if p.ID == model.NilID {
		t.Fatal("create did not assign an id")
	}

	got, err := GetProject(ctx, db, sc, p.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Slug != "acme-shop" {
		t.Fatalf("slug = %q, want acme-shop", got.Slug)
	}

	list, err := ListProjects(ctx, db, sc)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("len(list) = %d, want 1", len(list))
	}

	if err := DeleteProject(ctx, db, sc, p.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := GetProject(ctx, db, sc, p.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("get after delete: err = %v, want ErrRecordNotFound", err)
	}
}

func TestIntegrationDeleteProjectWithChildrenRefused(t *testing.T) {
	db, sc := scopedDB(t)
	ctx := context.Background()

	p := &model.Project{Slug: "acme-shop", Name: "Acme Shop"}
	if err := CreateProject(ctx, db, sc, p); err != nil {
		t.Fatalf("create project: %v", err)
	}
	alias := &model.Alias{ProjectID: p.ID, ChallengeFQDN: "_acme-challenge.example.com", Label: "example-com"}
	if err := CreateAlias(ctx, db, sc, alias); err != nil {
		t.Fatalf("create alias: %v", err)
	}

	if err := DeleteProject(ctx, db, sc, p.ID); err == nil {
		t.Fatal("delete project with an alias still attached: want an error, got nil")
	}

	// The project must still be there.
	if _, err := GetProject(ctx, db, sc, p.ID); err != nil {
		t.Fatalf("project vanished despite refused delete: %v", err)
	}
}

// The listing reports what is IN each project, and it must do so in ONE query
// whatever the number of projects (design L5). Both halves are asserted here:
// the counts, and the statement count that stays flat between one project and
// five. A per-row count would pass the first assertion and fail the second,
// which is exactly the regression worth a test — it looks right on a screen and
// falls over on the account with forty.
func TestIntegrationListProjectsACLCountsWhatIsInThem(t *testing.T) {
	db, sc := scopedDB(t)
	ctx := context.Background()

	seed := func(slug string, nodes int, domains []string) model.ID {
		p := &model.Project{Slug: slug, Name: slug}
		if err := CreateProject(ctx, db, sc, p); err != nil {
			t.Fatalf("create project %s: %v", slug, err)
		}
		for i := 0; i < nodes; i++ {
			ipv4 := "203.0.113.1" + string(rune('0'+i))
			n := &model.LBNode{ProjectID: p.ID, Label: string(rune('a' + i)), IPv4: &ipv4}
			if err := CreateLBNode(ctx, db, sc, n); err != nil {
				t.Fatalf("create node: %v", err)
			}
		}
		if len(domains) > 0 {
			// One alias for the group: the apex and its wildcard share a
			// challenge name, so a count taken over aliases would report 1.
			alias := &model.Alias{
				ProjectID: p.ID, ChallengeFQDN: "_acme-challenge." + slug + ".example",
				Label: slug + "-example",
			}
			if err := CreateAlias(ctx, db, sc, alias); err != nil {
				t.Fatalf("create alias: %v", err)
			}
			for _, name := range domains {
				if err := CreateDomain(ctx, db, sc, &model.Domain{ProjectID: p.ID, AliasID: alias.ID, Name: name}); err != nil {
					t.Fatalf("create domain %s: %v", name, err)
				}
			}
		}
		return p.ID
	}

	seed("acme-shop", 2, []string{"shop.example", "*.shop.example"})
	seed("acme-empty", 0, nil)

	all := ACL{All: true}
	got, total, err := ListProjectsACL(ctx, db, sc, all, "", ProjectsBySlug, 50, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if total != 2 || len(got) != 2 {
		t.Fatalf("total = %d, len = %d, want 2 and 2", total, len(got))
	}
	if got[0].Slug != "acme-empty" || got[0].NodeCount != 0 || got[0].DomainCount != 0 {
		t.Errorf("%s: %d nodes, %d domains, want an empty project first",
			got[0].Slug, got[0].NodeCount, got[0].DomainCount)
	}
	if got[1].NodeCount != 2 || got[1].DomainCount != 2 {
		t.Errorf("%s: %d nodes, %d domains, want 2 and 2",
			got[1].Slug, got[1].NodeCount, got[1].DomainCount)
	}

	// Every domain starts never-seen, so both of acme-shop's are waiting. Then
	// one is seen (stops waiting), and the other is seen and then missed on a
	// later look (not resolving: waiting again). The empty project waits on
	// nothing — zero, not absent.
	if got[0].DomainsWaiting != 0 || got[1].DomainsWaiting != 2 {
		t.Errorf("waiting = %d and %d, want 0 for the empty project and 2 for two never-seen domains",
			got[0].DomainsWaiting, got[1].DomainsWaiting)
	}
	stamp := func(name, sql string) {
		t.Helper()
		if err := sc.Run(ctx, db, func(tx *gorm.DB) error {
			return tx.Exec(`update domains set `+sql+` where name = ?`, name).Error
		}); err != nil {
			t.Fatalf("stamp %s: %v", name, err)
		}
	}
	stamp("shop.example", `last_checked_at = now(), last_success_at = now()`)
	stamp("*.shop.example", `last_success_at = now() - interval '1 hour', last_checked_at = now()`)
	got, _, err = ListProjectsACL(ctx, db, sc, all, "", ProjectsBySlug, 50, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if got[1].DomainsWaiting != 1 {
		t.Errorf("waiting = %d, want 1: the seen domain stops waiting, the not-resolving one does not",
			got[1].DomainsWaiting)
	}

	before := countStatements(t, db, func(tx *gorm.DB) {
		if _, _, err := ListProjectsACL(ctx, tx, sc, all, "", ProjectsBySlug, 50, 0); err != nil {
			t.Fatalf("list: %v", err)
		}
	})
	for i := 0; i < 5; i++ {
		seed(fmt.Sprintf("filler-%d", i), 1, []string{fmt.Sprintf("f%d.example", i)})
	}
	after := countStatements(t, db, func(tx *gorm.DB) {
		if _, _, err := ListProjectsACL(ctx, tx, sc, all, "", ProjectsBySlug, 50, 0); err != nil {
			t.Fatalf("list: %v", err)
		}
	})
	if after != before {
		t.Errorf("listing issued %d statements for 7 projects and %d for 2 — the counts are being "+
			"fetched per row, which is the shape that looks fine in development and falls over "+
			"on the account with forty", after, before)
	}
}

// TestIntegrationListProjectsByAttention is the projects screen's default order:
// a project with a waiting domain or with no node comes before a healthy one,
// across pages — which is why the database sorts and not the console. Within
// each group the order stays by slug.
func TestIntegrationListProjectsByAttention(t *testing.T) {
	db, sc := scopedDB(t)
	ctx := context.Background()

	project := func(slug string, nodes int, domain string, seen bool) {
		t.Helper()
		p := &model.Project{Slug: slug, Name: slug}
		if err := CreateProject(ctx, db, sc, p); err != nil {
			t.Fatalf("create project %s: %v", slug, err)
		}
		for i := 0; i < nodes; i++ {
			ipv4 := fmt.Sprintf("203.0.113.%d", 10+i)
			if err := CreateLBNode(ctx, db, sc, &model.LBNode{ProjectID: p.ID, Label: fmt.Sprintf("n%d", i), IPv4: &ipv4}); err != nil {
				t.Fatalf("create node: %v", err)
			}
		}
		if domain == "" {
			return
		}
		alias := &model.Alias{ProjectID: p.ID, ChallengeFQDN: "_acme-challenge." + domain, Label: slug + "-alias"}
		if err := CreateAlias(ctx, db, sc, alias); err != nil {
			t.Fatalf("create alias: %v", err)
		}
		if err := CreateDomain(ctx, db, sc, &model.Domain{ProjectID: p.ID, AliasID: alias.ID, Name: domain}); err != nil {
			t.Fatalf("create domain: %v", err)
		}
		if seen {
			if err := sc.Run(ctx, db, func(tx *gorm.DB) error {
				return tx.Exec(`update domains set last_checked_at = now(), last_success_at = now() where name = ?`, domain).Error
			}); err != nil {
				t.Fatalf("stamp: %v", err)
			}
		}
	}
	project("a-healthy", 1, "a.example", true)
	project("b-waiting", 1, "b.example", false)
	project("c-healthy", 2, "c.example", true)
	project("d-no-nodes", 0, "d.example", true)

	slugs := func(order ProjectOrder, limit, offset int) []string {
		t.Helper()
		got, total, err := ListProjectsACL(ctx, db, sc, ACL{All: true}, "", order, limit, offset)
		if err != nil {
			t.Fatalf("list: %v", err)
		}
		if total != 4 {
			t.Fatalf("total = %d, want 4", total)
		}
		out := make([]string, 0, len(got))
		for _, p := range got {
			out = append(out, p.Slug)
		}
		return out
	}
	if got := fmt.Sprint(slugs(ProjectsBySlug, 50, 0)); got != "[a-healthy b-waiting c-healthy d-no-nodes]" {
		t.Errorf("by slug = %s", got)
	}
	if got := fmt.Sprint(slugs(ProjectsByAttention, 50, 0)); got != "[b-waiting d-no-nodes a-healthy c-healthy]" {
		t.Errorf("by attention = %s, want the waiting and the node-less project first", got)
	}
	// The page boundary falls inside the order, not inside one page's sort.
	if got := fmt.Sprint(slugs(ProjectsByAttention, 2, 2)); got != "[a-healthy c-healthy]" {
		t.Errorf("page two by attention = %s", got)
	}
}

// countStatements runs fn against a handle that counts every statement GORM
// sends, which is the only way to assert "one query" from outside: the number of
// rows a listing returns says nothing about how many round trips produced them.
func countStatements(t *testing.T, db *gorm.DB, fn func(*gorm.DB)) int {
	t.Helper()
	n := 0
	tx := db.Session(&gorm.Session{NewDB: true})
	for _, p := range []struct {
		register func(string, func(*gorm.DB)) error
	}{
		{tx.Callback().Query().After("*").Register},
		{tx.Callback().Raw().After("*").Register},
		{tx.Callback().Row().After("*").Register},
	} {
		if err := p.register("test:count", func(*gorm.DB) { n++ }); err != nil {
			t.Fatalf("register counting callback: %v", err)
		}
	}
	fn(tx)
	return n
}
