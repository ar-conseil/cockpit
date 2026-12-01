// Harnes Volley en direct (tous les quarts d'heure, par pg_cron) :
//  1. (partenaires : gérés dans le cockpit lui-même depuis le 1er décembre 2026, HubSpot n'est plus lu) ;
//  2. Billetweb : billets de chaque match à domicile et abonnés de la saison ;
//  3. matchs à domicile -> agenda Google « Harnes Volley » (identifiant stable : un match = un rendez-vous) ;
//  4. chiffres du projet (activites.kpis) recalculés.
// Secrets : BILLETWEB_USER / BILLETWEB_KEY (lecture). Aucune donnée personnelle de spectateur n'est stockée.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { jetonAcces, type Compte } from "../_partage/fournisseurs.ts";
import { proprietaire } from "../_partage/acces.ts";

const CLE_SYNCHRO = Deno.env.get("CLE_SYNCHRO") ?? "";
const BW = Deno.env.get("BILLETWEB_USER") && Deno.env.get("BILLETWEB_KEY")
  ? "Basic " + btoa(`${Deno.env.get("BILLETWEB_USER")}:${Deno.env.get("BILLETWEB_KEY")}`) : "";
const PROJET = "harnes-volley";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cle-synchro",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });
const euros = (v: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(v) + " €";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  if (!(CLE_SYNCHRO && req.headers.get("x-cle-synchro") === CLE_SYNCHRO)) {
    const jeton = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = jeton ? await proprietaire(db, jeton) : { data: { user: null } };
    if (!data?.user) return json({ erreur: "non autorisé" }, 401);
  }
  const bilan: Record<string, unknown> = {};

  // ---------- 1. Partenaires : gérés directement dans le cockpit depuis le 1er décembre 2026 (HubSpot n'est plus lu) ----------
  // Présence dans l'appli du club : comptes de l'entreprise et places réservées au prochain match à domicile.
  // Fonction `cockpit-partenaires` du projet de l'appli (chiffres par entreprise seulement), rapprochée par le nom.
  // Secrets : HVB_COCKPIT_URL (adresse de cette fonction) et HVB_COCKPIT_CLE (même valeur que COCKPIT_CLE côté appli).
  const appli = { inscrits: 0, dans_appli: 0, signes: 0 };
  if (Deno.env.get("HVB_COCKPIT_URL") && Deno.env.get("HVB_COCKPIT_CLE")) {
    try {
      const r = await fetch(Deno.env.get("HVB_COCKPIT_URL")!, { headers: { "x-cle-cockpit": Deno.env.get("HVB_COCKPIT_CLE")! } });
      if (!r.ok) throw new Error(`appli du club ${r.status}`);
      const club = await r.json() as { match: { nom: string; debut: string } | null; entreprises: { nom: string; pack: string | null; places_vip: number | null; comptes: number; places_prochain: number }[] };
      const cle = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
        .replace(/\b(sas|sasu|sarl|eurl|sa|sci|groupe|ets|etablissements)\b/g, "").replace(/[^a-z0-9]+/g, "");
      const parNom = new Map(club.entreprises.map((e) => [cle(e.nom), e]));
      const { data: fiches } = await db.from("clients").select("id, nom, etape, donnees").eq("activite_id", PROJET);
      // Rapprochement (2 décembre 2026) : 1. entreprise choisie à la main dans la fiche (donnees.appli_nom) ;
      // 2. même nom (raison sociale comprise) ; 3. un nom contient l'autre, ou même premier mot, à condition
      // qu'une seule entreprise et une seule fiche correspondent (sinon on laisse le choix à la main).
      const mot1 = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
        .replace(/\b(sas|sasu|sarl|eurl|sa|sci|groupe|ets|etablissements|le|la|les|l|cabinet|societe|ste)\b/g, " ").split(/[^a-z0-9]+/).filter((x) => x.length >= 4)[0] ?? "";
      // deno-lint-ignore no-explicit-any
      const nomsFiche = (f: any) => [f.nom, f.donnees?.entreprise?.nom].filter(Boolean) as string[];
      const proches = (n: string, e: string) => {
        const a = cle(n), b = cle(e);
        return (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) || (mot1(n) !== "" && mot1(n) === mot1(e));
      };
      const lien = new Map<string, string>();   // fiche -> clé de l'entreprise de l'appli
      for (const f of fiches ?? []) {
        const manuel = f.donnees?.appli_nom ? cle(f.donnees.appli_nom) : "";
        if (manuel && parNom.has(manuel)) { lien.set(f.id, manuel); continue; }
        const exact = nomsFiche(f).map(cle).find((x) => parNom.has(x));
        if (exact) lien.set(f.id, exact);
      }
      const pris = new Set(lien.values());
      for (const f of fiches ?? []) {
        if (lien.has(f.id) || f.donnees?.appli_nom) continue;
        const cands = club.entreprises.filter((e) => !pris.has(cle(e.nom)) && nomsFiche(f).some((n) => proches(n, e.nom)));
        if (cands.length !== 1) continue;
        const rivales = (fiches ?? []).filter((g) => !lien.has(g.id) && nomsFiche(g).some((n) => proches(n, cands[0].nom)));
        if (rivales.length === 1) { lien.set(f.id, cle(cands[0].nom)); pris.add(cle(cands[0].nom)); }
      }
      const vus = new Set<string>();
      let maj = 0;
      for (const f of fiches ?? []) {
        // deno-lint-ignore no-explicit-any
        const d = (f.donnees ?? {}) as Record<string, any>;
        const k = lien.get(f.id);
        const e = k ? parNom.get(k)! : null;
        if (k) vus.add(k);
        const signe = /sign|factur|encaiss/i.test(f.etape ?? "");
        if (signe) appli.signes++;
        if (e && e.comptes > 0 && signe) appli.dans_appli++;
        if (e && e.places_prochain > 0 && signe) appli.inscrits++;
        const nouveau = e ? { dans_appli: e.comptes > 0, comptes: e.comptes, places_vip: e.places_vip, places_prochain: e.places_prochain, match: club.match?.nom ?? null, debut: club.match?.debut ?? null }
          : signe ? { dans_appli: false, comptes: 0, places_prochain: 0, match: club.match?.nom ?? null, debut: club.match?.debut ?? null } : null;
        if (JSON.stringify(d.appli ?? null) === JSON.stringify(nouveau)) continue;
        const donnees = { ...d }; if (nouveau) donnees.appli = nouveau; else delete donnees.appli;
        await db.from("clients").update({ donnees }).eq("id", f.id); maj++;
      }
      const sansFiche = club.entreprises.filter((e) => !vus.has(cle(e.nom))).map((e) => e.nom).sort((x, y) => x.localeCompare(y, "fr"));
      bilan.appli = { match: club.match?.nom ?? null, fiches_mises_a_jour: maj, ...appli, sans_fiche: sansFiche };
      // Pour la fiche : entreprises de l'appli que la synchro n'a pas reconnues (choix à la main), et le prochain match
      const { data: act } = await db.from("activites").select("reglages").eq("id", PROJET).single();
      const appliClub = { match: club.match?.nom ?? null, debut: club.match?.debut ?? null, sans_fiche: sansFiche };
      if (JSON.stringify(act?.reglages?.appli_club ?? null) !== JSON.stringify(appliClub)) {
        await db.from("activites").update({ reglages: { ...(act?.reglages ?? {}), appli_club: appliClub } }).eq("id", PROJET);
      }
    } catch (e) { bilan.appli = { erreur: e instanceof Error ? e.message : String(e) }; }
  } else bilan.appli = "lien avec l'appli du club pas encore posé";

  // ---------- 2. Billetweb : billets par match à domicile ----------
  // deno-lint-ignore no-explicit-any
  type Match = { id: string; nom: string; debut: string; fin: string; lieu: string; boutique: string; places: number; payees: number; recette: number; invitations: number; scannees: number };
  const matchs: Match[] = [];
  let abonnes: number | null = null;
  if (BW) {
    try {
      const bw = async (chemin: string) => {
        const r = await fetch(`https://www.billetweb.fr/api${chemin}${chemin.includes("?") ? "&" : "?"}version=1`, { headers: { Authorization: BW } });
        if (!r.ok) throw new Error(`Billetweb ${r.status}`);
        return r.json();
      };
      // deno-lint-ignore no-explicit-any
      const evenements: any[] = await bw("/events");
      for (const e of evenements) {
        const estMatch = /hvb\s*vs/i.test(e.name ?? ""), estAbonnement = /abonnement/i.test(e.name ?? "");
        if (!estMatch && !estAbonnement) continue;
        // deno-lint-ignore no-explicit-any
        const participants: any[] = (await bw(`/event/${e.id}/attendees`)).filter((p: any) => p.disabled !== "1");
        if (estAbonnement) { abonnes = (abonnes ?? 0) + participants.length; continue; }
        const payes = participants.filter((p) => Number(p.price) > 0);
        matchs.push({
          id: String(e.id), nom: e.name, debut: String(e.start).replace(" ", "T"), fin: String(e.end || e.start).replace(" ", "T"),
          lieu: e.place ?? "", boutique: e.shop ?? "", places: participants.length, payees: payes.length,
          recette: payes.reduce((s, p) => s + Number(p.price), 0), invitations: participants.length - payes.length,
          scannees: participants.filter((p) => p.used === "1").length,
        });
      }
      matchs.sort((a, b) => a.debut.localeCompare(b.debut));
      bilan.billetweb = { matchs: matchs.length, abonnes };
    } catch (e) { bilan.billetweb = { erreur: e instanceof Error ? e.message : String(e) }; }
  } else bilan.billetweb = "clé manquante";

  // ---------- 3. Matchs -> agenda Google « Harnes Volley » ----------
  if (matchs.length) {
    try {
      const { data: ag } = await db.from("agendas").select("externe_id, comptes_agenda(*)")
        .eq("activite_id", PROJET).eq("ecriture", true).not("compte_id", "is", null).is("membre_id", null).ilike("nom", "%harnes%").limit(1).maybeSingle();
      const compte = ag?.comptes_agenda as unknown as Compte | undefined;
      if (ag && compte?.fournisseur === "google") {
        const jeton = await jetonAcces(db, compte);
        const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(ag.externe_id!)}/events`;
        let ecrits = 0;
        for (const m of matchs) {
          const debut = new Date(Date.parse(m.debut + "Z")), finBillet = new Date(Date.parse(m.fin + "Z"));
          const fin = (finBillet.getTime() - debut.getTime()) > 6 * 3600000 || finBillet <= debut ? new Date(debut.getTime() + 2.5 * 3600000) : finBillet;
          const heure = (d: Date) => d.toISOString().slice(0, 19);
          const corps = {
            summary: m.nom.replace(/\s+/g, " ").trim(), location: m.lieu,
            description: `Billetterie : ${m.boutique}\nPlaces réservées : ${m.places} (dont ${m.payees} payées pour ${euros(m.recette)} et ${m.invitations} invitations).\nMis à jour automatiquement par le cockpit.`,
            start: { dateTime: heure(debut), timeZone: "Europe/Paris" }, end: { dateTime: heure(fin), timeZone: "Europe/Paris" },
          };
          const id = "hvb" + m.id; // identifiant stable : relancer la synchro met à jour le même rendez-vous
          let r = await fetch(`${base}/${id}`, { method: "PATCH", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" }, body: JSON.stringify(corps) });
          if (r.status === 404) r = await fetch(base, { method: "POST", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" }, body: JSON.stringify({ id, ...corps }) });
          if (r.ok) ecrits++; else bilan.agenda_erreur = `Google ${r.status} : ${(await r.text()).slice(0, 150)}`;
        }
        bilan.agenda = { matchs_inscrits: ecrits };
      } else bilan.agenda = "agenda « Harnes Volley » modifiable introuvable";
    } catch (e) { bilan.agenda = { erreur: e instanceof Error ? e.message : String(e) }; }
  }

  // ---------- 4. Chiffres du projet ----------
  const { data: partenaires } = await db.from("clients").select("etape, montant").eq("activite_id", PROJET);
  const somme = (f: (e: string) => boolean) => (partenaires ?? []).filter((c) => f(c.etape ?? "")).reduce((s, c) => s + (Number(c.montant) || 0), 0);
  const compte = (f: (e: string) => boolean) => (partenaires ?? []).filter((c) => f(c.etape ?? "")).length;
  const signe = (e: string) => /sign|factur|encaiss/i.test(e), facture = (e: string) => /factur|encaiss/i.test(e), encaisse = (e: string) => /encaiss/i.test(e);
  const prochain = matchs.find((m) => Date.parse(m.fin + "Z") > Date.now() - 3600000);
  const kpis: Record<string, unknown>[] = [
    { label: "Partenaires signés", valeur: compte(signe), unite: "", detail: `${compte((e) => !signe(e) && !/perdu/i.test(e))} en discussion` },
    { label: "Montant signé", valeur: somme(signe), unite: "€" },
    { label: "Facturé", valeur: somme(facture), unite: "€", detail: `${compte(facture)} partenaire(s)`, alerte: somme(signe) > 0 && somme(facture) === 0 },
    { label: "Encaissé", valeur: somme(encaisse), unite: "€", objectif: somme(signe) || undefined },
  ];
  if (prochain) kpis.push({ label: "Places · " + prochain.nom.replace(/^.*?HVB\s*vs\s*/i, "HVB vs ").slice(0, 40), valeur: prochain.places, unite: "",
    detail: `${new Date(Date.parse(prochain.debut + "Z")).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })} · ${prochain.payees} payées (${euros(prochain.recette)}), ${prochain.invitations} invitations, ${prochain.scannees} scannées` });
  if (abonnes != null) kpis.push({ label: "Abonnés de la saison", valeur: abonnes, unite: "" });
  if (typeof bilan.appli === "object" && !(bilan.appli as Record<string, unknown>).erreur && appli.signes) {
    kpis.push({ label: "Partenaires inscrits au prochain match", valeur: appli.inscrits, unite: "", objectif: appli.signes, detail: `${appli.dans_appli} sur ${appli.signes} ont un compte dans l'appli` });
  }
  const sources = ["Cockpit", BW && "Billetweb", typeof bilan.appli === "object" && !(bilan.appli as Record<string, unknown>).erreur && "Appli du club"].filter(Boolean);
  await db.from("activites").update({ kpis, sources, mise_a_jour: new Date().toISOString() }).eq("id", PROJET);
  bilan.chiffres = kpis.length;
  return json({ ok: true, bilan });
});
