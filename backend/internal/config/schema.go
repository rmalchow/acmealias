package config

// The configuration schema (design G7): what a configuration FILE looks like,
// and which PICOALIAS_* variable reaches which path inside it (G5).
//
// This is a second struct rather than a reshaped Config, deliberately. Config
// is the RUNTIME type: flat, named after what each setting does, passed by
// value into a dozen packages, and rendered by LogValue into the
// effective-configuration endpoint the console reads. Nesting Config itself
// would move every one of those call sites and change a published response
// shape — for nothing, because G7 is a statement about the file, and the file
// is what fileConfig describes. The two meet in one place, toConfig, and that
// place is the only thing a future rename has to touch.
//
// The grouping in design G7 names the eight blocks and the settings whose home
// was in doubt. The remaining settings were placed in the block they belong to
// by subject: the SOA fields and the CAA issuers are zone content, the sweep
// and the retention window are about challenge rows, migrate-on-start is about
// the database, the shutdown grace bounds the listeners' drain, and the role
// groups and session lifetimes sit with the identity provider that produces
// them (they are design D10's group in Config already).

import (
	"reflect"
	"strings"
	"time"
)

type fileConfig struct {
	Zone        zoneBlock        `koanf:"zone"`
	Listeners   listenersBlock   `koanf:"listeners"`
	Database    databaseBlock    `koanf:"database"`
	OIDC        oidcBlock        `koanf:"oidc"`
	Staff       staffBlock       `koanf:"staff"`
	Challenge   challengeBlock   `koanf:"challenge"`
	Observation observationBlock `koanf:"observation"`
	Limits      limitsBlock      `koanf:"limits"`
	Mail        mailBlock        `koanf:"mail"`
	Log         logBlock         `koanf:"log"`
}

// zoneBlock is everything about the zone this service is authoritative for:
// its name, the SOA it answers with, the nameservers and CAA issuers it
// publishes, and how often the in-memory view of it reloads.
type zoneBlock struct {
	Name                string        `koanf:"name"`
	SOAPrimaryNS        string        `koanf:"soa_primary_ns"`
	SOAHostmaster       string        `koanf:"soa_hostmaster"`
	SOASerial           uint32        `koanf:"soa_serial"`
	SOARefresh          time.Duration `koanf:"soa_refresh"`
	SOARetry            time.Duration `koanf:"soa_retry"`
	SOAExpire           time.Duration `koanf:"soa_expire"`
	SOAMinimum          time.Duration `koanf:"soa_minimum"`
	NSNames             []string      `koanf:"ns_names"`
	CAAIssuers          []string      `koanf:"caa_issuers"`
	ViewRefreshInterval time.Duration `koanf:"view_refresh_interval"`
}

func (zoneBlock) Defaults() map[string]any {
	return map[string]any{
		"soa_serial":            uint32(1),
		"soa_refresh":           time.Hour,
		"soa_retry":             15 * time.Minute,
		"soa_expire":            7 * 24 * time.Hour,
		"soa_minimum":           30 * time.Second,
		"view_refresh_interval": 30 * time.Second,
	}
}

type listenersBlock struct {
	DNS  string `koanf:"dns"`
	HTTP string `koanf:"http"`

	// ShutdownGrace bounds how long in-flight work gets to finish before a
	// forced exit. It lives with the listeners because what it actually
	// bounds is their drain.
	ShutdownGrace time.Duration `koanf:"shutdown_grace"`
}

func (listenersBlock) Defaults() map[string]any {
	return map[string]any{
		"dns":            ":53",
		"http":           ":8080",
		"shutdown_grace": 15 * time.Second,
	}
}

type databaseBlock struct {
	URL string `koanf:"url"`

	// Role and Password are read by the deployment's bootstrap, not by this
	// binary: development/postgres-init creates the unprivileged application
	// role from PICOALIAS_DB_ROLE and PICOALIAS_DB_PASSWORD, and the binary only ever
	// sees the assembled URL. They are in the schema because G7 puts them
	// there and because a configuration file that shows half the database
	// settings is a file an operator has to leave to check the other half.
	// They are deliberately NOT carried into Config: binding them would be a
	// new setting, and the proposal adds none.
	Role     string `koanf:"role"`
	Password string `koanf:"password"`

	MigrateOnStart bool `koanf:"migrate_on_start"`
}

