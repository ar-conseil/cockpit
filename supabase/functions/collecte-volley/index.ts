// Collecte des joueurs de volley dans la base unifiée (6 décembre 2026, recrutement de Harnes Volley).
// Ne lit que les sources dont l'état est « autorisee » (données ouvertes ou accord écrit noté dans sources_joueurs) :
//   - wikidata   : données ouvertes CC0 (query.wikidata.org), joueurs de volley (P106 = Q15117302) : identité,
//                  naissance, nationalité sportive, taille, poste, main, photo libre (Commons), clubs et sélections
//                  avec années (P54). Lu par lots de 1 000, relu en entier chaque semaine.
//   - appli-club : 10 championnats repris par l'appli du club (France A et B, Allemagne, Italie A1-A3, Pologne 1-2,
//                  NCAA), fonction cockpit-joueurs de l'appli ; copie locale ligue_clubs / ligue_joueurs ; toutes les 11 h.
// Une source fermée (Volleybox, Data Project hors appli, Volleyball World…) n'est jamais lue ici tant que son accord
// n'est pas enregistré, et elle aurait alors son propre lecteur (export ou interface fournie par la source).
// Volleybox (audit du 6 décembre 2026) : toutes les pages (profils, clubs, effectifs, transferts, matchs) sont derrière
// une vérification anti-robots Cloudflare, et ses conditions (art. 8) interdisent d'aspirer les données sans permission
// ou de contourner ses protections. Sans accord, on n'enregistre que le LIEN vers le profil Volleybox, repris de
// Wikidata (propriété P9823 « Volleybox ID », CC0) : identité « volleybox » rattachée à la fiche, aucune donnée lue chez eux.
// Rapprochement : même identifiant chez la source, sinon même nom et prénom (sans accents) et même date ou année de
// naissance ; plusieurs candidats = nouvelle fiche marquée « à vérifier » (jamais de fusion au hasard).
// Appel : propriétaire connecté ou x-cle-synchro. { auto: true } (pg_cron) ; { source, recommencer? } ; { bilan: true }.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { proprietaire } from "../_partage/acces.ts";

