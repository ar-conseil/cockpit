// Facturation Berkay et Wealthy depuis le cockpit, dans Tiime (le logiciel de facturation d'AR CONSEIL).
// La facture est faite PAR Tiime : le cockpit duplique la dernière facture du client (client, mentions, mise en page),
// change l'objet, la date et la ligne, puis la valide sur demande. Tiime donne le numéro et fabrique le PDF.
// Tiime n'a pas d'API publique : on reprend les adresses de son application web (apps.tiime.fr), comme sync-tiime.
// Session du cockpit, propriétaire seulement. Connexion par _partage/tiime.ts (outils/tiime.sh).
//  { action: "modele", client }                       -> dernière facture validée de ce client (berkay | wealthy), résumée
//  { action: "decrire", client }                      -> la même, telle que Tiime la donne (pour vérifier les champs)
//  { action: "brouillon", client, titre, ligne, prix, tva, date } -> brouillon Tiime (sans numéro) + PDF d'aperçu
//  { action: "valider", id }                          -> la facture reçoit son numéro définitif + PDF
//  { action: "pdf", id }                              -> PDF (base64)
//  { action: "supprimer", id }                        -> supprime un BROUILLON (jamais une facture validée)
//  { action: "relier", code, verifier }              -> relie le cockpit à Tiime (code obtenu dans apps.tiime.fr, connexion déjà faite
//                                                        avec la double authentification) : jeton de renouvellement gardé dans Vault
//  { action: "synchro" }                              -> lance sync-tiime tout de suite et renvoie son bilan
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { proprietaire } from "../_partage/acces.ts";
import { jetonTiime, TIIME_CLIENT } from "../_partage/tiime.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });
const SOCIETE = Deno.env.get("TIIME_SOCIETE") || "539843"; // AR CONSEIL
const API = `https://chronos-api.tiime-apps.com/v1/invoice/companies/${SOCIETE}`;
const CLIENTS: Record<string, RegExp> = { berkay: /berkay/i, wealthy: /wealthy/i };

