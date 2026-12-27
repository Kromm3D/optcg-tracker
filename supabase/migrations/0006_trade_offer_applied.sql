-- 0006 — idempotencia al aplicar un trade aceptado a la colección.
--
-- applyAcceptedOffer() (lib/tradeOffers.ts) resta/suma cartas en la colección
-- local cuando el usuario confirma "ya se hizo el intercambio físico". No
-- había ningún registro de que ya se había aplicado: FriendProfileScreen
-- ofrecía el botón "Apply to collection" indefinidamente en toda oferta
-- aceptada, en todos los dispositivos, así que un doble tap (o reabrir la
-- oferta desde otro móvil) volvía a mover las cartas.
--
-- El guard es una columna por parte: la oferta la aplican las DOS personas,
-- cada una a su colección, así que una sola columna compartida dejaría a la
-- segunda sin botón. `from_applied_at` la escribe el proponente y
-- `to_applied_at` el destinatario, la primera vez que cada uno aplica.

alter table trade_offers add column if not exists from_applied_at timestamptz;
alter table trade_offers add column if not exists to_applied_at timestamptz;

-- El trigger original rechazaba CUALQUIER update sobre una oferta que ya
-- hubiese salido de 'pending' — bloquearía también el update que sólo marca
-- como aplicada una oferta 'accepted'. Se relaja: en una oferta resuelta no
-- cambia el status ni nada más que la marca propia.
create or replace function trade_offer_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status <> 'pending' then
    if new.status <> old.status then
      raise exception 'trade offer is already %', old.status;
    end if;
    new.note         := old.note;
    new.created_at   := old.created_at;
    new.responded_at := old.responded_at;
  end if;

  if new.from_applied_at is distinct from old.from_applied_at and auth.uid() <> old.from_user then
    raise exception 'only the sender can set from_applied_at';
  end if;
  if new.to_applied_at is distinct from old.to_applied_at and auth.uid() <> old.to_user then
    raise exception 'only the recipient can set to_applied_at';
  end if;

  if new.status = 'cancelled' and new.status <> old.status and auth.uid() <> old.from_user then
    raise exception 'only the sender can cancel an offer';
  end if;

  if new.status in ('accepted', 'declined') and new.status <> old.status and auth.uid() <> old.to_user then
    raise exception 'only the recipient can accept or decline an offer';
  end if;

  -- Las partes y las líneas no se renegocian in situ: se cancela y se manda
  -- otra. Así el histórico dice de verdad qué se acordó.
  new.from_user := old.from_user;
  new.to_user   := old.to_user;
  if new.status <> old.status then
    new.responded_at := now();
  end if;
  return new;
end $$;
