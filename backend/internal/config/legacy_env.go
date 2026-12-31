package config

// The environment prefix was ACME_ until the product became PicoAlias. Every
// variable is now PICOALIAS_<same name>, and the code reads only that form. A
// deployment still setting ACME_<NAME> keeps working: the loader translates it
// to PICOALIAS_<NAME> and logs one deprecation warning per variable.
//
// The translation sits underneath the loader, in the two places it reads the
// environment: the list it maps onto config keys (Options.Environ) and the
// lookup it resolves ${VAR} placeholders and CONFIG_FILE / PROFILES with
// (Options.Lookup). When both names are set, PICOALIAS_ wins and the ACME_ one
// is ignored with a warning, so a half-migrated deployment fails loudly rather
// than silently taking the old value.

import (
	"log/slog"
	"strings"
	"sync"
)

// legacyEnvPrefix is the retired prefix. Remove this file, and the translation
// it calls, when no deployment still sets an ACME_ variable.
const legacyEnvPrefix = "ACME_"

// legacyWarned makes each deprecation warning print once per process, not once
// per lookup: the loader asks for the same variable several times.
var (
	legacyWarnedMu sync.Mutex
	legacyWarned   = map[string]bool{}
)

func warnLegacy(legacy, canonical string, ignored bool) {
	legacyWarnedMu.Lock()
	defer legacyWarnedMu.Unlock()
	if legacyWarned[legacy] {
		return
	}
	legacyWarned[legacy] = true
	if ignored {
		slog.Warn("deprecated environment variable ignored: "+canonical+" is also set",
			"variable", legacy, "use", canonical)
		return
	}
	slog.Warn("deprecated environment variable: rename it to "+canonical,
		"variable", legacy, "use", canonical)
}

// translateLegacyEnv returns environ with each ACME_<NAME>=value entry rewritten
// as PICOALIAS_<NAME>=value, unless PICOALIAS_<NAME> is already present, in which
// case the ACME_ entry is dropped. Entries for other names pass through as they
// are. Later entries still win, as lookupFrom expects.
func translateLegacyEnv(environ []string) []string {
	set := make(map[string]bool, len(environ))
	for _, kv := range environ {
		if name, _, ok := strings.Cut(kv, "="); ok {
			set[name] = true
		}
	}
	out := make([]string, 0, len(environ))
	for _, kv := range environ {
		name, value, ok := strings.Cut(kv, "=")
		if !ok || !strings.HasPrefix(name, legacyEnvPrefix) {
			out = append(out, kv)
			continue
		}
		canonical := EnvPrefix + strings.TrimPrefix(name, legacyEnvPrefix)
		if set[canonical] {
			warnLegacy(name, canonical, true)
			continue
		}
		warnLegacy(name, canonical, false)
		out = append(out, canonical+"="+value)
		set[canonical] = true
	}
	return out
}

// withLegacyLookup wraps a lookup so that a PICOALIAS_<NAME> that is not set
// falls back to ACME_<NAME>, with the same warning. The name the caller asks for
// is tried first, so an ACME_ placeholder in a file still resolves on its own.
func withLegacyLookup(lookup LookupFunc) LookupFunc {
	return func(name string) (string, bool) {
		if v, ok := lookup(name); ok {
			return v, true
		}
		if strings.HasPrefix(name, EnvPrefix) {
			legacy := legacyEnvPrefix + strings.TrimPrefix(name, EnvPrefix)
			if v, ok := lookup(legacy); ok {
				warnLegacy(legacy, name, false)
				return v, true
			}
		}
		return "", false
	}
}
