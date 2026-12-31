package appearance

import (
	"context"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

const maxWordmark = 64 // characters, as picogit has it

// Changes are what is to change; nil is left as it is.
type Changes struct {
	Rev      int64 // of the state the person saw
	Wordmark *string
	Accent   *string
	Logo     *[]byte // the uploaded file; empty: no logo any more

	// Record, when set, runs in the transaction of a change that happened, after it is written: the audit
	// entry goes in with the change or not at all. picogit has no such hook; picoalias keeps its audit trail.
	Record func(tx *gorm.DB, before, after Stored) error
}

// Field names one refused value and why, in the words of picogit's API ("too_long", "format", ...).
type Field struct {
	Name string `json:"name"`
	Code string `json:"code"`
}

// Problem is a refusal: Code is "validation" (with Fields) or "conflict".
type Problem struct {
	Code   string
	Fields []Field
}

func (p *Problem) Error() string { return p.Code }

var colour = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func checkWordmark(text string) string {
	switch {
	case utf8.RuneCountInString(text) > maxWordmark:
		return "too_long"
	case strings.ContainsFunc(text, func(c rune) bool {
		// A direction character could turn round what everybody reads in the top bar.
		return unicode.IsControl(c) || unicode.In(c, unicode.Zl, unicode.Zp, unicode.Bidi_Control)
	}):
		return "format"
	}
	return ""
}

// Edit changes the appearance, all that c names or nothing, unless somebody else has done so since the
// state of c.Rev. The caller has checked that the person may administer the instance.
func (s *Store) Edit(ctx context.Context, c Changes) (Stored, error) {
	var logo *picture
	var fields []Field
	if c.Wordmark != nil {
		text := strings.TrimSpace(*c.Wordmark)
		c.Wordmark = &text
		if code := checkWordmark(text); code != "" {
			fields = append(fields, Field{"wordmark", code})
		}
	}
	if c.Accent != nil {
		text := strings.ToLower(*c.Accent)
		c.Accent = &text
		if !colour.MatchString(text) {
			fields = append(fields, Field{"accent", "format"})
		}
	}
	if c.Logo != nil && len(*c.Logo) > 0 {
		var code string
		var err error
		if logo, code, err = drawn(ctx, *c.Logo); err != nil {
			return Stored{}, err
		} else if code != "" {
			fields = append(fields, Field{"logo", code})
		}
	}
	if len(fields) > 0 {
		return Stored{}, &Problem{Code: "validation", Fields: fields}
	}

	var now *state
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) (err error) {
		var did []string
		if now, err = s.read(tx); err != nil {
			return err
		}
		before := now.Stored
		if now.Rev != c.Rev {
			return &Problem{Code: "conflict"}
		}
		if c.Wordmark != nil && *c.Wordmark != now.Wordmark {
			now.Wordmark, did = *c.Wordmark, append(did, "wordmark")
		}
		if c.Accent != nil && *c.Accent != now.Accent {
			now.Accent, did = *c.Accent, append(did, "accent")
		}
		var key *string
		if now.version != "" {
			key = &now.version
		}
		newLogo := c.Logo != nil && (logo == nil) != (now.Logo == nil) || logo != nil && logo.version != now.version
		if newLogo {
			key, did = nil, append(did, "logo")
			if logo != nil {
				key = &logo.version
			}
		}
		if len(did) == 0 {
			return nil
		}
		now.Changed = did
		u := tx.Exec("UPDATE instance_brand SET wordmark = ?, accent = ?, logo_key = ?, brand_version = brand_version + 1 WHERE id = 1 AND brand_version = ?",
			now.Wordmark, now.Accent, key, c.Rev)
		if u.Error != nil {
			return u.Error
		}
		if u.RowsAffected == 0 { // somebody was faster by a moment
			return &Problem{Code: "conflict"}
		}
		now.Rev++
		if newLogo {
			now.setLogo(logo)
			if err := tx.Exec("DELETE FROM brand_logo WHERE id = 1").Error; err != nil {
				return err
			}
			if logo != nil {
				if err := tx.Exec("INSERT INTO brand_logo (id, png, width, height, version) VALUES (1, ?, ?, ?, ?)", logo.png, logo.width, logo.height, logo.version).Error; err != nil {
					return err
				}
			}
		}
		if c.Record != nil {
			now.finish(s.wordmark)
			return c.Record(tx, before, now.Stored)
		}
		return nil
	})
	if err != nil {
		return Stored{}, err
	}
	now.finish(s.wordmark)
	s.keep(now)
	return now.Stored, nil
}
