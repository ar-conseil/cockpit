-- Fiches de joueurs modifiables partout, changements des collaborateurs validés par Antonin (7 décembre 2026, son choix) :
-- - toute fiche se modifie : joueurs suivis (table joueurs), joueurs des championnats et de la base mondiale
--   (corrections gardées dans capacites_recherche : joueur_id = id du championnat, ou « monde:<id> » pour la base mondiale ;
--   colonne corrections = prénom, nom, poste, nationalité, année, taille, club, lien Volleybox… posés par-dessus les sources) ;
-- - un changement fait par un autre que le propriétaire (Yannick, Arnaud, Roman, Nicolas…) ne s'applique pas : il est
--   gardé dans modifications_fiches, en attente ; le propriétaire le valide (il s'applique alors) ou le refuse.
--   Le contrôle est fait par la base elle-même (déclencheurs), quelle que soit l'application utilisée.
-- Les fonctions serveur (service_role, sans utilisateur) ne sont pas concernées : synchros et recherche s'écrivent comme avant.

begin;

alter table public.capacites_recherche add column if not exists corrections jsonb not null default '{}';
-- Saisons passées trouvées par la recherche (7 décembre 2026) : [{ saison, club, ligue, m, s, pts, att_pc, ace, blk, source }]
alter table public.capacites_recherche add column if not exists saisons jsonb;

create table if not exists public.modifications_fiches (
  id uuid primary key default gen_random_uuid(),
  activite_id text not null default 'harnes-volley' references public.activites(id) on delete cascade,
  table_cible text not null check (table_cible in ('joueurs', 'capacites_recherche')),
  cle text not null,                         -- joueurs.id ou capacites_recherche.joueur_id
  action text not null check (action in ('ajout', 'modification', 'suppression')),
  nom text,                                  -- nom du joueur, pour la liste à valider
  champs jsonb not null default '{}',        -- nouvelles valeurs (colonnes changées seulement, ou la ligne entière pour un ajout)
  avant jsonb,                               -- anciennes valeurs des mêmes colonnes
  auteur uuid default auth.uid(),
  auteur_nom text,
  statut text not null default 'en_attente' check (statut in ('en_attente', 'validee', 'refusee')),
  cree_le timestamptz not null default now(),
  decide_le timestamptz,
  erreur text
);
create index if not exists modifications_fiches_attente on public.modifications_fiches (statut, cree_le desc);

alter table public.modifications_fiches enable row level security;
drop policy if exists modifications_fiches_lire on public.modifications_fiches;
create policy modifications_fiches_lire on public.modifications_fiches for select to authenticated
  using (public.est_proprietaire() or auteur = auth.uid());
drop policy if exists modifications_fiches_decider on public.modifications_fiches;
create policy modifications_fiches_decider on public.modifications_fiches for update to authenticated
  using (public.est_proprietaire()) with check (public.est_proprietaire());
grant select, update on public.modifications_fiches to authenticated;
grant select, insert, update, delete on public.modifications_fiches to service_role;

-- Déclencheur : retient le changement d'un collaborateur au lieu de l'appliquer
create or replace function public.retenir_modification() returns trigger language plpgsql security definer set search_path = public as $$
declare
  cle_col text := case when tg_table_name = 'joueurs' then 'id' else 'joueur_id' end;
  n jsonb; o jsonb; ch jsonb := '{}'; av jsonb := '{}'; k text; qui text; nm text;
begin
  if auth.uid() is null or public.est_proprietaire() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  select coalesce(nom, 'Un collaborateur') into qui from membres where user_id = auth.uid() limit 1;
  if tg_op = 'INSERT' then
    n := to_jsonb(new);
    -- un « upsert » sur une ligne existante est une modification
    execute format('select to_jsonb(t) from public.%I t where %I::text = $1', tg_table_name, cle_col) into o using n ->> cle_col;
    if o is not null then
      for k in select jsonb_object_keys(n) loop
        if k not in ('modifie_le', 'cree_le') and n -> k is distinct from o -> k and n -> k <> 'null'::jsonb then
          ch := ch || jsonb_build_object(k, n -> k); av := av || jsonb_build_object(k, o -> k);
        end if;
      end loop;
      if ch <> '{}' then
        insert into modifications_fiches (activite_id, table_cible, cle, action, nom, champs, avant, auteur_nom)
        values (coalesce(o ->> 'activite_id', 'harnes-volley'), tg_table_name, n ->> cle_col, 'modification',
                coalesce(o ->> 'nom', n ->> 'nom'), ch, av, qui);
      end if;
    else
      insert into modifications_fiches (activite_id, table_cible, cle, action, nom, champs, auteur_nom)
      values (coalesce(n ->> 'activite_id', 'harnes-volley'), tg_table_name, n ->> cle_col, 'ajout',
              trim(coalesce(n ->> 'prenom', '') || ' ' || coalesce(n ->> 'nom', '')), n - 'cree_le' - 'modifie_le', qui);
    end if;
    return null;
  elsif tg_op = 'UPDATE' then
    n := to_jsonb(new); o := to_jsonb(old);
    for k in select jsonb_object_keys(n) loop
      if k not in ('modifie_le', 'cree_le') and n -> k is distinct from o -> k then
        ch := ch || jsonb_build_object(k, n -> k); av := av || jsonb_build_object(k, o -> k);
      end if;
    end loop;
    if ch <> '{}' then
      nm := trim(coalesce(o ->> 'prenom', '') || ' ' || coalesce(o ->> 'nom', ''));
      insert into modifications_fiches (activite_id, table_cible, cle, action, nom, champs, avant, auteur_nom)
      values (coalesce(o ->> 'activite_id', 'harnes-volley'), tg_table_name, o ->> cle_col, 'modification', nullif(nm, ''), ch, av, qui);
    end if;
    return null;
  else
    o := to_jsonb(old);
    insert into modifications_fiches (activite_id, table_cible, cle, action, nom, avant, auteur_nom)
    values (coalesce(o ->> 'activite_id', 'harnes-volley'), tg_table_name, o ->> cle_col, 'suppression',
            nullif(trim(coalesce(o ->> 'prenom', '') || ' ' || coalesce(o ->> 'nom', '')), ''), o, qui);
    return null;
  end if;
end $$;
revoke all on function public.retenir_modification() from public, anon;

drop trigger if exists joueurs_validation on public.joueurs;
create trigger joueurs_validation before insert or update or delete on public.joueurs
  for each row execute function public.retenir_modification();
drop trigger if exists capacites_recherche_validation on public.capacites_recherche;
create trigger capacites_recherche_validation before insert or update or delete on public.capacites_recherche
  for each row execute function public.retenir_modification();

-- Décision du propriétaire : valider (le changement s'applique) ou refuser
create or replace function public.decider_modification(mid uuid, accepter boolean) returns text
language plpgsql security definer set search_path = public as $$
declare m modifications_fiches; cle_col text; cols text; existe boolean;
begin
  if not public.est_proprietaire() then raise exception 'réservé au propriétaire'; end if;
  select * into m from modifications_fiches where id = mid for update;
  if m.id is null then raise exception 'modification introuvable'; end if;
  if m.statut <> 'en_attente' then return m.statut; end if;
  if not accepter then
    update modifications_fiches set statut = 'refusee', decide_le = now() where id = mid;
    return 'refusee';
  end if;
  cle_col := case when m.table_cible = 'joueurs' then 'id' else 'joueur_id' end;
  -- le propriétaire écrit : les déclencheurs laissent passer
  if m.action = 'suppression' then
    execute format('delete from public.%I where %I::text = $1', m.table_cible, cle_col) using m.cle;
  else
    execute format('select exists (select 1 from public.%I where %I::text = $1)', m.table_cible, cle_col) into existe using m.cle;
    select string_agg(format('%I', k), ', ') into cols from jsonb_object_keys(m.champs) k
      where k not in ('modifie_le', 'cree_le') and k <> cle_col;
    if existe then
      if cols is not null then
        execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(t, $1) r) where t.%I::text = $2',
          m.table_cible, cols, (select string_agg(format('r.%I', k), ', ') from jsonb_object_keys(m.champs) k
            where k not in ('modifie_le', 'cree_le') and k <> cle_col), cle_col) using m.champs, m.cle;
      end if;
    else
      -- seulement les colonnes envoyées : les autres prennent leur valeur par défaut (cree_le, modifie_le…)
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) r', m.table_cible,
        (select string_agg(format('%I', k), ', ') from jsonb_object_keys(m.champs || jsonb_build_object(cle_col, m.cle)) k where k not in ('modifie_le', 'cree_le')),
        (select string_agg(format('r.%I', k), ', ') from jsonb_object_keys(m.champs || jsonb_build_object(cle_col, m.cle)) k where k not in ('modifie_le', 'cree_le')),
        m.table_cible)
        using m.champs || jsonb_build_object(cle_col, m.cle);
    end if;
  end if;
  update modifications_fiches set statut = 'validee', decide_le = now() where id = mid;
  return 'validee';
end $$;
revoke all on function public.decider_modification(uuid, boolean) from public, anon;
grant execute on function public.decider_modification(uuid, boolean) to authenticated, service_role;

do $$ begin
  alter publication supabase_realtime add table public.modifications_fiches;
exception when duplicate_object then null; end $$;

commit;