function tiime(jeton: string) {
  const appel = async (methode: string, chemin: string, corps?: unknown, entetes: Record<string, string> = {}) => {
    const r = await fetch(API + chemin, { method: methode, headers: { Authorization: `Bearer ${jeton}`, Accept: "application/json",
      ...(corps !== undefined ? { "Content-Type": "application/json" } : {}), ...entetes }, body: corps === undefined ? undefined : JSON.stringify(corps) });
    if (!r.ok && r.status !== 206) throw new Error(`Tiime ${methode} ${chemin.split("?")[0]} : HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
    return r;
  };
  return {
    // Tiime ignore le tri demandé : on trie ici, la plus récente d'abord (numéro, puis date)
    liste: async () => ((await (await appel("GET", "/invoices", undefined, { Range: "items=0-499" })).json()) as any[])
      .sort((x, y) => (Number(y.number) || 0) - (Number(x.number) || 0) || String(y.emission_date).localeCompare(String(x.emission_date))),
    lire: async (id: number | string) => await (await appel("GET", `/invoices/${id}`)).json(),
    dupliquer: async (id: number | string) => await (await appel("POST", `/invoices/${id}/duplicate`, null)).json(),
    modifier: async (id: number | string, champs: unknown) => await (await appel("PATCH", `/invoices/${id}`, champs)).json(),
    supprimer: async (id: number | string) => { await appel("DELETE", `/invoices/${id}`); },
    pdf: async (id: number | string) => {
      const r = await appel("GET", `/invoices/pdf?id=${encodeURIComponent(String(id))}`, undefined, { Accept: "application/pdf" });
      const octets = new Uint8Array(await r.arrayBuffer());
      let bin = ""; for (let i = 0; i < octets.length; i += 0x8000) bin += String.fromCharCode(...octets.subarray(i, i + 0x8000));
      return btoa(bin);
    },
  };
}

const nomClient = (f: any) => String(f?.client_name ?? f?.client?.name ?? f?.client?.billing_name ?? "");
const numero = (f: any) => { const n = String(f?.compiled_number ?? f?.number ?? "").replace(/^\D+/, ""); return n ? String(Number(n)) : null; };
const estBrouillon = (f: any) => String(f?.status ?? "") === "draft" || !numero(f);
const lignesDe = (f: any): any[] => f?.lines ?? f?.invoice_lines ?? f?.invoicing_lines ?? [];
const resume = (f: any) => ({
  id: f.id, numero: numero(f), brouillon: estBrouillon(f), client: nomClient(f), titre: f.title ?? null, date: f.emission_date ?? null,
  statut: f.status ?? null, ht: f.total_excluding_taxes ?? null, ttc: f.total_including_taxes ?? null,
  lignes: lignesDe(f).map((l: any) => ({ description: l.description ?? null, quantite: l.quantity ?? null, prix: l.unit_amount ?? l.unit_price ?? null,
    tva: l.vat_type?.code ?? null })),
});

async function dernier(t: ReturnType<typeof tiime>, client: string) {
  const re = CLIENTS[client];
  if (!re) throw new Error("client inconnu (berkay ou wealthy)");
  const f = (await t.liste()).find((x) => re.test(nomClient(x)) && !estBrouillon(x) && x.status !== "cancelled" && x.type === "invoice");
  if (!f) throw new Error("aucune facture de ce client dans Tiime");
  return await t.lire(f.id);
}

// La ligne du brouillon reprend celle de la facture modèle (article, unité, type de TVA) : seuls le texte et le prix changent.
// Tiime exige le total de la ligne (line_amount) et garde l'identifiant de la ligne (essai du 01/12/2026).
function nouvelleLigne(modele: any, texte: string, prix: number) {
  const p = Math.round(prix * 100) / 100;
  return { ...modele, description: texte, quantity: 1, unit_amount: p, line_amount: p };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: u } = await proprietaire(db, (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!u?.user) return json({ erreur: "non autorisé" }, 401);
  const b = await req.json().catch(() => ({}));
  try {
    // Relire Tiime tout de suite (sync-tiime ne passe qu'une fois par heure) : une facture faite dans Tiime apparaît dans le cockpit
    if (b.action === "synchro") {
      const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/sync-tiime`, { method: "POST",
        headers: { "x-cle-synchro": Deno.env.get("CLE_SYNCHRO") ?? "", "Content-Type": "application/json" }, body: "{}" });
      const j = await r.json().catch(() => ({ erreur: `sync-tiime : HTTP ${r.status}` }));
      return json(j, r.ok ? 200 : 502);
    }
    if (b.action === "relier") {
      const r = await fetch("https://auth0.tiime.fr/oauth/token", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grant_type: "authorization_code", client_id: TIIME_CLIENT, code: String(b.code ?? ""),
          code_verifier: String(b.verifier ?? ""), redirect_uri: "https://apps.tiime.fr/auth-callback" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return json({ erreur: `Tiime : ${j.error_description || j.error || r.status}` }, 502);
      if (!j.refresh_token) return json({ erreur: "Tiime n'a pas donné de connexion durable (pas de jeton de renouvellement)" }, 502);
      const { error } = await db.rpc("tiime_jeton_poser", { jeton: j.refresh_token });
      if (error) return json({ erreur: error.message }, 500);
      return json({ ok: true, expire_dans: j.expires_in ?? null });
    }
    const t = tiime(await jetonTiime(db));
    switch (b.action) {
      case "modele": return json({ modele: resume(await dernier(t, String(b.client))) });
      case "decrire": return json({ facture: await dernier(t, String(b.client)) });
      case "brouillon": {
        const prix = Number(b.prix);
        if (!(prix > 0)) return json({ erreur: "montant manquant" }, 400);
        const modele = await dernier(t, String(b.client));
        const copie = await t.dupliquer(modele.id);
        const base = lignesDe(copie)[0] ?? lignesDe(modele)[0] ?? {};
        const champs: Record<string, unknown> = { lines: [nouvelleLigne(base, String(b.ligne ?? base.description ?? ""), prix)] };
        if (b.titre) champs.title = String(b.titre).slice(0, 250);
        if (b.date) champs.emission_date = String(b.date).slice(0, 10);
        let f;
        try { f = await t.modifier(copie.id, champs); }
        catch (e) { await t.supprimer(copie.id).catch(() => {}); throw e; } // pas de brouillon à moitié rempli dans Tiime
        f = await t.lire(copie.id);
        return json({ facture: resume(f), pdf: await t.pdf(copie.id) });
      }
      case "valider": {
        const avant = await t.lire(b.id);
        if (!estBrouillon(avant)) return json({ facture: resume(avant), pdf: await t.pdf(b.id) });
        // Comme le bouton « Valider » de Tiime : la facture entière, avec status « saved » et le modèle de numéro
        await t.modifier(b.id, { title: avant.title, title_enabled: avant.title_enabled, emission_date: avant.emission_date, lines: avant.lines,
          status: "saved", number_template: avant.number_template || "X" });
        const f = await t.lire(b.id);
        if (estBrouillon(f)) throw new Error("Tiime n'a pas validé la facture (elle reste en brouillon)");
        // Rubrique Factures du cockpit : la ligne est écrite tout de suite (sync-tiime la retrouvera par son numéro)
        const activite = CLIENTS.berkay.test(nomClient(f)) ? "berkay" : CLIENTS.wealthy.test(nomClient(f)) ? "wealthy" : null;
        const ligne = activite ? {
          numero: numero(f), activite_id: activite, client_id: b.client_id || null, objet: String(f.title || "Facture").slice(0, 200), destinataire: nomClient(f),
          emise_le: f.emission_date, echeance: f.due_date || f.emission_date, montant_ht: f.total_excluding_taxes, montant_ttc: f.total_including_taxes,
          tva: f.total_excluding_taxes ? Math.round((f.total_including_taxes / f.total_excluding_taxes - 1) * 1000) / 10 : 0,
          statut: "emise", notes: "Faite depuis le cockpit (Tiime)." } : null;
        let enregistree = null;
        if (ligne) {
          const { data: deja } = await db.from("factures").select("id").eq("numero", ligne.numero).eq("activite_id", activite).maybeSingle();
          const r = deja ? await db.from("factures").update(ligne).eq("id", deja.id).select().single() : await db.from("factures").insert(ligne).select().single();
          enregistree = r.data;
        }
        return json({ facture: resume(f), pdf: await t.pdf(b.id), ligne: enregistree });
      }
      case "pdf": return json({ pdf: await t.pdf(b.id) });
      case "supprimer": {
        const f = await t.lire(b.id);
        if (!estBrouillon(f)) return json({ erreur: "facture validée : elle ne se supprime pas (faire un avoir dans Tiime)" }, 400);
        await t.supprimer(b.id);
        return json({ ok: true });
      }
    }
    return json({ erreur: "action inconnue" }, 400);
  } catch (e) {
    return json({ erreur: e instanceof Error ? e.message : String(e) }, 502);
  }
});
