-- SemApp Fase 5: datos colaborativos anónimos (CrowdEstimateProvider).
-- Sin usuarios ni ids de dispositivo: ninguna tabla guarda quién envió qué.
-- Todo se borra a los 30 días como mucho (la API ejecuta la purga cada hora).

-- Trazas en bruto, ya recortadas 300 m por cada extremo.
create table if not exists crowd_traces (
  id          bigserial primary key,
  received_at timestamptz not null default now(),
  points      jsonb not null                 -- [{t, lat, lon, speed, heading, accuracy}]
);
create index if not exists crowd_traces_received_idx on crowd_traces (received_at);

-- Paradas/arranques/pasos deducidos de las trazas, por aproximación.
create table if not exists crowd_events (
  approach_id text not null references approaches(id) on delete cascade,
  kind        text not null check (kind in ('green_onset', 'red_seen', 'green_seen')),
  t           timestamptz not null
);
create index if not exists crowd_events_approach_t_idx on crowd_events (approach_id, t);
create index if not exists crowd_events_t_idx on crowd_events (t);

-- Validación: ¿acertó la predicción al cruzar? Por aproximación y fuente.
create table if not exists crowd_crossings (
  approach_id text not null references approaches(id) on delete cascade,
  signal_id   text not null,
  source      text not null check (source in ('official', 'estimate', 'mock')),
  hit         boolean not null,
  t           timestamptz not null
);
create index if not exists crowd_crossings_t_idx on crowd_crossings (t);