const CLE_SYNCHRO = Deno.env.get("CLE_SYNCHRO") ?? "";
const UA = "Cockpit-recrutement/1.0 (usage interne d'un club de volley)";
const LOT_WIKIDATA = 1000;
const SAISON = (() => { const d = new Date(); const a = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${a}-${a + 1}`; })();
const PERIODE: Record<string, number> = { "appli-club": 11 * 3600e3, wikidata: 7 * 24 * 3600e3 };

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cle-synchro",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status, headers: { ...cors, "Content-Type": "application/json" } });

export const sansAccent = (s: string) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const cleDe = (prenom: string | null, nom: string) => sansAccent(`${nom} ${prenom ?? ""}`);
const titre = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

export function poste(v: string | null | undefined): string | null {
  const s = sansAccent(v ?? "");
  if (!s) return null;
  if (/libero/.test(s)) return "libero";
  if (/passe|setter|palleggiat|rozgrywaj|colocador|levantador|zuspiel/.test(s)) return "passeur";
  if (/pointu|opposite|oppost|atakuj|opuest|oposto|diagonal/.test(s)) return "pointu";
  if (/centr|middle|blocker|srodkow|mittel/.test(s)) return "central";
  if (/recep|outside|hitter|wing|schiacciat|banda|przyjmuj|receptor|ponta|attaquant|spiker|angreifer|annahme/.test(s)) return "receptionneur-attaquant";
  return null;
}
const main = (v: string | null | undefined) => { const s = sansAccent(v ?? ""); return /left|gauch/.test(s) ? "gaucher" : /right|droit/.test(s) ? "droitier" : null; };

// ---------- Rapprochement et écriture ----------
type Entree = {
  ref: string; url?: string | null; nom_source: string; prenom: string | null; nom: string;
  faits: Record<string, string | number | null | undefined>;      // naissance (AAAA-MM-JJ), annee, nationalite, taille, poste, main, photo, club
  carrieres?: { club: string; club_ref?: string | null; pays?: string | null; debut?: number | null; fin?: number | null; selection?: boolean; matchs?: number | null }[];
  stats?: { competition: string; saison: string; match_ref?: string; equipe?: string | null; stats: Record<string, number> }[];
  liens?: { source: string; ref: string; url: string | null; nom_source: string }[];   // identifiants chez d'autres sources (ex. Volleybox)
};

async function integrer(db: any, source: string, entrees: Entree[]) {
  const bilan = { lus: entrees.length, nouveaux: 0, rapproches: 0, connus: 0, a_verifier: 0 };
  if (!entrees.length) return bilan;
  // 1. Déjà connus chez cette source
  const refs = entrees.map((e) => e.ref);
  const connus = new Map<string, string>();
  for (let i = 0; i < refs.length; i += 300) {
    const { data, error } = await db.from("volley_identites").select("ref, personne_id").eq("source", source).in("ref", refs.slice(i, i + 300));
    if (error) throw error;
    for (const x of data ?? []) connus.set(x.ref, x.personne_id);
  }
  // 2. Candidats par nom pour les autres
  const cles = [...new Set(entrees.filter((e) => !connus.has(e.ref)).map((e) => cleDe(e.prenom, e.nom)))];
  const parCle = new Map<string, any[]>();
  for (let i = 0; i < cles.length; i += 200) {
    const { data, error } = await db.from("volley_personnes").select("id, cle, naissance, annee").in("cle", cles.slice(i, i + 200));
    if (error) throw error;
    for (const p of data ?? []) parCle.set(p.cle, [...(parCle.get(p.cle) ?? []), p]);
  }
  const nouvelles: any[] = [], identites: any[] = [], faits: any[] = [], carrieres: any[] = [], stats: any[] = [];
  const touches = new Set<string>();
  const maintenant = new Date().toISOString();
  for (const e of entrees) {
    let id = connus.get(e.ref);
    const naissance = (e.faits.naissance as string) || null;
    const annee = naissance ? +naissance.slice(0, 4) : (e.faits.annee as number) || null;
    if (id) bilan.connus++;
    else {
      const cle = cleDe(e.prenom, e.nom);
      const cands = (parCle.get(cle) ?? []).filter((p) =>
        naissance && p.naissance ? p.naissance === naissance : annee && (p.annee || p.naissance) ? (p.annee ?? +String(p.naissance).slice(0, 4)) === annee : true);
      if (cands.length === 1) { id = cands[0].id; bilan.rapproches++; }
      else {
        id = crypto.randomUUID();
        const douteux = cands.length > 1;
        if (douteux) bilan.a_verifier++;
        nouvelles.push({ id, prenom: e.prenom, nom: e.nom, cle, naissance, annee, a_verifier: douteux });
        parCle.set(cle, [...(parCle.get(cle) ?? []), { id, cle, naissance, annee }]);
        bilan.nouveaux++;
      }
    }
    touches.add(id!);
    identites.push({ personne_id: id, source, ref: e.ref, url: e.url ?? null, nom_source: e.nom_source, vu_le: maintenant });
    for (const l of e.liens ?? []) identites.push({ personne_id: id, source: l.source, ref: l.ref, url: l.url, nom_source: l.nom_source, vu_le: maintenant });
    for (const [champ, v] of Object.entries(e.faits)) {
      if (v == null || v === "") continue;
      faits.push({ personne_id: id, champ, source, valeur: String(v), vu_le: maintenant });
    }
    for (const c of e.carrieres ?? []) carrieres.push({ personne_id: id, source, club: c.club, club_ref: c.club_ref ?? c.club, pays: c.pays ?? null, debut: c.debut ?? null, fin: c.fin ?? null, selection: !!c.selection, matchs: c.matchs ?? null });
    for (const s of e.stats ?? []) stats.push({ personne_id: id, source, competition: s.competition, saison: s.saison, match_ref: s.match_ref ?? "", equipe: s.equipe ?? null, stats: s.stats, maj_le: maintenant });
  }
  const lots = async (table: string, lignes: any[], conflit?: string) => {
    for (let i = 0; i < lignes.length; i += 500) {
      const q = conflit ? db.from(table).upsert(lignes.slice(i, i + 500), { onConflict: conflit }) : db.from(table).insert(lignes.slice(i, i + 500));
      const { error } = await q;
      if (error) throw new Error(`${table} : ${error.message}`);
    }
  };
  await lots("volley_personnes", nouvelles);
  // Un même identifiant ne peut figurer qu'une fois dans un envoi (deux fiches Wikidata avec le même lien Volleybox)
  const idsVus = new Set<string>();
  await lots("volley_identites", identites.filter((x) => { const k = `${x.source}|${x.ref}`; if (idsVus.has(k)) return false; idsVus.add(k); return true; }), "source,ref");
  // Deux entrées du même lot peuvent viser la même fiche (doublon chez la source) : une seule ligne par clé, la dernière
  const unique = (lignes: any[], cle: (x: any) => string) => [...new Map(lignes.map((x) => [cle(x), x])).values()];
  await lots("volley_faits", unique(faits, (x) => `${x.personne_id}|${x.champ}`), "personne_id,champ,source");
  // Carrière d'une source : remplacée en entier à chaque passage (une source peut corriger ses dates)
  const ids = [...touches];
  for (let i = 0; i < ids.length; i += 300) {
    const { error } = await db.from("volley_carrieres").delete().eq("source", source).in("personne_id", ids.slice(i, i + 300));
    if (error) throw error;
  }
  const vues = new Set<string>();
  await lots("volley_carrieres", carrieres.filter((c) => { const k = `${c.personne_id}|${c.club_ref}|${c.debut}`; if (vues.has(k)) return false; vues.add(k); return true; }));
  await lots("volley_stats", unique(stats, (x) => `${x.personne_id}|${x.competition}|${x.saison}|${x.match_ref}`), "personne_id,source,competition,saison,match_ref");
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await db.rpc("volley_resoudre_lot", { ids: ids.slice(i, i + 200) });
    if (error) throw error;
  }
  return bilan;
}

// ---------- Wikidata (CC0) ----------
async function sparql(requete: string) {
  const r = await fetch("https://query.wikidata.org/sparql", {
    method: "POST", headers: { "Accept": "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
    body: new URLSearchParams({ query: requete }),
  });
  if (!r.ok) throw new Error(`Wikidata ${r.status}`);
  return ((await r.json()).results?.bindings ?? []) as any[];
}
const val = (b: any, k: string) => b?.[k]?.value ?? null;
const qid = (u: string | null) => (u ?? "").replace(/^.*\/entity\//, "") || null;
const an = (d: string | null) => (d && /^\d{4}/.test(d) ? +d.slice(0, 4) : null);

async function lotWikidata(offset: number): Promise<{ entrees: Entree[]; fini: boolean }> {
  const lignes = await sparql(`
SELECT ?p ?pLabel ?prenomLabel ?famLabel ?naiss ?prec ?genre ?h ?natSport ?nat ?posteLabel ?mainLabel ?img ?vb WHERE {
  { SELECT ?p WHERE { ?p wdt:P106 wd:Q15117302 } ORDER BY ?p LIMIT ${LOT_WIKIDATA} OFFSET ${offset} }
  OPTIONAL { ?p wdt:P735 ?prenom }
  OPTIONAL { ?p wdt:P734 ?fam }
  OPTIONAL { ?p p:P569/psv:P569 [ wikibase:timeValue ?naiss ; wikibase:timePrecision ?prec ] }
  OPTIONAL { ?p wdt:P21 ?genre }
  OPTIONAL { ?p p:P2048/psn:P2048/wikibase:quantityAmount ?h }
  OPTIONAL { ?p wdt:P1532/wdt:P298 ?natSport }
  OPTIONAL { ?p wdt:P27/wdt:P298 ?nat }
  OPTIONAL { ?p wdt:P413 ?poste }
  OPTIONAL { ?p wdt:P552 ?main }
  OPTIONAL { ?p wdt:P18 ?img }
  OPTIONAL { ?p wdt:P9823 ?vb }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en,it,pl,es,pt,de". }
}`);
  const parQ = new Map<string, any>();
  const ordre: string[] = [];
  for (const b of lignes) {
    const q = qid(val(b, "p"))!;
    if (!parQ.has(q)) { parQ.set(q, { b, postes: new Set<string>() }); ordre.push(q); }
    const x = parQ.get(q);
    const pst = poste(val(b, "posteLabel")); if (pst) x.postes.add(pst);
    for (const k of ["prenomLabel", "famLabel", "naiss", "prec", "genre", "h", "natSport", "nat", "mainLabel", "img", "vb"]) if (!val(x.b, k) && val(b, k)) x.b = { ...x.b, [k]: b[k] };
  }
  if (!ordre.length) return { entrees: [], fini: true };
  // Carrières des joueurs du lot
  const carr = new Map<string, any[]>();
  for (let i = 0; i < ordre.length; i += 250) {
    const valeurs = ordre.slice(i, i + 250).map((q) => `wd:${q}`).join(" ");
    const cs = await sparql(`
SELECT ?p ?club ?clubLabel ?pays ?debut ?fin ?sel ?matchs WHERE {
  VALUES ?p { ${valeurs} }
  ?p p:P54 ?st . ?st ps:P54 ?club .
  OPTIONAL { ?st pq:P580 ?debut } OPTIONAL { ?st pq:P582 ?fin }
  OPTIONAL { ?st pq:P1350 ?matchs }                                   # matchs joués (sélections, pour une équipe nationale)
  OPTIONAL { ?club wdt:P17/wdt:P298 ?pays }
  OPTIONAL { ?club wdt:P31 ?type . FILTER(?type IN (wd:Q1194951, wd:Q6979593)) }
  BIND(BOUND(?type) AS ?sel)
  SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en,it,pl,es,pt,de". }
}`);
    for (const c of cs) {
      const q = qid(val(c, "p"))!;
      carr.set(q, [...(carr.get(q) ?? []), {
        club: val(c, "clubLabel"), club_ref: qid(val(c, "club")), pays: val(c, "pays"),
        debut: an(val(c, "debut")), fin: an(val(c, "fin")), selection: val(c, "sel") === "true",
        matchs: val(c, "matchs") && /^\d+$/.test(String(val(c, "matchs"))) ? Number(val(c, "matchs")) : null,
      }]);
    }
  }
  const annee = new Date().getUTCFullYear();
  const entrees: Entree[] = [];
  for (const q of ordre) {
    const { b, postes } = parQ.get(q);
    const etiquette = val(b, "pLabel") ?? "";
    if (!etiquette || /^Q\d+$/.test(etiquette)) continue;                 // pas de nom lisible
    let prenom = val(b, "prenomLabel"), nom = val(b, "famLabel");
    if (prenom && /^Q\d+$/.test(prenom)) prenom = null;
    if (nom && /^Q\d+$/.test(nom)) nom = null;
    if (!nom || !prenom) { const m = etiquette.split(/\s+/); nom = nom ?? (m.length > 1 ? m.slice(1).join(" ") : m[0]); prenom = prenom ?? (m.length > 1 ? m[0] : null); }
    const naiss = val(b, "naiss");
    const metres = val(b, "h") ? Number(val(b, "h")) : null;               // valeur normalisée en mètres
    const taille = metres && metres > 1.4 && metres < 2.4 ? Math.round(metres * 100) : null;
    const carrieres = (carr.get(q) ?? []).filter((c) => c.club && !/^Q\d+$/.test(c.club));
    const actuel = carrieres.filter((c) => !c.selection && !c.fin && c.debut && c.debut >= annee - 2).sort((x, y) => (y.debut ?? 0) - (x.debut ?? 0))[0];
    entrees.push({
      ref: q, url: `https://www.wikidata.org/wiki/${q}`, nom_source: etiquette, prenom, nom,
      faits: {
        // Date seulement si elle est connue au jour près (précision 11), sinon l'année seule
        naissance: naiss && val(b, "prec") === "11" && /^\d{4}-\d\d-\d\d/.test(naiss) ? naiss.slice(0, 10) : null,
        genre: qid(val(b, "genre")) === "Q6581097" ? "M" : qid(val(b, "genre")) === "Q6581072" ? "F" : null,
        annee: an(naiss), nationalite: val(b, "natSport") ?? val(b, "nat"), taille,
        poste: postes.size === 1 ? [...postes][0] : null, main: main(val(b, "mainLabel")),
        photo: val(b, "img")?.replace(/^http:/, "https:") ?? null, club: actuel?.club ?? null,
      },
      carrieres,
      liens: lienVolleybox(val(b, "vb"), etiquette),
    });
  }
  return { entrees, fini: ordre.length < LOT_WIKIDATA };
}

