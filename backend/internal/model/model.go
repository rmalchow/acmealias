// Package model holds the GORM structs that map onto the schema created by the
// migrations in internal/store/migrations.
//
// The schema is owned by golang-migrate, never by GORM: AutoMigrate is not called
// anywhere in this tree (design D8). These structs are a query layer only. Keeping
// them in step with the migrations is the job of the two tests in internal/store —
// schema_golden_test.go and model_drift_test.go.
//
// ponytail: PostgreSQL inet/cidr columns are mapped as strings rather than as
// netip.Addr/netip.Prefix, which would need Scanner/Valuer wrappers. Callers parse
// with netip. Ceiling: no compile-time guarantee the string is a valid address;
// upgrade path is a small named type with Scan/Value if that ever bites.
package model

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"gorm.io/gorm"
)

// ID is the identifier type for every row in this schema (design P17). It is a
// UUIDv7: a 48-bit millisecond timestamp followed by randomness, so rows sort
// roughly by creation and index inserts stay at the right-hand edge, while the
// value discloses neither how many of a thing exist nor what the next one will be.
//
// NewID is the only way application code should mint one. The database has a
// uuidv7() default for rows created by SQL, but Go-side generation keeps the
// identifier known before the insert, which several callers rely on.
type ID = uuid.UUID

// NilID is the zero identifier. It is never a valid stored value.
var NilID ID

// NewID returns a fresh UUIDv7.
func NewID() ID {
	id, err := uuid.NewV7()
	if err != nil {
		// uuid.NewV7 fails only if crypto/rand fails, which is not a condition a
		// caller can do anything useful with.
		panic(fmt.Sprintf("model: generate identifier: %v", err))
	}
	return id
}

// ParseID parses the canonical text form, as it arrives in a URL path or a
// request body.
func ParseID(s string) (ID, error) { return uuid.Parse(s) }

// ensureID fills in an identifier that the caller left unset.
//
// This exists because of how GORM decides whether to send a column. A field it
// can recognize as empty — a zero int, a nil pointer — is omitted so the
// database default applies. An ID is a [16]byte array, which GORM sends as-is,
// so an unset identifier arrives as the all-zero UUID and the SECOND insert
// collides on the primary key. The failure is loud but its cause is not, so the
// remedy lives here rather than in every caller.
//
// The database still carries a uuidv7() default, for rows created by SQL that
// never passes through these structs.
func ensureID(id *ID) {
	if *id == NilID {
		*id = NewID()
	}
}

// BeforeCreate hooks mint an identifier for any row inserted without one. GORM
// calls them for every create path, including the raw ones tests use.
func (a *Account) BeforeCreate(*gorm.DB) error              { ensureID(&a.ID); return nil }
func (p *Project) BeforeCreate(*gorm.DB) error              { ensureID(&p.ID); return nil }
func (n *LBNode) BeforeCreate(*gorm.DB) error               { ensureID(&n.ID); return nil }
func (a *Alias) BeforeCreate(*gorm.DB) error                { ensureID(&a.ID); return nil }
func (d *Domain) BeforeCreate(*gorm.DB) error               { ensureID(&d.ID); return nil }
func (k *APIKey) BeforeCreate(*gorm.DB) error               { ensureID(&k.ID); return nil }
func (n *APIKeyNetwork) BeforeCreate(*gorm.DB) error        { ensureID(&n.ID); return nil }
func (c *Challenge) BeforeCreate(*gorm.DB) error            { ensureID(&c.ID); return nil }
func (e *AuditEntry) BeforeCreate(*gorm.DB) error           { ensureID(&e.ID); return nil }
func (i *ChallengeInteraction) BeforeCreate(*gorm.DB) error { ensureID(&i.ID); return nil }
func (u *User) BeforeCreate(*gorm.DB) error                 { ensureID(&u.ID); return nil }
func (r *Role) BeforeCreate(*gorm.DB) error                 { ensureID(&r.ID); return nil }
func (m *AccountMember) BeforeCreate(*gorm.DB) error        { ensureID(&m.ID); return nil }
func (g *RoleGrant) BeforeCreate(*gorm.DB) error            { ensureID(&g.ID); return nil }
func (g *APIKeyGrant) BeforeCreate(*gorm.DB) error          { ensureID(&g.ID); return nil }
func (r *StaffRead) BeforeCreate(*gorm.DB) error            { ensureID(&r.ID); return nil }
func (o *CertificateObservation) BeforeCreate(*gorm.DB) error {
	ensureID(&o.ID)
	return nil
}

