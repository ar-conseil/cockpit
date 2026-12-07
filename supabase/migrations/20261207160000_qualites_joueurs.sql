-- Qualités détaillées des joueurs (7 décembre 2026, consigne de l'appli du club § 4 quater) : pour chaque famille
-- (att, ser, rec, con, pts, pre, def, pas), les critères avec leur valeur brute et leur note (50 à 95, rang dans la ligue).
-- Gardées à part du reste pour que les listes (plus de 4 000 joueurs) ne les chargent pas : la fiche les lit une à une.
--   qualites       : saison en cours (à chaque synchro)
--   saisons_detail : saisons passées complètes (notes, stats et qualites de chaque saison), relues le lundi seulement
-- Les droits de lecture de ligue_joueurs (peut_voir harnes-volley, voit_recrutement) couvrent ces colonnes.
alter table public.ligue_joueurs add column if not exists qualites jsonb;
alter table public.ligue_joueurs add column if not exists saisons_detail jsonb;
