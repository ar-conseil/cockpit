-- Nombre de sélections (7 décembre 2026, accord d'Antonin) :
-- - volley_carrieres.matchs : matchs joués sur une ligne de carrière (Wikidata, qualificatif P1350 de P54) ;
--   pour une équipe nationale, c'est le nombre de sélections.
-- - capacites_recherche.selection : ce que la recherche a trouvé sur l'équipe nationale A
--   { pays, nb, depuis, source, url } (nb vide = nombre non publié).
alter table public.volley_carrieres add column if not exists matchs smallint;
alter table public.capacites_recherche add column if not exists selection jsonb;
