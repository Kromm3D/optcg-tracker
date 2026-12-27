-- NO es una migración automática: ejecutar a mano, semanas después de 0007,
-- cuando todos los dispositivos usen una app que lee `collection_costs` y se
-- haya comprobado que los costes están ahí. Borra la copia de seguridad.
-- Se puede repetir. Ejecutar entera en una sola transacción.

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'collection_items' and column_name = 'acquired_unit_price'
  ) then
    if exists (
      select 1 from public.collection_items i
      where (i.acquired_unit_price is not null or i.acquired_at is not null)
        and not exists (
          select 1 from public.collection_costs c
          where c.user_id = i.user_id and c.code = i.code and c.suffix = i.suffix
        )
    ) then
      raise exception 'hay costes sin copiar en collection_costs: ejecuta 0007 antes';
    end if;
    alter table public.collection_items
      drop column acquired_unit_price,
      drop column acquired_at;
  end if;
end $$;
