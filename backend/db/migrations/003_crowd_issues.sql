-- SemApp: avisos manuales de semáforos sin datos (apagado/intermitente o
-- inexistente). Sin usuarios ni ids de dispositivo. Se borran a los 30 días
-- como mucho (misma purga que el resto de datos colaborativos).
create table if not exists crowd_issues (
  signal_id text not null,
  kind      text not null check (kind in ('off', 'missing')),
  t         timestamptz not null
);
create index if not exists crowd_issues_signal_t_idx on crowd_issues (signal_id, t);
create index if not exists crowd_issues_t_idx on crowd_issues (t);