// Lien Volleybox d'après l'identifiant noté dans Wikidata (P9823, ex. « p1783 ») : adresse officielle de renvoi
// https://volleybox.net/fr/wd-p1783 (format donné par Wikidata, P1630), qui ouvre le profil.
export function lienVolleybox(id: string | null, nom: string) {
  const ref = (id ?? "").trim();
  if (!/^[pt]\d+$/.test(ref)) return [];
  return [{ source: "volleybox", ref, url: `https://volleybox.net/fr/wd-${ref}`, nom_source: `${nom} (lien repris de Wikidata)` }];
}

// ---------- Appli du club : 10 championnats (fonction cockpit-joueurs de l'appli, 6 décembre 2026) ----------
// POST {HVB_COCKPIT_URL où cockpit-partenaires devient cockpit-joueurs}, en-tête x-cle-cockpit = HVB_COCKPIT_CLE.
// Réponse : { mis_a_jour, clubs: [{ id_lnv, nom, nom_court, ligue, logo }], joueurs: [{ id, club, id_club_lnv, ligue,
// numero, prenom, nom, poste, annee_naissance, nationalite, photo, stats, stats_vbl|stats_lega|stats_ncaa|stats_pls|stats_cvf, notes, maj_le }] }.
// stats_cvf (Tchéquie, CZ1) : { taille, clubs_cvf: [clubs tchèques avec dates d’arrivée et de départ, pret] }, sans statistiques de la saison.
// AR1 (Argentine, 8 décembre 2026) : comme la Belgique (Data Project, aclav) ; noms publiés en capitales, découpés nom d'abord.
// Lecture seule, aucune donnée de contact. Copie locale : ligue_clubs et ligue_joueurs (lues par le site).
const CHAMP_URL = Deno.env.get("HVB_JOUEURS_URL")
  ?? (Deno.env.get("HVB_COCKPIT_URL") ?? "").replace(/cockpit-partenaires\/?$/, "cockpit-joueurs");