// StringArray maps a PostgreSQL text[] column onto []string.
//
// ponytail: the GORM driver is pgx-backed but goes through database/sql, which has
// no array support of its own, so the two directions are delegated to pgx's own
// type map rather than to a second Postgres library.
type StringArray []string

var pgTypes = pgtype.NewMap()

func (a *StringArray) Scan(src any) error {
	if src == nil {
		*a = nil
		return nil
	}
	return pgTypes.SQLScanner((*[]string)(a)).Scan(src)
}

func (a StringArray) Value() (driver.Value, error) {
	// A nil slice encodes as an EMPTY array, not SQL NULL. Every text[] column in
	// this schema is `not null default '{}'`, so returning nil here would make an
	// unset field a NOT NULL violation at insert time — a 500 for the caller and a
	// bug that only shows up for the one code path that forgot to set the field.
	if a == nil {
		a = StringArray{}
	}
	buf, err := pgTypes.Encode(pgtype.TextArrayOID, pgtype.TextFormatCode, []string(a), nil)
	if err != nil {
		return nil, fmt.Errorf("encode text[]: %w", err)
	}
	return string(buf), nil
}

// Models lists every struct mapped onto a table, in dependency order. The drift
// test walks it, so a new model must be added here.
func Models() []any {
	return []any{
		&Account{}, &User{}, &Role{}, &AccountMember{}, &RoleGrant{}, &Invitation{},
		&Project{}, &LBNode{}, &Alias{}, &Domain{},
		&APIKey{}, &APIKeyGrant{}, &APIKeyNetwork{}, &Challenge{}, &Session{},
		&AuditEntry{}, &ChallengeInteraction{}, &ProjectDailyStat{},
		&CertificateObservation{}, &StaffRead{},
	}
}

// Account owns inventory and anchors every grant. There is one per customer, and
// one per user besides — see Kind. None is seeded: design C10 removed the single
// account the migration used to create.
//
// Nothing below an account may name it as the object of a grant: operations on the
// account itself are governed by membership, not by grants (design P14).
type Account struct {
	ID   ID `gorm:"primaryKey"`
	Slug string
	Name string
	// Kind is fixed at creation and the database refuses to change it (design
	// C1). A personal account is not a team account of one: it has no roles
	// and no members but its owner, and cannot be transferred, so the two are
	// different things rather than two states of one thing.
	Kind AccountKind
	// OwnerUserID is the one person an account answers to. It is not nullable
	// and not a membership: a member may be removed, an owner is what remains.
	// For a personal account it is also immutable — see C1.
	OwnerUserID ID `gorm:"column:owner_user_id"`
	// StaffSuspended is set by the operator of the service (design C6), and
	// it is the one reason a team account stops working. store.Usable is the
	// only place it is read as a rule.
	StaffSuspended bool
	CreatedAt      time.Time
}

// AccountKind is the personal/team distinction of design C1. It is a string
// rather than an integer so that the column reads as itself in a query somebody
// runs at 3am, and so that an unknown value is a check-constraint violation
// rather than a silently wrong account.
type AccountKind string

const (
	// AccountKindPersonal is a user's own workspace. There is no route
	// that creates one — a user has one because they are a user.
	AccountKindPersonal AccountKind = "personal"
	// AccountKindTeam is an account that may hold other members and be
	// transferred.
	AccountKindTeam AccountKind = "team"
)

func (Account) TableName() string { return "accounts" }

