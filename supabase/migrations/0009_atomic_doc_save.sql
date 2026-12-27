-- Guarda un mazo o una wishlist (fila y cartas) en una sola transacción. Con
-- varias llamadas sueltas, dos dispositivos subiendo a la vez podían dejar
-- cartas distintas con el mismo `updated_at` (B-22).
--
-- Solo escribe si la versión que llega es más nueva que la guardada. Devuelve
-- 'saved', 'stale' (el servidor tiene una igual o más nueva) o 'foreign' (el id
-- es de otra cuenta). SECURITY INVOKER: mandan las políticas RLS de siempre.
-- Borrar no necesita función: ya es un único DELETE condicionado.
-- Idempotente y sin tocar datos.

create or replace function public.save_deck(doc jsonb, cards jsonb)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.decks := jsonb_populate_record(null::public.decks, doc);
begin
  -- El cliente dice para qué cuenta leyó; si la sesión ya es otra, no se guarda.
  if d.user_id is distinct from auth.uid() then
    raise exception 'session changed' using errcode = '42501';
  end if;

  -- Insertar o actualizar bloquea la fila hasta el final: las cartas no se
  -- entremezclan. (ON CONFLICT DO UPDATE daría un error de RLS con un id ajeno.)
  insert into public.decks (id, user_id, name, leader_id, created_at, updated_at)
  values (d.id, auth.uid(), d.name, d.leader_id, d.created_at, d.updated_at)
  on conflict (id) do nothing;
  if not found then
    update public.decks t
    set name = d.name, leader_id = d.leader_id,
        created_at = d.created_at, updated_at = d.updated_at
    where t.id = d.id and t.user_id = auth.uid() and t.updated_at < d.updated_at;
  end if;
  if not found then
    perform 1 from public.decks t where t.id = d.id and t.user_id = auth.uid();
    return case when found then 'stale' else 'foreign' end;
  end if;

  delete from public.deck_cards c where c.deck_id = d.id;
  insert into public.deck_cards (deck_id, code, qty)
  select d.id, c.code, c.qty
  from jsonb_populate_recordset(null::public.deck_cards, cards) c;
  return 'saved';
end $$;

create or replace function public.save_wishlist(doc jsonb, cards jsonb)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.wishlists := jsonb_populate_record(null::public.wishlists, doc);
begin
  if d.user_id is distinct from auth.uid() then
    raise exception 'session changed' using errcode = '42501';
  end if;

  -- Insertar o actualizar bloquea la fila hasta el final: las cartas no se
  -- entremezclan. (ON CONFLICT DO UPDATE daría un error de RLS con un id ajeno.)
  insert into public.wishlists (id, user_id, name, created_at, updated_at)
  values (d.id, auth.uid(), d.name, d.created_at, d.updated_at)
  on conflict (id) do nothing;
  if not found then
    update public.wishlists t
    set name = d.name, created_at = d.created_at, updated_at = d.updated_at
    where t.id = d.id and t.user_id = auth.uid() and t.updated_at < d.updated_at;
  end if;
  if not found then
    perform 1 from public.wishlists t where t.id = d.id and t.user_id = auth.uid();
    return case when found then 'stale' else 'foreign' end;
  end if;

  delete from public.wishlist_cards c where c.wishlist_id = d.id;
  insert into public.wishlist_cards (wishlist_id, code, suffix, needed, added_at)
  select d.id, c.code, c.suffix, c.needed, c.added_at
  from jsonb_populate_recordset(null::public.wishlist_cards, cards) c;
  return 'saved';
end $$;

revoke execute on function public.save_deck(jsonb, jsonb) from public, anon;
revoke execute on function public.save_wishlist(jsonb, jsonb) from public, anon;
grant execute on function public.save_deck(jsonb, jsonb) to authenticated;
grant execute on function public.save_wishlist(jsonb, jsonb) to authenticated;
