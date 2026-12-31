package config

import (
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"
)

// Validate checks Config for internal consistency: required values are
// present, the zone is a syntactically valid absolute DNS name, durations
// are positive, CIDRs and the verification resolver address parse, and the
// OIDC issuer parses as a URL. It makes no network call and checks no
// external service, so an unavailable dependency can never stop startup
// (design: "Configuration comes from the environment and is validated at
// startup").
//
// Every failure names the offending setting; Validate collects all of them
// rather than stopping at the first.
func (c Config) Validate() error {
	var errs loadErrors

	required := func(name, value string) {
		if strings.TrimSpace(value) == "" {
			errs.add(name, fmt.Errorf("required"))
		}
	}

	required("PICOALIAS_ZONE", c.Zone)
	if c.Zone != "" {
		if err := validateAbsoluteDNSName(c.Zone); err != nil {
			errs.add("PICOALIAS_ZONE", err)
		}
	}

	required("PICOALIAS_SOA_PRIMARY_NS", c.SOAMName)
	required("PICOALIAS_SOA_HOSTMASTER", c.SOARName)
	required("PICOALIAS_DATABASE_URL", c.DatabaseURL)
	if c.DatabaseURL != "" {
		if _, err := url.Parse(c.DatabaseURL); err != nil {
			errs.add("PICOALIAS_DATABASE_URL", err)
		}
	}

	required("PICOALIAS_OIDC_ISSUER", c.OIDCIssuer)
	if c.OIDCIssuer != "" {
		u, err := url.Parse(c.OIDCIssuer)
		if err != nil {
			errs.add("PICOALIAS_OIDC_ISSUER", err)
		} else if u.Scheme == "" || u.Host == "" {
			errs.add("PICOALIAS_OIDC_ISSUER", fmt.Errorf("must be an absolute URL"))
		}
	}
	required("PICOALIAS_OIDC_CLIENT_ID", c.OIDCClientID)
	required("PICOALIAS_OIDC_CLIENT_SECRET", c.OIDCClientSecret)
	required("PICOALIAS_OIDC_REDIRECT_URL", c.OIDCRedirectURL)
	if c.OIDCRedirectURL != "" {
		if u, err := url.Parse(c.OIDCRedirectURL); err != nil {
			errs.add("PICOALIAS_OIDC_REDIRECT_URL", err)
		} else if u.Scheme == "" || u.Host == "" {
			errs.add("PICOALIAS_OIDC_REDIRECT_URL", fmt.Errorf("must be an absolute URL"))
		}
	}

	// Not required — a deployment may legitimately clear it, which turns
	// sign-out back into "destroy our session and go to /" without ending the
	// provider's. Malformed is a different matter: the identity provider would
	// refuse the logout request at the moment somebody used it, which is the
	// worst time to find out.
	if c.PostLogoutRedirectURL != "" {
		if u, err := url.Parse(c.PostLogoutRedirectURL); err != nil {
			errs.add("PICOALIAS_POST_LOGOUT_REDIRECT_URL", err)
		} else if u.Scheme == "" || u.Host == "" {
			errs.add("PICOALIAS_POST_LOGOUT_REDIRECT_URL", fmt.Errorf("must be an absolute URL"))
		}
	}

	if c.StaffOIDCIssuer != "" {
		if u, err := url.Parse(c.StaffOIDCIssuer); err != nil {
			errs.add("PICOALIAS_STAFF_OIDC_ISSUER", err)
		} else if u.Scheme == "" || u.Host == "" {
			errs.add("PICOALIAS_STAFF_OIDC_ISSUER", fmt.Errorf("must be an absolute URL"))
		}
	}

	// The staff console's address is the origin of the staff redirect URL
	// (staff-activity D4), and the staff tree answers only on the staff host
	// (D3). The two must therefore name the same host, or the address the
	// customer console links to is one on which the staff API answers 404.
	if c.StaffHost != "" && c.StaffOIDCRedirectURL != "" {
		u, err := url.Parse(c.StaffOIDCRedirectURL)
		switch {
		case err != nil:
			errs.add("PICOALIAS_STAFF_OIDC_REDIRECT_URL", err)
		case u.Scheme == "" || u.Host == "":
			errs.add("PICOALIAS_STAFF_OIDC_REDIRECT_URL", fmt.Errorf("must be an absolute URL"))
		case !strings.EqualFold(u.Hostname(), hostOnly(c.StaffHost)):
			errs.add("PICOALIAS_STAFF_OIDC_REDIRECT_URL",
				fmt.Errorf("host %q differs from PICOALIAS_STAFF_HOST %q; the staff API answers only on the staff host", u.Hostname(), c.StaffHost))
		}
	}

	positive := func(name string, d interface{ Seconds() float64 }) {
		if d.Seconds() <= 0 {
			errs.add(name, fmt.Errorf("must be positive"))
		}
	}
	positive("PICOALIAS_SOA_REFRESH", c.SOARefresh)
	positive("PICOALIAS_SOA_RETRY", c.SOARetry)
	positive("PICOALIAS_SOA_EXPIRE", c.SOAExpire)
	positive("PICOALIAS_SOA_MINIMUM", c.SOAMinimum)
	positive("PICOALIAS_CHALLENGE_TTL", c.ChallengeTTL)
	positive("PICOALIAS_CHALLENGE_LIFETIME", c.ChallengeLifetime)
	positive("PICOALIAS_VIEW_REFRESH_INTERVAL", c.ZoneViewRefreshInterval)
	positive("PICOALIAS_SWEEP_INTERVAL", c.SweepInterval)
	positive("PICOALIAS_ACTIVATION_FRESH_INTERVAL", c.ActivationFreshInterval)
	positive("PICOALIAS_ACTIVATION_SETTLED_INTERVAL", c.ActivationSettledInterval)
	positive("PICOALIAS_SESSION_IDLE_TIMEOUT", c.SessionIdleTimeout)
	positive("PICOALIAS_SESSION_MAX_LIFETIME", c.SessionMaxLifetime)
	positive("PICOALIAS_STAFF_SESSION_MAX_LIFETIME", c.StaffSessionMaxLifetime)
	positive("PICOALIAS_SHUTDOWN_GRACE", c.ShutdownGracePeriod)
	if c.InteractionRetention < 0 {
		errs.add("PICOALIAS_INTERACTION_RETENTION", fmt.Errorf("must not be negative"))
	}

	positive("PICOALIAS_OBSERVATION_HANDSHAKE_TIMEOUT", c.ObservationHandshakeTimeout)
	if c.ObservationFullResolutionWindow < 0 {
		errs.add("PICOALIAS_OBSERVATION_FULL_RESOLUTION_WINDOW", fmt.Errorf("must not be negative"))
	}
	if c.ObservationRetention < 0 {
		errs.add("PICOALIAS_OBSERVATION_RETENTION", fmt.Errorf("must not be negative"))
	}

	// A domain is observed at most once an hour (design G17). Certificate
	// observation is unmetered — no fee bounds how often this service dials a
	// customer's machine the way the per-domain charge used to — so this floor
	// is the ONLY thing standing between a mistyped configured value and this
	// service hammering somebody else's production load balancer. It is why
	// this is refused outright rather than folded into positive(…) above:
	// positive only catches zero and negative, and a deployment that typed
	// "5m" needs to be told, not silently corrected to "1h".
	if c.ObservationInterval < time.Hour {
		errs.add("PICOALIAS_OBSERVATION_INTERVAL",
			fmt.Errorf("must be at least 1h (observation is unmetered; see design G17), got %s", c.ObservationInterval))
	}

	for _, cidr := range c.TrustedProxyCIDRs {
		if _, _, err := net.ParseCIDR(cidr); err != nil {
			errs.add("PICOALIAS_TRUSTED_PROXY_CIDRS", fmt.Errorf("%q: %w", cidr, err))
		}
	}

	if c.VerificationResolver != "" {
		host, port, err := net.SplitHostPort(c.VerificationResolver)
		if err != nil {
			errs.add("PICOALIAS_VERIFY_RESOLVER", err)
		} else if host == "" || port == "" {
			errs.add("PICOALIAS_VERIFY_RESOLVER", fmt.Errorf("must be host:port"))
		}
	}

	for _, addr := range []struct{ name, value string }{
		{"PICOALIAS_DNS_LISTEN", c.DNSListenAddr},
		{"PICOALIAS_LISTEN", c.ListenAddr},
	} {
		if _, _, err := net.SplitHostPort(addr.value); err != nil {
			errs.add(addr.name, err)
		}
	}

	return errs.errOrNil()
}

