// Package inventory is the service layer over internal/store: projects, their
// nodes, domains and aliases, plus what each domain expects to be published in
// somebody else's zone (design D4, and change domain-diagnostics G2, which
// replaced the project-wide DNS plan with that per-domain expectation).
//
// Everything here is a plain function taking the *gorm.DB the caller already
// holds — the HTTP handlers and the CLI both call these directly, so the
// validation rules cannot diverge between them.
package inventory

import (
	"context"
	"errors"
	"fmt"
	"net/netip"

	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/authz"
	"git.rand0m.me/share/picoalias/backend/internal/dnsname"
	"git.rand0m.me/share/picoalias/backend/internal/model"
	"git.rand0m.me/share/picoalias/backend/internal/store"
)

// ErrInvalid classifies every validation rejection. It is deliberately the
// same sentinel dnsname uses, so one errors.Is in the HTTP error handler
// covers both layers.
var ErrInvalid = dnsname.ErrInvalid

// ErrConflict is a uniqueness or ownership clash: a domain that already
// exists, an alias label already taken, or a challenge name owned by another
// project. The message always names the existing owner.
var ErrConflict = errors.New("inventory: conflict")

// ErrNotEmpty is the refusal to delete a parent that still has children
// (spec "Non-empty parent is not deleted").
var ErrNotEmpty = errors.New("inventory: not empty")

// CreateProject creates a project. The slug is validated as a DNS label —
// lowercase letters, digits and hyphens — because it is what appears in URLs,
// CLI arguments and log lines.
func CreateProject(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, slug, name string) (*model.Project, error) {
	// Membership, not a grant (design P14): a project sits at the top of the
	// containment tree, so a grant permitting its creation would have to name
	// the account, and an account is deliberately not an object a grant can
	// name.
	if err := requireUnrestricted(subj, "creating a project"); err != nil {
		return nil, err
	}
	if err := dnsname.ValidateLabel(slug); err != nil {
		return nil, fmt.Errorf("project slug: %w", err)
	}
	if name == "" {
		return nil, fmt.Errorf("%w: project name is empty", ErrInvalid)
	}
	p := &model.Project{Slug: slug, Name: name}
	if err := store.CreateProject(ctx, db, sc, p); err != nil {
		return nil, err
	}
	return p, nil
}

// ListProjects returns the account's projects, each with what is in it.
func ListProjects(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject) ([]store.ProjectListing, error) {
	ps, _, err := ListProjectsPage(ctx, db, sc, subj, "", store.ProjectsBySlug, 1000, 0)
	return ps, err
}

// ListProjectsPage is ListProjects with the console's filter and paging. The
// count it returns is the number of projects MATCHING the filter, not the
// number on the page and not the number in the table — that is what a pager
// has to show to be honest about how much is behind it.
// The listing is ACL-gated in the QUERY (design P13): the caller's grants are
// compiled into a predicate that is part of the WHERE clause, so a project they
// may not see is never returned by the database rather than filtered out
// afterwards.
//
// No permission check precedes it. A subject holding no grant compiles to a
// predicate matching nothing and gets an empty page — which is the right answer
// and is not the same as a refusal: "you may see none of these" and "you may not
// ask" are different, and only the first is true of a listing.
//
// The count runs the same predicate as the page. A total counting rows the
// caller cannot see would leak the existence of invisible objects through a
// number, undoing what returning none of them was protecting.
func ListProjectsPage(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, query string, order store.ProjectOrder, limit, offset int) ([]store.ProjectListing, int64, error) {
	return store.ListProjectsACL(ctx, db, sc, acl(subj, authz.ActionViewInventory, authz.TypeProject), query, order, limit, offset)
}

