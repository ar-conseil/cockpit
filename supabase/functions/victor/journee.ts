// Journée organisée par Victor : les plages sans rendez-vous sont réparties entre les activités.
// Fonction pure (sans base ni réseau), testable seule ; outils/victor.py en garde la copie pour le Mac.
// Règles (demandées par Antonin le 7 décembre 2026) :
//  - journée de 9 h à 19 h 30, pause déjeuner 12 h 30 – 13 h 30, 10 min de marge autour de chaque rendez-vous ;
//  - en semaine : 2 h de formation ORIAS par jour (le matin d'abord), Harnes Volley 10 h par semaine (en fin de journée, 3 h par jour au plus),
//    Palomano 4 h au plus par semaine, et tout le reste pour Evoa courtage (activité principale) ;
//  - le week-end : seulement Palomano, s'il reste des heures à faire dans la semaine ;
//  - les rendez-vous d'un projet comptent dans ses heures de la semaine ; rien n'est posé sur un trou de moins de 30 min.

export type Plage = [number, number]; // minutes depuis minuit, heure de Paris
export type Bloc = { debut: number; fin: number; projet: string; titre: string; lieu: string | null };
export type RdvJour = { debut: number; fin: number; projet: string | null; titre: string };

export const REGLES = {
  debut: 9 * 60, fin: 19 * 60 + 30, pause: [12 * 60 + 30, 13 * 60 + 30] as Plage, marge: 10, minBloc: 30,
  oriasJour: 120, harnesSemaine: 600, harnesJourMax: 180, palomanoSemaine: 240,
};
export const PROJETS = { evoa: "evoa-courtage", harnes: "harnes-volley", palomano: "palomano" };
const TITRES: Record<string, string> = { "evoa-courtage": "Créneau Evoa courtage", "harnes-volley": "Créneau Harnes Volley", palomano: "Créneau Palomano" };

export const estOrias = (titre: string) => /orias/i.test(titre ?? "");
export const estCreneau = (titre: string) => /^Créneau /.test(titre ?? "") || estOrias(titre);
const haut15 = (m: number) => Math.ceil(m / 15) * 15, bas15 = (m: number) => Math.floor(m / 15) * 15;

// Plages libres du jour, à partir de « depart » (l'heure qu'il est si Victor passe en cours de journée)
export function plagesLibres(rdvs: RdvJour[], depart: number): Plage[] {
  const occupe: Plage[] = rdvs.map((r) => [r.debut - REGLES.marge, r.fin + REGLES.marge] as Plage);
  occupe.push(REGLES.pause);
  occupe.sort((a, b) => a[0] - b[0]);
  const libres: Plage[] = [];
  let curseur = haut15(Math.max(REGLES.debut, depart));
  for (const [d, f] of [...occupe, [REGLES.fin, REGLES.fin] as Plage]) {
    const fin = bas15(Math.min(d, REGLES.fin));
    if (fin - curseur >= REGLES.minBloc) libres.push([curseur, fin]);
    curseur = Math.max(curseur, haut15(f));
    if (curseur >= REGLES.fin) break;
  }
  return libres;
}

// Prend jusqu'à « minutes » dans les plages libres, par le début (matin) ou par la fin (soir) ; les plages sont modifiées.
function prendre(libres: Plage[], minutes: number, parLaFin: boolean, minBloc = 60): Plage[] {
  const pris: Plage[] = [];
  let reste = bas15(minutes);
  const ordre = libres.map((_, i) => i);
  if (parLaFin) ordre.reverse();
  for (const i of ordre) {
    if (reste <= 0) break;
    const [d, f] = libres[i];
    const duree = Math.min(reste, f - d);
    if (duree < Math.min(minBloc, reste) || duree < REGLES.minBloc) continue;
    // ne pas laisser un bout inutilisable (moins de 30 min) dans la plage
    const garde = f - d - duree;
    const prise = garde > 0 && garde < REGLES.minBloc ? f - d : duree;
    if (parLaFin) { pris.push([f - prise, f]); libres[i] = [d, f - prise]; }
    else { pris.push([d, d + prise]); libres[i] = [d + prise, f]; }
    reste -= prise;
  }
  for (let i = libres.length - 1; i >= 0; i--) if (libres[i][1] - libres[i][0] < REGLES.minBloc) libres.splice(i, 1);
  return pris;
}

