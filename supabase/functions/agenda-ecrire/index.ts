// Création, modification et suppression d'un rendez-vous depuis le cockpit, répercutées dans Google ou Outlook.
// Corps : { action: "creer" | "modifier" | "supprimer", agenda_id, evenement_id?, titre, debut, fin, journee, lieu, activite_forcee?, teams? }
// visio : « meet » (Google Meet, agendas Google) ou « teams » (agendas Outlook), null pour la retirer ; teams: true = « teams ».
// Le lien de la réunion créée est enregistré dans evenements.visio. invites : adresses ajoutées aux participants (l'agenda les invite).
// Appelée avec le jeton de l'utilisateur connecté (contrôlé ici ; déployée avec --no-verify-jwt comme les autres).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { ecrireRdv, jetonAcces, type Compte } from "../_partage/fournisseurs.ts";
import { membre, peutVoir } from "../_partage/acces.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cle-synchro",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const jeton = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  // Le site passe la session de l'utilisateur ; Victor (routine du Mac) passe la clé de synchro.
  const parCle = !!Deno.env.get("CLE_SYNCHRO") && req.headers.get("x-cle-synchro") === Deno.env.get("CLE_SYNCHRO");
  // Un membre invité (ex. Yannick pour Harnes) n'écrit que dans les agendas de ses projets (contrôlé plus bas).
  const qui = parCle ? null : await membre(db, jeton);
  if (!parCle && !qui) return json({ erreur: "non autorisé" }, 401);

  const b = await req.json().catch(() => ({}));
  // Dates au format ISO strict (« 2026-11-16 16:30:00+00 » venu de la base devient « 2026-11-16T16:30:00.000Z »)
  for (const k of ["debut", "fin"]) if (typeof b[k] === "string" && !Number.isNaN(Date.parse(b[k].replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"))))
    b[k] = new Date(b[k].replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")).toISOString();
  const action = b.action as "creer" | "modifier" | "supprimer";
  if (!["creer", "modifier", "supprimer"].includes(action)) return json({ erreur: "action inconnue" }, 400);

  let ev: Record<string, unknown> | null = null;
  if (action !== "creer") {
    const { data } = await db.from("evenements").select("*").eq("id", b.evenement_id).single();
    if (!data) return json({ erreur: "rendez-vous introuvable" }, 404);
    ev = data;
  }
  const agendaId = (ev?.agenda_id as string) ?? b.agenda_id;
  const { data: ag } = await db.from("agendas").select("id, externe_id, ecriture, activite_id, compte_id, membre_id, comptes_agenda(*)").eq("id", agendaId).single();
  if (!ag) return json({ erreur: "agenda introuvable" }, 404);
  // Agenda personnel d'un membre invité (partagé dans un projet) : lui seul y écrit, ni les autres membres ni Victor
  if (ag.membre_id && qui?.id !== ag.membre_id) return json({ erreur: "c'est l'agenda d'un autre membre : lecture seule" }, 403);
  if (qui && !(peutVoir(qui, ag.activite_id) && (!ev || peutVoir(qui, (ev.activite_forcee ?? ev.activite_id) as string))
    && (b.activite_forcee == null || peutVoir(qui, b.activite_forcee)))) return json({ erreur: "agenda réservé" }, 403);
  if (!ag.compte_id || !ag.ecriture) return json({ erreur: "cet agenda est en lecture seule (adresse iCal ou droits insuffisants)" }, 400);

  if (action !== "supprimer") {
    if (!b.titre || !b.debut || !b.fin || Date.parse(b.fin) <= Date.parse(b.debut)) return json({ erreur: "titre, début et fin (après le début) sont obligatoires" }, 400);
  }
  try {
    const compte = ag.comptes_agenda as unknown as Compte;
    // Invités : selon le projet, l'invitation part de la bonne adresse. Harnes : depuis la boîte du club (invitation-harnes) ;
    // les autres : participants de l'agenda Google ou Outlook (c'est l'agenda qui envoie l'invitation).
    const projet = (b.activite_forcee ?? ev?.activite_forcee ?? ev?.activite_id ?? ag.activite_id) as string | null;
    const invites = (Array.isArray(b.invites) ? b.invites : []).map((x: unknown) => String(x).trim().toLowerCase())
      .filter((x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)).slice(0, 20);
    const parHarnes = invites.length > 0 && projet === "harnes-volley" && !ag.membre_id && !!Deno.env.get("IONOS_EMAIL");
    const visio = b.teams ? "teams" : b.visio === "meet" || b.visio === "teams" ? b.visio : b.visio === null ? null : undefined, sortie: { visio?: string | null } = {};
    const id = await ecrireRdv(compte, await jetonAcces(db, compte), ag.externe_id!, action, (ev?.externe_id as string) ?? null,
      action === "supprimer" ? undefined : { titre: b.titre, debut: b.debut, fin: b.fin, journee: !!b.journee, lieu: b.lieu ?? null, visio, invites: parHarnes ? undefined : invites,
        retirer: Array.isArray(b.retirer) ? b.retirer.map(String).slice(0, 20) : undefined }, sortie);

    if (action === "supprimer") {
      await db.from("evenements").delete().eq("id", ev!.id);
      return json({ ok: true });
    }
    const deja = ((ev?.invites as string[] | null) ?? []);
    const ligne = {
      invites: [...new Set([...deja, ...invites])].length ? [...new Set([...deja, ...invites])] : null,
      agenda_id: ag.id, uid: id, externe_id: id, debut: new Date(b.debut).toISOString(), fin: new Date(b.fin).toISOString(), journee: !!b.journee,
      titre: b.titre, lieu: b.lieu ?? null, visio: sortie.visio ?? (visio === null ? null : (ev?.visio as string) ?? null), activite_id: (ev?.activite_id as string) ?? ag.activite_id,
      activite_forcee: b.activite_forcee === undefined ? (ev?.activite_forcee ?? null) : b.activite_forcee,
      modifiable: true, serie: (ev?.serie as boolean) ?? false, annule: false, vu_le: new Date().toISOString(),
    };
    // Un rendez-vous déplacé change de début : on remplace la ligne pour garder une seule copie.
    if (ev) await db.from("evenements").delete().eq("id", ev.id);
    const { data, error } = await db.from("evenements").upsert(ligne, { onConflict: "agenda_id,uid,debut" }).select().single();
    if (error) throw new Error(error.message);
    let invitation: unknown = null;
    if (parHarnes) {
      const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/invitation-harnes`, { method: "POST",
        headers: { "Content-Type": "application/json", "x-cle-synchro": Deno.env.get("CLE_SYNCHRO") ?? "" },
        body: JSON.stringify({ evenement_id: data.id, emails: invites }) });
      invitation = await r.json().catch(() => ({ erreur: `HTTP ${r.status}` }));
    }
    return json({ ok: true, evenement: data, ...(invites.length ? { invites, depuis: parHarnes ? Deno.env.get("IONOS_EMAIL") : "agenda" } : {}),
      ...(invitation ? { invitation } : {}) });
  } catch (e) {
    return json({ erreur: e instanceof Error ? e.message : String(e) }, 502);
  }
});