func (databaseBlock) Defaults() map[string]any {
	return map[string]any{"migrate_on_start": true}
}

// OIDCClient is the shape of one OIDC application. The console has one and the
// staff plane has another, and until now the only thing saying so was two
// prefixes that happened to rhyme (G7, task 2.2). Sharing the type is what
// makes the claim structural: a field added here appears on both surfaces.
//
// The staff plane binds four of these six — issuer, client id, secret and
// redirect URL — and shares the console's group mapping. The issuer is bound
// so that a provider which gives each client its own issuer can be used; a
// staff token's `iss` is then not the console's. Empty means "the console's
// issuer", which is right for picoidp and for any provider with one issuer
// (staff-activity). The other two exist on staff.oidc and are
// read by nothing; setting one is not an error, it simply has no consumer.
type OIDCClient struct {
	Issuer       string `koanf:"issuer"`
	ClientID     string `koanf:"client_id"`
	ClientSecret string `koanf:"client_secret"`
	RedirectURL  string `koanf:"redirect_url"`
	GroupsClaim  string `koanf:"groups_claim"`
	GroupPrefix  string `koanf:"group_prefix"`
}

// oidcBlock is the console's OIDC client plus how long a session minted from it
// lives.
//
// It used to carry four *_group keys naming the identity-provider group behind
// each global role. Design C10 removed both the roles and the mapping: nothing
// an identity provider says grants authority any more, so there is no key here
// that could.
type oidcBlock struct {
	OIDCClient `koanf:",squash"`

	SessionIdleTimeout time.Duration `koanf:"session_idle_timeout"`
	SessionMaxLifetime time.Duration `koanf:"session_max_lifetime"`

	// PostLogoutRedirectURL is where RP-initiated logout returns the browser.
	// It sits on the console's block and not on OIDCClient, which the staff
	// plane shares: the two planes sign out to the same place, and putting it
	// on the shared type would invent a second setting an operator has to keep
	// equal to the first.
	PostLogoutRedirectURL string `koanf:"post_logout_redirect_url"`
}

func (oidcBlock) Defaults() map[string]any {
	return map[string]any{
		"groups_claim":         "groups",
		"session_idle_timeout": time.Hour,
		"session_max_lifetime": 8 * time.Hour,
		// The console's own root. Signing out lands there unless the deployment
		// names another address here. The development stack registers this
		// address with the identity provider as a logout URI.
		"post_logout_redirect_url": "http://console.localhost/",
	}
}

type staffBlock struct {
	Host string `koanf:"host"`

	// AdminGroups is who is staff (staff-activity D1): a session whose recorded
	// groups claim names at least one of these may read the staff API. One list,
	// one tier. Empty means nobody is staff.
	AdminGroups []string `koanf:"admin_groups"`

	// SessionMaxLifetime is the absolute lifetime of a staff-surface session.
	// Shorter than the console's by default: a staff session reads every
	// account, so an unattended browser should stop being one sooner. The idle
	// timeout is the console's (oidc.session_idle_timeout).
	SessionMaxLifetime time.Duration `koanf:"session_max_lifetime"`

	OIDC OIDCClient `koanf:"oidc"`
}

func (staffBlock) Defaults() map[string]any {
	return map[string]any{
		"admin_groups":         []string{"acmealias-admins"},
		"session_max_lifetime": 2 * time.Hour,
	}
}

type challengeBlock struct {
	TTL                  time.Duration `koanf:"ttl"`
	Lifetime             time.Duration `koanf:"lifetime"`
	SweepInterval        time.Duration `koanf:"sweep_interval"`
	InteractionRetention time.Duration `koanf:"interaction_retention"`
	TrustedProxyCIDRs    []string      `koanf:"trusted_proxy_cidrs"`
	VerifyResolver       string        `koanf:"verify_resolver"`
	AliasUseDomain       bool          `koanf:"alias_use_domain"`

	// The two activation cadences (domain-activation A2). They live in the
	// challenge block because what they gate is whether a challenge is
	// published at all, and because the resolver they are asked through —
	// verify_resolver, two lines up — is already here.
	ActivationFreshInterval   time.Duration `koanf:"activation_fresh_interval"`
	ActivationSettledInterval time.Duration `koanf:"activation_settled_interval"`
}