// DeleteProject refuses a project that still holds domains or aliases. Nodes
// cascade with the project, so they do not block it.
//
// Deleting is governed by MEMBERSHIP rather than by a grant, exactly as creating
// is (design P14), and that survived the collapse deliberately: a project is
// still the top of the containment tree inside an account, so a grant permitting
// its deletion would have to name the account. What changed is that the object
// being deleted now has contents, which is why the emptiness checks below moved
// here from the load balancer.
func DeleteProject(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, id model.ID) error {
	if err := requireUnrestricted(subj, "deleting a project"); err != nil {
		return err
	}
	p, err := store.GetProject(ctx, db, sc, id)
	if err != nil {
		return err
	}
	domains, err := store.ListDomainsForProject(ctx, db, sc, id)
	if err != nil {
		return err
	}
	if len(domains) > 0 {
		return fmt.Errorf("%w: project %q still has %d domain(s), delete them first", ErrNotEmpty, p.Slug, len(domains))
	}
	aliases, err := store.ListAliasesForProject(ctx, db, sc, id)
	if err != nil {
		return err
	}
	if len(aliases) > 0 {
		return fmt.Errorf("%w: project %q still has %d alias(es)", ErrNotEmpty, p.Slug, len(aliases))
	}
	// ponytail: check-then-delete races with a concurrent domain creation; the
	// ON DELETE RESTRICT foreign key is the backstop that makes the race a
	// failed delete rather than an orphaned domain.
	return store.DeleteProject(ctx, db, sc, id)
}

// AddNode adds a node to a project. ipv4 and ipv6 are optional strings, but
// a node with neither would answer for nothing and is
// refused. Addresses are stored canonicalized.
func AddNode(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, projectID model.ID, label, ipv4, ipv6 string) (*model.LBNode, error) {
	if err := dnsname.ValidateLabel(label); err != nil {
		return nil, fmt.Errorf("node label: %w", err)
	}
	v4, v6, err := parseAddrs(ipv4, ipv6)
	if err != nil {
		return nil, err
	}
	parent, err := store.GetProject(ctx, db, sc, projectID)
	if err != nil {
		return nil, err
	}
	if err := authorize(subj, authz.ActionInventoryWrite, authz.ObjectOf(parent)); err != nil {
		return nil, err
	}
	n := &model.LBNode{ProjectID: projectID, Label: label, IPv4: v4, IPv6: v6}
	if err := store.CreateLBNode(ctx, db, sc, n); err != nil {
		return nil, err
	}
	return n, nil
}

// UpdateNodeAddresses replaces a node's addresses (the renumbering case).
func UpdateNodeAddresses(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, nodeID model.ID, ipv4, ipv6 string) (*model.LBNode, error) {
	v4, v6, err := parseAddrs(ipv4, ipv6)
	if err != nil {
		return nil, err
	}
	// Scoped read, not a bare First: the node has to be one of this account's
	// before anything is decided about it, and the unscoped version reached any
	// node in the deployment by identifier alone.
	n, err := store.GetLBNode(ctx, db, sc, nodeID)
	if err != nil {
		return nil, err
	}
	if err := authorize(subj, authz.ActionInventoryWrite, authz.ObjectOf(n)); err != nil {
		return nil, err
	}
	n.IPv4, n.IPv6 = v4, v6
	if err := store.UpdateLBNode(ctx, db, sc, n); err != nil {
		return nil, err
	}
	return n, nil
}

// DeleteNode removes a node.
func DeleteNode(ctx context.Context, db *gorm.DB, sc store.Scope, subj authz.Subject, nodeID model.ID) error {
	n, err := store.GetLBNode(ctx, db, sc, nodeID)
	if err != nil {
		return err
	}
	if err := authorize(subj, authz.ActionInventoryWrite, authz.ObjectOf(n)); err != nil {
		return err
	}
	return store.DeleteLBNode(ctx, db, sc, nodeID)
}

// parseAddrs validates the two optional address strings, insisting that each
// is of the family its column stands for — an IPv6 address quietly stored in
// ipv4 would emit an A record with a v6 value.
func parseAddrs(ipv4, ipv6 string) (*string, *string, error) {
	var v4, v6 *string
	if ipv4 != "" {
		a, err := netip.ParseAddr(ipv4)
		if err != nil || !a.Is4() {
			return nil, nil, fmt.Errorf("%w: %q is not an IPv4 address", ErrInvalid, ipv4)
		}
		s := a.String()
		v4 = &s
	}
	if ipv6 != "" {
		a, err := netip.ParseAddr(ipv6)
		if err != nil || !a.Is6() || a.Is4In6() {
			return nil, nil, fmt.Errorf("%w: %q is not an IPv6 address", ErrInvalid, ipv6)
		}
		s := a.String()
		v6 = &s
	}
	if v4 == nil && v6 == nil {
		return nil, nil, fmt.Errorf("%w: a node needs at least one address", ErrInvalid)
	}
	return v4, v6, nil
}
