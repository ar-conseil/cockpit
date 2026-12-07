-- Effacer n'importe quel rendez-vous (7 décembre 2026).
-- Un rendez-vous d'un agenda en lecture seule (abonnement iCal, comme l'Outlook d'Evoa) ne peut pas être effacé à la source :
-- le cockpit l'« efface » chez lui (colonne masque). La synchro ne réécrit jamais cette colonne (absente de son upsert),
-- donc il reste effacé tant qu'il existe dans son agenda d'origine.
-- Les invitations annulées (titre « Annulé : … », « Canceled: … ») sont écartées d'office.
-- Dans les deux cas, annule = true : Victor (victor_evenements, victor_contexte, victor.py), la journée organisée, l'assistant,
-- la dictée et le site les ignorent déjà.
alter table public.evenements add column if not exists masque boolean not null default false;
grant update (masque) on public.evenements to authenticated;

create or replace function public.evenements_annule() returns trigger
language plpgsql set search_path = public as $$
begin
  new.annule := new.masque or coalesce(new.titre, '') ~* '^\s*(annul(é|e|ée|ee)|cancell?ed)\s*:';
  return new;
end $$;

drop trigger if exists evenements_annule on public.evenements;
create trigger evenements_annule before insert or update on public.evenements
  for each row execute function public.evenements_annule();

-- Rendez-vous déjà en base : recalcul une fois
update public.evenements set annule = annule;