const CHAMP_CLE = Deno.env.get("HVB_COCKPIT_CLE") ?? "";
// Colonnes lues pour les listes : sans qualites ni saisons_detail (lues par la fiche seulement)
export const COLONNES_LISTE = "id, id_club, club, ligue, numero, prenom, nom, poste, annee, nationalite, photo, stats, detail, notes, maj_le, vu_le, actif";
const LOT_CHAMP = 700;   // fiches de la base mondiale rapprochées par passage (le reste au passage suivant, 5 min plus tard)
export const LIGUES: Record<string, { nom: string; pays: string }> = {
  B: { nom: "France, Ligue B", pays: "FRA" }, A: { nom: "France, Ligue A", pays: "FRA" },
  DE1: { nom: "Allemagne, 1. Bundesliga", pays: "DEU" },
  IT1: { nom: "Italie, SuperLega", pays: "ITA" }, IT2: { nom: "Italie, Serie A2", pays: "ITA" }, IT3: { nom: "Italie, Serie A3", pays: "ITA" },
  PL1: { nom: "Pologne, TAURON Liga", pays: "POL" }, PL2: { nom: "Pologne, TAURON 1. Liga", pays: "POL" },
  US1: { nom: "États-Unis, NCAA Div. I-II", pays: "USA" }, US3: { nom: "États-Unis, NCAA Div. III", pays: "USA" },
  ES1: { nom: "Espagne, Superliga", pays: "ESP" }, ES2: { nom: "Espagne, Superliga 2", pays: "ESP" },
  PT1: { nom: "Portugal, 1re division", pays: "PRT" }, BE1: { nom: "Belgique, Volley League", pays: "BEL" },
  SRB1: { nom: "Serbie, Superliga", pays: "SRB" },
  CZ1: { nom: "Extraliga (CZE)", pays: "CZE" },
  AR1: { nom: "Superliga (ARG)", pays: "ARG" },   // 8 décembre 2026
  FI1: { nom: "Mestaruusliiga (FIN)", pays: "FIN" },   // 8 décembre 2026 : comme la Belgique (Data Project, lml)   // 7 décembre 2026 : effectifs seulement, statistiques de la saison non publiées
};
// L'appli ne renvoie pas plus de 1 000 joueurs par appel (plafond de lecture Supabase) : la liste des clubs, toujours
// complète, donne les ligues, puis une lecture par ligue ({ ligue }) ; une ligue qui touche encore le plafond est signalée.
async function appelChamp(corps: unknown) {
  const r = await fetch(CHAMP_URL, { method: "POST", headers: { "x-cle-cockpit": CHAMP_CLE, "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  if (!r.ok) throw new Error(`appli du club (cockpit-joueurs) ${r.status}`);
  const d = await r.json();
  if (!Array.isArray(d?.clubs) || !Array.isArray(d?.joueurs)) throw new Error("réponse inattendue de cockpit-joueurs");
  return d;
}
// Synchro complète (saisons passées et leurs qualités) une fois par semaine, le lundi après 8 h (Paris) : la bande
// passante de l'appli (forfait gratuit) est surveillée. Les autres passages demandent { saisons: false } (les qualités de
// la saison en cours suivent toujours). Voir docs/CONSIGNE-COCKPIT-JOUEURS.md de l'appli, § 5.
function heureParis(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { lundi: p.weekday === "Mon", heure: +p.hour, jour: `${p.year}-${p.month}-${p.day}` };
}
export function completDu(curseur: any, d = new Date()): boolean {
  const h = heureParis(d);
  if (!curseur?.complet_le) return true;                       // jamais faite : la première passe est complète
  if (!h.lundi || h.heure < 8) return false;
  return heureParis(new Date(curseur.complet_le)).jour !== h.jour; // pas encore faite ce lundi
}
async function lireChampionnats(complet = true): Promise<{ clubs: any[]; joueurs: any[]; coupees: string[] }> {
  if (!CHAMP_URL || !CHAMP_CLE) throw new Error("adresse ou clé de l'appli du club absente (secrets HVB_COCKPIT_URL et HVB_COCKPIT_CLE)");
  const leger = complet ? {} : { saisons: false };
  const tout = await appelChamp(leger);
  const ligues = [...new Set([...tout.clubs.map((c: any) => c.ligue), ...tout.joueurs.map((j: any) => j.ligue)].filter(Boolean))] as string[];
  const parId = new Map<string, any>();
  const coupees: string[] = [];
  for (const l of ligues) {
    const d = await appelChamp({ ligue: l, ...leger });
    if (d.joueurs.length >= 1000) coupees.push(l);
    for (const j of d.joueurs) if (j?.id) parId.set(String(j.id), j);
  }
  for (const j of tout.joueurs) if (j?.id && !parId.has(String(j.id))) parId.set(String(j.id), j);
  return { clubs: tout.clubs, joueurs: [...parId.values()], coupees };
}
// Détail : statistiques brutes de la source, plus tout champ que l'appli ajoute (ex. saisons passées, 6 décembre 2026),
// gardé tel quel pour que le cockpit l'affiche sans attendre une nouvelle version de cette fonction.
// Les qualités détaillées (§ 4 quater, environ 1 ko par joueur et par saison) vont dans leurs colonnes (qualites,
// saisons_detail) ; le détail garde les saisons passées allégées (notes et stats), lues par les listes.
const CHAMPS_CONNUS = new Set(["id", "club", "id_club_lnv", "ligue", "numero", "prenom", "nom", "poste", "annee_naissance", "nationalite", "photo",
  "stats", "stats_vbl", "stats_lega", "stats_ncaa", "stats_pls", "stats_cvf", "notes", "maj_le", "qualites"]);
const detailDe = (j: any) => {
  const d: any = { ...(j.stats_vbl ?? j.stats_lega ?? j.stats_ncaa ?? j.stats_pls ?? j.stats_cvf ?? {}) };
  for (const k of Object.keys(j ?? {})) if (!CHAMPS_CONNUS.has(k) && j[k] != null && !(k in d)) d[k] = j[k];
  if (Array.isArray(d.saisons)) d.saisons = d.saisons.map((x: any) => { if (!x || typeof x !== "object") return x; const { qualites: _q, ...reste } = x; return reste; });
  return Object.keys(d).length ? d : null;
};
const saisonsCompletes = (j: any) => Array.isArray(j?.saisons) && j.saisons.some((x: any) => x && x.qualites) ? j.saisons : null;
// Saisons passées envoyées par l'appli : liste [{ saison, ligue?, club?, stats }] ou objet { "2025-2026": {…} }
function saisonsDe(j: any): any[] {
  const d = j.detail ?? {};
  for (const k of Object.keys(d)) {
    let v = d[k];
    if (v && typeof v === "object" && !Array.isArray(v) && /saison|histor/i.test(k)) v = Object.keys(v).map((s) => ({ saison: s, ...(typeof v[s] === "object" ? v[s] : {}) }));
    if (Array.isArray(v) && v.length && v.every((x: any) => x && typeof x === "object" && (x.saison ?? x.season))) return v;
  }
  return [];
}
// Ligne de la copie locale (ligue_joueurs) -> entrée de la base mondiale. Tous ces championnats sont masculins.
function entreeChamp(j: any): Entree | null {
  if (!j?.id || !j.nom) return null;
  const d = j.detail ?? {};
  const lig = LIGUES[j.ligue];
  const taille = +(d.taille ?? 0) || null;
  const lnv = j.ligue === "A" || j.ligue === "B";
  const photoId = /TeamPlayer_\d+_(\d+)/.exec(j.photo ?? "")?.[1];
  return {
    ref: String(j.id),
    url: lnv && photoId ? `https://lnv-web.dataproject.com/PlayerDetails.aspx?TeamID=${j.id_club}&PlayerID=${photoId}&ID=139` : null,
    nom_source: `${(j.nom ?? "").toUpperCase()} ${j.prenom ?? ""}`.trim(), prenom: j.prenom ? titre(j.prenom) : null, nom: titre(j.nom),
    faits: { genre: "M", annee: j.annee, nationalite: j.nationalite, poste: d.poste_estime ? null : poste(j.poste), club: j.club, taille: taille && taille > 150 && taille < 240 ? taille : null },
    carrieres: j.club ? [{ club: j.club, club_ref: `club-${j.id_club}`, pays: lig?.pays ?? null, debut: +SAISON.slice(0, 4), fin: null }] : [],
    stats: (j.stats && j.stats.s > 0 ? [{ competition: lig?.nom ?? j.ligue, saison: SAISON, equipe: j.club, stats: j.stats }] : []).concat(
      saisonsDe(j).map((x: any) => {
        const st = x.stats ?? x, saison = String(x.saison ?? x.season).replace("/", "-");
        return { competition: LIGUES[x.ligue]?.nom ?? x.ligue ?? x.competition ?? lig?.nom ?? j.ligue, saison, equipe: x.club ?? x.equipe ?? null, stats: st };
      }).filter((x: any) => x.saison !== SAISON && x.stats && (+x.stats.s > 0 || +x.stats.sets > 0))),
  } as Entree;
}
// Lecture complète : copie locale à jour, joueurs absents marqués inactifs (jamais effacés).
async function copierChampionnats(db: any, complet = true) {
  const debut = new Date().toISOString();
  const { clubs, joueurs, coupees } = await lireChampionnats(complet);
  const lots = async (table: string, lignes: any[], conflit: string) => {
    for (let i = 0; i < lignes.length; i += 500) {
      const { error } = await db.from(table).upsert(lignes.slice(i, i + 500), { onConflict: conflit });
      if (error) throw new Error(`${table} : ${error.message}`);
    }
  };
  await lots("ligue_clubs", clubs.filter((c: any) => c.id_lnv != null && c.nom).map((c: any) => ({
    id_lnv: c.id_lnv, nom: c.nom, nom_court: c.nom_court ?? null, ligue: c.ligue, logo: c.logo ?? null, maj_le: debut })), "id_lnv");
  const nomClub = new Map<number, string>(clubs.map((c: any) => [c.id_lnv, c.nom]));
  const vus = new Map<string, any>();
  for (const j of joueurs) if (j?.id) vus.set(String(j.id), j);
  // Saisons passées déjà copiées : gardées si l'appli ne les renvoie pas cette fois (jamais effacées par un oubli)
  const anciennes = new Map<string, any>();
  for (let p = 0; ; p++) {
    const { data, error } = await db.from("ligue_joueurs").select("id, saisons:detail->saisons").not("detail->saisons", "is", null).range(p * 1000, p * 1000 + 999);
    if (error) throw error;
    for (const x of data ?? []) if (Array.isArray(x.saisons) && x.saisons.length) anciennes.set(x.id, x.saisons);
    if ((data ?? []).length < 1000) break;
  }
  const detailGarde = (j: any) => {
    const d = detailDe(j), a = anciennes.get(String(j.id));
    if (!a || (d && Array.isArray(d.saisons) && d.saisons.length)) return d;
    return { ...(d ?? {}), saisons: a };
  };
  const ligne = (j: any) => ({
    id: String(j.id), id_club: j.id_club_lnv ?? null, club: j.club ?? nomClub.get(j.id_club_lnv) ?? null, ligue: j.ligue,
    numero: j.numero ?? null, prenom: j.prenom ?? null, nom: j.nom ?? null, poste: j.poste ?? null, annee: j.annee_naissance ?? null,
    nationalite: j.nationalite ?? null, photo: j.photo ?? null, stats: j.stats ?? null, detail: detailGarde(j), notes: j.notes ?? null,
    qualites: j.qualites ?? null, maj_le: j.maj_le ?? null, vu_le: debut, actif: true });
  // Saisons passées complètes : seulement quand l'appli les envoie (lundi) ; sinon la colonne n'est pas touchée
  // (deux envois séparés : un upsert écrit toutes les colonnes nommées, même vides).
  const tous = [...vus.values()];
  const avec = tous.filter(saisonsCompletes), sans = tous.filter((j) => !saisonsCompletes(j));
  await lots("ligue_joueurs", avec.map((j: any) => ({ ...ligne(j), saisons_detail: saisonsCompletes(j) })), "id");
  await lots("ligue_joueurs", sans.map(ligne), "id");
  const { error, count } = await db.from("ligue_joueurs").update({ actif: false }, { count: "exact" }).eq("actif", true).lt("vu_le", debut);
  if (error) throw error;
  return { debut, complet, clubs: clubs.length, joueurs: vus.size, avec_saisons_completes: avec.length, inactifs: count ?? 0, ligues_coupees: coupees };
}
// Fin d'une lecture complète : les fiches de la base mondiale dont le joueur n'est plus dans aucun de ces championnats
// perdent leur club « appli-club » (elles ne sont plus « en activité » par cette source).
async function retirerAnciensClubs(db: any, debut: string) {
  const actifs = new Set<string>(), anciens = new Set<string>();
  for (let n = 0; ; n++) {
    const { data, error } = await db.from("volley_identites").select("personne_id, vu_le").eq("source", "appli-club").range(n * 1000, n * 1000 + 999);
    if (error) throw error;
    for (const x of data ?? []) (x.vu_le >= debut ? actifs : anciens).add(x.personne_id);
    if ((data ?? []).length < 1000) break;
  }
  const ids = [...anciens].filter((id) => !actifs.has(id));
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await db.from("volley_faits").delete().eq("source", "appli-club").eq("champ", "club").in("personne_id", ids.slice(i, i + 200));
    if (error) throw error;
    const r = await db.rpc("volley_resoudre_lot", { ids: ids.slice(i, i + 200) });
    if (r.error) throw r.error;
  }
  return ids.length;
}

// ---------- Un passage pour une source ----------
async function passage(db: any, source: any, recommencer = false) {
  const curseur = recommencer ? {} : (source.curseur ?? {});
  let bilan: any, suite: any = {};
  if (source.id === "wikidata") {
    const offset = curseur.en_cours ? curseur.offset ?? 0 : 0;
    const { entrees, fini } = await lotWikidata(offset);
    bilan = await integrer(db, "wikidata", entrees);
    const total = (curseur.en_cours ? curseur.total ?? {} : {}) as any;
    for (const k of Object.keys(bilan)) total[k] = (total[k] ?? 0) + bilan[k];
    suite = fini ? { en_cours: false, termine_le: new Date().toISOString(), total } : { en_cours: true, offset: offset + LOT_WIKIDATA, total };
    bilan = { ...bilan, offset, fini };
  } else if (source.id === "appli-club") {
    // Premier passage : lecture complète et copie locale ; puis la base mondiale par lots de LOT_CHAMP joueurs
    let offset = 0, debut = curseur.debut, copie: any = curseur.copie;
    if (curseur.en_cours && debut) offset = curseur.offset ?? 0;
    else { copie = await copierChampionnats(db, recommencer || completDu(curseur)); debut = copie.debut; }
    const { data, error } = await db.from("ligue_joueurs").select(COLONNES_LISTE).eq("actif", true).order("id").range(offset, offset + LOT_CHAMP - 1);
    if (error) throw error;
    const entrees = (data ?? []).map(entreeChamp).filter((e: Entree | null): e is Entree => !!e);
    bilan = await integrer(db, "appli-club", entrees);
    const total = (curseur.en_cours ? curseur.total ?? {} : {}) as any;
    for (const k of Object.keys(bilan)) total[k] = (total[k] ?? 0) + bilan[k];
    const fini = (data ?? []).length < LOT_CHAMP;
    if (fini) total.plus_en_activite = await retirerAnciensClubs(db, debut);
    const complet_le = copie?.complet && copie?.debut ? copie.debut : curseur.complet_le ?? null;
    suite = fini ? { en_cours: false, termine_le: new Date().toISOString(), total, copie, complet_le } : { en_cours: true, offset: offset + LOT_CHAMP, debut, total, copie, complet_le };
    bilan = { ...bilan, offset, fini, copie };
  } else throw new Error(`pas de lecteur pour la source « ${source.id} »`);
  await db.from("sources_joueurs").update({ curseur: suite, bilan: { ...bilan, le: new Date().toISOString() },
    derniere_maj: suite.en_cours ? source.derniere_maj : new Date().toISOString() }).eq("id", source.id);
  return { source: source.id, ...bilan };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let permis = !!CLE_SYNCHRO && req.headers.get("x-cle-synchro") === CLE_SYNCHRO;
  if (!permis) permis = !!(await proprietaire(db, (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""))).data.user;
  if (!permis) return json({ erreur: "non autorisé" }, 401);
  const corps = await req.json().catch(() => ({}));

  if (corps.bilan) {
    const compte = async (t: string, f?: (q: any) => any) => { let q = db.from(t).select("*", { count: "exact", head: true }); if (f) q = f(q); return (await q).count ?? 0; };
    const { data: sources } = await db.from("sources_joueurs").select("id, nom, etat, derniere_maj, bilan, curseur").order("priorite", { ascending: false });
    return json({
      personnes: await compte("volley_personnes"), a_verifier: await compte("volley_personnes", (q) => q.eq("a_verifier", true)),
      identites: await compte("volley_identites"), plusieurs_sources: null,
      liens_volleybox: await compte("volley_identites", (q) => q.eq("source", "volleybox")),
      carrieres: await compte("volley_carrieres"), selections: await compte("volley_carrieres", (q) => q.eq("selection", true)),
      stats: await compte("volley_stats"), sources,
    });
  }

  // Doublons de la base mondiale (même nom, prénom et année de naissance) : { doublons: true } = aperçu sans rien
  // changer ; { doublons: true, fusionner: true } = fusion (identités, valeurs, carrières, stats, suivis passent sur la
  // fiche qui a le plus de sources ; l'autre est supprimée).
  if (corps.doublons) {
    const { data, error } = await db.rpc("volley_doublons");
    if (error) return json({ erreur: error.message }, 500);
    const paires = (data ?? []) as any[];
    if (!corps.fusionner) return json({ doublons: paires.length, exemples: paires.slice(0, 15) });
    let faits = 0;
    for (const x of paires) {
      const r = await db.rpc("volley_fusionner", { garder: x.garder, retirer: x.retirer });
      if (r.error) return json({ erreur: r.error.message, fusionnes: faits }, 500);
      faits++;
    }
    return json({ fusionnes: faits });
  }

  const { data: sources, error } = await db.from("sources_joueurs").select("*").eq("etat", "autorisee");
  if (error) return json({ erreur: error.message }, 500);
  try {
    if (corps.source) {
      const s = (sources ?? []).find((x: any) => x.id === corps.source);
      if (!s) return json({ erreur: `source « ${corps.source} » inconnue ou non autorisée` }, 403);
      if (corps.essai) {
        // Lecture sans rien écrire : ce que la source donne vraiment (5 exemples)
        if (s.id === "appli-club") {
          const d = await lireChampionnats(!!corps.complet);   // essai léger par défaut (bande passante de l'appli)
          const parLigue: Record<string, number> = {};
          for (const j of d.joueurs) parLigue[j.ligue] = (parLigue[j.ligue] ?? 0) + 1;
          const champs: Record<string, number> = {};
          for (const j of d.joueurs) for (const k of Object.keys(j)) champs[k] = (champs[k] ?? 0) + 1;
          const avecSaisons = d.joueurs.filter((j: any) => saisonsDe({ detail: detailDe(j) }).length).length;
          return json({ source: s.id, clubs: d.clubs.length, joueurs: d.joueurs.length, par_ligue: parLigue, ligues_coupees: d.coupees, champs, avec_saisons: avecSaisons,
            exemples: d.joueurs.slice(0, 3).map((j: any) => entreeChamp({ ...j, id_club: j.id_club_lnv, annee: j.annee_naissance, detail: detailDe(j) })) });
        }
        const e = s.id === "wikidata" ? (await lotWikidata(corps.offset ?? 0)).entrees : [];
        return json({ source: s.id, lus: e.length, exemples: e.slice(0, 5) });
      }
      return json(await passage(db, s, !!corps.recommencer));
    }
    // Automatique : un passage en cours d'abord, sinon la source la plus en retard sur sa période
    const auto = (sources ?? []).filter((s: any) => s.auto && PERIODE[s.id]);
    const enCours = auto.find((s: any) => s.curseur?.en_cours);
    const due = enCours ?? auto.filter((s: any) => !s.derniere_maj || Date.now() - Date.parse(s.derniere_maj) > PERIODE[s.id])
      .sort((a: any, b: any) => Date.parse(a.derniere_maj ?? 0) - Date.parse(b.derniere_maj ?? 0))[0];
    if (!due) return json({ rien: true });
    return json(await passage(db, due));
  } catch (e) {
    return json({ erreur: String((e as Error).message ?? e) }, 500);
  }
});
