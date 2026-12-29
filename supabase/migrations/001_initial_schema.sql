-- Migração inicial do banco RotaBoa (Supabase)

create table if not exists profiles (
  id uuid references auth.users not null primary key,
  email text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create table if not exists routes (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references profiles(id) not null,
  name text not null,
  tipo text check (tipo in ('gastronomico','geral')) not null,
  meio text check (meio in ('carro','pe','bicicleta','transporte_publico')) not null,
  tempo_orcamento_min integer not null,
  tempo_total_min integer,
  origem jsonb,
  destino jsonb,
  polyline text,
  created_at timestamp with time zone default now() not null
);

create table if not exists route_stops (
  id uuid default gen_random_uuid() primary key,
  route_id uuid references routes(id) on delete cascade not null,
  ordem integer not null,
  poi_id text not null,
  poi_nome text not null,
  poi_categoria text,
  lat double precision not null,
  lng double precision not null,
  chegada_prevista timestamp with time zone,
  saida_prevista timestamp with time zone,
  tempo_deslocamento_min integer,
  visitado boolean default false
);

create table if not exists user_prefs (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references profiles(id) not null unique,
  meio_padrao text default 'carro',
  tempo_visita_restaurante_min integer default 60,
  tempo_visita_atracao_min integer default 45,
  created_at timestamp with time zone default now() not null
);

-- Row Level Security
alter table profiles enable row level security;
alter table routes enable row level security;
alter table route_stops enable row level security;
alter table user_prefs enable row level security;

create policy "Users can access own profile" on profiles
  for all using (auth.uid() = id);

create policy "Users can access own routes" on routes
  for all using (auth.uid() = user_id);

create policy "Users can access own route stops" on route_stops
  for all using (
    auth.uid() = (select user_id from routes where id = route_id)
  );

create policy "Users can access own prefs" on user_prefs
  for all using (auth.uid() = user_id);
