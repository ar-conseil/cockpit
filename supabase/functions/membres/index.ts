// Membres du cockpit (1er décembre 2026) : le propriétaire invite une personne sur un ou plusieurs projets (ex. Yannick sur Harnes Volley).
// Corps : { action: "inviter", email, nom, activites: string[], espaces?: ["recrutement"] }
//   | { action: "lien", user_id } | { action: "retirer", user_id }
// espaces « recrutement » (7 décembre 2026) : l'application Recrutement seule (recrutement/), sans aucun projet.
// « inviter » crée le compte (sans mot de passe) et renvoie un lien de première connexion : le propriétaire l'envoie lui-même
// (aucun mail n'est envoyé d'ici). Le lien ouvre le cockpit, qui demande alors de choisir un mot de passe.
// Réservé au propriétaire.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { proprietaire } from "../_partage/acces.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cle-synchro",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });
const SITE = Deno.env.get("SITE_URL") ?? "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // Session du propriétaire, ou clé de synchro (outils du Mac)
  const parCle = !!Deno.env.get("CLE_SYNCHRO") && req.headers.get("x-cle-synchro") === Deno.env.get("CLE_SYNCHRO");
  if (!parCle) {
    const { data: u } = await proprietaire(db, (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    if (!u?.user) return json({ erreur: "non autorisé" }, 401);
  }
  const b = await req.json().catch(() => ({}));

  const lien = async (email: string) => {
    const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email, options: SITE ? { redirectTo: SITE } : undefined });
    if (error) throw new Error(error.message);
    return data.properties?.action_link as string;
  };

  try {
    if (b.action === "inviter") {
      const email = String(b.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erreur: "adresse invalide" }, 400);
      const activites = (Array.isArray(b.activites) ? b.activites : []).map(String).filter(Boolean);
      const espaces = (Array.isArray(b.espaces) ? b.espaces : []).map(String).filter((x: string) => x === "recrutement");
      if (!activites.length && !espaces.length) return json({ erreur: "choisir au moins un projet" }, 400);
      const { data: projets } = activites.length ? await db.from("activites").select("id").in("id", activites) : { data: [] };
      if ((projets ?? []).length !== activites.length) return json({ erreur: "projet inconnu" }, 400);
      // Compte existant (déjà invité) : on le reprend ; sinon on le crée, adresse confirmée, sans mot de passe.
      let id: string | null = null;
      const { data: cree, error } = await db.auth.admin.createUser({ email, email_confirm: true });
      if (cree?.user) id = cree.user.id;
      else {
        const { data: liste } = await db.auth.admin.listUsers({ page: 1, perPage: 200 });
        id = liste?.users?.find((x) => (x.email ?? "").toLowerCase() === email)?.id ?? null;
        if (!id) throw new Error(error?.message ?? "compte impossible à créer");
      }
      const { data: deja } = await db.from("membres").select("role").eq("user_id", id).maybeSingle();
      if (deja?.role === "proprietaire") return json({ erreur: "c'est le compte du propriétaire" }, 400);
      const { error: e2 } = await db.from("membres").upsert({ user_id: id, role: "invite", nom: String(b.nom ?? "").trim() || null, activites, espaces });
      if (e2) throw new Error(e2.message);
      return json({ ok: true, user_id: id, lien: await lien(email) });
    }
    if (b.action === "lien" || b.action === "retirer") {
      const { data: m } = await db.from("membres").select("role").eq("user_id", b.user_id).maybeSingle();
      if (!m || m.role !== "invite") return json({ erreur: "membre introuvable" }, 404);
      const { data: x } = await db.auth.admin.getUserById(String(b.user_id));
      if (b.action === "lien") return json({ ok: true, lien: await lien(x?.user?.email ?? "") });
      await db.from("membres").delete().eq("user_id", b.user_id);
      await db.from("taches").update({ pour: null }).eq("pour", b.user_id);
      await db.auth.admin.deleteUser(String(b.user_id));
      return json({ ok: true });
    }
    return json({ erreur: "action inconnue" }, 400);
  } catch (e) {
    return json({ erreur: e instanceof Error ? e.message : String(e) }, 500);
  }
});
