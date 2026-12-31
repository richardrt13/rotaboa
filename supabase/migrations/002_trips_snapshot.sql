-- Migração 002: Snapshot de roteiros multi-dia e links curtos compartilháveis (Opção B)
-- Mantém as tabelas legadas (profiles, routes, route_stops, user_prefs) intactas.

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  short_code text not null unique check (short_code ~ '^[A-Za-z0-9_-]{6,16}$'),
  title text not null check (char_length(title) between 1 and 200),
  snapshot jsonb not null check (
    jsonb_typeof(snapshot) = 'object'
    and octet_length(snapshot::text) <= 250000
  ),
  owner_id uuid references public.profiles(id) on delete set null,
  is_public boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create index if not exists trips_owner_id_idx
  on public.trips (owner_id)
  where owner_id is not null;

create index if not exists trips_created_at_idx
  on public.trips (created_at desc);

-- Trigger para manter updated_at atualizado
create or replace function public.set_trips_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_trips_updated_at on public.trips;
create trigger trg_trips_updated_at
  before update on public.trips
  for each row
  execute function public.set_trips_updated_at();

-- Row Level Security
-- Anon não recebe SELECT/UPDATE/DELETE amplo na tabela (evita listagem ou sobrescrita de roteiros alheios).
-- A leitura/criação pública acontece pelas RPCs seguras abaixo, e donos autenticados têm acesso total às próprias linhas.
alter table public.trips enable row level security;

drop policy if exists "Owners can select own trips" on public.trips;
create policy "Owners can select own trips"
  on public.trips
  for select
  using (auth.uid() = owner_id);

drop policy if exists "Owners can insert own trips" on public.trips;
create policy "Owners can insert own trips"
  on public.trips
  for insert
  with check (auth.uid() = owner_id);

drop policy if exists "Owners can update own trips" on public.trips;
create policy "Owners can update own trips"
  on public.trips
  for update
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "Owners can delete own trips" on public.trips;
create policy "Owners can delete own trips"
  on public.trips
  for delete
  using (auth.uid() = owner_id);

-- RPC pública para criar um snapshot compartilhável com short_code único gerado no Postgres.
create or replace function public.create_shared_trip(
  p_title text,
  p_snapshot jsonb
)
returns table (
  id uuid,
  short_code text,
  created_at timestamp with time zone
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_title text := left(btrim(coalesce(p_title, 'Roteiro RotaBoa')), 200);
  v_code text;
  v_attempt integer := 0;
  v_alphabet constant text := '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes bytea;
  v_i integer;
  v_row public.trips%rowtype;
begin
  if v_title = '' then
    v_title := 'Roteiro RotaBoa';
  end if;

  if p_snapshot is null or jsonb_typeof(p_snapshot) <> 'object' then
    raise exception 'snapshot deve ser um objeto JSON válido' using errcode = '22023';
  end if;

  if octet_length(p_snapshot::text) > 250000 then
    raise exception 'snapshot excede o limite de 250 KB' using errcode = '22001';
  end if;

  loop
    v_attempt := v_attempt + 1;
    if v_attempt > 8 then
      raise exception 'não foi possível gerar um código único para o roteiro';
    end if;

    v_bytes := gen_random_bytes(8);
    v_code := '';
    for v_i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_i) % length(v_alphabet)) + 1, 1);
    end loop;

    begin
      insert into public.trips (short_code, title, snapshot, owner_id, is_public)
      values (v_code, v_title, p_snapshot, auth.uid(), true)
      returning * into v_row;
      exit;
    exception when unique_violation then
      -- Tenta novamente se houver colisão improvável
    end;
  end loop;

  return query select v_row.id, v_row.short_code, v_row.created_at;
end;
$$;

-- RPC pública para buscar UM roteiro público por short_code exato (impede listagem em massa).
create or replace function public.get_trip_by_short_code(p_code text)
returns table (
  id uuid,
  short_code text,
  title text,
  snapshot jsonb,
  created_at timestamp with time zone,
  updated_at timestamp with time zone
)
language sql
security definer
set search_path = public
as $$
  select t.id, t.short_code, t.title, t.snapshot, t.created_at, t.updated_at
  from public.trips t
  where t.short_code = btrim(p_code)
    and t.is_public = true
  limit 1;
$$;

grant execute on function public.create_shared_trip(text, jsonb) to anon, authenticated;
grant execute on function public.get_trip_by_short_code(text) to anon, authenticated;
