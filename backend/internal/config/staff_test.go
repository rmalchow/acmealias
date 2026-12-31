package config

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

// staff-activity D1 and the owner's decision on open question 3.
func TestStaffSettingsDefaults(t *testing.T) {
	withEnv(t, nil, "PICOALIAS_STAFF_ADMIN_GROUPS", "PICOALIAS_STAFF_SESSION_MAX_LIFETIME")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(cfg.StaffAdminGroups, []string{"acmealias-admins"}) {
		t.Errorf("StaffAdminGroups = %q, want [acmealias-admins]", cfg.StaffAdminGroups)
	}
	if cfg.StaffSessionMaxLifetime != 2*time.Hour {
		t.Errorf("StaffSessionMaxLifetime = %s, want 2h", cfg.StaffSessionMaxLifetime)
	}
}

func TestStaffAdminGroupsIsAList(t *testing.T) {
	withEnv(t, map[string]string{
		"PICOALIAS_STAFF_ADMIN_GROUPS":         "ops,sre",
		"PICOALIAS_STAFF_SESSION_MAX_LIFETIME": "30m",
	})
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(cfg.StaffAdminGroups, []string{"ops", "sre"}) {
		t.Errorf("StaffAdminGroups = %q, want [ops sre]", cfg.StaffAdminGroups)
	}
	if cfg.StaffSessionMaxLifetime != 30*time.Minute {
		t.Errorf("StaffSessionMaxLifetime = %s, want 30m", cfg.StaffSessionMaxLifetime)
	}
}

// The staff console's address is the origin of the staff redirect URL, and the
// staff API answers only on the staff host: the two must agree (D4).
func TestStaffRedirectMustBeOnTheStaffHost(t *testing.T) {
	withEnv(t, map[string]string{
		"PICOALIAS_STAFF_HOST":              "admin.example.com",
		"PICOALIAS_STAFF_OIDC_REDIRECT_URL": "https://console.example.com/api/admin/auth/callback",
	})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_STAFF_OIDC_REDIRECT_URL") {
		t.Fatalf("err = %v, want a refusal naming PICOALIAS_STAFF_OIDC_REDIRECT_URL", err)
	}

	withEnv(t, map[string]string{
		"PICOALIAS_STAFF_HOST":              "admin.example.com",
		"PICOALIAS_STAFF_OIDC_REDIRECT_URL": "https://admin.example.com/api/admin/auth/callback",
	})
	if err := loadAndValidate(t); err != nil {
		t.Fatalf("matching staff host and redirect refused: %v", err)
	}
}

func TestStaffSessionLifetimeMustBePositive(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_STAFF_SESSION_MAX_LIFETIME": "0s"})
	err := loadAndValidate(t)
	if err == nil || !strings.Contains(err.Error(), "PICOALIAS_STAFF_SESSION_MAX_LIFETIME") {
		t.Fatalf("err = %v, want a refusal naming PICOALIAS_STAFF_SESSION_MAX_LIFETIME", err)
	}
}

// The admin groups are shown in the effective configuration; the staff host
// is not, because customers can read that rendering (D4).
func TestStaffSettingsInTheEffectiveConfiguration(t *testing.T) {
	withEnv(t, map[string]string{"PICOALIAS_STAFF_HOST": "admin.example.com", "PICOALIAS_STAFF_OIDC_CLIENT_SECRET": "staff-s3cret-x"})
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	rec := logRecordAttrs(cfg)
	if !strings.Contains(rec, "staff_admin_groups=[acmealias-admins]") {
		t.Errorf("effective configuration lacks staff_admin_groups: %s", rec)
	}
	if strings.Contains(rec, "admin.example.com") || strings.Contains(rec, "staff-s3cret-x") {
		t.Errorf("effective configuration leaks the staff host or secret: %s", rec)
	}
}
