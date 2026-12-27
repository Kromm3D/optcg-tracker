-- Hay cartas que permiten copias sin límite (p. ej. OP01-075), así que un mazo
-- puede llevar más de 4 de una misma. El tope de 1..4 de 0001_init.sql hacía
-- fallar la sync de ese mazo. Se amplía a 1..50 (tamaño de un mazo).
-- Idempotente y sin tocar datos.

do $$
declare
  c record;
begin
  -- El nombre del CHECK lo generó Postgres: se busca por la columna que usa.
  for c in
    select con.conname
    from pg_constraint con
    join pg_attribute att
      on att.attrelid = con.conrelid and att.attnum = any (con.conkey)
    where con.conrelid = 'public.deck_cards'::regclass
      and con.contype = 'c'
      and att.attname = 'qty'
  loop
    execute format('alter table public.deck_cards drop constraint %I', c.conname);
  end loop;

  alter table public.deck_cards
    add constraint deck_cards_qty_check check (qty between 1 and 50);
end $$;