func (challengeBlock) Defaults() map[string]any {
	return map[string]any{
		"ttl":            30 * time.Second,
		"lifetime":       time.Hour,
		"sweep_interval": 5 * time.Minute,
		// Minutes, because the person who has just been shown the record to
		// publish is publishing it right now, and minutes is the difference
		// between "it worked" and "did I get it wrong?" (A2). Daily for a
		// settled domain, because nothing acts on that answer (A3) — it is
		// chosen for how soon we would like to TELL somebody their delegation
		// broke, against thirty days of renewal slack.
		"activation_fresh_interval":   5 * time.Minute,
		"activation_settled_interval": 24 * time.Hour,
		// Zero means keep forever. challenge_interactions holds a customer
		// load balancer's client_ip and nobody has signed off on a retention
		// period for it, so nothing is deleted until an operator says so.
		"interaction_retention": time.Duration(0),
	}
}

// observationBlock is certificate observation (domain-diagnostics G13, G14,
// G17): a periodic TLS handshake against an enabled domain's node addresses.
// It is its own top-level block and not nested under challengeBlock, which
// gates whether a challenge is published at all — this gates nothing.
type observationBlock struct {
	Enabled              bool          `koanf:"enabled"`
	Interval             time.Duration `koanf:"interval"`
	HandshakeTimeout     time.Duration `koanf:"handshake_timeout"`
	FullResolutionWindow time.Duration `koanf:"full_resolution_window"`
	Retention            time.Duration `koanf:"retention"`
}

func (observationBlock) Defaults() map[string]any {
	return map[string]any{
		"enabled": true,
		// Four checks a day against thirty days of renewal slack (G13); see
		// config.yaml for why the configured value takes a floor of one hour.
		"interval":          6 * time.Hour,
		"handshake_timeout": 5 * time.Second,
		// Unmeasured, and configuration rather than constants for exactly
		// that reason — see config.yaml, and the precedent
		// challenge.interaction_retention already set (G16).
		"full_resolution_window": 336 * time.Hour,
		"retention":              4320 * time.Hour,
	}
}

// limitsBlock is what a deployment lets an ordinary user do. Account
// creation is here rather than under oidc because it answers how many of these
// come into existence, and not the question of who someone is.
type limitsBlock struct {
	AllowAccountCreation bool `koanf:"allow_account_creation"`

	// The three invitation limits (account-invitations V9).
	//
	// Inviting is the first surface where an ORDINARY TENANT can make this
	// service send mail to an address of their choosing. That is a spam vector
	// pointed at third parties, and the reputational damage lands on the
	// sending domain — ours — which is also the domain every customer's
	// certificate renewal depends on receiving mail about.
	//
	// Each bounds a different abuse and none of them substitutes for another:
	//
	//   - per account per hour bounds bulk sending from one account.
	//   - per address per day bounds using MANY accounts to harass ONE person.
	//     THIS IS THE ONE THAT CANNOT BE OMITTED: any authenticated user may
	//     create accounts freely, so a per-account limit is defeated by
	//     creating accounts, and only a limit keyed on the victim's address
	//     survives that.
	//   - re-sends of one invitation per hour bounds using the re-send button
	//     as a send button.
	//
	// They are configuration rather than constants because the right numbers
	// are a fact about how customers actually behave, which nobody knows yet,
	// and the first onboarding of a twenty-person team should not need a
	// deployment.
	InvitationsPerAccountPerHour int           `koanf:"invitations_per_account_per_hour"`
	InvitationsPerAddressPerDay  int           `koanf:"invitations_per_address_per_day"`
	InvitationResendInterval     time.Duration `koanf:"invitation_resend_interval"`
}

