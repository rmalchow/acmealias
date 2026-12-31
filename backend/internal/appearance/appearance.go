// Package appearance is how this instance presents itself: its name, colour and logo.
package appearance

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"

	"gorm.io/gorm"
)

// Brand is the brand as the console receives it, in the shape all pico apps share.
type Brand struct {
	Wordmark      string  `json:"wordmark"`
	LogoURL       *string `json:"logo_url"`
	Accent        string  `json:"accent"`
	BackgroundURL *string `json:"background_url"` // the contract has it; no instance has a background picture yet
}

// DefaultAccent is the colour until another is chosen: the built-in blue of the kit, as the factory default has always been.
const DefaultAccent = "#0b5cad"

// Stored is the appearance as an administrator edits it.
type Stored struct {
	Wordmark string // empty: the default
	Accent   string
	Logo     *Logo
	Rev      int64 // rises with every change
	Brand    Brand // what all this makes

	Changed []string // after Edit: the names of what is different now
}

// Logo says where the picture is and how large.
type Logo struct {
	URL           string
	Width, Height int
}

// Store holds the brand in memory, because every page load needs it and it hardly ever changes. There
// is one server process, so nobody but Edit can have changed it.
type Store struct {
	db       *gorm.DB
	wordmark string
	mu       sync.Mutex // of whoever replaces current
	current  atomic.Pointer[state]
}

type state struct {
	Stored
	png     []byte
	version string
}

// Load reads the brand. wordmark stands in until one is stored.
func Load(ctx context.Context, gdb *gorm.DB, wordmark string) (*Store, error) {
	s := &Store{db: gdb, wordmark: wordmark}
	return s, s.Reload(ctx)
}

// Current is the brand.
func (s *Store) Current() Brand { return s.current.Load().Brand }

// DefaultWordmark is the name while none is stored.
func (s *Store) DefaultWordmark() string { return s.wordmark }

// Logo is the picture and the fingerprint in its address, or nil. It comes from memory: this is asked by
// everybody, also before they sign in.
func (s *Store) Logo() (png []byte, version string) {
	c := s.current.Load()
	return c.png, c.version
}

// Stored reads the appearance from the database, and so what a change has to begin with.
func (s *Store) Stored(ctx context.Context) (Stored, error) {
	c, err := s.read(s.db.WithContext(ctx))
	if err != nil {
		return Stored{}, err
	}
	return c.Stored, nil
}

// Reload reads the brand again.
func (s *Store) Reload(ctx context.Context) error {
	c, err := s.read(s.db.WithContext(ctx))
	if err != nil {
		return err
	}
	s.keep(c)
	return nil
}

// keep puts a state in memory, unless a newer one is there: two changes may end in one order and arrive
// here in the other.
func (s *Store) keep(c *state) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if have := s.current.Load(); have == nil || have.Rev <= c.Rev {
		s.current.Store(c)
	}
}

func (s *Store) read(tx *gorm.DB) (*state, error) {
	c := &state{}
	var width, height *int
	var version *string
	// Without its picture a logo_key means nothing.
	err := tx.Raw("SELECT b.wordmark, b.accent, b.brand_version, l.png, l.width, l.height, l.version FROM instance_brand b"+
		" LEFT JOIN brand_logo l ON l.id = 1 AND l.version = b.logo_key WHERE b.id = 1").Row().
		Scan(&c.Wordmark, &c.Accent, &c.Rev, &c.png, &width, &height, &version)
	if err != nil {
		return nil, fmt.Errorf("appearance: %w", err)
	}
	if version != nil {
		c.setLogo(&picture{c.png, *width, *height, *version})
	}
	c.finish(s.wordmark)
	return c, nil
}

func (c *state) setLogo(p *picture) {
	c.png, c.version, c.Logo = nil, "", nil
	if p != nil {
		// The fingerprint makes another picture another address, so browsers may keep each for ever.
		c.png, c.version = p.png, p.version
		c.Logo = &Logo{"/api/brand/logo?v=" + p.version, p.width, p.height}
	}
}

// finish works out the brand from what is stored.
func (c *state) finish(wordmark string) {
	c.Brand = Brand{Wordmark: c.Wordmark, Accent: c.Accent}
	if c.Wordmark == "" {
		c.Brand.Wordmark = wordmark
	}
	if c.Logo != nil {
		c.Brand.LogoURL = &c.Logo.URL
	}
}
