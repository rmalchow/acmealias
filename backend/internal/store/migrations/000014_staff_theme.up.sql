-- The instance theme, as the staff console shows it (staff theming).
--
-- One row for the whole instance: every staff member and every customer sees
-- the same brand, so an operator can brand their own instance. The factory
-- default lives in the code (the AcmeAlias wordmark, the built-in mark, the
-- staff violet). A value here overrides it; an empty wordmark or accent, or a
-- missing logo, means the factory value applies.
--
-- The logo is stored in the database, not on disk, so a backup of the database
-- is a complete backup of the instance's look.
create table staff_theme (
  id          smallint primary key default 1 check (id = 1),
  wordmark    text not null default '' check (char_length(wordmark) <= 60),
  accent      text not null default '' check (accent = '' or accent ~ '^#[0-9a-fA-F]{6}$'),
  logo        bytea null,
  logo_type   text null check (logo_type is null or logo_type in ('image/png', 'image/jpeg', 'image/webp')),
  updated_at  timestamp with time zone not null default now(),
  updated_by  text null
);
