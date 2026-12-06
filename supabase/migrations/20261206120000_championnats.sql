-- Championnats lus par l'appli du club (6 décembre 2026) : 10 ligues (France A et B, Allemagne, Italie A1 à A3,
-- Pologne 1 et 2, NCAA États-Unis), environ 2 800 joueurs, fournis par la fonction cockpit-joueurs de l'appli
-- (clé x-cle-cockpit = secret HVB_COCKPIT_CLE). Copie locale relue par collecte-volley, lue par le site.
-- Un joueur absent de la dernière lecture complète n'est pas effacé : il passe « actif = false ».

create table if not exists public.ligue_clubs (
  id_lnv bigint primary key,           -- identifiant du club toutes ligues confondues (725-739 LNV, ~7000 DE, 906000+ IT…)
  nom text not null,
  nom_court text,
  ligue text not null,                 -- B, A, DE1, IT1, IT2, IT3, PL1, PL2, US1, US3
  logo text,
  maj_le timestamptz not null default now()
);

create table if not exists public.ligue_joueurs (
  id text primary key,                 -- « <id_club_lnv>-<numero> », identifiant stable donné par l'appli
  id_club bigint,
  club text,
  ligue text not null,
  numero integer,
  prenom text,
  nom text,
  poste text,
  annee smallint,
  nationalite text,
  photo text,
  stats jsonb,
  detail jsonb,                        -- stats_vbl / stats_lega / stats_ncaa / stats_pls : détail brut de la source
  notes jsonb,
  maj_le timestamptz,                  -- mise à jour chez l'appli
  vu_le timestamptz not null default now(),
  actif boolean not null default true
);
create index if not exists ligue_joueurs_ligue on public.ligue_joueurs (ligue) where actif;

do $$ declare t text; begin
  foreach t in array array['ligue_clubs','ligue_joueurs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_lire', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.peut_voir(''harnes-volley''))', t || '_lire', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

update public.sources_joueurs set nom = 'Championnats via l''appli du club (10 ligues)',
  licence = 'Données reprises par l''appli du Harnes Volley-Ball (fonction cockpit-joueurs, lecture seule)'
  where id = 'appli-club';

-- Fusion de deux fiches de la base mondiale (doublons) : tout passe sur la fiche gardée, l'autre est supprimée.
-- Les suivis du recrutement qui pointaient vers la fiche retirée sont rattachés à la fiche gardée.
create or replace function public.volley_fusionner(garder uuid, retirer uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if garder is null or retirer is null or garder = retirer then return; end if;
  update volley_identites set personne_id = garder where personne_id = retirer;
  delete from volley_faits f where f.personne_id = retirer
    and exists (select 1 from volley_faits g where g.personne_id = garder and g.champ = f.champ and g.source = f.source);
  update volley_faits set personne_id = garder where personne_id = retirer;
  delete from volley_carrieres c where c.personne_id = retirer
    and exists (select 1 from volley_carrieres d where d.personne_id = garder and d.source = c.source and d.club_ref = c.club_ref and d.debut is not distinct from c.debut);
  update volley_carrieres set personne_id = garder where personne_id = retirer;
  delete from volley_stats s where s.personne_id = retirer
    and exists (select 1 from volley_stats t where t.personne_id = garder and t.source = s.source and t.competition = s.competition and t.saison = s.saison and t.match_ref = s.match_ref);
  update volley_stats set personne_id = garder where personne_id = retirer;
  update volley_historique set personne_id = garder where personne_id = retirer;
  update joueurs set donnees = jsonb_set(donnees, '{personne}', to_jsonb(garder::text)) where donnees->>'personne' = retirer::text;
  delete from volley_personnes where id = retirer;
  perform volley_resoudre(garder);
end $$;
revoke all on function public.volley_fusionner(uuid, uuid) from public, anon, authenticated;
grant execute on function public.volley_fusionner(uuid, uuid) to service_role;

-- Doublons sûrs : même nom et prénom (clé), même date de naissance, ou même année quand l'une des deux n'a pas de date.
-- Une fiche sans année n'est jamais fusionnée d'office (homonymes possibles).
create or replace function public.volley_doublons() returns table (garder uuid, retirer uuid, cle text, annee smallint)
language sql security definer set search_path = public as $$
  with p as (
    select v.id, v.cle, coalesce(v.annee, extract(year from v.naissance)::smallint) as an, v.naissance,
      (select count(*) from volley_identites i where i.personne_id = v.id) as n_id, v.cree_le
    from volley_personnes v where v.cle is not null and v.cle <> ''
  ), r as (
    select p.*, first_value(id) over (partition by cle, an order by n_id desc, cree_le, id) as tete
    from p where an is not null
  )
  select r.tete, r.id, r.cle, r.an from r
  where r.id <> r.tete
    and not exists (select 1 from p q where q.id = r.tete and q.naissance is not null and r.naissance is not null and q.naissance <> r.naissance);
$$;
revoke all on function public.volley_doublons() from public, anon, authenticated;
grant execute on function public.volley_doublons() to service_role;