// User is a person, globally (design P18). They exist before belonging to any
// account, may belong to several, and outlive the deletion of any of them —
// which is why this table has no account_id and no policy. What confines a
// listing of people is account_members, which has both.
//
// Subject is the identity provider's stable identifier for them, not their email
// address: an address changes and is reused, a subject does not.
type User struct {
	ID          ID `gorm:"primaryKey"`
	Subject     string
	Email       *string
	DisplayName string `gorm:"column:display_name"`
	CreatedAt   time.Time
	// LastSignedInAt is the person's latest sign-in to the CUSTOMER console
	// (staff-activity D7). Nil for anybody who has not signed in since the
	// column was added. A staff-surface sign-in does not touch it.
	LastSignedInAt *time.Time `gorm:"column:last_signed_in_at"`
}

func (User) TableName() string { return "users" }

// Role is a named set of grants inside one account. Roles are rows rather than
// four constants in Go, which is the whole point of the change: what a customer
// needs their operators to be able to do is not a thing this codebase can
// enumerate in advance.
type Role struct {
	ID          ID `gorm:"primaryKey"`
	AccountID   ID `gorm:"column:account_id"`
	Name        string
	Description string
	// Unrestricted marks the account's fixed role: every action on every object
	// of that account. It is a flag rather than a set of grants so that it
	// cannot be edited away one row at a time, and so "there is always a way
	// back into an account" holds without depending on which rows survive.
	Unrestricted bool
	CreatedAt    time.Time

	Grants []RoleGrant `gorm:"foreignKey:RoleID"`
}

func (Role) TableName() string { return "roles" }

// AccountMember binds a user to a role in an account. A person holds roles
// through membership; roles held in one account confer nothing in another.
//
// A person may hold SEVERAL memberships of one account, one per role — the
// unique key is (account_id, user_id, role_id), not (account_id, user_id).
type AccountMember struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	UserID    ID `gorm:"column:user_id"`
	// RoleID is NULLABLE, and a null one is not a broken row.
	//
	// It is what somebody who accepted an invitation holds until an
	// administrator gives them a role (account-invitations V6). An invitation
	// offers membership and names no role, so "in the account" and "allowed to
	// do things in the account" became two steps, and this is the state between
	// them.
	//
	// SUCH A MEMBER AUTHORISES NOTHING, and the way that is true matters: they
	// have an EMPTY GRANT SET, not a skipped check. Every path deriving
	// authority from a membership must reach "no grants" rather than "no
	// membership" — the two produce identical results in any test that only
	// counts rows, and opposite results the day somebody writes `if role ==
	// nil { continue }` one layer too high.
	//
	// The database keeps the rest honest. The foreign key is composite —
	// (role_id, account_id) references roles (id, account_id), which is what
	// stops a membership naming another account's role — and MATCH SIMPLE skips
	// it when role_id is null, so the pair is either both present and checked or
	// absent. And because nulls are distinct in a unique key, the three-column
	// unique constraint stops constraining anything here; a partial unique index
	// over (account_id, user_id) where role_id is null does that job instead.
	RoleID    *ID `gorm:"column:role_id"`
	CreatedAt time.Time

	User *User `gorm:"foreignKey:UserID"`
	Role *Role `gorm:"foreignKey:RoleID"`
}

func (AccountMember) TableName() string { return "account_members" }

