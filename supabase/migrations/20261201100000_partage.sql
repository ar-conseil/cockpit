-- Espace partagé (1er décembre 2026) : le cockpit n'est plus « un seul utilisateur ».
-- Le propriétaire (Antonin) voit tout ; un membre invité ne voit que les projets listés dans membres.activites
-- (ex. Harnes Volley : partenaires, suivis, tâches, rendez-vous classés dans le projet, chiffres et notes).
-- Tout le reste (mails, comptes, Victor, factures, réglages…) reste réservé au propriétaire.

begin;

create table public.membres (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('proprietaire', 'invite')),
  nom text,
  activites text[] not null default '{}',
  cree_le timestamptz not null default now()
);

-- Le propriétaire : le seul compte existant au moment de la migration.
do $$
begin
  if (select count(*) from auth.users) <> 1 then
    raise exception 'Plusieurs comptes existent : désigner le propriétaire à la main avant de rejouer cette migration.';
  end if;
  insert into public.membres (user_id, role, nom) select id, 'proprietaire', 'Antonin' from auth.users;
end $$;

create function public.est_proprietaire() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from membres where user_id = auth.uid() and role = 'proprietaire')
$$;
create function public.peut_voir(projet text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from membres where user_id = auth.uid() and (role = 'proprietaire' or projet = any (activites)))
$$;
revoke all on function public.est_proprietaire(), public.peut_voir(text) from public, anon;
grant execute on function public.est_proprietaire(), public.peut_voir(text) to authenticated, service_role;

alter table public.membres enable row level security;
-- Chaque membre voit la liste des membres (nom et rôle) : sert à confier une tâche à quelqu'un.
create function public.est_membre() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from membres where user_id = auth.uid())
$$;
revoke all on function public.est_membre() from public, anon;
grant execute on function public.est_membre() to authenticated, service_role;
create policy membres_lecture on public.membres for select to authenticated using (public.est_membre());
create policy membres_proprietaire on public.membres for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
grant select, insert, update, delete on public.membres to authenticated;
grant all on public.membres to service_role;

-- Tâche confiée à quelqu'un (Antonin ou Yannick) ; vide = pas de responsable désigné.
alter table public.taches add column if not exists pour uuid references auth.users(id) on delete set null;

-- ---------- Tables partagées : visibles selon le projet ----------
drop policy "proprietaire" on public.activites;
create policy activites_lecture on public.activites for select to authenticated using (public.peut_voir(id));
create policy activites_modif on public.activites for update to authenticated using (public.peut_voir(id)) with check (public.peut_voir(id));
create policy activites_creer on public.activites for insert to authenticated with check (public.est_proprietaire());
create policy activites_suppr on public.activites for delete to authenticated using (public.est_proprietaire());

drop policy "proprietaire" on public.clients;
create policy clients_partage on public.clients for all to authenticated using (public.peut_voir(activite_id)) with check (public.peut_voir(activite_id));
drop policy "proprietaire" on public.suivis;
create policy suivis_partage on public.suivis for all to authenticated using (public.peut_voir(activite_id)) with check (public.peut_voir(activite_id));
drop policy "proprietaire" on public.taches;
create policy taches_partage on public.taches for all to authenticated using (public.peut_voir(activite_id)) with check (public.peut_voir(activite_id));

drop policy "proprietaire" on public.agendas;
create policy agendas_lecture on public.agendas for select to authenticated using (public.peut_voir(activite_id));
create policy agendas_proprietaire on public.agendas for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy "proprietaire" on public.evenements;
create policy evenements_lecture on public.evenements for select to authenticated using (public.peut_voir(coalesce(activite_forcee, activite_id)));
create policy evenements_proprietaire on public.evenements for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());

-- ---------- Tables réservées au propriétaire ----------
drop policy "proprietaire" on public.comptes_agenda;
create policy "proprietaire" on public.comptes_agenda for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy "proprietaire" on public.semaine_type;
create policy "proprietaire" on public.semaine_type for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy "proprietaire" on public.factures;
create policy "proprietaire" on public.factures for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy briefings_proprietaire on public.briefings;
create policy briefings_proprietaire on public.briefings for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy propositions_proprietaire on public.propositions;
create policy propositions_proprietaire on public.propositions for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy recommandations_proprietaire on public.recommandations;
create policy recommandations_proprietaire on public.recommandations for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy production_proprietaire on public.production;
create policy production_proprietaire on public.production for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy tri_mails_proprietaire on public.tri_mails;
create policy tri_mails_proprietaire on public.tri_mails for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy "proprietaire" on public.dictees;
create policy "proprietaire" on public.dictees for select to authenticated using (public.est_proprietaire());
drop policy "proprietaire" on public.reponses;
create policy "proprietaire" on public.reponses for select to authenticated using (public.est_proprietaire());
drop policy signatures_proprietaire on public.signatures;
create policy signatures_proprietaire on public.signatures for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy push_proprietaire on public.push_abonnements;
create policy push_proprietaire on public.push_abonnements for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy evoalys_sync_lecture on public.evoalys_sync;
create policy evoalys_sync_lecture on public.evoalys_sync for select to authenticated using (public.est_proprietaire());
drop policy "proprietaire" on public.conges;
create policy "proprietaire" on public.conges for all to authenticated using (public.est_proprietaire()) with check (public.est_proprietaire());
drop policy "proprietaire" on public.conge_reponses;
create policy "proprietaire" on public.conge_reponses for select to authenticated using (public.est_proprietaire());
drop policy signatures_depot on storage.objects;
create policy signatures_depot on storage.objects for insert to authenticated with check (bucket_id = 'signatures' and public.est_proprietaire());

-- État de Wispr Flow (fonction lancée avec les droits du serveur) : rien pour un invité.
create or replace function public.wispr_etat() returns json language sql security definer set search_path = public as $$
  select case when not public.est_proprietaire() then null else
  json_build_object('connecte', exists(select 1 from wispr_connexion where renouvellement is not null),
    'connecte_le', (select connecte_le from wispr_connexion), 'derniere_synchro', (select derniere_synchro from wispr_connexion),
    'erreur', (select erreur from wispr_connexion),
    'recues', (select count(*) from wispr_vues where pour_victor and vue_le > now() - interval '7 days')) end
$$;

commit;
