-- Base unifiée des joueurs de volley (6 décembre 2026), pour le recrutement de Harnes Volley.
-- Une personne = un joueur, quelle que soit la source. Chaque source a son identifiant pour lui (volley_identites),
-- chaque valeur garde sa source (volley_faits), la fiche affiche la valeur de la source la plus fiable
-- (sources_joueurs.priorite), les écarts entre sources restent visibles, et chaque changement est historisé.
-- Collecte : fonction serveur collecte-volley, seulement pour les sources dont l'état est « autorisee »
-- (données ouvertes, ou accord écrit noté). Jamais de téléphone, d'e-mail ni d'adresse ici.

create table if not exists public.sources_joueurs (
  id text primary key,                         -- wikidata, appli-club, volleybox, lnv-dataproject, cev, fivb…
  nom text not null,
  site text,
  licence text,                                -- ex. « CC0 (données ouvertes) », « accord écrit du 12/12/2026 »
  etat text not null default 'a-demander' check (etat in ('a-demander', 'demande', 'autorisee', 'refusee', 'suspendue')),
  accord text,                                 -- qui a autorisé, quand, sous quelle forme
  accord_le date,
  priorite smallint not null default 50,       -- plus haut = plus fiable en cas d'écart
  auto boolean not null default false,         -- mise à jour automatique (pg_cron)
  curseur jsonb not null default '{}',         -- avancement de la collecte en cours
  derniere_maj timestamptz,
  bilan jsonb not null default '{}',           -- dernier passage : lus, nouveaux, rapprochés, erreurs
  cree_le timestamptz not null default now()
);