// Invitation is an offer of membership in one account, addressed to an EMAIL
// ADDRESS rather than to a user — because when somebody types `alice@corp.com`
// the service knows nothing about Alice: not whether she has a user, not whether
// she will sign in with that address, not whether she is even the person who
// reads the mail. Everything difficult about invitations comes from that gap
// (account-invitations V1).
//
// It names NO ROLE. Accepting makes the invitee a member holding nothing, and
// somebody assigns a role afterwards — see AccountMember.RoleID. An earlier
// design put a role here and needed a whole mechanism for what happens when that
// role is deleted during the fourteen days an invitation is alive; there is no
// such mechanism now because there is no such column.
type Invitation struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	// Email is stored NORMALIZED — lower-cased and trimmed — and compared in
	// that form. RFC 5321 permits a case-sensitive local part and essentially no
	// mail system implements one, so treating `Alice@corp.com` and
	// `alice@corp.com` as two people would produce two invitations and one
	// confused customer.
	Email string
	// TokenHash is the only stored form of the token. Never the token itself:
	// a datastore read must not yield a usable credential, which is the same
	// rule APIKey.SecretHash follows and for the same reason.
	TokenHash []byte `gorm:"column:token_hash"`
	InvitedBy ID     `gorm:"column:invited_by"`
	CreatedAt time.Time
	ExpiresAt time.Time `gorm:"column:expires_at"`
	// LastSentAt is when a message was last put on the wire for this
	// invitation. It equals CreatedAt until somebody re-sends.
	//
	// Stored rather than derived from ExpiresAt — which also moves on a re-send
	// — because it is what the re-send rate limit reads, and a limit computed
	// as "ExpiresAt minus the lifetime constant" would quietly change meaning
	// the day the lifetime changes.
	LastSentAt time.Time `gorm:"column:last_sent_at"`

	// Three nullable timestamps rather than a status column, because each
	// records WHEN as well as WHICH and the audit trail wants both.
	//
	// There is no `expired_at`, deliberately: expiry is ExpiresAt being in the
	// past, evaluated whenever the row is read, so an invitation is dead the
	// moment it is dead rather than when a sweep last ran.
	//
	// DeclinedAt is a distinct state from an expiry and not a nicety. To the
	// account watching a pending invitation, fourteen days of silence and a
	// refusal look identical and mean opposite things: never saw it (re-send, or
	// telephone) versus saw it and said no (re-sending is a nuisance aimed at
	// somebody who already answered).
	RevokedAt  *time.Time `gorm:"column:revoked_at"`
	DeclinedAt *time.Time `gorm:"column:declined_at"`
	AcceptedAt *time.Time `gorm:"column:accepted_at"`
	AcceptedBy *ID        `gorm:"column:accepted_by"`

	// ExpiryRecordedAt is NOT a fourth state, and the paragraph above still
	// holds: there is no `expired_at`, and expiry is ExpiresAt being in the past
	// evaluated whenever the row is read. Nothing here decides whether an
	// invitation is usable — store.usableInvitation compares ExpiresAt to now
	// and never consults this.
	//
	// What it records is whether the `invitation.expire` AUDIT ENTRY has been
	// written for this row, which is a fact about our bookkeeping rather than
	// about the invitation. The sweep needs it for the same reason
	// APIKey.DisabledAt serves apikey.expire: "expired and not yet accounted
	// for" cannot be derived from ExpiresAt alone, so without a mark every pass
	// would write the entry again for every invitation that ever lapsed.
	ExpiryRecordedAt *time.Time `gorm:"column:expiry_recorded_at"`
}

func (Invitation) TableName() string { return "invitations" }

// RoleGrant is one grant held by a role. A null ObjectID is the wildcard
// identifier; the database enforces the same rule, so a row that disagrees
// cannot be stored.
type RoleGrant struct {
	ID          ID     `gorm:"primaryKey"`
	RoleID      ID     `gorm:"column:role_id"`
	AccountID   ID     `gorm:"column:account_id"`
	ObjectType  string `gorm:"column:object_type"`
	ObjectID    *ID    `gorm:"column:object_id"`
	Action      string
	Inheritable bool
	CreatedAt   time.Time
}

func (RoleGrant) TableName() string { return "role_grants" }

// APIKeyGrant is one grant held by an API key. Same shape as RoleGrant, in its
// own table: the two subjects have different lifecycles, different write paths
// and different audit vocabulary, and one table would need a check constraint
// saying exactly one owner is set — the same complexity somewhere less obvious.
type APIKeyGrant struct {
	ID          ID     `gorm:"primaryKey"`
	APIKeyID    ID     `gorm:"column:api_key_id"`
	AccountID   ID     `gorm:"column:account_id"`
	ObjectType  string `gorm:"column:object_type"`
	ObjectID    *ID    `gorm:"column:object_id"`
	Action      string
	Inheritable bool
	CreatedAt   time.Time
}

func (APIKeyGrant) TableName() string { return "api_key_grants" }

