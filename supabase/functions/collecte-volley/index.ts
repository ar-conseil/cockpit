// Collecte des joueurs de volley dans la base unifiée (6 décembre 2026, recrutement de Harnes Volley).
// Ne lit que les sources dont l'état est « autorisee » (données ouvertes ou accord écrit noté dans sources_joueurs) :
//   - wikidata   : données ouvertes CC0 (query.wikidata.org), joueurs de volley (P106 = Q15117302) : identité,
//                  naissance, nationalité sportive, taille, poste, main, photo libre (Commons), clubs et sélections
//                  avec années (P54). Lu par lots de 1 000, relu en entier chaque semaine.
//   - appli-club : joueurs de Volstar M2 et statistiques de la saison, déjà repris de la LNV chaque jour par l'appli
//                  du club (tables publiques joueurs_lnv et equipes_lnv, clé publique de l'appli).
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
// Appli du club : adresse et clé PUBLIQUES (déjà dans assets/config.js du site), lecture seule des tables publiques.
const CLUB_URL = Deno.env.get("APPLI_CLUB_URL") ?? "https://xuqnajwjigknnrwtmwmw.supabase.co";
const CLUB_CLE = Deno.env.get("APPLI_CLUB_CLE") ?? "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh1cW5handqaWdrbm5yd3Rtd213Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNDM3NDIsImV4cCI6MjEwODYxOTc0Mn0.2aoXG_ZH4Pr_ePQlNKJziJDy3cKhd72zUBDzAdRJn08";
const UA = "Cockpit-recrutement/1.0 (usage interne d'un club de volley)";
const LOT_WIKIDATA = 1000;
const SAISON = (() => { const d = new Date(); const a = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${a}-${a + 1}`; })();
const PERIODE: Record<string, number> = { "appli-club": 20 * 3600e3, wikidata: 7 * 24 * 3600e3 };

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
  carrieres?: { club: string; club_ref?: string | null; pays?: string | null; debut?: number | null; fin?: number | null; selection?: boolean }[];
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
    for (const c of e.carrieres ?? []) carrieres.push({ personne_id: id, source, club: c.club, club_ref: c.club_ref ?? c.club, pays: c.pays ?? null, debut: c.debut ?? null, fin: c.fin ?? null, selection: !!c.selection });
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
SELECT ?p ?club ?clubLabel ?pays ?debut ?fin ?sel WHERE {
  VALUES ?p { ${valeurs} }
  ?p p:P54 ?st . ?st ps:P54 ?club .
  OPTIONAL { ?st pq:P580 ?debut } OPTIONAL { ?st pq:P582 ?fin }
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

// ---------- Appli du club (LNV Ligue A et B, Bundesliga allemande : ce que l'appli du club lit déjà) ----------
// Championnat d'une équipe : colonne « ligue » de l'appli (A, B), sinon l'adresse des photos de ses joueurs (lnv, vbl).
const PAYS_LIGUE: Record<string, string> = { lnv: "FRA", vbl: "DEU", lega: "ITA" };
function sourcePhoto(u: string | null | undefined): string | null {
  const m = /dataproject\.com\/([a-z]+)\//.exec(u ?? "");
  return m ? m[1] : /legavolley\.it/.test(u ?? "") ? "lega" : null;
}
function competition(src: string, ligue: string | null): string {
  if (src === "lnv") return ligue === "A" ? "Ligue A" : "Volstar M2";
  if (src === "vbl") return "Bundesliga (Allemagne)";
  if (src === "lega") return "Lega Volley (Italie)";
  return src.toUpperCase();
}
async function lireAppliClub(): Promise<Entree[]> {
  if (!CLUB_CLE) throw new Error("clé publique de l'appli du club absente (secret APPLI_CLUB_CLE)");
  const lire = async (chemin: string) => {
    const r = await fetch(`${CLUB_URL}/rest/v1/${chemin}`, { headers: { apikey: CLUB_CLE, Authorization: `Bearer ${CLUB_CLE}` } });
    if (!r.ok) throw new Error(`appli du club ${r.status}`);
    return r.json();
  };
  const [joueurs, equipes] = await Promise.all([
    lire("joueurs_lnv?select=equipe,numero,prenom,nom,poste,annee,photo,photo_id,nationalite,stats,maj_le"),
    lire("equipes_lnv?select=*"),
  ]);
  const equipe = new Map<number, any>((equipes as any[]).map((e) => [e.id, e]));
  const srcEquipe = new Map<number, string>();
  for (const j of joueurs as any[]) { const src = sourcePhoto(j.photo); if (src) srcEquipe.set(j.equipe, src); }
  return (joueurs as any[]).map((j) => {
    const e = equipe.get(j.equipe);
    const src = srcEquipe.get(j.equipe) ?? (e ? "lnv" : "");
    if (!src) return null;   // équipe dont on ne sait pas le championnat : laissée de côté
    const club = e?.nom ?? null;
    const comp = competition(src, e?.ligue ?? null);
    const lnv = src === "lnv";
    // Référence stable : numéro de photo (LNV, Bundesliga), clé du joueur dans l'adresse de la photo (Lega Volley), sinon équipe + numéro
    const cleLega = /[?&]Key=([^&]+)/.exec(j.photo ?? "")?.[1];
    const ref = j.photo_id ? (lnv ? String(j.photo_id) : `${src}-${j.photo_id}`) : src === "lega" && cleLega ? `lega-${cleLega}` : `${lnv ? "" : src + "-"}${j.equipe}-${j.numero}`;
    return {
      ref, url: j.photo_id && lnv ? `https://lnv-web.dataproject.com/PlayerDetails.aspx?TeamID=${j.equipe}&PlayerID=${j.photo_id}&ID=139` : null,
      nom_source: `${(j.nom ?? "").toUpperCase()} ${j.prenom ?? ""}`.trim(), prenom: j.prenom ? titre(j.prenom) : null, nom: titre(j.nom ?? ""),
      faits: { annee: j.annee, nationalite: j.nationalite, poste: poste(j.poste), club },
      carrieres: club ? [{ club, club_ref: `${src}-${j.equipe}`, pays: PAYS_LIGUE[src] ?? null, debut: +SAISON.slice(0, 4), fin: null }] : [],
      stats: j.stats && j.stats.m > 0 ? [{ competition: comp, saison: SAISON, equipe: club, stats: j.stats }] : [],
    } as Entree;
  }).filter((e): e is Entree => !!e && !!e.nom);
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
    bilan = await integrer(db, "appli-club", await lireAppliClub());
    suite = { en_cours: false, termine_le: new Date().toISOString() };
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

  const { data: sources, error } = await db.from("sources_joueurs").select("*").eq("etat", "autorisee");
  if (error) return json({ erreur: error.message }, 500);
  try {
    if (corps.source) {
      const s = (sources ?? []).find((x: any) => x.id === corps.source);
      if (!s) return json({ erreur: `source « ${corps.source} » inconnue ou non autorisée` }, 403);
      if (corps.essai) {
        // Lecture sans rien écrire : ce que la source donne vraiment (5 exemples)
        const e = s.id === "wikidata" ? (await lotWikidata(corps.offset ?? 0)).entrees : s.id === "appli-club" ? await lireAppliClub() : [];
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
