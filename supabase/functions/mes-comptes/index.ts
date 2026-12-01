// « Mes comptes » d'un membre invité (ex. Yannick pour Harnes Volley) : sa boîte mail et son agenda.
// Session du membre seulement (le propriétaire garde Réglages › Agendas et Boîtes mail). Chaque membre ne touche qu'à ses comptes.
//  { action: "lister" }                              -> ses comptes et ses agendas, et ses projets
//  { action: "ionos", email, mdp }                   -> boîte IONOS (IMAP) : connexion testée, mot de passe gardé chiffré (Vault)
//  { action: "ical", nom, url }                      -> agenda par lien iCal (lecture seule)
//  { action: "partager", agenda_id, actif, projet? } -> agenda visible (ou non) par l'équipe du projet
//  { action: "retirer", compte_id | agenda_id }      -> compte (et ses agendas) ou lien iCal retiré
// Google et Outlook passent par agenda-connexion (même bouton que le propriétaire, rattaché au membre au retour).
// Déployée avec --no-verify-jwt comme les autres : le contrôle est fait ici.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { membre, type Membre } from "../_partage/acces.ts";
import { connexionImap } from "../_partage/mails.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Relecture des agendas partagés tout de suite (sinon au prochain passage du cron, 5 min au plus)
const synchroniser = () => fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/sync-agendas`, { method: "POST",
  headers: { "Content-Type": "application/json", "x-cle-synchro": Deno.env.get("CLE_SYNCHRO") ?? "" }, body: "{}" }).catch(() => null);

async function lister(db: any, qui: Membre) {
  const [{ data: comptes }, { data: agendas }, { data: projets }] = await Promise.all([
    db.from("comptes_agenda").select("id, fournisseur, email, droits, derniere_erreur, cree_le").eq("membre_id", qui.id).order("cree_le"),
    db.from("agendas").select("id, nom, compte_id, ecriture, actif, activite_id, derniere_synchro, derniere_erreur, nb_evenements, ics_url").eq("membre_id", qui.id).order("nom"),
    db.from("activites").select("id, nom, couleur").in("id", qui.activites.length ? qui.activites : ["-"]),
  ]);
  return { comptes: comptes ?? [], projets: projets ?? [],
    // l'adresse iCal reste secrète : on dit seulement que c'en est une
    agendas: (agendas ?? []).map(({ ics_url, ...a }: any) => ({ ...a, ical: !!ics_url })) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const qui = await membre(db, (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (!qui || qui.role === "proprietaire") return json({ erreur: "non autorisé" }, 401);
  const b = await req.json().catch(() => ({}));
  try {
    switch (b.action) {
      case "lister": return json(await lister(db, qui));

      case "ionos": {
        const email = String(b.email ?? "").trim().toLowerCase(), mdp = String(b.mdp ?? "");
        if (!EMAIL.test(email) || !mdp) return json({ erreur: "adresse et mot de passe obligatoires" }, 400);
        const hote = Deno.env.get("IONOS_IMAP") || "imap.ionos.fr";
        try { const { fermer } = await connexionImap(hote, email, mdp); await fermer(); }
        catch (e) { return json({ erreur: `connexion refusée par IONOS : vérifie l'adresse et le mot de passe (${e instanceof Error ? e.message.slice(0, 120) : e})` }, 400); }
        const { data: deja } = await db.from("comptes_agenda").select("id, membre_id").eq("fournisseur", "ionos").eq("email", email).eq("usage", "membre").maybeSingle();
        if (deja && deja.membre_id !== qui.id) return json({ erreur: "cette boîte est déjà reliée par une autre personne" }, 409);
        const { data: c, error } = await db.from("comptes_agenda").upsert({ fournisseur: "ionos", email, usage: "membre", membre_id: qui.id, derniere_erreur: null },
          { onConflict: "fournisseur,email,usage" }).select("id").single();
        if (error) throw new Error(error.message);
        const { error: e2 } = await db.rpc("compte_mdp_poser", { compte: c.id, mdp });
        if (e2) { await db.from("comptes_agenda").delete().eq("id", c.id); throw new Error(e2.message); }
        return json({ ok: true, ...(await lister(db, qui)) });
      }

      case "ical": {
        const url = String(b.url ?? "").trim().replace(/^webcal:/i, "https:"), nom = String(b.nom ?? "").trim().slice(0, 80) || "Mon agenda";
        if (!/^https:\/\/\S+$/i.test(url)) return json({ erreur: "lien iCal invalide (il commence par https:// ou webcal://)" }, 400);
        const r = await fetch(url, { headers: { "User-Agent": "Cockpit AR Conseil" } }).catch(() => null);
        const texte = r?.ok ? await r.text() : "";
        if (!/BEGIN:VCALENDAR/i.test(texte)) return json({ erreur: "ce lien ne donne pas d'agenda : copie l'adresse « secrète » au format iCal" }, 400);
        const { error } = await db.from("agendas").insert({ nom, ics_url: url, membre_id: qui.id, actif: false, activite_id: null, ecriture: false });
        if (error) throw new Error(error.message);
        return json({ ok: true, ...(await lister(db, qui)) });
      }

      case "partager": {
        const { data: ag } = await db.from("agendas").select("id, membre_id").eq("id", b.agenda_id).maybeSingle();
        if (!ag || ag.membre_id !== qui.id) return json({ erreur: "agenda introuvable" }, 404);
        const projet = b.projet && qui.activites.includes(b.projet) ? b.projet : qui.activites[0];
        if (b.actif && !projet) return json({ erreur: "aucun projet où partager" }, 400);
        const { error } = await db.from("agendas").update(b.actif ? { actif: true, activite_id: projet } : { actif: false, activite_id: null }).eq("id", ag.id);
        if (error) throw new Error(error.message);
        // Plus partagé : ses rendez-vous disparaissent du cockpit
        if (!b.actif) await db.from("evenements").delete().eq("agenda_id", ag.id);
        else await synchroniser();
        return json({ ok: true, ...(await lister(db, qui)) });
      }

      case "retirer": {
        if (b.compte_id) {
          const { data: c } = await db.from("comptes_agenda").select("id, membre_id").eq("id", b.compte_id).maybeSingle();
          if (!c || c.membre_id !== qui.id) return json({ erreur: "compte introuvable" }, 404);
          await db.from("comptes_agenda").delete().eq("id", c.id);   // ses agendas et leurs rendez-vous partent avec ; mot de passe effacé de Vault
        } else {
          const { data: ag } = await db.from("agendas").select("id, membre_id").eq("id", b.agenda_id).maybeSingle();
          if (!ag || ag.membre_id !== qui.id) return json({ erreur: "agenda introuvable" }, 404);
          await db.from("agendas").delete().eq("id", ag.id);
        }
        return json({ ok: true, ...(await lister(db, qui)) });
      }
    }
    return json({ erreur: "action inconnue" }, 400);
  } catch (e) {
    return json({ erreur: e instanceof Error ? e.message : String(e) }, 500);
  }
});
