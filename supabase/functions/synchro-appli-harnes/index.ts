// Partenaires Harnes synchronisés en temps réel avec l'appli du club (3 décembre 2026).
// Une seule liste de partenaires vue des deux côtés : un partenaire ajouté, modifié ou retiré dans le cockpit l'est
// aussitôt dans l'appli, et inversement.
//  - cockpit -> appli : la base du cockpit appelle cette fonction (x-cle-synchro) dès qu'une fiche Harnes change ;
//    la fiche est envoyée à la fonction synchro-cockpit de l'appli ;
//  - appli -> cockpit : l'appli appelle cette fonction (x-cle-cockpit = HVB_COCKPIT_CLE) avec une entreprise ;
//    la fiche est créée ou mise à jour ici.
//  - rattrapage (Antonin connecté, ou x-cle-synchro) : { tout: true, essai: true } montre ce que donnerait l'envoi
//    de toutes les fiches signées, sans rien écrire ; { tout: true } le fait.
//  - contreparties (3 décembre 2026) : même liste des deux côtés (texte + livrée), envoyée quand elle change ;
//    { contreparties_pack: true, essai? } remplit chaque partenaire signé : liste de la fiche + celle de l'appli
//    + contreparties de son pack (essai par défaut, essai: false pour écrire ; la synchro l'envoie ensuite à l'appli).
// Champs partagés : nom, métier, ville, site, pack, « partenaire actif » (fiche signée / perdue) et contreparties.
// Jamais envoyés : montant, contacts, notes, avantages, contrat, financements publics.
// Secrets déjà en place : CLE_SYNCHRO, HVB_COCKPIT_URL (adresse de cockpit-partenaires, dont on déduit celle de
// synchro-cockpit) et HVB_COCKPIT_CLE.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { proprietaire } from "../_partage/acces.ts";

const PROJET = "harnes-volley";
const CLE_SYNCHRO = Deno.env.get("CLE_SYNCHRO") ?? "";
const CLE_APPLI = Deno.env.get("HVB_COCKPIT_CLE") ?? "";
const URL_APPLI = Deno.env.get("HVB_SYNCHRO_URL")
  ?? (Deno.env.get("HVB_COCKPIT_URL") ?? "").replace(/cockpit-partenaires\/?$/, "synchro-cockpit");
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });
const cle = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/\b(sas|sasu|sarl|eurl|sa|sci|groupe|ets|etablissements)\b/g, "").replace(/[^a-z0-9]+/g, "");
const estSigne = (e: string | null) => /sign|factur|encaiss/i.test(e ?? "");
const estPerdu = (e: string | null) => /abandon|perdu/i.test(e ?? "");
const PACKS: Record<string, string> = { basic: "Basic", club: "Club", business: "Business", premium: "Premium" };
// Contreparties de chaque pack 2026-2027 (comme data/packs.json de l'appli : chaque pack reprend celles du précédent).
const CP_BASIC = ["Goodies HVB", "Panneau LED", "Réseaux sociaux"];
const CP_CLUB = [...CP_BASIC, "Tenue de match", "Communication Arena"];
const CP_BUSINESS = [...CP_CLUB, "Trophée MVP", "Événement B to B"];
const CP_PACK: Record<string, string[]> = { basic: CP_BASIC, club: CP_CLUB, business: CP_BUSINESS,
  premium: [...CP_BUSINESS, "Stickers terrain", "Événement privé"] };
const cleCp = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
type Cp = { texte: string; fait?: boolean; le?: string | null };
const aujourdhui = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
// Liste du cockpit mise à jour d'après une liste reçue (ordre reçu ; date de livraison gardée, ou posée si nouvelle).
const fusionner = (avant: Cp[], recu: { texte: string; fait?: boolean }[]) => {
  const vu = new Set<string>();
  const res: Cp[] = [];
  for (const r of recu) {
    const t = (r?.texte ?? "").trim(), k = cleCp(t);
    if (!t || vu.has(k)) continue;
    vu.add(k);
    const a = avant.find((x) => cleCp(x.texte ?? "") === k);
    const fait = !!r.fait;
    res.push({ texte: a?.texte ?? t, fait, le: fait ? (a?.fait && a.le ? a.le : aujourdhui()) : null });
  }
  return res;
};
const memeListe = (a: Cp[], b: Cp[]) => a.length === b.length && a.every((x, i) => cleCp(x.texte) === cleCp(b[i].texte) && !!x.fait === !!b[i].fait);

