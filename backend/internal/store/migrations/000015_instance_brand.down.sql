create table staff_theme (
  id          smallint primary key default 1 check (id = 1),
  wordmark    text not null default '' check (char_length(wordmark) <= 60),
  accent      text not null default '' check (accent = '' or accent ~ '^#[0-9a-fA-F]{6}$'),
  logo        bytea null,
  logo_type   text null check (logo_type is null or logo_type in ('image/png', 'image/jpeg', 'image/webp')),
  updated_at  timestamp with time zone not null default now(),
  updated_by  text null
);
insert into staff_theme (id, wordmark, accent)
  select 1, wordmark, case when accent = '#0b5cad' then '' else accent end from instance_brand where id = 1;
drop table if exists brand_logo;
drop table if exists instance_brand;