// The invitation defaults are deliberately generous per account and tight per
// address. Onboarding a new team is a legitimate burst of twenty; nobody has a
// legitimate reason to send one person invitations from three different
// accounts in a day.
func (limitsBlock) Defaults() map[string]any {
	return map[string]any{
		"invitations_per_account_per_hour": 20,
		"invitations_per_address_per_day":  3,
		"invitation_resend_interval":       time.Hour,
	}
}

// mailBlock is who the deployment is when it sends mail, and where it sends it
// through.
//
// The identity settings look like presentation and are not (transactional-email
// T1). Mail clients show the display NAME, so two spellings of it — `picoalias`
// and `PicoAlias` — read as two correspondents, and a customer looking for an
// invitation finds a conversation that does not contain it. More seriously, every host that sends on the domain's behalf has to be
// authorised by the domain's published sender policy AND to sign with a
// published key, and the result has to ALIGN with the address a reader sees. A
// message that authenticates as the host that sent it but not as the domain in
// its own From is filed as spam rather than bounced.
//
// This block exists because the identity provider sends from one machine and
// this service from another. They cannot share a line of code — Django
// templates in Python against Go templates in Go — so what they share is the
// display name, the footer and the DOMAIN of From, and a test reads both senders
// back out of the development stack's mail sink to prove they agree (T2). The
// address itself may differ (split-sender-addresses): in production this service
// sends as support@ and picoidp as accounts@, so account mail is told apart at
// a glance; alignment is per domain, so both still align.
type mailBlock struct {
	// From is the address every message from THIS service is sent as, and
	// Sender is the display name beside it. The identity provider uses the same
	// Sender and an address in the same domain; see the type comment. Neither
	// may be a no-reply address.
	From   string `koanf:"from"`
	Sender string `koanf:"sender"`

	// ReplyTo goes somewhere a person reads (T3).
	//
	// `no-reply@` is the reflex and it is wrong for what this service sends.
	// The messages are invitations, warnings that an account is about to stop
	// working, and notices that a delegation never appeared — every one of them
	// something a recipient may reasonably want to answer. An address that
	// discards mail teaches them that answering us does not work, which they
	// remember later, when we need them to answer.
	ReplyTo string `koanf:"reply_to"`

	// Footer identifies the sender, once, for both senders. It is settled in
	// configuration rather than per-template because the alternative is
	// discovering after the fifth template that three of them say something
	// slightly different, and because the requirement is about the sender
	// rather than about any one message (T5).
	Footer string `koanf:"footer"`

	// SMTPAddr is host:port. In development this is the compose service name
	// `mailpit:1025` and NOT `mail.localhost`: that name is the web interface
	// and is served through the HTTP overlay, which SMTP does not traverse.
	SMTPAddr string `koanf:"smtp_addr"`
	SMTPUser string `koanf:"smtp_user"`
	SMTPPass string `koanf:"smtp_password"`
}

// The identity is a DEFAULT and not a required setting, so a deployment that
// configures no mail at all still has a coherent sender rather than sending as
// nobody. What it does NOT default is smtp_addr: with no relay the service
// constructs a Discard sender and sends nothing, which is the right behaviour
// for an unconfigured deployment — failing to send beats failing to serve.
func (mailBlock) Defaults() map[string]any {
	return map[string]any{
		"from":     "support@picoalias.com",
		"sender":   "PicoAlias",
		"reply_to": "support@picoalias.com",
		"footer":   "PicoAlias Inc, Example Street 1234, Exampletown, Foobar Province — info@picoalias.com",
	}
}

type logBlock struct {
	Level string `koanf:"level"`
}

func (logBlock) Defaults() map[string]any {
	return map[string]any{"level": "info"}
}

