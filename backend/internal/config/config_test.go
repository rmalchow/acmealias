package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// validEnv returns a minimal set of environment variables satisfying every
// required setting, so individual tests can unset or override just the one
// they're exercising.
func validEnv() map[string]string {
	return map[string]string{
		"PICOALIAS_ZONE":               "picoalias.example.com.",
		"PICOALIAS_SOA_PRIMARY_NS":     "ns1.picoalias.example.com.",
		"PICOALIAS_SOA_HOSTMASTER":     "hostmaster.example.com.",
		"PICOALIAS_DATABASE_URL":       "postgres://user:hunter2-db@localhost:5432/picoalias",
		"PICOALIAS_OIDC_ISSUER":        "https://idp.example.com/realms/acme",
		"PICOALIAS_OIDC_CLIENT_ID":     "picoalias",
		"PICOALIAS_OIDC_CLIENT_SECRET": "s3cret",
		"PICOALIAS_OIDC_REDIRECT_URL":  "https://acme-console.example.com/api/v1/auth/callback",
	}
}

func withEnv(t *testing.T, overrides map[string]string, unset ...string) {
	t.Helper()
	for k, v := range validEnv() {
		t.Setenv(k, v)
	}
	for k, v := range overrides {
		t.Setenv(k, v)
	}
	for _, k := range unset {
		t.Setenv(k, "")
	}
}

func loadAndValidate(t *testing.T) error {
	t.Helper()
	cfg, err := Load()
	if err != nil {
		return err
	}
	return cfg.Validate()
}

func TestValidConfigPasses(t *testing.T) {
	withEnv(t, nil)
	if err := loadAndValidate(t); err != nil {
		t.Fatalf("expected valid config, got: %v", err)
	}
}

func TestMissingRequiredSettingNamesIt(t *testing.T) {
	cases := []struct {
		unset string
		want  string
	}{
		{"PICOALIAS_ZONE", "PICOALIAS_ZONE"},
		{"PICOALIAS_SOA_PRIMARY_NS", "PICOALIAS_SOA_PRIMARY_NS"},
		{"PICOALIAS_SOA_HOSTMASTER", "PICOALIAS_SOA_HOSTMASTER"},
		{"PICOALIAS_DATABASE_URL", "PICOALIAS_DATABASE_URL"},
		{"PICOALIAS_OIDC_ISSUER", "PICOALIAS_OIDC_ISSUER"},
		{"PICOALIAS_OIDC_CLIENT_ID", "PICOALIAS_OIDC_CLIENT_ID"},
		{"PICOALIAS_OIDC_CLIENT_SECRET", "PICOALIAS_OIDC_CLIENT_SECRET"},
		{"PICOALIAS_OIDC_REDIRECT_URL", "PICOALIAS_OIDC_REDIRECT_URL"},
	}
	for _, tc := range cases {
		t.Run(tc.unset, func(t *testing.T) {
			withEnv(t, nil, tc.unset)
			err := loadAndValidate(t)
			if err == nil {
				t.Fatalf("expected an error for missing %s", tc.unset)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %q does not name %s", err, tc.want)
			}
		})
	}
}

func TestInvalidZoneNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_ZONE": "not..a..valid..zone"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_ZONE") {
		t.Fatalf("expected an PICOALIAS_ZONE error, got: %v", err)
	}
}

func TestMalformedDurationNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_CHALLENGE_TTL": "not-a-duration"})
	_, err := Load()
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_CHALLENGE_TTL") {
		t.Fatalf("expected an PICOALIAS_CHALLENGE_TTL error, got: %v", err)
	}
}

func TestNegativeDurationNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_CHALLENGE_TTL": "-5s"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_CHALLENGE_TTL") {
		t.Fatalf("expected an PICOALIAS_CHALLENGE_TTL error, got: %v", err)
	}
}

// TestObservationIntervalFloor is 12.14: certificate observation is unmetered
// (design G17), so the hourly floor is the only thing bounding how often this
// service dials a customer's machine, and it must be a refusal rather than a
// silent clamp. 6h (the default) and 1h (the floor itself) are both accepted;
// anything below 1h is refused and names PICOALIAS_OBSERVATION_INTERVAL.
func TestObservationIntervalFloor(t *testing.T) {
	cases := []struct {
		name    string
		value   string
		wantErr bool
	}{
		{"default six hours", "6h", false},
		{"exactly the floor", "1h", false},
		{"below the floor", "59m", true},
		{"the value somebody would mistype for the floor", "5m", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			withEnv(t, map[string]string{"PICOALIAS_OBSERVATION_INTERVAL": tc.value})
			err := loadAndValidate(t)
			if tc.wantErr {
				if err == nil || !strings.Contains(err.Error(), "PICOALIAS_OBSERVATION_INTERVAL") {
					t.Fatalf("expected an PICOALIAS_OBSERVATION_INTERVAL error for %s, got: %v", tc.value, err)
				}
				return
			}
			if err != nil {
				t.Fatalf("expected %s to be accepted, got: %v", tc.value, err)
			}
		})
	}
}

func TestInvalidCIDRNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_TRUSTED_PROXY_CIDRS": "10.0.0.0/8,not-a-cidr"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_TRUSTED_PROXY_CIDRS") {
		t.Fatalf("expected an PICOALIAS_TRUSTED_PROXY_CIDRS error, got: %v", err)
	}
}

func TestInvalidResolverNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_VERIFY_RESOLVER": "not-host-port"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_VERIFY_RESOLVER") {
		t.Fatalf("expected an PICOALIAS_VERIFY_RESOLVER error, got: %v", err)
	}
}

func TestInvalidOIDCIssuerNamesTheSetting(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_OIDC_ISSUER": "not a url"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_OIDC_ISSUER") {
		t.Fatalf("expected an PICOALIAS_OIDC_ISSUER error, got: %v", err)
	}
}

func TestDefaultsApply(t *testing.T) {
	withEnv(t, nil)
	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.DNSListenAddr != ":53" {
		t.Errorf("DNSListenAddr default = %q, want :53", cfg.DNSListenAddr)
	}
	if cfg.ListenAddr != ":8080" {
		t.Errorf("ListenAddr default = %q, want :8080", cfg.ListenAddr)
	}
	if !cfg.MigrateOnStart {
		t.Errorf("MigrateOnStart default = false, want true")
	}
	if cfg.OIDCGroupClaim != "groups" {
		t.Errorf("OIDCGroupClaim default = %q, want groups", cfg.OIDCGroupClaim)
	}
	if len(cfg.CAAIssuers) != 0 {
		t.Errorf("CAAIssuers default = %v, want empty", cfg.CAAIssuers)
	}
}

func TestRedactionHidesDatabasePasswordAndClientSecret(t *testing.T) {
	withEnv(t, nil)
	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	rec := logRecordAttrs(cfg)
	// The sentinel is distinctive on purpose. It was "pass", which this test
	// then searched for as a substring — and that matches the KEY
	// `mail_smtp_password` as readily as any leaked value, so the assertion
	// would have started failing on a key name and passing on a password
	// spelled like a word that appears anywhere in the rendering.
	if strings.Contains(rec, "hunter2-db") {
		t.Errorf("logged config contains the database password: %s", rec)
	}
	if strings.Contains(rec, "s3cret") {
		t.Errorf("logged config contains the OIDC client secret: %s", rec)
	}
	if !strings.Contains(rec, "REDACTED") {
		t.Errorf("logged config does not show any redaction marker: %s", rec)
	}
}

// logRecordAttrs renders LogValue to a string good enough to substring-search
// in a test, without pulling in a JSON handler and a full slog.Record dance.
func logRecordAttrs(cfg Config) string {
	var sb strings.Builder
	for _, a := range cfg.LogValue().Group() {
		sb.WriteString(a.Key)
		sb.WriteString("=")
		sb.WriteString(a.Value.String())
		sb.WriteString(" ")
	}
	return sb.String()
}

// TestAliasUseDomainDefaultsToGenerated pins the default that closes the
// enumeration oracle: unset means generated labels (design A1/A2). A
// deployment that wants readable labels has to say so.
func TestAliasUseDomainDefaultsToGenerated(t *testing.T) {
	withEnv(t, nil, "PICOALIAS_ALIAS_USE_DOMAIN")
	cfg, err := Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.AliasUseDomain {
		t.Error("PICOALIAS_ALIAS_USE_DOMAIN unset should mean generated labels, got derived")
	}

	withEnv(t, map[string]string{"PICOALIAS_ALIAS_USE_DOMAIN": "true"})
	cfg, err = Load()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !cfg.AliasUseDomain {
		t.Error("PICOALIAS_ALIAS_USE_DOMAIN=true should mean derived labels, got generated")
	}
}

// A malformed value is reported against the place the operator can go and fix
// it. The variable when they set it — the contract the old loader had, and the
// error strings the runbook quotes — and the PATH when the value came out of a
// file, because naming PICOALIAS_CHALLENGE_TTL for a `ttl:` somebody typed into
// config.yaml sends them hunting for a variable nobody exported.
func TestMalformedValueIsReportedAgainstItsOrigin(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, DefaultFile)
	if err := os.WriteFile(file, []byte("challenge:\n  ttl: \"5 minutes\"\n"), 0o600); err != nil {
		t.Fatalf("write: %v", err)
	}

	_, err := load(Options{File: file, Environ: []string{}})
	if err == nil {
		t.Fatal("a malformed duration in a file was accepted")
	}
	if strings.Contains(err.Error(), "PICOALIAS_CHALLENGE_TTL") || !strings.Contains(err.Error(), "challenge.ttl") {
		t.Errorf("file-borne error = %v, want it to name the path challenge.ttl", err)
	}

	_, err = load(Options{File: file, Environ: []string{"PICOALIAS_CHALLENGE_TTL=5 minutes"}})
	if err == nil {
		t.Fatal("a malformed duration in the environment was accepted")
	}
	if !strings.Contains(err.Error(), "PICOALIAS_CHALLENGE_TTL") {
		t.Errorf("environment error = %v, want it to name PICOALIAS_CHALLENGE_TTL", err)
	}
}