// jourSemaine : 1 = lundi … 7 = dimanche. faitAvant : minutes déjà faites cette semaine (lundi -> hier) par projet.
// ferie : jour férié en semaine, traité comme un jour de week-end.
export function organiserJournee(o: { jourSemaine: number; rdvs: RdvJour[]; depart: number; faitAvant: Record<string, number>; ferie?: boolean }): Bloc[] {
  const { jourSemaine, rdvs, depart, faitAvant } = o;
  const weekend = jourSemaine >= 6 || !!o.ferie;
  const aujourdhui = (p: string) => rdvs.filter((r) => r.projet === p && !estOrias(r.titre)).reduce((t, r) => t + r.fin - r.debut, 0);
  const libres = plagesLibres(rdvs, depart);
  const blocs: Bloc[] = [];
  const poser = (plages: Plage[], projet: string, titre: string, lieu: string | null = null) =>
    plages.forEach(([debut, fin]) => blocs.push({ debut, fin, projet, titre, lieu }));

  // 1. ORIAS : 2 h par jour de semaine, le matin d'abord (ce qui est déjà dans l'agenda compte)
  if (!weekend) {
    const deja = rdvs.filter((r) => estOrias(r.titre)).reduce((t, r) => t + r.fin - r.debut, 0);
    poser(prendre(libres, REGLES.oriasJour - deja, false), PROJETS.evoa, "Formation ORIAS", "Courtage Academy");
  }
  // 2. Palomano : 4 h au plus par semaine, réparties sur les jours qui restent (week-end compris), 1 h au moins
  const resteP = REGLES.palomanoSemaine - (faitAvant[PROJETS.palomano] ?? 0);
  if (resteP >= REGLES.minBloc) {
    const cible = Math.min(resteP, Math.max(60, Math.ceil(resteP / (8 - jourSemaine) / 30) * 30)) - aujourdhui(PROJETS.palomano);
    if (cible >= REGLES.minBloc) poser(prendre(libres, cible, false), PROJETS.palomano, TITRES[PROJETS.palomano]);
  }
  if (weekend) return blocs.sort((a, b) => a.debut - b.debut);
  // 3. Harnes : 10 h par semaine, réparties sur les jours de semaine qui restent, en fin de journée
  const resteH = REGLES.harnesSemaine - (faitAvant[PROJETS.harnes] ?? 0);
  if (resteH > 0) {
    const cible = Math.min(REGLES.harnesJourMax, haut15(resteH / Math.max(1, 6 - jourSemaine))) - aujourdhui(PROJETS.harnes);
    if (cible >= REGLES.minBloc) poser(prendre(libres, cible, true), PROJETS.harnes, TITRES[PROJETS.harnes]);
  }
  // 4. Evoa courtage : tout le reste
  for (const p of libres) poser([p], PROJETS.evoa, TITRES[PROJETS.evoa]);
  return blocs.sort((a, b) => a.debut - b.debut);
}

// Jours fériés en France (AAAA-MM-JJ) : fixes et liés à Pâques
export function joursFeries(annee: number): string[] {
  const a = annee % 19, b = Math.floor(annee / 100), c = annee % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
  const paques = Date.UTC(annee, mois - 1, jour), j = (n: number) => new Date(paques + n * 864e5).toISOString().slice(0, 10);
  return [`${annee}-01-01`, j(1), `${annee}-05-01`, `${annee}-05-08`, j(39), j(50), `${annee}-07-14`, `${annee}-08-15`,
    `${annee}-11-01`, `${annee}-11-11`, `${annee}-12-25`];
}
