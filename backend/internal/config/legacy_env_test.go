package config

import (
	"reflect"
	"testing"
)

func TestTranslateLegacyEnvRenamesACMEToPICOALIAS(t *testing.T) {
	got := translateLegacyEnv([]string{"ACME_ZONE_NAME=example.com", "PICOALIAS_LOG=debug", "HOME=/root"})
	want := []string{"PICOALIAS_ZONE_NAME=example.com", "PICOALIAS_LOG=debug", "HOME=/root"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("translateLegacyEnv = %q, want %q", got, want)
	}
}

func TestTranslateLegacyEnvCanonicalWinsWhenBothSet(t *testing.T) {
	got := translateLegacyEnv([]string{"ACME_LOG=info", "PICOALIAS_LOG=debug"})
	want := []string{"PICOALIAS_LOG=debug"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("translateLegacyEnv = %q, want %q", got, want)
	}
}

func TestWithLegacyLookupFallsBackToACME(t *testing.T) {
	env := map[string]string{"ACME_ZONE_NAME": "legacy.example"}
	lookup := withLegacyLookup(func(name string) (string, bool) {
		v, ok := env[name]
		return v, ok
	})

	if v, ok := lookup("PICOALIAS_ZONE_NAME"); !ok || v != "legacy.example" {
		t.Fatalf("PICOALIAS_ZONE_NAME = %q, %v; want the ACME_ value", v, ok)
	}
	if v, ok := lookup("ACME_ZONE_NAME"); !ok || v != "legacy.example" {
		t.Fatalf("ACME_ZONE_NAME = %q, %v; a placeholder naming the old form must still resolve", v, ok)
	}
	if _, ok := lookup("PICOALIAS_MISSING"); ok {
		t.Fatal("a name set in neither form must not resolve")
	}
}

func TestWithLegacyLookupPrefersCanonical(t *testing.T) {
	env := map[string]string{"ACME_LOG": "info", "PICOALIAS_LOG": "debug"}
	lookup := withLegacyLookup(func(name string) (string, bool) {
		v, ok := env[name]
		return v, ok
	})
	if v, _ := lookup("PICOALIAS_LOG"); v != "debug" {
		t.Fatalf("PICOALIAS_LOG = %q, want the canonical value debug", v)
	}
}

// A deployment still on the old names gets the same configuration as one on the
// new names: the environment beats the file either way.
func TestLegacyACMEEnvironmentStillConfigures(t *testing.T) {
	base := writeFiles(t, map[string]string{DefaultFile: loaderBaseYAML})

	cfg := mustLoad(t, Options{
		File:    base,
		Environ: []string{"ACME_LISTENERS_HTTP=:9999", "ACME_ZONE_NAME=legacy.example.com."},
	})

	if cfg.Listeners.HTTP != ":9999" {
		t.Errorf("listeners.http = %q, want the legacy ACME_ value :9999", cfg.Listeners.HTTP)
	}
	if cfg.Zone.Name != "legacy.example.com." {
		t.Errorf("zone.name = %q, want the legacy ACME_ value", cfg.Zone.Name)
	}
}

// When both names are set, the new one decides and the old one is ignored.
func TestCanonicalEnvironmentBeatsLegacy(t *testing.T) {
	base := writeFiles(t, map[string]string{DefaultFile: loaderBaseYAML})

	cfg := mustLoad(t, Options{
		File: base,
		Environ: []string{
			"ACME_ZONE_NAME=legacy.example.com.",
			"PICOALIAS_ZONE_NAME=new.example.com.",
		},
	})

	if cfg.Zone.Name != "new.example.com." {
		t.Errorf("zone.name = %q, want the PICOALIAS_ value", cfg.Zone.Name)
	}
}