// deno-lint-ignore no-explicit-any
type Fiche = { id: string; nom: string; etape: string | null; type: string; donnees: Record<string, any> | null };
type Entreprise = { appli_id: number; cockpit_id: string | null; nom: string; metier: string | null; ville: string | null; site: string | null; pack: string | null; actif: boolean;
  contreparties?: { texte: string; fait?: boolean }[] };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erreur: "POST seulement" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const corps = await req.json().catch(() => ({}));

  // Ce que l'appli doit savoir d'une fiche (null : rien à envoyer).
  const versAppli = (f: Fiche, avecContreparties = false) => {
    const d = f.donnees ?? {};
    if (d.public) return null; // financements publics : jamais dans l'appli
    const lie = !!d.appli_id;
    const actif = estSigne(f.etape) ? true : estPerdu(f.etape) ? false : undefined;
    if (!lie && actif !== true) return null; // prospect jamais passé par l'appli
    const e = d.entreprise ?? {};
    return { cockpit_id: f.id, nom: (d.appli_nom || f.nom || "").trim(), metier: e.activite ?? null, ville: e.ville ?? null,
      site: e.site ?? null, pack: typeof d.pack === "string" ? d.pack.toLowerCase() : null, actif,
      ...(avecContreparties && Array.isArray(d.contreparties)
        ? { contreparties: (d.contreparties as Cp[]).filter((c) => c?.texte).map((c) => ({ texte: c.texte, fait: !!c.fait })) } : {}) };
  };
  const appeler = async (charge: unknown) => {
    if (!URL_APPLI || !CLE_APPLI) throw new Error("adresse ou clé de l'appli absente (HVB_COCKPIT_URL, HVB_COCKPIT_CLE)");
    const r = await fetch(URL_APPLI, { method: "POST", headers: { "Content-Type": "application/json", "x-cle-cockpit": CLE_APPLI }, body: JSON.stringify(charge) });
    if (!r.ok) throw new Error(`appli ${r.status} : ${(await r.text()).slice(0, 200)}`);
    return await r.json();
  };
  // Garde le lien avec l'entreprise de l'appli dans la fiche (sans réécrire si rien ne change).
  const lier = async (f: Fiche, appliId: number | undefined, appliNom?: string) => {
    if (!appliId) return;
    const d = f.donnees ?? {};
    if (d.appli_id === appliId && (!appliNom || d.appli_nom === appliNom)) return;
    await db.from("clients").update({ donnees: { ...d, appli_id: appliId, ...(appliNom ? { appli_nom: appliNom } : {}) } }).eq("id", f.id);
  };

  try {
    // ---------- Appli -> cockpit ----------
    if (CLE_APPLI && req.headers.get("x-cle-cockpit") === CLE_APPLI) {
      const e = corps.entreprise as Entreprise;
      if (!e?.appli_id || !e.nom) return json({ erreur: "entreprise incomplète" }, 400);
      const { data: act } = await db.from("activites").select("etapes").eq("id", PROJET).maybeSingle();
      const etapes = (act?.etapes ?? []) as string[];
      const etapeSignee = etapes.find((x) => /sign/i.test(x)) ?? etapes.find((x) => estSigne(x)) ?? "Signé";
      const etapePerdue = etapes.find((x) => estPerdu(x)) ?? "Perdu";
      const { data: fiches } = await db.from("clients").select("id, nom, etape, type, donnees").eq("activite_id", PROJET);
      const liste = ((fiches ?? []) as Fiche[]).filter((f) => !f.donnees?.public);
      const noms = (f: Fiche) => [f.donnees?.appli_nom, f.nom, f.donnees?.entreprise?.nom].filter(Boolean).map(cle);
      const f = (e.cockpit_id && liste.find((x) => x.id === e.cockpit_id))
        || liste.find((x) => x.donnees?.appli_id === e.appli_id)
        || liste.find((x) => !x.donnees?.appli_id && noms(x).includes(cle(e.nom)));
      const pack = e.pack ? PACKS[e.pack] ?? null : null;

      if (!f) {
        if (!e.actif) return json({ action: "rien" });
        const donnees = { pack, appli_id: e.appli_id, appli_nom: e.nom,
          ...(Array.isArray(e.contreparties) ? { contreparties: fusionner([], e.contreparties) } : {}),
          entreprise: { nom: e.nom, activite: e.metier, ville: e.ville, site: e.site?.replace(/^https?:\/\//i, "").replace(/\/$/, "") ?? null, tel: null } };
        const { data: cree, error } = await db.from("clients").insert({ activite_id: PROJET, nom: e.nom, type: "partenaire", etape: etapeSignee, donnees })
          .select("id").single();
        if (error) throw error;
        await db.from("suivis").insert({ activite_id: PROJET, client_id: cree.id, type: "note", contenu: "Partenaire ajouté depuis l'appli du club." });
        return json({ action: "créée", cockpit_id: cree.id });
      }

      const d = { ...(f.donnees ?? {}) };
      const ent = { ...(d.entreprise ?? {}) };
      let change = false;
      const poser = (o: Record<string, unknown>, k: string, v: unknown) => { if (v != null && v !== "" && o[k] !== v) { o[k] = v; change = true; } };
      poser(d, "appli_id", e.appli_id);
      if (cle(e.nom) !== cle(d.appli_nom || f.nom)) poser(d, "appli_nom", e.nom);
      poser(ent, "activite", e.metier);
      poser(ent, "ville", e.ville);
      const siteCourt = e.site?.replace(/^https?:\/\//i, "").replace(/\/$/, "");
      if (siteCourt && (ent.site ?? "").replace(/^https?:\/\//i, "").replace(/\/$/, "") !== siteCourt) poser(ent, "site", siteCourt);
      if (pack && d.pack !== pack) poser(d, "pack", pack);
      if (change) d.entreprise = ent;
      if (Array.isArray(e.contreparties)) {
        const avant = Array.isArray(d.contreparties) ? d.contreparties as Cp[] : [];
        const apres = fusionner(avant, e.contreparties);
        if (!memeListe(avant, apres)) { d.contreparties = apres; change = true; }
      }
      let etape = f.etape;
      if (!e.actif && estSigne(f.etape)) etape = etapePerdue;
      if (e.actif && !estSigne(f.etape)) etape = etapeSignee;
      if (!change && etape === f.etape) return json({ action: "rien", cockpit_id: f.id });
      const maj: Record<string, unknown> = { donnees: d, modifie_le: new Date().toISOString() };
      if (etape !== f.etape) {
        maj.etape = etape;
        if (e.actif) maj.type = "partenaire";
      }
      const { error } = await db.from("clients").update(maj).eq("id", f.id);
      if (error) throw error;
      if (etape !== f.etape) await db.from("suivis").insert({ activite_id: PROJET, client_id: f.id, type: "note",
        contenu: e.actif ? "Partenaire réactivé dans l'appli du club." : "Partenaire retiré de l'appli du club." });
      return json({ action: "modifiée", cockpit_id: f.id });
    }

    // ---------- Cockpit -> appli ----------
    let autorise = !!CLE_SYNCHRO && req.headers.get("x-cle-synchro") === CLE_SYNCHRO;
    if (!autorise) {
      const jeton = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data } = jeton ? await proprietaire(db, jeton) : { data: { user: null } };
      autorise = !!data?.user;
    }
    if (!autorise) return json({ erreur: "non autorisé" }, 401);

    // Fiche supprimée : l'entreprise liée est retirée de l'appli (désactivée, jamais effacée).
    if (corps.supprime && corps.id) {
      if (!corps.appli_id) return json({ action: "rien" });
      return json(await appeler({ fiche: { cockpit_id: corps.id, nom: corps.nom ?? "", actif: false } }));
    }
    // Une fiche modifiée.
    if (corps.id) {
      const { data: f } = await db.from("clients").select("id, nom, etape, type, donnees").eq("id", corps.id).eq("activite_id", PROJET).maybeSingle();
      if (!f) return json({ action: "rien" });
      const charge = versAppli(f as Fiche, corps.contreparties === true);
      if (!charge) return json({ action: "rien" });
      const rep = await appeler({ fiche: charge });
      await lier(f as Fiche, rep.id);
      return json(rep);
    }
    // Remplissage des contreparties de chaque partenaire signé (fiche + appli + pack).
    if (corps.contreparties_pack) {
      const essai = corps.essai !== false;
      const lu = await appeler({ lire_contreparties: true });
      const appli = (lu.contreparties ?? {}) as Record<string, { texte: string; fait: boolean }[]>;
      const { data: fiches } = await db.from("clients").select("id, nom, etape, type, donnees").eq("activite_id", PROJET);
      const bilan: unknown[] = [];
      const sansPack: string[] = [];
      for (const f of (fiches ?? []) as Fiche[]) {
        const d = f.donnees ?? {};
        if (d.public || !estSigne(f.etape)) continue;
        const pack = typeof d.pack === "string" ? d.pack.toLowerCase() : "";
        const avant = Array.isArray(d.contreparties) ? d.contreparties as Cp[] : [];
        const ici = appli[f.id] ?? [];
        if (!CP_PACK[pack] && !ici.length) { if (!avant.length) sansPack.push(f.nom); continue; }
        // Union : la fiche d'abord, puis l'appli, puis le pack ; livrée si elle l'est d'un côté.
        const recu: { texte: string; fait: boolean }[] = [];
        const ajouter = (t: string, fait: boolean) => {
          const x = recu.find((r) => cleCp(r.texte) === cleCp(t));
          if (x) x.fait = x.fait || fait; else if (t.trim()) recu.push({ texte: t.trim(), fait });
        };
        for (const c of avant) ajouter(c.texte ?? "", !!c.fait);
        for (const c of ici) ajouter(c.texte, !!c.fait);
        for (const t of CP_PACK[pack] ?? []) ajouter(t, false);
        const apres = fusionner(avant, recu);
        if (memeListe(avant, apres)) continue;
        bilan.push({ fiche: f.nom, pack: PACKS[pack] ?? null, avant: avant.length, apres: apres.length,
          ajoutees: apres.filter((c) => !avant.some((a) => cleCp(a.texte ?? "") === cleCp(c.texte))).map((c) => c.texte),
          livrees: apres.filter((c) => c.fait).length });
        if (!essai) {
          const { error } = await db.from("clients").update({ donnees: { ...d, contreparties: apres } }).eq("id", f.id);
          if (error) throw error;
        }
      }
      return json({ essai, fiches: bilan.length, bilan, sans_pack: sansPack });
    }
    // Rattrapage : toutes les fiches signées ou déjà liées.
    if (corps.tout) {
      const essai = corps.essai !== false;
      const { data: fiches } = await db.from("clients").select("id, nom, etape, type, donnees").eq("activite_id", PROJET);
      const charges = ((fiches ?? []) as Fiche[]).map((f) => ({ f, c: versAppli(f) })).filter((x) => x.c);
      const rep = await appeler({ essai, fiches: charges.map((x) => x.c) });
      if (!essai) {
        for (const [i, b] of (rep.bilan ?? []).entries()) await lier(charges[i].f, b.id);
      }
      return json(rep);
    }
    return json({ erreur: "rien à faire" }, 400);
  } catch (e) {
    console.error("synchro-appli-harnes", e);
    return json({ erreur: (e as Error).message }, 500);
  }
});
