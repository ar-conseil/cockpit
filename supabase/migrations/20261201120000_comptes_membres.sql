-- Comptes des membres invités (1er décembre 2026) : un invité (ex. Yannick pour Harnes Volley) branche sa boîte mail et son agenda.
--  - comptes_agenda.membre_id : le compte appartient à ce membre (vide = compte du propriétaire, comme avant).
--    usage « membre » : une seule connexion pour son agenda et sa boîte. Fournisseur « ionos » : boîte IMAP dont le mot de passe
--    est gardé chiffré dans Vault (jamais lisible par le navigateur, lu seulement par les fonctions serveur).
--  - agendas.membre_id : agenda d'un membre. Il ne rejoint le projet (activite_id) que si le membre le partage (actif) ;
--    un agenda non partagé n'est visible que de lui, ni des autres invités ni du propriétaire.
--  - Chaque membre ne voit que ses comptes. Le propriétaire ne voit pas les comptes des invités. Victor, le tri des boîtes,
--    la recherche et le congé ne lisent que les comptes du propriétaire (usage « agenda » ou « mail »).

begin;

create extension if not exists supabase_vault with schema vault;

-- ---------- Colonnes ----------
alter table public.comptes_agenda add column if not exists membre_id uuid references auth.users(id) on delete cascade;
alter table public.comptes_agenda add column if not exists mdp_secret uuid;   -- identifiant du mot de passe IONOS dans Vault
alter table public.agendas add column if not exists membre_id uuid references auth.users(id) on delete cascade;