// ProjectDailyStat is one project's inventory size on one day: the only thing in
// the reporting capability that is stored rather than aggregated on read, because
// inventory rows carry no deletion record and yesterday's size cannot be
// reconstructed from today's tables. See the migration for the full reasoning.
//
// The row is a level, not an increment, which is what makes writing it twice in a
// day harmless — see reporting.Snapshot.
type ProjectDailyStat struct {
	ProjectID   ID        `gorm:"primaryKey;column:project_id"`
	Day         time.Time `gorm:"primaryKey;column:day;type:date"`
	ProjectSlug string    `gorm:"column:project_slug"`
	AliasCount  int       `gorm:"column:alias_count"`
	DomainCount int       `gorm:"column:domain_count"`
}

func (ProjectDailyStat) TableName() string { return "project_daily_stats" }

// Project is the whole of the inventory below an account: the nodes whose
// addresses the DNS plan publishes, the domains, their aliases, and the keys
// whose grants name it. It used to be a folder holding load balancers, and the
// load balancer used to be all of the above; the two are one object now, keeping
// the project's NAME and the load balancer's CONTENTS (change
// collapse-project-and-loadbalancer, design L1).
//
// The name is the one we get to define. "Load balancer" named a piece of the
// customer's infrastructure and was the wrong word for anyone running a single
// host, a CDN origin or an appliance.
type Project struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	Slug      string
	Name      string
	CreatedAt time.Time

	Nodes   []LBNode `gorm:"foreignKey:ProjectID"`
	Domains []Domain `gorm:"foreignKey:ProjectID"`
}

func (Project) TableName() string { return "projects" }

type LBNode struct {
	ID        ID      `gorm:"primaryKey"`
	AccountID ID      `gorm:"column:account_id"`
	ProjectID ID      `gorm:"column:project_id"`
	Label     string  // 'a' / 'b'
	IPv4      *string `gorm:"column:ipv4;type:inet"`
	IPv6      *string `gorm:"column:ipv6;type:inet"`
}

func (LBNode) TableName() string { return "lb_nodes" }

// Alias is one challenge name, owned by exactly one project. Several domains
// (typically example.com and *.example.com) share one alias.
type Alias struct {
	ID            ID     `gorm:"primaryKey"`
	AccountID     ID     `gorm:"column:account_id"`
	ProjectID     ID     `gorm:"column:project_id"`
	ChallengeFQDN string `gorm:"column:challenge_fqdn"`
	Label         string
	CreatedAt     time.Time

	Project *Project `gorm:"foreignKey:ProjectID"`
	Domains []Domain `gorm:"foreignKey:AliasID"`
}

func (Alias) TableName() string { return "aliases" }

type Domain struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	ProjectID ID `gorm:"column:project_id"`
	AliasID   ID `gorm:"column:alias_id"`
	Name      string
	CreatedAt time.Time

	// Activation state, and nothing else derives from anything else (design
	// domain-activation A1). Active is LastSuccessAt != nil; the check cadence
	// is nil -> minutes, set -> daily; "broken since" is time.Since of it. There
	// is deliberately no boolean and no failure counter beside these: either
	// would be a second source of truth for one fact, and the first bug is the
	// row where the two disagree.
	LastCheckedAt *time.Time `gorm:"column:last_checked_at"`
	LastSuccessAt *time.Time `gorm:"column:last_success_at"`

	// Whether this service performs periodic TLS observations of this domain
	// (change domain-diagnostics, design G6). Opt-in, defaulted false in the
	// database: nothing is connected to until somebody switches it on.
	ObserveTLS bool `gorm:"column:observe_tls"`
	// The concrete hostname presented as the TLS server name for a WILDCARD
	// domain, which is not itself a name a TLS client can ask for (G8).
	//
	// A pointer rather than a string, deliberately: "no hostname was ever set"
	// and "the hostname is the empty string" are different states, and only the
	// first is one anything should be able to write. Turning the switch off
	// leaves it alone, so somebody who turns it back on gets their hostname back
	// rather than being asked again.
	TLSTestHost *string `gorm:"column:tls_test_host"`

	Alias *Alias `gorm:"foreignKey:AliasID"`
}

func (Domain) TableName() string { return "domains" }