create table if not exists public.volley_personnes (
  id uuid primary key default gen_random_uuid(),
  prenom text,
  nom text not null,
  cle text not null,                           -- nom + prénom sans accents, pour le rapprochement
  naissance date,
  annee smallint,
  genre text,                                  -- M ou F
  nationalite text,                            -- code à 3 lettres (FRA, ITA…)
  taille smallint,                             -- cm
  poste text,                                  -- passeur, pointu, receptionneur-attaquant, central, libero
  main text,
  photo text,                                  -- adresse publique d'une photo libre de droits (Wikimedia Commons)
  club text,                                   -- club actuel connu
  a_verifier boolean not null default false,   -- homonyme possible : rapprochement à confirmer
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create index if not exists volley_personnes_cle on public.volley_personnes (cle);

create table if not exists public.volley_identites (
  personne_id uuid not null references public.volley_personnes(id) on delete cascade,
  source text not null references public.sources_joueurs(id) on delete cascade,
  ref text not null,                           -- identifiant chez la source (Q-ID Wikidata, n° LNV…)
  url text,
  nom_source text,                             -- le nom tel que la source l'écrit
  vu_le timestamptz not null default now(),
  primary key (source, ref)
);
create index if not exists volley_identites_personne on public.volley_identites (personne_id);

create table if not exists public.volley_faits (
  personne_id uuid not null references public.volley_personnes(id) on delete cascade,
  champ text not null,                         -- naissance, nationalite, taille, poste, main, photo, club
  source text not null references public.sources_joueurs(id) on delete cascade,
  valeur text,
  vu_le timestamptz not null default now(),
  primary key (personne_id, champ, source)
);

create table if not exists public.volley_carrieres (
  id bigint generated always as identity primary key,
  personne_id uuid not null references public.volley_personnes(id) on delete cascade,
  source text not null references public.sources_joueurs(id) on delete cascade,
  club text not null,
  club_ref text,
  pays text,
  debut smallint,                              -- année de début (saison qui commence cette année-là)
  fin smallint,
  selection boolean not null default false,    -- équipe nationale
  unique (personne_id, source, club_ref, debut)
);
create index if not exists volley_carrieres_personne on public.volley_carrieres (personne_id);

create table if not exists public.volley_stats (
  id bigint generated always as identity primary key,
  personne_id uuid not null references public.volley_personnes(id) on delete cascade,
  source text not null references public.sources_joueurs(id) on delete cascade,
  competition text not null,
  saison text not null,                        -- 2026-2027
  match_ref text not null default '',          -- vide = cumul de la saison
  equipe text,
  stats jsonb not null default '{}',           -- m, s, pts, srv, srvErr, ace, rec, recErr, recPos, recPerf, att, attErr, attBlk, attWin, blk
  maj_le timestamptz not null default now(),
  unique (personne_id, source, competition, saison, match_ref)
);
create index if not exists volley_stats_personne on public.volley_stats (personne_id);

create table if not exists public.volley_historique (
  id bigint generated always as identity primary key,
  personne_id uuid not null references public.volley_personnes(id) on delete cascade,
  champ text not null,
  avant text,
  apres text,
  le timestamptz not null default now()
);
create index if not exists volley_historique_personne on public.volley_historique (personne_id);

-- Historique : chaque changement d'une valeur affichée est noté.
create or replace function public.volley_personnes_historiser() returns trigger language plpgsql as $$
declare c text; a text; b text;
begin
  foreach c in array array['prenom','nom','naissance','annee','genre','nationalite','taille','poste','main','photo','club'] loop
    execute format('select ($1).%I::text, ($2).%I::text', c, c) into a, b using old, new;
    if a is distinct from b then
      insert into public.volley_historique (personne_id, champ, avant, apres) values (new.id, c, a, b);
    end if;
  end loop;
  new.maj_le := now();
  return new;
end $$;
drop trigger if exists volley_personnes_historiser on public.volley_personnes;
create trigger volley_personnes_historiser before update on public.volley_personnes
  for each row execute function public.volley_personnes_historiser();

-- Valeur affichée = celle de la source la plus prioritaire (puis la plus récente).
create or replace function public.volley_resoudre(p uuid) returns void language plpgsql security definer set search_path = public as $$
declare v record;
begin
  for v in
    select distinct on (f.champ) f.champ, f.valeur
      from volley_faits f join sources_joueurs s on s.id = f.source
     where f.personne_id = p and f.valeur is not null and f.valeur <> ''
     order by f.champ, s.priorite desc, f.vu_le desc
  loop
    case v.champ
      when 'naissance' then update volley_personnes set naissance = v.valeur::date, annee = extract(year from v.valeur::date) where id = p;
      when 'annee' then update volley_personnes set annee = coalesce(annee, v.valeur::smallint) where id = p and naissance is null;
      when 'genre' then update volley_personnes set genre = v.valeur where id = p;
      when 'nationalite' then update volley_personnes set nationalite = v.valeur where id = p;
      when 'taille' then update volley_personnes set taille = v.valeur::smallint where id = p;
      when 'poste' then update volley_personnes set poste = v.valeur where id = p;
      when 'main' then update volley_personnes set main = v.valeur where id = p;
      when 'photo' then update volley_personnes set photo = v.valeur where id = p;
      when 'club' then update volley_personnes set club = v.valeur where id = p;
      else null;
    end case;
  end loop;
end $$;

-- Écarts entre sources (ex. 193 cm ici, 197 cm là) : pour les montrer dans la fiche.
create or replace view public.volley_ecarts with (security_invoker = on) as
  select personne_id, champ, jsonb_object_agg(source, valeur) as valeurs
    from public.volley_faits where valeur is not null and valeur <> ''
   group by personne_id, champ having count(distinct valeur) > 1;

-- Droits : lecture pour qui voit Harnes Volley (le propriétaire et ses invités) ; écriture des sources par le
-- propriétaire seulement ; les autres tables ne sont écrites que par la fonction serveur.
do $$ declare t text; begin
  foreach t in array array['sources_joueurs','volley_personnes','volley_identites','volley_faits','volley_carrieres','volley_stats','volley_historique'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_lire', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.peut_voir(''harnes-volley''))', t || '_lire', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
drop policy if exists sources_joueurs_ecrire on public.sources_joueurs;
create policy sources_joueurs_ecrire on public.sources_joueurs for update to authenticated
  using (public.est_proprietaire()) with check (public.est_proprietaire());
grant update (etat, accord, accord_le, priorite, auto) on public.sources_joueurs to authenticated;
grant select on public.volley_ecarts to authenticated, service_role;

-- Sources connues. Données ouvertes ou déjà en place : autorisées. Les autres attendent un accord écrit.
insert into public.sources_joueurs (id, nom, site, licence, etat, priorite, auto) values
  ('appli-club', 'LNV via l''appli du club (Volstar M2)', 'https://lnv-web.dataproject.com', 'Données déjà reprises chaque jour par l''appli du Harnes Volley-Ball', 'autorisee', 90, true),
  ('wikidata', 'Wikidata', 'https://www.wikidata.org', 'CC0 : données ouvertes, réutilisation libre', 'autorisee', 60, true),
  ('volleybox', 'Volleybox', 'https://volleybox.net', 'Conditions (art. 8) : aspiration interdite sans permission, pages protégées par Cloudflare. Liens vers les profils repris de Wikidata (P9823, CC0) en attendant un accord écrit', 'a-demander', 80, false),
  ('lnv-dataproject', 'LNV / Data Project (toutes divisions, fiches de match)', 'https://lnv-web.dataproject.com', 'Reprise soumise à accord écrit de Data Project (Genius Sports)', 'a-demander', 85, false),
  ('volleyballworld', 'Volleyball World / FIVB (SuperLega, PlusLiga, sélections)', 'https://en.volleyballworld.com', 'Conditions : aspiration interdite', 'a-demander', 80, false),
  ('cev', 'CEV (coupes d''Europe, sélections)', 'https://www.cev.eu', 'Pas d''export public connu : accord à demander', 'a-demander', 75, false),
  ('ffvolley', 'FFVolley (championnats fédéraux)', 'https://www.ffvolley.org', 'Pas d''export public connu : accord à demander', 'a-demander', 70, false)
on conflict (id) do nothing;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'sources_joueurs') then
    alter publication supabase_realtime add table public.sources_joueurs;
  end if;
end $$;

create or replace function public.volley_resoudre_lot(ids uuid[]) returns void language plpgsql security definer set search_path = public as $$
declare i uuid;
begin
  foreach i in array ids loop perform public.volley_resoudre(i); end loop;
end $$;
revoke all on function public.volley_resoudre(uuid), public.volley_resoudre_lot(uuid[]) from public, anon, authenticated;
grant execute on function public.volley_resoudre(uuid), public.volley_resoudre_lot(uuid[]) to service_role;

-- Collecte automatique : toutes les 5 minutes tant qu'une source a un passage en cours (curseur), sinon une fois par jour
-- (appli du club) ou par semaine (Wikidata, relu en entier). La fonction ne lit que les sources « autorisee » et « auto ».
select cron.schedule('collecte-volley', '*/5 * * * *', $$
  select net.http_post(url := 'https://piuqaqjdegkwwhlwputf.supabase.co/functions/v1/collecte-volley',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cle-synchro', (select decrypted_secret from vault.decrypted_secrets where name = 'cle_synchro')),
    body := '{"auto": true}'::jsonb, timeout_milliseconds := 150000)
$$);
