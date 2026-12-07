-- Application Recrutement pour les invités (7 décembre 2026, choix d'Antonin) :
-- un invité « recrutement » (membres.espaces contient 'recrutement') voit et modifie TOUT le recrutement de Harnes Volley
-- (joueurs suivis, salaires et agents compris, base des championnats, base mondiale, capacités trouvées par recherche),
-- et rien d'autre : ni le projet Harnes (partenaires, tâches, agenda), ni les autres projets, ni les mails.
-- Les membres du projet Harnes (activites contient 'harnes-volley') et le propriétaire gardent le même accès qu'avant.

begin;

alter table public.membres add column if not exists espaces text[] not null default '{}';

create or replace function public.voit_recrutement() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from membres where user_id = auth.uid()
    and (role = 'proprietaire' or 'harnes-volley' = any (activites) or 'recrutement' = any (espaces)))
$$;
revoke all on function public.voit_recrutement() from public, anon;
grant execute on function public.voit_recrutement() to authenticated, service_role;

-- Joueurs suivis et capacités trouvées : lecture et écriture (le recrutement est à Harnes Volley seulement)
drop policy if exists joueurs_partage on public.joueurs;
create policy joueurs_partage on public.joueurs for all to authenticated
  using (public.peut_voir(activite_id) or (activite_id = 'harnes-volley' and public.voit_recrutement()))
  with check (public.peut_voir(activite_id) or (activite_id = 'harnes-volley' and public.voit_recrutement()));

drop policy if exists capacites_recherche_partage on public.capacites_recherche;
create policy capacites_recherche_partage on public.capacites_recherche for all to authenticated
  using (public.peut_voir(activite_id) or (activite_id = 'harnes-volley' and public.voit_recrutement()))
  with check (public.peut_voir(activite_id) or (activite_id = 'harnes-volley' and public.voit_recrutement()));

-- Bases en lecture (championnats, base mondiale, sources)
do $$ declare t text; begin
  foreach t in array array['sources_joueurs','volley_personnes','volley_identites','volley_faits','volley_carrieres','volley_stats',
                           'volley_historique','ligue_clubs','ligue_joueurs'] loop
    execute format('drop policy if exists %I on public.%I', t || '_lire', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.voit_recrutement())', t || '_lire', t);
  end loop;
end $$;

commit;