// CertificateObservation is one TLS handshake this service attempted against one
// node address of one domain, successful or not (change domain-diagnostics,
// design G6, G11).
//
// A FAILED HANDSHAKE IS A ROW. "There is no certificate here" and "we could not
// look" are different sentences with different audiences, and a gap in the table
// is indistinguishable from a scheduler that did not run — so Outcome is always
// set and everything read off a certificate is a pointer.
//
// The grain is (domain, node, family) and not (domain): a node reached over v4
// and over v6 goes through different transit and different firewalls, and a
// certificate renewed on one listener and not the other is invisible to a
// dual-stack visitor.
type CertificateObservation struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	ProjectID ID `gorm:"column:project_id"`
	DomainID  ID `gorm:"column:domain_id"`
	NodeID    ID `gorm:"column:node_id"`

	// Family is "A" or "AAAA"; Address is what was dialled and ServerName is
	// what was sent as SNI. Two fields and not one, because dialling the name
	// would observe whatever the customer's DNS points at today, which is
	// precisely what this check is not asking (G6).
	Family     string `gorm:"column:family"`
	Address    string `gorm:"column:address;type:inet"`
	ServerName string `gorm:"column:server_name"`

	ObservedAt time.Time `gorm:"column:observed_at"`

	// Outcome is certobserve's classification of what happened — one of
	// "observed", "refused", "timed-out", "rejected", "unreadable". The
	// vocabulary is defined in internal/certobserve beside the code that
	// produces it, and constrained by a check on the column, so a sixth value
	// cannot be written without both halves being changed together.
	Outcome string `gorm:"column:outcome"`
	// FailureDetail is the underlying error text, kept for the log and not for
	// the customer.
	FailureDetail *string `gorm:"column:failure_detail"`

	// Everything below is read off the certificate and is nil unless Outcome is
	// "observed".
	NotBefore *time.Time  `gorm:"column:not_before"`
	NotAfter  *time.Time  `gorm:"column:not_after"`
	Issuer    *string     `gorm:"column:issuer"`
	Serial    *string     `gorm:"column:serial"`
	SANs      StringArray `gorm:"column:sans;type:text[]"`
	// Recorded rather than derived at read time: both are facts about the
	// exchange — the chain that was presented, judged against the pool we held
	// then. Recomputing later would need the certificate, which is not stored,
	// and would silently rewrite history when a root is added or removed.
	CoversServerName *bool `gorm:"column:covers_server_name"`
	ChainTrusted     *bool `gorm:"column:chain_trusted"`
}

func (CertificateObservation) TableName() string { return "certificate_observations" }

// The two kinds of API key (design K1). They are a SHAPE over the grant model
// and never a second way of deciding what a caller may do: both resolve to
// grants in authz.SubjectFromKey, before the predicate compiler sees them.
const (
	// APIKeyKindProject is bound to one project by a real foreign key and
	// answers that project's challenges. It dies with the project.
	APIKeyKindProject = "project"
	// APIKeyKindSystem holds a role, and is otherwise a member of the account
	// that happens not to be a person. It outlives every project.
	APIKeyKindSystem = "system"
)

