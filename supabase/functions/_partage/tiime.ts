// Connexion à Tiime pour les fonctions serveur (sync-tiime, facturer).
// 1. Jeton de renouvellement gardé dans Vault (posé par outils/tiime.sh après le code de double authentification) :
//    Tiime peut en donner un nouveau à chaque usage, il est alors réenregistré.
// 2. Sinon, e-mail et mot de passe (secrets TIIME_EMAIL / TIIME_MOT_DE_PASSE), pour un compte sans double authentification.
// deno-lint-ignore-file no-explicit-any
const AUTH = "https://auth0.tiime.fr/oauth/token";
export const TIIME_CLIENT = "iEbsbe3o66gcTBfGRa012kj1Rb6vjAND";

export async function jetonTiime(db: any): Promise<string> {
  const { data: renouv } = await db.rpc("tiime_jeton_lire");
  if (renouv) {
    const r = await fetch(AUTH, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", client_id: TIIME_CLIENT, refresh_token: renouv }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.access_token) {
      if (j.refresh_token && j.refresh_token !== renouv) await db.rpc("tiime_jeton_poser", { jeton: j.refresh_token });
      return j.access_token;
    }
    throw new Error(`connexion Tiime expirée (${j.error_description || j.error || r.status}) : relancer outils/tiime.sh sur le Mac`);
  }
  if (!Deno.env.get("TIIME_EMAIL") || !Deno.env.get("TIIME_MOT_DE_PASSE")) throw new Error("Tiime pas encore relié : lancer outils/tiime.sh sur le Mac");
  const r = await fetch(AUTH, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "password", client_id: TIIME_CLIENT, audience: "https://chronos/", scope: "openid email",
      username: Deno.env.get("TIIME_EMAIL"), password: Deno.env.get("TIIME_MOT_DE_PASSE") }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`connexion Tiime : ${j.error_description || j.error || r.status}${j.error === "mfa_required" ? " (lancer outils/tiime.sh sur le Mac)" : ""}`);
  return j.access_token as string;
}
