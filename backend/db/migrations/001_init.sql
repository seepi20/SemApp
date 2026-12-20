-- SemApp: catálogo de semáforos y aproximaciones (PostgreSQL + PostGIS).
-- docker-compose lo ejecuta al crear la base (docker-entrypoint-initdb.d).

create extension if not exists postgis;

-- Un semáforo = un nodo (o grupo de nodos) highway=traffic_signals de OSM.
create table if not exists signals (
  id         text primary key,                -- id del primer nodo OSM del grupo
  geom       geography(Point, 4326) not null,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);
create index if not exists signals_geom_idx on signals using gist (geom);

-- Cada sentido de llegada a un semáforo tiene su propia fase.
create table if not exists approaches (
  id         text primary key,                -- `${signal_id}@${rumbo}`
  signal_id  text not null references signals(id) on delete cascade,
  heading    real not null check (heading >= 0 and heading < 360),
  created_at timestamptz not null default now()
);
create index if not exists approaches_signal_idx on approaches (signal_id);

-- Fases 5-6: correspondencia con los ids de cada proveedor oficial.
create table if not exists approach_provider_refs (
  approach_id text not null references approaches(id) on delete cascade,
  provider    text not null,                  -- 'dgt30', 'municipal:malaga', …
  external_id text not null,
  primary key (approach_id, provider)
);
