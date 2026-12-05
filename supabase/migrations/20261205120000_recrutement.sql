-- Recrutement (5 décembre 2026) : joueurs suivis par le club (Harnes Volley), comme un logiciel de recruteur.
-- Une fiche par joueur : identité, poste, équipe actuelle, prix demandé, agent, points forts, vidéos, statistiques, suivi.
-- Partagé comme les partenaires : chacun voit et modifie les joueurs des projets qu'il peut voir (peut_voir).
-- Jamais envoyé à l'appli du club ni lu par Victor.
create table if not exists public.joueurs (
  id uuid primary key default gen_random_uuid(),
  activite_id text not null references public.activites(id) on delete cascade,
  prenom text,
  nom text not null,
  poste text,                                -- passeur, pointu, receptionneur-attaquant, central, libero
  statut text not null default 'repere',     -- repere, observe, contacte, negociation, offre, signe, ecarte
  prix numeric,                              -- prix demandé (salaire mensuel net)
  note smallint check (note between 0 and 5),
  prochaine_action text,
  prochaine_action_le date,
  donnees jsonb not null default '{}',       -- tout le reste : naissance, taille, équipe, agent, vidéos, statistiques, échanges…
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now()
);
create index if not exists joueurs_activite on public.joueurs (activite_id);

create or replace function public.joueurs_toucher() returns trigger language plpgsql as $$
begin new.modifie_le := now(); return new; end $$;
drop trigger if exists joueurs_toucher on public.joueurs;
create trigger joueurs_toucher before update on public.joueurs for each row execute function public.joueurs_toucher();

alter table public.joueurs enable row level security;
drop policy if exists joueurs_partage on public.joueurs;
create policy joueurs_partage on public.joueurs for all to authenticated
  using (public.peut_voir(activite_id)) with check (public.peut_voir(activite_id));
grant select, insert, update, delete on public.joueurs to authenticated, service_role;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'joueurs') then
    alter publication supabase_realtime add table public.joueurs;
  end if;
end $$;