// APIKey stores only the SHA-256 digest of the secret; the secret itself is shown
// once at creation and never persisted (design D3).
type APIKey struct {
	ID        ID `gorm:"primaryKey"`
	AccountID ID `gorm:"column:account_id"`
	// Kind is APIKeyKindProject or APIKeyKindSystem, constrained by the
	// database. There was one kind — the expert one, a subject holding grants
	// — and it left the common case to be assembled by hand out of the grant
	// grammar.
	Kind string
	// ProjectID is set exactly for a project key, and it is a REAL foreign key
	// with ON DELETE CASCADE, which a grant cannot have: an object_id is
	// polymorphic across nine tables, so it declares no reference and nothing
	// deletes a grant when the object it names goes (design K2).
	ProjectID *ID `gorm:"column:project_id"`
	// RoleID is the role a system key holds. NOT cascading: deleting a role a
	// key holds is refused, matching account-invitations V6.
	//
	// It is nullable for one reason, and the reason is historical rather than a
	// shape anybody may create: every key that existed before this became two
	// kinds is a system key holding its own grants, and inventing a role for
	// each of them at migration time is a decision nobody asked for. New system
	// keys must name one.
	RoleID *ID `gorm:"column:role_id"`
	// RestrictToProjectNodes is a SWITCH, not a list (design K3). On means
	// "only from this project's nodes", resolved from lb_nodes when a request
	// arrives — so adding a node changes what the key permits with no further
	// action, and there is nothing that can go stale.
	RestrictToProjectNodes bool `gorm:"column:restrict_to_project_nodes"`
	// The most recent address-refusal, so somebody behind NAT finds out in one
	// attempt instead of by reasoning (design K5). The refusal on the wire
	// stays the single opaque 401 design D3 requires, so this is where the
	// answer lives. Best-effort, like LastUsedAt.
	LastRefusedIP *string    `gorm:"column:last_refused_ip;type:inet"`
	LastRefusedAt *time.Time `gorm:"column:last_refused_at"`

	Identifier    string // 'k_7f3a91c4', non-secret
	SecretHash    []byte `gorm:"column:secret_hash"`
	DisplayPrefix string
	Note          string
	CreatedAt     time.Time
	ExpiresAt     *time.Time
	LastUsedAt    *time.Time
	DisabledAt    *time.Time

	Networks []APIKeyNetwork `gorm:"foreignKey:APIKeyID"`
	// Grants are preloaded with the key on the authentication path, so the
	// challenge handler adds no query to check a permission (constraint 2).
	//
	// A PROJECT key has none: its authority is synthesized from ProjectID, which
	// is what stops this change adding new polymorphic grants that nothing would
	// ever delete. A system key holding a role has none either. Rows here are
	// the legacy shape.
	Grants []APIKeyGrant `gorm:"foreignKey:APIKeyID"`
	// Role rides along on the authentication path for the same reason Grants
	// does: resolving a system key's authority must add no query the challenge
	// handler pays for.
	Role *Role `gorm:"foreignKey:RoleID"`
}

func (APIKey) TableName() string { return "api_keys" }

// APIKeyNetwork is one CIDR block a key is pinned to. No rows means unrestricted.
type APIKeyNetwork struct {
	ID       ID     `gorm:"primaryKey"`
	APIKeyID ID     `gorm:"column:api_key_id"`
	CIDR     string `gorm:"column:cidr;type:cidr"`
}

func (APIKeyNetwork) TableName() string { return "api_key_networks" }

// ChallengeInteraction is one publication seen through to its end: who published
// it and from where, whether the CA ever queried it, and when it was withdrawn.
//
// Deliberately free of foreign keys to aliases and domains, and carrying their
// labels as text — a history that disappears when a domain is deleted cannot
// answer the question it exists for. See the migration for the full reasoning.
type ChallengeInteraction struct {
	ID             ID          `gorm:"primaryKey"`
	ProjectID      *ID         `gorm:"column:project_id"`
	AliasID        *ID         `gorm:"column:alias_id"`
	AliasLabel     string      `gorm:"column:alias_label"`
	ChallengeFQDN  string      `gorm:"column:challenge_fqdn"`
	DomainNames    StringArray `gorm:"column:domain_names;type:text[]"`
	KeyID          *string     `gorm:"column:key_id"`
	ClientIP       *string     `gorm:"column:client_ip;type:inet"`
	FQDNForm       string      `gorm:"column:fqdn_form"`
	ValueDigest    string      `gorm:"column:value_digest"`
	PublishedAt    time.Time   `gorm:"column:published_at"`
	WithdrawnAt    *time.Time  `gorm:"column:withdrawn_at"`
	Abandoned      bool        `gorm:"column:abandoned"`
	FirstQueriedAt *time.Time  `gorm:"column:first_queried_at"`
	LastQueriedAt  *time.Time  `gorm:"column:last_queried_at"`
	QueryCount     int64       `gorm:"column:query_count"`
}

func (ChallengeInteraction) TableName() string { return "challenge_interactions" }

// Challenge is one TXT value published at an alias. PublishedBy holds the key
// identifier as text, deliberately not a foreign key (design D6).
type Challenge struct {
	ID          ID `gorm:"primaryKey"`
	AliasID     ID `gorm:"column:alias_id"`
	Value       string
	PublishedBy *string
	CreatedAt   time.Time
	ExpiresAt   time.Time

	Alias *Alias `gorm:"foreignKey:AliasID"`
}