// hostOnly strips an optional port from a configured host, so PICOALIAS_STAFF_HOST
// may be written `admin.localhost` or `admin.localhost:8080`.
func hostOnly(h string) string {
	if host, _, err := net.SplitHostPort(h); err == nil {
		return host
	}
	return h
}

// validateAbsoluteDNSName is a minimal, local check that name is a
// syntactically valid, non-empty, absolute (trailing-dot-normalizable) DNS
// name. Full normalization (case-folding, label rules, wildcard handling)
// lives in internal/dnsname (task group 3); this is only the config-time
// sanity check that a malformed zone value is rejected before startup.
func validateAbsoluteDNSName(name string) error {
	trimmed := strings.TrimSuffix(name, ".")
	if trimmed == "" {
		return fmt.Errorf("must not be empty")
	}
	if len(trimmed) > 253 {
		return fmt.Errorf("exceeds 253 octets")
	}
	for _, label := range strings.Split(trimmed, ".") {
		if label == "" {
			return fmt.Errorf("contains an empty label")
		}
		if len(label) > 63 {
			return fmt.Errorf("label %q exceeds 63 octets", label)
		}
		if strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
			return fmt.Errorf("label %q has a leading or trailing hyphen", label)
		}
		for _, r := range label {
			if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-') {
				return fmt.Errorf("label %q contains an invalid character", label)
			}
		}
	}
	return nil
}