// toConfig flattens the loaded file schema onto the runtime Config. It is the
// single seam between the two shapes; everything downstream still sees the
// flat struct it has always seen.
func (f fileConfig) toConfig() Config {
	return Config{
		Zone: f.Zone.Name,

		SOAMName:   f.Zone.SOAPrimaryNS,
		SOARName:   f.Zone.SOAHostmaster,
		SOASerial:  f.Zone.SOASerial,
		SOARefresh: f.Zone.SOARefresh,
		SOARetry:   f.Zone.SOARetry,
		SOAExpire:  f.Zone.SOAExpire,
		SOAMinimum: f.Zone.SOAMinimum,

		NSNames:    f.Zone.NSNames,
		CAAIssuers: f.Zone.CAAIssuers,

		DNSListenAddr:       f.Listeners.DNS,
		ListenAddr:          f.Listeners.HTTP,
		ShutdownGracePeriod: f.Listeners.ShutdownGrace,

		DatabaseURL:    f.Database.URL,
		MigrateOnStart: f.Database.MigrateOnStart,

		AllowAccountCreation: f.Limits.AllowAccountCreation,

		InvitationsPerAccountPerHour: f.Limits.InvitationsPerAccountPerHour,
		InvitationsPerAddressPerDay:  f.Limits.InvitationsPerAddressPerDay,
		InvitationResendInterval:     f.Limits.InvitationResendInterval,

		AliasUseDomain:          f.Challenge.AliasUseDomain,
		ChallengeTTL:            f.Challenge.TTL,
		ChallengeLifetime:       f.Challenge.Lifetime,
		ZoneViewRefreshInterval: f.Zone.ViewRefreshInterval,
		SweepInterval:           f.Challenge.SweepInterval,
		InteractionRetention:    f.Challenge.InteractionRetention,
		TrustedProxyCIDRs:       f.Challenge.TrustedProxyCIDRs,
		VerificationResolver:    f.Challenge.VerifyResolver,

		ActivationFreshInterval:   f.Challenge.ActivationFreshInterval,
		ActivationSettledInterval: f.Challenge.ActivationSettledInterval,

		ObservationEnabled:              f.Observation.Enabled,
		ObservationInterval:             f.Observation.Interval,
		ObservationHandshakeTimeout:     f.Observation.HandshakeTimeout,
		ObservationFullResolutionWindow: f.Observation.FullResolutionWindow,
		ObservationRetention:            f.Observation.Retention,

		OIDCIssuer:       f.OIDC.Issuer,
		OIDCClientID:     f.OIDC.ClientID,
		OIDCClientSecret: f.OIDC.ClientSecret,
		OIDCRedirectURL:  f.OIDC.RedirectURL,
		OIDCGroupClaim:   f.OIDC.GroupsClaim,
		OIDCGroupPrefix:  f.OIDC.GroupPrefix,

		PostLogoutRedirectURL: f.OIDC.PostLogoutRedirectURL,

		StaffHost:             f.Staff.Host,
		StaffOIDCIssuer:       f.Staff.OIDC.Issuer,
		StaffOIDCClientID:     f.Staff.OIDC.ClientID,
		StaffOIDCClientSecret: f.Staff.OIDC.ClientSecret,
		StaffOIDCRedirectURL:  f.Staff.OIDC.RedirectURL,
		StaffAdminGroups:      f.Staff.AdminGroups,

		StaffSessionMaxLifetime: f.Staff.SessionMaxLifetime,

		SessionIdleTimeout: f.OIDC.SessionIdleTimeout,
		SessionMaxLifetime: f.OIDC.SessionMaxLifetime,

		MailFrom:     f.Mail.From,
		MailSender:   f.Mail.Sender,
		MailReplyTo:  f.Mail.ReplyTo,
		MailFooter:   f.Mail.Footer,
		MailSMTPAddr: f.Mail.SMTPAddr,
		MailSMTPUser: f.Mail.SMTPUser,
		MailSMTPPass: f.Mail.SMTPPass,

		LogLevel: f.Log.Level,
	}
}

// leafKind is how a value has to be read back out of the merged tree. It
// exists so a malformed value can be reported against the environment
// variable an operator recognises — see typeCheck.
type leafKind int

const (
	kindString leafKind = iota
	kindBool
	kindDuration
	kindUint32
	kindInt
	kindList
)

// envBinding is one PICOALIAS_* variable and the path it reaches (task 2.4).
type envBinding struct {
	env  string
	path string
	kind leafKind
}

