// Package oidcauth signs console users in through OpenID Connect and keeps
// their sessions server-side (design D10).
//
// The flow is authorization code with PKCE run entirely on the server — a
// "backend for frontend". No provider token, access, refresh or ID, ever
// reaches the browser: it holds only the opaque session cookie this package
// issues, and the session row it names holds subject, display name and the
// group list as it stood at sign-in, nothing else.
//
// The package exposes plain net/http-shaped functions so the HTTP layer can
// call them from whatever router it uses; it registers no routes itself.
package oidcauth

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
	"gorm.io/gorm"

	"git.rand0m.me/share/picoalias/backend/internal/config"
	"git.rand0m.me/share/picoalias/backend/internal/model"
)

// Service holds the configuration, the database handle and the lazily
// discovered provider. Construct it with New; it makes no network call until
// the first sign-in.
type Service struct {
	cfg config.Config
	db  *gorm.DB

	mu   sync.Mutex
	prov *oidc.Provider
	// staffProv is the staff client's provider when it has an issuer of its
	// own (a provider that issues one per client). Nil until first used, and
	// never used when the staff issuer is empty or the console's.
	staffProv *oidc.Provider
}

// New returns a Service. It does not dial the identity provider — see
// discover.
func New(cfg config.Config, db *gorm.DB) *Service {
	return &Service{cfg: cfg, db: db}
}

// discover fetches the provider's OpenID configuration, once, on first use.
//
// Deliberately not at startup: an identity provider down for maintenance must
// not stop the DNS server and the challenge API — surfaces that have nothing
// to do with human sign-in — from coming up. Config validation only checks
// that the issuer parses as a URL.
//
// A failed discovery is not cached, so the next sign-in retries it.
//
// ponytail: one mutex, so concurrent first sign-ins queue behind a single
// discovery call. That costs at most one round trip on a cold process; if it
// ever matters, replace with a singleflight keyed on the issuer.
func (s *Service) discover(ctx context.Context) (*oidc.Provider, error) {
	return s.discoverFor(ctx, s.client(model.PlaneConsole))
}

// discoverFor is discover for one plane's issuer. The staff plane shares the
// console's provider unless it is configured with an issuer of its own.
func (s *Service) discoverFor(ctx context.Context, pc planeClient) (*oidc.Provider, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	slot := &s.prov
	if pc.issuer != s.cfg.OIDCIssuer {
		slot = &s.staffProv
	}
	if *slot != nil {
		return *slot, nil
	}
	p, err := oidc.NewProvider(ctx, pc.issuer)
	if err != nil {
		return nil, fmt.Errorf("oidcauth: discover %q: %w", pc.issuer, err)
	}
	*slot = p
	return p, nil
}

// planeClient is one of the two OIDC applications this service signs people in
// through: the customer console's, or the staff surface's (staff-activity D3).
// Both share the issuer, the groups claim and the prefix; they differ in client,
// in the cookies they set, and in how long the session they mint lives.
type planeClient struct {
	plane         string // model.PlaneConsole or model.PlaneStaff
	issuer        string
	clientID      string
	clientSecret  string
	redirectURL   string
	flowCookie    string
	sessionCookie string
	maxLifetime   time.Duration
}

// client returns the application for a plane. Anything but the staff plane is
// the console, so an unknown value can never select the staff client.
func (s *Service) client(plane string) planeClient {
	if plane == model.PlaneStaff {
		issuer := s.cfg.StaffOIDCIssuer
		if issuer == "" {
			issuer = s.cfg.OIDCIssuer
		}
		return planeClient{
			plane:         model.PlaneStaff,
			issuer:        issuer,
			clientID:      s.cfg.StaffOIDCClientID,
			clientSecret:  s.cfg.StaffOIDCClientSecret,
			redirectURL:   s.cfg.StaffOIDCRedirectURL,
			flowCookie:    StaffFlowCookieName,
			sessionCookie: StaffSessionCookieName,
			maxLifetime:   s.cfg.StaffSessionMaxLifetime,
		}
	}
	return planeClient{
		plane:         model.PlaneConsole,
		issuer:        s.cfg.OIDCIssuer,
		clientID:      s.cfg.OIDCClientID,
		clientSecret:  s.cfg.OIDCClientSecret,
		redirectURL:   s.cfg.OIDCRedirectURL,
		flowCookie:    flowCookieName,
		sessionCookie: SessionCookieName,
		maxLifetime:   s.cfg.SessionMaxLifetime,
	}
}

// oauth2Config builds the console's exchange configuration for a discovered
// provider.
func (s *Service) oauth2Config(p *oidc.Provider) *oauth2.Config {
	return s.oauth2ConfigFor(p, s.client(model.PlaneConsole))
}

func (s *Service) oauth2ConfigFor(p *oidc.Provider, pc planeClient) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     pc.clientID,
		ClientSecret: pc.clientSecret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  pc.redirectURL,
		// "groups" is asked for explicitly: picoidp (and others) emit the groups
		// claim only when that scope is requested, and without it the staff console
		// sees no groups and admits nobody. Providers that send groups regardless
		// (picoidp's scope mapping) or not at all ignore an unknown scope.
		Scopes: []string{oidc.ScopeOpenID, "profile", "email", "groups"},
	}
}

// endSessionEndpoint is the RP-initiated-logout endpoint from the provider's
// OpenID configuration, or "" when the provider publishes none.
//
// Read from the discovery document rather than assembled from the issuer: the
// path is provider-specific (one provider ends the session under
// /application/o/<slug>/end-session/, Keycloak under
// /protocol/openid-connect/logout), and a hardcoded path is a sign-out that
// silently 404s the day the identity provider changes.
//
// go-oidc parses only the fields it needs, so the endpoint is pulled out of the
// raw document with Claims. A provider that publishes no end_session_endpoint
// has not implemented RP-initiated logout, which is a deployment choice and not
// an error — the caller falls back to ending our own session only.
func endSessionEndpoint(p *oidc.Provider) string {
	var meta struct {
		EndSessionEndpoint string `json:"end_session_endpoint"`
	}
	if err := p.Claims(&meta); err != nil {
		return ""
	}
	return meta.EndSessionEndpoint
}

// verifier validates ID tokens against the provider's JWKS for a client id:
// signature, issuer, audience and expiry. The nonce is checked separately in
// Callback, because only the caller knows which nonce it sent.
//
// The audience is the plane's own client, so a token minted for the console's
// client is refused at the staff callback and the other way round — the
// separation public-edition U12 rests on.
func (s *Service) verifier(p *oidc.Provider, clientID string) *oidc.IDTokenVerifier {
	return p.Verifier(&oidc.Config{ClientID: clientID})
}
