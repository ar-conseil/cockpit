// Qui appelle ? Depuis le 1er décembre 2026, le cockpit a des membres invités (ex. Yannick pour Harnes Volley).
// Les fonctions serveur passent outre les règles de la base (clé service_role) : elles doivent donc vérifier elles-mêmes
// que la session est celle du propriétaire, ou, pour les quelques actions ouvertes aux invités, que le projet est le leur.
// deno-lint-ignore-file no-explicit-any

export type Membre = { id: string; role: "proprietaire" | "invite"; activites: string[] };

export async function membre(db: any, jeton: string): Promise<Membre | null> {
  if (!jeton) return null;
  const { data } = await db.auth.getUser(jeton);
  const user = data?.user;
  if (!user) return null;
  const { data: m } = await db.from("membres").select("role, activites").eq("user_id", user.id).maybeSingle();
  return m ? { id: user.id, role: m.role, activites: m.activites ?? [] } : null;
}

// Même forme que db.auth.getUser : { data: { user } }, avec user = null si la session n'est pas celle du propriétaire.
export async function proprietaire(db: any, jeton: string): Promise<{ data: { user: any } }> {
  const m = await membre(db, jeton);
  return { data: { user: m?.role === "proprietaire" ? { id: m.id } : null } };
}

export const peutVoir = (m: Membre | null, projet: string | null | undefined) =>
  !!m && (m.role === "proprietaire" || (!!projet && m.activites.includes(projet)));
