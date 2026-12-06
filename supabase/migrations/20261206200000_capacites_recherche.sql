-- Capacités trouvées par recherche (6 décembre 2026) : pour les joueurs des championnats que le club ne suit pas
-- (encore), les notes sur 20 tirées de faits publics, avec leurs sources. Une note de la fiche de suivi passe devant.
-- Clé : l'identifiant du joueur dans ligue_joueurs (« <club>-<numéro> »).
-- Partagé comme le recrutement : lecture et écriture pour ceux qui voient Harnes Volley.
create table if not exists public.capacites_recherche (
  joueur_id text primary key,
  activite_id text not null default 'harnes-volley' references public.activites(id) on delete cascade,
  nom text,                                  -- pour relire la table à la main
  capacites jsonb not null default '{}',     -- { qpasse: 18, mental: 17, … } sur 20
  faits text,                                -- ce qui a été trouvé, en une ou deux phrases
  sources jsonb not null default '[]',       -- [{ titre, url }]
  blessures jsonb not null default '[]',     -- [{ periode, texte, url }] : seulement ce que la presse ou le club a publié
  photo text,                                -- lien d'une photo libre (Wikimedia Commons) quand l'appli n'en a pas
  photo_credit text,                         -- auteur et licence de cette photo
  modifie_le timestamptz not null default now()
);
create index if not exists capacites_recherche_activite on public.capacites_recherche (activite_id);

create or replace function public.capacites_recherche_toucher() returns trigger language plpgsql as $$
begin new.modifie_le := now(); return new; end $$;
drop trigger if exists capacites_recherche_toucher on public.capacites_recherche;
create trigger capacites_recherche_toucher before update on public.capacites_recherche
  for each row execute function public.capacites_recherche_toucher();

alter table public.capacites_recherche enable row level security;
drop policy if exists capacites_recherche_partage on public.capacites_recherche;
create policy capacites_recherche_partage on public.capacites_recherche for all to authenticated
  using (public.peut_voir(activite_id)) with check (public.peut_voir(activite_id));
grant select, insert, update, delete on public.capacites_recherche to authenticated, service_role;
