// Tâches Evoa (7 décembre 2026, choix d'Antonin) : elles se gèrent dans Evoalys, le logiciel du cabinet, et plus du tout dans le cockpit.
// Aucune tâche du projet evoa-courtage n'est lue, montrée ni créée ici ; une tâche Evoa dictée part directement dans Evoalys
// (POST {EVOALYS_URL}/cockpit/taches, en-tête X-Cle-Cockpit = secret EVOALYS_CLE, comme l'ancienne synchro).
export const PROJET_EVOALYS = "evoa-courtage";

export async function tacheVersEvoalys(titre: string, echeance: string | null): Promise<{ id: string } | null> {
  const cle = Deno.env.get("EVOALYS_CLE") ?? "";
  if (!cle) return null;
  const url = (Deno.env.get("EVOALYS_URL") || "https://app.evoalys.com").replace(/\/$/, "");
  const r = await fetch(`${url}/cockpit/taches`, { method: "POST",
    headers: { "x-cle-cockpit": cle, "Content-Type": "application/json", Accept: "application/json", "User-Agent": "Cockpit AR Conseil" },
    body: JSON.stringify({ titre, echeance }), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Evoalys : HTTP ${r.status}`);
  return await r.json();
}