func (Challenge) TableName() string { return "challenges" }

// Session is server-side console state referenced by an opaque cookie value. It
// holds no provider tokens; Groups is the claim as seen at sign-in.
type Session struct {
	ID          string `gorm:"primaryKey"`
	Subject     string
	DisplayName string
	Groups      StringArray `gorm:"type:text[]"`
	// SelectedAccountID is the account this session is acting in (design P19).
	// Nil means none is selected, which is a normal state and not an error: a
	// person who belongs to nothing, or one who belongs to several and has not
	// yet chosen. A session may switch mid-life without re-authenticating.
	SelectedAccountID *ID `gorm:"column:selected_account_id"`
	CreatedAt         time.Time
	LastSeenAt        time.Time
	ExpiresAt         time.Time
	RevokedAt         *time.Time
	// LogoutHint is the ID token, held for one call and no other purpose:
	// the identity provider refuses a logout carrying a post_logout_redirect_uri
	// without an `id_token_hint`, and names OIDC certification as the reason.
	// `client_id` is not accepted in its place, so a sign-out that lands the
	// person anywhere we chose cannot be built without this.
	//
	// It is deliberately NOT the thing design D10 refuses to store. An ID token
	// is an audience-restricted assertion that a subject authenticated; it buys
	// no access at the provider and cannot be exchanged for anything, which an
	// access or refresh token can. It is cleared on use (store.TakeLogoutHint),
	// so a session that has signed out holds nothing, and it is never
	// serialized into any response.
	LogoutHint *string `gorm:"column:logout_hint"`
	// Plane is which surface minted the session: PlaneConsole or PlaneStaff
	// (staff-activity D3). A session is accepted only by its own plane, so a
	// staff session cannot call /api/v1 and a console session cannot call
	// /api/admin, even with a cookie value copied by hand.
	Plane string `gorm:"column:plane;default:console"`
}

// The two planes a session can belong to; the column's check constraint is the
// other half of this list.
const (
	PlaneConsole = "console"
	PlaneStaff   = "staff"
)

func (Session) TableName() string { return "sessions" }

// StaffRead is one staff data request (staff-activity D8): who looked, at which
// view, with which parameters, about which account or person, and how many rows
// came back. Append-only, like AuditEntry, and deliberately NOT an audit entry:
// it is not a change and belongs to no account.
type StaffRead struct {
	ID              ID `gorm:"primaryKey"`
	OccurredAt      time.Time
	ActorSubject    string
	ActorName       string
	ActorGroups     StringArray     `gorm:"type:text[]"`
	View            string          `gorm:"column:view"`
	Params          json.RawMessage `gorm:"type:jsonb"`
	TargetAccountID *ID             `gorm:"column:target_account_id"`
	TargetUserID    *ID             `gorm:"column:target_user_id"`
	ResultCount     int             `gorm:"column:result_count"`
	RequestID       *string         `gorm:"column:request_id"`
}

func (StaffRead) TableName() string { return "staff_reads" }

// AuditEntry is append-only. ObjectLabel and ProjectID are denormalized on purpose
// so an entry stays readable after the object it describes is deleted.
type AuditEntry struct {
	ID           ID  `gorm:"primaryKey"`
	AccountID    *ID `gorm:"column:account_id"`
	OccurredAt   time.Time
	ActorSubject *string
	ActorName    *string
	ActorGroups  StringArray `gorm:"type:text[]"`
	ActorRoles   StringArray `gorm:"type:text[]"`
	ActorSource  string      // 'console' | 'cli' | 'system'
	RequestID    *string
	ClientIP     *string `gorm:"column:client_ip;type:inet"`
	Action       string
	ObjectType   string
	ObjectID     *ID
	ObjectLabel  string
	ProjectID    *ID
	Before       json.RawMessage `gorm:"type:jsonb"`
	After        json.RawMessage `gorm:"type:jsonb"`
}

func (AuditEntry) TableName() string { return "audit_entries" }
