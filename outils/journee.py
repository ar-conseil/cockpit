"""Journée organisée par Victor : copie pour le Mac de supabase/functions/victor/journee.ts (mêmes règles, à garder identiques).

Les plages sans rendez-vous de 9 h à 19 h 30 (pause 12 h 30 – 13 h 30, 10 min de marge autour des rendez-vous) sont réparties :
en semaine 2 h de formation ORIAS (le matin), Palomano 4 h au plus par semaine, Harnes Volley 10 h par semaine (en fin de
journée, 3 h par jour au plus), le reste pour Evoa courtage ; le week-end et les jours fériés, seulement Palomano.
Rendez-vous : dicts { debut, fin (minutes), projet, titre }. Rend une liste de blocs { debut, fin, projet, titre, lieu }.
"""
import math
import re
from datetime import date, timedelta

DEBUT, FIN, PAUSE, MARGE, MIN_BLOC = 9 * 60, 19 * 60 + 30, (12 * 60 + 30, 13 * 60 + 30), 10, 30
ORIAS_JOUR, HARNES_SEMAINE, HARNES_JOUR_MAX, PALOMANO_SEMAINE = 120, 600, 180, 240
EVOA, HARNES, PALOMANO = "evoa-courtage", "harnes-volley", "palomano"
TITRES = {EVOA: "Créneau Evoa courtage", HARNES: "Créneau Harnes Volley", PALOMANO: "Créneau Palomano"}


def est_orias(titre):
    return bool(re.search("orias", titre or "", re.I))


def est_creneau(titre):
    return (titre or "").startswith("Créneau ") or est_orias(titre)


def haut15(m):
    return math.ceil(m / 15) * 15


def bas15(m):
    return math.floor(m / 15) * 15


def plages_libres(rdvs, depart):
    occupe = sorted([(r["debut"] - MARGE, r["fin"] + MARGE) for r in rdvs] + [PAUSE])
    libres, curseur = [], haut15(max(DEBUT, depart))
    for d, f in occupe + [(FIN, FIN)]:
        fin = bas15(min(d, FIN))
        if fin - curseur >= MIN_BLOC:
            libres.append([curseur, fin])
        curseur = max(curseur, haut15(f))
        if curseur >= FIN:
            break
    return libres


def prendre(libres, minutes, par_la_fin, min_bloc=60):
    pris, reste = [], bas15(minutes)
    ordre = list(range(len(libres)))
    if par_la_fin:
        ordre.reverse()
    for i in ordre:
        if reste <= 0:
            break
        d, f = libres[i]
        duree = min(reste, f - d)
        if duree < min(min_bloc, reste) or duree < MIN_BLOC:
            continue
        garde = f - d - duree
        prise = f - d if 0 < garde < MIN_BLOC else duree
        if par_la_fin:
            pris.append((f - prise, f)); libres[i] = [d, f - prise]
        else:
            pris.append((d, d + prise)); libres[i] = [d + prise, f]
        reste -= prise
    libres[:] = [p for p in libres if p[1] - p[0] >= MIN_BLOC]
    return pris


def jours_feries(annee):
    a, b, c = annee % 19, annee // 100, annee % 100
    d, e, f = b // 4, b % 4, (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    paques = date(annee, (h + l - 7 * m + 114) // 31, (h + l - 7 * m + 114) % 31 + 1)
    return {date(annee, 1, 1), paques + timedelta(1), date(annee, 5, 1), date(annee, 5, 8), paques + timedelta(39),
            paques + timedelta(50), date(annee, 7, 14), date(annee, 8, 15), date(annee, 11, 1), date(annee, 11, 11), date(annee, 12, 25)}


def organiser_journee(jour_semaine, rdvs, depart, fait_avant, ferie=False):
    """jour_semaine : 1 = lundi … 7 = dimanche ; fait_avant : minutes déjà faites cette semaine (lundi -> hier) par projet."""
    weekend = jour_semaine >= 6 or ferie
    def aujourdhui(p):
        return sum(r["fin"] - r["debut"] for r in rdvs if r["projet"] == p and not est_orias(r["titre"]))
    libres, blocs = plages_libres(rdvs, depart), []
    def poser(plages, projet, titre, lieu=None):
        blocs.extend({"debut": d, "fin": f, "projet": projet, "titre": titre, "lieu": lieu} for d, f in plages)

    if not weekend:
        deja = sum(r["fin"] - r["debut"] for r in rdvs if est_orias(r["titre"]))
        poser(prendre(libres, ORIAS_JOUR - deja, False), EVOA, "Formation ORIAS", "Courtage Academy")
    reste_p = PALOMANO_SEMAINE - fait_avant.get(PALOMANO, 0)
    if reste_p >= MIN_BLOC:
        cible = min(reste_p, max(60, math.ceil(reste_p / (8 - jour_semaine) / 30) * 30)) - aujourdhui(PALOMANO)
        if cible >= MIN_BLOC:
            poser(prendre(libres, cible, False), PALOMANO, TITRES[PALOMANO])
    if weekend:
        return sorted(blocs, key=lambda b: b["debut"])
    reste_h = HARNES_SEMAINE - fait_avant.get(HARNES, 0)
    if reste_h > 0:
        cible = min(HARNES_JOUR_MAX, haut15(reste_h / max(1, 6 - jour_semaine))) - aujourdhui(HARNES)
        if cible >= MIN_BLOC:
            poser(prendre(libres, cible, True), HARNES, TITRES[HARNES])
    for p in libres:
        poser([tuple(p)], EVOA, TITRES[EVOA])
    return sorted(blocs, key=lambda b: b["debut"])
