package store

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

// StaffTheme is the instance theme (migration 000014): one row for the whole
// instance. A missing row is the built-in look: an empty Wordmark and Accent,
// no Logo.
type StaffTheme struct {
	Wordmark  string
	Accent    string
	Logo      []byte
	LogoType  string
	UpdatedAt time.Time
	UpdatedBy *string
}

// GetStaffTheme reads the instance theme. A missing row reads as the zero value.
func GetStaffTheme(ctx context.Context, db *gorm.DB) (StaffTheme, error) {
	var t StaffTheme
	err := db.WithContext(ctx).Table("staff_theme").
		Select("coalesce(wordmark, '') as wordmark, coalesce(accent, '') as accent, logo, logo_type, updated_at, updated_by").
		Where("id = 1").Take(&t).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return StaffTheme{}, nil
	}
	return t, err
}

// PatchStaffTheme sets the fields that are not nil. A nil field is left as it
// is, so a patch names only what it changes.
func PatchStaffTheme(ctx context.Context, db *gorm.DB, wordmark, accent *string, by *string) error {
	tx := db.WithContext(ctx)
	if err := tx.Exec("insert into staff_theme (id) values (1) on conflict (id) do nothing").Error; err != nil {
		return err
	}
	return tx.Exec(`update staff_theme
		set wordmark = coalesce(?, wordmark), accent = coalesce(?, accent),
		    updated_at = now(), updated_by = ?
		where id = 1`, wordmark, accent, by).Error
}

// SetStaffThemeLogo stores the logo bytes and their content type.
func SetStaffThemeLogo(ctx context.Context, db *gorm.DB, data []byte, contentType string, by *string) error {
	tx := db.WithContext(ctx)
	if err := tx.Exec("insert into staff_theme (id) values (1) on conflict (id) do nothing").Error; err != nil {
		return err
	}
	return tx.Exec(`update staff_theme
		set logo = ?, logo_type = ?, updated_at = now(), updated_by = ?
		where id = 1`, data, contentType, by).Error
}

// DeleteStaffThemeLogo removes the logo. The built-in mark applies again.
func DeleteStaffThemeLogo(ctx context.Context, db *gorm.DB, by *string) error {
	return db.WithContext(ctx).Exec(`update staff_theme
		set logo = null, logo_type = null, updated_at = now(), updated_by = ?
		where id = 1`, by).Error
}
