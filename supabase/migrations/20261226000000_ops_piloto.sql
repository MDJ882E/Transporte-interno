-- Piloto en seco (Lovable + Supabase): registro de operaciones de la app simulada.
-- Cada fila es una operación (crear viaje, dejar vacíos, etc.); cada equipo rehace el estado del día
-- reproduciéndolas en orden. `coleccion` es 'maestros_ops' (usuarios, cuentas, equipos, productos)
-- o 'dias/AAAA-MM-DD/ops' (lo demás, por día).
create table if not exists public.ops (
  id text primary key,
  coleccion text not null,
  ts bigint not null,
  op jsonb not null,
  creado timestamptz not null default now()
);
create index if not exists ops_coleccion_ts on public.ops (coleccion, ts);

-- Solo para el piloto en seco: cualquiera con la clave pública de la app puede leer y agregar
-- operaciones, pero nadie puede cambiarlas ni borrarlas. Antes de operar con datos reales se reemplaza
-- por la API con autenticación (ver docs/).
alter table public.ops enable row level security;
drop policy if exists "piloto lee" on public.ops;
create policy "piloto lee" on public.ops for select to anon, authenticated using (true);
drop policy if exists "piloto agrega" on public.ops;
create policy "piloto agrega" on public.ops for insert to anon, authenticated
  with check (length(id) between 1 and 100 and pg_column_size(op) < 20000);

-- Tiempo real: los demás equipos reciben cada operación nueva al instante.
do $$
begin
  alter publication supabase_realtime add table public.ops;
exception when duplicate_object then null;
end $$;