-- Anciennes contraintes sur fournisseur et usage (noms donnés par Postgres) : remplacées
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.comptes_agenda'::regclass and contype = 'c'
    and (pg_get_constraintdef(oid) ilike '%fournisseur%' or pg_get_constraintdef(oid) ilike '%usage%') loop
    execute format('alter table public.comptes_agenda drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.comptes_agenda add constraint comptes_agenda_fournisseur_check check (fournisseur in ('google', 'microsoft', 'ionos'));
alter table public.comptes_agenda add constraint comptes_agenda_usage_check check (usage in ('agenda', 'mail', 'membre'));
alter table public.comptes_agenda add constraint comptes_agenda_membre_check
  check ((usage = 'membre') = (membre_id is not null) and (fournisseur <> 'ionos' or usage = 'membre'));
alter table public.agendas add constraint agendas_membre_partage check (membre_id is null or actif or activite_id is null);

grant select (membre_id) on public.comptes_agenda to authenticated;
grant select (membre_id) on public.agendas to authenticated;
grant all on public.comptes_agenda, public.agendas to service_role;

-- ---------- Règles d'accès ----------
create or replace function public.agenda_visible(proprio uuid, partage boolean) returns boolean language sql stable as $$
  select proprio is null or partage or proprio = auth.uid()
$$;

drop policy "proprietaire" on public.comptes_agenda;
create policy comptes_proprietaire on public.comptes_agenda for all to authenticated
  using (public.est_proprietaire() and membre_id is null) with check (public.est_proprietaire() and membre_id is null);
create policy comptes_membre_lecture on public.comptes_agenda for select to authenticated using (membre_id = auth.uid());
create policy comptes_membre_retrait on public.comptes_agenda for delete to authenticated using (membre_id = auth.uid());

-- Agendas : ceux du projet (sauf un agenda de membre non partagé), et les siens. Seul le propriétaire modifie les siens ;
-- un membre choisit ce qu'il partage par la fonction mes-comptes.
drop policy agendas_lecture on public.agendas;
create policy agendas_lecture on public.agendas for select to authenticated
  using (public.peut_voir(activite_id) and public.agenda_visible(membre_id, actif));
drop policy agendas_proprietaire on public.agendas;
create policy agendas_proprietaire_lecture on public.agendas for select to authenticated
  using (public.est_proprietaire() and public.agenda_visible(membre_id, actif));
create policy agendas_proprietaire_ajout on public.agendas for insert to authenticated
  with check (public.est_proprietaire() and membre_id is null);
create policy agendas_proprietaire_modif on public.agendas for update to authenticated
  using (public.est_proprietaire() and membre_id is null) with check (public.est_proprietaire() and membre_id is null);
create policy agendas_proprietaire_suppr on public.agendas for delete to authenticated
  using (public.est_proprietaire() and membre_id is null);
create policy agendas_membre on public.agendas for select to authenticated using (membre_id = auth.uid());
create policy agendas_membre_retrait on public.agendas for delete to authenticated using (membre_id = auth.uid());
grant delete on public.agendas to authenticated;

-- ---------- Mot de passe IONOS d'un membre (Vault) : fonctions serveur seulement ----------
create or replace function public.compte_mdp_poser(compte uuid, mdp text) returns void language plpgsql security definer
set search_path = public, vault as $$
declare s uuid;
begin
  select mdp_secret into s from comptes_agenda where id = compte;
  if s is null then
    s := vault.create_secret(mdp, 'compte-' || compte::text, 'Mot de passe IMAP d''un membre du cockpit');
    update comptes_agenda set mdp_secret = s where id = compte;
  else
    perform vault.update_secret(s, mdp);
  end if;
end $$;
create or replace function public.compte_mdp_lire(compte uuid) returns text language sql stable security definer
set search_path = public, vault as $$
  select d.decrypted_secret from vault.decrypted_secrets d join comptes_agenda c on c.mdp_secret = d.id where c.id = compte
$$;
-- Compte retiré : son mot de passe part avec lui
create or replace function public.compte_mdp_effacer() returns trigger language plpgsql security definer
set search_path = public, vault as $$
begin
  if old.mdp_secret is not null then delete from vault.secrets where id = old.mdp_secret; end if;
  return old;
end $$;
drop trigger if exists comptes_mdp_effacer on public.comptes_agenda;
create trigger comptes_mdp_effacer after delete on public.comptes_agenda for each row execute function public.compte_mdp_effacer();
revoke all on function public.compte_mdp_poser(uuid, text), public.compte_mdp_lire(uuid), public.compte_mdp_effacer() from public, anon, authenticated;
grant execute on function public.compte_mdp_poser(uuid, text), public.compte_mdp_lire(uuid) to service_role;

-- ---------- Victor : seulement les agendas du propriétaire ----------
create or replace function public.victor_contexte() returns json language sql stable as $$
  with j as (select (now() at time zone 'Europe/Paris')::date as d)
  select json_build_object(
    'aujourdhui', (select d from j),
    'maintenant', to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD"T"HH24:MI'),
    'projets', (select json_agg(json_build_object('id', id, 'nom', nom, 'mots_cles', mots_cles) order by ordre) from activites),
    'agenda', (select coalesce(json_agg(json_build_object(
        'titre', e.titre, 'debut', to_char(e.debut at time zone 'Europe/Paris', 'YYYY-MM-DD"T"HH24:MI'),
        'fin', to_char(e.fin at time zone 'Europe/Paris', 'YYYY-MM-DD"T"HH24:MI'), 'journee', e.journee,
        'projet', coalesce(e.activite_forcee, e.activite_id), 'lieu', e.lieu) order by e.debut), '[]')
      from evenements e join agendas g on g.id = e.agenda_id, j
      where g.actif and g.membre_id is null and not e.annule and e.fin > (j.d::timestamp at time zone 'Europe/Paris')
        and e.debut < ((j.d + 2)::timestamp at time zone 'Europe/Paris')),
    'taches', (select coalesce(json_agg(json_build_object('titre', t.titre, 'projet', t.activite_id, 'echeance', t.echeance,
        'priorite', t.priorite, 'statut', t.statut) order by t.echeance nulls last), '[]')
      from taches t, j where t.statut <> 'fait' and (t.echeance is null or t.echeance <= j.d + 7)),
    'cles_deja_traitees', (select coalesce(json_agg(cle), '[]') from propositions where cree_le > now() - interval '45 days'),
    'derniere_lecture', (select max(mise_a_jour) from briefings),
    'deja_publie_aujourdhui', (select exists(select 1 from briefings b, j where b.jour = j.d))
  )
$$;
create or replace function public.victor_evenements(j date)
returns table (titre text, d text, f text, dj date, fj date, journee boolean, projet text) language sql stable as $$
  select e.titre, to_char(e.debut at time zone 'Europe/Paris', 'HH24:MI'), to_char(e.fin at time zone 'Europe/Paris', 'HH24:MI'),
         (e.debut at time zone 'Europe/Paris')::date, (e.fin at time zone 'Europe/Paris')::date, e.journee, coalesce(e.activite_forcee, e.activite_id)
  from evenements e join agendas g on g.id = e.agenda_id
  where g.actif and g.membre_id is null and not e.annule and e.fin - e.debut < interval '10 hours'
    and e.fin > (j::timestamp at time zone 'Europe/Paris') and e.debut < ((j + 1)::timestamp at time zone 'Europe/Paris')
  order by e.journee desc, e.debut
$$;
revoke all on function public.victor_contexte() from public, anon, authenticated;
revoke all on function public.victor_evenements(date) from public, anon, authenticated;
grant execute on function public.victor_contexte() to service_role;
grant execute on function public.victor_evenements(date) to service_role;

commit;