// envBindings is the whole of the flat namespace, mapped onto the nested one.
// Forty-two variables, none renamed (G5, task 2.5).
//
// The table is not the mapping mechanism — the schema is, and envAliases below
// derives from this table only the entries the schema cannot reach on its own.
// PICOALIAS_OIDC_GROUPS_CLAIM finds oidc.groups_claim because the loader knows the
// shape; PICOALIAS_SOA_PRIMARY_NS cannot, because nothing in the name says `zone`,
// and G5 forbids guessing where to split a name that could split four ways.
//
// What the table IS for is the other half of the old loader's contract: every
// error names the setting the operator set. `PICOALIAS_CHALLENGE_TTL:
// time: invalid duration "5 minutes"` is actionable; `cannot parse
// 'challenge.ttl'` sends them looking for a file that may not exist.
var envBindings = []envBinding{
	{"PICOALIAS_ZONE", "zone.name", kindString},
	{"PICOALIAS_SOA_PRIMARY_NS", "zone.soa_primary_ns", kindString},
	{"PICOALIAS_SOA_HOSTMASTER", "zone.soa_hostmaster", kindString},
	{"PICOALIAS_SOA_SERIAL", "zone.soa_serial", kindUint32},
	{"PICOALIAS_SOA_REFRESH", "zone.soa_refresh", kindDuration},
	{"PICOALIAS_SOA_RETRY", "zone.soa_retry", kindDuration},
	{"PICOALIAS_SOA_EXPIRE", "zone.soa_expire", kindDuration},
	{"PICOALIAS_SOA_MINIMUM", "zone.soa_minimum", kindDuration},
	{"PICOALIAS_NS_NAMES", "zone.ns_names", kindList},
	{"PICOALIAS_CAA_ISSUER", "zone.caa_issuers", kindList},
	{"PICOALIAS_VIEW_REFRESH_INTERVAL", "zone.view_refresh_interval", kindDuration},

	{"PICOALIAS_DNS_LISTEN", "listeners.dns", kindString},
	{"PICOALIAS_LISTEN", "listeners.http", kindString},
	{"PICOALIAS_SHUTDOWN_GRACE", "listeners.shutdown_grace", kindDuration},

	{"PICOALIAS_DATABASE_URL", "database.url", kindString},
	{"PICOALIAS_DB_ROLE", "database.role", kindString},
	{"PICOALIAS_DB_PASSWORD", "database.password", kindString},
	{"PICOALIAS_MIGRATE_ON_START", "database.migrate_on_start", kindBool},

	{"PICOALIAS_OIDC_ISSUER", "oidc.issuer", kindString},
	{"PICOALIAS_OIDC_CLIENT_ID", "oidc.client_id", kindString},
	{"PICOALIAS_OIDC_CLIENT_SECRET", "oidc.client_secret", kindString},
	{"PICOALIAS_OIDC_REDIRECT_URL", "oidc.redirect_url", kindString},
	{"PICOALIAS_OIDC_GROUPS_CLAIM", "oidc.groups_claim", kindString},
	{"PICOALIAS_OIDC_GROUP_PREFIX", "oidc.group_prefix", kindString},
	{"PICOALIAS_POST_LOGOUT_REDIRECT_URL", "oidc.post_logout_redirect_url", kindString},
	{"PICOALIAS_SESSION_IDLE_TIMEOUT", "oidc.session_idle_timeout", kindDuration},
	{"PICOALIAS_SESSION_MAX_LIFETIME", "oidc.session_max_lifetime", kindDuration},

	{"PICOALIAS_STAFF_HOST", "staff.host", kindString},
	{"PICOALIAS_STAFF_OIDC_ISSUER", "staff.oidc.issuer", kindString},
	{"PICOALIAS_STAFF_OIDC_CLIENT_ID", "staff.oidc.client_id", kindString},
	{"PICOALIAS_STAFF_OIDC_CLIENT_SECRET", "staff.oidc.client_secret", kindString},
	{"PICOALIAS_STAFF_OIDC_REDIRECT_URL", "staff.oidc.redirect_url", kindString},
	{"PICOALIAS_STAFF_ADMIN_GROUPS", "staff.admin_groups", kindList},
	{"PICOALIAS_STAFF_SESSION_MAX_LIFETIME", "staff.session_max_lifetime", kindDuration},

	{"PICOALIAS_CHALLENGE_TTL", "challenge.ttl", kindDuration},
	{"PICOALIAS_CHALLENGE_LIFETIME", "challenge.lifetime", kindDuration},
	{"PICOALIAS_SWEEP_INTERVAL", "challenge.sweep_interval", kindDuration},
	{"PICOALIAS_INTERACTION_RETENTION", "challenge.interaction_retention", kindDuration},
	{"PICOALIAS_TRUSTED_PROXY_CIDRS", "challenge.trusted_proxy_cidrs", kindList},
	{"PICOALIAS_VERIFY_RESOLVER", "challenge.verify_resolver", kindString},
	{"PICOALIAS_ALIAS_USE_DOMAIN", "challenge.alias_use_domain", kindBool},
	{"PICOALIAS_ACTIVATION_FRESH_INTERVAL", "challenge.activation_fresh_interval", kindDuration},
	{"PICOALIAS_ACTIVATION_SETTLED_INTERVAL", "challenge.activation_settled_interval", kindDuration},

	{"PICOALIAS_OBSERVATION_ENABLED", "observation.enabled", kindBool},
	{"PICOALIAS_OBSERVATION_INTERVAL", "observation.interval", kindDuration},
	{"PICOALIAS_OBSERVATION_HANDSHAKE_TIMEOUT", "observation.handshake_timeout", kindDuration},
	{"PICOALIAS_OBSERVATION_FULL_RESOLUTION_WINDOW", "observation.full_resolution_window", kindDuration},
	{"PICOALIAS_OBSERVATION_RETENTION", "observation.retention", kindDuration},

	{"PICOALIAS_ALLOW_ACCOUNT_CREATION", "limits.allow_account_creation", kindBool},
	{"PICOALIAS_INVITATIONS_PER_ACCOUNT_PER_HOUR", "limits.invitations_per_account_per_hour", kindInt},
	{"PICOALIAS_INVITATIONS_PER_ADDRESS_PER_DAY", "limits.invitations_per_address_per_day", kindInt},
	{"PICOALIAS_INVITATION_RESEND_INTERVAL", "limits.invitation_resend_interval", kindDuration},

	{"PICOALIAS_MAIL_FROM", "mail.from", kindString},
	{"PICOALIAS_MAIL_SENDER", "mail.sender", kindString},
	{"PICOALIAS_MAIL_REPLY_TO", "mail.reply_to", kindString},
	{"PICOALIAS_MAIL_FOOTER", "mail.footer", kindString},
	{"PICOALIAS_MAIL_SMTP_ADDR", "mail.smtp_addr", kindString},
	{"PICOALIAS_MAIL_SMTP_USER", "mail.smtp_user", kindString},
	{"PICOALIAS_MAIL_SMTP_PASSWORD", "mail.smtp_password", kindString},

	{"PICOALIAS_LOG_LEVEL", "log.level", kindString},
}

// envAliases is the subset of envBindings the schema cannot resolve on its
// own, computed rather than written out so the two can never disagree.
//
// A variable needs an alias exactly when its name, stripped of the prefix, is
// not the flattened form of its path — which is every variable whose group was
// not already spelled into its name. PICOALIAS_OIDC_CLIENT_ID needs none;
// PICOALIAS_SOA_PRIMARY_NS does, because "soa_primary_ns" names no leaf. PICOALIAS_ZONE
// is the case that shows why the alias must be consulted FIRST: "zone" does
// match the schema, as the whole zone block, and mapping a string onto a block
// is a worse failure than mapping onto nothing.
func envAliases() map[string]string {
	sc := envSchema()
	aliases := map[string]string{}
	for _, b := range envBindings {
		rest := strings.ToLower(strings.TrimPrefix(b.env, EnvPrefix))
		if path, ok := sc.flat[rest]; ok && path == b.path {
			continue
		}
		aliases[b.env] = b.path
	}
	return aliases
}

// envSchema is the reflected key schema of fileConfig. It is rebuilt per call
// rather than cached: it is walked twice per process, and a package-level
// cache would be one more thing to reason about at init time.
func envSchema() *schema { return buildSchema(reflect.TypeOf(fileConfig{})) }
