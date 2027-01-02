-- NizuGym: guildas online no Supabase
--
-- Como aplicar:
--   1. Abra o projeto no Supabase (https://jpihhoqwizjsiyjobvor.supabase.co)
--   2. Menu lateral: SQL Editor -> New query
--   3. Cole todo este arquivo e clique em Run
--
-- Pode rodar mais de uma vez: tabelas, índices e políticas são recriados/atualizados
-- sem apagar guildas existentes.
--
-- Observação: o app usa a chave publicável (publishable/anon) no cliente. As políticas
-- abaixo deixam qualquer pessoa com o app ler e gravar guildas, que é o esperado para
-- um ranking entre amigos. Não guarde dados sensíveis aqui.

create extension if not exists pgcrypto;

create table if not exists public.guilds (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  admin_id text not null check (char_length(admin_id) between 1 and 64),
  admin_name text not null check (char_length(admin_name) between 1 and 30),
  created_at timestamptz not null default now()
);

create table if not exists public.guild_members (
  guild_id uuid not null references public.guilds(id) on delete cascade,
  player_id text not null check (char_length(player_id) between 1 and 64),
  name text not null check (char_length(name) between 1 and 30),
  dias integer not null default 0 check (dias >= 0),
  vol_semana double precision not null default 0 check (vol_semana >= 0),
  vol_total double precision not null default 0 check (vol_total >= 0),
  streak integer not null default 0 check (streak >= 0),
  meta_pct double precision not null default 0 check (meta_pct >= 0 and meta_pct <= 100),
  avatar text not null default '',
  updated_at timestamptz not null default now(),
  primary key (guild_id, player_id)
);

alter table public.guild_members
  add column if not exists avatar text not null default '';

alter table public.guild_members
  drop constraint if exists guild_members_avatar_len;
alter table public.guild_members
  add constraint guild_members_avatar_len check (char_length(avatar) <= 200000);

create index if not exists guild_members_player_idx on public.guild_members (player_id);
create index if not exists guilds_name_idx on public.guilds (lower(name));

alter table public.guilds enable row level security;
alter table public.guild_members enable row level security;

drop policy if exists "guilds_read" on public.guilds;
drop policy if exists "guilds_insert" on public.guilds;
drop policy if exists "guilds_update" on public.guilds;
drop policy if exists "guilds_delete" on public.guilds;

create policy "guilds_read" on public.guilds
  for select to anon, authenticated using (true);

create policy "guilds_insert" on public.guilds
  for insert to anon, authenticated with check (true);

create policy "guilds_update" on public.guilds
  for update to anon, authenticated using (true) with check (true);

create policy "guilds_delete" on public.guilds
  for delete to anon, authenticated using (true);

drop policy if exists "guild_members_read" on public.guild_members;
drop policy if exists "guild_members_insert" on public.guild_members;
drop policy if exists "guild_members_update" on public.guild_members;
drop policy if exists "guild_members_delete" on public.guild_members;

create policy "guild_members_read" on public.guild_members
  for select to anon, authenticated using (true);

create policy "guild_members_insert" on public.guild_members
  for insert to anon, authenticated with check (true);

create policy "guild_members_update" on public.guild_members
  for update to anon, authenticated using (true) with check (true);

create policy "guild_members_delete" on public.guild_members
  for delete to anon, authenticated using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.guilds to anon, authenticated;
grant select, insert, update, delete on public.guild_members to anon, authenticated;

notify pgrst, 'reload schema';
