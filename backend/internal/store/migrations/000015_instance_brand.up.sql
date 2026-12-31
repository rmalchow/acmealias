-- The instance's look as picogit keeps it (its appearance store): one row for the whole instance, and one
-- row for its logo. brand_version rises with every change and is the rev a change must name; logo_key is
-- the fingerprint of the logo in brand_logo, so a changed picture has a new address and browsers may keep
-- each one for ever. The factory default is in the code: an empty wordmark is the product name.
--
-- The logo is re-drawn by the server before it is stored (as PNG, at most 640 x 128), so the rows here
-- are never the uploaded file itself.
create table instance_brand (
  id             smallint primary key default 1 check (id = 1),
  wordmark       text not null default '' check (char_length(wordmark) <= 64),
  accent         text not null default '#0b5cad' check (accent ~ '^#[0-9a-f]{6}$'),
  logo_key       text null,
  brand_version  bigint not null default 0
);

create table brand_logo (
  id       smallint primary key default 1 check (id = 1),
  png      bytea not null,
  width    integer not null check (width > 0),
  height   integer not null check (height > 0),
  version  text not null
);

-- The staff theme's wordmark and accent carry over; its logo does not (it was not re-drawn), so the
-- operator uploads it again on the Appearance page.
insert into instance_brand (id, wordmark, accent)
  select 1, coalesce(wordmark, ''), case when accent is null or accent = '' then '#0b5cad' else lower(accent) end
  from staff_theme where id = 1;
insert into instance_brand (id) values (1) on conflict (id) do nothing;

drop table staff_theme;
