-- 0007 — lo pagado por cada carta, visible solo para su dueño (B-20).
--
-- RLS decide por filas, no por columnas: quien podía ver una fila de
-- `collection_items` (amigo, o cualquiera con cuenta si la colección es
-- pública) podía leer también `acquired_unit_price` / `acquired_at`. 0005 solo
-- lo cerró para `anon`.
--
-- Los costes pasan a `collection_costs`, que solo lee y escribe su dueño. Las
-- columnas antiguas SE CONSERVAN (copia de seguridad) pero la API ya no puede
-- leerlas ni escribirlas; se borran más adelante a mano con
-- supabase/followups/drop_legacy_collection_cost_columns.sql.
--
-- Efecto en versiones antiguas de la app: su sync de colección falla con
-- "permission denied" (y, al iniciar sesión, no sigue con el resto) sin perder
-- ni borrar nada. Se arregla actualizando la app.
--
-- Ejecutar entera en una sola transacción. Se puede repetir.

create table if not exists public.collection_costs (
  user_id             uuid not null references public.profiles(id) on delete cascade,
  code                text not null,
  suffix              text not null default '',
  -- Coste POR COPIA en EUR. Borrar un coste es dejar la fila con nulls, no
  -- borrarla: así la app distingue "lo quité" de "este aún no se ha subido".
  acquired_unit_price numeric(10,2),
  acquired_at         timestamptz,
  -- `updated_at` del item al que corresponde el coste. 'epoch' = copiado por
  -- esta migración: nunca pisa un coste que el dispositivo ya tenga.
  updated_at          timestamptz not null default now(),
  primary key (user_id, code, suffix)
);

alter table public.collection_costs enable row level security;

drop policy if exists collection_costs_select on public.collection_costs;
create policy collection_costs_select on public.collection_costs
  for select to authenticated using (user_id = auth.uid());
drop policy if exists collection_costs_insert on public.collection_costs;
create policy collection_costs_insert on public.collection_costs
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists collection_costs_update on public.collection_costs;
create policy collection_costs_update on public.collection_costs
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists collection_costs_delete on public.collection_costs;
create policy collection_costs_delete on public.collection_costs
  for delete to authenticated using (user_id = auth.uid());

-- Supabase concede todo por defecto a anon y authenticated en tablas nuevas.
revoke all on public.collection_costs from anon, authenticated;
grant select, insert, update, delete on public.collection_costs to authenticated;

-- Se revoca antes de copiar, para que no entre ningún coste entre medias. Un
-- permiso de tabla no se puede recortar por columna: se retira entero y se
-- devuelve sobre las demás columnas.
-- OJO: una columna nueva en collection_items necesita su grant aquí (y en 0005
-- si es pública).
revoke select, insert, update on public.collection_items from anon, authenticated;
grant select (user_id, code, suffix, count, updated_at, condition, language, graded_company, graded_grade)
  on public.collection_items to anon, authenticated;
grant insert (user_id, code, suffix, count, updated_at, condition, language, graded_company, graded_grade),
      update (user_id, code, suffix, count, updated_at, condition, language, graded_company, graded_grade)
  on public.collection_items to authenticated;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'collection_items' and column_name = 'acquired_unit_price'
  ) then
    insert into public.collection_costs (user_id, code, suffix, acquired_unit_price, acquired_at, updated_at)
    select user_id, code, suffix, acquired_unit_price, acquired_at, 'epoch'
    from public.collection_items
    where acquired_unit_price is not null or acquired_at is not null
    on conflict (user_id, code, suffix) do nothing;
  end if;
end $$;
