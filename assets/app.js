/* AR CONSEIL (le cockpit d'Antonin, installable comme application) : lit et écrit dans Supabase (projets, agendas synchronisés, tâches, clients, suivis).
   Accueil (#) : l'heure, la journée en frise horizontale et les quatre projets côte à côte.
   Page projet (#palomano, ...) : tâches, agenda, clients et suivis, chiffres, notes.
   Clavier : 0 accueil, 1 à 9 projets, N nouvelle tâche, ← → jour précédent / suivant, T aujourd'hui. */
(function () {
  "use strict";

  var CFG = window.COCKPIT_CONFIG || {};
  var app = document.getElementById("app");
  var navProjets = document.getElementById("projets");
  var barre = document.getElementById("nav");
  var JOUR = 86400000;

  var S = {
    route: "", jour: debutJour(new Date()),
    activites: [], agendas: [], evenements: [], taches: [], clients: [], suivis: [], semaine: [], factures: [], factureOuverte: null, comptes: [], message: "",
    ouvert: null, edition: null, voirFaites: false, voirRetards: false
  };
  var db = null;

  // ---------- Utilitaires ----------
  function el(tag, attrs, enfants) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    (enfants || []).forEach(function (e) {
      if (e == null || e === false) return;
      n.appendChild(typeof e === "string" ? document.createTextNode(e) : e);
    });
    return n;
  }
  function debutJour(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function ajouterJours(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function lundi(d) { var x = debutJour(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
  function pad(n) { return String(n).padStart(2, "0"); }
  function isoJour(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function lireJour(s) { if (!s) return null; var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function hm(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function hDec(d) { return d.getHours() + d.getMinutes() / 60; }
  function hTexte(x) { var h = Math.floor(x), m = Math.round((x - h) * 60); return h + "h" + (m ? pad(m) : ""); }
  function memeJour(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function joursDepuis(d) { return Math.round((debutJour(d) - debutJour(new Date())) / JOUR); }
  var fmtN = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
  function nombre(v, unite) {
    if (v == null || v === "") return "—";
    if (typeof v !== "number") return String(v);
    return fmtN.format(v) + (unite ? (unite === "%" ? " %" : " " + unite) : "");
  }
  function compact(v) { return Math.abs(v) >= 10000 ? fmtN.format(Math.round(v / 100) / 10) + " k" : fmtN.format(v); }
  function fmt(d, o) { return new Intl.DateTimeFormat("fr-FR", o).format(d); }
  function quand(d) {
    var j = joursDepuis(d);
    if (j === 0) return "aujourd'hui";
    if (j === 1) return "demain";
    if (j === -1) return "hier";
    if (j < 0) return "retard " + (-j) + " j";
    if (j < 7) return fmt(d, { weekday: "long" });
    return fmt(d, { day: "numeric", month: "short" });
  }
  function duree(ms) {
    var m = Math.max(0, Math.ceil(ms / 60000 - 0.01));
    if (m < 60) return m + " min";
    var h = Math.floor(m / 60), r = m % 60;
    return h + " h" + (r ? " " + pad(r) : "");
  }
  function activite(id) { return S.activites.filter(function (a) { return a.id === id; })[0] || null; }
  function couleur(id) { var a = activite(id); return a ? a.couleur : "#9a9184"; }
  function nomActivite(id) { var a = activite(id); return a ? a.nom : "Non classé"; }
  function actEv(e) { return e.activite_forcee || e.activite_id || null; }
  function projets() { return S.activites.filter(function (a) { return a.id !== "perso"; }); }
  // Colonnes propres à un projet (ex. Berkay : prix du bien, commissions) : activites.reglages + clients.donnees.
  function reglages(a) { return (a && a.reglages) || {}; }
  function valeurChamp(c, cle) { return cle === "montant" ? c.montant : (c.donnees || {})[cle]; }
  function totalClient(a, c) {
    var t = reglages(a).total;
    return t ? t.de.reduce(function (s, k) { return s + (+valeurChamp(c, k) || 0); }, 0) : null;
  }
  function estAbandonne(c) { return /abandon|perdu/i.test(c.etape || ""); }
  // Suivi des partenaires (Harnes) : fiches entièrement gérées dans le cockpit (HubSpot abandonné le 1er décembre 2026)
  function estPartenaires(a) { var r = reglages(a); return !!(r.partenaires || r.hubspot); }
  function estSigne(c) { return !estPublic(c) && /sign|factur|encaiss/i.test(c.etape || ""); }
  // Financement public (subventions : Région, Département, Ville, ANS…) : fiches du même projet, marquées donnees.public
  function estPublic(c) { return !!(c && c.donnees && c.donnees.public); }
  function estDepense(c) { return !!(c && c.donnees && c.donnees.public && c.donnees.depense); }
  // Indicateurs calculés en direct à partir des fiches, puis indicateurs saisis (activites.kpis).
  function kpisProjet(a) {
    var r = reglages(a), calcules = [];
    if (r.total) {
      var cs = S.clients.filter(function (c) { return c.activite_id === a.id && !estAbandonne(c); });
      var gagnes = cs.filter(function (c) { return (r.etapes_gagnees || []).indexOf(c.etape) >= 0; });
      var enCours = cs.filter(function (c) { return gagnes.indexOf(c) < 0; });
      var somme = function (l) { return l.reduce(function (s, c) { return s + totalClient(a, c); }, 0); };
      calcules = [
        { label: "Commissions signées", valeur: somme(gagnes), unite: "€", detail: gagnes.length + " affaire" + (gagnes.length > 1 ? "s" : "") + " : " + (r.etapes_gagnees || []).join(" ou ").toLowerCase() },
        { label: "Commissions en cours", valeur: somme(enCours), unite: "€", detail: enCours.length + " affaire" + (enCours.length > 1 ? "s" : "") + " en discussion" },
        { label: r.libelle_montant ? "Volume (" + r.libelle_montant.toLowerCase() + ")" : "Volume", valeur: cs.reduce(function (s, c) { return s + (+c.montant || 0); }, 0), unite: "€" }
      ];
    }
    if (estPartenaires(a)) {
      // Partenaires (Harnes) : calculés en direct à partir des fiches, puis billetterie et matchs venus de la synchro
      var ps = S.clients.filter(function (c) { return c.activite_id === a.id && !estPublic(c); });
      var signes = ps.filter(estSigne), prospects = ps.filter(function (c) { return !estSigne(c) && !estAbandonne(c); });
      var total = function (l, f) { return l.reduce(function (s, c) { return s + (+f(c) || 0); }, 0); };
      var montantDe = function (c) { return c.montant; };
      var signe = total(signes, montantDe), facture = total(signes.filter(function (c) { return /factur|encaiss/i.test(c.etape || ""); }), montantDe),
          encaisse = total(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }), montantDe);
      var avant = total(signes, function (c) { return (c.donnees || {}).saison_precedente; }), apres = total(signes, function (c) { return (c.donnees || {}).saison_suivante; });
      var parPack = {};
      signes.forEach(function (c) { var p = (c.donnees || {}).pack || "Sans pack"; parPack[p] = (parPack[p] || 0) + 1; });
      var nouveaux = signes.filter(function (c) { return (c.donnees || {}).nouveau; }).length;
      calcules = [
        { label: "Partenaires signés", valeur: signes.length, unite: "", detail: Object.keys(parPack).map(function (p) { return p + " : " + parPack[p]; }).join(" · ") + (nouveaux ? " · " + nouveaux + " nouveau" + (nouveaux > 1 ? "x" : "") : "") },
        { label: "Montant 2026-2027", valeur: signe, unite: "€", precedent: avant || undefined },
        (function () {
          var pub = publicsSaison(S.clients.filter(function (c) { return c.activite_id === a.id && estPublic(c) && !estDepense(c); }), "2026-2027");
          return { label: "Budget 2026-2027 avec les publics", valeur: Math.round(signe + pub.attendu), unite: "€",
            detail: "Privés " + compact(signe) + " € · publics " + compact(pub.attendu) + " €" + (pub.attente ? " (dont " + compact(pub.attente) + " € en attente de décision)" : "") };
        })(),
        { label: "Facturé", valeur: facture, unite: "€", objectif: signe || undefined, alerte: signe > 0 && facture === 0 },
        { label: "Encaissé", valeur: encaisse, unite: "€", objectif: signe || undefined },
        { label: "Prospects en cours", valeur: prospects.length, unite: "", detail: total(prospects, montantDe) ? compact(total(prospects, montantDe)) + " € espérés" : null },
        { label: "2027-2028 prévu", valeur: apres, unite: "€", precedent: signe || undefined }
      ];
      var dejaCalcules = /^(partenaires sign|montant sign|factur|encaiss)/i;
      return calcules.concat((a.kpis || []).filter(function (k) { return !dejaCalcules.test(k.label || ""); }));
    }
    return calcules.concat(a.kpis || []);
  }
  var POIDS = { haute: 0, moyenne: 1, basse: 2 };
  var JOURS_TERMINEES = 5; // une tâche terminée disparaît de l'affichage 5 jours après (elle reste dans la base)
  var STATUTS = { "a-faire": "À faire", "en-cours": "En cours", "en-revision": "En révision", "fait": "Terminé" };
  var TYPES_SUIVI = { appel: "Appel", mail: "E-mail", rdv: "Rendez-vous", note: "Note", relance: "Relance", devis: "Devis", signature: "Signature" };
  // Tâche créée depuis moins de 24 h (souvent par Victor) : badge « Nouveau », et en tête de sa colonne
  function estNouvelle(t) { return t.statut !== "fait" && t.cree_le && Date.now() - new Date(t.cree_le) < 864e5; }
  function trierTaches(ts) {
    return ts.sort(function (x, y) {
      if ((x.statut === "fait") !== (y.statut === "fait")) return x.statut === "fait" ? 1 : -1;
      if (estNouvelle(x) !== estNouvelle(y)) return estNouvelle(x) ? -1 : 1;
      if (x.echeance && y.echeance && x.echeance !== y.echeance) return x.echeance < y.echeance ? -1 : 1;
      if (!x.echeance !== !y.echeance) return x.echeance ? -1 : 1;
      return (POIDS[x.priorite] || 1) - (POIDS[y.priorite] || 1);
    });
  }
  // Saisie en cours : un champ actif, ou une fiche ouverte modifiée et pas encore enregistrée
  // (sinon une mise à jour automatique redessinerait la fiche et effacerait ce qui n'est pas enregistré).
  function enSaisie() {
    var a = document.activeElement;
    return !!S.agGlisse || !!(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT") && app.contains(a))
      || !!app.querySelector("form.fiche[data-modifiee]");
  }
  function marquerFiche(ev) {
    var f = ev.target && ev.target.closest && ev.target.closest("form.fiche");
    if (f && !(ev.type === "click" && (ev.target.closest("button") || {}).type !== "button")) f.dataset.modifiee = "1";
  }
  ["input", "change"].forEach(function (t) { document.addEventListener(t, marquerFiche, true); });
  document.addEventListener("click", function (ev) { if (ev.target.closest && ev.target.closest("form.fiche button[type=button]")) marquerFiche(ev); }, true);
  function signaler(texte) {
    var t = el("div", { class: "toast", role: "status", text: texte });
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add("sort"); }, 2800);
    setTimeout(function () { t.remove(); }, 3300);
  }
  // Bandeau avec « Annuler » (8 s), comme Evoalys ; un seul à la fois
  var toastAnnuler = null;
  function signalerAnnulable(texte, annuler) {
    if (toastAnnuler) toastAnnuler.remove();
    var t = el("div", { class: "toast toast-annuler", role: "status" }, [el("span", { text: texte })]);
    var fin = function () { if (toastAnnuler === t) toastAnnuler = null; t.classList.add("sort"); setTimeout(function () { t.remove(); }, 400); };
    var minuterie = setTimeout(fin, 8000);
    t.appendChild(el("button", { type: "button", text: "Annuler", onclick: function () { clearTimeout(minuterie); fin(); annuler(); } }));
    document.body.appendChild(t);
    toastAnnuler = t;
  }
  function verifier(res) { if (res && res.error) { signaler("Erreur : " + res.error.message); throw res.error; } return res; }

  // ---------- Données ----------
  // Une seule lecture à la fois (les demandes qui arrivent pendant ce temps en déclenchent une seule de plus) ;
  // la promesse rend true si les données ont changé depuis la dernière fois (sinon, rien à redessiner).
  var chargement = null, rechargerEnsuite = false, dernierChargement = 0, empreinteDonnees = "";
  // Tâches Evoa : gérées dans Evoalys, plus du tout dans le cockpit (choix d'Antonin, 7 décembre 2026) ; ni affichées ni créées ici
  var SANS_TACHES = "evoa-courtage";
  function chargerTout() {
    if (chargement) { rechargerEnsuite = true; return chargement; }
    chargement = lireTout().then(function (change) { dernierChargement = Date.now(); return change; });
    var fin = function () { chargement = null; if (rechargerEnsuite) { rechargerEnsuite = false; rechargerPuisDessiner(); } };
    chargement.then(fin, fin);
    return chargement;
  }
  function lireTout() {
    var debut = new Date(Math.min(ajouterJours(lundi(S.jour), -7), lundi(new Date(S.jour.getFullYear(), S.jour.getMonth(), 1)))).toISOString(); // + le mois entier (vue Mois de l'Agenda)
    var fin = ajouterJours(lundi(S.jour), 63).toISOString();
    var depuis = ajouterJours(new Date(), -JOURS_TERMINEES).toISOString(); // tâches terminées masquées après 5 jours (rien n'est effacé)
    return Promise.all([
      db.from("activites").select("*").order("ordre"),
      db.from("agendas").select("id, nom, activite_id, compte_id, membre_id, ecriture, actif, derniere_synchro, derniere_erreur, nb_evenements").order("nom"),
      db.from("evenements").select("*").gte("fin", debut).lte("debut", fin).order("debut"),
      db.from("taches").select("*").neq("activite_id", SANS_TACHES).or("statut.neq.fait,fait_le.gte." + depuis),   // tâches Evoa : dans Evoalys seulement
      db.from("clients").select("*").order("nom"),
      db.from("suivis").select("*").order("le", { ascending: false }).limit(500),
      db.from("semaine_type").select("*").order("debut"),
      db.from("factures").select("*"),
      db.from("comptes_agenda").select("id, fournisseur, email, usage, droits, derniere_erreur, cree_le").order("cree_le"),
      db.from("briefings").select("*").eq("jour", isoJour(new Date())).maybeSingle(),
      db.from("propositions").select("*").eq("statut", "proposee").or("activite_id.is.null,activite_id.neq." + SANS_TACHES).order("cree_le"),
      db.from("recommandations").select("*").order("recue_le", { ascending: false }),
      db.from("production").select("*").order("annee").order("mois").order("cree_le"),
      db.from("reponses").select("*").gte("cree_le", ajouterJours(new Date(), -30).toISOString()).order("cree_le", { ascending: false }),
      db.from("dictees").select("id, cree_le, phrase, action, resultat, tache_id, evenement_id").gte("cree_le", ajouterJours(new Date(), -2).toISOString())
        .neq("action", "vide").order("cree_le", { ascending: false }).limit(40),
      // Recrutement (5 décembre 2026) : tant que la table n'existe pas, la page le dit au lieu de bloquer tout le cockpit
      db.from("joueurs").select("*").order("nom").then(function (x) { return x.error ? { data: null, error: null } : x; })
    ]).then(function (r) {
      r.forEach(verifier);
      var d = r.map(function (x) { return x.data; }), texte = JSON.stringify(d);
      appliquerDonnees(d);   // toujours : une modification locale refusée par la base est ainsi annulée
      if (texte === empreinteDonnees) return false;
      empreinteDonnees = texte;
      memoriserDonnees(texte);
      return true;
    });
  }
  // Copie des dernières données sur cet appareil : au démarrage, le cockpit s'affiche aussitôt avec elles,
  // puis se met à jour dès que la base a répondu (aucune attente du renouvellement de session ni du réseau).
  var CLE_CACHE = "cockpit-donnees-v1";
  function memoriserDonnees(texte) {
    try { var t = '{"le":' + Date.now() + ',"d":' + texte + "}"; if (t.length < 4500000) localStorage.setItem(CLE_CACHE, t); } catch (e) { try { localStorage.removeItem(CLE_CACHE); } catch (e2) { /* rien */ } }
  }
  function donneesMemorisees() {
    try {
      var c = JSON.parse(localStorage.getItem(CLE_CACHE) || "null");
      if (!(c && c.d && c.d.length === 16 && Date.now() - c.le < 7 * 864e5)) return null;
      empreinteDonnees = JSON.stringify(c.d);   // si la base n'a pas bougé depuis, l'écran ne se redessine pas au démarrage
      return c.d;
    } catch (e) { return null; }
  }
  function titreAnnule(t) { return /^\s*(annul(é|e|ée|ee)|cancell?ed)\s*:/i.test(t || ""); }
  function appliquerDonnees(d) {
    var r = d.map(function (x) { return { data: x }; });
      S.activites = r[0].data; S.agendas = r[1].data;
      // Un même rendez-vous présent dans deux agendas (invitation partagée) n'apparaît qu'une fois ;
      // on garde la copie modifiable, puis celle d'un agenda sans projet imposé.
      var vus = {};
      // Annulés (titre « Annulé : … » des invitations Outlook) et effacés du cockpit (masque) : écartés partout
      S.rdvEffaces = r[2].data.filter(function (e) { return e.masque; });
      S.tousEvenements = r[2].data.filter(function (e) { return !e.annule && !e.masque && !titreAnnule(e.titre); }); // toutes les copies, pour les supprimer ensemble
      S.evenements = S.tousEvenements.slice()
        .sort(function (x, y) {
          var imposeX = (S.agendas.filter(function (g) { return g.id === x.agenda_id; })[0] || {}).activite_id ? 1 : 0;
          var imposeY = (S.agendas.filter(function (g) { return g.id === y.agenda_id; })[0] || {}).activite_id ? 1 : 0;
          return ((x.activite_forcee ? 0 : 1) - (y.activite_forcee ? 0 : 1)) || (imposeX - imposeY) || (y.modifiable - x.modifiable);
        })
        .filter(function (e) { var k = (e.titre || "") + "|" + e.debut + "|" + e.fin; if (vus[k]) return false; vus[k] = true; return true; })
        .sort(function (x, y) { return new Date(x.debut) - new Date(y.debut); });
      S.taches = r[3].data; S.clients = r[4].data; S.suivis = r[5].data; S.semaine = r[6].data; S.factures = r[7].data; S.comptes = r[8].data;
      S.briefing = r[9].data; S.propositions = r[10].data || []; S.recommandations = r[11].data || []; S.production = r[12].data || [];
      S.reponses = r[13].data || [];
      S.dictees = r[14].data || [];
      S.joueursManque = !r[15].data; S.joueurs = r[15].data || [];
      verrouillerRdvMembres();
  }
  // Agenda personnel d'un membre (partagé dans un projet) : lui seul le modifie. Pour les autres, ses rendez-vous sont en lecture,
  // et ils ne comptent pas dans « Aujourd'hui » (ce ne sont pas les leurs) ; ils restent dans l'Agenda et les pages projet.
  function agendaAutreMembre(g) { return !!(g && g.membre_id && g.membre_id !== S.moi); }
  function verrouillerRdvMembres() {
    if (!S.moi) return;
    var parId = {}; (S.agendas || []).forEach(function (g) { parId[g.id] = g; });
    (S.tousEvenements || []).forEach(function (e) { if (agendaAutreMembre(parId[e.agenda_id])) e.modifiable = false; });
  }
  function rdvAMoi(e) { return !agendaAutreMembre((S.agendas || []).filter(function (g) { return g.id === e.agenda_id; })[0]); }
  var redessinPrevu = null;
  function rechargerPuisDessiner() {
    clearTimeout(redessinPrevu);
    redessinPrevu = setTimeout(function () { chargerTout().then(function (change) { if (change) dessinerFond(); }); }, 250);
  }
  // Mise à jour venue du fond (temps réel, relecture) : la messagerie ouverte reste telle quelle (pas de mail rechargé, pas de saut)
  function dessinerFond() {
    if (S.agGlisse) return; // un rendez-vous est en train d'être glissé dans l'Agenda
    if (S.route === "boite" || (activite(S.route) && S.rubrique === "mails")) { dessinerNav(); return; }
    dessiner();
  }
  function tachesDuJour(iso, act) {
    return S.taches.filter(function (t) { return t.echeance === iso && (!act || t.activite_id === act); });
  }
  function tachesEnRetard(iso, act) {
    return S.taches.filter(function (t) { return t.statut !== "fait" && t.echeance && t.echeance < iso && (!act || t.activite_id === act); });
  }
  function relances(iso, act) {
    return S.clients.filter(function (c) { return c.prochaine_action_le && c.prochaine_action_le <= iso && (!act || c.activite_id === act); })
      .sort(function (a, b) { return a.prochaine_action_le < b.prochaine_action_le ? -1 : 1; });
  }
  function prochainRdv(act) {
    var n = new Date();
    return S.evenements.filter(rdvAMoi).filter(function (e) { return !e.journee && new Date(e.fin) > n && (!act || actEv(e) === act); })[0] || null;
  }

  // ---------- Planning d'une journée : rendez-vous + blocs de la semaine type dans les trous ----------
  function planJour(jour) {
    var debut = debutJour(jour), fin = ajouterJours(debut, 1);
    var evs = S.evenements.filter(rdvAMoi).filter(function (e) { return new Date(e.debut) < fin && new Date(e.fin) > debut; });
    var journee = evs.filter(function (e) { return e.journee; });
    var horaires = evs.filter(function (e) { return !e.journee; }).map(function (e) {
      var a = new Date(e.debut), b = new Date(e.fin);
      return { ev: e, s: a < debut ? 0 : hDec(a), e: b >= fin ? 24 : hDec(b), activite: actEv(e) };
    });
    var blocs = [];
    S.semaine.filter(function (b) { return b.jour === jour.getDay(); }).forEach(function (b) {
      var morceaux = [[+b.debut, +b.fin]];
      horaires.forEach(function (h) {
        var suite = [];
        morceaux.forEach(function (m) {
          if (h.e <= m[0] || h.s >= m[1]) { suite.push(m); return; }
          if (h.s > m[0]) suite.push([m[0], h.s]);
          if (h.e < m[1]) suite.push([h.e, m[1]]);
        });
        morceaux = suite;
      });
      morceaux.forEach(function (m) {
        if (m[1] - m[0] >= 0.5) blocs.push({ s: m[0], e: m[1], activite: b.activite_id, libelle: b.libelle });
      });
    });
    return { journee: journee, horaires: horaires, blocs: blocs };
  }
  function heuresSemaine() {
    var h = {}, l = lundi(S.jour);
    for (var i = 0; i < 7; i++) {
      var p = planJour(ajouterJours(l, i));
      p.horaires.concat(p.blocs).forEach(function (x) { if (x.activite) h[x.activite] = (h[x.activite] || 0) + (x.e - x.s); });
    }
    return h;
  }

  // ---------- Chartes graphiques des projets (logos dans assets/marques, couleurs dans activites.couleur) ----------
  var CHARTES = {
    "palomano": { icone: "assets/marques/palomano-icone.svg", police: '"Playpen Sans", var(--sans)',
      couverture: "linear-gradient(115deg, #c1daf3 0%, #e1ebbd 33%, #f7d589 66%, #ef818e 100%)" },
    "evoa-courtage": { icone: "assets/marques/evoa-icone.png", police: '"Montserrat", var(--sans)',
      couverture: "linear-gradient(115deg, #204e99 0%, #2b3f8f 55%, #38297c 100%)", bouton: "linear-gradient(115deg, #204e99, #38297c)" },
    "harnes-volley": { icone: "assets/marques/harnes.png", police: '"Barlow Condensed", var(--sans)', style: "majuscules",
      couverture: "linear-gradient(105deg, #0e0e0f 0 56%, #d01818 56% 61%, #0e0e0f 61% 64%, #8f0000 64% 100%)" },
    "berkay": { icone: "assets/marques/berkay-icone.svg", police: 'Arial, "Helvetica Neue", var(--sans)', style: "italique", couverture: "linear-gradient(115deg, #123208, #2a5a1c)" },
    "camp-rouzier-marechal": { icone: "assets/marques/camp.png", police: '"Anton", "Arial Narrow", var(--sans)', style: "majuscules-larges",
      couverture: "linear-gradient(105deg, #0B1736 0 60%, #FFC929 60% 64.5%, #0F1E45 64.5% 100%)", bouton: "#0B1736" },
    "wealthy": { icone: "assets/marques/wealthy-icone.png", police: '"Bodoni Moda", Didot, serif', style: "capitales-fines",
      couverture: "linear-gradient(180deg, #f4efe6, #e6ddcd)" }
  };
  function couvertureDe(a) {
    var ch = CHARTES[a.id];
    return ch && ch.couverture || "linear-gradient(115deg, color-mix(in srgb, " + a.couleur + " 38%, #fff), color-mix(in srgb, " + a.couleur + " 10%, #fff))";
  }

  // ---------- Navigation : barre latérale façon Notion, fil d'Ariane en haut ----------
  var ICONES = {
    aujourdhui: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/></svg>',
    taches: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="3"/><path d="M5.5 8.2l1.8 1.8 3.4-3.6"/></svg>',
    agendas: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/></svg>',
    chercher: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>',
    boite: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="3.2" width="12.4" height="9.6" rx="2"/><path d="m2.4 4.6 5.6 4.1 5.6-4.1"/></svg>',
    tri: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M4.5 8h7M6.5 12h3"/></svg>',
    reponses: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 4 2.5 7.5l4 3.5"/><path d="M2.8 7.5H9a4.5 4.5 0 0 1 4.5 4.5v.5"/></svg>',
    mails: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 9.5V12a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 14 12V9.5"/><path d="M2 9.5h3.2l.8 1.5h4l.8-1.5H14L12.3 3.7a1.5 1.5 0 0 0-1.4-1.2H5.1a1.5 1.5 0 0 0-1.4 1.2z"/></svg>',
    clients: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.5"/><path d="M1.8 13.5c.6-2.4 2.2-3.6 4.2-3.6s3.6 1.2 4.2 3.6"/><circle cx="11.5" cy="6" r="2"/><path d="M11 9.9c1.6 0 2.8 1 3.3 3"/></svg>',
    recos: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.7 3.5 3.8.5-2.8 2.7.7 3.8L8 10.9l-3.4 1.8.7-3.8-2.8-2.7 3.8-.5z"/></svg>',
    recrutement: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="5" r="2.5"/><path d="M2 13.5c.5-2.6 2.2-4 4.5-4 1.2 0 2.2.4 3 1"/><path d="M12.5 9v5M10 11.5h5"/></svg>',
    factures: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 1.8h9v12.4l-1.8-1.1-1.8 1.1L7.1 13l-1.8 1.2-1.8-1.1z"/><path d="M5.8 5.5h4.4M5.8 8h4.4M5.8 10.5h2.6"/></svg>',
    chiffres: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5"/></svg>',
    notes: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h7l3 3v8H3z"/><path d="M10 2.5v3h3M5.5 8.5h5M5.5 11h3.5"/></svg>',
    reglages: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/></svg>',
    retour: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg>',
    fleche: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>'
  };
  function icone(nom, classe) { var s = el("span", { class: "icone " + (classe || "") }); s.innerHTML = ICONES[nom]; return s; }
  function nomCourt(nom) { return nom.replace(" Courtage", "").replace(" Rouzier Maréchal", "").replace(" Volley", "").replace(" Gestion Privée", ""); }
  function iconeProjet(a, grande) {
    var ch = CHARTES[a.id];
    if (ch && ch.icone) return el("span", { class: "icone-projet logo" + (grande ? " grande" : ""), style: "--c:" + a.couleur, "aria-hidden": "true" }, [el("img", { src: ch.icone, alt: "", decoding: "async" })]);
    return el("span", { class: "icone-projet" + (grande ? " grande" : ""), style: "--c:" + a.couleur, "aria-hidden": "true", text: nomCourt(a.nom).charAt(0) });
  }
  function boutonsLiens(liens) {
    return el("div", { class: "boutons-liens" }, liens.map(function (l) {
      var domaine = ""; try { domaine = new URL(l.url).hostname.replace(/^www\./, ""); } catch (e) {}
      var b = el("a", { class: "bouton-lien", href: l.url, target: "_blank", rel: "noopener" }, [
        el("span", { class: "bouton-lien-initiale", "aria-hidden": "true", text: l.label.charAt(0).toUpperCase() }),
        el("span", { class: "bouton-lien-texte" }, [el("b", { text: l.label }), domaine ? el("small", { text: domaine }) : null])
      ]);
      b.insertAdjacentHTML("beforeend", '<svg class="bouton-lien-fleche" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 11l6-6M6 5h5v5"/></svg>');
      return b;
    }));
  }
  function lienCote(href, actif, contenu, nb, touche) {
    var nom = (contenu[contenu.length - 1] || {}).textContent || "";
    var l = el("a", { href: href, class: "cote-lien", "data-nom": nom, "data-touche": touche || null, "aria-label": nom }, contenu.concat([nb ? el("small", { text: String(nb) }) : null]));
    if (actif) l.setAttribute("aria-current", "page");
    return l;
  }
  // Messagerie : quatre pages réunies sous un seul onglet, avec un sélecteur en haut (comme Evoalys)
  var ROUTES_MAILS = ["boite", "mails", "reponses", "recherche"];
  function ongletsMails() {
    var nbR = (S.reponses || []).filter(function (x) { return x.statut === "brouillon"; }).length;
    return el("div", { class: "onglets-mails" }, [el("nav", { "aria-label": "Messagerie" }, [
      ["boite", "Boîte de réception", "boite", S.messagerieNonLus], ["mails", "Tri des boîtes", "tri"], ["reponses", "Réponses", "reponses", nbR], ["recherche", "Rechercher", "chercher"]
    ].map(function (o) {
      var l = el("a", { href: "#" + o[0] }, [icone(o[2]), el("span", { text: o[1] }), o[3] ? el("small", { text: String(o[3]) }) : null]);
      if (S.route === o[0]) l.setAttribute("aria-current", "page");
      return l;
    }))]);
  }
  function dessinerNav() {
    navProjets.textContent = "";
    document.querySelectorAll("#nav-bas a[data-route]").forEach(function (a) {
      if (a.dataset.route === (S.route || "")) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    var iso = isoJour(new Date());
    var nbT = S.taches.filter(function (t) { return t.statut !== "fait" && t.echeance && t.echeance <= iso; }).length;
    navProjets.appendChild(el("div", { class: "cote-groupe" }, [
      lienCote("#", !S.route, [icone("aujourdhui"), el("span", { text: "Aujourd'hui" })], tachesDuJour(iso).filter(function (t) { return t.statut !== "fait"; }).length, "0"),
      lienCote("#taches", S.route === "taches", [icone("taches"), el("span", { text: "Tâches" })], nbT, "B"),
      lienCote("#agenda", S.route === "agenda", [icone("agendas"), el("span", { text: "Agenda" })], 0, "A"),
      S.invite ? null : lienCote("#boite", ROUTES_MAILS.indexOf(S.route) >= 0, [icone("boite"), el("span", { text: "Mails" })], S.messagerieNonLus || 0, "M"),
      S.invite ? lienCote("#mes-comptes", S.route === "mes-comptes", [icone("boite"), el("span", { text: "Mes comptes" })], 0) : null
    ]));
    var lr = document.getElementById("lien-reglages");
    if (lr) { if (S.route === "reglages") lr.setAttribute("aria-current", "page"); else lr.removeAttribute("aria-current"); }
    navProjets.appendChild(el("div", { class: "cote-groupe" }, [el("p", { class: "cote-titre", text: "Projets" })].concat(S.activites.map(function (a, i) {
      var n = S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait"; }).length;
      var lien = lienCote("#" + a.id, a.id === S.route && !S.rubrique, [iconeProjet(a), el("span", { text: a.nom })], n, String(i + 1));
      lien.classList.add("projet"); if (a.id === S.route) lien.classList.add("ouvert");
      // Invités (3 décembre 2026) : le menu de leur projet reste toujours déplié, avec Financements publics à part
      if (a.id !== S.route && !S.invite) return lien;
      var ici = a.id === S.route;
      // Projet ouvert : ses rubriques en sous-menu, pour passer de l'une à l'autre sans descendre dans la page
      return el("div", { class: "cote-projet-ouvert", style: "--c:" + a.couleur }, [lien,
        el("div", { class: "cote-sous-menu" }, rubriquesDe(a).reduce(function (liste, x) {
          var part = S.invite && x.id === "clients" && estPartenaires(a), publics = S.vuePart === "publics";
          var l = lienCote("#" + a.id + "/" + x.id, ici && S.rubrique === x.id && !(part && (publics || S.vuePart === "budget")), [icone(x.icone), el("span", { text: x.nom })]);
          if (part) l.addEventListener("click", function () { S.vuePart = "prives"; S.ouvert = null; if (ici && S.rubrique === "clients") dessiner(); });
          liste.push(l);
          if (part) {
            var lp = lienCote("#" + a.id + "/clients", ici && S.rubrique === "clients" && publics, [icone("factures"), el("span", { text: "Financements publics" })]);
            lp.addEventListener("click", function () { S.vuePart = "publics"; S.ouvert = null; if (ici && S.rubrique === "clients") dessiner(); });
            liste.push(lp);
            var lb = lienCote("#" + a.id + "/clients", ici && S.rubrique === "clients" && S.vuePart === "budget", [icone("chiffres"), el("span", { text: "Budget global" })]);
            lb.addEventListener("click", function () { S.vuePart = "budget"; S.ouvert = null; if (ici && S.rubrique === "clients") dessiner(); });
            liste.push(lb);
          }
          return liste;
        }, []))]);
    }))));
    // Fil d'Ariane de la barre du haut
    var fil = document.getElementById("fil"), a = activite(S.route);
    fil.textContent = "";
    fil.append(el("a", { href: "#", text: "AR CONSEIL" }), el("span", { class: "fil-sep", text: "/" }),
      a ? (S.rubrique ? el("a", { class: "fil-page", href: "#" + a.id }, [iconeProjet(a), a.nom]) : el("span", { class: "fil-page" }, [iconeProjet(a), a.nom]))
        : el("span", { class: "fil-page", text: S.route === "boite" ? "Mails" : S.route === "taches" ? "Tâches" : S.route === "agenda" ? "Agenda" : S.route === "reglages" ? "Réglages" : S.route === "mes-comptes" ? "Mes comptes" : S.route === "mails" ? "Tri des boîtes" : S.route === "recherche" ? "Rechercher un mail" : S.route === "reponses" ? "Réponses" : "Aujourd'hui" }));
    var rubA = a && rubriquesDe(a).filter(function (x) { return x.id === S.rubrique; })[0];
    if (rubA) fil.append(el("span", { class: "fil-sep", text: "/" }), el("span", { class: "fil-page", text: rubA.nom }));
    if (S.route === "reglages") fil.append(el("span", { class: "fil-sep", text: "/" }), el("span", { class: "fil-page", text: ongletReglages().nom }));
  }
  // Menu sur téléphone : la barre latérale glisse par-dessus la page.
  function menu(ouvert) {
    barre.classList.toggle("menu-ouvert", ouvert);
    document.getElementById("ouvrir-menu").setAttribute("aria-expanded", ouvert ? "true" : "false");
  }
  document.getElementById("ouvrir-menu").addEventListener("click", function () { menu(true); });
  document.getElementById("fermer-menu").addEventListener("click", function () { menu(false); });
  document.getElementById("voile").addEventListener("click", function () { menu(false); });
  document.getElementById("nav-bas-menu").addEventListener("click", function () { menu(true); });
  document.getElementById("nav-bas-victor").addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: "smooth" }); var c = document.getElementById("dis-victor-champ"); c.focus();
  });
  navProjets.addEventListener("click", function (ev) { if (ev.target.closest("a")) menu(false); });

  // ---------- Tâches ----------
  function caseTache(t) {
    return el("input", { type: "checkbox", class: "coche", checked: t.statut === "fait", "aria-label": "Marquer comme faite", onchange: function (ev) {
      t.statut = ev.target.checked ? "fait" : "a-faire";
      db.from("taches").update({ statut: t.statut }).eq("id", t.id).then(verifier);
      if (t.statut === "fait") signaler("Bien joué : « " + t.titre + " »");
      dessiner();
    } });
  }
  function ligneTache(t, options) {
    options = options || {};
    if (S.edition === t.id) return formTache(t);
    var j = t.echeance ? joursDepuis(lireJour(t.echeance)) : null;
    var meta = [];
    if (estNouvelle(t)) meta.push(el("span", { class: "badge-nouveau", text: "Nouveau" }));
    if (options.projet) meta.push(el("span", { class: "pt", style: "--c:" + couleur(t.activite_id), text: nomActivite(t.activite_id) }));
    if (options.date !== false && t.echeance) meta.push(el("span", { class: t.statut !== "fait" && j < 0 ? "retard" : "", text: quand(lireJour(t.echeance)) }));
    if (t.statut === "en-cours" || t.statut === "en-revision") meta.push(el("span", { text: STATUTS[t.statut] }));
    var client = t.client_id && S.clients.filter(function (c) { return c.id === t.client_id; })[0];
    if (client) meta.push(el("span", { text: client.nom }));
    var ppl = pastillePour(t); if (ppl) meta.push(ppl);
    return el("li", { class: "tache" + (t.statut === "fait" ? " faite" : "") + (t.priorite === "haute" ? " haute" : "") }, [
      caseTache(t),
      el("button", { type: "button", class: "intitule", title: "Modifier", onclick: function () { S.edition = t.id; dessiner(); } }, [
        el("span", { text: t.titre }), meta.length ? el("small", {}, meta) : null
      ]),
      t.statut !== "fait" ? el("button", { type: "button", class: "reporter", title: "Reporter à demain", text: "Demain", onclick: function () {
        t.echeance = isoJour(ajouterJours(new Date(), 1));
        db.from("taches").update({ echeance: t.echeance }).eq("id", t.id).then(verifier);
        dessiner();
      } }) : null
    ]);
  }
  function optionsActivites(courante) {
    return S.activites.map(function (a) { return el("option", { value: a.id, selected: a.id === courante, text: a.nom }); });
  }
  function formTache(t) {
    var f = el("form", { class: "edition" });
    var cT = el("input", { type: "text", value: t.titre, required: true, "aria-label": "Titre" });
    var cA = el("select", { "aria-label": "Projet" }, optionsActivites(t.activite_id));
    var cD = el("input", { type: "date", value: t.echeance || "", "aria-label": "Échéance" });
    var cP = el("select", { "aria-label": "Priorité" }, [["haute", "Haute"], ["moyenne", "Normale"], ["basse", "Basse"]].map(function (p) { return el("option", { value: p[0], selected: p[0] === t.priorite, text: p[1] }); }));
    var cS = el("select", { "aria-label": "Statut" }, Object.keys(STATUTS).map(function (s) { return el("option", { value: s, selected: s === t.statut, text: STATUTS[s] }); }));
    var cN = el("input", { type: "text", value: t.notes || "", placeholder: "Note", "aria-label": "Note" });
    // Plusieurs membres (ex. Yannick sur Harnes) : la tâche peut être confiée à l'un d'eux
    var cPour = (S.membres || []).length > 1 ? el("select", { "aria-label": "Pour qui" }, [el("option", { value: "", text: "Pour personne en particulier" })]
      .concat(S.membres.map(function (m) { return el("option", { value: m.user_id, selected: m.user_id === t.pour, text: "Pour " + (m.nom || "membre") }); }))) : null;
    f.append(cT, el("div", { class: "rangee" }, [cA, cD, cP, cS, cPour]), cN, el("div", { class: "rangee" }, [
      el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
      el("button", { type: "button", class: "btn-texte", text: "Annuler", onclick: function () { S.edition = null; dessiner(); } }),
      el("button", { type: "button", class: "btn-texte danger", text: "Supprimer", onclick: function () {
        if (!confirm("Supprimer « " + t.titre + " » ?")) return;
        S.taches = S.taches.filter(function (x) { return x.id !== t.id; }); S.edition = null;
        db.from("taches").delete().eq("id", t.id).then(verifier); dessiner();
      } })
    ]));
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var maj = { titre: cT.value.trim(), activite_id: cA.value, echeance: cD.value || null, priorite: cP.value, statut: cS.value, notes: cN.value.trim() || null };
      if (cPour) maj.pour = cPour.value || null;
      Object.assign(t, maj); S.edition = null;
      db.from("taches").update(maj).eq("id", t.id).then(verifier); dessiner();
    });
    setTimeout(function () { cT.focus(); }, 0);
    return el("li", { class: "tache-edition" }, [f]);
  }
  function champAjout(activiteId, jour, texte) {
    var champ = el("input", { type: "text", placeholder: texte || "+ Ajouter une tâche", "aria-label": "Nouvelle tâche" });
    var f = el("form", { class: "ajout" }, [champ]);
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!champ.value.trim()) return;
      creerTache({ titre: champ.value.trim(), activite_id: activiteId, echeance: jour ? isoJour(jour) : null, priorite: "moyenne" });
      champ.value = "";
    });
    return f;
  }
  // Tâches partagées (Harnes : Antonin, Yannick, Arnaud) : une couleur par personne, filtre « Tâches de… ».
  var COULEURS_MEMBRES = ["#2f6fde", "#e0752d", "#1f9d6b", "#b5359b", "#c9a227", "#0f8fa8"];
  function couleurMembre(id) {
    var ms = (S.membres || []).slice().sort(function (x, y) { return (x.role === "proprietaire" ? 0 : 1) - (y.role === "proprietaire" ? 0 : 1) || String(x.cree_le || x.nom).localeCompare(String(y.cree_le || y.nom)); });
    var i = ms.findIndex(function (m) { return m.user_id === id; });
    return i < 0 ? "var(--encre-3)" : COULEURS_MEMBRES[i % COULEURS_MEMBRES.length];
  }
  function membresDuProjet(activiteId) {
    return (S.membres || []).filter(function (m) { return m.role === "proprietaire" || !activiteId || (m.activites || []).indexOf(activiteId) >= 0; });
  }
  // Recrutement (8 décembre 2026) : les invités de l'application Recrutement (Roman, Nicolas) peuvent aussi « suivre » un joueur.
  // Simple nom dans la liste : cela ne leur ouvre rien de plus dans le cockpit.
  function membresRecrutement(activiteId) {
    var ms = membresDuProjet(activiteId);
    return ms.concat((S.membres || []).filter(function (m) { return ms.indexOf(m) < 0 && (m.espaces || []).indexOf("recrutement") >= 0; }));
  }
  function pastillePour(t) {
    if (!t.pour || !((S.membres || []).length > 1) || !nomMembre(t.pour)) return null;
    var nom = nomMembre(t.pour);
    return el("span", { class: "carte-pour", style: "--m:" + couleurMembre(t.pour) }, [el("i", { "aria-hidden": "true", text: nom.charAt(0).toUpperCase() }), nom.split(" ")[0]]);
  }
  // Barre « Tout le monde / Antonin / Yannick / Arnaud » ; une tâche créée pendant ce filtre est confiée à la personne choisie.
  function filtrePersonnes(activiteId, ts) {
    var ms = membresDuProjet(activiteId);
    if (ms.length < 2) return null;
    var actuel = S.filtrePour || "";
    var bouton = function (id, nom, coul) {
      var n = ts.filter(function (t) { return t.statut !== "fait" && (!id || (id === "personne" ? !t.pour : t.pour === id)); }).length;
      return el("button", { type: "button", class: "puce-choix puce-personne" + (actuel === id ? " actif" : ""), style: coul ? "--m:" + coul : null, "aria-pressed": actuel === id ? "true" : "false",
        onclick: function () { S.filtrePour = actuel === id ? "" : id; dessiner(); } }, [coul ? el("i", { "aria-hidden": "true" }) : null, nom, el("em", { text: String(n) })]);
    };
    return el("div", { class: "filtre-personnes groupe-choix", role: "group", "aria-label": "Tâches de" }, [bouton("", "Tout le monde")]
      .concat(ms.map(function (m) { return bouton(m.user_id, (m.nom || "Membre").split(" ")[0], couleurMembre(m.user_id)); }), [bouton("personne", "Sans personne")]));
  }
  function filtrerPour(ts) {
    var p = S.filtrePour || "";
    return !p ? ts : ts.filter(function (t) { return p === "personne" ? !t.pour : t.pour === p; });
  }
  function creerTache(t) {
    if (t.activite_id === SANS_TACHES) { signaler("Les tâches Evoa se notent dans Evoalys, pas dans le cockpit."); return Promise.resolve(); }
    if (S.filtrePour && S.filtrePour !== "personne" && t.pour === undefined) t.pour = S.filtrePour;
    return db.from("taches").insert(t).select().single().then(verifier).then(function (r) {
      S.taches.push(r.data); dessiner(); signaler("Ajoutée : " + t.titre);
    });
  }
  function listeTaches(ts, options, vide) {
    return el("ul", { class: "taches" }, ts.length ? ts.map(function (t) { return ligneTache(t, options); }) : [el("li", { class: "vide", text: vide })]);
  }

  // ---------- Tâches façon Notion : tableau par statut (glisser-déposer) ou liste ----------
  var COLONNES = [["a-faire", "Tâches"], ["en-cours", "En cours"], ["en-revision", "En révision"], ["fait", "Terminé"]];
  function lirePref(cle, defaut) { try { return localStorage.getItem("cockpit." + cle) || defaut; } catch (e) { return defaut; } }
  function ecrirePref(cle, v) { try { localStorage.setItem("cockpit." + cle, v); } catch (e) {} }
  // Changement de statut : les cartes glissent vers leur nouvelle colonne (transition de vue nommée par carte).
  function changerStatut(t, statut) {
    if (!statut || t.statut === statut) return;
    t.statut = statut; t.fait_le = statut === "fait" ? new Date().toISOString() : null;
    db.from("taches").update({ statut: statut }).eq("id", t.id).then(verifier);
    if (statut === "fait") signaler("Bien joué : « " + t.titre + " »");
    avecTransition(dessiner, "carte");
  }
  function majTache(t, maj) {
    Object.assign(t, maj);
    db.from("taches").update(maj).eq("id", t.id).then(verifier);
    dessiner();
  }
  function pastilleProjet(id) { return el("span", { class: "pt", style: "--c:" + couleur(id), text: nomActivite(id) }); }
  function carteTache(t, opts) {
    if (S.edition === t.id) return formTache(t);
    var j = t.echeance ? joursDepuis(lireJour(t.echeance)) : null, meta = [];
    if (opts.projet) meta.push(pastilleProjet(t.activite_id));
    if (t.echeance) meta.push(el("span", { class: "carte-date" + (t.statut !== "fait" && j < 0 ? " retard" : ""), text: quand(lireJour(t.echeance)) }));
    if (estNouvelle(t)) meta.push(el("span", { class: "badge-nouveau", text: "Nouveau" }));
    if (t.lien) meta.push(el("a", { class: "lien-externe", href: t.lien, target: "_blank", rel: "noopener", text: "Evoalys ↗", onclick: function (ev) { ev.stopPropagation(); } }));
    if (t.priorite === "haute") meta.push(el("span", { class: "carte-prio", text: "Prioritaire" }));
    var client = t.client_id && S.clients.filter(function (c) { return c.id === t.client_id; })[0];
    if (client) meta.push(el("span", { text: client.nom }));
    var pp = pastillePour(t); if (pp) meta.push(pp);
    var li = el("li", { class: "carte-tache" + (t.statut === "fait" ? " faite" : "") + (pp ? " a-personne" : ""), style: "--vt:t-" + t.id + ";--c:" + couleur(t.activite_id) + (pp ? ";--m:" + couleurMembre(t.pour) : "") }, [
      el("button", { type: "button", class: "carte-titre", title: "Ouvrir (ou glisser vers une autre colonne)", onclick: function () {
        if (Date.now() - (S.finGlisse || 0) < 350) return;
        S.edition = t.id; dessiner();
      } }, [
        el("span", { text: t.titre }), t.notes ? el("small", { text: t.notes }) : null
      ]),
      meta.length ? el("div", { class: "carte-meta" }, meta) : null
    ]);
    activerGlisser(li, t);
    return li;
  }
  // Glisser une carte vers une autre colonne : à la souris, ou au doigt par un appui long (le défilement reste libre sinon).
  function activerGlisser(li, t, o) {
    o = o || { col: ".col-statut", tab: ".tableau-taches", deposer: function (cle) { changerStatut(t, cle); } };
    li.addEventListener("pointerdown", function (ev) {
      if ((ev.pointerType === "mouse" && ev.button !== 0) || S.glisse) return;
      var x0 = ev.clientX, y0 = ev.clientY, tactile = ev.pointerType !== "mouse", g = null, minuterie = null, boucle = 0;
      function demarrer(x, y) {
        var r = li.getBoundingClientRect();
        g = S.glisse = { dx: x - r.left, dy: y - r.top, x: x, y: y, cible: null, fantome: li.cloneNode(true) };
        g.fantome.classList.add("fantome"); g.fantome.style.width = r.width + "px";
        document.body.appendChild(g.fantome);
        li.classList.add("glissee"); document.documentElement.classList.add("en-glisse");
        if (tactile && navigator.vibrate) navigator.vibrate(8);
        placer(x, y); boucle = requestAnimationFrame(defiler);
      }
      function placer(x, y) {
        g.x = x; g.y = y;
        g.fantome.style.transform = "translate3d(" + (x - g.dx) + "px," + (y - g.dy) + "px,0) rotate(2.5deg)";
        var sous = document.elementFromPoint(x, y), col = sous && sous.closest(o.col);
        // Sous une colonne plus courte (en bas du tableau), on retient la colonne d'après la seule position horizontale
        var tab = li.closest(o.tab), rt = tab && tab.getBoundingClientRect();
        if (!col && rt && y >= rt.top && y <= rt.bottom + 120) col = Array.prototype.find.call(tab.querySelectorAll(o.col), function (c) {
          var r = c.getBoundingClientRect(); return x >= r.left && x <= r.right;
        }) || null;
        if (col !== g.cible) { if (g.cible) g.cible.classList.remove("survol"); g.cible = col; if (col) col.classList.add("survol"); }
      }
      // Près des bords, la page (et le tableau sur téléphone) défile tout seul.
      function defiler() {
        if (!g) return;
        var v = g.y < 70 ? -14 : g.y > innerHeight - 70 ? 14 : 0, tab = li.closest(o.tab);
        if (v) window.scrollBy(0, v);
        if (tab) { var r = tab.getBoundingClientRect(), h = g.x < r.left + 40 ? -16 : g.x > r.right - 40 ? 16 : 0; if (h) tab.scrollLeft += h; }
        if (v || tab) placer(g.x, g.y);
        boucle = requestAnimationFrame(defiler);
      }
      function bouger(e) {
        if (g) { e.preventDefault(); placer(e.clientX, e.clientY); return; }
        var d = Math.hypot(e.clientX - x0, e.clientY - y0);
        if (tactile) { if (d > 10) fin(); } else if (d > 5) demarrer(e.clientX, e.clientY);
      }
      function lacher() {
        var cible = g && g.cible, avait = !!g;
        fin();
        if (avait) { S.finGlisse = Date.now(); if (cible) o.deposer(cible.dataset.statut); }
      }
      function fin() {
        clearTimeout(minuterie); cancelAnimationFrame(boucle);
        document.removeEventListener("pointermove", bouger); document.removeEventListener("pointerup", lacher); document.removeEventListener("pointercancel", fin);
        if (g) {
          g.fantome.remove(); li.classList.remove("glissee"); document.documentElement.classList.remove("en-glisse");
          if (g.cible) g.cible.classList.remove("survol");
        }
        g = S.glisse = null;
      }
      if (tactile) minuterie = setTimeout(function () { demarrer(x0, y0); }, 260);
      document.addEventListener("pointermove", bouger, { passive: false });
      document.addEventListener("pointerup", lacher);
      document.addEventListener("pointercancel", fin);
    });
  }
  // Pendant un glisser au doigt, le doigt déplace la carte et non la page.
  document.addEventListener("touchmove", function (e) { if (S.glisse) e.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", function (e) { if (S.glisse) e.preventDefault(); });
  function ajoutCarte(statut, opts) {
    var champ = el("input", { type: "text", placeholder: "+ Nouvelle tâche", "aria-label": "Nouvelle tâche · " + STATUTS[statut] });
    var choix = opts.choixProjet ? el("select", { class: "ajout-projet", "aria-label": "Projet" }, optionsActivites(S.dernierProjet || (S.activites[0] && S.activites[0].id))) : null;
    var f = el("form", { class: "ajout-carte" }, [champ, choix]);
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var titre = champ.value.trim(); if (!titre) return;
      var projet = choix ? (S.dernierProjet = choix.value) : opts.activite;
      creerTache({ titre: titre, activite_id: projet, statut: statut, priorite: "moyenne", echeance: null }).then(function () {
        var c = app.querySelector(".col-statut." + statut + " .ajout-carte input"); if (c) c.focus();
      });
      champ.value = "";
    });
    return f;
  }
  function tableauTaches(ts, opts) {
    return el("div", { class: "tableau-taches" }, COLONNES.map(function (c) {
      var cartes = trierTaches(ts.filter(function (t) { return t.statut === c[0]; }));
      if (c[0] === "fait") cartes.sort(function (x, y) { return String(y.fait_le || "").localeCompare(String(x.fait_le || "")); });
      var col = el("section", { class: "col-statut " + c[0], "data-statut": c[0], "aria-label": c[1] }, [
        el("header", {}, [el("span", { class: "statut-pastille " + c[0], text: c[1] }), el("span", { class: "colonne-nb", text: String(cartes.length) })]),
        el("ul", { class: "colonne-cartes" }, cartes.map(function (t) { return carteTache(t, opts); })),
        c[0] !== "fait" ? ajoutCarte(c[0], opts) : null
      ]);
      return col;
    }));
  }
  function listeNotion(ts, opts) {
    var iso = isoJour(new Date());
    var lignes = trierTaches(ts.slice()).map(function (t) {
      if (S.edition === t.id) return el("tr", { class: "ligne-edition" }, [el("td", { colspan: opts.projet ? 5 : 4 }, [el("ul", { class: "taches" }, [formTache(t)])])]);
      return el("tr", { class: "ligne-tache" + (t.statut === "fait" ? " faite" : "") }, [
        el("td", { class: "td-titre" }, [caseTache(t), el("button", { type: "button", class: "lien-titre", text: t.titre, title: "Ouvrir", onclick: function () { S.edition = t.id; dessiner(); } })]),
        opts.projet ? el("td", {}, [pastilleProjet(t.activite_id)]) : null,
        el("td", {}, [el("input", { type: "date", class: "cellule" + (t.statut !== "fait" && t.echeance && t.echeance < iso ? " retard" : ""), value: t.echeance || "", "aria-label": "Échéance",
          onchange: function (ev) { majTache(t, { echeance: ev.target.value || null }); } })]),
        el("td", {}, [el("select", { class: "cellule prio " + t.priorite, "aria-label": "Priorité", onchange: function (ev) { majTache(t, { priorite: ev.target.value }); } },
          [["haute", "Haute"], ["moyenne", "Normale"], ["basse", "Basse"]].map(function (p) { return el("option", { value: p[0], selected: p[0] === t.priorite, text: p[1] }); }))]),
        el("td", {}, [el("select", { class: "cellule statut-pastille " + t.statut, "aria-label": "Statut", onchange: function (ev) { changerStatut(t, ev.target.value); } },
          Object.keys(STATUTS).map(function (k) { return el("option", { value: k, selected: k === t.statut, text: STATUTS[k] }); }))])
      ]);
    });
    return el("div", { class: "liste-notion" }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Tâche" }), opts.projet ? el("th", { text: "Projet" }) : null, el("th", { text: "Échéance" }), el("th", { text: "Priorité" }), el("th", { text: "Statut" })])]),
      el("tbody", {}, lignes.length ? lignes : [el("tr", {}, [el("td", { class: "vide", colspan: 5, text: "Aucune tâche." })])])
    ])]);
  }
  var ICONES_VUE = {
    tableau: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="3.5" height="11" rx="1"/><rect x="6.25" y="2.5" width="3.5" height="7" rx="1"/><rect x="11" y="2.5" width="3.5" height="9" rx="1"/></svg>',
    liste: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg>'
  };
  function commutateurVue(cle, vue) {
    return el("div", { class: "vues", role: "tablist", "aria-label": "Affichage des tâches" }, [["tableau", "Tableau"], ["liste", "Liste"]].map(function (v) {
      var b = el("button", { type: "button", role: "tab", "aria-selected": v[0] === vue ? "true" : "false", onclick: function () {
        if (v[0] === vue) return;
        ecrirePref(cle, v[0]); S.edition = null; avecTransition(dessiner, "jour");
      } }, [v[1]]);
      b.insertAdjacentHTML("afterbegin", ICONES_VUE[v[0]]);
      return b;
    }));
  }

  // ---------- Frise horizontale de la journée ----------
  function frise(jour, filtre) {
    var p = planJour(jour);
    var rdvs = p.horaires.filter(function (x) { return !filtre || x.activite === filtre; }).sort(function (a, b) { return a.s - b.s || b.e - a.e; });
    var blocs = p.blocs.filter(function (x) { return !filtre || x.activite === filtre; });
    var tous = rdvs.concat(blocs);
    var h0 = Math.min(7, Math.floor(Math.min.apply(null, tous.map(function (x) { return x.s; }).concat([24])))),
        h1 = Math.max(20, Math.ceil(Math.max.apply(null, tous.map(function (x) { return x.e; }).concat([0]))));
    var pct = function (h) { return ((h - h0) / (h1 - h0) * 100) + "%"; };
    var larg = function (a, b) { return "calc(" + ((b - a) / (h1 - h0) * 100) + "% - 3px)"; };

    var pistes = [];
    rdvs.forEach(function (x) {
      var i = pistes.findIndex(function (fin) { return fin <= x.s + 1e-6; });
      if (i < 0) { i = pistes.length; pistes.push(0); }
      pistes[i] = x.e; x.piste = i;
    });
    var nbPistes = Math.max(1, pistes.length);

    var regle = el("div", { class: "regle" });
    for (var h = h0; h <= h1; h++) regle.appendChild(el("span", { style: "left:" + pct(h), text: h + "h" }));

    var prevu = el("div", { class: "piste-prevue" }, blocs.map(function (b) {
      return el("div", { class: "prevu", style: "left:" + pct(b.s) + ";width:" + larg(b.s, b.e) + ";--c:" + couleur(b.activite), title: b.libelle + " · " + hTexte(b.s) + "–" + hTexte(b.e) },
        [el("span", { text: b.libelle })]);
    }));

    var maintenant = new Date();
    var zone = el("div", { class: "pistes", style: "--n:" + nbPistes }, rdvs.map(function (x) {
      var e = x.ev, d = new Date(e.debut), f = new Date(e.fin);
      var etat = f < maintenant ? " passe" : (d <= maintenant ? " en-cours" : "");
      return el("button", {
        type: "button", class: "rdv" + etat, style: "left:" + pct(x.s) + ";width:" + larg(x.s, x.e) + ";top:calc(" + x.piste + " * var(--h-piste));--c:" + couleur(x.activite),
        title: (e.titre || "") + "\n" + hm(d) + "–" + hm(f) + " · " + nomActivite(x.activite) + (e.lieu ? "\n" + e.lieu : "") + "\nCliquer pour changer de projet",
        onclick: function () { reclasser(e); }
      }, [el("b", { text: e.titre || "(sans titre)" }), el("span", { text: hm(d) + " · " + nomActivite(x.activite) })]);
    }));

    var cadre = el("div", { class: "frise", id: filtre ? null : "frise" }, [regle, prevu, zone]);
    for (var g = h0; g <= h1; g++) cadre.appendChild(el("i", { class: "graduation", style: "left:" + pct(g) }));
    if (memeJour(jour, maintenant)) {
      var n = hDec(maintenant);
      if (n >= h0 && n <= h1) cadre.appendChild(el("div", { class: "curseur", id: filtre ? null : "curseur", style: "left:" + pct(n), "data-h0": h0, "data-h1": h1 }, [el("span", { text: hm(maintenant) })]));
    }
    var journee = p.journee.filter(function (e) { return !filtre || actEv(e) === filtre; }).map(function (e) {
      return el("button", { type: "button", class: "journee", style: "--c:" + couleur(actEv(e)), onclick: function () { reclasser(e); } }, [el("i"), e.titre || "(sans titre)"]);
    });
    return el("div", { class: "frise-cadre" }, [journee.length ? el("div", { class: "journees" }, journee) : null,
      el("div", { class: "frise-defile" }, [cadre]),
      !rdvs.length && !blocs.length ? el("p", { class: "vide centre", text: "Aucun rendez-vous ce jour-là." }) : null]);
  }
  function reclasser(e) { ouvrirRdv(e); }

  // ---------- Accueil ----------
  function phraseDuMoment() {
    var n = new Date(), p = planJour(n), hN = hDec(n);
    var courant = p.horaires.filter(function (x) { return new Date(x.ev.debut) <= n && n < new Date(x.ev.fin); })[0];
    var bloc = !courant && p.blocs.filter(function (b) { return b.s <= hN && hN < b.e; })[0];
    var suivant = S.evenements.filter(rdvAMoi).filter(function (e) { return !e.journee && new Date(e.debut) > n; })[0];
    var morceaux = [];
    var mot = function (texte, act) { return el("em", { style: "--c:" + couleur(act), text: texte }); };
    if (courant) morceaux.push("En ce moment, ", mot(courant.ev.titre || "un rendez-vous", courant.activite), ", encore " + duree(new Date(courant.ev.fin) - n) + ". ");
    else if (bloc) morceaux.push("Créneau prévu : ", mot(bloc.libelle, bloc.activite), " jusqu'à " + hTexte(bloc.e) + ". ");
    else morceaux.push("Rien de prévu en ce moment. ");
    if (suivant) {
      var d = new Date(suivant.debut);
      morceaux.push("Ensuite, ", mot(suivant.titre || "un rendez-vous", actEv(suivant)),
        memeJour(d, n) ? " à " + hm(d) + (d - n < 3 * 3600000 ? ", dans " + duree(d - n) : "") + "." : " " + quand(d) + " à " + hm(d) + ".");
    } else morceaux.push("Plus aucun rendez-vous à venir.");
    return el("p", { class: "phrase", id: "phrase" }, morceaux);
  }
  function hero() {
    var n = new Date(), iso = isoJour(n), p = planJour(n);
    var reste = p.horaires.filter(function (x) { return new Date(x.ev.debut) > n; }).length;
    var aFaire = tachesDuJour(iso).filter(function (t) { return t.statut !== "fait"; }).length;
    var nbRel = relances(iso).length;
    var moment = n.getHours() < 12 ? "Bonjour" : n.getHours() < 18 ? "Bon après-midi" : "Bonsoir";
    return el("section", { class: "hero" }, [
      el("div", { class: "hero-gauche" }, [
        el("p", { class: "surtitre", text: moment + " Antonin · " + fmt(n, { weekday: "long", day: "numeric", month: "long" }) }),
        el("h1", { class: "heure", id: "grande-heure", text: hm(n) }),
        phraseDuMoment()
      ]),
      el("dl", { class: "hero-chiffres" }, [
        el("div", {}, [el("dt", { text: "Rendez-vous" }), el("dd", { text: String(reste) }), el("small", { text: "encore aujourd'hui" })]),
        el("div", {}, [el("dt", { text: "Tâches" }), el("dd", { text: String(aFaire) }), el("small", { text: "pour aujourd'hui" })]),
        el("div", {}, [el("dt", { text: "Relances" }), el("dd", { text: String(nbRel) }), el("small", { text: "clients à rappeler" })])
      ])
    ]);
  }
  function selecteurJours() {
    var l = lundi(S.jour);
    var jours = [];
    for (var i = 0; i < 7; i++) (function (d) {
      var p = planJour(d), acts = Array.from(new Set(p.horaires.map(function (x) { return x.activite; }).filter(Boolean))).slice(0, 4);
      jours.push(el("button", { type: "button", class: "jour" + (memeJour(d, S.jour) ? " choisi" : "") + (memeJour(d, new Date()) ? " auj" : ""), onclick: function () { changerJour(d); } }, [
        el("span", { text: fmt(d, { weekday: "short" }).replace(".", "") }), el("b", { text: String(d.getDate()) }),
        el("i", {}, acts.map(function (a) { return el("u", { style: "background:" + couleur(a) }); }))
      ]));
    })(ajouterJours(l, i));
    return el("div", { class: "jours" }, [
      el("button", { type: "button", class: "fleche", "aria-label": "Semaine précédente", text: "←", onclick: function () { changerJour(ajouterJours(S.jour, -7)); } })
    ].concat(jours, [el("button", { type: "button", class: "fleche", "aria-label": "Semaine suivante", text: "→", onclick: function () { changerJour(ajouterJours(S.jour, 7)); } })]));
  }
  function changerJour(d) {
    var avant = lundi(S.jour).getTime();
    S.jour = debutJour(d);
    if (lundi(S.jour).getTime() !== avant) chargerTout().then(function () { avecTransition(dessiner, "jour"); });
    else avecTransition(dessiner, "jour");
  }
  function colonneProjet(a, iso) {
    // Priorités de la colonne : tâches du jour, puis retards, puis tâches des 7 prochains jours (5 au plus).
    var duJour = trierTaches(tachesDuJour(iso, a.id));
    var retard = trierTaches(tachesEnRetard(iso, a.id));
    var semaine = isoJour(ajouterJours(new Date(iso), 7));
    var bientot = trierTaches(S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait" && t.echeance > iso && t.echeance <= semaine; }));
    var priorites = duJour.concat(retard, bientot);
    var reste = priorites.length - 5;
    var rel = relances(iso, a.id);
    var rdv = prochainRdv(a.id);
    var k = kpisProjet(a)[0];
    var heures = heuresSemaine()[a.id] || 0;
    return el("article", { class: "colonne", style: "--c:" + a.couleur }, [
      el("a", { class: "colonne-tete", href: "#" + a.id }, [
        el("span", { class: "numero", text: String(S.activites.indexOf(a) + 1).padStart(2, "0") }),
        el("h3", { text: a.nom }),
        el("span", { class: "ouvrir", text: "Ouvrir →" })
      ]),
      el("div", { class: "bloc" }, [
        el("p", { class: "etiquette", text: "Prochain rendez-vous" }),
        rdv ? el("p", { class: "rdv-texte" }, [el("b", { text: rdv.titre || "(sans titre)" }),
          el("span", { text: new Date(rdv.debut) <= new Date() ? "en cours, jusqu'à " + hm(new Date(rdv.fin))
            : (memeJour(new Date(rdv.debut), new Date()) ? "aujourd'hui" : quand(new Date(rdv.debut))) + " à " + hm(new Date(rdv.debut)) })])
          : el("p", { class: "vide", text: "Aucun dans les 60 jours." })
      ]),
      el("div", { class: "bloc" }, [
        el("p", { class: "etiquette", text: "À faire" + (retard.length ? " · " + retard.length + " en retard" : "") }),
        listeTaches(priorites.slice(0, 5), {}, "Rien d'urgent cette semaine."),
        reste > 0 ? el("a", { class: "retards-lien", href: "#" + a.id + "/taches", text: "et " + reste + " autre" + (reste > 1 ? "s" : "") + " →" }) : null,
        champAjout(a.id, new Date(iso), "+ Tâche pour aujourd'hui")
      ]),
      rel.length ? el("div", { class: "bloc" }, [
        el("p", { class: "etiquette", text: "À relancer" }),
        el("ul", { class: "relances" }, rel.slice(0, 4).map(function (c) {
          return el("li", {}, [el("a", { href: "#" + a.id + "/clients", onclick: function () { S.ouvert = c.id; } }, [el("b", { text: c.nom }), el("span", { text: c.prochaine_action || quand(lireJour(c.prochaine_action_le)) })])]);
        }).concat(rel.length > 4 ? [el("li", { class: "vide", text: "et " + (rel.length - 4) + " autres" })] : []))
      ]) : null,
      el("div", { class: "pied-colonne" }, [
        k ? el("div", { class: "chiffre" }, [el("span", { text: k.label }), el("b", { text: nombre(k.valeur, k.unite) })]) : null,
        reglages(a).factures ? (function () {
          var rf = resumeFactures(facturesDe(a));
          return el("div", { class: "chiffre" + (rf.nbRetard ? " alerte" : "") }, [el("span", { text: rf.nbRetard ? "À encaisser · " + rf.nbRetard + " en retard" : "À encaisser" }), el("b", { text: fmtN.format(Math.round(rf.attente)) + " €" })]);
        })() : null,
        el("div", { class: "chiffre" }, [el("span", { text: "Cette semaine" }), el("b", { text: fmtN.format(Math.round(heures * 2) / 2) + " h" + (a.cible_heures ? " / " + fmtN.format(+a.cible_heures) : "") })])
      ])
    ]);
  }
  // ---------- Aujourd'hui : calendrier du jour (vue verticale, en direct) ----------
  var H_HEURE = 60; // pixels par heure
  function calendrierJour(jour) {
    var p = planJour(jour), maintenant = new Date(), estAuj = memeJour(jour, maintenant);
    var rdvs = p.horaires.slice().sort(function (a, b) { return a.s - b.s || b.e - a.e; });
    var tous = rdvs.concat(p.blocs);
    var h0 = Math.min(7, Math.floor(Math.min.apply(null, tous.map(function (x) { return x.s; }).concat([24])))),
        h1 = Math.max(21, Math.ceil(Math.max.apply(null, tous.map(function (x) { return x.e; }).concat([0]))));
    var y = function (h) { return (h - h0) * H_HEURE; };
    var cal = el("div", { class: "cal", style: "height:" + y(h1) + "px", "data-h0": h0,
      title: "Cliquer sur un créneau libre pour ajouter un rendez-vous",
      onclick: function (ev) {
        if (ev.target !== cal && !ev.target.classList.contains("cal-ligne")) return;
        var r = cal.getBoundingClientRect(), h = h0 + (ev.clientY - r.top) / H_HEURE;
        var d = new Date(jour); d.setHours(Math.floor(h), Math.floor((h % 1) * 2) * 30, 0, 0);
        ouvrirRdv(null, d);
      } });
    for (var h = h0; h <= h1; h++) {
      cal.appendChild(el("div", { class: "cal-ligne", style: "top:" + y(h) + "px" }, [el("span", { text: pad(h) + ":00" })]));
      if (h < h1) cal.appendChild(el("div", { class: "cal-ligne demi", style: "top:" + y(h + 0.5) + "px" }));
    }
    p.blocs.forEach(function (b) {
      cal.appendChild(el("div", { class: "cal-prevu", style: "top:" + y(b.s) + "px;height:" + Math.max(16, y(b.e) - y(b.s) - 2) + "px;--c:" + couleur(b.activite) },
        [el("span", { text: b.libelle + (b.activite ? " · " + nomActivite(b.activite) : "") })]));
    });
    // Rendez-vous qui se chevauchent : côte à côte.
    var groupes = [], g = null;
    rdvs.forEach(function (x) { if (!g || x.s >= g.fin) { g = { items: [], fin: x.e }; groupes.push(g); } g.items.push(x); g.fin = Math.max(g.fin, x.e); });
    groupes.forEach(function (gr) {
      var cols = [];
      gr.items.forEach(function (x) {
        var c = cols.findIndex(function (fin) { return fin <= x.s + 1e-6; });
        if (c < 0) { c = cols.length; cols.push(0); }
        cols[c] = x.e; x.col = c;
      });
      gr.items.forEach(function (x) {
        var e = x.ev, d = new Date(e.debut), f = new Date(e.fin), n = cols.length, haut = Math.max(24, y(x.e) - y(x.s) - 3);
        var etat = f < maintenant ? " passe" : d <= maintenant ? " en-cours" : "";
        cal.appendChild(el("button", {
          type: "button", class: "cal-rdv" + etat + (haut < 40 ? " court" : ""),
          style: "top:" + y(x.s) + "px;height:" + haut + "px;left:calc(64px + (100% - 72px) * " + x.col / n + ");width:calc((100% - 72px) / " + n + " - 4px);--c:" + couleur(x.activite),
          title: (e.titre || "") + "\n" + hm(d) + "–" + hm(f) + " · " + nomActivite(x.activite) + (e.lieu ? "\n" + e.lieu : ""),
          onclick: function () { ouvrirRdv(e); }
        }, [el("b", { text: e.titre || "(sans titre)" }), el("span", { text: hm(d) + " – " + hm(f) + (e.lieu ? " · " + e.lieu.split("\n")[0] : "") })]));
      });
    });
    if (estAuj) {
      var n = hDec(maintenant);
      if (n >= h0 && n <= h1) cal.appendChild(el("div", { class: "cal-maintenant", id: "cal-maintenant", style: "top:" + y(n) + "px" }, [el("span", { text: hm(maintenant) })]));
    }
    var journee = p.journee.map(function (e) {
      return el("button", { type: "button", class: "journee", style: "--c:" + couleur(actEv(e)), onclick: function () { ouvrirRdv(e); } }, [el("i"), e.titre || "(sans titre)"]);
    });
    var vide = !rdvs.length && !p.journee.length;
    return el("div", { class: "cal-cadre" }, [
      journee.length ? el("div", { class: "journees" }, journee) : null,
      el("div", { class: "cal-defile", id: "cal-defile" }, [cal]),
      vide ? el("p", { class: "vide cal-vide", text: S.agendas.length ? "Aucun rendez-vous ce jour-là. Cliquez dans le calendrier pour en ajouter un." : "Aucun agenda connecté : allez dans Agendas pour relier Google ou Outlook." }) : null
    ]);
  }

  // Ce qui se passe maintenant et juste après (mis à jour toutes les 20 s).
  function blocMaintenant() {
    var n = new Date(), p = planJour(n), hN = hDec(n);
    var courant = p.horaires.filter(function (x) { return new Date(x.ev.debut) <= n && n < new Date(x.ev.fin); })[0];
    var bloc = !courant && p.blocs.filter(function (b) { return b.s <= hN && hN < b.e; })[0];
    var suivant = S.evenements.filter(rdvAMoi).filter(function (e) { return !e.journee && new Date(e.debut) > n; })[0];
    var lignes = [];
    if (courant) lignes.push(el("div", { class: "moment actuel", style: "--c:" + couleur(courant.activite) }, [
      el("span", { class: "etiquette", text: "En cours · encore " + duree(new Date(courant.ev.fin) - n) }),
      el("button", { type: "button", onclick: function () { ouvrirRdv(courant.ev); } }, [courant.ev.titre || "(sans titre)"]),
      el("small", { text: nomActivite(courant.activite) + " · jusqu'à " + hm(new Date(courant.ev.fin)) }),
      visioDe(courant.ev) ? el("a", { class: "rejoindre", href: visioDe(courant.ev), target: "_blank", rel: "noopener", text: "Rejoindre " + nomVisio(visioDe(courant.ev)) + " ↗" }) : null]));
    else if (bloc) lignes.push(el("div", { class: "moment moment-prevu", style: "--c:" + couleur(bloc.activite) }, [
      el("span", { class: "etiquette", text: "Créneau prévu · jusqu'à " + hTexte(bloc.e) }), el("b", { text: bloc.libelle }),
      el("small", { text: bloc.activite ? nomActivite(bloc.activite) : "Semaine type" })]));
    else lignes.push(el("div", { class: "moment libre" }, [el("span", { class: "etiquette", text: "Maintenant" }), el("b", { text: "Créneau libre" })]));
    if (suivant) {
      var d = new Date(suivant.debut), dans = d - n;
      lignes.push(el("div", { class: "moment suivant" + (dans < 15 * 60000 ? " imminent" : ""), style: "--c:" + couleur(actEv(suivant)) }, [
        el("span", { class: "etiquette", text: memeJour(d, n) ? "Ensuite · dans " + duree(dans) : "Prochain rendez-vous · " + quand(d) }),
        el("button", { type: "button", onclick: function () { ouvrirRdv(suivant); } }, [suivant.titre || "(sans titre)"]),
        el("small", { text: hm(d) + " · " + nomActivite(actEv(suivant)) + (visioDe(suivant) ? " · " + nomVisio(visioDe(suivant)) : suivant.lieu ? " · " + suivant.lieu.split("\n")[0] : "") }),
        visioDe(suivant) && dans < 30 * 60000 ? el("a", { class: "rejoindre", href: visioDe(suivant), target: "_blank", rel: "noopener", text: "Rejoindre " + nomVisio(visioDe(suivant)) + " ↗" }) : null]));
    }
    return el("div", { class: "moments", id: "bloc-maintenant" }, lignes);
  }

  function panneauAFaire(iso) {
    var duJour = trierTaches(tachesDuJour(iso));
    var retard = trierTaches(tachesEnRetard(iso));
    var rel = relances(iso);
    var facts = S.factures.filter(factureEnRetard);
    var ouvertes = duJour.filter(function (t) { return t.statut !== "fait"; }).length;
    var parties = [
      el("div", { class: "panneau-tete" }, [el("h2", { text: "À faire" }),
        el("span", { class: "compte", text: ouvertes ? ouvertes + " aujourd'hui" : duJour.length ? "tout est fait" : "rien de daté" })]),
      champAjout(S.route || "perso", new Date(iso), "Ajouter une tâche pour aujourd'hui…"),
      listeTaches(duJour, { projet: true, date: false }, "Aucune tâche datée d'aujourd'hui.")
    ];
    if (retard.length) parties.push(el("details", { class: "groupe", open: S.voirRetards }, [
      el("summary", { onclick: function (ev) { ev.preventDefault(); S.voirRetards = !S.voirRetards; dessiner(); } }, [
        el("span", { class: "pastille-compte retard", text: String(retard.length) }), "En retard", el("small", { text: "à faire en premier ou à reporter" })]),
      listeTaches(retard, { projet: true }, "")]));
    if (rel.length) parties.push(el("div", { class: "groupe" }, [
      el("p", { class: "groupe-titre" }, [el("span", { class: "pastille-compte", text: String(rel.length) }), "À relancer"]),
      el("ul", { class: "relances" }, rel.slice(0, 8).map(function (c) {
        var j = joursDepuis(lireJour(c.prochaine_action_le));
        return el("li", { style: "--c:" + couleur(c.activite_id) }, [el("a", { href: "#" + c.activite_id + "/clients", onclick: function () { S.ouvert = c.id; } }, [
          el("i"), el("b", { text: c.nom }), el("span", { text: (c.prochaine_action || "Relancer") }), el("em", { class: j < 0 ? "retard" : "", text: quand(lireJour(c.prochaine_action_le)) })])]);
      }))]));
    if (facts.length) parties.push(el("div", { class: "groupe" }, [
      el("p", { class: "groupe-titre" }, [el("span", { class: "pastille-compte retard", text: String(facts.length) }), "Factures en retard"]),
      el("ul", { class: "relances" }, facts.map(function (fa) {
        return el("li", { style: "--c:" + couleur(fa.activite_id) }, [el("a", { href: "#" + fa.activite_id + "/factures", onclick: function () { S.factureOuverte = fa.id; } }, [
          el("i"), el("b", { text: (fa.numero ? "N° " + fa.numero + " · " : "") + fmtN.format(Math.round(ttc(fa))) + " €" }), el("span", { text: fa.destinataire || nomActivite(fa.activite_id) }),
          el("em", { class: "retard", text: "+" + (-joursDepuis(lireJour(fa.echeance))) + " j" })])]);
      }))]));
    return el("section", { class: "panneau a-faire" }, parties);
  }

  function carteProjet(a, iso) {
    var ouvertes = S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait"; });
    var retard = tachesEnRetard(iso, a.id).length, rdv = prochainRdv(a.id), k = kpisProjet(a)[0];
    return el("a", { class: "carte-projet", href: "#" + a.id, style: "--c:" + a.couleur }, [
      el("div", { class: "carte-tete" }, [el("i"), el("b", { text: a.nom }), el("kbd", { text: String(S.activites.indexOf(a) + 1) })]),
      el("p", { class: "carte-rdv", text: rdv ? (memeJour(new Date(rdv.debut), new Date()) ? hm(new Date(rdv.debut)) : quand(new Date(rdv.debut))) + " · " + (rdv.titre || "rendez-vous") : "Aucun rendez-vous prévu" }),
      el("div", { class: "carte-chiffres" }, [
        el("span", {}, [el("b", { text: String(ouvertes.length) }), " tâches", retard ? el("em", { text: " · " + retard + " en retard" }) : null]),
        k ? el("span", {}, [el("b", { text: nombre(k.valeur, k.unite) }), " " + k.label.toLowerCase()]) : null
      ])
    ]);
  }

  // ---------- Victor : le point du matin (briefing préparé par la routine du Mac, tâches proposées à partir des mails) ----------
  function pastilleProjetSiConnu(id) { return id && activite(id) ? pastilleProjet(id) : null; }
  function traiterProposition(p, accepter, projet) {
    S.propositions = S.propositions.filter(function (x) { return x.id !== p.id; });
    var fin = db.from("propositions").update({ statut: accepter ? "acceptee" : "ecartee", traitee_le: new Date().toISOString() }).eq("id", p.id).then(verifier);
    if (accepter) {
      var source = p.source && (p.source.de || p.source.objet) ? "Mail de " + (p.source.de || "?") + (p.source.objet ? " : « " + p.source.objet + " »" : "") : null;
      creerTache({ titre: p.titre, activite_id: projet, echeance: p.echeance, priorite: p.priorite || "moyenne", notes: [p.notes, source].filter(Boolean).join(" · ") || null });
    } else { avecTransition(dessiner, "carte"); signaler("Écartée : " + p.titre); }
    return fin;
  }
  function carteProposition(p) {
    var choix = el("select", { class: "proposition-projet", "aria-label": "Projet" }, optionsActivites(p.activite_id || (S.activites[0] && S.activites[0].id)));
    var src = p.source || {};
    return el("li", { class: "proposition", style: "--vt:p-" + p.id }, [
      el("div", { class: "proposition-texte" }, [
        el("b", { text: p.titre }),
        el("small", { text: [src.boite, src.de, src.objet ? "« " + src.objet + " »" : null].filter(Boolean).join(" · ") }),
        p.notes ? el("p", { text: p.notes }) : null
      ]),
      el("div", { class: "proposition-actions" }, [
        choix,
        p.echeance ? el("span", { class: "carte-date", text: quand(lireJour(p.echeance)) }) : null,
        el("button", { type: "button", class: "btn-plein petit", text: "Ajouter", onclick: function () { traiterProposition(p, true, choix.value); } }),
        el("button", { type: "button", class: "btn-texte", text: "Écarter", onclick: function () { traiterProposition(p, false); } })
      ])
    ]);
  }
  // Emploi du temps en direct (agenda du jour, sans doublon ni séjour de plusieurs jours) : jamais en retard sur l'agenda
  function planningDuJour() {
    var d0 = debutJour(new Date()), d1 = ajouterJours(d0, 1), maintenant = Date.now();
    return S.evenements.filter(rdvAMoi).filter(function (e) {
      var deb = new Date(e.debut), fin = new Date(e.fin);
      return fin > d0 && deb < d1 && !e.journee && fin - deb < 10 * 3600e3;
    }).map(function (e) {
      return { debut: hm(new Date(e.debut)), fin: hm(new Date(e.fin)), titre: e.titre, activite_id: actEv(e),
        type: /orias/i.test(e.titre || "") ? "orias" : /^Créneau /.test(e.titre || "") ? "creneau" : "rdv", passe: new Date(e.fin) < maintenant };
    });
  }
  // Boîtes du point de Victor : projet (couleur) et adresse, pour ouvrir un mail sans référence enregistrée
  var BOITES = {
    gmail: { email: "arouzier@gmail.com", projet: "perso", web: "gmail" },
    camp: { email: "camprouziermarechal@gmail.com", projet: "camp-rouzier-marechal", web: "gmail" },
    palomano: { email: "lille@palomano.com", projet: "palomano", web: "outlook" },
    evoa: { email: "a.rouzier@evoa-courtage.fr", projet: "evoa-courtage", web: "outlook" },
    harnes: { email: "antonin.rouzier@harnes-volleyball.fr", projet: "harnes-volley", web: "ionos" }
  };
  function boiteDe(m) {
    var k = String(m.boite || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s/)[0];
    return BOITES[k] || { email: m.ref ? m.ref.boite : "", projet: null, web: m.ref && /^gmail:/.test(m.ref.id) ? "gmail" : "outlook" };
  }
  function nomSeul(de) { var x = String(de || "").replace(/<[^>]*>/g, "").replace(/"/g, "").trim(); return x || String(de || "").replace(/[<>]/g, ""); }
  function lienBoite(m) {
    var b = boiteDe(m);
    if (b.web === "gmail") return "https://mail.google.com/mail/u/" + encodeURIComponent(b.email) + "/#search/" + encodeURIComponent('subject:"' + (m.objet || "") + '"');
    return b.web === "ionos" ? "https://mail.ionos.fr/" : "https://outlook.office.com/mail/";
  }
  function nomWeb(m) { var w = boiteDe(m).web; return w === "gmail" ? "Gmail" : w === "ionos" ? "la messagerie IONOS" : "Outlook"; }

  // Demandes faites à Victor (Wispr Flow, téléphone, barre du cockpit) depuis 24 h, avec ce qu'il a fait.
  // Une demande à l'agent (« assistant ») cache les actions qu'il a lui-même confiées à l'agent des dictées dans la foulée.
  function demandesVictor() {
    var ds = (S.dictees || []).filter(function (d) { return Date.now() - new Date(d.cree_le) < 864e5; });
    var agents = ds.filter(function (d) { return /^assistant/.test(d.action); });
    return ds.filter(function (d) {
      if (/^assistant/.test(d.action)) return true;
      var t = new Date(d.cree_le).getTime();
      return !agents.some(function (a) { return Math.abs(new Date(a.cree_le).getTime() - t) < 150000; });
    }).map(function (d) {
      var tache = (S.taches || []).filter(function (x) { return x.id === d.tache_id; })[0];
      return { cree_le: d.cree_le, phrase: d.phrase, resultat: (d.resultat || "").replace(/\s*\[[^\]]*\]\s*$/, ""),
        tache_id: d.tache_id || (agents.indexOf(d) >= 0 ? null : null), evenement_id: d.evenement_id,
        source: d.action === "assistant-wispr" ? "Wispr Flow" : d.action === "assistant" ? "Cockpit" : "Téléphone", tache: tache };
    }).map(function (x) {
      // une demande à l'agent : on rattache la tâche créée par l'action qu'il a lancée juste après
      if (!x.tache_id && /^(Wispr|Cockpit)/.test(x.source)) {
        var lie = ds.filter(function (d) { return !/^assistant/.test(d.action) && d.tache_id && Math.abs(new Date(d.cree_le) - new Date(x.cree_le)) < 150000; })[0];
        if (lie) x.tache_id = lie.tache_id;
      }
      return x;
    });
  }
  function blocVictor() {
    var b = S.briefing, props = S.propositions || [];
    var tete = el("header", { class: "victor-tete" }, [
      el("span", { class: "victor-avatar", "aria-hidden": "true", text: "V" }),
      el("div", {}, [el("h2", { text: "Le point de Victor" }),
        el("p", { text: b ? "Préparé à " + hm(new Date(b.mise_a_jour)) + (b.orias_minutes ? " · " + Math.round(b.orias_minutes / 6) / 10 + " h d'ORIAS dans l'agenda" : "") : "Victor passe chaque matin à 6 h 30 : il lit vos mails et organise la journée entre les rendez-vous (ORIAS, Evoa, Harnes, Palomano)." })])
    ]);
    var parties = [tete];
    if (b) {
      if (b.resume) parties.push(el("p", { class: "victor-resume", text: b.resume }));
      // Emploi du temps : une frise d'une ligne (le calendrier détaillé est juste en dessous)
      var planning = planningDuJour(), maintenant = Date.now();
      if (planning.length) parties.push(el("ol", { class: "victor-frise", "aria-label": "Emploi du temps" }, planning.map(function (x) {
        return el("li", { class: (x.type === "orias" ? "orias" : x.type === "creneau" ? "creneau" : "") + (x.passe ? " passe" : ""), style: "--c:" + couleur(x.activite_id) }, [
          el("time", { text: x.debut }), el("span", { text: x.type === "creneau" ? x.titre.replace(/^Créneau /, "") : x.titre || "(sans titre)" })]);
      })));
      var colonnes = [];
      if ((b.priorites || []).length) colonnes.push(el("div", { class: "victor-col priorites" }, [
        el("h3", {}, ["À faire aujourd'hui", el("span", { class: "nb", text: String(b.priorites.length) })]),
        el("ol", { class: "victor-priorites" }, b.priorites.map(function (x, i) {
          return el("li", { style: "--c:" + couleur(x.activite_id) }, [
            el("span", { class: "rang", text: String(i + 1).padStart(2, "0") }),
            el("div", {}, [el("b", { text: x.titre }),
              el("p", {}, [x.activite_id && activite(x.activite_id) ? el("span", { class: "projet", text: nomActivite(x.activite_id) }) : null, x.pourquoi ? el("span", { text: x.pourquoi }) : null])])
          ]);
        }))]));
      var mails = b.mails || [];
      if (mails.length) {
        var visibles = S.mailsTous ? mails : mails.slice(0, 6);
        colonnes.push(el("div", { class: "victor-col mails" }, [
          el("h3", {}, ["Mails à traiter", el("span", { class: "nb", text: String(mails.length) })]),
          el("ul", { class: "victor-mails" }, visibles.map(function (m, i) {
            var bx = boiteDe(m);
            return el("li", {}, [el("button", { type: "button", class: "mail-ligne", style: "--c:" + couleur(bx.projet), title: "Lire le mail",
              onclick: function () { ouvrirMail(i, mails); } }, [
              el("span", { class: "mail-de" }, [el("i", { "aria-hidden": "true" }), el("span", { text: m.boite || "" }), el("span", { class: "qui", text: nomSeul(m.de) })]),
              el("b", { text: m.objet || "(sans objet)" }),
              m.action || m.resume ? el("span", { class: "mail-action", text: m.action || m.resume }) : null,
              el("span", { class: "mail-fleche", "aria-hidden": "true", text: "→" })
            ])]);
          })),
          mails.length > 6 ? el("button", { type: "button", class: "btn-texte voir-plus", text: S.mailsTous ? "Réduire" : "Voir les " + (mails.length - 6) + " autres",
            onclick: function () { S.mailsTous = !S.mailsTous; dessiner(); } }) : null
        ]));
      }
      if (colonnes.length) parties.push(el("div", { class: "victor-grille" }, colonnes));
    }
    var demandes = demandesVictor();
    if (demandes.length) parties.push(el("div", { class: "victor-demandes" }, [
      el("h3", {}, ["Tes demandes à Victor", el("span", { class: "nb", text: String(demandes.length) })]),
      el("ul", {}, demandes.slice(0, S.demandesToutes ? 20 : 4).map(function (d) {
        var ok = !/^(Je n'ai|Ça n'a pas|Victor n'a pas|Clé refusée|Je n'ai rien|Le rendez-vous n'a pas|La réponse n'a pas)/.test(d.resultat || "");
        var lien = d.tache_id ? "#taches" : d.evenement_id ? "#" : /brouillon|Réponses/i.test(d.resultat || "") ? "#reponses" : null;
        return el("li", { class: ok ? "" : "echec" }, [
          el("span", { class: "demande-source", title: d.source, text: d.source === "Wispr Flow" ? "Wispr" : d.source === "Téléphone" ? "Tél." : "Cockpit" }),
          el("div", {}, [el("p", { class: "demande-phrase", text: "« " + d.phrase + " »" }), el("p", { class: "demande-resultat", text: d.resultat || "En cours…" })]),
          el("div", { class: "demande-fin" }, [el("time", { text: memeJour(new Date(d.cree_le), new Date()) ? hm(new Date(d.cree_le)) : "hier " + hm(new Date(d.cree_le)) }),
            lien ? el("a", { href: lien, class: "btn-texte", text: "Voir" }) : null])
        ]);
      })),
      demandes.length > 4 ? el("button", { type: "button", class: "btn-texte voir-plus", text: S.demandesToutes ? "Réduire" : "Voir les " + (demandes.length - 4) + " autres",
        onclick: function () { S.demandesToutes = !S.demandesToutes; dessiner(); } }) : null
    ]));
    if (props.length) parties.push(el("div", { class: "victor-propositions" }, [
      el("h3", { text: "Victor propose " + props.length + " tâche" + (props.length > 1 ? "s" : "") + " d'après vos mails" }),
      el("ul", {}, props.map(carteProposition))
    ]));
    return el("section", { class: "victor", "aria-label": "Le point de Victor" }, parties);
  }


  // ---------- Rechercher un mail, en direct : les résultats suivent la frappe ----------
  // 1. Tout de suite : les ~65 000 mails déjà triés par Victor (base, fonction chercher_tri, mots dans n'importe quel ordre).
  // 2. Après une courte pause : chaque boîte interrogée en direct (chercher-mails, mode rapide), résultats ajoutés dès qu'une répond.
  // 3. Quand on s'arrête (ou Entrée) : Victor comprend la demande et met le plus probable en tête.
  var R = { q: "", seq: 0, local: [], boites: {}, victor: null, minuteries: [] };
  function normeTexte(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim(); }
  function boitesARecherche() {
    var l = (S.comptes || []).filter(function (c) { return c.usage === "mail"; }).map(function (c) { return { email: c.email, cle: c.email }; });
    var noms = { "arouzier@gmail.com": "Gmail", "camprouziermarechal@gmail.com": "Camp", "a.rouzier@evoa-courtage.fr": "Evoa" };
    l.forEach(function (x) { x.nom = noms[x.email] || (/palomano/.test(x.email) ? "Palomano" : x.email.split("@")[0]); });
    l.push({ email: BOITES.harnes.email, nom: "Harnes", cle: BOITES.harnes.email });
    return l;
  }
  function lancerRecherche(q, tout) {
    q = String(q || "");
    R.minuteries.forEach(clearTimeout); R.minuteries = [];
    var seq = ++R.seq, nq = normeTexte(q);
    R.q = q;
    if (nq.length < 2) { R.local = []; R.localEtat = ""; R.boites = {}; R.victor = null; rendreRecherche(); return; }
    R.localEtat = "cherche";
    // 1. archives du tri, presque instantané
    R.minuteries.push(setTimeout(function () {
      db.rpc("chercher_tri", { q: q, n: 30 }).then(function (r) {
        if (seq !== R.seq) return;
        R.localEtat = r.error ? "erreur" : "ok";
        R.local = (r.data || []).map(function (x) {
          var bx = BOITES[String(x.boite).toLowerCase()] || {};
          return { boite: x.boite, de: x.de, objet: x.objet, date: x.recu_le, extrait: x.resume || "", resume: x.dossier && x.dossier !== "Réception" ? "Classé dans « " + x.dossier + " »" : "",
            ref: { boite: bx.email || "", id: x.message_id }, source: "archives" };
        });
        rendreRecherche();
      });
    }, tout ? 0 : 120));
    // 2. chaque boîte en direct, après une courte pause
    R.minuteries.push(setTimeout(function () {
      if (seq !== R.seq) return;
      R.boites = {};
      boitesARecherche().forEach(function (b) {
        R.boites[b.cle] = { nom: b.nom, etat: "cherche", res: [] };
        db.functions.invoke("chercher-mails", { body: { demande: q, rapide: true, boite: b.email } }).then(function (r) {
          if (seq !== R.seq) return;
          var d = r.data || {};
          R.boites[b.cle] = { nom: b.nom, etat: r.error || d.erreur ? "erreur" : "ok", res: (d.resultats || []).map(function (x) {
            return { boite: x.nom, de: x.de, objet: x.objet, date: x.date, extrait: x.extrait, resume: "", ref: { boite: x.boite, id: x.id }, source: "direct" };
          }) };
          rendreRecherche();
        });
      });
      rendreRecherche();
    }, tout ? 0 : 650));
    // 3. Victor, quand la frappe s'arrête (ou tout de suite avec Entrée)
    R.victor = null;
    R.minuteries.push(setTimeout(function () {
      if (seq !== R.seq || nq.length < 3) return;
      R.victor = { etat: "cherche" }; rendreRecherche();
      db.functions.invoke("chercher-mails", { body: { demande: q } }).then(function (r) {
        if (seq !== R.seq) return;
        var d = r.data || {};
        R.victor = { etat: r.error || d.erreur ? "erreur" : "ok", comprise: d.comprise, res: (d.resultats || []).map(function (x) {
          return { boite: x.nom, de: x.de, objet: x.objet, date: x.date, extrait: x.extrait, resume: x.raison || "", ref: { boite: x.boite, id: x.id }, source: "victor" };
        }) };
        rendreRecherche();
      });
    }, tout ? 0 : 1600));
    rendreRecherche();
  }
  function dateCourte(d) {
    var x = new Date(d), n = new Date();
    if (memeJour(x, n)) return hm(x);
    return fmt(x, x.getFullYear() === n.getFullYear() ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  }
  // Fusion : Victor d'abord (son ordre), puis le reste du plus récent au plus ancien ; un même mail n'apparaît qu'une fois
  function resultatsFusionnes() {
    var vus = {}, out = [];
    var cle = function (m) { return normeTexte(m.objet).slice(0, 80) + "|" + String(m.date || "").slice(0, 15); };
    var ajouter = function (m) { var k = cle(m); if (vus[k]) { if (m.resume && !vus[k].resume) vus[k].resume = m.resume; return; } vus[k] = m; out.push(m); };
    var victor = R.victor && R.victor.etat === "ok" ? R.victor.res : [];
    victor.forEach(ajouter);
    var reste = R.local.slice();
    Object.keys(R.boites).forEach(function (k) { reste = reste.concat(R.boites[k].res); });
    reste.sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); }).forEach(ajouter);
    return { liste: out.slice(0, 60), nbVictor: victor.length };
  }
  function rendreRecherche() {
    var zone = document.getElementById("recherche-resultats"), etat = document.getElementById("recherche-etat");
    if (!zone || !etat) return;
    var exemples = document.querySelector(".recherche-exemples"); if (exemples) exemples.hidden = normeTexte(R.q).length >= 2;
    var f = resultatsFusionnes(), liste = f.liste;
    etat.textContent = "";
    if (normeTexte(R.q).length >= 2) {
      etat.appendChild(el("span", { class: "puce-etat " + (R.localEtat || "cherche"), text: "Archives" + (R.localEtat === "ok" ? " · " + R.local.length : "") }));
      Object.keys(R.boites).forEach(function (k) {
        var b = R.boites[k];
        etat.appendChild(el("span", { class: "puce-etat " + b.etat, text: b.nom + (b.etat === "ok" ? " · " + b.res.length : b.etat === "erreur" ? " · indisponible" : "") }));
      });
      if (R.victor) etat.appendChild(el("span", { class: "puce-etat victor " + R.victor.etat, text: R.victor.etat === "cherche" ? "Victor classe…" : R.victor.etat === "ok" ? "Classé par Victor" : "Victor indisponible" }));
    }
    zone.textContent = "";
    if (normeTexte(R.q).length < 2) return;
    if (!liste.length) {
      var encours = Object.keys(R.boites).some(function (k) { return R.boites[k].etat === "cherche"; }) || (R.victor && R.victor.etat === "cherche");
      zone.appendChild(el("p", { class: "recherche-vide", text: encours ? "Je cherche dans tes boîtes…" : "Aucun mail ne correspond. Essaie un autre mot : le nom de l'expéditeur, un numéro, un mot de l'objet." }));
      return;
    }
    zone.appendChild(el("ol", { class: "recherche-resultats" }, liste.map(function (m, i) {
      var bx = boiteDe(m), premier = i === 0 && f.nbVictor > 0;
      return el("li", { class: premier ? "premier" : "" }, [el("button", { type: "button", class: "mail-ligne", style: "--c:" + couleur(bx.projet), onclick: function () { ouvrirMail(i, liste); } }, [
        premier ? el("span", { class: "recherche-badge", text: "Le plus probable" }) : null,
        el("span", { class: "mail-de" }, [el("i", { "aria-hidden": "true" }), el("span", { text: m.boite }), el("span", { class: "qui", text: nomSeul(m.de) }), el("time", { text: m.date ? dateCourte(m.date) : "" })]),
        el("b", { text: m.objet || "(sans objet)" }),
        m.extrait ? el("span", { class: "recherche-extrait", text: m.extrait }) : null,
        m.resume ? el("span", { class: "mail-action", text: m.resume }) : null,
        el("span", { class: "mail-fleche", "aria-hidden": "true", text: "→" })
      ])]);
    })));
  }
  function vueRecherche() {
    var f = document.createDocumentFragment();
    var champ = el("input", { type: "search", class: "recherche-champ", value: R.q, enterkeyhint: "search", autocomplete: "off", "aria-label": "Mail recherché",
      placeholder: "Un nom, un mot de l'objet, ou une phrase : « le devis du plombier cet été »" });
    champ.addEventListener("input", function () { lancerRecherche(champ.value); });
    f.appendChild(el("header", { class: "recherche-tete" }, [
      el("p", { class: "surtitre", text: "Toutes les boîtes · Gmail, Camp, Palomano, Harnes" }),
      el("h1", { text: "Rechercher un mail" }),
      el("p", { class: "recherche-aide", text: "Tape : les mails apparaissent aussitôt, puis ceux trouvés en direct dans chaque boîte. Quand tu t'arrêtes, Victor met le plus probable en tête." }),
      el("form", { class: "recherche-form", role: "search", onsubmit: function (ev) { ev.preventDefault(); lancerRecherche(champ.value, true); } }, [
        icone("chercher"), champ, el("button", { type: "submit", class: "btn-plein", text: "Chercher" })
      ]),
      el("div", { class: "recherche-etat", id: "recherche-etat", "aria-live": "polite" }),
      el("div", { class: "recherche-exemples" }, ["chaleur tournante", "Arnaud prévoyance", "facture Palo-Franchise", "le contrat signé avec Toyota, en pièce jointe"].map(function (t) {
        return el("button", { type: "button", class: "puce-exemple", text: t, onclick: function () { champ.value = t; lancerRecherche(t, true); } });
      }))
    ]));
    f.appendChild(el("div", { id: "recherche-resultats" }));
    setTimeout(function () { rendreRecherche(); if (document.activeElement === document.body) champ.focus(); }, 0);
    return el("div", { class: "page-recherche" }, [f]);
  }
  // ---------- Mails : une vraie messagerie pour toutes les boîtes (fonction messagerie) ----------
  // Gmail perso, Camp, Palomano (Outlook) et Harnes (IONOS) : dossiers, recherche, lecture mise en forme, pièces jointes,
  // répondre, répondre à tous, transférer, brouillons, déplacer, suivi, corbeille. Rien ne part sans clic sur Envoyer ;
  // rien n'est effacé définitivement (corbeille, récupérable).
  var B = { boite: lirePref("boite-filtre", "tout"), dossier: "", q: "", mails: [], suites: {}, etat: "", erreurs: {}, boites: [], dossiers: {},
    cle: 0, ouvert: null, cache: {}, imagesOk: {}, contexte: "", projet: null, coches: {}, filtre: "", dernier: null, glisse: null, deplies: {} };
  var BOITES_DEFAUT = [{ email: "arouzier@gmail.com", nom: "Gmail" }, { email: "camprouziermarechal@gmail.com", nom: "Camp" },
    { email: BOITES.palomano.email, nom: "Palomano" }, { email: BOITES.harnes.email, nom: "Harnes" }];
  var LARGE = matchMedia("(min-width: 1100px)");
  // Trois volets : la messagerie occupe toute la hauteur de la fenêtre sous l'en-tête
  function ajusterClient() {
    var c = document.querySelector(".client"); if (!c) return;
    if (!LARGE.matches) { c.style.height = ""; return; }
    c.style.height = Math.max(460, window.innerHeight - (c.getBoundingClientRect().top + window.scrollY) - 14) + "px";
  }
  window.addEventListener("resize", function () { ajusterClient(); });
  // Mails de chaque projet : sa boîte, et les dossiers « Projets/… » rangés dans Gmail et Camp (Harnes : dossier « Evoa »)
  var SOURCES_MAIL = {
    "palomano": [{ boite: BOITES.palomano.email }, { boite: BOITES.gmail.email, dossier: "Projets/Palomano" }],
    // Harnes : seulement la boîte du club (demande d'Antonin, 01/12/2026 : les dossiers Gmail et Camp prêtaient à confusion)
    "harnes-volley": [{ boite: BOITES.harnes.email }],
    "camp-rouzier-marechal": [{ boite: BOITES.camp.email }, { boite: BOITES.gmail.email, dossier: "Projets/Camp" }],
    "berkay": [{ boite: BOITES.gmail.email, dossier: "Projets/Berkay" }],
    "wealthy": [{ boite: BOITES.gmail.email, dossier: "Projets/Wealthy" }, { boite: BOITES.camp.email, dossier: "Projets/Wealthy" }],
    "perso": [{ boite: BOITES.gmail.email }]
  };
  // Membre invité : seulement ses propres boîtes, dans chacun de ses projets
  function sourcesMail(a) { return S.invite ? mesBoites().map(function (b) { return { boite: b.email }; }) : SOURCES_MAIL[a.id] || []; }
  // Nom distinct de nomSource (recrutement) : deux fonctions du même nom, la dernière remplaçait celle-ci et cassait les Mails des projets
  function nomSourceMail(x) { return x.dossier ? nomBoite(x.boite) + " › " + x.dossier.split("/").pop() : "Boîte " + nomBoite(x.boite); }
  function listeBoites() { return S.invite ? mesBoites() : B.boites.length ? B.boites : BOITES_DEFAUT; }
  function nomBoite(email) { return (listeBoites().filter(function (x) { return x.email === email; })[0] || { nom: email }).nom; }
  function couleurBoite(email) { return couleur(boiteDe({ boite: nomBoite(email), ref: { boite: email, id: "" } }).projet); }
  function appelMessagerie(corps) {
    return db.functions.invoke("messagerie", { body: corps }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data && r.data.erreur) throw new Error(r.data.erreur);
      return r.data;
    });
  }
  function versMail(x) {
    return { boite: x.nom, de: x.de, a: x.a, objet: x.objet, date: x.date, extrait: x.extrait, lu: x.lu, important: x.important, pieces: x.pieces,
      brouillon: x.brouillon, dossier: x.dossier, resume: "", source: "boite", ref: { boite: x.boite, id: x.id }, conversation: x.conversation || null };
  }
  function courriels(t) { return (String(t || "").match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || []).map(function (x) { return x.toLowerCase(); }); }
  function miennes() { return listeBoites().map(function (x) { return x.email.toLowerCase(); }); }
  function taille(n) { return n < 1024 ? n + " o" : n < 1048576 ? Math.round(n / 1024) + " Ko" : (n / 1048576).toFixed(1).replace(".", ",") + " Mo"; }

  // Dossiers de chaque boîte (non lus compris) ; le total des non lus des réceptions va dans le menu
  function chargerDossiers(email, force) {
    if (!force && B.dossiers[email]) return Promise.resolve(B.dossiers[email]);
    return appelMessagerie({ action: "dossiers", boite: email }).then(function (d) {
      B.dossiers[email] = d.dossiers || []; majNonLus(); rendreDossiers(); return B.dossiers[email];
    }).catch(function () { return B.dossiers[email] || []; });
  }
  function dossiersDe(email) { return B.dossiers[email] || []; }
  function reception(email) { return dossiersDe(email).filter(function (d) { return d.type === "reception"; })[0] || null; }
  function dossierActuel() {
    if (B.boite === "tout") return null;
    return dossiersDe(B.boite).filter(function (d) { return B.dossier ? d.id === B.dossier : d.type === "reception"; })[0] || null;
  }
  function typeActuel() { var d = dossierActuel(); return B.boite === "tout" ? "reception" : d ? d.type : B.dossier ? "perso" : "reception"; }
  function dossierDuMail(m) {
    return dossiersDe(m.ref.boite).filter(function (d) { return d.id === m.dossier || (d.type === "reception" && /^inbox$/i.test(m.dossier || "")); })[0] || null;
  }
  function compter(m, delta) { var d = dossierDuMail(m); if (d && d.type !== "envoyes" && d.type !== "brouillons") { d.non_lus = Math.max(0, (d.non_lus || 0) + delta); majNonLus(); rendreDossiers(); } }
  function majNonLus() {
    var n = 0;
    Object.keys(B.dossiers).forEach(function (e) { var r = reception(e); if (r) n += r.non_lus || 0; });
    if (S.messagerieNonLus !== n) { S.messagerieNonLus = n; dessinerNav(); }
  }
  function choisir(email, dossier) {
    B.boite = email; B.dossier = dossier || ""; B.q = ""; B.ouvert = null; B.coches = {}; if (!B.projet) ecrirePref("boite-filtre", email);
    var champ = document.getElementById("boite-q"); if (champ) champ.value = "";
    rendreDossiers(); rendreLecture(); chargerBoite();
    if (email !== "tout") chargerDossiers(email);
  }

  // Chaque liste déjà vue (boîte, dossier, recherche) s'affiche tout de suite, puis se met à jour en fond
  var LISTES = (function () { try { return JSON.parse(localStorage.getItem("cockpit-mails-v1") || "{}"); } catch (e) { return {}; } })();
  var memoListes = null;
  function memoriserListes() {   // les réceptions et dossiers déjà vus restent sur l'appareil : la messagerie s'ouvre aussitôt
    clearTimeout(memoListes);
    memoListes = setTimeout(function () {
      var garde = {};
      Object.keys(LISTES).filter(function (k) { return /\|$/.test(k); }).slice(-24).forEach(function (k) {
        garde[k] = { mails: LISTES[k].mails.slice(0, 40), suites: LISTES[k].suites, erreurs: {} };
      });
      try { localStorage.setItem("cockpit-mails-v1", JSON.stringify(garde)); } catch (e) { /* stockage plein : tant pis */ }
    }, 800);
  }
  // Réceptions des autres boîtes lues en fond : passer d'une boîte à l'autre est immédiat
  function prechargerReceptions() {
    [{ email: "tout" }].concat(listeBoites()).forEach(function (b, i) {
      var k = b.email + "||";
      if (LISTES[k] && LISTES[k].frais) return;
      setTimeout(function () {
        appelMessagerie({ action: "lister", boite: b.email, dossier: "", q: "" }).then(function (d) {
          if (LISTES[k] && LISTES[k].frais) return;
          if (B.boite === b.email && !B.dossier && !B.q) return;   // déjà à l'écran : la liste affichée fait foi
          LISTES[k] = { mails: (d.mails || []).map(versMail), suites: d.suites || {}, erreurs: d.erreurs || {}, frais: true };
          memoriserListes();
        }).catch(function () { /* la boîte sera lue à l'ouverture */ });
      }, 600 + i * 400);
    });
  }
  function cleListe() { return B.boite + "|" + (B.boite === "tout" ? "" : B.dossier) + "|" + B.q; }
  function chargerBoite(plus) {
    var cle = ++B.cle, cl = cleListe(), memo = LISTES[cl];
    if (!plus) {
      if (memo) { B.mails = memo.mails; B.suites = Object.assign({}, memo.suites); B.erreurs = memo.erreurs; B.etat = "maj"; }
      else { B.mails = []; B.suites = {}; B.etat = "charge"; }
    } else B.etat = "charge";
    rendreBoite();
    if (!plus && memo && LARGE.matches && !B.ouvert && B.mails.length) ouvrirDansBoite(B.mails[0], true);
    appelMessagerie({ action: "lister", boite: B.boite, dossier: B.boite === "tout" ? "" : B.dossier, q: B.q, suites: plus ? B.suites : {} }).then(function (d) {
      if (cle !== B.cle) return;
      B.boites = d.boites || B.boites; B.erreurs = d.erreurs || {};
      Object.keys(d.suites || {}).forEach(function (k) { B.suites[k] = d.suites[k]; });
      var nouveaux = (d.mails || []).map(versMail);
      if (plus) {
        var vus = {}; B.mails.forEach(function (m) { vus[m.ref.id] = true; });
        B.mails = B.mails.concat(nouveaux.filter(function (m) { return !vus[m.ref.id]; }));
      } else {
        // le mail ouvert garde son objet (sélection, lecture en cours) ; les autres sont remplacés par la version à jour
        if (B.ouvert) nouveaux = nouveaux.map(function (m) { return m.ref.id === B.ouvert.ref.id ? Object.assign(B.ouvert, { lu: B.ouvert.lu || m.lu, important: m.important }) : m; });
        B.mails = nouveaux;
      }
      B.mails.sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
      LISTES[cl] = { mails: B.mails, suites: Object.assign({}, B.suites), erreurs: B.erreurs, frais: true };
      memoriserListes();
      B.etat = "ok"; rendreBoite();
      if (!plus && LARGE.matches && !B.ouvert && B.mails.length) ouvrirDansBoite(B.mails[0], true);
    }).catch(function (e) { if (cle !== B.cle) return; B.etat = "erreur"; B.message = e.message; rendreBoite(); });
  }

  // Ranger : lu, non lu, suivi, archiver, corbeille, remettre en réception, déplacer
  // Ranger un ou plusieurs mails, comme Evoalys : l'écran change tout de suite, les demandes partent ensuite (4 à la fois),
  // et un bandeau « Annuler » reste 8 s après archiver, corbeille, déplacer ou remettre en réception (7 décembre 2026).
  function rangerDepuisAppli(m, quoi, vers, nomVers) { return rangerLot([m], quoi, vers, nomVers); }
  function sortDe(m, quoi) { return quoi === "archiver" || quoi === "corbeille" || quoi === "deplacer" || (quoi === "reception" && (m.source !== "boite" || typeActuel() !== "reception")); }
  function enFile(liste, fn, n) {
    var i = 0, erreurs = [];
    var suite = function () { if (i >= liste.length) return Promise.resolve(); var x = liste[i++]; return Promise.resolve().then(function () { return fn(x); }).catch(function (e) { erreurs.push(e); }).then(suite); };
    var p = []; for (var k = 0; k < Math.min(n, liste.length); k++) p.push(suite());
    return Promise.all(p).then(function () { return erreurs; });
  }
  function typeOrigine(m) { var d = dossierDuMail(m); return d ? d.type : /^inbox$/i.test(m.dossier || "") || (m.source === "boite" && B.boite === "tout") ? "reception" : m.source === "boite" ? typeActuel() : "reception"; }
  function rangerLot(liste, quoi, vers, nomVers) {
    liste = (liste || []).filter(Boolean);
    if (!liste.length) return Promise.resolve();
    var sortants = liste.filter(function (m) { return sortDe(m, quoi); }), tableau = B.mails;
    var origines = sortants.map(function (m) { return { m: m, dossier: m.dossier, type: typeOrigine(m) }; });
    // Le mail ouvert sort de la liste : on ouvre le suivant (ou le précédent), comme Evoalys
    var suivant = null, ouvert = B.ouvert;
    if (ouvert && sortants.indexOf(ouvert) >= 0) {
      var vis = mailsAffiches(), io = vis.indexOf(ouvert), reste = function (x) { return sortants.indexOf(x) < 0; };
      for (var j = io + 1; j < vis.length && !suivant; j++) if (reste(vis[j])) suivant = vis[j];
      for (j = io - 1; j >= 0 && !suivant; j--) if (reste(vis[j])) suivant = vis[j];
    }
    liste.forEach(function (m) {
      if (quoi === "lu" || quoi === "non_lu") { if (m.lu !== (quoi === "lu")) compter(m, quoi === "lu" ? -1 : 1); m.lu = quoi === "lu"; }
      if (quoi === "drapeau" || quoi === "sans_drapeau") m.important = quoi === "drapeau";
    });
    sortants.forEach(function (m) { var i = B.mails.indexOf(m); if (i >= 0) { if (!m.lu) compter(m, -1); B.mails.splice(i, 1); } delete B.coches[cleMail(m)]; });
    if (ouvert && sortants.indexOf(ouvert) >= 0) {
      B.ouvert = null;
      if (LARGE.matches && suivant) ouvrirDansBoite(suivant, true); else { fermerLecteurBoite(); rendreLecture(); }
    }
    if (sortants.length) rendreBoite(); else majLignes();
    var corps = function (m) {
      return quoi === "deplacer" ? { action: "deplacer", boite: m.ref.boite, id: m.ref.id, vers: vers, dossier: m.dossier }
        : { action: "ranger", boite: m.ref.boite, id: m.ref.id, quoi: quoi, dossier: m.dossier };
    };
    var n = liste.length, pl = n > 1;
    var dit = { archiver: pl ? n + " mails archivés" : "Archivé", corbeille: (pl ? n + " mails mis" : "Mis") + " à la corbeille (récupérable)",
      reception: (pl ? n + " mails remis" : "Remis") + " dans la réception", non_lu: pl ? n + " mails marqués non lus" : "Marqué comme non lu",
      lu: pl ? n + " mails marqués lus" : null, drapeau: pl ? n + " mails suivis" : "Suivi ajouté", sans_drapeau: "Suivi retiré",
      deplacer: (pl ? n + " mails déplacés" : "Déplacé") + " dans « " + String(nomVers || "").split(/\s›\s|\//).pop() + " »" }[quoi];
    var fini = enFile(liste, function (m) { return appelMessagerie(corps(m)); }, 4);
    if (dit) {
      if (sortants.length) signalerAnnulable(dit, function () { fini.then(function () { restaurer(origines, tableau, quoi, vers); }); });
      else signaler(dit);
    }
    return fini.then(function (erreurs) {
      if (erreurs.length) { signaler("Non fait pour " + erreurs.length + " mail" + (erreurs.length > 1 ? "s" : "") + " : " + erreurs[0].message); chargerBoite(); return; }
      if (quoi === "deplacer" && vers) { var cible = dossiersDe(liste[0].ref.boite).filter(function (d) { return d.id === vers; })[0]; if (cible) cible.total = (cible.total || 0) + n; }
    });
  }
  // « Annuler » : chaque mail revient dans son dossier d'origine, et dans la liste s'il y était
  function restaurer(origines, tableau, quoi, vers) {
    origines.forEach(function (o) { if (tableau.indexOf(o.m) < 0) { tableau.push(o.m); if (!o.m.lu) compter(o.m, 1); } });
    tableau.sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    if (tableau === B.mails) rendreBoite();
    var ou = quoi === "deplacer" ? vers : "";
    return enFile(origines, function (o) {
      var m = o.m, base = { boite: m.ref.boite, id: m.ref.id };
      if (o.type === "reception") return appelMessagerie(Object.assign({ action: "ranger", quoi: "reception", dossier: ou }, base));
      if (/^gmail:/.test(m.ref.id)) return appelMessagerie(Object.assign({ action: "ranger", quoi: "reception", dossier: ou }, base))
        .then(function () { return appelMessagerie(Object.assign({ action: "deplacer", vers: o.dossier, dossier: "INBOX" }, base)); });
      return appelMessagerie(Object.assign({ action: "deplacer", vers: o.dossier, dossier: ou }, base));
    }, 4).then(function (erreurs) {
      if (erreurs.length) { signaler("Annulation incomplète : " + erreurs[0].message); chargerBoite(); }
      else signaler(origines.length > 1 ? origines.length + " mails remis en place" : "Remis en place");
    });
  }

  // Colonne des dossiers (ordinateur) et choix compact (téléphone)
  function rendreDossiers() {
    var zone = document.getElementById("boite-dossiers"), choix = document.getElementById("boite-choix");
    var boites = B.projet ? listeBoites().filter(function (b) { return b.email === B.boite; }) : listeBoites();
    if (B.projet && B.projet.source.dossier) { if (zone) zone.textContent = ""; if (choix) choix.textContent = ""; return; }
    if (zone) {
      zone.textContent = "";
      var tout = 0; boites.forEach(function (b) { var r = reception(b.email); if (r) tout += r.non_lus || 0; });
      if (!B.projet) zone.appendChild(el("button", { type: "button", class: "dossier-boite", "aria-current": B.boite === "tout" ? "true" : null, onclick: function () { choisir("tout"); } }, [
        el("i", { class: "dossier-pastille tout", "aria-hidden": "true" }), el("span", { text: "Toutes les réceptions" }), tout ? el("b", { text: String(tout) }) : null]));
      boites.forEach(function (b) {
        var r = reception(b.email), ouverte = B.boite === b.email;
        zone.appendChild(el("button", { type: "button", class: "dossier-boite", "aria-expanded": ouverte ? "true" : "false", style: "--c:" + couleurBoite(b.email),
          onclick: function () { choisir(b.email, ""); } }, [
          el("i", { class: "dossier-pastille", "aria-hidden": "true" }), el("span", { text: b.nom }), r && r.non_lus ? el("b", { text: String(r.non_lus) }) : null]));
        if (!ouverte) return;
        var liste = dossiersDe(b.email);
        if (!liste.length) { zone.appendChild(el("p", { class: "dossier-attente", text: "Dossiers…" })); return; }
        // Sous-dossiers repliés : on ne voit que ceux du dossier ouvert (et de ses parents), comme dans Outlook.
        var SEP = "\u0001", chemin = function (d) { return d.nom.split(/\s›\s|\//).map(function (s) { return s.trim(); }); };
        var act = dossierActuel(), cleAct = act ? chemin(act).join(SEP) : "";
        var cles = liste.map(function (d) { return chemin(d).join(SEP); });
        var dedans = function (cle) { return cleAct === cle || cleAct.indexOf(cle + SEP) === 0; };
        zone.appendChild(el("ul", { class: "dossiers" }, liste.map(function (d, k) {
          var segments = chemin(d), cle = cles[k], actif = B.dossier ? B.dossier === d.id : d.type === "reception";
          if (segments.length > 1 && !dedans(segments.slice(0, -1).join(SEP))) return null;
          var parent = cles.some(function (c) { return c.indexOf(cle + SEP) === 0; });
          return el("li", {}, [el("button", { type: "button", class: "dossier " + d.type + (parent ? " parent" + (dedans(cle) ? " deplie" : "") : ""), "aria-current": actif ? "true" : null, title: d.nom,
            "aria-expanded": parent ? (dedans(cle) ? "true" : "false") : null,
            style: "--niveau:" + Math.min(segments.length - 1, 3), onclick: function () { choisir(b.email, d.type === "reception" ? "" : d.id); },
            // Glisser un mail (ou la sélection) sur un dossier de sa boîte le déplace, comme Evoalys
            ondragover: function (ev) {
              var g = B.glisse; if (!g || d.type === "envoyes" || d.type === "brouillons" || !g.every(function (m) { return m.ref.boite === b.email && m.dossier !== d.id; })) return;
              ev.preventDefault(); ev.currentTarget.classList.add("depot");
            },
            ondragleave: function (ev) { ev.currentTarget.classList.remove("depot"); },
            ondrop: function (ev) { ev.preventDefault(); ev.currentTarget.classList.remove("depot"); var g = B.glisse; B.glisse = null; if (g) deplacerLot(g, d); } }, [
            el("span", { text: segments[segments.length - 1] }), d.non_lus ? el("b", { text: String(d.non_lus) }) : d.type === "brouillons" && d.total ? el("small", { text: String(d.total) }) : null])]);
        }).filter(Boolean)));
      });
    }
    if (choix) {
      choix.textContent = "";
      if (!B.projet) choix.appendChild(el("nav", { class: "boite-onglets", "aria-label": "Boîtes" }, [{ email: "tout", nom: "Toutes" }].concat(boites).map(function (o) {
        var r = o.email === "tout" ? null : reception(o.email);
        return el("button", { type: "button", class: "filtre", style: o.email === "tout" ? "" : "--c:" + couleurBoite(o.email), "aria-pressed": B.boite === o.email ? "true" : "false",
          onclick: function () { if (B.boite !== o.email) choisir(o.email, ""); } }, [o.nom, r && r.non_lus ? el("b", { class: "filtre-n", text: " " + r.non_lus }) : null]);
      })));
      if (B.boite !== "tout") {
        var sel = el("select", { class: "boite-dossier-choix", "aria-label": "Dossier", onchange: function () { var d = dossiersDe(B.boite).filter(function (x) { return x.id === sel.value; })[0]; choisir(B.boite, d && d.type === "reception" ? "" : sel.value); } },
          dossiersDe(B.boite).map(function (d) { return el("option", { value: d.id, text: d.nom + (d.non_lus ? " (" + d.non_lus + ")" : "") }); }));
        var actuel = dossierActuel(); if (actuel) sel.value = actuel.id;
        if (dossiersDe(B.boite).length) choix.appendChild(sel);
      }
    }
  }

  // Liste des mails du dossier
  var survolMail = null;
  function rendreBoite() {
    var zone = document.getElementById("boite-liste"); if (!zone) return;
    zone.textContent = "";
    var titre = document.getElementById("boite-titre"), d = dossierActuel(), type = typeActuel();
    if (titre) titre.textContent = B.q ? "Résultats pour « " + B.q + " »" : B.projet && B.projet.source.dossier ? nomSourceMail(B.projet.source) : B.boite === "tout" ? "Toutes les réceptions" : nomBoite(B.boite) + " · " + (d ? d.nom.split(/\s›\s|\//).pop() : "Boîte de réception");
    majCompte();
    Object.keys(B.erreurs || {}).forEach(function (k) { zone.appendChild(el("p", { class: "boite-erreur", text: nomBoite(k) + " non lue : " + B.erreurs[k] })); });
    var vis = mailsVisibles();
    Object.keys(B.coches).forEach(function (k) { if (!vis.some(function (m) { return cleMail(m) === k; })) delete B.coches[k]; });
    rendreRuban();
    var reste = Object.keys(B.suites).some(function (k) { return B.suites[k]; });
    if (!vis.length) {
      zone.appendChild(B.etat === "erreur" ? el("p", { class: "recherche-vide", text: "Lecture impossible : " + B.message })
        : B.etat === "charge" ? el("div", { class: "lecteur-attente" }, [el("i"), el("i"), el("i"), el("i")])
        : el("p", { class: "recherche-vide", text: B.mails.length ? FILTRES_MAIL[B.filtre].vide : B.q ? "Aucun mail trouvé." : "Aucun mail dans ce dossier." }));
      if (!B.mails.length || !reste) return;
    }
    var envoyes = type === "envoyes" || type === "brouillons";
    if (vis.length) {
      // Regroupés par période, comme Evoalys et Outlook : Aujourd'hui, Hier, Cette semaine, La semaine dernière, puis par mois
      var lignes = [], avant = null, convs = groupesConv(), tetes = {};
      mailsAffiches().forEach(function (m) {
        var c = cleConv(m), conv = c && convs[c].length > 1 ? convs[c] : null, tete = conv && !tetes[c];
        if (conv) tetes[c] = true;
        if (!conv || tete) {
          var g = groupeDate(m.date);
          if (g !== avant) { lignes.push(el("li", { class: "boite-groupe", "aria-hidden": "true", text: g })); avant = g; }
        }
        lignes.push(ligneMail(m, envoyes, type, tete ? conv : null, conv && !tete));
      });
      zone.appendChild(el("ol", { class: "boite-mails" + (selection().length ? " avec-selection" : "") }, lignes));
    }
    if (reste) {
      var plus = el("button", { type: "button", class: "btn-contour boite-plus", text: B.etat === "charge" ? "Chargement…" : "Mails plus anciens",
        disabled: B.etat === "charge", onclick: function () { chargerBoite(true); } });
      zone.appendChild(plus);
      // Comme Evoalys et Outlook : les mails plus anciens arrivent d'eux-mêmes en bas de la liste
      if ("IntersectionObserver" in window && B.etat !== "charge") {
        var vu = new IntersectionObserver(function (e) { if (e[0].isIntersecting && plus.isConnected && B.etat !== "charge") { vu.disconnect(); chargerBoite(true); } }, { rootMargin: "300px" });
        vu.observe(plus);
      }
    }
  }
  function groupeDate(iso) {
    if (!iso) return "Sans date";
    var d = debutJour(new Date(iso)), auj = debutJour(new Date()), j = Math.round((auj - d) / 86400000), lun = lundi(auj);
    if (j <= 0) return "Aujourd'hui";
    if (j === 1) return "Hier";
    if (d >= lun) return "Cette semaine";
    if (d >= ajouterJours(lun, -7)) return "La semaine dernière";
    var t = d.toLocaleDateString("fr-FR", { month: "long", year: d.getFullYear() !== auj.getFullYear() ? "numeric" : undefined });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function initialesMail(t) {
    var nom = nomSeul(t) || courriels(t)[0] || "?";
    var m = String(nom).replace(/\(.*?\)|["']/g, "").trim().split(/[\s@._-]+/).filter(Boolean);
    return ((m[0] || "?")[0] + (m.length > 1 ? m[m.length - 1][0] : "")).toUpperCase();
  }
  function majCompte() {
    var compte = document.getElementById("boite-compte"), type = typeActuel(), nonLus = B.mails.filter(function (m) { return !m.lu; }).length;
    if (compte) compte.textContent = B.mails.length ? B.mails.length + (B.mails.length > 1 ? " mails" : " mail") + (nonLus && type !== "envoyes" ? " · " + nonLus + " non lu" + (nonLus > 1 ? "s" : "") : "") : "";
  }

  // Une ligne de la liste. Choisir un mail ne redessine plus toute la liste (majLignes) : la ligne cliquée reste la même,
  // ce qui rend le double-clic possible et la sélection immédiate (7 décembre 2026).
  function estBrouillon(m) { return !!(m && (m.brouillon || (dossierDuMail(m) || {}).type === "brouillons" || (m.source === "boite" && typeActuel() === "brouillons"))); }
  function actionsMail(m, type) {
    return el("div", { class: "boite-actions" }, [
      el("button", { type: "button", class: "btn-icone-mini", title: m.lu ? "Marquer non lu" : "Marquer lu", "aria-label": m.lu ? "Marquer non lu" : "Marquer lu",
        text: m.lu ? "○" : "●", onclick: function () { rangerDepuisAppli(m, m.lu ? "non_lu" : "lu"); } }),
      el("button", { type: "button", class: "btn-icone-mini", title: m.important ? "Retirer le suivi" : "Suivre", "aria-label": m.important ? "Retirer le suivi" : "Suivre",
        text: m.important ? "★" : "☆", onclick: function () { rangerDepuisAppli(m, m.important ? "sans_drapeau" : "drapeau"); } }),
      type !== "archive" ? el("button", { type: "button", class: "btn-icone-mini", title: "Archiver", "aria-label": "Archiver", text: "⤓", onclick: function () { rangerDepuisAppli(m, "archiver"); } }) : null,
      type !== "corbeille" ? el("button", { type: "button", class: "btn-icone-mini", title: "Corbeille", "aria-label": "Mettre à la corbeille", text: "✕", onclick: function () { rangerDepuisAppli(m, "corbeille"); } }) : null
    ]);
  }
  function classeLigne(m) { return (m.lu ? "" : "non-lu") + (m.important ? " important" : "") + (B.ouvert === m ? " ouvert" : "") + (B.coches[cleMail(m)] ? " choisi" : ""); }
  function pastilleConv(m, conv) {
    var nl = conv.filter(function (x) { return !x.lu; }).length, ouvert = !!B.deplies[cleConv(m)];
    return el("span", { class: "boite-conv" + (nl ? " non-lus" : ""), role: "button", "aria-expanded": ouvert ? "true" : "false",
      title: ouvert ? "Replier la conversation" : "Voir chaque message de la conversation" },
      [(nl ? nl + " non lu" + (nl > 1 ? "s" : "") + " · " : "") + conv.length + " messages", el("i", { "aria-hidden": "true", text: ouvert ? "▴" : "▾" })]);
  }
  function ligneMail(m, envoyes, type, conv, fil) {
    var suivi = el("span", { class: "boite-suivi", "aria-label": "Suivi", text: "★" });
    suivi.hidden = !m.important;
    var appui = null, appuiFait = false, point = el("span", { class: "boite-point", "aria-label": m.lu ? null : "Non lu" });
    var cocher = el("input", { type: "checkbox", class: "boite-case", "aria-label": "Sélectionner ce mail", title: "Sélectionner (Maj + clic : une plage)",
      onclick: function (ev) { ev.stopPropagation(); if (ev.shiftKey && B.dernier) plageMails(m); else basculerCoche(m); } });
    cocher.checked = !!B.coches[cleMail(m)];
    var bouton = el("button", { type: "button", class: "boite-ligne", style: "--c:" + couleurBoite(m.ref.boite), "aria-current": B.ouvert === m ? "true" : null,
        onpointerenter: function () { clearTimeout(survolMail); survolMail = setTimeout(function () { precharger(m); }, 90); },
        onpointerleave: function () { clearTimeout(survolMail); },
        // Téléphone : un appui long sélectionne, comme dans Evoalys
        onpointerdown: function (ev) { appuiFait = false; if (ev.pointerType !== "touch") return; clearTimeout(appui); appui = setTimeout(function () { appuiFait = true; basculerCoche(m); if (navigator.vibrate) navigator.vibrate(12); }, 480); },
        onpointerup: function () { clearTimeout(appui); }, onpointercancel: function () { clearTimeout(appui); }, onpointermove: function (ev) { if (ev.pointerType === "touch" && Math.abs(ev.movementY) > 3) clearTimeout(appui); },
        onclick: function (ev) {
          if (appuiFait) { appuiFait = false; return; }
          if (conv && ev.target.closest(".boite-conv")) { var c = cleConv(m); if (B.deplies[c]) delete B.deplies[c]; else B.deplies[c] = true; rendreBoite(); return; }
          if (ev.metaKey || ev.ctrlKey) { basculerCoche(m); return; }
          if (ev.shiftKey && B.dernier) { plageMails(m); return; }
          if (selection().length && !LARGE.matches) { basculerCoche(m); return; }   // téléphone en mode sélection : un appui coche
          B.dernier = cleMail(m);
          if (estBrouillon(m)) reprendreBrouillon(m); else ouvrirDansBoite(m);
        },
        oncontextmenu: function (ev) { ev.preventDefault(); menuMail(ev.clientX, ev.clientY, m); },
        ondblclick: function () { if (estBrouillon(m)) reprendreBrouillon(m); } }, [
        el("span", { class: "boite-av", "aria-hidden": "true", text: initialesMail(envoyes ? m.a : m.de) }),
        el("span", { class: "boite-de" }, [
          point,
          m.brouillon ? el("em", { class: "boite-brouillon", text: "Brouillon" }) : null,
          el("b", { text: envoyes ? "À : " + (nomSeul(m.a) || "(sans destinataire)") : nomSeul(m.de) || "(expéditeur inconnu)" }),
          B.boite === "tout" || B.q ? el("span", { class: "boite-nom", text: m.boite }) : null]),
        el("time", { text: m.date ? dateCourte(m.date) : "" }),
        el("span", { class: "boite-objet" }, [suivi, m.objet || "(sans objet)"]),
        m.extrait || m.pieces ? el("span", { class: "boite-extrait" }, [m.pieces ? el("span", { class: "boite-pj", text: "Pièce jointe" }) : null, m.extrait || ""]) : null,
        conv ? pastilleConv(m, conv) : null
      ]);
    if (fil) bouton.classList.add("boite-fil");
    var actions = actionsMail(m, type);
    var li = el("li", { class: classeLigne(m), draggable: LARGE.matches && !estBrouillon(m) ? "true" : null,
      ondragstart: function (ev) {
        var cibles = B.coches[cleMail(m)] ? mailsCoches() : [m];
        B.glisse = cibles;
        try { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", cibles.length > 1 ? cibles.length + " mails" : (m.objet || "Mail")); } catch (e) { /* rien */ }
        document.body.classList.add("glisse-mail");
      },
      ondragend: function () { B.glisse = null; document.body.classList.remove("glisse-mail"); } }, [bouton, actions, cocher]);
    li._mail = m; li._suivi = suivi; li._lu = m.lu; li._imp = m.important; li._btn = bouton; li._actions = actions; li._case = cocher; li._point = point; li._conv = conv;
    return li;
  }
  // Met à jour les lignes affichées (sélection, lu, suivi) sans les recréer
  function majLignes() {
    var zone = document.getElementById("boite-liste"), type = typeActuel();
    if (!zone) return;
    var lis = Array.prototype.filter.call(zone.querySelectorAll(".boite-mails > li"), function (x) { return x._mail; }), vis = mailsAffiches();
    if (lis.length !== vis.length || lis.some(function (li, i) { return li._mail !== vis[i]; })) { rendreBoite(); return; }
    majCompte(); rendreRuban();
    var ol = zone.querySelector(".boite-mails"); if (ol) ol.classList.toggle("avec-selection", selection().length > 0);
    lis.forEach(function (li) {
      var m = li._mail;
      var c = classeLigne(m);
      if (li.className !== c) li.className = c;
      var b = li._btn;
      if (B.ouvert === m) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      if (m.lu) li._point.removeAttribute("aria-label"); else li._point.setAttribute("aria-label", "Non lu");
      li._suivi.hidden = !m.important;
      li._case.checked = !!B.coches[cleMail(m)];
      if (li._lu !== m.lu || li._imp !== m.important) { li._lu = m.lu; li._imp = m.important; var a = actionsMail(m, type); li.replaceChild(a, li._actions); li._actions = a; }
      if (li._conv) { var vieille = b.querySelector(".boite-conv"); if (vieille) b.replaceChild(pastilleConv(m, li._conv), vieille); }
    });
  }

  // ---- Sélection, filtres, barre d'actions, clic droit, glisser, clavier : comme la messagerie d'Evoalys (7 décembre 2026) ----
  var FILTRES_MAIL = {
    "": { nom: "Tous", vide: "" },
    non_lus: { nom: "Non lus", vide: "Aucun mail non lu parmi ceux affichés.", garde: function (m) { return !m.lu; } },
    pieces: { nom: "Pièces jointes", vide: "Aucun mail avec pièce jointe parmi ceux affichés.", garde: function (m) { return !!m.pieces; } },
    suivis: { nom: "Suivis", vide: "Aucun mail suivi parmi ceux affichés.", garde: function (m) { return !!m.important; } }
  };
  function cleMail(m) { return m.ref.boite + "|" + m.ref.id; }
  function mailsVisibles() { var f = FILTRES_MAIL[B.filtre] || FILTRES_MAIL[""]; return f.garde ? B.mails.filter(f.garde) : B.mails; }
  // Conversations (comme Evoalys) : une ligne par conversation, le message le plus récent en tête ; « N messages » la déplie.
  // Les mails sans numéro de conversation (IONOS, ancienne fonction serveur) restent seuls sur leur ligne.
  function cleConv(m) { return m.conversation ? m.ref.boite + "|" + m.conversation : null; }
  function groupesConv() {
    var g = {};
    mailsVisibles().forEach(function (m) { var c = cleConv(m); if (c) (g[c] = g[c] || []).push(m); });
    return g;
  }
  function mailsAffiches() {
    var g = groupesConv(), vus = {}, out = [];
    mailsVisibles().forEach(function (m) {
      var c = cleConv(m);
      if (!c || g[c].length < 2) { out.push(m); return; }
      if (vus[c]) return;
      vus[c] = true; out.push(m);
      if (B.deplies[c]) g[c].slice(1).forEach(function (x) { out.push(x); });
    });
    return out;
  }
  function selection() { return Object.keys(B.coches).filter(function (k) { return B.coches[k]; }); }
  function mailsCoches() { return mailsVisibles().filter(function (m) { return B.coches[cleMail(m)]; }); }
  function basculerCoche(m) { var k = cleMail(m); if (B.coches[k]) delete B.coches[k]; else B.coches[k] = true; B.dernier = k; majLignes(); }
  function plageMails(m) {
    var vis = mailsAffiches(), cles = vis.map(cleMail), a = cles.indexOf(B.dernier), z = cles.indexOf(cleMail(m));
    if (a < 0) a = z;
    cles.slice(Math.min(a, z), Math.max(a, z) + 1).forEach(function (k) { B.coches[k] = true; });
    B.dernier = cleMail(m); majLignes();
  }
  function toutCocher(oui) { B.coches = {}; if (oui) mailsAffiches().forEach(function (m) { B.coches[cleMail(m)] = true; }); majLignes(); }
  // Cibles d'une action : les mails cochés, sinon le mail ouvert
  function ciblesMail() { var c = mailsCoches(); return c.length ? c : B.ouvert ? [B.ouvert] : []; }
  function choisirFiltre(f) { B.filtre = f; B.coches = {}; rendreBoite(); }

  // Barre du haut, comme Evoalys : agit sur les mails cochés, sinon sur le mail ouvert ; filtres et « tout cocher » en tête de liste
  function rendreRuban() {
    var r = document.getElementById("boite-ruban"), f = document.getElementById("boite-filtres");
    var vis = mailsAffiches(), coches = mailsCoches(), n = coches.length, sel = ciblesMail(), type = typeActuel();
    if (f) {
      var tout = el("input", { type: "checkbox", class: "boite-case-tout", "aria-label": "Tout sélectionner", title: "Tout sélectionner (⌘ A)",
        onchange: function () { toutCocher(tout.checked); } });
      tout.checked = n > 0 && n === vis.length; tout.indeterminate = n > 0 && n < vis.length; tout.disabled = !vis.length;
      f.textContent = "";
      f.appendChild(tout);
      f.appendChild(el("div", { class: "boite-filtres-l", role: "group", "aria-label": "Filtrer" }, Object.keys(FILTRES_MAIL).map(function (k) {
        var nb = k === "non_lus" && type !== "envoyes" && type !== "brouillons" ? B.mails.filter(function (m) { return !m.lu; }).length : 0;
        return el("button", { type: "button", class: "boite-filtre" + (k === "non_lus" ? " non-lus" : ""), "aria-pressed": (B.filtre || "") === k ? "true" : "false",
          onclick: function () { choisirFiltre(B.filtre === k ? "" : k); } }, [FILTRES_MAIL[k].nom, nb ? el("b", { text: String(nb) }) : null]);
      })));
    }
    if (!r) return;
    var rien = !sel.length, nonLu = sel.some(function (m) { return !m.lu; }), tousSuivis = sel.length && sel.every(function (m) { return m.important; });
    var memeBoite = sel.every(function (m) { return m.ref.boite === (sel[0] && sel[0].ref.boite); });
    var act = function (texte, titre, fn, cls, off) { return el("button", { type: "button", class: "boite-ba" + (cls ? " " + cls : ""), title: titre, disabled: rien || off ? true : null, onclick: fn }, [texte]); };
    r.textContent = "";
    r.appendChild(el("button", { type: "button", class: "btn-plein boite-nouveau", title: "Nouveau message (n)", text: "Nouveau message", onclick: function () { ecrireMail({ mode: "nouveau" }); } }));
    r.appendChild(act("Supprimer", "Corbeille, récupérable (Suppr)", function () { rangerLot(sel, "corbeille"); }, "danger", type === "corbeille"));
    r.appendChild(type === "archive" ? act("Réception", "Remettre dans la réception", function () { rangerLot(sel, "reception"); })
      : act("Archiver", "Archiver (e)", function () { rangerLot(sel, "archiver"); }));
    r.appendChild(act("Déplacer", memeBoite ? "Déplacer vers un dossier" : "Les mails choisis sont dans plusieurs boîtes", function (ev) {
      var b = ev.currentTarget.getBoundingClientRect(); choisirDossierMail(b.left, b.bottom + 4, sel[0].ref.boite, function (x) { deplacerLot(sel, x); });
    }, "", !memeBoite));
    r.appendChild(act(tousSuivis ? "Retirer le suivi" : "Suivre", "Suivi : étoile Gmail, drapeau Outlook (s)", function () { rangerLot(sel, tousSuivis ? "sans_drapeau" : "drapeau"); }));
    r.appendChild(act(rien || nonLu ? "Marquer comme lu" : "Marquer comme non lu", "Lu / non lu (u)", function () { rangerLot(sel, nonLu ? "lu" : "non_lu"); }));
    r.appendChild(el("span", { class: "boite-ruban-espace" }));
    if (n) r.appendChild(el("span", { class: "boite-nb" }, [n + (n > 1 ? " sélectionnés" : " sélectionné"),
      el("button", { type: "button", class: "boite-ba fermer", title: "Désélectionner (Échap)", "aria-label": "Désélectionner", text: "×", onclick: function () { toutCocher(false); } })]));
    r.appendChild(el("button", { type: "button", class: "boite-ba", title: "Actualiser", text: "Actualiser", onclick: actualiserBoite }));
  }
  function actualiserBoite() {
    B.cache = {}; chargerBoite(); (B.boite === "tout" ? listeBoites().map(function (x) { return x.email; }) : [B.boite]).forEach(function (e) { chargerDossiers(e, true); });
    if (B.projet) rendreDossiers();
  }
  function deplacerLot(liste, x) {
    if (x.type === "reception") return rangerLot(liste, "reception");
    if (x.type === "corbeille") return rangerLot(liste, "corbeille");
    if (x.type === "archive") return rangerLot(liste, "archiver");
    return rangerLot(liste, "deplacer", x.id, x.nom);
  }

  // Petit menu flottant (clic droit, Déplacer…) : un seul à la fois, fermé par Échap ou un clic ailleurs
  var menuFlottant = null;
  function fermerMenuMail() { if (menuFlottant) { menuFlottant.remove(); menuFlottant = null; } }
  document.addEventListener("pointerdown", function (ev) { if (menuFlottant && !menuFlottant.contains(ev.target)) fermerMenuMail(); }, true);
  window.addEventListener("resize", fermerMenuMail);
  function poserMenu(x, y, contenu) {
    fermerMenuMail();
    menuFlottant = el("div", { class: "boite-menu", role: "menu" }, contenu);
    document.body.appendChild(menuFlottant);
    var r = menuFlottant.getBoundingClientRect();
    menuFlottant.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
    menuFlottant.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
    return menuFlottant;
  }
  function ecrireDepuis(m, mode) { lecture(m).then(function (d) { ecrireMail({ mode: mode, m: m, d: d }); }).catch(function (e) { signaler("Mail illisible : " + e.message); }); }
  function menuMail(x, y, m) {
    var cibles = B.coches[cleMail(m)] ? mailsCoches() : [m], seul = cibles.length === 1, type = (dossierDuMail(m) || {}).type || typeActuel();
    var nonLu = cibles.some(function (c) { return !c.lu; }), suivis = cibles.every(function (c) { return c.important; });
    var memeBoite = cibles.every(function (c) { return c.ref.boite === m.ref.boite; });
    var item = function (texte, fn, cls) { return el("button", { type: "button", role: "menuitem", class: cls || null, onclick: function () { fermerMenuMail(); fn(); } }, [texte]); };
    poserMenu(x, y, [
      seul && estBrouillon(m) ? item("Reprendre le brouillon", function () { reprendreBrouillon(m); }) : null,
      seul && !estBrouillon(m) ? item("Ouvrir", function () { ouvrirDansBoite(m); }) : null,
      seul && !estBrouillon(m) ? item("Répondre", function () { ecrireDepuis(m, "repondre"); }) : null,
      seul && !estBrouillon(m) ? item("Répondre à tous", function () { ecrireDepuis(m, "repondre_tous"); }) : null,
      seul && !estBrouillon(m) ? item("Transférer", function () { ecrireDepuis(m, "transferer"); }) : null,
      seul ? el("hr") : el("p", { class: "boite-menu-titre", text: cibles.length + " mails" }),
      item(nonLu ? "Marquer comme lu" : "Marquer comme non lu", function () { rangerLot(cibles, nonLu ? "lu" : "non_lu"); }),
      item(suivis ? "Retirer le suivi" : "Suivre", function () { rangerLot(cibles, suivis ? "sans_drapeau" : "drapeau"); }),
      type !== "reception" ? item("Remettre dans la réception", function () { rangerLot(cibles, "reception"); }) : null,
      type !== "archive" ? item("Archiver", function () { rangerLot(cibles, "archiver"); }) : null,
      memeBoite ? item("Déplacer vers…", function () { choisirDossierMail(x, y, m.ref.boite, function (d) { deplacerLot(cibles, d); }); }) : null,
      type !== "corbeille" ? item("Supprimer (corbeille)", function () { rangerLot(cibles, "corbeille"); }, "danger") : null
    ]);
  }
  // « Déplacer vers… » : tous les dossiers de la boîte, avec une recherche par nom (Entrée = le premier trouvé)
  function choisirDossierMail(x, y, boite, fn) {
    var q = el("input", { type: "search", class: "boite-menu-q", placeholder: "Chercher un dossier", "aria-label": "Chercher un dossier" });
    var arbre = el("div", { class: "boite-menu-arbre" });
    var sans = function (s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); };
    var dessinerArbre = function () {
      arbre.textContent = "";
      var v = sans(q.value.trim());
      var liste = dossiersDe(boite).filter(function (d) { return d.type !== "envoyes" && d.type !== "brouillons" && (B.boite !== boite || d.id !== (B.dossier || (reception(boite) || {}).id)); })
        .filter(function (d) { return !v || sans(d.nom).indexOf(v) >= 0; });
      if (!dossiersDe(boite).length) { arbre.appendChild(el("p", { class: "boite-menu-titre", text: "Dossiers…" })); return; }
      if (!liste.length) { arbre.appendChild(el("p", { class: "boite-menu-titre", text: "Aucun dossier" })); return; }
      liste.forEach(function (d) {
        arbre.appendChild(el("button", { type: "button", role: "menuitem", title: d.nom, onclick: function () { fermerMenuMail(); fn(d); } }, [d.nom]));
      });
    };
    q.addEventListener("input", dessinerArbre);
    q.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); var b = arbre.querySelector("button"); if (b) b.click(); }
      if (ev.key === "Escape") { ev.stopPropagation(); fermerMenuMail(); }
    });
    poserMenu(x, y, [q, arbre]).classList.add("boite-menu-dossiers");
    dessinerArbre();
    if (!dossiersDe(boite).length) chargerDossiers(boite).then(function () { if (arbre.isConnected) dessinerArbre(); });
    setTimeout(function () { q.focus(); }, 0);
  }

  // Recherche comme Evoalys : dès la frappe, des personnes (carnet d'adresses) et les mails déjà chargés qui correspondent ;
  // la recherche dans toute la boîte part seule après une courte pause. Clic sur une personne : ses mails.
  function suggestionsRecherche(champ) {
    var boite = null, choix = -1, pause = null;
    var fermer = function () { if (boite) { boite.remove(); boite = null; } choix = -1; champ.setAttribute("aria-expanded", "false"); };
    var chercher = function (v) { B.q = v; B.ouvert = null; B.coches = {}; rendreLecture(); chargerBoite(); };
    var montrer = function () {
      var v = champ.value.trim(); fermer();
      if (!v) return;
      var gens = contactsPour(v, []).slice(0, 5), n = normeTexte(v);
      var mails = [], vus = {};
      Object.keys(LISTES).forEach(function (k) {
        ((LISTES[k] && LISTES[k].mails) || []).forEach(function (m) {
          if (mails.length >= 4 || vus[cleMail(m)]) return;
          if (normeTexte((m.objet || "") + " " + (m.de || "")).indexOf(n) >= 0) { vus[cleMail(m)] = true; mails.push(m); }
        });
      });
      if (!gens.length && !mails.length) return;
      boite = el("div", { class: "boite-sugg", role: "listbox", onmousedown: function (ev) { ev.preventDefault(); } });
      if (gens.length) {
        boite.appendChild(el("p", { class: "boite-sugg-titre", text: "Personnes" }));
        gens.forEach(function (g) {
          boite.appendChild(el("button", { type: "button", class: "boite-sugg-l", role: "option", onclick: function () { champ.value = g.email; fermer(); chercher(g.email); } }, [
            el("span", { class: "boite-av", "aria-hidden": "true", text: initialesMail(g.nom ? g.nom + " <" + g.email + ">" : g.email) }),
            el("span", { class: "boite-sugg-t" }, [el("b", { text: g.nom || g.email }), g.nom ? el("small", { text: g.email }) : null])]));
        });
      }
      if (mails.length) {
        boite.appendChild(el("p", { class: "boite-sugg-titre", text: "Mails" }));
        mails.forEach(function (m) {
          boite.appendChild(el("button", { type: "button", class: "boite-sugg-l", role: "option", onclick: function () {
            fermer();
            if (B.mails.indexOf(m) >= 0) ouvrirDansBoite(m); else { champ.value = m.objet || v; chercher(champ.value); }
          } }, [el("span", { class: "boite-sugg-t" }, [el("b", { text: m.objet || "(sans objet)" }), el("small", { text: nomSeul(m.de) + (m.date ? " · " + dateCourte(m.date) : "") })])]));
        });
      }
      champ.parentNode.appendChild(boite);
      champ.setAttribute("aria-expanded", "true");
    };
    champ.setAttribute("autocomplete", "off");
    champ.addEventListener("focus", function () { carnetAdresses(); });
    champ.addEventListener("input", function () {
      montrer();
      clearTimeout(pause);
      var v = champ.value.trim();
      pause = setTimeout(function () { if (v.length >= 3 && v !== B.q && champ.value.trim() === v) chercher(v); else if (!v && B.q) chercher(""); }, 600);
    });
    champ.addEventListener("keydown", function (ev) {
      var l = boite ? boite.querySelectorAll(".boite-sugg-l") : [];
      if (ev.key === "ArrowDown" && l.length) { ev.preventDefault(); choix = Math.min(l.length - 1, choix + 1); }
      else if (ev.key === "ArrowUp" && l.length) { ev.preventDefault(); choix = Math.max(-1, choix - 1); }
      else if (ev.key === "Enter" && choix >= 0 && l[choix]) { ev.preventDefault(); l[choix].click(); return; }
      else if (ev.key === "Enter") { clearTimeout(pause); fermer(); return; }
      else if (ev.key === "Escape") { if (boite) { ev.preventDefault(); ev.stopPropagation(); fermer(); } return; }
      else return;
      Array.prototype.forEach.call(l, function (b, i) { b.classList.toggle("on", i === choix); });
    });
    champ.addEventListener("blur", function () { setTimeout(fermer, 150); });
  }

  // Clavier de la messagerie (mêmes touches qu'Evoalys) : prioritaire sur les raccourcis généraux tant que la page Mails est affichée
  document.addEventListener("keydown", function (ev) {
    var liste = document.getElementById("boite-liste");
    if (!liste || !liste.isConnected || document.querySelector("dialog[open]:not(.reduite)")) return;
    var t = ev.target, saisie = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    var fait = function () { ev.preventDefault(); ev.stopImmediatePropagation(); };
    if (ev.key === "Escape" && menuFlottant) { fermerMenuMail(); fait(); return; }
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && (ev.key === "a" || ev.key === "A") && !saisie && mailsVisibles().length) { toutCocher(true); fait(); return; }
    if (saisie || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var vis = mailsAffiches(), i = vis.indexOf(B.ouvert), cibles = ciblesMail();
    var aller = function (m) {
      if (!m) return;
      B.dernier = cleMail(m);
      if (estBrouillon(m) && !LARGE.matches) return;
      ouvrirDansBoite(m, !LARGE.matches);
      var li = Array.prototype.filter.call(liste.querySelectorAll(".boite-mails > li"), function (x) { return x._mail === m; })[0];
      if (li) li.scrollIntoView({ block: "nearest" });
    };
    if (ev.key === "ArrowDown" || ev.key === "j") { aller(vis[i < 0 ? 0 : Math.min(vis.length - 1, i + 1)]); fait(); }
    else if (ev.key === "ArrowUp" || ev.key === "k") { if (i > 0) aller(vis[i - 1]); fait(); }
    else if ((ev.key === "Delete" || ev.key === "Backspace") && cibles.length) { rangerLot(cibles, "corbeille"); fait(); }
    else if (ev.key === "e" && cibles.length) { rangerLot(cibles, typeActuel() === "archive" ? "reception" : "archiver"); fait(); }
    else if (ev.key === "u" && cibles.length) { rangerLot(cibles, "non_lu"); fait(); }
    else if (ev.key === "s" && cibles.length) { rangerLot(cibles, cibles.every(function (m) { return m.important; }) ? "sans_drapeau" : "drapeau"); fait(); }
    else if ((ev.key === "r" || ev.key === "R") && B.ouvert && !estBrouillon(B.ouvert)) { ecrireDepuis(B.ouvert, ev.shiftKey || ev.key === "R" ? "repondre_tous" : "repondre"); fait(); }
    else if ((ev.key === "f" || ev.key === "F") && B.ouvert && !estBrouillon(B.ouvert)) { ecrireDepuis(B.ouvert, "transferer"); fait(); }
    else if (ev.key === "n" || ev.key === "N") { ecrireMail({ mode: "nouveau" }); fait(); }
    else if (ev.key === "Enter" && B.ouvert && estBrouillon(B.ouvert)) { reprendreBrouillon(B.ouvert); fait(); }
    else if (ev.key === "/") { var q = document.getElementById("boite-q"); if (q) { q.focus(); q.select(); } fait(); }
    else if (ev.key === "Escape" && selection().length) { toutCocher(false); fait(); }
  }, true);
  // Un brouillon s'ouvre directement dans la fenêtre d'écriture (clic ou double-clic), comme dans Gmail, Outlook et Evoalys
  var brouillonEnCours = null;
  function reprendreBrouillon(m) {
    if (brouillonEnCours === m) return;
    if (redaction && redaction.open) { ecrireMail({ mode: "brouillon", m: m }); return; }   // remontre le message en cours
    brouillonEnCours = m;
    B.ouvert = m; majLignes();
    if (LARGE.matches) rendreLecture();
    var ouvrir = function (d) { brouillonEnCours = null; ecrireMail({ mode: "brouillon", m: m, d: d }); };
    var deja = B.cache[m.ref.boite + "|" + m.ref.id];
    if (deja) { ouvrir(deja); return; }
    signaler("Ouverture du brouillon…");
    lecture(m).then(ouvrir).catch(function (e) { brouillonEnCours = null; signaler("Brouillon illisible : " + e.message); });
  }
  // Lecture : volet à droite sur grand écran, feuille plein écran sinon
  var lecteurBoite = null;
  function fermerLecteurBoite() { if (lecteurBoite && lecteurBoite.open) lecteurBoite.close(); }
  function ouvrirDansBoite(m, discret) {
    B.ouvert = m;
    if (!discret && redaction && redaction.open && redaction.classList.contains("dans-volet") && !redaction.classList.contains("reduite")) poserReduit(true);   // comme Evoalys : le message en cours se range en bas
    majLignes();
    if (m.lu === false && !discret) rangerDepuisAppli(m, "lu");   // affiché tout seul (premier mail, suivant après rangement) : reste non lu
    if (LARGE.matches) { rendreLecture(); return; }
    if (discret) return;
    if (!lecteurBoite) {
      lecteurBoite = el("dialog", { class: "lecteur lecteur-mail", "aria-label": "Mail" });
      lecteurBoite.addEventListener("click", function (ev) { if (ev.target === lecteurBoite) lecteurBoite.close(); });
      lecteurBoite.addEventListener("close", function () { B.ouvert = null; majLignes(); });
      document.body.appendChild(lecteurBoite);
    }
    var i = B.mails.indexOf(m);
    lecteurBoite.textContent = "";
    lecteurBoite.style.setProperty("--c", couleurBoite(m.ref.boite));
    var feuille = el("div", { class: "lecteur-feuille" }, [
      el("header", { class: "lecteur-haut" }, [
        el("span", { class: "lecteur-boite" }, [el("i", { "aria-hidden": "true" }), m.boite || ""]),
        el("span", { class: "lecteur-pos", text: (i + 1) + " / " + B.mails.length }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mail précédent", disabled: i <= 0, text: "↑", onclick: function () { ouvrirDansBoite(B.mails[i - 1]); } }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mail suivant", disabled: i >= B.mails.length - 1, text: "↓", onclick: function () { ouvrirDansBoite(B.mails[i + 1]); } }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", text: "×", onclick: function () { lecteurBoite.close(); } })
      ])
    ]);
    var zone = el("div", { class: "lect" });
    feuille.appendChild(zone);
    lecteurBoite.appendChild(feuille);
    if (!lecteurBoite.open) lecteurBoite.showModal();
    feuille.scrollTop = 0;
    remplirLecture(zone, m);
  }
  function rendreLecture() {
    var zone = document.getElementById("boite-lecture"); if (!zone) return;
    zone.textContent = "";
    if (!B.ouvert) { zone.appendChild(el("div", { class: "lect-vide" }, [el("p", { text: B.mails.length ? "Choisis un mail dans la liste." : "" })])); return; }
    zone.style.setProperty("--c", couleurBoite(B.ouvert.ref.boite));
    var z = el("div", { class: "lect" }); zone.appendChild(z); zone.scrollTop = 0;
    remplirLecture(z, B.ouvert);
  }
  function remplirLecture(zone, m) {
    var cle = m.ref.boite + "|" + m.ref.id;
    zone.textContent = "";
    // L'en-tête connu par la liste s'affiche tout de suite ; le texte arrive ensuite (comme Evoalys)
    if (!B.cache[cle]) {
      var nomL = nomSeul(m.de), quandL = m.date ? new Date(m.date) : null;
      zone.appendChild(el("div", { class: "lect-outils lect-outils-attente", "aria-hidden": "true" }, [el("span", { class: "lect-fantome" }), el("span", { class: "lect-fantome court" })]));
      zone.appendChild(el("h2", { class: "lect-objet", text: m.objet || "(sans objet)" }));
      zone.appendChild(el("div", { class: "lect-de" }, [
        el("span", { class: "lect-avatar", "aria-hidden": "true", text: initialesMail(m.de).slice(0, 1) }),
        el("div", { class: "lect-qui" }, [el("b", { text: nomL || "(expéditeur inconnu)" }), el("span", { class: "lect-adresse", text: courriels(m.de)[0] || "" }),
          el("span", { class: "lect-dest", text: m.a ? "À : " + m.a : "" })]),
        quandL ? el("time", { class: "lect-date", text: fmt(quandL, { weekday: "short", day: "numeric", month: "short" }) + " " + hm(quandL) }) : null
      ]));
      if (m.extrait) zone.appendChild(el("p", { class: "lect-extrait-attente", text: m.extrait }));
      zone.appendChild(el("div", { class: "lecteur-attente", "aria-label": "Chargement" }, [el("i"), el("i"), el("i"), el("i")]));
    }
    var montrer = function (d) {
      if (!zone.isConnected || (B.ouvert !== m && !(lecteurBoite && lecteurBoite.open))) return;
      zone.textContent = "";
      var type = (dossierDuMail(m) || {}).type || (m.source === "boite" ? typeActuel() : "reception");
      var dossiers = dossiersDe(m.ref.boite).filter(function (x) { return x.id !== m.dossier && ["reception", "archive", "perso", "indesirables"].indexOf(x.type) >= 0; });
      var deplacer = el("select", { class: "lect-deplacer", "aria-label": "Déplacer vers un dossier", onchange: function () {
        var x = dossiers.filter(function (y) { return y.id === deplacer.value; })[0]; if (!x) return;
        rangerDepuisAppli(m, x.type === "reception" ? "reception" : "deplacer", x.id, x.nom);
      } }, [el("option", { value: "", text: "Déplacer…" })].concat(dossiers.map(function (x) { return el("option", { value: x.id, text: x.nom }); })));
      // Dossiers pas encore lus : on les lit une fois (une boîte sans autre dossier que la réception ne doit pas relancer sans fin)
      if (!dossiers.length && !B.dossiers[m.ref.boite]) chargerDossiers(m.ref.boite).then(function (l) { if (l.length && zone.isConnected) montrer(d); });
      var bouton = function (texte, classe, quand, titre) { return el("button", { type: "button", class: classe, text: texte, title: titre || null, onclick: quand }); };
      zone.appendChild(el("div", { class: "lect-outils" }, [
        d.brouillon ? bouton("Reprendre le brouillon", "btn-plein", function () { ecrireMail({ mode: "brouillon", m: m, d: d }); }) : null,
        !d.brouillon ? bouton("Répondre", "btn-plein", function () { ecrireMail({ mode: "repondre", m: m, d: d }); }) : null,
        !d.brouillon ? bouton("Répondre à tous", "btn-contour", function () { ecrireMail({ mode: "repondre_tous", m: m, d: d }); }) : null,
        !d.brouillon ? bouton("Transférer", "btn-contour", function () { ecrireMail({ mode: "transferer", m: m, d: d }); }) : null,
        el("span", { class: "lect-sep lect-rangement", "aria-hidden": "true" }),
        type === "archive" || type === "corbeille" || type === "indesirables" || type === "perso"
          ? bouton("Remettre en réception", "btn-contour lect-rangement", function () { rangerDepuisAppli(m, "reception"); }) : bouton("Archiver", "btn-contour lect-rangement", function () { rangerDepuisAppli(m, "archiver"); }),
        type !== "corbeille" ? bouton("Corbeille", "btn-contour lect-rangement", function () { rangerDepuisAppli(m, "corbeille"); }, "Récupérable dans la corbeille") : null,
        dossiers.length ? deplacer : null,
        bouton(m.important ? "★ Suivi" : "☆ Suivre", "btn-contour lect-rangement" + (m.important ? " actif" : ""), function () { rangerDepuisAppli(m, m.important ? "sans_drapeau" : "drapeau"); montrer(d); }),
        bouton("Non lu", "btn-contour lect-rangement", function () { rangerDepuisAppli(m, "non_lu"); })
      ]));
      zone.appendChild(el("h2", { class: "lect-objet", text: d.objet || m.objet || "(sans objet)" }));
      var nom = nomSeul(d.de || m.de), initiale = (nom.replace(/[^A-Za-zÀ-ÿ0-9]/g, "")[0] || "?").toUpperCase();
      var quand = d.date ? new Date(d.date) : null;
      zone.appendChild(el("div", { class: "lect-de" }, [
        el("span", { class: "lect-avatar", "aria-hidden": "true", text: initiale }),
        el("div", { class: "lect-qui" }, [
          el("b", { text: nom }), el("span", { class: "lect-adresse", text: courriels(d.de || m.de)[0] || "" }),
          el("span", { class: "lect-dest", text: [d.a ? "À : " + d.a : "", d.cc ? "Cc : " + d.cc : ""].filter(Boolean).join("  ·  ") })
        ]),
        quand ? el("time", { class: "lect-date", text: fmt(quand, { weekday: "short", day: "numeric", month: "short", year: quand.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }) + " " + hm(quand) }) : null
      ]));
      if ((d.pieces || []).length) zone.appendChild(el("ul", { class: "lect-pieces" }, d.pieces.map(function (p, n) {
        var b = el("button", { type: "button", class: "lect-piece", title: (genrePiece(p) ? "Aperçu de " : "Ouvrir ") + p.nom, onclick: function () { ouvrirPiece(m, d.pieces, n); } }, [
          el("span", { class: "lect-piece-type", text: (p.nom.split(".").pop() || "").slice(0, 4).toUpperCase() || "FIC" }),
          el("span", { class: "lect-piece-nom", text: p.nom }), el("small", { text: taille(p.taille || 0) })]);
        var t = el("button", { type: "button", class: "lect-piece-dl", title: "Télécharger " + p.nom, "aria-label": "Télécharger " + p.nom, text: "↓",
          onclick: function () { t.disabled = true; telechargerPiece(m, p).then(function () { t.disabled = false; }); } });
        return el("li", { class: "lect-piece-case" }, [b, t]);
      })));
      if (d.html) {
        var distantes = /<img[^>]+src\s*=\s*["']?\s*https?:|url\(\s*['"]?https?:|background\s*=\s*["']?https?:/i.test(d.html);
        var permis = B.imagesOk[cle] || B.imagesOk[courriels(d.de)[0]];
        if (distantes && !permis) zone.appendChild(el("p", { class: "lect-images" }, [
          el("span", { text: "Images distantes masquées (elles peuvent signaler à l'expéditeur que tu as ouvert le mail)." }),
          bouton("Afficher les images", "btn-texte", function () { B.imagesOk[cle] = true; montrer(d); }),
          bouton("Toujours pour cet expéditeur", "btn-texte", function () { B.imagesOk[courriels(d.de)[0]] = true; montrer(d); })]));
        zone.appendChild(cadreMail(d, distantes && permis));
      } else zone.appendChild(el("div", { class: "lecteur-texte lect-texte", text: d.texte || "(mail sans texte)" }));
      zone.appendChild(el("div", { class: "lect-victor" }, S.invite ? [
        // Membre invité : pas de Victor ; la tâche va dans le projet ouvert, à son nom
        B.projet ? bouton("En faire une tâche", "btn-texte", function () {
          creerTache({ titre: (m.objet || "Mail") + " – " + nomSeul(m.de), activite_id: B.projet.a.id, priorite: "moyenne", pour: S.moi, echeance: isoJour(new Date()) });
        }) : null,
        d.lien ? el("a", { class: "btn-texte", href: d.lien, target: "_blank", rel: "noopener", text: "Ouvrir dans " + nomWeb(m) + " ↗" }) : null
      ] : [
        bouton("Répondre avec Victor", "btn-texte", function () { fermerLecteurBoite(); direAVictor("Réponds à " + nomSeul(m.de) + " au sujet de « " + (m.objet || "") + " » : ", false); }),
        bouton("En faire une tâche", "btn-texte", function () { fermerLecteurBoite(); direAVictor("Ajoute une tâche : " + (m.objet || ""), false); }),
        d.lien ? el("a", { class: "btn-texte", href: d.lien, target: "_blank", rel: "noopener", text: "Ouvrir dans " + nomWeb(m) + " ↗" }) : null
      ]));
    };
    if (B.cache[cle]) { montrer(B.cache[cle]); prechargerSuivants(m); return; }
    lecture(m).then(function (d) { montrer(d); prechargerSuivants(m); })
      .catch(function (e) { if (!zone.isConnected) return; zone.textContent = ""; zone.appendChild(el("p", { class: "lecteur-absent", text: "Lecture impossible : " + e.message })); });
  }
  // Lecture d'un mail : une seule demande à la fois par mail, gardée en mémoire (80 mails au plus)
  var lecturesEnCours = {}, ordreCache = [];
  function lecture(m) {
    var cle = m.ref.boite + "|" + m.ref.id;
    if (B.cache[cle]) return Promise.resolve(B.cache[cle]);
    if (lecturesEnCours[cle]) return lecturesEnCours[cle];
    var p = appelMessagerie({ action: "lire", boite: m.ref.boite, id: m.ref.id, dossier: m.dossier }).then(function (d) {
      B.cache[cle] = d; ordreCache.push(cle);
      while (ordreCache.length > 80) delete B.cache[ordreCache.shift()];
      return d;
    });
    lecturesEnCours[cle] = p;
    var fin = function () { delete lecturesEnCours[cle]; };
    p.then(fin, fin);
    return p;
  }
  function precharger(m) { if (m && m.ref) lecture(m).catch(function () { /* lu plus tard */ }); }
  function prechargerSuivants(m) { var i = B.mails.indexOf(m); if (i >= 0) { precharger(B.mails[i + 1]); precharger(B.mails[i + 2]); } }
  // Le mail tel qu'il a été mis en forme, isolé dans un cadre : pas de script, liens dans un nouvel onglet, images distantes sur demande
  function cadreMail(d, images) {
    var html = String(d.html || "").replace(/cid:([^"'\s)>]+)/gi, function (t, c) {
      var k = c; try { k = decodeURIComponent(c); } catch (e) { /* tel quel */ }
      return (d.images && (d.images[k] || d.images[c])) || t;
    // Liens « target=_self » (Stripe…) : ils s'ouvraient dans le cadre, sans JavaScript (« You need to enable JavaScript ») -> nouvel onglet
    }).replace(/(<(?:a|area|form)\b[^>]*?)\s(?:target|formtarget)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "$1");
    var ext = images ? " https: http:" : "";
    var tete = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'' + ext + '; img-src data:' + ext +
      '; font-src data:' + ext + '"><base target="_blank"><style>html{background:#fff;color:#1d1c19}body{margin:0;padding:18px 20px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere;overflow-x:auto}' +
      'img{max-width:100%;height:auto}pre{white-space:pre-wrap}blockquote{margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex;color:#555}a{color:#3a5bd9}</style>';
    var doc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, function (x) { return x + tete; }) : "<!doctype html><html><head>" + tete + "</head><body>" + html + "</body></html>";
    var f = el("iframe", { class: "lect-cadre", title: "Contenu du mail", sandbox: "allow-same-origin allow-popups allow-popups-to-escape-sandbox", referrerpolicy: "no-referrer" });
    f.srcdoc = doc;
    var ajuster = function () { try { var h = f.contentDocument.documentElement.scrollHeight; if (h) f.style.height = h + 4 + "px"; } catch (e) { /* cadre fermé */ } };
    f.addEventListener("load", function () {
      ajuster();
      try { if (window.ResizeObserver) new ResizeObserver(ajuster).observe(f.contentDocument.body); } catch (e) { /* sans suivi */ }
      setTimeout(ajuster, 400);
    });
    return f;
  }
  // Pièces jointes : aperçu (images, PDF, texte, audio, vidéo) avec Télécharger ; contenu gardé le temps de la session
  var PIECES = {};
  function genrePiece(p, type) {
    var t = String(type || p.type || "").toLowerCase(), ext = (String(p.nom || "").split(".").pop() || "").toLowerCase();
    if (/^image\/(png|jpe?g|gif|webp|bmp|svg\+xml|avif)$/.test(t) || /^(png|jpe?g|gif|webp|bmp|svg|avif)$/.test(ext)) return "image";
    if (t === "application/pdf" || ext === "pdf") return "pdf";
    if (/^(docx|docm|dotx)$/.test(ext) || t === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "word";
    if (/^(xlsx|xlsm|xls|ods|csv)$/.test(ext) || /^(application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|text\/csv)$/.test(t)) return "tableur";
    if (/^(pptx|ppsx|pptm)$/.test(ext) || t === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "diapo";
    if (/^text\/plain$/.test(t) || /^(txt|log|md|ics|vcf)$/.test(ext)) return "texte";
    if (/^audio\//.test(t) || /^(mp3|m4a|wav|ogg)$/.test(ext)) return "audio";
    if (/^video\/(mp4|webm|quicktime)$/.test(t) || /^(mp4|webm|mov)$/.test(ext)) return "video";
    return "";
  }
  function typeApercu(genre, p, type) {
    var ext = (String(p.nom || "").split(".").pop() || "").toLowerCase();
    if (genre === "pdf") return "application/pdf";
    if (genre === "texte") return "text/plain;charset=utf-8";
    if (genre === "image") return /^image\//.test(type) ? type : ext === "svg" ? "image/svg+xml" : "image/" + (ext === "jpg" ? "jpeg" : ext);
    return type || "application/octet-stream";
  }
  function chargerPiece(m, p) {
    var cle = m.ref.boite + "|" + m.ref.id + "|" + p.id;
    if (!PIECES[cle]) PIECES[cle] = appelMessagerie({ action: "piece", boite: m.ref.boite, id: m.ref.id, piece: p.id, dossier: m.dossier }).then(function (x) {
      var bin = atob(x.contenu), o = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
      var type = x.type || p.type || "", genre = genrePiece(p, type);
      // Type imposé par le cockpit : un fichier qui se dit PDF ou image ne s'affiche jamais comme une page web
      return { nom: x.nom || p.nom, genre: genre, octets: o, url: URL.createObjectURL(new Blob([o], { type: typeApercu(genre, p, type) })) };
    }).catch(function (e) { delete PIECES[cle]; throw e; });
    return PIECES[cle];
  }
  function telechargerPiece(m, p) {
    return chargerPiece(m, p).then(function (f) {
      var url = URL.createObjectURL(new Blob([f.octets], { type: "application/octet-stream" }));
      var a = el("a", { href: url, download: f.nom }); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }).catch(function (e) { signaler("Pièce non téléchargée : " + e.message); });
  }
  // Word, Excel, PowerPoint : lus dans le navigateur (le fichier ne part nulle part), bibliothèques chargées au premier besoin
  var BIBLIOS = {
    jszip: { url: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", sri: "sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG" },
    docx: { url: "https://cdn.jsdelivr.net/npm/docx-preview@0.3.5/dist/docx-preview.min.js", sri: "sha384-XETEC39BEI+1nILZ5N2gFQcu6ii4k3avoqyi4YwQMbs29xkt01EKMqd9rFvic0Wu", avant: "jszip" },
    xlsx: { url: "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", sri: "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw" }
  };
  function biblio(nom) {
    var b = BIBLIOS[nom];
    if (!b.promesse) b.promesse = (b.avant ? biblio(b.avant) : Promise.resolve()).then(function () {
      return new Promise(function (ok, ko) {
        var s = el("script", { src: b.url, integrity: b.sri, crossorigin: "anonymous" });
        s.onload = ok; s.onerror = function () { b.promesse = null; ko(new Error("lecteur de fichier indisponible (connexion ?)")); };
        document.head.appendChild(s);
      });
    });
    return b.promesse;
  }
  // Cadre isolé (aucun script n'y tourne) ; le cockpit y écrit le rendu
  function cadreApercu(scene, style) {
    return new Promise(function (ok) {
      var f = el("iframe", { class: "apercu-bureau", title: "Aperçu", sandbox: "allow-same-origin allow-popups allow-popups-to-escape-sandbox", referrerpolicy: "no-referrer" });
      f.addEventListener("load", function () { ok(f.contentDocument); }, { once: true });
      f.srcdoc = "<!doctype html><html><head><meta charset='utf-8'><base target='_blank'><style>" + style + "</style></head><body></body></html>";
      scene.appendChild(f);
    });
  }
  var STYLE_TABLEUR = "body{margin:0;font:13px/1.4 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c19;background:#fff}"
    + "nav{position:sticky;top:0;display:flex;gap:4px;padding:8px;background:#f4f3f0;border-bottom:1px solid #e3e1dc;overflow-x:auto}"
    + "nav button{border:1px solid #d8d5ce;background:#fff;border-radius:6px;padding:4px 10px;font:inherit;cursor:pointer;white-space:nowrap}"
    + "nav button.actif{background:#1d1c19;color:#fff;border-color:#1d1c19}"
    + "table{border-collapse:collapse;margin:0}td{border:1px solid #e3e1dc;padding:3px 8px;white-space:nowrap;max-width:420px;overflow:hidden;text-overflow:ellipsis}"
    + "tr:first-child td{background:#f8f7f5;font-weight:600}.note{padding:8px 12px;color:#7e7c77}";
  var STYLE_DIAPO = "body{margin:0;padding:20px;font:15px/1.45 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c19;background:#f1f0ed}"
    + "section{max-width:860px;aspect-ratio:16/9;margin:0 auto 18px;padding:28px 36px;background:#fff;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,.12);overflow:auto;box-sizing:border-box}"
    + "small{display:block;font:600 11px monospace;color:#9a978f;margin-bottom:10px}p{margin:0 0 8px}p:first-of-type{font-size:22px;font-weight:700}"
    + "img{max-width:46%;max-height:220px;float:right;margin:0 0 10px 14px;border-radius:4px}";
  function apercuBureau(f, scene, toujours) {
    var echec = function (e) {
      if (!toujours()) return;
      scene.textContent = "";
      scene.appendChild(el("div", { class: "apercu-vide" }, [
        el("p", { text: "Aperçu impossible pour ce fichier (" + e.message + "). Télécharge-le pour l'ouvrir." })]));
    };
    scene.appendChild(el("p", { class: "apercu-msg", text: "Préparation de l'aperçu…" }));
    var octets = f.octets;
    if (f.genre === "word") return biblio("docx").then(function () {
      if (!toujours()) return;
      scene.textContent = "";
      return cadreApercu(scene, "body{margin:0;background:#f1f0ed}.docx-wrapper{background:#f1f0ed!important;padding:20px 0!important}.docx-wrapper>section.docx{box-shadow:0 1px 3px rgba(0,0,0,.15)!important;margin-bottom:20px!important}")
        .then(function (doc) {
          return window.docx.renderAsync(octets, doc.body, doc.head, { inWrapper: true, ignoreLastRenderedPageBreak: true, useBase64URL: true, renderComments: false });
        }).then(function () { ajusterPages(scene); });
    }).catch(echec);
    if (f.genre === "tableur") return biblio("xlsx").then(function () {
      if (!toujours()) return;
      var classeur = window.XLSX.read(octets, { type: "array", cellDates: true, sheetRows: 1001, dense: true });
      scene.textContent = "";
      return cadreApercu(scene, STYLE_TABLEUR).then(function (doc) {
        var nav = doc.createElement("nav"), zone = doc.createElement("div");
        var montrer = function (nom, bouton) {
          Array.prototype.forEach.call(nav.children, function (b) { b.className = b === bouton ? "actif" : ""; });
          var feuille = classeur.Sheets[nom], ref = feuille && feuille["!ref"];
          zone.innerHTML = ref ? window.XLSX.utils.sheet_to_html(feuille, { header: "", footer: "" }) : "<p class='note'>Feuille vide.</p>";
          zone.querySelectorAll("script,iframe,object,embed").forEach(function (x) { x.remove(); });
          if (ref && window.XLSX.utils.decode_range(ref).e.r >= 1000) { var n = doc.createElement("p"); n.className = "note"; n.textContent = "Seules les 1 000 premières lignes sont affichées. Télécharge le fichier pour tout voir."; zone.appendChild(n); }
        };
        classeur.SheetNames.forEach(function (nom, i) {
          var b = doc.createElement("button"); b.type = "button"; b.textContent = nom;
          b.addEventListener("click", function () { montrer(nom, b); });
          nav.appendChild(b);
          if (i === 0) montrer(nom, b);
        });
        if (classeur.SheetNames.length > 1) doc.body.appendChild(nav);
        doc.body.appendChild(zone);
      });
    }).catch(echec);
    // PowerPoint : texte et images de chaque diapositive, dans l'ordre
    return biblio("jszip").then(function () { return window.JSZip.loadAsync(octets); }).then(function (zip) {
      var noms = Object.keys(zip.files).filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); })
        .sort(function (a, b) { return +a.match(/\d+/)[0] - +b.match(/\d+/)[0]; });
      if (!noms.length) throw new Error("aucune diapositive trouvée");
      return Promise.all(noms.map(function (nom) {
        var liens = nom.replace("slides/", "slides/_rels/") + ".rels";
        return Promise.all([zip.file(nom).async("string"), zip.file(liens) ? zip.file(liens).async("string") : ""]).then(function (r) {
          var xml = new DOMParser().parseFromString(r[0], "application/xml");
          var textes = Array.prototype.map.call(xml.getElementsByTagNameNS("*", "p"), function (p) {
            return Array.prototype.map.call(p.getElementsByTagNameNS("*", "t"), function (t) { return t.textContent; }).join("");
          }).filter(function (t) { return t.trim(); });
          var image = null;
          if (r[1]) {
            var rel = new DOMParser().parseFromString(r[1], "application/xml");
            var cible = Array.prototype.map.call(rel.getElementsByTagName("Relationship"), function (x) { return x.getAttribute("Target") || ""; })
              .filter(function (t) { return /\.(png|jpe?g|gif)$/i.test(t); })[0];
            var chemin = cible ? "ppt/" + cible.replace(/^\.\.\//, "") : null;
            if (chemin && zip.file(chemin)) image = zip.file(chemin).async("base64").then(function (b) {
              return "data:image/" + (/png$/i.test(chemin) ? "png" : /gif$/i.test(chemin) ? "gif" : "jpeg") + ";base64," + b;
            });
          }
          return Promise.resolve(image).then(function (img) { return { textes: textes, image: img }; });
        });
      }));
    }).then(function (diapos) {
      if (!toujours()) return;
      scene.textContent = "";
      return cadreApercu(scene, STYLE_DIAPO).then(function (doc) {
        diapos.forEach(function (d, i) {
          var s = doc.createElement("section"), n = doc.createElement("small");
          n.textContent = "Diapositive " + (i + 1) + " / " + diapos.length; s.appendChild(n);
          if (d.image) { var img = doc.createElement("img"); img.src = d.image; img.alt = ""; s.appendChild(img); }
          d.textes.forEach(function (t) { var p = doc.createElement("p"); p.textContent = t; s.appendChild(p); });
          if (!d.textes.length && !d.image) { var v = doc.createElement("p"); v.textContent = "(diapositive sans texte)"; s.appendChild(v); }
          doc.body.appendChild(s);
        });
      });
    }).catch(echec);
  }
  // Pages Word plus larges que l'écran (téléphone) : réduites pour tenir en largeur
  function ajusterPages(scene) {
    var f = scene.querySelector("iframe"); if (!f) return;
    try {
      var doc = f.contentDocument, page = doc.querySelector("section.docx");
      if (!page) return;
      var large = page.offsetWidth + 20, dispo = f.clientWidth;
      if (large > dispo) doc.body.style.zoom = String((dispo - 8) / large);
    } catch (e) { /* cadre fermé */ }
  }
  var apercuPiece = null;
  function ouvrirPiece(m, pieces, n) {
    var p = pieces[n];
    if (!apercuPiece) {
      apercuPiece = el("dialog", { class: "apercu-piece", "aria-label": "Pièce jointe" });
      apercuPiece.addEventListener("click", function (ev) { if (ev.target === apercuPiece || ev.target.classList.contains("apercu-scene")) apercuPiece.close(); });
      apercuPiece.addEventListener("keydown", function (ev) {
        ev.stopPropagation();
        if (ev.key === "ArrowLeft" && apercuPiece.precedent) apercuPiece.precedent();
        else if (ev.key === "ArrowRight" && apercuPiece.suivant) apercuPiece.suivant();
      });
      apercuPiece.addEventListener("close", function () { apercuPiece.textContent = ""; apercuPiece.jeton = null; });
      document.body.appendChild(apercuPiece);
    }
    var dlg = apercuPiece, jeton = {};
    dlg.jeton = jeton;
    dlg.precedent = n > 0 ? function () { ouvrirPiece(m, pieces, n - 1); } : null;
    dlg.suivant = n < pieces.length - 1 ? function () { ouvrirPiece(m, pieces, n + 1); } : null;
    var scene = el("div", { class: "apercu-scene" }, [el("p", { class: "apercu-msg", text: "Chargement…" })]);
    var btnDl = el("button", { type: "button", class: "btn-plein", text: "Télécharger", onclick: function () { btnDl.disabled = true; telechargerPiece(m, p).then(function () { btnDl.disabled = false; }); } });
    var btnOnglet = el("button", { type: "button", class: "btn-contour apercu-onglet", text: "Ouvrir dans un onglet" });
    btnOnglet.hidden = true;
    dlg.textContent = "";
    dlg.appendChild(el("header", { class: "apercu-haut" }, [
      el("div", { class: "apercu-titre" }, [el("b", { text: p.nom }), el("small", { text: taille(p.taille || 0) + (pieces.length > 1 ? "  ·  " + (n + 1) + " / " + pieces.length : "") })]),
      pieces.length > 1 ? el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Pièce précédente", disabled: n <= 0, text: "←", onclick: function () { if (dlg.precedent) dlg.precedent(); } }) : null,
      pieces.length > 1 ? el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Pièce suivante", disabled: n >= pieces.length - 1, text: "→", onclick: function () { if (dlg.suivant) dlg.suivant(); } }) : null,
      btnOnglet, btnDl,
      el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", text: "×", onclick: function () { dlg.close(); } })
    ]));
    dlg.appendChild(scene);
    if (!dlg.open) dlg.showModal();
    btnDl.focus();
    chargerPiece(m, p).then(function (f) {
      if (dlg.jeton !== jeton) return;
      scene.textContent = "";
      if (f.genre === "pdf" || f.genre === "image") { btnOnglet.hidden = false; btnOnglet.onclick = function () { window.open(f.url, "_blank"); }; }
      if (f.genre === "image") scene.appendChild(el("img", { class: "apercu-image", src: f.url, alt: f.nom }));
      else if (f.genre === "pdf") scene.appendChild(el("iframe", { class: "apercu-pdf", src: f.url, title: f.nom }));
      else if (f.genre === "texte") scene.appendChild(el("pre", { class: "apercu-texte", text: new TextDecoder("utf-8").decode(f.octets.subarray(0, 400000)) }));
      else if (f.genre === "audio") scene.appendChild(el("audio", { class: "apercu-audio", src: f.url, controls: true }));
      else if (f.genre === "video") scene.appendChild(el("video", { class: "apercu-video", src: f.url, controls: true, playsinline: true }));
      else if (f.genre === "word" || f.genre === "tableur" || f.genre === "diapo") return apercuBureau(f, scene, function () { return dlg.jeton === jeton; });
      else scene.appendChild(el("div", { class: "apercu-vide" }, [
        el("span", { class: "lect-piece-type", text: (f.nom.split(".").pop() || "").slice(0, 4).toUpperCase() || "FIC" }),
        el("p", { text: "Pas d'aperçu possible pour ce type de fichier." }),
        el("button", { type: "button", class: "btn-plein", text: "Télécharger", onclick: function () { telechargerPiece(m, p); } })]));
    }).catch(function (e) {
      if (dlg.jeton !== jeton) return;
      scene.textContent = ""; scene.appendChild(el("p", { class: "apercu-msg", text: "Pièce non chargée : " + e.message }));
    });
  }

  // Entrer dans un contexte (page Mails ou une source d'un projet) : la liste repart de zéro si on change de contexte
  function contexteBoite(a, i) {
    var cle = a ? "projet:" + a.id + ":" + i : "page", src = a ? sourcesMail(a)[i] : null;
    if (B.contexte === cle) return false;
    B.contexte = cle; B.projet = a ? { a: a, source: src, i: i } : null;
    B.mails = []; B.suites = {}; B.ouvert = null; B.q = ""; B.erreurs = {}; B.etat = ""; B.cle++;
    B.boite = src ? src.boite : lirePref("boite-filtre", "tout"); B.dossier = "";
    return true;
  }
  function chargerSource() {
    var src = B.projet && B.projet.source;
    if (!src || !src.dossier) { chargerBoite(); if (src) chargerDossiers(src.boite); return; }
    B.etat = "charge"; rendreBoite();
    chargerDossiers(src.boite).then(function (l) {
      var d = l.filter(function (x) { return x.nom === src.dossier || x.id === src.dossier; })[0];
      if (!d) { B.etat = "erreur"; B.message = "dossier « " + src.dossier + " » introuvable dans " + nomBoite(src.boite); rendreBoite(); return; }
      B.dossier = d.id; chargerBoite();
    });
  }
  function vueBoite(a) {
    if (a && S.invite && !sourcesMail(a).length) {
      return el("section", { class: "section boite-a-relier" }, [
        el("h2", { text: "Ta boîte mail ici" }),
        el("p", { text: S.mesComptes ? "Relie ta boîte (adresse du club, Gmail ou Outlook) pour lire et envoyer tes mails depuis le cockpit. Tu es seul à la voir." : "Chargement…" }),
        S.mesComptes ? el("a", { class: "btn-plein", href: "#mes-comptes", text: "Relier ma boîte" }) : null
      ]);
    }
    var f = document.createDocumentFragment(), sources = a ? sourcesMail(a) : [];
    if (a) {
      var i = Math.min(+lirePref("mails-" + a.id, "0") || 0, Math.max(0, sources.length - 1));
      contexteBoite(a, i);
      f.appendChild(el("div", { class: "boite-sources" }, [
        sources.length > 1 ? el("nav", { class: "boite-onglets", "aria-label": "Sources des mails du projet" }, sources.map(function (x, j) {
          return el("button", { type: "button", class: "filtre", style: "--c:" + couleurBoite(x.boite), "aria-pressed": j === B.projet.i ? "true" : "false",
            onclick: function () { if (j === B.projet.i) return; ecrirePref("mails-" + a.id, String(j)); dessiner(); } }, [nomSourceMail(x)]);
        })) : el("p", { class: "boite-source-seule", text: sources[0] ? nomSourceMail(sources[0]) : "" })
      ]));
    } else {
      contexteBoite(null);
      f.appendChild(el("header", { class: "boite-tete" }, [
        el("div", {}, [el("p", { class: "surtitre", text: "Messagerie" }), el("h1", { text: "Mails" })])
      ]));
    }
    f.appendChild(el("div", { class: "boite-choix", id: "boite-choix" }));
    f.appendChild(el("div", { class: "boite-ruban", id: "boite-ruban", role: "toolbar", "aria-label": "Actions sur les mails" }));
    var champ = el("input", { type: "search", id: "boite-q", value: B.q, placeholder: "Rechercher (expéditeur, objet, texte)", "aria-label": "Rechercher dans les mails", enterkeyhint: "search" });
    // Largeur de la liste réglable en tirant son bord droit (gardée sur l'appareil), comme Evoalys
    var sep = el("div", { class: "boite-sep", role: "separator", "aria-orientation": "vertical", title: "Tirer pour élargir la liste (double-clic : largeur d'origine)",
      ondblclick: function () { ecrirePref("mails-largeur", ""); sep.parentNode.style.removeProperty("--l"); placerRedaction(); },
      onpointerdown: function (ev) {
        var client = sep.parentNode, liste = client.querySelector(".client-liste"); if (!liste) return;
        ev.preventDefault(); sep.setPointerCapture(ev.pointerId); sep.classList.add("tire");
        var x0 = ev.clientX, l0 = liste.getBoundingClientRect().width;
        var bouge = function (e) { client.style.setProperty("--l", Math.round(Math.max(300, Math.min(760, l0 + e.clientX - x0))) + "px"); placerSep(); placerRedaction(); };
        var fin = function () { sep.classList.remove("tire"); sep.removeEventListener("pointermove", bouge); sep.removeEventListener("pointerup", fin); ecrirePref("mails-largeur", client.style.getPropertyValue("--l")); };
        sep.addEventListener("pointermove", bouge); sep.addEventListener("pointerup", fin);
      } });
    var largeur = lirePref("mails-largeur", "");
    f.appendChild(el("div", { class: "client" + (B.projet ? " en-projet" + (B.projet.source.dossier ? " sans-dossiers" : "") : ""), style: largeur ? "--l:" + largeur : null }, [
      sep,
      el("aside", { class: "client-dossiers", id: "boite-dossiers", "aria-label": "Boîtes et dossiers" }),
      el("section", { class: "client-liste", "aria-label": "Mails" }, [
        el("div", { class: "client-liste-tete" }, [
          el("div", { class: "client-titre" }, [el("h2", { id: "boite-titre" }), el("p", { class: "boite-compte", id: "boite-compte" })])
        ]),
        el("form", { class: "boite-cherche", role: "search", onsubmit: function (ev) { ev.preventDefault(); B.q = champ.value.trim(); B.ouvert = null; B.coches = {}; rendreLecture(); chargerBoite(); } }, [
          champ, el("button", { type: "submit", class: "btn-contour", text: "Chercher" })]),
        el("div", { class: "boite-filtres", id: "boite-filtres" }),
        el("div", { id: "boite-liste", "aria-live": "polite" })
      ]),
      el("article", { class: "client-lecture", id: "boite-lecture", "aria-label": "Lecture" })
    ]));
    champ.addEventListener("search", function () { if (!champ.value && B.q) { B.q = ""; chargerBoite(); } });
    suggestionsRecherche(champ);
    setTimeout(function () {
      rendreDossiers(); rendreLecture();
      if (!B.mails.length && B.etat !== "charge") (B.projet ? chargerSource() : chargerBoite()); else rendreBoite();
      if (!B.projet) { listeBoites().forEach(function (b, i) { setTimeout(function () { chargerDossiers(b.email); }, i * 150); }); prechargerReceptions(); }
      ajusterClient(); placerSep();
    }, 0);
    return el("div", { class: "page-boite" + (a ? " page-boite-projet" : "") }, [f]);
  }

  // Rédaction : nouveau, répondre, répondre à tous, transférer, brouillon repris ; signature de la boîte ajoutée ;
  // pièces jointes (glisser ou choisir) ; brouillon enregistré dans la boîte ; envoi seulement sur clic.
  var redaction = null;
  function ouvrirRedaction(o) { return ecrireMail(o && o.reponse ? { mode: "repondre", m: o.reponse } : o || {}); }
  function placerSep() {
    var sep = document.querySelector(".client > .boite-sep"), liste = document.querySelector(".client > .client-liste");
    if (!sep || !liste) return;
    sep.style.left = (liste.offsetLeft + liste.offsetWidth - 3) + "px";
  }
  window.addEventListener("resize", function () { placerSep(); });
  // Fenêtre d'écriture posée sur le volet de lecture (non modale : la liste reste utilisable) ; réduite = petite barre en bas
  function placerRedaction() {
    if (!redaction || !redaction.classList.contains("dans-volet")) return;
    var v = document.getElementById("boite-lecture");
    if (!v || !v.offsetParent) { redaction.classList.add("reduite"); return; }
    var r = (redaction.classList.contains("plein") ? (v.closest(".client") || v) : v).getBoundingClientRect();
    var haut = Math.max(8, r.top), bas = Math.min(innerHeight - 8, r.bottom);
    redaction.style.setProperty("--rx", r.left + "px"); redaction.style.setProperty("--ry", haut + "px");
    redaction.style.setProperty("--rw", r.width + "px"); redaction.style.setProperty("--rh", Math.max(320, bas - haut) + "px");
  }
  function poserReduit(oui) {
    if (!redaction || !redaction.open || !redaction.classList.contains("dans-volet")) return;
    redaction.classList.toggle("reduite", oui);
    var b = redaction.querySelector(".redaction-reduire"); if (b) b.textContent = oui ? "Rouvrir" : "Réduire";
    if (!oui) placerRedaction();
  }
  window.addEventListener("resize", placerRedaction);
  window.addEventListener("hashchange", function () { setTimeout(placerRedaction, 80); });
  window.addEventListener("scroll", placerRedaction, { passive: true });
  function ecrireMail(o) {
    if (!redaction) {
      redaction = el("dialog", { class: "redaction", "aria-label": "Message" });
      redaction.addEventListener("cancel", function (ev) { if (redaction.quitter) { ev.preventDefault(); redaction.quitter(); } });
      document.body.appendChild(redaction);
    }
    // Un message déjà en cours (même réduit) : on le remontre plutôt que de le perdre
    if (redaction.open) { poserReduit(false); signaler("Un message est déjà en cours : envoie-le ou ferme-le d'abord."); return; }
    // Comme Evoalys : sur grand écran, la page Mails ouverte, on écrit dans le volet de lecture (Réduire, Plein écran)
    var volet = document.getElementById("boite-lecture");
    var surVolet = !!(LARGE.matches && volet && volet.offsetParent);
    var mode = o.mode || "nouveau", m = o.m || null, d = o.d || {}, boites = listeBoites(), moi = miennes();
    var de = el("select", { "aria-label": "Envoyer depuis" }, boites.map(function (x) { return el("option", { value: x.email, text: x.nom + " · " + x.email }); }));
    de.value = m ? m.ref.boite : o.de || (B.boite !== "tout" ? B.boite : boites[0].email);
    var expediteur = courriels(d.de || (m && m.de))[0] || "";
    var pasMoi = function (l) { return l.filter(function (x, i) { return moi.indexOf(x) < 0 && l.indexOf(x) === i; }); };
    var versA = [], versCc = [];
    if (mode === "repondre") versA = moi.indexOf(expediteur) >= 0 ? courriels(d.a || (m && m.a)) : [expediteur];
    if (mode === "repondre_tous") { versA = pasMoi([expediteur].concat(courriels(d.a || (m && m.a)))); versCc = pasMoi(courriels(d.cc)).filter(function (x) { return versA.indexOf(x) < 0; }); }
    if (mode === "brouillon") { versA = courriels(d.a); versCc = courriels(d.cc); }
    if (mode === "nouveau" && o.a) versA = courriels(o.a); // mail préparé (ex. envoi d'une facture)
    var objetOrigine = d.objet || (m && m.objet) || "";
    var objetInitial = mode === "repondre" || mode === "repondre_tous" ? (/^\s*(re|rép|réf)\s*:/i.test(objetOrigine) ? objetOrigine : "Re: " + objetOrigine)
      : mode === "transferer" ? (/^\s*(tr|fwd?)\s*:/i.test(objetOrigine) ? objetOrigine : "Tr : " + objetOrigine) : mode === "brouillon" ? objetOrigine : o.objet || "";
    // À, Cc et Cci : chaque adresse validée (Entrée, virgule, choix dans la liste) devient une bulle bleue (3 décembre 2026)
    var a = champBulles(versA, "Destinataires", "À");
    var cc = champBulles(versCc, "Copie", "Cc"), cci = champBulles([], "Copie cachée", "Cci");
    var objet = el("input", { type: "text", value: objetInitial, placeholder: "Objet", "aria-label": "Objet" });
    var texte = el("textarea", { rows: "12", placeholder: "Ton message… (la signature de la boîte est ajoutée automatiquement)", "aria-label": "Message" });
    if (mode === "brouillon") texte.value = d.texte || "";
    if (mode === "nouveau" && o.texte) texte.value = o.texte;
    var info = el("p", { class: "redaction-info" });
    var pieces = (o.pieces || []).slice(), listePieces = el("ul", { class: "redaction-pieces" });
    // Pièces du mail transféré ou du brouillon repris : elles partent avec le message, sauf celles retirées ici (2 décembre 2026)
    var dOrigine = (mode === "transferer" || mode === "brouillon" ? d.pieces || [] : []).slice();
    var fichier = el("input", { type: "file", multiple: true, hidden: true, onchange: function () { ajouterFichiers(fichier.files); fichier.value = ""; } });
    var brouillonId = null, pret = Promise.resolve(), change = false;
    if (mode === "brouillon" && m) pret = appelMessagerie({ action: "brouillon_de", boite: m.ref.boite, id: m.ref.id, dossier: m.dossier })
      .then(function (r) { brouillonId = r.brouillon_id || null; }).catch(function () { brouillonId = null; });
    var lignesCc = el("div", { class: "redaction-cc", hidden: !versCc.length }, [
      el("div", { class: "redaction-champ" }, [el("span", { text: "Cc" }), cc.bloc]),
      el("div", { class: "redaction-champ" }, [el("span", { text: "Cci" }), cci.bloc])]);
    var majInfo = function (t) {
      info.textContent = t || ((S.invite ? "" : "Signé avec ta signature " + nomBoite(de.value) + ". ") + (mode === "transferer" ? "Le mail d'origine part en entier sous ton texte" + (dOrigine.length ? ", avec ses pièces jointes. " : ". ") : mode === "repondre" || mode === "repondre_tous" ? "Les messages précédents partent sous ton texte. " : "")
        + "Rien ne part avant ton clic sur Envoyer.");
    };
    de.addEventListener("change", function () { majInfo(); });
    majInfo();
    function rendrePieces() {
      listePieces.textContent = "";
      dOrigine.forEach(function (p, i) {
        listePieces.appendChild(el("li", { class: "origine" }, [el("span", { text: p.nom }), el("small", { text: taille(p.taille || 0) }),
          el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Retirer " + p.nom, text: "×", onclick: function () { dOrigine.splice(i, 1); change = true; rendrePieces(); majInfo(); } })]));
      });
      pieces.forEach(function (p, i) {
        listePieces.appendChild(el("li", {}, [el("span", { text: p.nom }), el("small", { text: taille(p.taille) }),
          el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Retirer " + p.nom, text: "×", onclick: function () { pieces.splice(i, 1); change = true; rendrePieces(); } })]));
      });
    }
    function ajouterFichiers(liste) {
      Array.prototype.forEach.call(liste || [], function (f) {
        var total = pieces.reduce(function (s, p) { return s + p.taille; }, 0) + f.size;
        if (total > 15 * 1048576) { signaler("Pièces jointes limitées à 15 Mo au total"); return; }
        var lecture = new FileReader();
        lecture.onload = function () { pieces.push({ nom: f.name, type: f.type || "application/octet-stream", taille: f.size, contenu: String(lecture.result).split(",")[1] || "" }); change = true; rendrePieces(); };
        lecture.readAsDataURL(f);
      });
    }
    rendrePieces();
    var assistant = assistantRedaction(texte, function () {
      return { a: a.value, objet: objet.value, mode: mode, origine: mode !== "nouveau" && mode !== "brouillon" ? String(d.texte || "").slice(0, 8000) : "" };
    });
    // Suggestions sous À, Cc et Cci : tous les contacts, quelle que soit la boîte choisie dans « De »
    [a, cc, cci].forEach(function (c) { suggestionsDestinataires(c.input, function () { return courriels(a.value + "," + cc.value + "," + cci.value).concat(moi); }); });
    carnetAdresses();   // prépare (ou rafraîchit) le carnet pendant que la fenêtre s'ouvre
    var corps = function (action) {
      return { action: action, boite: de.value, mode: mode === "brouillon" ? "nouveau" : mode, origine: m && mode !== "nouveau" && mode !== "brouillon" ? m.ref.id : null,
        dossier: m ? m.dossier : "", a: a.value, cc: cc.value, cci: cci.value, objet: objet.value, texte: texte.value,
        pieces: pieces.map(function (p) { return { nom: p.nom, type: p.type, contenu: p.contenu }; }), brouillon_id: brouillonId,
        garder: mode === "transferer" || mode === "brouillon" ? dOrigine.map(function (p) { return p.nom; }) : null, reprise: mode === "brouillon" };
    };
    var envoyer = el("button", { type: "submit", class: "btn-plein", text: "Envoyer" });
    var garder = el("button", { type: "button", class: "btn-contour", text: "Enregistrer le brouillon" });
    // Un seul envoi ou enregistrement à la fois : un double appui, Cmd+Entrée répété ou une fermeture tapée deux fois
    // ne doivent jamais faire partir deux mails ni créer deux brouillons (2 décembre 2026).
    var enCours = false, envoye = false;
    var occupe = function (oui) { enCours = oui; envoyer.disabled = oui; garder.disabled = oui; };
    // Un brouillon n'a de sens que s'il y a un texte ou une pièce jointe (en réponse, le destinataire est déjà rempli)
    var aGarder = function () { return !!(texte.value.trim() || pieces.length || (mode === "transferer" && courriels(a.value).length)); };
    function enregistrer(puisFermer) {
      if (enCours || envoye) return Promise.resolve();
      occupe(true); garder.textContent = "Enregistrement…";
      return pret.then(function () { return appelMessagerie(corps("brouillon")); }).then(function (r) {
        brouillonId = r.brouillon_id || brouillonId; change = false;
        majInfo("Brouillon enregistré dans " + nomBoite(de.value) + " à " + hm(new Date()) + ".");
        if (typeActuel() === "brouillons") chargerBoite();
        if (puisFermer) fermer();
      }).catch(function (e) { majInfo("Brouillon non enregistré : " + e.message); })
        .then(function () { occupe(false); garder.textContent = "Enregistrer le brouillon"; });
    }
    function fermer() { redaction.quitter = null; redaction.close(); }
    redaction.quitter = function () {
      if (enCours) return;   // envoi ou enregistrement en route : on attend sa fin
      if (!envoye && change && aGarder()) {
        if (confirm("Garder ce message dans les brouillons ?")) { enregistrer(true); return; }
      }
      fermer();
    };
    var reponse = mode === "repondre" || mode === "repondre_tous";
    var form = el("form", { class: "redaction-form" + (mode === "transferer" ? " transfert" : reponse ? " transfert reponse" : ""), onsubmit: function (ev) {
      ev.preventDefault();
      if (enCours || envoye) return;
      if (!courriels(a.value + "," + cc.value + "," + cci.value).length) { majInfo("Il manque le destinataire."); a.focus(); return; }
      if (!texte.value.trim() && !pieces.length && mode !== "transferer") { majInfo("Le message est vide."); texte.focus(); return; }
      if (!objet.value.trim() && !confirm("Envoyer sans objet ?")) return;
      occupe(true); envoyer.textContent = "Envoi…";
      pret.then(function () { return appelMessagerie(corps("envoyer")); }).then(function () {
        envoye = true; enCours = false; fermer(); signaler("Envoyé depuis " + nomBoite(de.value));
        if (o.apresEnvoi) o.apresEnvoi({ a: a.value, objet: objet.value, boite: de.value });
        if (["brouillons", "envoyes"].indexOf(typeActuel()) >= 0) chargerBoite();
      }).catch(function (e) { occupe(false); envoyer.textContent = "Envoyer"; majInfo("Non envoyé : " + e.message); });
    } }, [
      el("header", { class: "redaction-haut", onclick: function (ev) { if (redaction.classList.contains("reduite") && !ev.target.closest("button")) poserReduit(false); } }, [
        el("b", { class: "redaction-titre", text: { nouveau: "Nouveau message", repondre: "Répondre", repondre_tous: "Répondre à tous", transferer: "Transférer", brouillon: "Brouillon" }[mode] }),
        el("span", { class: "redaction-espace" }),
        surVolet ? el("button", { type: "button", class: "btn-texte redaction-reduire", title: "Réduire : le message reste en bas, tu peux lire d'autres mails", onclick: function () { poserReduit(!redaction.classList.contains("reduite")); } }, ["Réduire"]) : null,
        surVolet ? el("button", { type: "button", class: "btn-texte redaction-plein", title: "Plein écran", onclick: function (ev) { var oui = !redaction.classList.contains("plein"); redaction.classList.toggle("plein", oui); poserReduit(false); ev.currentTarget.textContent = oui ? "Taille normale" : "Plein écran"; placerRedaction(); } }, ["Plein écran"]) : null,
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", text: "×", onclick: function () { redaction.quitter(); } })]),
      el("label", { class: "redaction-champ" }, [el("span", { text: "De" }), de]),
      el("div", { class: "redaction-champ avec-cc" }, [el("span", { text: "À" }), a.bloc,
        el("button", { type: "button", class: "btn-texte redaction-voir-cc", text: "Cc / Cci", onclick: function (ev) { lignesCc.hidden = !lignesCc.hidden; ev.currentTarget.blur(); if (!lignesCc.hidden) cc.focus(); } })]),
      lignesCc,
      el("label", { class: "redaction-champ" }, [el("span", { text: "Objet" }), objet]),
      texte, assistant.zone, mode === "transferer" || reponse ? apercuTransfert(d, m, mode) : null, listePieces, info, fichier,
      el("footer", { class: "redaction-pied" }, [
        el("button", { type: "button", class: "btn-contour", text: "Joindre un fichier", onclick: function () { fichier.click(); } }),
        assistant.bouton,
        el("span", { class: "redaction-espace" }), garder, envoyer])
    ]);
    garder.addEventListener("click", function () { enregistrer(false); });
    form.addEventListener("input", function () { change = true; });
    form.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); form.requestSubmit(); } });
    form.addEventListener("dragover", function (ev) { ev.preventDefault(); form.classList.add("depot"); });
    form.addEventListener("dragleave", function () { form.classList.remove("depot"); });
    form.addEventListener("drop", function (ev) { ev.preventDefault(); form.classList.remove("depot"); ajouterFichiers(ev.dataTransfer && ev.dataTransfer.files); });
    form.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && surVolet) { ev.preventDefault(); ev.stopPropagation(); redaction.quitter(); } });
    redaction.textContent = "";
    redaction.appendChild(form);
    fermerLecteurBoite();
    redaction.classList.toggle("dans-volet", surVolet);
    redaction.classList.remove("reduite", "plein");
    if (surVolet) { redaction.show(); placerRedaction(); } else redaction.showModal();
    (mode === "nouveau" || mode === "transferer" ? a : texte).focus();
    if (mode !== "nouveau" && mode !== "brouillon") texte.setSelectionRange(0, 0);
  }
  // Assistant de rédaction (3 décembre 2026, comme Evoalys) : bouton « Améliorer » de la fenêtre d'écriture.
  // Réécrit le texte en cours (ou le rédige d'après une demande) avec Claude, via `messagerie` { action: "reecrire" }.
  // Le résultat remplace le texte dans la fenêtre, « Revenir à mon texte » le rend ; rien n'est envoyé ni enregistré.
  function assistantRedaction(texte, contexte) {
    var avant = null, enCours = false;
    var consigne = el("input", { type: "text", class: "assistant-consigne", placeholder: "Ou dis ce que tu veux (ex. décline poliment, propose mardi 10 h)…",
      "aria-label": "Demande à l'assistant", autocomplete: "off" });
    var etat = el("span", { class: "assistant-etat", "aria-live": "polite" });
    var revenir = el("button", { type: "button", class: "btn-texte", text: "Revenir à mon texte", hidden: true, onclick: function () {
      if (avant === null) return;
      texte.value = avant; avant = null; revenir.hidden = true; etat.textContent = "";
      texte.dispatchEvent(new Event("input", { bubbles: true })); texte.focus();
    } });
    var choix = [["ameliorer", "Améliorer"], ["corriger", "Corriger les fautes"], ["pro", "Plus professionnel"], ["court", "Plus court"],
      ["chaleureux", "Plus chaleureux"], ["ferme", "Plus ferme"]];
    var puces = choix.map(function (c) {
      return el("button", { type: "button", class: "assistant-puce", text: c[1], onclick: function () { lancer(c[0]); } });
    });
    var go = el("button", { type: "button", class: "btn-plein assistant-go", text: "Écrire", onclick: function () { lancer(""); } });
    consigne.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); lancer(""); }
      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); ouvrir(false); }
    });
    var zone = el("div", { class: "assistant-zone", hidden: true }, [
      el("div", { class: "assistant-puces" }, puces),
      el("div", { class: "assistant-ligne" }, [consigne, go]),
      el("div", { class: "assistant-pied" }, [etat, revenir])]);
    var bouton = el("button", { type: "button", class: "btn-contour assistant-bouton", "aria-expanded": "false", onclick: function () { ouvrir(zone.hidden); } },
      [el("span", { class: "assistant-etoile", "aria-hidden": "true", text: "✦" }), el("span", { text: "Améliorer" })]);
    function ouvrir(oui) {
      zone.hidden = !oui; bouton.setAttribute("aria-expanded", oui ? "true" : "false");
      if (oui) (texte.value.trim() ? puces[0] : consigne).focus();
    }
    function lancer(style) {
      if (enCours) return;
      var t = texte.value, q = consigne.value.trim();
      if (!t.trim() && !q) { etat.textContent = "Écris un brouillon, ou dis ce que tu veux écrire."; consigne.focus(); return; }
      enCours = true; zone.classList.add("occupe");
      puces.concat([go]).forEach(function (b) { b.disabled = true; });
      etat.textContent = t.trim() ? "Réécriture en cours…" : "Rédaction en cours…";
      var c = contexte();
      appelMessagerie({ action: "reecrire", texte: t, consigne: q, style: style || (q ? "" : "ameliorer"), a: c.a, objet: c.objet, mode: c.mode, origine: c.origine })
        .then(function (r) {
          if (!r || !r.texte) throw new Error("réponse vide");
          if (avant === null) avant = t;
          texte.value = r.texte; revenir.hidden = false; consigne.value = "";
          etat.textContent = "Texte remplacé. Relis-le avant d'envoyer.";
          texte.dispatchEvent(new Event("input", { bubbles: true }));
          texte.scrollTop = 0; texte.focus(); texte.setSelectionRange(0, 0);
        })
        .catch(function (e) { etat.textContent = "L'assistant n'a pas pu répondre : " + e.message; })
        .then(function () { enCours = false; zone.classList.remove("occupe"); puces.concat([go]).forEach(function (b) { b.disabled = false; }); });
    }
    return { zone: zone, bouton: bouton };
  }
  // Le mail transféré, ou celui auquel on répond (avec la conversation qu'il cite), tel qu'il partira sous le texte (comme Evoalys)
  function apercuTransfert(d, m, mode) {
    var quand = d.date ? new Date(d.date) : null, reponse = mode !== "transferer";
    var ligne = function (k, v) { return v ? el("div", {}, [el("span", { text: k + " : " }), document.createTextNode(v)]) : null; };
    return el("section", { class: "redaction-origine", "aria-label": reponse ? "Messages précédents" : "Message transféré" }, [
      el("div", { class: "redaction-origine-tete" }, [
        el("b", { text: reponse ? "Messages précédents, repris sous ton texte" : "Message transféré" }),
        ligne("De", d.de || (m && m.de)),
        ligne("Date", quand ? fmt(quand, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + " à " + hm(quand) : ""),
        reponse ? null : ligne("Objet", d.objet || (m && m.objet) || ""),
        reponse ? null : ligne("À", d.a || (m && m.a)), reponse ? null : ligne("Cc", d.cc)]),
      d.html ? cadreMail(d, false) : el("div", { class: "lecteur-texte", text: d.texte || "(mail sans texte)" })]);
  }
  LARGE.addEventListener("change", function () { if (S.route === "boite") { fermerLecteurBoite(); rendreLecture(); } });

  // ---------- Application AR CONSEIL : installation (téléphone, ordinateur), programme de fond, logo 3D de la connexion ----------
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () { /* sans programme de fond : le site marche quand même */ });
  var invitationInstall = null, installee = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  var boutonInstall = document.getElementById("installer");
  window.addEventListener("beforeinstallprompt", function (ev) { ev.preventDefault(); invitationInstall = ev; if (boutonInstall) boutonInstall.hidden = false; });
  if (boutonInstall && !installee && /iPhone|iPad|iPod/.test(navigator.userAgent)) boutonInstall.hidden = false;
  if (boutonInstall) boutonInstall.addEventListener("click", function () {
    if (invitationInstall) { invitationInstall.prompt(); invitationInstall.userChoice.then(function () { invitationInstall = null; boutonInstall.hidden = true; }); return; }
    alert("Pour installer AR CONSEIL sur l'iPhone : touche Partager (le carré avec une flèche) en bas de Safari, puis « Sur l'écran d'accueil ».");
  });
  window.addEventListener("appinstalled", function () { if (boutonInstall) boutonInstall.hidden = true; signaler("AR CONSEIL est installé"); });
  function logoConnexion3D() {
    var cadre = document.getElementById("logo-3d");
    if (!cadre || cadre.dataset.lance || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    cadre.dataset.lance = "1";
    var s = document.createElement("script");
    s.src = "assets/ar-conseil-3d.js?v=20261121a";
    s.onload = function () {
      try {
        var toile = document.createElement("canvas"); toile.className = "logo-3d-toile";
        cadre.appendChild(toile);
        window.ARConseil3D.decor(toile, {});
        cadre.classList.add("anime");
      } catch (e) { /* sans 3D : l'image fixe reste */ }
    };
    document.head.appendChild(s);
  }

  // ---------- Lecteur de mail : un clic sur un mail à traiter l'ouvre ici (texte brut, lecture seule) ----------
  var lecteur = null, lecteurIndex = 0, lecteurCache = {}, lecteurListe = [];
  function ouvrirMail(i, liste) {
    if (liste) lecteurListe = liste;
    if (!lecteur) {
      lecteur = el("dialog", { class: "lecteur", "aria-label": "Mail" });
      lecteur.addEventListener("click", function (ev) { if (ev.target === lecteur) lecteur.close(); });
      lecteur.addEventListener("keydown", function (ev) {
        if (ev.target.closest && ev.target.closest("a, button") && (ev.key === "Enter" || ev.key === " ")) return;
        if (ev.key === "ArrowDown" || ev.key === "j") { ev.preventDefault(); ouvrirMail(lecteurIndex + 1); }
        else if (ev.key === "ArrowUp" || ev.key === "k") { ev.preventDefault(); ouvrirMail(lecteurIndex - 1); }
      });
      document.body.appendChild(lecteur);
    }
    var mails = lecteurListe;
    if (i < 0 || i >= mails.length) return;
    lecteurIndex = i;
    var m = mails[i], bx = boiteDe(m), cle = m.ref ? m.ref.boite + "|" + m.ref.id : null;
    var corps = el("div", { class: "lecteur-corps" }, [el("div", { class: "lecteur-attente", "aria-label": "Chargement" }, [el("i"), el("i"), el("i"), el("i")])]);
    var lien = el("a", { class: "btn-contour", href: lienBoite(m), target: "_blank", rel: "noopener", text: "Ouvrir dans " + nomWeb(m) + " ↗" });
    var meta = el("dl", { class: "lecteur-meta" }, [el("dt", { text: "De" }), el("dd", { text: m.de || "" })]);
    lecteur.textContent = "";
    lecteur.style.setProperty("--c", couleur(bx.projet));
    lecteur.appendChild(el("div", { class: "lecteur-feuille" }, [
      el("header", { class: "lecteur-haut" }, [
        el("span", { class: "lecteur-boite" }, [el("i", { "aria-hidden": "true" }), m.boite || ""]),
        el("span", { class: "lecteur-pos", text: (i + 1) + " / " + mails.length }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mail précédent", title: "Précédent (↑)", disabled: i === 0, text: "↑", onclick: function () { ouvrirMail(i - 1); } }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mail suivant", title: "Suivant (↓)", disabled: i === mails.length - 1, text: "↓", onclick: function () { ouvrirMail(i + 1); } }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", title: "Fermer (Échap)", text: "×", onclick: function () { lecteur.close(); } })
      ]),
      el("h2", { text: m.objet || "(sans objet)" }),
      meta,
      m.action || m.resume ? el("p", { class: "lecteur-victor" }, [el("span", { text: "Victor" }), m.action || m.resume]) : null,
      corps,
      el("footer", { class: "lecteur-pied" }, [
        m.ref && m.ref.boite ? el("button", { type: "button", class: "btn-plein", text: "Répondre", onclick: function () { lecteur.close(); ouvrirRedaction({ reponse: m }); } }) : null,
        m.ref && m.ref.boite ? el("button", { type: "button", class: "btn-contour", text: "Archiver", title: "Sortir de la réception", onclick: function () { lecteur.close(); rangerDepuisAppli(m, "archiver"); } }) : null,
        m.ref && m.ref.boite ? el("button", { type: "button", class: "btn-contour", text: "Corbeille", onclick: function () { lecteur.close(); rangerDepuisAppli(m, "corbeille"); } }) : null,
        el("button", { type: "button", class: m.ref && m.ref.boite ? "btn-contour" : "btn-plein", text: "Répondre avec Victor", onclick: function () {
          lecteur.close(); direAVictor("Réponds à " + nomSeul(m.de) + " au sujet de « " + (m.objet || "") + " » : ", false);
        } }),
        el("button", { type: "button", class: "btn-contour", text: "En faire une tâche", onclick: function () {
          lecteur.close(); direAVictor("Ajoute une tâche : " + (m.action || m.objet || ""), false);
        } }),
        lien
      ])
    ]));
    if (!lecteur.open) lecteur.showModal();
    lecteur.querySelector(".lecteur-feuille").scrollTop = 0;
    if (m.lu === false && m.ref) { m.lu = true; db.functions.invoke("messagerie", { body: { action: "ranger", boite: m.ref.boite, id: m.ref.id, quoi: "lu" } }); rendreBoite(); }
    var afficher = function (d) {
      if (lecteurIndex !== i) return;
      meta.textContent = "";
      [["De", d.de], ["À", d.a], ["Cc", d.cc], ["Reçu", d.date ? fmt(new Date(d.date), { weekday: "long", day: "numeric", month: "long" }) + " à " + hm(new Date(d.date)) : ""]]
        .forEach(function (x) { if (x[1]) { meta.appendChild(el("dt", { text: x[0] })); meta.appendChild(el("dd", { text: x[1] })); } });
      if (d.lien) lien.href = d.lien;
      corps.textContent = "";
      if ((d.pieces || []).length) corps.appendChild(el("ul", { class: "lecteur-pieces" }, d.pieces.map(function (p) { return el("li", { text: p }); })));
      corps.appendChild(el("div", { class: "lecteur-texte", text: d.texte || "(mail sans texte)" }));
    };
    var echec = function (texte) {
      if (lecteurIndex !== i) return;
      corps.textContent = "";
      corps.appendChild(el("p", { class: "lecteur-absent", text: texte }));
    };
    if (!cle) return echec("Ce mail vient d'un point préparé avant l'ouverture directe : le bouton ci-dessous le retrouve dans " + nomWeb(m) + ". Les prochains points de Victor s'ouvriront ici.");
    if (lecteurCache[cle]) return afficher(lecteurCache[cle]);
    db.functions.invoke("mail", { body: { boite: m.ref.boite, id: m.ref.id, objet: m.objet, date: m.date } }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { if (j.lien) lien.href = j.lien; throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      lecteurCache[cle] = r.data; afficher(r.data);
    }).catch(function (e) { echec(e.message || "Lecture impossible pour le moment."); });
  }

  // ---------- « Dis-le à Victor » : une phrase (tapée, ou dictée avec Wispr Flow) exécutée par l'agent des dictées ----------
  // Une dictée arrive d'un bloc (collée par Wispr Flow) : envoi automatique après un court délai, annulable en tapant ou avec Échap.
  var victorForm = document.getElementById("dis-victor"), victorChamp = document.getElementById("dis-victor-champ"), victorMinuterie = null;
  // Sur téléphone, le champ grandit avec la demande (jusqu'à 4 lignes) pour la relire avant l'envoi.
  var auTelephone = window.matchMedia("(max-width: 900px)");
  function ajusterChamp() {
    victorChamp.style.height = "";
    if (auTelephone.matches && victorChamp.value) victorChamp.style.height = Math.min(victorChamp.scrollHeight, 100) + "px";
  }
  function direAVictor(texte, envoyer) {
    victorChamp.value = texte; ajusterChamp(); victorChamp.focus();
    victorChamp.setSelectionRange(texte.length, texte.length);
    if (envoyer) programmerEnvoi();
  }
  function annulerEnvoi() { clearTimeout(victorMinuterie); victorMinuterie = null; victorForm.classList.remove("compte"); }
  function programmerEnvoi() {
    annulerEnvoi();
    if (victorChamp.value.trim().split(/\s+/).length < 2) return;
    void victorForm.offsetWidth; victorForm.classList.add("compte");
    victorMinuterie = setTimeout(envoyerAVictor, 1800);
  }
  // Échanges récents avec Victor (pour « oui, supprime-le », « et demain ? »), gardés sur cet appareil
  var victorHisto = (function () { try { return JSON.parse(sessionStorage.getItem("victor-histo") || "[]"); } catch (e) { return []; } })();
  function noterVictor(qui, texte) {
    victorHisto = victorHisto.concat([{ qui: qui, texte: texte }]).slice(-8);
    try { sessionStorage.setItem("victor-histo", JSON.stringify(victorHisto)); } catch (e) { /* stockage indisponible */ }
  }
  function bulleVictor(contenu, classe, duree) {
    var bulle = document.getElementById("victor-reponse");
    bulle.textContent = ""; bulle.className = "victor-reponse " + (classe || "");
    bulle.appendChild(el("span", { class: "victor-avatar mini", "aria-hidden": "true", text: "V" }));
    bulle.appendChild(el("div", { class: "victor-reponse-corps" }, contenu));
    bulle.appendChild(el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", text: "×", onclick: function () { bulle.hidden = true; } }));
    bulle.hidden = false;
    clearTimeout(bulle.minuterie);
    if (duree) bulle.minuterie = setTimeout(function () { bulle.hidden = true; }, duree);
  }
  function envoyerAVictor() {
    annulerEnvoi();
    var phrase = victorChamp.value.trim();
    if (!phrase || victorForm.classList.contains("envoi")) return;
    victorForm.classList.add("envoi"); victorChamp.readOnly = true;
    bulleVictor([el("p", { class: "victor-cite", text: "« " + phrase + " »" }), el("p", { class: "victor-attente", text: "Je m'en occupe…" })], "attente");
    var rendu = function (texte, ok, ouvrir, mails) {
      victorForm.classList.remove("envoi"); victorChamp.readOnly = false;
      if (ok) { victorChamp.value = ""; ajusterChamp(); victorChamp.blur(); noterVictor("moi", phrase); noterVictor("victor", texte); }
      // Victor pose une question (confirmer un créneau, choisir entre deux rendez-vous…) : réponses en un geste.
      var question = ok && /\?\s*$/.test(texte || "");
      var liste = (mails || []).map(function (x) { return { boite: x.nom, de: x.de, objet: x.objet, date: x.date, resume: x.raison || "", ref: { boite: x.boite, id: x.id } }; });
      bulleVictor([
        el("p", { class: "victor-cite", text: "« " + phrase + " »" }),
        el("p", { class: "victor-texte", text: texte }),
        liste.length ? el("ul", { class: "victor-reponse-mails" }, liste.slice(0, 4).map(function (m, i) {
          return el("li", {}, [el("button", { type: "button", onclick: function () { ouvrirMail(i, liste); } }, [el("b", { text: m.objet || "(sans objet)" }), el("span", { text: m.boite + " · " + nomSeul(m.de) })])]);
        })) : null,
        ouvrir && ouvrir.indexOf(location.origin) === 0 ? el("a", { href: ouvrir.replace(/^[^#]*/, ""), class: "btn-texte", text: "Voir dans le cockpit →" }) : null,
        question ? el("div", { class: "victor-reponses-rapides" }, [
          el("button", { type: "button", class: "oui", text: "Oui", onclick: function () { victorChamp.value = "Oui, vas-y"; envoyerAVictor(); } }),
          el("button", { type: "button", text: "Non", onclick: function () { victorChamp.value = "Non, laisse tomber"; envoyerAVictor(); } }),
          el("button", { type: "button", text: "Répondre…", onclick: function () { document.getElementById("victor-reponse").hidden = true; victorChamp.focus(); } })
        ]) : null
      ], ok ? "ok" : "erreur", liste.length || question ? 0 : ok ? 14000 : 20000);
      if (ok) chargerTout().then(dessiner);
    };
    db.functions.invoke("assistant", { body: { texte: phrase, historique: victorHisto } }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function")
        return r.error.context.json().then(function (j) { rendu(j.texte || j.erreur || r.error.message, false); });
      if (r.error) throw r.error;
      rendu(r.data.texte, true, r.data.ouvrir, r.data.mails);
    }).catch(function (e) { rendu("Victor n'a pas pu traiter la demande : " + e.message, false); });
  }
  // Micro : reconnaissance vocale du navigateur (Chrome, Safari), en français ; la phrase part à la fin de la dictée.
  var Reconnaissance = window.SpeechRecognition || window.webkitSpeechRecognition, ecoute = null;
  var boutonMicro = document.getElementById("dis-victor-micro");
  boutonMicro.addEventListener("click", function () {
    if (ecoute) { ecoute.stop(); return; }
    if (!Reconnaissance) { signaler("Ce navigateur n'a pas de dictée intégrée : utilise Wispr Flow ou Chrome / Safari."); victorChamp.focus(); return; }
    annulerEnvoi();
    var rec = new Reconnaissance(), avant = victorChamp.value.trim(), final = "";
    rec.lang = "fr-FR"; rec.interimResults = true; rec.continuous = false;
    rec.onresult = function (ev) {
      var provisoire = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) final += ev.results[i][0].transcript; else provisoire += ev.results[i][0].transcript;
      }
      victorChamp.value = [avant, (final + provisoire).trim()].filter(Boolean).join(" ");
    };
    rec.onerror = function (ev) {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") signaler("Le micro est bloqué : autorise-le pour ce site dans le navigateur (icône à gauche de l'adresse).");
      else if (ev.error === "no-speech") signaler("Je n'ai rien entendu : réessaie.");
      else if (ev.error !== "aborted") signaler("Micro indisponible (" + ev.error + ").");
    };
    rec.onend = function () {
      ecoute = null; victorForm.classList.remove("ecoute"); boutonMicro.setAttribute("aria-pressed", "false");
      victorChamp.placeholder = "Demande à Victor : une tâche, un rendez-vous, un mail…";
      if (final.trim()) programmerEnvoi();
    };
    try { rec.start(); } catch (e) { signaler("Micro indisponible : " + e.message); return; }
    ecoute = rec; victorForm.classList.add("ecoute"); boutonMicro.setAttribute("aria-pressed", "true");
    victorChamp.placeholder = "Je t'écoute…";
  });
  victorForm.addEventListener("submit", function (ev) { ev.preventDefault(); envoyerAVictor(); });
  victorChamp.addEventListener("input", function (ev) {
    var dicte = ev.inputType === "insertFromPaste" || ev.inputType === "insertReplacementText" || ev.inputType === "insertFromDrop" ||
      (ev.inputType === "insertText" && (ev.data || "").length > 10);
    ajusterChamp();
    if (dicte) programmerEnvoi(); else annulerEnvoi();
  });
  // Touche Entrée (ou « Envoyer » du clavier de l'iPhone) : la demande part ; Maj + Entrée passe à la ligne.
  victorChamp.addEventListener("beforeinput", function (ev) {
    if (ev.inputType === "insertLineBreak" || ev.inputType === "insertParagraph") { ev.preventDefault(); envoyerAVictor(); }
  });
  victorChamp.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); envoyerAVictor(); return; }
    if (ev.key === "Escape") { ev.preventDefault(); if (victorMinuterie) annulerEnvoi(); else { victorChamp.value = ""; ajusterChamp(); victorChamp.blur(); } }
    else if (ev.key !== "Enter" && victorMinuterie && !ev.metaKey) annulerEnvoi();
  });
  // Wispr Flow colle la dictée là où se trouve le curseur : sans champ actif dans le cockpit, elle part vers Victor.
  document.addEventListener("paste", function (ev) {
    var t = ev.target;
    if (!db || barre.hidden || dialogue.open || dlgRdv.open || (lecteur && lecteur.open)) return;
    if (t && t.closest && t.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]")) return;
    var texte = ((ev.clipboardData || window.clipboardData).getData("text") || "").trim();
    if (!texte || texte.length > 500) return;
    ev.preventDefault();
    direAVictor(texte, true);
  });

  // ---------- Mode congé : réponse d'absence signée sur chaque boîte, journée « Congé » dans l'agenda (fonction conge) ----------
  function appelConge(corps) {
    return db.functions.invoke("conge", { body: corps }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data && r.data.erreur) throw new Error(r.data.erreur);
      return r.data;
    });
  }
  function chargerConge() {
    if (S.congeEnCours) return;
    S.congeEnCours = true;
    db.from("conges").select("*").eq("actif", true).gte("au", isoJour(new Date())).order("cree_le", { ascending: false }).limit(1).then(function (r) {
      S.congeEnCours = false; S.congeLu = true; S.conge = (r.data || [])[0] || null;
      if (!S.route && !enSaisie()) dessiner();
    });
  }
  var jourLong = function (iso) { return fmt(new Date(iso + "T12:00:00"), { weekday: "long", day: "numeric", month: "long" }); };
  function jourRetour(au) { // premier jour ouvré après le dernier jour de congé
    var d = new Date(au + "T12:00:00"); do { d = ajouterJours(d, 1); } while (d.getDay() === 0 || d.getDay() === 6);
    return isoJour(d);
  }
  function messageConge(du, au) {
    return "Bonjour,\n\nJe suis en congé du " + jourLong(du) + " au " + jourLong(au) + " inclus, sans accès régulier à mes mails. Je vous répondrai dès mon retour, le "
      + jourLong(jourRetour(au)) + ".\n\nBien cordialement,";
  }
  var NOMS_MODES = { google: "Réponse d'absence de Gmail", microsoft: "Réponses automatiques d'Outlook", ionos: "Réponse envoyée par le cockpit, une fois par expéditeur" };
  function ouvrirConge() {
    var actuel = S.conge, auj = isoJour(new Date());
    var dlg = el("dialog", { class: "dialogue dialogue-conge", "aria-labelledby": "conge-titre" });
    var cDu = el("input", { type: "date", required: true, value: actuel ? actuel.du : auj, "aria-label": "Premier jour" });
    var cAu = el("input", { type: "date", required: true, value: actuel ? actuel.au : isoJour(ajouterJours(new Date(), 6)), "aria-label": "Dernier jour" });
    var retour = el("p", { class: "conge-retour" });
    var cMsg = el("textarea", { rows: "7", "aria-label": "Message d'absence" });
    var auto = !actuel; // le message suit les dates tant qu'il n'a pas été retouché
    cMsg.value = actuel ? actuel.message : messageConge(cDu.value, cAu.value);
    cMsg.addEventListener("input", function () { auto = false; });
    function majDates() {
      if (cAu.value && cDu.value && cAu.value < cDu.value) cAu.value = cDu.value;
      retour.textContent = cAu.value ? "Retour le " + jourLong(jourRetour(cAu.value)) : "";
      if (auto && cDu.value && cAu.value) cMsg.value = messageConge(cDu.value, cAu.value);
    }
    cDu.addEventListener("change", majDates); cAu.addEventListener("change", majDates); majDates();
    var listeBoites = el("ul", { class: "conge-boites" }, [el("li", { class: "vide", text: "Lecture des boîtes…" })]);
    var ecrit = agendasEcriture();
    var cAgenda = el("select", { "aria-label": "Agenda à bloquer" }, [el("option", { value: "", text: "Ne pas bloquer l'agenda" })].concat(ecrit.map(function (g) {
      var c = S.comptes.filter(function (x) { return x.id === g.compte_id; })[0];
      return el("option", { value: g.id, text: g.nom + (c && c.email !== g.nom ? " · " + c.email : "") });
    })));
    var perso = ecrit.filter(function (g) { var c = S.comptes.filter(function (x) { return x.id === g.compte_id; })[0]; return c && c.email === "arouzier@gmail.com"; })[0];
    cAgenda.value = actuel ? "" : (perso || ecrit[0] || { id: "" }).id;
    var info = el("p", { class: "vide conge-info" });
    var ok = el("button", { type: "submit", class: "btn-plein", text: actuel ? "Mettre à jour" : "Activer le congé", disabled: true });
    var arreter = actuel ? el("button", { type: "button", class: "btn-texte danger", text: "Je suis de retour", onclick: function () {
      if (!confirm("Arrêter le congé ? Les réponses d'absence sont éteintes tout de suite.")) return;
      arreter.disabled = true; ok.disabled = true; info.textContent = "Arrêt des réponses…";
      appelConge({ action: "arreter" }).then(function () { S.conge = null; dlg.close(); signaler("Bon retour : les réponses d'absence sont éteintes"); chargerTout().then(dessiner); })
        .catch(function (e) { arreter.disabled = false; ok.disabled = false; info.textContent = e.message; });
    } }) : null;
    var form = el("form", { method: "dialog", onsubmit: function (ev) {
      ev.preventDefault();
      var boites = Array.prototype.map.call(listeBoites.querySelectorAll("input:checked"), function (x) { return x.value; });
      if (!boites.length && !cAgenda.value) { info.textContent = "Choisis au moins une boîte ou un agenda."; return; }
      ok.disabled = true; info.textContent = "Réglage des réponses d'absence…";
      appelConge({ action: "activer", du: cDu.value, au: cAu.value, message: cMsg.value, boites: boites, agenda_id: cAgenda.value || null }).then(function (r) {
        S.conge = r.conge; dlg.close();
        var rates = Object.keys(r.conge.etat || {}).filter(function (k) { return !r.conge.etat[k].ok; });
        signaler(rates.length ? "Congé enregistré, sauf : " + rates.join(", ") + (r.erreur_agenda ? " et l'agenda" : "")
          : r.erreur_agenda ? "Réponses d'absence posées ; agenda non bloqué : " + r.erreur_agenda
          : "Congé enregistré : réponses d'absence du " + jourLong(r.conge.du) + " au " + jourLong(r.conge.au));
        chargerTout().then(dessiner);
      }).catch(function (e) { ok.disabled = false; info.textContent = e.message; });
    } }, [
      el("p", { class: "surtitre", text: "Mode congé" }),
      el("h2", { id: "conge-titre", class: "conge-titre", text: actuel ? "Ton congé" : "Je suis en congé" }),
      el("div", { class: "rangee" }, [
        el("label", { class: "champ" }, [el("span", { text: "Premier jour" }), cDu]),
        el("label", { class: "champ" }, [el("span", { text: "Dernier jour" }), cAu]),
        retour
      ]),
      el("label", { class: "champ" }, [el("span", { text: "Message" }), cMsg,
        el("small", { class: "conge-aide", text: "Chaque réponse se termine par la signature de sa boîte (Réglages › Signatures)." })]),
      el("div", { class: "champ" }, [el("span", { text: "Répondre depuis" }), listeBoites]),
      el("label", { class: "champ" }, [el("span", { text: "Bloquer l'agenda" }), cAgenda]),
      info,
      el("div", { class: "rangee fin" }, [arreter, el("span", { class: "espace" }),
        el("button", { type: "button", class: "btn-texte", text: "Annuler", onclick: function () { dlg.close(); } }), ok])
    ]);
    dlg.appendChild(form);
    dlg.addEventListener("close", function () { dlg.remove(); });
    document.body.appendChild(dlg);
    dlg.showModal();
    appelConge({ action: "etat" }).then(function (r) {
      listeBoites.textContent = "";
      var choisies = actuel ? actuel.boites : null;
      (r.boites || []).forEach(function (b) {
        var pret = b.mode === "pret";
        var coche = el("input", { type: "checkbox", value: b.email, checked: pret && (!choisies || choisies.indexOf(b.email) >= 0), disabled: !pret, "aria-label": "Répondre depuis " + b.nom });
        var action = b.mode === "autorisation" ? el("button", { type: "button", class: "btn-contour petit", text: "Autoriser", title: b.fournisseur === "microsoft" ? "Demande l'accord de l'administrateur Microsoft" : "Reconnecte la boîte avec le droit de réponse d'absence",
            onclick: function () { connecter(b.fournisseur, "mail"); } })
          : b.mode === "evoalys" ? el("span", { class: "puce", text: "Dans Evoalys" }) : null;
        listeBoites.appendChild(el("li", { class: pret ? "" : "indispo" }, [
          el("label", {}, [coche, el("span", { class: "conge-boite" }, [el("b", { text: b.nom }), el("small", { text: b.email + " · " + (pret ? NOMS_MODES[b.fournisseur]
            : b.mode === "evoalys" ? "absence à régler dans Evoalys (Mails › Absence)" : "droit à accorder pour poser la réponse") })])]),
          action]));
      });
      ok.disabled = false;
    }).catch(function (e) { listeBoites.textContent = ""; listeBoites.appendChild(el("li", { class: "vide", text: "Boîtes illisibles : " + e.message })); ok.disabled = false; });
  }
  function bandeauConge() {
    var c = S.conge; if (!c) return null;
    var auj = isoJour(new Date()), enCours = c.du <= auj;
    var noms = (c.boites || []).filter(function (b) { return !c.etat || !c.etat[b] || c.etat[b].ok; }).map(function (b) { return NOMS_BOITES[b] || (/palomano/.test(b) ? "Palomano" : b); });
    return el("section", { class: "bandeau-conge" + (enCours ? " en-cours" : "") }, [
      el("span", { class: "conge-pastille", "aria-hidden": "true" }),
      el("div", {}, [el("b", { text: enCours ? "En congé jusqu'au " + jourLong(c.au) : "Congé prévu du " + jourLong(c.du) + " au " + jourLong(c.au) }),
        el("span", { text: noms.length ? "Réponse d'absence " + (enCours ? "active" : "programmée") + " sur " + noms.join(", ") + "." : "Aucune réponse d'absence." })]),
      el("button", { type: "button", class: "btn-contour petit", text: "Modifier", onclick: ouvrirConge })
    ]);
  }

  function vueAccueil() {
    var f = document.createDocumentFragment(), iso = isoJour(S.jour), n = new Date(), estAuj = memeJour(S.jour, n);
    f.appendChild(el("header", { class: "entete-jour" }, [
      el("div", {}, [
        el("p", { class: "surtitre", text: (n.getHours() < 12 ? "Bonjour" : n.getHours() < 18 ? "Bon après-midi" : "Bonsoir") + " Antonin" }),
        el("h1", { class: "cap", text: fmt(S.jour, { weekday: "long", day: "numeric", month: "long" }) })
      ]),
      estAuj ? el("div", { class: "horloge-jour", id: "grande-heure", text: hm(n) }) : null,
      el("div", { class: "nav-jours" }, [
        el("button", { type: "button", class: "btn-icone", "aria-label": "Jour précédent", title: "Jour précédent (←)", text: "←", onclick: function () { changerJour(ajouterJours(S.jour, -1)); } }),
        el("button", { type: "button", class: "btn-contour" + (estAuj ? " actif" : ""), text: "Aujourd'hui", onclick: function () { changerJour(new Date()); } }),
        el("button", { type: "button", class: "btn-icone", "aria-label": "Jour suivant", title: "Jour suivant (→)", text: "→", onclick: function () { changerJour(ajouterJours(S.jour, 1)); } }),
        selecteurJours()
      ])
    ]));
    if (!S.congeLu) chargerConge();
    var bc = bandeauConge(); if (bc) f.appendChild(bc);
    if (estAuj) f.appendChild(blocVictor());
    f.appendChild(el("div", { class: "grille-aujourdhui" }, [
      el("section", { class: "panneau calendrier" }, [
        el("div", { class: "panneau-tete" }, [el("h2", { text: "Calendrier" }),
          el("span", { class: "compte", text: planJour(S.jour).horaires.length + " rendez-vous" }),
          el("div", { class: "panneau-actions" }, [
            el("button", { type: "button", class: "btn-contour petit" + (S.conge ? " actif" : ""), text: S.conge ? "En congé" : "Je suis en congé", onclick: ouvrirConge }),
            el("button", { type: "button", class: "btn-contour petit", text: "+ Rendez-vous", onclick: function () { ouvrirRdv(null); } })])]),
        calendrierJour(S.jour)
      ]),
      el("div", { class: "colonne-droite" }, [estAuj ? blocMaintenant() : null, panneauAFaire(iso)])
    ]));
    f.appendChild(el("section", { class: "section projets-section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Projets" }), el("p", { class: "aside", text: "touches 1 à " + S.activites.length })]),
      el("div", { class: "cartes-projets" }, S.activites.map(function (a) { return carteProjet(a, iso); }))
    ]));
    return f;
  }

  // ---------- Page projet ----------
  // Onglets de la page : chacun fait défiler jusqu'à sa rubrique.
  function ongletsProjet(a) {
    var r = reglages(a), avecClients = r.champs || (a.etapes || []).length || S.clients.some(function (c) { return c.activite_id === a.id; });
    var onglets = [["s-taches", "Tâches"], avecClients ? ["s-clients", r.titre_clients || "Clients"] : null, r.recommandations ? ["s-recos", "Recommandations"] : null, r.factures ? ["s-factures", "Factures"] : null,
      kpisProjet(a).length ? ["s-chiffres", "Chiffres"] : null, ["s-notes", "Notes"]].filter(Boolean);
    return el("nav", { class: "barre-rubriques", style: "--c:" + a.couleur, "aria-label": "Rubriques du projet" }, [el("div", { class: "rubriques" }, [
      el("span", { class: "rubriques-nom" }, [el("i"), a.nom])
    ].concat(onglets.map(function (o) {
      return el("button", { type: "button", "data-cible": o[0], text: o[1], onclick: function () {
        var c = document.getElementById(o[0]); if (c) c.scrollIntoView({ behavior: mouvementReduit ? "auto" : "smooth", block: "start" });
      } });
    })))]);
  }
  // Rubriques d'un projet : chacune a sa page (#projet/rubrique), la présentation (#projet) y mène par de grands boutons
  function rubriquesDe(a) {
    var r = reglages(a), avecClients = r.champs || (a.etapes || []).length || S.clients.some(function (c) { return c.activite_id === a.id; });
    return [
      { id: "taches", nom: "Tâches", icone: "taches" },
      { id: "agenda", nom: "Agenda", icone: "agendas" },
      sourcesMail(a).length || S.invite ? { id: "mails", nom: "Mails", icone: "mails" } : null,
      avecClients ? { id: "clients", nom: r.titre_clients || "Clients", icone: "clients" } : null,
      estPartenaires(a) ? { id: "compta", nom: "Comptabilité", icone: "factures" } : null,
      estPartenaires(a) ? { id: "recrutement", nom: "Recrutement", icone: "recrutement" } : null,
      r.recommandations ? { id: "recos", nom: "Recommandations", icone: "recos" } : null,
      r.production ? { id: "production", nom: "Production", icone: "factures" } : null, // Evoa : la production est la facturation
      r.factures && !r.production ? { id: "factures", nom: FACTURATION[a.id] ? "Facturation" : "Factures", icone: "factures" } : null,
      kpisProjet(a).length ? { id: "chiffres", nom: "Chiffres", icone: "chiffres" } : null,
      { id: "notes", nom: "Notes", icone: "notes" }
    ].filter(Boolean);
  }
  function rubriqueActive(a) { return rubriquesDe(a).some(function (x) { return x.id === S.rubrique; }) ? S.rubrique : ""; }
  // Résumé en direct affiché sur chaque bouton de la présentation
  function resumeRubrique(a, id) {
    var iso = isoJour(new Date()), argent = function (v) { return fmtN.format(Math.round(v)) + " €"; };
    if (id === "taches") {
      var ouv = S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait"; }).length, ret = tachesEnRetard(iso, a.id).length;
      return ouv ? ouv + " ouverte" + (ouv > 1 ? "s" : "") + (ret ? " · " + ret + " en retard" : "") : "Rien en cours";
    }
    if (id === "agenda") { var rdv = prochainRdv(a.id); return rdv ? (rdv.titre || "Rendez-vous") + " · " + quand(new Date(rdv.debut)) + " à " + hm(new Date(rdv.debut)) : "Rien dans les 60 jours"; }
    if (id === "clients") {
      var cs = S.clients.filter(function (c) { return c.activite_id === a.id && !estAbandonne(c) && !estDepense(c); });
      if (reglages(a).total) return cs.length + " affaires · " + argent(kpisProjet(a)[0].valeur) + " signés";
      var somme = cs.reduce(function (t, c) { return t + (+c.montant || 0); }, 0);
      return cs.length + " fiche" + (cs.length > 1 ? "s" : "") + (somme ? " · " + argent(somme) : "");
    }
    if (id === "recos") return compteRecos((S.recommandations || []).filter(function (x) { return x.activite_id === a.id; }));
    if (id === "factures") { var rf = resumeFactures(facturesDe(a)); return rf.attente ? argent(rf.attente) + " à encaisser" + (rf.nbRetard ? " · " + rf.nbRetard + " en retard" : "") : "Tout est encaissé"; }
    if (id === "production") {
      var an = new Date().getFullYear(), lp = (S.production || []).filter(function (x) { return x.activite_id === a.id && x.annee === an; });
      var part = lp.reduce(function (t, x) { return t + calculProd(x).net; }, 0);
      return lp.length ? an + " : " + lp.length + " contrat" + (lp.length > 1 ? "s" : "") + " · " + argent(part) + " pour vous" : "Production " + an + " à saisir";
    }
    if (id === "chiffres") { var k = kpisProjet(a)[0]; return k ? k.label + " : " + (typeof k.valeur === "number" ? fmtN.format(k.valeur) : k.valeur) + (k.unite ? " " + k.unite : "") : ""; }
    if (id === "recrutement") {
      var js = (S.joueurs || []).filter(function (j) { return j.activite_id === a.id && joueurActif(j); }), neg = js.filter(function (j) { return j.statut === "negociation" || j.statut === "offre"; }).length;
      return js.length ? js.length + (js.length > 1 ? " joueurs suivis" : " joueur suivi") + (neg ? " · " + neg + " en négociation" : "") : "Les joueurs qui nous intéressent";
    }
    if (id === "compta") { var dl = depensesSaison(S.clients.filter(function (c) { return c.activite_id === a.id && estDepense(c); }), "2026-2027"); return dl.liste.length ? argent(dl.prevu) + " de dépenses prévues en 2026-2027" : "Recettes, dépenses et équilibre de la saison"; }
    if (id === "notes") return (a.notes || "").split("\n")[0].slice(0, 70) || "Notes libres du projet";
    if (id === "mails") return sourcesMail(a).map(nomSourceMail).join(" · ");
    return "";
  }
  function tuilesProjet(a) {
    return el("nav", { class: "tuiles-projet", style: "--c:" + a.couleur, "aria-label": "Rubriques de " + a.nom }, rubriquesDe(a).map(function (x) {
      return el("a", { class: "tuile", href: "#" + a.id + "/" + x.id }, [
        icone(x.icone, "tuile-icone"), el("span", { class: "tuile-texte" }, [el("b", { text: x.nom }), el("small", { text: resumeRubrique(a, x.id) })]), icone("fleche", "tuile-fleche")
      ]);
    }));
  }
  // En-tête d'une rubrique : flèche de retour vers la présentation et mini-menu des rubriques
  function enteteRubrique(a, rub) {
    var ch = CHARTES[a.id] || {}, x = rubriquesDe(a).filter(function (y) { return y.id === rub; })[0];
    var retour = el("a", { class: "retour-projet", href: "#" + a.id, title: "Retour à la présentation (Échap)" }, [icone("retour"), iconeProjet(a), el("span", { text: a.nom })]);
    return el("header", { class: "entete-rubrique", style: "--c:" + a.couleur + (ch.police ? ";--police-marque:" + ch.police : "") }, [
      retour,
      el("h1", { class: ch.style ? "titre-" + ch.style : "", text: x ? x.nom : "" }),
      el("nav", { class: "mini-menu", "aria-label": "Rubriques" }, rubriquesDe(a).map(function (y) {
        var l = el("a", { href: "#" + a.id + "/" + y.id }, [icone(y.icone), y.nom]);
        if (y.id === rub) l.setAttribute("aria-current", "page");
        return l;
      }))
    ]);
  }
  // Evoa : tout se gère dans Evoalys (logiciel du cabinet). L'onglet ne garde qu'un accès direct et les tâches synchronisées.
  var URL_EVOALYS = "https://app.evoalys.com";
  function vueEvoalys(a) {
    var f = document.createDocumentFragment(), iso = isoJour(new Date());
    var ts = trierTaches(S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait"; }));
    var dEvoalys = ts.filter(function (t) { return t.externe; }).length;
    f.appendChild(el("div", { class: "couverture", style: "--couverture:" + couvertureDe(a), "aria-hidden": "true" }));
    f.appendChild(el("section", { class: "hero-projet evoalys-hero", style: "--c:" + a.couleur }, [
      el("div", {}, [iconeProjet(a, true), el("p", { class: "surtitre", text: "Evoa Courtage" }), el("h1", { text: "Evoalys" }),
        el("p", { class: "chapo", text: "Clients, contrats, rendez-vous et tâches du cabinet se gèrent dans Evoalys. Tes tâches y sont reprises ici toutes les 5 minutes : coche-les d'un côté ou de l'autre." })]),
      el("div", { class: "liens-boutons" }, [
        el("a", { class: "btn-plein evoalys-bouton", href: URL_EVOALYS, target: "_blank", rel: "noopener", text: "Ouvrir Evoalys ↗" })
      ])
    ]));
    f.appendChild(el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Tes tâches Evoa" }),
        el("p", { class: "aside", text: ts.length + " ouverte" + (ts.length > 1 ? "s" : "") + (dEvoalys ? " · " + dEvoalys + " venue" + (dEvoalys > 1 ? "s" : "") + " d'Evoalys" : "") })]),
      listeTaches(ts, { projet: false }, "Aucune tâche Evoa ouverte.")
    ]));
    return f;
  }
  function vueProjet(a) {
    if (a.id === "evoa-courtage" && !rubriqueActive(a)) return vueEvoalys(a);
    var f = document.createDocumentFragment(), n = new Date(), iso = isoJour(n), rub = rubriqueActive(a);
    var ouvertes = trierTaches(S.taches.filter(function (t) { return t.activite_id === a.id && t.statut !== "fait"; }));
    var rdv = prochainRdv(a.id);
    var ch = CHARTES[a.id] || {};
    if (rub) f.appendChild(enteteRubrique(a, rub));
    else f.appendChild(el("div", { class: "couverture", style: "--couverture:" + couvertureDe(a), "aria-hidden": "true" }));
    if (!rub) f.appendChild(el("section", { class: "hero-projet avec-couverture" + (ch.style ? " titre-" + ch.style : ""), style: "--c:" + a.couleur + (ch.police ? ";--police-marque:" + ch.police : "") }, [
      el("div", {}, [
        iconeProjet(a, true),
        el("p", { class: "surtitre", text: "Projet " + String(S.activites.indexOf(a) + 1).padStart(2, "0") }),
        el("h1", { text: a.nom }),
        a.description ? el("p", { class: "chapo", text: a.description }) : null
      ]),
      el("dl", { class: "hero-chiffres" }, [
        el("div", {}, [el("dt", { text: "Prochain rendez-vous" }), el("dd", { class: "petit", text: rdv ? rdv.titre || "(sans titre)" : "—" }),
          el("small", { text: rdv ? quand(new Date(rdv.debut)) + " à " + hm(new Date(rdv.debut)) : "rien dans les 60 jours" })]),
        el("div", {}, [el("dt", { text: "Tâches ouvertes" }), el("dd", { text: String(ouvertes.length) }), el("small", { text: tachesEnRetard(iso, a.id).length + " en retard" })]),
        // Projets à commissions (Berkay) : total vente + frais des affaires signées, et ce qui est en discussion
        reglages(a).total ? (function () {
          var k = kpisProjet(a);
          return el("div", { class: "chiffre-commissions" }, [el("dt", { text: "Commissions signées" }), el("dd", { class: "petit", text: fmtN.format(Math.round(k[0].valeur)) + " €" }),
            el("small", { text: "+ " + fmtN.format(Math.round(k[1].valeur)) + " € en cours · vente + frais TTC" })]);
        })() : null,
        reglages(a).factures ? (function () {
          var rf = resumeFactures(facturesDe(a));
          return el("div", {}, [el("dt", { text: "À encaisser" }), el("dd", { class: "petit", text: fmtN.format(Math.round(rf.attente)) + " €" }),
            el("small", { class: rf.nbRetard ? "retard" : "", text: rf.nbRetard ? rf.nbRetard + " facture(s) en retard" : rf.aEmettre ? fmtN.format(Math.round(rf.aEmettre)) + " € à émettre" : "à jour" })]);
        })() : null
      ])
    ]));

    if (!rub) {
      f.appendChild(tuilesProjet(a));
      if ((a.liens || []).length) f.appendChild(el("section", { class: "liens-projet", style: "--c:" + a.couleur }, [el("p", { class: "etiquette", text: "Liens utiles" }), boutonsLiens(a.liens)]));
      return f;
    }

    var prochains = S.evenements.filter(function (e) { return actEv(e) === a.id && new Date(e.fin) >= n && new Date(e.debut) < ajouterJours(debutJour(n), 15); });
    var vueT = lirePref("vue-taches-projet", "tableau");
    var enteteTaches = el("div", { class: "entete" }, [el("h2", { text: "Tâches" }), el("p", { class: "aside", text: ouvertes.length + " ouvertes" }), commutateurVue("vue-taches-projet", vueT)]);
    var blocAgenda = el("div", {}, [
        el("div", { class: "entete" }, [el("h2", { text: "Agenda" }), el("p", { class: "aside", text: "14 prochains jours" })]),
        el("ul", { class: "agenda" + (vueT === "tableau" ? " agenda-large" : "") }, prochains.length ? prochains.map(function (e) {
          var d = new Date(e.debut);
          return el("li", {}, [
            el("time", {}, [el("b", { text: String(d.getDate()) }), el("span", { text: fmt(d, { weekday: "short" }).replace(".", "") })]),
            el("button", { type: "button", onclick: function () { reclasser(e); } }, [el("b", { text: e.titre || "(sans titre)" }), el("span", { text: (e.journee ? "toute la journée" : hm(d) + "–" + hm(new Date(e.fin))) + (e.lieu ? " · " + e.lieu.split("\n")[0] : "") })])
          ]);
        }) : [el("li", { class: "vide", text: "Aucun rendez-vous classé dans ce projet." })])
      ]);
    var tachesToutes = S.taches.filter(function (t) { return t.activite_id === a.id; });
    var barrePersonnes = filtrePersonnes(a.id, tachesToutes);
    var tachesProjet = barrePersonnes ? filtrerPour(tachesToutes) : tachesToutes;
    var sectionFrise = el("section", { class: "section" }, [el("div", { class: "entete" }, [el("h2", { text: "Aujourd'hui dans ce projet" })]), frise(n, a.id)]);
    // Les tâches d'abord, comme un tableau Notion ; en liste, elles partagent la largeur avec l'agenda.
    if (rub === "taches") f.appendChild(el("section", { class: "section", id: "s-taches" }, vueT === "tableau"
      ? [enteteTaches, barrePersonnes, tableauTaches(tachesProjet, { activite: a.id })]
      : [enteteTaches, barrePersonnes, listeNotion(tachesProjet, {}),champAjout(a.id, null, "+ Ajouter une tâche (sans date)")]));
    if (rub === "mails") f.appendChild(vueBoite(a));
    if (rub === "agenda") f.appendChild(el("section", { class: "section section-agenda" }, [agendaComplet({ projet: a.id })]));
    if (rub === "clients") f.appendChild(sectionClients(a));
    if (rub === "compta") f.appendChild(sectionComptaProjet(a));
    if (rub === "recrutement") f.appendChild(sectionRecrutement(a));
    if (rub === "recos") f.appendChild(sectionRecommandations(a));
    if (rub === "factures") f.appendChild(sectionFactures(a));
    if (rub === "production") f.appendChild(sectionProduction(a));

    var kpis = kpisProjet(a);
    if (rub === "chiffres" && kpis.length) {
      var maj = estPartenaires(a) ? "Calculés en direct à partir des fiches partenaires" + (a.mise_a_jour ? " · billetterie mise à jour le " + fmt(new Date(a.mise_a_jour), { day: "numeric", month: "long" }) : "")
        : reglages(a).total ? "Calculés en direct à partir des affaires" : a.mise_a_jour ? "Mis à jour le " + fmt(new Date(a.mise_a_jour), { day: "numeric", month: "long" }) + ((a.sources || []).length ? " · " + a.sources.join(", ") : "") : "";
      f.appendChild(el("section", { class: "section" }, [
        el("div", { class: "entete", id: "s-chiffres" }, [el("h2", { text: "Les chiffres" }), el("p", { class: "aside", text: maj })]),
        el("div", { class: "chiffres" }, kpis.map(function (k) {
          var ecart = typeof k.valeur === "number" && typeof k.precedent === "number" && k.precedent ? (k.valeur - k.precedent) / Math.abs(k.precedent) * 100 : null;
          var pctObj = typeof k.objectif === "number" && k.objectif > 0 && typeof k.valeur === "number" ? Math.min(100, Math.max(0, k.valeur / k.objectif * 100)) : null;
          return el("div", { class: "chiffre-grand" + (k.alerte ? " alerte" : "") }, [
            el("span", { class: "etiquette", text: k.label }),
            el("b", {}, [typeof k.valeur === "number" ? fmtN.format(k.valeur) : String(k.valeur), k.unite ? el("small", { text: " " + k.unite }) : null]),
            ecart != null ? el("span", { class: "ecart " + (ecart >= 0 ? "hausse" : "baisse"), text: (ecart >= 0 ? "+" : "") + fmtN.format(Math.round(ecart)) + " % vs " + nombre(k.precedent, k.unite) }) : null,
            pctObj != null ? el("span", { class: "objectif" }, [el("i", { style: "width:" + pctObj + "%" }), el("em", { text: Math.round(pctObj) + " % de " + nombre(k.objectif, k.unite) })]) : null,
            k.detail ? el("p", { text: k.detail }) : null
          ]);
        })),
        a.serie ? serie(a.serie, a.couleur) : null
      ]));
    }

    var notes = el("textarea", { class: "notes", rows: "6", "aria-label": "Notes du projet", placeholder: "Notes libres, enregistrées automatiquement." });
    notes.value = a.notes || "";
    notes.addEventListener("change", function () { a.notes = notes.value; db.from("activites").update({ notes: notes.value }).eq("id", a.id).then(verifier).then(function () { signaler("Notes enregistrées"); }); });
    if (rub === "notes") f.appendChild(el("section", { class: "section", id: "s-notes" }, [el("div", { class: "entete" }, [el("h2", { text: "Notes" })]), notes]));
    // Le titre de la rubrique est déjà en tête de page : on retire celui de la section s'il le répète
    var nomRub = (rubriquesDe(a).filter(function (x) { return x.id === rub; })[0] || {}).nom;
    var h2 = f.querySelector(".section .entete h2");
    if (h2 && (h2.textContent === nomRub || (rub === "chiffres" && h2.textContent === "Les chiffres"))) h2.remove();
    return f;
  }
  function serie(s, c) {
    var pts = s.points || [];
    if (!pts.length) return null;
    var max = Math.max.apply(null, pts.map(function (p) { return +p.valeur || 0; })) || 1;
    return el("figure", { class: "serie", style: "--c:" + c }, [
      el("figcaption", { text: s.titre }),
      el("div", { class: "barres" }, pts.map(function (p, i) {
        return el("div", { class: "barre" + (i === pts.length - 1 ? " derniere" : "") }, [
          el("em", { text: compact(+p.valeur || 0) }), el("i", { style: "height:" + Math.max(2, (+p.valeur || 0) / max * 100) + "%" }), el("span", { text: p.label })
        ]);
      }))
    ]);
  }

  function sectionClients(a) {
    var r = reglages(a);
    var clients = S.clients.filter(function (c) { return c.activite_id === a.id; });
    var nbPublics = 0;
    if (estPartenaires(a)) {
      // Deux volets : partenaires privés (sponsors, mécènes) et financements publics (subventions)
      // Dépenses (onglet Comptabilité) : mêmes fiches, marquées donnees.public ET donnees.depense (jamais envoyées à l'appli du club)
      var depenses = clients.filter(estDepense);
      var publics = clients.filter(function (c) { return estPublic(c) && !estDepense(c); });
      clients = clients.filter(function (c) { return !estPublic(c); });
      nbPublics = publics.length;
      if (S.vuePart === "publics") return sectionPublics(a, publics, clients.length);
      if (S.vuePart === "budget") return sectionBudget(a, clients, publics, depenses);
    }
    var etapes = (a.etapes || []).length ? a.etapes : Array.from(new Set(clients.map(function (c) { return c.etape; }).filter(Boolean)));
    var pipe = null;
    if (etapes.length && clients.length) {
      pipe = el("div", { class: "pipeline", style: "--c:" + a.couleur }, etapes.map(function (e, i) {
        var cs = clients.filter(function (c) { return c.etape === e; });
        var somme = cs.reduce(function (s, c) { return s + (r.total ? totalClient(a, c) : (+c.montant || 0)); }, 0);
        return el("div", { class: "etape" + (cs.length ? "" : " vide-etape"), style: "--o:" + (0.25 + 0.75 * (i + 1) / etapes.length) }, [
          el("b", { text: String(cs.length) }), el("span", { text: e }), somme ? el("em", { text: compact(somme) + " €" + (r.total ? " de comm." : "") }) : null
        ]);
      }));
    }
    var tri = clients.slice().sort(function (x, y) {
      if (r.champs) {
        // Étape la plus avancée d'abord (les affaires abandonnées en bas), puis la signature la plus récente
        var ix = estAbandonne(x) ? -1 : etapes.indexOf(x.etape), iy = estAbandonne(y) ? -1 : etapes.indexOf(y.etape);
        if (ix !== iy) return iy - ix;
        var sx = valeurChamp(x, "date_acte") || valeurChamp(x, "date_compromis") || "", sy = valeurChamp(y, "date_acte") || valeurChamp(y, "date_compromis") || "";
        if (sx !== sy) return sx < sy ? 1 : -1;
        return (+y.montant || 0) - (+x.montant || 0);
      }
      var dx = x.prochaine_action_le || "9999", dy = y.prochaine_action_le || "9999";
      return dx < dy ? -1 : dx > dy ? 1 : x.nom.localeCompare(y.nom);
    });
    var pm = estPartenaires(a), barre = null, vuePart = "liste", filtreGm = ""; // tableau par étape retiré le 01/12/2026 (jugé peu clair)
    if (pm) {
      var filtre = S.filtrePart || "tous", nature = S.filtreNature || "", aRelancer = !!S.filtreRelance;
      var nbs = { tous: tri.length, partenaires: tri.filter(estSigne).length, prospects: tri.filter(function (c) { return !estSigne(c) && !estAbandonne(c); }).length,
        financier: tri.filter(function (c) { return natureDe(c) === "financier"; }).length, services: tri.filter(function (c) { return natureDe(c) === "services"; }).length,
        relance: tri.filter(estARelancer).length };
      var fm = S.filtreMatch || "", toutes = tri.filter(function (c) { return !estAbandonne(c); });
      tri = tri.filter(function (c) {
        var p = presencePartenaire(c);
        return (filtre === "partenaires" ? estSigne(c) : filtre === "prospects" ? !estSigne(c) && !estAbandonne(c) : true)
          && (!nature || natureDe(c) === nature) && (!aRelancer || estARelancer(c))
          && (!fm || (estSigne(c) && p && p.match && (fm === "inscrits" ? p.places_prochain > 0 : fm === "a-inviter" ? p.dans_appli && !p.places_prochain : p.dans_appli === false)))
          && (!S.filtreRenouv || aRenouveler(c)) && (!S.filtreCp || (estSigne(c) && cpRestantes(c) > 0))
          && (!S.filtreSuivi || (S.filtreSuivi === "personne" ? !suiviPar(c) : suiviPar(c) === S.filtreSuivi));
      });
      filtreGm = fm === "inscrits" ? "Inscrits au prochain match" : fm === "a-inviter" ? "À inviter au prochain match" : fm === "hors" ? "Sans compte dans l'appli"
        : S.filtreRenouv ? "Renouvellements à faire" : S.filtreCp ? "Contreparties à livrer" : "";
      var bouton = function (cle, libelle, actif, clic) { return el("button", { type: "button", class: "puce-choix" + (actif ? " actif" : ""), "aria-pressed": actif ? "true" : "false", onclick: clic }, [libelle, nbs[cle] != null ? el("em", { text: String(nbs[cle]) }) : null]); };
      barre = el("div", { class: "barre-partenaires" }, [
        el("div", { class: "groupe-choix" }, [["tous", "Tous"], ["partenaires", "Partenaires"], ["prospects", "Prospects"]].map(function (x) {
          return bouton(x[0], x[1], filtre === x[0], function () { S.filtrePart = x[0]; dessiner(); });
        })),
        el("div", { class: "groupe-choix" }, [["financier", "Financiers"], ["services", "Services"]].map(function (x) {
          return bouton(x[0], x[1], nature === x[0], function () { S.filtreNature = nature === x[0] ? "" : x[0]; dessiner(); });
        })),
        el("div", { class: "groupe-choix" }, [bouton("relance", "À relancer", aRelancer, function () { S.filtreRelance = !aRelancer; dessiner(); })]),
        // Suivi par (couleurs des tâches) : un clic n'affiche que les partenaires de cette personne
        membresDuProjet(a.id).length > 1 ? el("div", { class: "groupe-choix filtre-personnes", role: "group", "aria-label": "Suivi par" },
          membresDuProjet(a.id).map(function (m) { return [m.user_id, (m.nom || "Membre").split(" ")[0], couleurMembre(m.user_id)]; }).concat([["personne", "Personne", null]]).map(function (x) {
            var actif = S.filtreSuivi === x[0], n = toutes.filter(function (c) { return x[0] === "personne" ? !suiviPar(c) : suiviPar(c) === x[0]; }).length;
            return el("button", { type: "button", class: "puce-choix puce-personne" + (actif ? " actif" : ""), style: x[2] ? "--m:" + x[2] : null, "aria-pressed": actif ? "true" : "false",
              onclick: function () { S.filtreSuivi = actif ? "" : x[0]; dessiner(); } }, [x[2] ? el("i", { "aria-hidden": "true" }) : null, x[1], el("em", { text: String(n) })]);
          })) : null
      ]);
    }
    if (!pm && r.champs && FACTURATION[a.id]) {
      relireTiime(false); // la colonne Facture suit Tiime
      // Berkay : une année par affaire (période, sinon date de l'acte ou du compromis) ; sans date = affaire en cours
      var annees = Array.from(new Set(tri.map(anneeAffaire).filter(Boolean))).sort();
      var fa = S.filtreAnnee || "tout";
      var nbA = function (v) { return tri.filter(function (c) { return v === "tout" || (anneeAffaire(c) || "en-cours") === v; }).length; };
      var choix = [["tout", "Tout"]].concat(annees.map(function (y) { return [y, y]; }), [["en-cours", "En cours"]]);
      barre = el("div", { class: "barre-partenaires" }, [el("div", { class: "groupe-choix" }, choix.map(function (x) {
        return el("button", { type: "button", class: "puce-choix" + (fa === x[0] ? " actif" : ""), "aria-pressed": fa === x[0] ? "true" : "false",
          onclick: function () { S.filtreAnnee = x[0]; dessiner(); } }, [x[1], el("em", { text: String(nbA(x[0])) })]);
      }))]);
      if (fa !== "tout") tri = tri.filter(function (c) { return (anneeAffaire(c) || "en-cours") === fa; });
    }
    var nom = el("input", { type: "text", placeholder: pm ? "+ Nouveau prospect (nom de l'entreprise)" : r.champs ? "+ Nouvelle affaire (nom de l'investisseur)" : "+ Nouveau client ou prospect", "aria-label": "Nom du client" });
    var ajout = el("form", { class: "ajout" }, [nom]);
    ajout.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!nom.value.trim()) return;
      db.from("clients").insert({ activite_id: a.id, nom: nom.value.trim(), etape: etapes[0] || null }).select().single().then(verifier).then(function (res) {
        S.clients.push(res.data); S.ouvert = res.data.id; dessiner();
      });
    });
    var liste = pm ? listePartenaires(a, tri, etapes)
      : r.champs ? tableauAffaires(a, tri, etapes)
      : el("ul", { class: "clients" }, tri.length ? tri.map(function (c) { return ligneClient(c, etapes, a); }) : [el("li", { class: "vide", text: "Aucun client pour l'instant." })]);
    var panneau = null;
    if (pm && S.ouvert) { var co = clients.filter(function (c) { return c.id === S.ouvert; })[0]; if (co) panneau = panneauPartenaire(co, etapes, a); }
    return el("section", { class: "section", id: "s-clients" }, [
      pm ? voletsPartenaires("prives", clients.length, nbPublics)
        : el("div", { class: "entete" }, [el("h2", { text: r.titre_clients || "Clients et suivis" }), el("p", { class: "aside", text: clients.length + (clients.length > 1 ? " fiches" : " fiche") })]),
      pm ? tableauDeBordPartenaires(a, clients) : pipe,
      pm ? el("div", { class: "liste-part-titre" }, [el("h3", { text: "Tous les partenaires" }), filtreGm ? el("button", { type: "button", class: "puce-choix actif", onclick: function () { voirListe({}); } }, [filtreGm, el("em", { text: "×" })]) : null]) : null,
      barre, pm ? ajout : null, liste, pm ? null : ajout, panneau // barre : filtres partenaires (Harnes) ou années (Berkay)
    ]);
  }

  // Tableau façon tableur pour les projets à colonnes propres (Berkay) : une ligne par affaire, totaux en pied.
  function anneeAffaire(c) {
    var d = c.donnees || {}, per = "", act = S.activites.filter(function (x) { return x.id === c.activite_id; })[0];
    (reglages(act).champs || []).forEach(function (ch) { if (/p[ée]riode/i.test(ch.label || "") && d[ch.cle]) per = String(d[ch.cle]); });
    var m = String(per || d.date_acte || d.date_compromis || "").match(/20\d\d/);
    return m ? m[0] : null;
  }
  // La facture d'une affaire : rattachée par client_id, ou retrouvée par le nom dans l'objet (factures venues de Tiime)
  function factureAffaire(a, c) {
    var fs = facturesDe(a).filter(function (f) { return f.statut !== "annulee" && ttc(f) > 0; });
    var norm = function (t) { return String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z]+/).filter(function (x) { return x.length > 3; }); };
    var communs = ["commission", "apporteur", "affaire", "affaires", "immeuble", "vente", "client", "facture"];
    var mots = norm(c.nom).filter(function (m) { return communs.indexOf(m) < 0; });
    // Noms écrits un peu différemment selon les documents (Trutchev / Truhtchev) : 2 lettres d'écart tolérées
    var proche = function (x, y) {
      if (x === y) return true;
      if (Math.abs(x.length - y.length) > 2 || Math.min(x.length, y.length) < 5) return false;
      var d = []; for (var i = 0; i <= x.length; i++) { d[i] = [i]; for (var j = 1; j <= y.length; j++) d[i][j] = i ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)) : j; }
      return d[x.length][y.length] <= 2;
    };
    return fs.filter(function (f) { return f.client_id === c.id; })[0]
      || fs.filter(function (f) { return !f.client_id && norm(f.objet).some(function (w) { return mots.some(function (m) { return proche(m, w); }); }); })[0] || null;
  }
  function celluleFacture(a, c) {
    var f = factureAffaire(a, c);
    if (f) return el("td", { class: "facture-affaire" }, [el("a", { href: "#" + a.id + "/factures", class: "puce" + (f.statut === "payee" ? " gagne" : ""),
      onclick: function (ev) { ev.stopPropagation(); S.factureOuverte = f.id; }, text: "n° " + f.numero + " · " + (STATUTS_FACTURE[f.statut] || f.statut).toLowerCase() })]);
    if (estAbandonne(c)) return el("td", { text: "" });
    return el("td", { class: "facture-affaire" }, [el("button", { type: "button", class: "btn-contour petit", text: "Lancer la facture", onclick: function (ev) {
      ev.stopPropagation();
      var t = totalClient(a, c);
      ouvrirFacturation(a, { affaire: c.nom, client_id: c.id, montant: t ? Math.round(t / 1.2 * 100) / 100 : null });
    } })]);
  }
  function tableauAffaires(a, clients, etapes) {
    var r = reglages(a);
    var visibles = (r.champs || []).filter(function (ch) { return ch.colonne !== false; });
    var argent = function (v) { return v ? fmtN.format(Math.round(v)) + " €" : "–"; };
    var cellule = function (ch, c) {
      var v = valeurChamp(c, ch.cle);
      if (ch.type === "date") return el("td", { class: "date" + (ch.cle === "rdv" && v && v >= isoJour(new Date()) ? " a-venir" : ""), text: v ? fmt(lireJour(v), { day: "numeric", month: "short" }) : "–" });
      if (ch.cle === "pack" && v) return el("td", {}, [el("span", { class: "hs-pack petit", style: "--p:" + (COULEURS_PACK[v] || a.couleur), text: v })]);
      return el("td", { class: ch.type === "euros" ? "nb" : "", text: ch.type === "euros" ? argent(+v) : (v || "–") });
    };
    var avecFacture = !!FACTURATION[a.id];
    var nbCol = 4 + visibles.length + (r.total ? 1 : 0) + (avecFacture ? 1 : 0);
    var textes = visibles.filter(function (ch) { return ch.type !== "euros" && ch.type !== "date"; }),
        euros = visibles.filter(function (ch) { return ch.type === "euros"; }),
        dates = visibles.filter(function (ch) { return ch.type === "date"; });
    var corps = [];
    clients.forEach(function (c) {
      var ouvert = S.ouvert === c.id;
      corps.push(el("tr", { class: "ligne-affaire" + (ouvert ? " ouverte" : "") + (estAbandonne(c) ? " abandon" : "") + (S.vientDeBouger === c.id ? " vient-de-bouger" : ""), "data-id": c.id,
        onclick: function () { S.ouvert = ouvert ? null : c.id; dessiner(); } }, [
        el("th", { scope: "row" }, [el("button", { type: "button", "aria-expanded": ouvert ? "true" : "false", text: c.nom })]),
        el("td", {}, [el("span", { class: "puce" + ((r.etapes_gagnees || []).indexOf(c.etape) >= 0 ? " gagne" : ""), text: c.etape || "—" })])
      ].concat(textes.map(function (ch) { return cellule(ch, c); }),
        [el("td", { class: "nb", text: argent(+c.montant) })],
        euros.map(function (ch) { return cellule(ch, c); }),
        r.total ? [el("td", { class: "nb total", text: argent(totalClient(a, c)) })] : [],
        dates.map(function (ch) { return cellule(ch, c); }),
        avecFacture ? [celluleFacture(a, c)] : [],
        [(function () {
          var j = c.prochaine_action_le ? joursDepuis(lireJour(c.prochaine_action_le)) : null;
          return el("td", { class: "suite" + (j != null && j < 0 ? " retard" : j === 0 ? " auj" : ""), title: c.prochaine_action || "",
            text: c.prochaine_action_le ? quand(lireJour(c.prochaine_action_le)) : "" });
        })()])));
      if (ouvert) corps.push(el("tr", { class: "detail-affaire" }, [el("td", { colspan: String(nbCol + 1) }, [ficheClient(c, etapes, a)])]));
    });
    var actifs = clients.filter(function (c) { return !estAbandonne(c); });
    var somme = function (f) { return actifs.reduce(function (s, c) { return s + (+f(c) || 0); }, 0); };
    var pied = el("tr", {}, [el("th", { scope: "row", text: "Total" }), el("td", { text: actifs.length + " affaires" })]
      .concat(textes.map(function () { return el("td"); }),
        [el("td", { class: "nb", text: argent(somme(function (c) { return c.montant; })) })],
        euros.map(function (ch) { return el("td", { class: "nb", text: argent(somme(function (c) { return valeurChamp(c, ch.cle); })) }); }),
        r.total ? [el("td", { class: "nb total", text: argent(somme(function (c) { return totalClient(a, c); })) })] : [],
        dates.map(function () { return el("td"); }), avecFacture ? [el("td")] : [], [el("td")]));
    var tete = el("tr", {}, [el("th", { scope: "col", text: estPartenaires(a) ? "Partenaire" : "Client" }), el("th", { scope: "col", text: "Étape" })]
      .concat(textes.map(function (ch) { return el("th", { scope: "col", text: ch.label }); }),
        [el("th", { scope: "col", class: "nb", text: r.libelle_montant || "Montant" })],
        euros.map(function (ch) { return el("th", { scope: "col", class: "nb", text: ch.label }); }),
        r.total ? [el("th", { scope: "col", class: "nb total", text: r.total.label })] : [],
        dates.map(function (ch) { return el("th", { scope: "col", text: ch.label.replace(/ signé le$/, "") }); }),
        avecFacture ? [el("th", { scope: "col", text: "Facture" })] : [],
        [el("th", { scope: "col", text: r.libelle_relance || "Relance" })]));
    return el("div", { class: "tableau-defile", style: "--c:" + a.couleur }, [el("table", { class: "affaires" }, [el("thead", {}, [tete]), el("tbody", {}, corps), el("tfoot", {}, [pied])])]);
  }

  function tableauPartenaires(a, clients, etapes) {
    var ouvert = S.ouvert && clients.filter(function (c) { return c.id === S.ouvert; })[0];
    var argent = function (v) { return v ? fmtN.format(Math.round(v)) + " €" : ""; };
    var cols = etapes.concat(clients.some(function (c) { return !c.etape || etapes.indexOf(c.etape) < 0; }) ? [""] : []);
    var tableau = el("div", { class: "tableau-taches tableau-partenaires", style: "--c:" + a.couleur + ";--n:" + cols.length + ";grid-template-columns:repeat(" + cols.length + ", minmax(210px, 1fr))" }, cols.map(function (e) {
      var cs = clients.filter(function (c) { return e ? c.etape === e : (!c.etape || etapes.indexOf(c.etape) < 0); });
      var somme = cs.reduce(function (t, c) { return t + (+c.montant || 0); }, 0);
      return el("section", { class: "col-statut col-etape" + (estAbandonne({ etape: e }) ? " perdu" : estSigne({ etape: e }) ? " signe" : ""), "data-statut": e, "aria-label": e || "Sans étape" }, [
        el("header", {}, [el("span", { class: "statut-pastille", text: e || "Sans étape" }), el("span", { class: "colonne-nb", text: String(cs.length) }),
          somme ? el("span", { class: "colonne-somme", text: compact(somme) + " €" }) : null]),
        el("ul", { class: "colonne-cartes" }, cs.map(function (c) {
          var d = c.donnees || {}, j = c.prochaine_action_le ? joursDepuis(lireJour(c.prochaine_action_le)) : null;
          var meta = [];
          if (d.pack) meta.push(el("span", { class: "hs-pack petit", style: "--p:" + (COULEURS_PACK[d.pack] || a.couleur), text: d.pack }));
          if (c.montant) meta.push(el("span", { class: "carte-date", text: argent(+c.montant) }));
          if (c.prochaine_action_le) meta.push(el("span", { class: "carte-date" + (j < 0 ? " retard" : ""), title: c.prochaine_action || "", text: quand(lireJour(c.prochaine_action_le)) }));
          var li = el("li", { class: "carte-tache carte-partenaire" + (S.ouvert === c.id ? " ouverte" : "") + (S.vientDeBouger === c.id ? " vient-de-bouger" : ""), "data-id": c.id, style: "--c:" + a.couleur }, [
            el("button", { type: "button", class: "carte-titre", title: "Ouvrir la fiche (ou glisser vers une autre étape)", onclick: function () {
              if (Date.now() - (S.finGlisse || 0) < 350) return;
              S.ouvert = S.ouvert === c.id ? null : c.id; dessiner();
              var f = app.querySelector(".fiche-partenaire"); if (f) f.scrollIntoView({ block: "start", behavior: mouvementReduit ? "auto" : "smooth" });
            } }, [el("span", { text: c.nom }), c.prochaine_action ? el("small", { text: c.prochaine_action }) : null]),
            meta.length ? el("div", { class: "carte-meta" }, meta) : null
          ]);
          activerGlisser(li, c, { col: ".col-etape", tab: ".tableau-partenaires", deposer: function (etape) {
            if (!etape || etape === c.etape) return;
            var maj = { etape: etape, type: estSigne({ etape: etape }) ? "partenaire" : estAbandonne({ etape: etape }) ? c.type : "prospect" };
            Object.assign(c, maj); S.vientDeBouger = c.id;
            db.from("clients").update(maj).eq("id", c.id).then(verifier).then(function () { signaler(c.nom + " · passé en « " + etape + " »"); });
            dessiner(); setTimeout(function () { S.vientDeBouger = null; }, 1600);
          } });
          return li;
        }))
      ]);
    }));
    return el("div", { class: "partenaires-vue" }, [
      ouvert ? el("div", { class: "fiche-partenaire", style: "--c:" + a.couleur }, [
        el("div", { class: "fiche-partenaire-tete" }, [el("b", { text: ouvert.nom }),
          el("button", { type: "button", class: "btn-texte", text: "Fermer", onclick: function () { S.ouvert = null; dessiner(); } })]),
        ficheClient(ouvert, etapes, a)
      ]) : null,
      tableau
    ]);
  }

  // ---------- Suivi des partenaires (Harnes, 1er décembre 2026) : bandeau « À faire », liste épurée, fiche sur le côté ----------
  function dernierEchange(c) {
    var s = S.suivis.filter(function (x) { return x.client_id === c.id; })[0];
    return s ? (s.le ? new Date(s.le) : new Date()) : null;
  }
  // Présence au prochain match et comptes dans l'appli du club (données posées par sync-harnes dans donnees.appli)
  function presencePartenaire(c) { var p = (c.donnees || {}).appli; return p && typeof p === "object" ? p : null; }
  // ---------- Tableau de bord du manager général (Harnes, 2 décembre 2026) : remplace le bandeau « À faire » ----------
  // Quatre blocs lisibles d'un coup d'œil : prochain match, saison en euros, ce qui est à faire (relances, renouvellements,
  // contreparties), répartition par pack. Chaque bloc filtre la liste en dessous d'un clic.
  function voirListe(maj) {
    S.filtrePart = "tous"; S.filtreNature = ""; S.filtreRelance = false; S.filtreMatch = ""; S.filtreRenouv = false; S.filtreCp = false;
    Object.assign(S, maj); dessiner();
    var l = app.querySelector(".liste-part-titre"); if (l) l.scrollIntoView({ block: "start", behavior: mouvementReduit ? "auto" : "smooth" });
  }
  function aRenouveler(c) {
    var d = c.donnees || {}, fin = d.cloture, lim = isoJour(new Date(Date.now() + 120 * JOUR));
    return estSigne(c) && (d.saison_suivante == null || d.saison_suivante === "") && (!fin || fin <= lim);
  }
  function cpRestantes(c) { var cp = (c.donnees || {}).contreparties; return Array.isArray(cp) ? cp.filter(function (x) { return !x.fait; }).length : 0; }
  function nomMatch(n) { return String(n || "").replace(/^.*?\bHVB\s*vs\s*/i, "HVB – ").replace(/\s+/g, " ").trim(); }
  function tableauDeBordPartenaires(a, clients) {
    var euros = function (v) { return fmtN.format(Math.round(v || 0)) + " €"; };
    var auj = isoJour(new Date());
    var actifs = clients.filter(function (c) { return !estAbandonne(c); });
    var signes = actifs.filter(estSigne), prospects = actifs.filter(function (c) { return !estSigne(c); });
    var somme = function (cs, f) { return cs.reduce(function (s, c) { return s + (+(f ? f(c) : c.montant) || 0); }, 0); };

    // 1. Prochain match (appli du club)
    var avecMatch = signes.filter(function (c) { var p = presencePartenaire(c); return p && p.match; });
    var ref = avecMatch.map(presencePartenaire)[0];
    var match = null;
    if (ref) {
      var inscrits = avecMatch.filter(function (c) { return presencePartenaire(c).places_prochain > 0; });
      var aInviter = avecMatch.filter(function (c) { var p = presencePartenaire(c); return p.dans_appli && !p.places_prochain; });
      var horsAppli = avecMatch.filter(function (c) { return presencePartenaire(c).dans_appli === false; });
      var places = somme(inscrits, function (c) { return presencePartenaire(c).places_prochain; });
      // Heure de Billetweb sans fuseau = heure de Paris telle quelle ; avec fuseau, affichée à l'heure de Paris
      var naif = ref.debut && !/(Z|[+-]\d\d:?\d\d)$/.test(ref.debut), tz = naif ? "UTC" : "Europe/Paris";
      var debut = ref.debut ? new Date(Date.parse(naif ? ref.debut.replace(" ", "T") + "Z" : ref.debut)) : null;
      var jour = debut ? fmt(debut, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: tz }).split("/") : null;
      var j = jour ? joursDepuis(new Date(+jour[2], +jour[1] - 1, +jour[0])) : null;
      var part = avecMatch.length ? inscrits.length / avecMatch.length : 0;
      var ligneStat = function (n, libelle, cls, clic) {
        return el("button", { type: "button", class: "gm-stat " + cls, onclick: clic, disabled: n ? null : true }, [el("b", { text: String(n) }), el("span", { text: libelle })]);
      };
      match = el("section", { class: "gm-bloc gm-match" }, [
        el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Prochain match à domicile" }),
          j != null ? el("span", { class: "gm-compte" + (j <= 3 ? " proche" : ""), text: j <= 0 ? "Aujourd'hui" : "J-" + j }) : null]),
        el("h3", { class: "gm-match-nom", text: nomMatch(ref.match) }),
        debut ? el("p", { class: "gm-match-date", text: fmt(debut, { weekday: "long", day: "numeric", month: "long", timeZone: tz }) + " · " + fmt(debut, { hour: "2-digit", minute: "2-digit", timeZone: tz }).replace(":", " h ").replace(/ h 00$/, " h") }) : null,
        el("div", { class: "gm-jauge-ligne" }, [
          el("p", { class: "gm-gros" }, [el("b", { text: String(inscrits.length) }), el("span", { text: " / " + avecMatch.length + " partenaires inscrits" })]),
          places ? el("p", { class: "gm-sous", text: places + (places > 1 ? " places VIP réservées" : " place VIP réservée") }) : null]),
        el("div", { class: "gm-jauge", role: "img", "aria-label": Math.round(part * 100) + " % des partenaires inscrits" }, [el("i", { style: "width:" + Math.max(part ? 3 : 0, part * 100) + "%" })]),
        el("div", { class: "gm-stats" }, [
          ligneStat(inscrits.length, "inscrits", "ok", function () { voirListe({ filtreMatch: "inscrits" }); }),
          ligneStat(aInviter.length, "à inviter (compte dans l'appli, pas de place)", "attention", function () { voirListe({ filtreMatch: "a-inviter" }); }),
          ligneStat(horsAppli.length, "sans compte dans l'appli", "neutre", function () { voirListe({ filtreMatch: "hors" }); })])
      ]);
    } else {
      match = el("section", { class: "gm-bloc gm-match vide-bloc" }, [el("p", { class: "etiquette", text: "Prochain match à domicile" }),
        el("p", { class: "vide", text: "Les inscriptions des partenaires arrivent de l'appli du club au prochain passage de la synchro." })]);
    }

    // 2. La saison en euros
    var total = somme(signes), srv = somme(signes.filter(function (c) { return natureDe(c) === "services"; })),
        mixte = somme(signes.filter(function (c) { return natureDe(c) === "mixte"; })), fin = total - srv - mixte;
    var facture = somme(signes.filter(function (c) { return /factur|encaiss/i.test(c.etape || ""); })), encaisse = somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }));
    var precedente = somme(signes, function (c) { return (c.donnees || {}).saison_precedente; });
    var evol = precedente ? Math.round((total - precedente) / precedente * 100) : null;
    var pipe = somme(prospects);
    var seg = function (v, cls, titre) { return v > 0 ? el("i", { class: cls, style: "flex:" + v, title: titre + " : " + euros(v) }) : null; };
    var chiffre = function (lib, val, sous, cls) { return el("div", { class: "gm-chiffre" + (cls ? " " + cls : "") }, [el("span", { class: "gm-lib", text: lib }), el("b", { text: val }), sous ? el("small", { text: sous }) : null]); };
    var saison = el("section", { class: "gm-bloc gm-saison" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Saison 2026-2027" }),
        evol != null ? el("span", { class: "gm-evol " + (evol >= 0 ? "hausse" : "baisse"), text: (evol >= 0 ? "+" : "") + evol + " % sur 2025-2026" }) : null]),
      el("p", { class: "gm-gros" }, [el("b", { text: euros(total) }), el("span", { text: " signés · " + signes.length + (signes.length > 1 ? " partenaires" : " partenaire") })]),
      total ? el("div", { class: "gm-repart" }, [seg(fin, "fin", "Financier"), seg(mixte, "mix", "Mixte"), seg(srv, "srv", "Services")]) : null,
      total ? el("ul", { class: "gm-legende" }, [
        el("li", {}, [el("i", { class: "fin" }), "Financier ", el("b", { text: euros(fin) })]),
        mixte ? el("li", {}, [el("i", { class: "mix" }), "Mixte ", el("b", { text: euros(mixte) })]) : null,
        el("li", {}, [el("i", { class: "srv" }), "Services ", el("b", { text: euros(srv) })])]) : null,
      el("div", { class: "gm-chiffres" }, [
        chiffre("Facturé", euros(facture), total ? Math.round(facture / total * 100) + " % du signé" : null),
        chiffre("Encaissé", euros(encaisse), total ? Math.round(encaisse / total * 100) + " % du signé" : null, facture > encaisse ? "" : "ok"),
        chiffre("Reste à encaisser", euros(total - encaisse), null, total - encaisse > 0 ? "attention" : "ok"),
        chiffre("En discussion", pipe ? euros(pipe) : String(prospects.length), prospects.length + (prospects.length > 1 ? " prospects" : " prospect"))])
    ]);

    // 3. À faire cette semaine
    var relances = actifs.filter(estARelancer).sort(function (x, y) {
      var dx = x.prochaine_action_le || "0000", dy = y.prochaine_action_le || "0000"; return dx < dy ? -1 : dx > dy ? 1 : (+y.montant || 0) - (+x.montant || 0);
    });
    var renouv = signes.filter(aRenouveler).sort(function (x, y) { return (+y.montant || 0) - (+x.montant || 0); });
    var cps = signes.filter(function (c) { return cpRestantes(c) > 0; }).sort(function (x, y) { return cpRestantes(y) - cpRestantes(x); });
    var nbCp = signes.reduce(function (s, c) { var cp = (c.donnees || {}).contreparties; return s + (Array.isArray(cp) ? cp.length : 0); }, 0);
    var nbCpFaites = nbCp - signes.reduce(function (s, c) { return s + cpRestantes(c); }, 0);
    var ouvrir = function (c, onglet) { return function () { S.ouvert = c.id; S.ongletPart = onglet || "infos"; dessiner(); }; };
    var colonne = function (titre, n, sousTitre, cs, detail, voirTout, onglet, vide) {
      return el("section", { class: "gm-bloc gm-col" }, [
        el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: titre }), el("span", { class: "gm-nb" + (n ? " actif" : ""), text: String(n) })]),
        sousTitre ? el("p", { class: "gm-col-sous", text: sousTitre }) : null,
        cs.length ? el("ul", { class: "gm-liste" }, cs.slice(0, 5).map(function (c) {
          var dt = detail(c);
          return el("li", { style: "--pc:" + couleurPartenaire(c) }, [el("button", { type: "button", onclick: ouvrir(c, onglet) }, [el("span", { class: "gm-nom" }, [el("i", { class: "pastille-part", "aria-hidden": "true" }), c.nom]), el("small", { class: dt.cls || "", text: dt.texte })])]);
        })) : el("p", { class: "gm-rien", text: vide }),
        cs.length > 5 ? el("button", { type: "button", class: "gm-tout", text: "Voir les " + cs.length, onclick: voirTout }) : null
      ]);
    };
    var colRelances = colonne("Relances", relances.length, null, relances, function (c) {
      if (jamaisContacte(c)) return { texte: "Premier contact à faire", cls: "a-faire" };
      var jj = joursDepuis(lireJour(c.prochaine_action_le));
      return { texte: (c.prochaine_action || "Relancer") + " · " + (jj < 0 ? "en retard de " + (-jj) + " j" : "aujourd'hui"), cls: jj < 0 ? "retard" : "" };
    }, function () { voirListe({ filtreRelance: true }); }, "historique", "Personne à relancer aujourd'hui.");
    var montantSuivant = somme(signes, function (c) { return (c.donnees || {}).saison_suivante; });
    var colRenouv = colonne("Renouvellements 2027-2028", renouv.length,
      montantSuivant ? euros(montantSuivant) + " déjà prévus sur " + euros(total) + " (" + Math.round(montantSuivant / (total || 1) * 100) + " %)" : "Aucun montant 2027-2028 noté pour l'instant",
      renouv, function (c) {
        var f = (c.donnees || {}).cloture;
        return { texte: (c.montant ? euros(+c.montant) + " · " : "") + (f ? (f < auj ? "contrat terminé le " : "fin le ") + fmt(lireJour(f), { day: "numeric", month: "short" }) : "à négocier"), cls: f && f < auj ? "retard" : "" };
      }, function () { voirListe({ filtreRenouv: true }); }, "infos", "Tous les renouvellements sont engagés.");
    var colCp = colonne("Contreparties à livrer", signes.reduce(function (s, c) { return s + cpRestantes(c); }, 0),
      nbCp ? nbCpFaites + " livrées sur " + nbCp + " promises" : "Note les contreparties promises dans chaque fiche",
      cps, function (c) { var n = cpRestantes(c); return { texte: n + (n > 1 ? " restent à livrer" : " reste à livrer") }; },
      function () { voirListe({ filtreCp: true }); }, "contreparties", nbCp ? "Tout est livré." : "Rien de noté pour l'instant.");

    // 4. Répartition par pack
    var packs = {};
    signes.forEach(function (c) { var k = (c.donnees || {}).pack || "Sans pack"; packs[k] = packs[k] || { n: 0, v: 0 }; packs[k].n++; packs[k].v += +c.montant || 0; });
    var ordre = Object.keys(COULEURS_PACK).concat(Object.keys(packs).filter(function (k) { return !COULEURS_PACK[k]; })).filter(function (k) { return packs[k]; });
    var maxPack = Math.max.apply(null, ordre.map(function (k) { return packs[k].v; }).concat([1]));
    var repart = ordre.length ? el("section", { class: "gm-bloc gm-packs" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Par pack" })]),
      el("ul", { class: "gm-barres" }, ordre.map(function (k) {
        return el("li", {}, [el("span", { class: "gm-pack-nom" }, [el("i", { style: "background:" + (COULEURS_PACK[k] || "var(--encre-3)") }), k]),
          el("span", { class: "gm-barre" }, [el("i", { style: "width:" + Math.max(2, packs[k].v / maxPack * 100) + "%;background:" + (COULEURS_PACK[k] || "var(--encre-3)") })]),
          el("span", { class: "gm-pack-n", text: packs[k].n }), el("b", { text: euros(packs[k].v) })]);
      }))
    ]) : null;

    return el("div", { class: "gm", style: "--c:" + a.couleur }, [
      el("div", { class: "gm-haut" }, [match, saison]),
      el("div", { class: "gm-bas" }, [colRelances, colRenouv, colCp]),
      repart
    ]);
  }
  // ---------- Financements publics (Harnes, 2 décembre 2026) : subventions de la Région, du Département, de la Ville, de l'ANS… ----------
  // Mêmes fiches que les partenaires (table clients, donc mêmes droits pour Yannick), marquées donnees.public ; étapes propres.
  var ETAPES_PUBLIC = ["À préparer", "Déposé", "Accordé", "Versé", "Refusé"];
  var SAISONS_PUBLIC = ["2025-2026", "2026-2027", "2027-2028"];
  // Une saison va du 1er juillet au 30 juin (règle du club, 3 décembre 2026) : la saison ouverte par défaut suit la date du jour
  var SAISON_COURANTE = (function () { var d = new Date(), y = d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); return y + "-" + (y + 1); })();
  if (SAISONS_PUBLIC.indexOf(SAISON_COURANTE) < 0) SAISONS_PUBLIC.push(SAISON_COURANTE);
  // Part d'un financement public dans une saison : une subvention d'année civile (ex. « année civile 2027 ») se partage
  // entre deux saisons, 6 mois chacune (janvier-juin sur la saison qui finit, juillet-décembre sur celle qui commence).
  function anneeCivilePublic(c) { var d = c.donnees || {}, m = /ann[ée]e\s+civile\s*(\d{4})/i.exec((d.dispositif || "") + " " + c.nom); return +d.annee_civile || (m ? +m[1] : 0); }
  function partPublic(c, saison) {
    var an = anneeCivilePublic(c), y = +String(saison).slice(0, 4);
    if (an) return an === y || an === y + 1 ? 0.5 : 0;
    return ((c.donnees || {}).saison || "2026-2027") === saison ? 1 : 0;
  }
  // Montants d'un dossier public (toute la subvention) : accordé (un versement partiel vaut accord au moins pour ce montant),
  // attendu (accordé, sinon demandé pour un dossier en attente), versé
  function versePublic(c) { var d = c.donnees || {}; return d.verse != null && d.verse !== "" ? +d.verse || 0 : statutPublic(c) === "verse" ? +c.montant || 0 : 0; }
  function accordePublic(c) { var s = statutPublic(c); return s === "refuse" ? 0 : s === "accorde" || s === "verse" ? Math.max(+c.montant || +(c.donnees || {}).demande || 0, versePublic(c)) : versePublic(c); }
  function attenduPublic(c) { var s = statutPublic(c); return s === "refuse" ? 0 : s === "accorde" || s === "verse" ? accordePublic(c) : Math.max(+(c.donnees || {}).demande || 0, accordePublic(c)); }
  // Totaux publics d'une saison (montants au prorata pour les subventions d'année civile)
  function publicsSaison(publics, saison) {
    var l = publics.filter(function (c) { return partPublic(c, saison) > 0 && statutPublic(c) !== "refuse"; });
    var t = function (f) { return l.reduce(function (s, c) { return s + f(c) * partPublic(c, saison); }, 0); };
    var enAttente = l.filter(function (c) { var s = statutPublic(c); return s === "depose" || s === "prepa"; });
    return { liste: l, accorde: t(accordePublic), attendu: t(attenduPublic), verse: t(versePublic), demande: t(function (c) { return +(c.donnees || {}).demande || 0; }),
      enAttente: enAttente, attente: t(attenduPublic) - t(accordePublic) };
  }
  function voletsPartenaires(actif, nbPrives, nbPublics) {
    var bouton = function (cle, titre, n) {
      return el("button", { type: "button", class: actif === cle ? "actif" : "", "aria-pressed": actif === cle ? "true" : "false",
        onclick: function () { if (actif === cle) return; S.vuePart = cle; S.ouvert = null; dessiner(); window.scrollTo({ top: 0, behavior: "instant" }); } },
        [el("span", { text: titre }), el("em", { text: String(n) })]);
    };
    var simple = function (cle, titre) {
      return el("button", { type: "button", class: actif === cle ? "actif" : "", "aria-pressed": actif === cle ? "true" : "false",
        onclick: function () { if (actif === cle) return; S.vuePart = cle; S.ouvert = null; dessiner(); window.scrollTo({ top: 0, behavior: "instant" }); } }, [el("span", { text: titre })]);
    };
    return el("div", { class: "volets-part" }, [
      el("h2", { text: actif === "publics" ? "Financements publics" : actif === "budget" ? "Budget global" : "Partenaires" }),
      el("div", { class: "volets-choix", role: "group", "aria-label": "Volet" }, [bouton("prives", "Partenaires privés", nbPrives), bouton("publics", "Financements publics", nbPublics),
        simple("budget", "Budget global")])
    ]);
  }
  // ---------- Comptabilité (3 décembre 2026) : dépenses du club par catégorie, face aux recettes partenaires ----------
  var CATEGORIES_DEPENSE = ["Salaires joueurs", "Salaires staff", "Charges sociales", "Déplacements", "Hébergement et repas", "Salle et matériel",
    "Licences et arbitrage", "Réceptions VIP", "Communication", "Contreparties partenaires", "Assurances", "Autres"];
  // Recettes d'une saison : privés signés (montant de la saison) + subventions accordées ; encaissé = privés encaissés + subventions versées
  function recettesSaison(prives, publics, saison) {
    var montantPrive = function (c) { var d = c.donnees || {}; return +(saison === "2025-2026" ? d.saison_precedente : saison === "2027-2028" ? d.saison_suivante : c.montant) || 0; };
    var signes = prives.filter(function (c) { return !estAbandonne(c) && estSigne(c) && montantPrive(c) > 0; });
    var ps = publicsSaison(publics, saison);
    var somme = function (cs, f) { return cs.reduce(function (t, c) { return t + (+f(c) || 0); }, 0); };
    var services = somme(signes.filter(function (c) { return natureDe(c) === "services"; }), montantPrive);
    // Financements publics comptés au budget : accordés, et demandés pour les dossiers en attente de décision
    return { prive: somme(signes, montantPrive), services: services, public: ps.attendu, publicAccorde: ps.accorde, publicAttente: ps.attente,
      encaisse: (saison === "2026-2027" ? somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }), montantPrive) : 0) + ps.verse };
  }
  function depensesSaison(depenses, saison) {
    var ds = depenses.filter(function (c) { return ((c.donnees || {}).saison || "2026-2027") === saison; });
    return { liste: ds, prevu: ds.reduce(function (t, c) { return t + (+c.montant || 0); }, 0), paye: ds.reduce(function (t, c) { return t + (+(c.donnees || {}).paye || 0); }, 0) };
  }
  function sectionComptaProjet(a) {
    var cs = S.clients.filter(function (c) { return c.activite_id === a.id; });
    return sectionCompta(a, cs.filter(function (c) { return !estPublic(c); }), cs.filter(function (c) { return estPublic(c) && !estDepense(c); }), cs.filter(estDepense));
  }
  function sectionCompta(a, prives, publics, depenses) {
    var euros = function (v) { return (v < 0 ? "- " : "") + fmtN.format(Math.abs(Math.round(v || 0))) + " €"; };
    var saison = S.saisonPublic || SAISON_COURANTE;
    var rec = recettesSaison(prives, publics, saison), dep = depensesSaison(depenses, saison);
    var recettes = rec.prive - rec.services + rec.public; // les services ne paient pas de dépenses
    var resultat = recettes - dep.prevu;
    var choixSaison = el("div", { class: "groupe-choix" }, SAISONS_PUBLIC.map(function (x) {
      return el("button", { type: "button", class: "puce-choix" + (x === saison ? " actif" : ""), "aria-pressed": x === saison ? "true" : "false", onclick: function () { S.saisonPublic = x; dessiner(); } }, [x]);
    }));
    var chiffre = function (lib, val, sous, cls) { return el("div", { class: "gm-chiffre" + (cls ? " " + cls : "") }, [el("span", { class: "gm-lib", text: lib }), el("b", { text: val }), sous ? el("small", { text: sous }) : null]); };
    var max = Math.max(recettes, dep.prevu, 1);
    var hero = el("section", { class: "gm-bloc bg-hero" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Équilibre " + saison }), choixSaison]),
      el("div", { class: "bg-total" }, [el("p", { class: "gm-gros" }, [el("b", { class: resultat < 0 ? "negatif" : "positif", text: (resultat > 0 ? "+ " : "") + euros(resultat) }),
        el("span", { text: resultat < 0 ? " de déficit prévu" : " d'excédent prévu" })])]),
      el("div", { class: "cpt-balance" }, [
        el("div", {}, [el("span", { text: "Recettes" }), el("span", { class: "cpt-barre" }, [el("i", { class: "rec", style: "width:" + recettes / max * 100 + "%" })]), el("b", { text: euros(recettes) })]),
        el("div", {}, [el("span", { text: "Dépenses" }), el("span", { class: "cpt-barre" }, [el("i", { class: "dep", style: "width:" + dep.prevu / max * 100 + "%" })]), el("b", { text: euros(dep.prevu) })])]),
      el("div", { class: "gm-chiffres" }, [
        chiffre("Recettes prévues", euros(recettes), "privés " + euros(rec.prive - rec.services) + " · publics " + euros(rec.public) + (rec.publicAttente ? " (dont " + euros(rec.publicAttente) + " en attente de décision)" : "")),
        chiffre("Dépenses prévues", euros(dep.prevu), dep.liste.length + (dep.liste.length > 1 ? " lignes" : " ligne")),
        chiffre("Déjà payé", euros(dep.paye), dep.prevu ? Math.round(dep.paye / dep.prevu * 100) + " % des dépenses" : null),
        chiffre("Trésorerie partenaires", euros(rec.encaisse - dep.paye), "encaissé moins payé", rec.encaisse - dep.paye < 0 ? "attention" : "ok")])
    ]);
    // Par catégorie
    var parCat = {};
    dep.liste.forEach(function (c) { var k = (c.donnees || {}).categorie || "Autres"; parCat[k] = (parCat[k] || 0) + (+c.montant || 0); });
    var cats = CATEGORIES_DEPENSE.concat(Object.keys(parCat).filter(function (k) { return CATEGORIES_DEPENSE.indexOf(k) < 0; })).filter(function (k) { return parCat[k]; });
    var maxC = Math.max.apply(null, cats.map(function (k) { return parCat[k]; }).concat([1]));
    var blocCats = cats.length ? el("section", { class: "gm-bloc" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Dépenses par catégorie" })]),
      el("ul", { class: "gm-barres bg-sources" }, cats.map(function (k) {
        return el("li", {}, [el("span", { class: "gm-pack-nom" }, [el("i", { style: "background:#b5533c" }), k]),
          el("span", { class: "gm-barre" }, [el("i", { style: "width:" + Math.max(2, parCat[k] / maxC * 100) + "%;background:#b5533c" })]),
          el("span", { class: "gm-pack-n", text: dep.prevu ? Math.round(parCat[k] / dep.prevu * 100) + " %" : "" }), el("b", { text: euros(parCat[k]) })]);
      }))]) : null;
    // Lignes modifiables sur place
    var enregistrer = function (c, maj) {
      Object.assign(c, maj);
      db.from("clients").update(maj).eq("id", c.id).then(verifier).then(function () { dessiner(); });
    };
    var choixCat = function (v) { var s = el("select", { "aria-label": "Catégorie" }, CATEGORIES_DEPENSE.concat(v && CATEGORIES_DEPENSE.indexOf(v) < 0 ? [v] : []).map(function (k) { return el("option", { value: k, selected: k === v, text: k }); })); return s; };
    var tri = dep.liste.slice().sort(function (x, y) {
      var cx = CATEGORIES_DEPENSE.indexOf((x.donnees || {}).categorie), cy = CATEGORIES_DEPENSE.indexOf((y.donnees || {}).categorie);
      return cx !== cy ? cx - cy : (+y.montant || 0) - (+x.montant || 0);
    });
    var lignes = tri.map(function (c) {
      var d = c.donnees || {};
      var nom = el("input", { type: "text", value: c.nom, "aria-label": "Libellé" });
      var cat = choixCat(d.categorie || "Autres");
      var prevu = el("input", { type: "number", step: "any", value: c.montant == null ? "" : c.montant, placeholder: "—", "aria-label": "Montant prévu", class: "nb" });
      var paye = el("input", { type: "number", step: "any", value: d.paye == null ? "" : d.paye, placeholder: "—", "aria-label": "Déjà payé", class: "nb" });
      nom.addEventListener("change", function () { if (nom.value.trim()) enregistrer(c, { nom: nom.value.trim() }); });
      cat.addEventListener("change", function () { enregistrer(c, { donnees: Object.assign({}, c.donnees, { categorie: cat.value }) }); });
      prevu.addEventListener("change", function () { enregistrer(c, { montant: prevu.value === "" ? null : +prevu.value }); });
      paye.addEventListener("change", function () { enregistrer(c, { donnees: Object.assign({}, c.donnees, { paye: paye.value === "" ? null : +paye.value }) }); });
      var solde = (+c.montant || 0) - (+d.paye || 0);
      return el("li", { class: "cpt-ligne" }, [nom, cat, prevu, paye,
        el("span", { class: "cpt-reste" + (solde > 0 ? " attention" : ""), text: c.montant ? (solde > 0 ? euros(solde) : "Payé") : "" }),
        el("button", { type: "button", class: "fp-retirer", title: "Supprimer cette ligne", "aria-label": "Supprimer cette ligne", text: "Retirer", onclick: function () {
          if (!window.confirm || !confirm("Supprimer « " + c.nom + " » ?")) return;
          db.from("clients").delete().eq("id", c.id).then(verifier).then(function () { S.clients = S.clients.filter(function (x) { return x.id !== c.id; }); dessiner(); });
        } })]);
    });
    var nNom = el("input", { type: "text", placeholder: "Nouvelle dépense (ex. Salaires joueurs, Bus pour Tourcoing)", "aria-label": "Libellé" });
    var nCat = choixCat("Salaires joueurs"), nMontant = el("input", { type: "number", step: "any", placeholder: "Montant prévu €", "aria-label": "Montant prévu", class: "nb" });
    var ajout = el("form", { class: "cpt-ajout" }, [nNom, nCat, nMontant, el("button", { type: "submit", class: "btn-plein petit", text: "Ajouter" })]);
    ajout.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!nNom.value.trim()) return;
      db.from("clients").insert({ activite_id: a.id, nom: nNom.value.trim(), type: "autre", montant: nMontant.value === "" ? null : +nMontant.value,
        donnees: { public: true, depense: true, saison: saison, categorie: nCat.value } }).select().single().then(verifier).then(function (res) { S.clients.push(res.data); dessiner(); });
    });
    // Recettes de la saison, ligne par ligne (lecture seule : elles viennent des fiches partenaires et des dossiers publics)
    var montantPrive = function (c) { var d = c.donnees || {}; return +(saison === "2025-2026" ? d.saison_precedente : saison === "2027-2028" ? d.saison_suivante : c.montant) || 0; };
    var lignesRec = prives.filter(function (c) { return !estAbandonne(c) && estSigne(c) && montantPrive(c) > 0 && natureDe(c) !== "services"; })
      .map(function (c) { var enc = saison === "2026-2027" && /encaiss/i.test(c.etape || ""); return { nom: c.nom, src: "Partenaire" + ((c.donnees || {}).pack ? " · " + c.donnees.pack : ""), v: montantPrive(c), recu: enc ? montantPrive(c) : 0 }; })
      .concat(publicsSaison(publics, saison).liste.map(function (c) {
        var d = c.donnees || {}, p = partPublic(c, saison), s = statutPublic(c), attente = s === "depose" || s === "prepa";
        return { nom: c.nom, src: (attente ? "Subvention demandée, en attente" : "Subvention accordée") + (d.dispositif ? " · " + d.dispositif : "") + (p < 1 ? " · moitié sur cette saison" : ""),
          v: attenduPublic(c) * p, recu: versePublic(c) * p, attente: attente };
      }))
      .sort(function (x, y) { return y.v - x.v; });
    var blocRec = el("section", { class: "gm-bloc cpt-bloc" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Recettes " + saison }),
        el("a", { class: "gm-tout", href: "#" + a.id + "/clients", text: "Voir les partenaires" })]),
      el("div", { class: "cpt-entete rec", "aria-hidden": "true" }, [el("span", { text: "Origine" }), el("span", { text: "Type" }), el("span", { class: "nb", text: "Montant" }), el("span", { class: "nb", text: "Reçu" }), el("span", { class: "nb", text: "Reste" })]),
      el("ul", { class: "cpt-liste" }, lignesRec.length ? lignesRec.map(function (l) {
        var reste = l.v - l.recu;
        return el("li", { class: "cpt-ligne rec" + (l.attente ? " en-attente" : "") }, [el("b", { text: l.nom }), el("span", { class: "cpt-src", text: l.src }), el("span", { class: "nb", text: euros(l.v) }),
          el("span", { class: "nb", text: l.recu ? euros(l.recu) : "—" }), el("span", { class: "cpt-reste" + (reste > 0 ? " attention" : ""), text: reste > 0 ? euros(reste) : "Reçu" })]);
      }) : [el("li", { class: "vide", text: "Aucune recette signée ou accordée pour " + saison + "." })]),
      el("p", { class: "aide-champ", text: "Les recettes viennent des fiches partenaires et des financements publics (accordés, ou demandés tant que la décision n'est pas tombée). Une subvention d'année civile compte pour moitié sur chaque saison (1er juillet - 30 juin). Les partenariats en services ne sont pas comptés." })]);
    return el("section", { class: "section", id: "s-compta" }, [
      el("div", { class: "gm bg", style: "--c:" + a.couleur }, [hero, blocCats,
        el("section", { class: "gm-bloc cpt-bloc" }, [
          el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Dépenses " + saison })]),
          ajout,
          el("div", { class: "cpt-entete", "aria-hidden": "true" }, [el("span", { text: "Libellé" }), el("span", { text: "Catégorie" }), el("span", { class: "nb", text: "Prévu" }), el("span", { class: "nb", text: "Payé" }), el("span", { class: "nb", text: "Reste" }), el("span")]),
          el("ul", { class: "cpt-liste" }, lignes.length ? lignes : [el("li", { class: "vide", text: "Aucune dépense notée pour " + saison + ". Ajoute les grandes lignes : salaires, déplacements, salle…" })]),
          el("p", { class: "aide-champ", text: "Visible par Yannick et Arnaud : note des totaux par poste plutôt que le salaire de chaque personne." })]), blocRec])
    ]);
  }
  // ---------- Budget global (3 décembre 2026) : partenaires privés + financements publics, saison par saison ----------
  function sectionBudget(a, prives, publics, depenses) {
    var euros = function (v) { return fmtN.format(Math.round(v || 0)) + " €"; };
    var saison = S.saisonPublic || SAISON_COURANTE;
    var montantPrive = function (c) { var d = c.donnees || {}; return +(saison === "2025-2026" ? d.saison_precedente : saison === "2027-2028" ? d.saison_suivante : c.montant) || 0; };
    var somme = function (cs, f) { return cs.reduce(function (s, c) { return s + (+f(c) || 0); }, 0); };
    // Privés : fiches signées (pour 2025-2026 et 2027-2028, toute fiche signée qui a un montant cette saison-là)
    var signes = prives.filter(function (c) { return !estAbandonne(c) && estSigne(c) && montantPrive(c) > 0; });
    var prospects = prives.filter(function (c) { return !estAbandonne(c) && !estSigne(c); });
    var courante = saison === "2026-2027";
    var prive = somme(signes, montantPrive);
    var services = somme(signes.filter(function (c) { return natureDe(c) === "services"; }), montantPrive);
    var encaissePrive = courante ? somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }), montantPrive) : null;
    var pipePrive = courante ? somme(prospects, function (c) { return c.montant; }) : 0;
    // Publics : dossiers de la saison, hors refusés
    var dp = function (c) { return c.donnees || {}; };
    // Publics : accordés, et demandés pour les dossiers en attente de décision (au prorata pour les subventions d'année civile)
    var psn = publicsSaison(publics, saison), pubs = psn.liste;
    var accordes = pubs.filter(function (c) { return accordePublic(c) > 0; });
    var publicAcc = psn.accorde, publicAtt = psn.attente, publicTot = psn.attendu, verse = psn.verse;
    var attente = psn.enAttente;
    var total = prive + publicTot, percu = (encaissePrive || 0) + verse, pipe = pipePrive;
    // Saison précédente, pour l'évolution
    var avant = SAISONS_PUBLIC[SAISONS_PUBLIC.indexOf(saison) - 1], evol = null;
    if (avant) {
      var pAvant = somme(prives.filter(function (c) { return !estAbandonne(c) && estSigne(c); }), function (c) { var d = c.donnees || {}; return avant === "2025-2026" ? d.saison_precedente : c.montant; });
      var gAvant = publicsSaison(publics, avant).attendu;
      if (pAvant + gAvant && (gAvant || !publicTot)) evol = Math.round((total - pAvant - gAvant) / (pAvant + gAvant) * 100);
    }
    var choixSaison = el("div", { class: "groupe-choix" }, SAISONS_PUBLIC.map(function (x) {
      return el("button", { type: "button", class: "puce-choix" + (x === saison ? " actif" : ""), "aria-pressed": x === saison ? "true" : "false", onclick: function () { S.saisonPublic = x; dessiner(); } }, [x]);
    }));
    var seg = function (v, cls, titre) { return v > 0 ? el("i", { class: cls, style: "flex:" + v, title: titre + " : " + euros(v) }) : null; };
    var pct = function (v) { return total ? Math.round(v / total * 100) + " %" : "—"; };
    var chiffre = function (lib, val, sous, cls) { return el("div", { class: "gm-chiffre" + (cls ? " " + cls : "") }, [el("span", { class: "gm-lib", text: lib }), el("b", { text: val }), sous ? el("small", { text: sous }) : null]); };
    var hero = el("section", { class: "gm-bloc bg-hero" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Budget partenariats " + saison }), choixSaison]),
      el("div", { class: "bg-total" }, [el("p", { class: "gm-gros" }, [el("b", { text: euros(total) }), el("span", { text: publicAtt ? " prévus, dont " + euros(publicAtt) + " de subventions en attente de décision" : courante ? " signés ou accordés" : " prévus sur la saison" })]),
        evol != null ? el("span", { class: "gm-evol " + (evol >= 0 ? "hausse" : "baisse"), text: (evol >= 0 ? "+" : "") + evol + " % sur " + avant }) : null]),
      total ? el("div", { class: "gm-repart bg-repart" }, [seg(prive - services, "bg-prive", "Privés en argent"), seg(services, "bg-srv", "Privés en services"), seg(publicAcc, "bg-pub", "Financements publics accordés"), seg(publicAtt, "bg-pub-att", "Financements publics en attente")]) : null,
      total ? el("ul", { class: "gm-legende" }, [
        el("li", {}, [el("i", { class: "bg-prive" }), "Partenaires privés ", el("b", { text: euros(prive - services) }), el("small", { text: " " + pct(prive - services) })]),
        services ? el("li", {}, [el("i", { class: "bg-srv" }), "dont services ", el("b", { text: euros(services) }), el("small", { text: " " + pct(services) })]) : null,
        el("li", {}, [el("i", { class: "bg-pub" }), "Publics accordés ", el("b", { text: euros(publicAcc) }), el("small", { text: " " + pct(publicAcc) })]),
        publicAtt ? el("li", {}, [el("i", { class: "bg-pub-att" }), "Publics en attente ", el("b", { text: euros(publicAtt) }), el("small", { text: " " + pct(publicAtt) })]) : null]) : el("p", { class: "vide", text: "Aucun montant noté pour " + saison + "." }),
      el("div", { class: "gm-chiffres" }, [
        chiffre("Perçu", courante ? euros(percu) : saison === "2027-2028" ? "—" : euros(verse), courante && total ? Math.round(percu / total * 100) + " % du budget" : saison === "2025-2026" ? "subventions versées" : "saison à venir", "ok"),
        chiffre("Reste à percevoir", euros(total - services - percu), "hors services", total - services - percu > 0 ? "attention" : ""),
        chiffre("Sûr", euros(prive - services + publicAcc), "signé ou accordé, hors services", "ok"),
        chiffre("Prospects privés", euros(pipe), prospects.length + (prospects.length > 1 ? " prospects" : " prospect") + " en discussion, non comptés")])
    ]);
    var lien = function (vue, texte) { return el("button", { type: "button", class: "gm-tout", text: texte, onclick: function () { S.vuePart = vue; S.ouvert = null; dessiner(); window.scrollTo({ top: 0, behavior: "instant" }); } }); };
    var carte = function (titre, montant, sous, lignes, bouton, cls) {
      return el("section", { class: "gm-bloc bg-carte " + cls }, [
        el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: titre }), el("span", { class: "bg-part", text: pct(montant) })]),
        el("p", { class: "gm-gros" }, [el("b", { text: euros(montant) }), el("span", { text: " " + sous })]),
        el("dl", { class: "bg-lignes" }, lignes.filter(Boolean).reduce(function (t, l) { return t.concat([el("dt", { text: l[0] }), el("dd", { class: l[2] || "", text: l[1] })]); }, [])),
        bouton]);
    };
    var cPrive = carte("Partenaires privés", prive, signes.length + (signes.length > 1 ? " partenaires" : " partenaire"), [
      courante ? ["Encaissé", euros(encaissePrive), "ok"] : null,
      courante ? ["Reste à encaisser", euros(prive - services - encaissePrive), prive - services - encaissePrive > 0 ? "attention" : ""] : null,
      services ? ["En services (prestations)", euros(services)] : null,
      courante ? ["Prospects en discussion", prospects.length + " · " + euros(pipePrive)] : null], lien("prives", "Voir les partenaires"), "prive");
    var cPublic = carte("Financements publics", publicTot, pubs.length + (pubs.length > 1 ? " dossiers" : " dossier"), [
      ["Accordé", euros(publicAcc), "ok"],
      ["En attente de décision", attente.length + " · " + euros(publicAtt), publicAtt ? "attention" : ""],
      ["Versé", euros(verse), "ok"],
      ["Reste à percevoir", euros(publicTot - verse), publicTot - verse > 0 ? "attention" : ""]], lien("publics", "Voir les dossiers"), "public");
    // Détail par source : packs puis organismes publics
    var sources = [];
    var packs = {};
    signes.forEach(function (c) { var k = (c.donnees || {}).pack || "Sans pack"; packs[k] = packs[k] || { n: 0, v: 0 }; packs[k].n++; packs[k].v += montantPrive(c); });
    Object.keys(COULEURS_PACK).concat(Object.keys(packs).filter(function (k) { return !COULEURS_PACK[k]; })).forEach(function (k) {
      if (packs[k]) sources.push({ nom: k === "Mécénat" || k === "Sans pack" ? k : "Pack " + k, sous: packs[k].n + (packs[k].n > 1 ? " partenaires" : " partenaire"), v: packs[k].v, coul: COULEURS_PACK[k] || "#9a968f", type: "Privé" });
    });
    pubs.map(function (c) { var s = statutPublic(c), att = s === "depose" || s === "prepa"; return { c: c, v: attenduPublic(c) * partPublic(c, saison), att: att }; })
      .filter(function (x) { return x.v > 0; }).sort(function (x, y) { return y.v - x.v; }).forEach(function (x) {
        sources.push({ nom: x.c.nom, sous: (dp(x.c).dispositif || "Subvention") + (partPublic(x.c, saison) < 1 ? " · moitié sur la saison" : ""), v: x.v, coul: x.att ? "#9bb3d4" : "#2f5f9e", type: x.att ? "Public, en attente" : "Public, accordé" });
      });
    var maxS = Math.max.apply(null, sources.map(function (s) { return s.v; }).concat([1]));
    var detail = sources.length ? el("section", { class: "gm-bloc bg-detail" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "D'où vient l'argent" })]),
      el("ul", { class: "gm-barres bg-sources" }, sources.map(function (s) {
        return el("li", {}, [el("span", { class: "gm-pack-nom" }, [el("i", { style: "background:" + s.coul }), el("span", {}, [s.nom, el("small", { text: s.type + " · " + s.sous })])]),
          el("span", { class: "gm-barre" }, [el("i", { style: "width:" + Math.max(2, s.v / maxS * 100) + "%;background:" + s.coul })]),
          el("span", { class: "gm-pack-n", text: pct(s.v) }), el("b", { text: euros(s.v) })]);
      }))]) : null;
    // Face aux dépenses (onglet Comptabilité)
    var dep = depensesSaison(depenses || [], saison), res = total - services - dep.prevu;
    var cDepenses = el("section", { class: "gm-bloc bg-carte depense" }, [
      el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Face aux dépenses" })]),
      dep.liste.length ? el("p", { class: "gm-gros" }, [el("b", { class: res < 0 ? "negatif" : "positif", text: (res > 0 ? "+ " : res < 0 ? "- " : "") + euros(Math.abs(res)) }),
        el("span", { text: res < 0 ? " de déficit prévu" : " d'excédent prévu" })])
        : el("p", { class: "vide", text: "Aucune dépense notée pour " + saison + ". Note les salaires, déplacements, salle… dans Comptabilité pour voir l'équilibre." }),
      dep.liste.length ? el("dl", { class: "bg-lignes" }, [
        el("dt", { text: "Recettes (hors services)" }), el("dd", { text: euros(total - services) }),
        el("dt", { text: "Dépenses prévues" }), el("dd", { text: euros(dep.prevu) }),
        el("dt", { text: "Déjà payé" }), el("dd", { text: euros(dep.paye) })]) : null,
      el("a", { class: "gm-tout", href: "#" + a.id + "/compta", text: dep.liste.length ? "Voir la comptabilité" : "Ouvrir la comptabilité" })]);
    return el("section", { class: "section", id: "s-clients" }, [
      voletsPartenaires("budget", prives.length, publics.length),
      el("div", { class: "gm bg", style: "--c:" + a.couleur }, [hero, el("div", { class: "bg-deux" }, [cPrive, cPublic]), cDepenses, detail])
    ]);
  }
  function statutPublic(c) { return estAbandonne(c) || /refus/i.test(c.etape || "") ? "refuse" : /vers/i.test(c.etape || "") ? "verse" : /accord/i.test(c.etape || "") ? "accorde" : /d[ée]pos/i.test(c.etape || "") ? "depose" : "prepa"; }
  function sectionPublics(a, publics, nbPrives) {
    var euros = function (v) { return v ? fmtN.format(Math.round(v)) + " €" : "—"; };
    var d = function (c) { return c.donnees || {}; };
    var saison = S.saisonPublic || SAISON_COURANTE;
    var deLaSaison = publics.filter(function (c) { return partPublic(c, saison) > 0; });
    var vivants = deLaSaison.filter(function (c) { return statutPublic(c) !== "refuse"; });
    var somme = function (cs, f) { return cs.reduce(function (s, c) { return s + (+f(c) || 0); }, 0); };
    var demande = somme(vivants, function (c) { return d(c).demande; });
    var accordes = vivants.filter(function (c) { var s = statutPublic(c); return s === "accorde" || s === "verse"; });
    var accorde = somme(vivants, accordePublic);
    var verse = somme(vivants, versePublic);
    var enAttente = vivants.filter(function (c) { return statutPublic(c) === "depose"; });
    var aDeposer = vivants.filter(function (c) { return statutPublic(c) === "prepa"; });
    var chiffre = function (lib, val, sous, cls) { return el("div", { class: "pub-chiffre" + (cls ? " " + cls : "") }, [el("span", { text: lib }), el("b", { text: val }), sous ? el("small", { text: sous }) : null]); };
    var resume = el("div", { class: "pub-resume" }, [
      chiffre("Demandé", euros(demande), vivants.length + (vivants.length > 1 ? " dossiers" : " dossier")),
      chiffre("Accordé", euros(accorde), demande ? Math.round(accorde / demande * 100) + " % du demandé" : null, accorde ? "ok" : ""),
      chiffre("Versé", euros(verse), accorde ? Math.round(verse / accorde * 100) + " % de l'accordé" : null),
      chiffre("Reste à percevoir", euros(accorde - verse), null, accorde - verse > 0 ? "attention" : ""),
      chiffre("En attente de réponse", String(enAttente.length), aDeposer.length ? aDeposer.length + " à déposer" : "aucun à déposer")
    ]);
    var choixSaison = el("div", { class: "groupe-choix" }, SAISONS_PUBLIC.map(function (x) {
      var n = publics.filter(function (c) { return partPublic(c, x) > 0; }).length;
      return el("button", { type: "button", class: "puce-choix" + (x === saison ? " actif" : ""), "aria-pressed": x === saison ? "true" : "false", onclick: function () { S.saisonPublic = x; dessiner(); } },
        [x, el("em", { text: String(n) })]);
    }));
    var tri = deLaSaison.slice().sort(function (x, y) {
      var ix = ETAPES_PUBLIC.indexOf(x.etape), iy = ETAPES_PUBLIC.indexOf(y.etape);
      if (statutPublic(x) === "refuse") ix = 99; if (statutPublic(y) === "refuse") iy = 99;
      return ix !== iy ? ix - iy : (+y.montant || +d(y).demande || 0) - (+x.montant || +d(x).demande || 0);
    });
    var lignes = tri.map(function (c) {
      var dc = d(c), st = statutPublic(c), j = c.prochaine_action_le ? joursDepuis(lireJour(c.prochaine_action_le)) : null;
      var echeance = c.prochaine_action_le ? [c.prochaine_action || "À faire", quand(lireJour(c.prochaine_action_le))] : dc.versement_le && st !== "verse" ? ["Versement prévu", fmt(lireJour(dc.versement_le), { day: "numeric", month: "short" })] : null;
      return el("li", { class: "ligne-part ligne-pub" + (S.ouvert === c.id ? " ouverte" : "") + (st === "refuse" ? " abandon" : ""), "data-id": c.id }, [
        el("button", { type: "button", class: "ligne-part-btn", onclick: function () { S.ouvert = c.id; S.ongletPart = "infos"; dessiner(); } }, [
          el("span", { class: "part-avatar pub", "aria-hidden": "true", text: c.nom.split(/\s+/).filter(Boolean).slice(0, 2).map(function (m) { return m.charAt(0); }).join("").toUpperCase() }),
          el("span", { class: "part-nom" }, [el("b", { text: c.nom }), el("small", { text: dc.dispositif || "Dispositif à préciser" })]),
          el("span", { class: "part-montant", text: euros(+dc.demande) }),
          el("span", { class: "part-montant fort", text: st === "accorde" || st === "verse" ? euros(+c.montant) : "—" }),
          el("span", { class: "part-montant", text: euros(dc.verse != null ? +dc.verse : st === "verse" ? +c.montant : 0) }),
          echeance ? el("span", { class: "part-action" + (j != null && j < 0 ? " retard" : j === 0 ? " auj" : "") }, [el("span", { text: echeance[0] }), el("em", { text: echeance[1] })]) : el("span", { class: "part-action" }),
          el("span", { class: "part-etape pub-" + st, text: c.etape || "À préparer" })
        ])
      ]);
    });
    var nom = el("input", { type: "text", placeholder: "+ Nouveau dossier (organisme : Région, Département, Ville, ANS…)", "aria-label": "Organisme" });
    var ajout = el("form", { class: "ajout" }, [nom]);
    ajout.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!nom.value.trim()) return;
      db.from("clients").insert({ activite_id: a.id, nom: nom.value.trim(), etape: ETAPES_PUBLIC[0], type: "autre", donnees: { public: true, saison: saison } })
        .select().single().then(verifier).then(function (res) { S.clients.push(res.data); S.ouvert = res.data.id; S.ongletPart = "infos"; dessiner(); });
    });
    var ouvert = S.ouvert && publics.filter(function (c) { return c.id === S.ouvert; })[0];
    return el("section", { class: "section", id: "s-clients" }, [
      voletsPartenaires("publics", nbPrives, publics.length),
      el("div", { class: "gm pub", style: "--c:" + a.couleur }, [el("section", { class: "gm-bloc" }, [
        el("header", { class: "gm-tete" }, [el("p", { class: "etiquette", text: "Subventions " + saison }), choixSaison]), resume])]),
      el("div", { class: "liste-part-titre" }, [el("h3", { text: "Dossiers " + saison })]),
      ajout,
      el("div", { class: "liste-part-cadre liste-pub", style: "--c:" + a.couleur }, [
        el("div", { class: "entete-part", "aria-hidden": "true" }, [el("span"), el("span", { text: "Organisme" }), el("span", { class: "nb", text: "Demandé" }), el("span", { class: "nb", text: "Accordé" }),
          el("span", { class: "nb", text: "Versé" }), el("span", { text: "Prochaine échéance" }), el("span", { text: "Statut" })]),
        el("ul", { class: "liste-part" }, lignes.length ? lignes : [el("li", { class: "vide", text: "Aucun dossier pour " + saison + ". Ajoute la Région, le Département, la Ville ou l'ANS ci-dessus." })])
      ]),
      ouvert ? panneauPublic(ouvert, a) : null
    ]);
  }
  function panneauPublic(c, a) {
    var d = c.donnees || {}, onglet = S.ongletPart === "historique" ? "historique" : "infos";
    var fermer = function () { S.ouvert = null; dessiner(); };
    var nom = el("input", { type: "text", value: c.nom || "", placeholder: "Ex. Région Hauts-de-France", required: true });
    var dispositif = el("input", { type: "text", value: d.dispositif || "", placeholder: "Ex. Aide aux clubs de haut niveau" });
    var saison = el("select", {}, SAISONS_PUBLIC.map(function (x) { return el("option", { value: x, selected: (d.saison || "2026-2027") === x, text: x }); }));
    var etape = el("select", {}, ETAPES_PUBLIC.concat(c.etape && ETAPES_PUBLIC.indexOf(c.etape) < 0 ? [c.etape] : []).map(function (x) { return el("option", { value: x, selected: (c.etape || ETAPES_PUBLIC[0]) === x, text: x }); }));
    var montantE = function (v) { return el("input", { type: "number", step: "any", class: "saisie-montant", value: v == null ? "" : v, placeholder: "—" }); };
    var demande = montantE(d.demande), accorde = montantE(c.montant), verse = montantE(d.verse);
    var date = function (v) { return el("input", { type: "date", value: v || "" }); };
    var depot = date(d.depot_le), decision = date(d.decision_le), versement = date(d.versement_le);
    var contacts = editeurContacts(d.contacts);
    var conditions = el("textarea", { rows: "3", placeholder: "Objet du dossier, pièces à fournir, conditions, bilan à rendre…" }); conditions.value = d.description || "";
    var action = el("input", { type: "text", value: c.prochaine_action || "", placeholder: "Ex. Envoyer le bilan d'utilisation" });
    var actionLe = date(c.prochaine_action_le);
    var notes = el("textarea", { rows: "3", placeholder: "Notes" }); notes.value = c.notes || "";
    var tuile = function (lib, saisie, cls) { return el("label", { class: cls || "" }, [el("small", { text: lib }), saisie]); };
    var form = el("form", { class: "fiche fiche-part" }, [
      el("div", { class: "hs-fiche fp", style: "--c:" + a.couleur }, [
        sectionFiche("Dossier", [el("div", { class: "fp-grille" }, [champFiche("Organisme", nom, "large"), champFiche("Dispositif", dispositif, "large"),
          champFiche("Saison", saison), champFiche("Statut", etape)])]),
        sectionFiche("Montants", [el("div", { class: "hs-saisons" }, [tuile("Demandé", demande), tuile("Accordé", accorde, "courante"), tuile("Versé", verse)])]),
        sectionFiche("Calendrier", [el("div", { class: "fp-grille trois" }, [champFiche("Dossier déposé le", depot), champFiche("Décision le", decision), champFiche("Versement prévu le", versement)])]),
        sectionFiche("Interlocuteurs", [contacts.bloc]),
        sectionFiche("Objet et conditions", [conditions]),
        sectionFiche("Suivi", [el("div", { class: "fp-grille" }, [champFiche("Prochaine action", action, "large"), champFiche("Pour le", actionLe)]), champFiche("Notes", notes, "large")])
      ]),
      el("div", { class: "fp-actions" }, [
        el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
        el("button", { type: "button", class: "btn-texte", text: "En faire une tâche", onclick: function () {
          creerTache({ titre: (action.value.trim() || "Suivre le dossier") + " – " + c.nom, activite_id: c.activite_id, client_id: c.id, echeance: actionLe.value || isoJour(new Date()), priorite: "moyenne" });
        } }),
        el("button", { type: "button", class: "btn-texte danger", text: "Supprimer le dossier", onclick: function () {
          if (!confirm("Supprimer le dossier « " + c.nom + " » et son historique ?")) return;
          S.clients = S.clients.filter(function (x) { return x.id !== c.id; }); S.ouvert = null;
          db.from("clients").delete().eq("id", c.id).then(verifier); dessiner();
        } })
      ])
    ]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var nb = function (i) { return i.value === "" ? null : +i.value; };
      var donnees = Object.assign({}, d, { public: true, dispositif: dispositif.value.trim() || null, saison: saison.value, demande: nb(demande), verse: nb(verse),
        depot_le: depot.value || null, decision_le: decision.value || null, versement_le: versement.value || null, contacts: contacts.valeur(), description: conditions.value.trim() || null });
      var k = donnees.contacts[0];
      var maj = { nom: nom.value.trim() || c.nom, etape: etape.value, type: "autre", montant: nb(accorde), contact: k ? [k.nom, k.tel, k.email].filter(Boolean).join(" · ") : null,
        donnees: donnees, prochaine_action: action.value.trim() || null, prochaine_action_le: actionLe.value || null, notes: notes.value.trim() || null };
      Object.assign(c, maj);
      db.from("clients").update(maj).eq("id", c.id).then(verifier).then(function () { signaler("Dossier enregistré"); });
      S.saisonPublic = donnees.saison; S.ouvert = null; S.vientDeBouger = c.id; dessiner();
      setTimeout(function () { S.vientDeBouger = null; }, 1600);
    });
    var h = historiqueFiche(c), nbHist = S.suivis.filter(function (s) { return s.client_id === c.id; }).length;
    var st = statutPublic(c);
    var panneau = el("aside", { class: "panneau-part", role: "dialog", "aria-label": "Dossier " + c.nom, style: "--c:" + a.couleur }, [
      el("header", { class: "panneau-tete" }, [
        el("div", {}, [el("p", { class: "surtitre", text: "Financement public · " + (d.saison || "2026-2027") }), el("h3", { text: c.nom }),
          el("div", { class: "panneau-puces" }, [el("span", { class: "part-etape pub-" + st, text: c.etape || "À préparer" }),
            d.dispositif ? el("span", { class: "panneau-appli", text: d.dispositif }) : null,
            (st === "accorde" || st === "verse") && c.montant ? el("span", { class: "panneau-montant", text: fmtN.format(Math.round(+c.montant)) + " € accordés" })
              : d.demande ? el("span", { class: "panneau-montant", text: fmtN.format(Math.round(+d.demande)) + " € demandés" }) : null])]),
        el("button", { type: "button", class: "btn-icone fermer-panneau", "aria-label": "Fermer", onclick: fermer }, [el("span", { text: "×" })])
      ]),
      el("nav", { class: "panneau-onglets" }, [["infos", "Dossier"], ["historique", "Historique" + (nbHist ? " · " + nbHist : "")]].map(function (o) {
        return el("button", { type: "button", class: onglet === o[0] ? "actif" : "", "aria-pressed": onglet === o[0] ? "true" : "false", text: o[1], onclick: function () { S.ongletPart = o[0]; dessiner(); } });
      })),
      el("div", { class: "panneau-corps" }, onglet === "historique" ? h : [form])
    ]);
    return el("div", { class: "panneau-part-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), panneau]);
  }
  // Nature du partenariat : argent versé (financier), prestations ou produits fournis au club (services), ou les deux
  var NATURES = { financier: "Financier", services: "Services", mixte: "Mixte" };
  function natureDe(c) { var n = (c.donnees || {}).nature; return n === "services" || n === "mixte" ? n : n === "financier" || estSigne(c) ? "financier" : ""; }
  function jamaisContacte(c) { return !estAbandonne(c) && !dernierEchange(c) && !c.prochaine_action_le; }
  // À relancer : relance prévue arrivée à échéance, ou personne n'a encore noté d'échange avec lui
  function estARelancer(c) { return !estAbandonne(c) && ((c.prochaine_action_le && c.prochaine_action_le <= isoJour(new Date())) || jamaisContacte(c)); }
  function listePartenaires(a, clients, etapes) {
    var argent = function (v) { return v ? fmtN.format(Math.round(v)) + " €" : "—"; };
    var lignes = clients.map(function (c) {
      var d = c.donnees || {}, j = c.prochaine_action_le ? joursDepuis(lireJour(c.prochaine_action_le)) : null, p = presencePartenaire(c);
      var initiales = c.nom.split(/\s+/).filter(Boolean).slice(0, 2).map(function (m) { return m.charAt(0); }).join("").toUpperCase();
      var statut = estAbandonne(c) ? "perdu" : estSigne(c) ? "signe" : "prospect";
      return el("li", { class: "ligne-part" + (S.ouvert === c.id ? " ouverte" : "") + (S.vientDeBouger === c.id ? " vient-de-bouger" : "") + (statut === "perdu" ? " abandon" : ""), "data-id": c.id, style: "--pc:" + couleurPartenaire(c) }, [
        el("button", { type: "button", class: "ligne-part-btn", onclick: function () { S.ouvert = c.id; S.ongletPart = S.ongletPart || "infos"; dessiner(); } }, [
          el("span", { class: "part-avatar perso", "aria-hidden": "true", text: initiales }),
          el("span", { class: "part-nom" }, [el("span", { class: "part-nom-tete" }, [el("b", { text: c.nom }), pastilleSuivi(c)]), el("small", { text: (function () {
            var k = (d.contacts || [])[0];
            return [k && [k.nom, k.fonction].filter(Boolean).join(", "), d.entreprise && d.entreprise.ville].filter(Boolean).join(" · ") || (statut === "prospect" ? "Prospect" : "");
          })() })]),
          el("span", { class: "part-activite" + (d.entreprise && d.entreprise.activite ? "" : " vide"), title: (d.entreprise && d.entreprise.activite) || "",
            text: (d.entreprise && d.entreprise.activite) || "À renseigner" }),
          el("span", { class: "part-pack" }, [d.pack ? el("span", { class: "hs-pack petit", style: "--p:" + (COULEURS_PACK[d.pack] || a.couleur), text: d.pack }) : null,
            natureDe(c) === "services" || natureDe(c) === "mixte" ? el("span", { class: "part-nature " + natureDe(c), text: NATURES[natureDe(c)] }) : null]),
          el("span", { class: "part-montant", text: argent(+c.montant) }),
          el("span", { class: "part-presence" }, [p && p.match ? el("span", { class: "presence " + (p.places_prochain ? "oui" : p.dans_appli === false ? "hors" : "non"), title: "Prochain match : " + p.match,
            text: p.places_prochain ? p.places_prochain + (p.places_prochain > 1 ? " places" : " place") : p.dans_appli === false ? "Pas dans l'appli" : "Pas inscrit" }) : null]),
          jamaisContacte(c) ? el("span", { class: "part-action jamais" }, [el("span", { text: "Premier contact à faire" }), el("em", { text: "aucun échange noté" })])
          : el("span", { class: "part-action" + (j != null && j < 0 ? " retard" : j === 0 ? " auj" : "") }, [
            el("span", { text: c.prochaine_action || (c.prochaine_action_le ? "Relancer" : "") }), c.prochaine_action_le ? el("em", { text: quand(lireJour(c.prochaine_action_le)) }) : null]),
          el("span", { class: "part-etape " + statut, text: c.etape || "—" })
        ])
      ]);
    });
    var actifs = clients.filter(function (c) { return !estAbandonne(c); });
    var total = actifs.reduce(function (s, c) { return s + (+c.montant || 0); }, 0);
    return el("div", { class: "liste-part-cadre", style: "--c:" + a.couleur }, [
      el("div", { class: "entete-part", "aria-hidden": "true" }, [el("span"), el("span", { text: "Partenaire" }), el("span", { text: "Activité" }), el("span", { text: "Pack" }), el("span", { class: "nb", text: "2026-2027" }),
        el("span", { text: "Prochain match" }), el("span", { text: "Prochaine action" }), el("span", { text: "Étape" })]),
      el("ul", { class: "liste-part" }, lignes.length ? lignes : [el("li", { class: "vide", text: "Aucune fiche pour ce filtre." })]),
      el("p", { class: "pied-part" }, [el("b", { text: argent(total) }), " pour " + actifs.length + (actifs.length > 1 ? " fiches en cours" : " fiche en cours")].concat((function () {
        var srv = actifs.filter(function (c) { return natureDe(c) === "services"; }).reduce(function (s, c) { return s + (+c.montant || 0); }, 0);
        return srv && total - srv ? [" · dont ", el("b", { text: argent(total - srv) }), " en financier et ", el("b", { text: argent(srv) }), " en services"] : srv ? [" · en services"] : [];
      })()))
    ]);
  }
  function panneauPartenaire(c, etapes, a) {
    var onglet = S.ongletPart || "infos";
    var fermer = function () { S.ouvert = null; dessiner(); };
    var corps = ficheClient(c, etapes, a);
    var form = corps.querySelector("form.fiche");
    var d = c.donnees || {};
    var hist = S.suivis.filter(function (s) { return s.client_id === c.id; });
    var h = historiqueFiche(c);
    var formS = h[0], journal = h[1];
    // Contreparties promises, cochées quand elles sont livrées
    var contreparties = Array.isArray(d.contreparties) ? d.contreparties.slice() : [];
    return panneauPartenaireSuite(c, a, d, form, formS, journal, hist, contreparties, fermer, onglet);
  }
  // Historique : noter un échange et fixer la prochaine relance d'un seul geste
  function historiqueFiche(c) {
    var hist = S.suivis.filter(function (s) { return s.client_id === c.id; });
    var typeS = el("select", { "aria-label": "Type d'échange" }, ["appel", "mail", "rdv", "note"].map(function (t) { return el("option", { value: t, text: TYPES_SUIVI[t] }); }));
    var texteS = el("textarea", { rows: "2", placeholder: "Ce qui s'est dit (ex. intéressé par le pack Or, rappeler après le conseil)", "aria-label": "Échange" });
    var suite = el("input", { type: "text", value: c.prochaine_action || "", placeholder: "Prochaine action (ex. Envoyer la proposition)", "aria-label": "Prochaine action" });
    var suiteLe = el("input", { type: "date", value: c.prochaine_action_le || "", "aria-label": "Date de la prochaine action" });
    var raccourcis = el("div", { class: "raccourcis-dates" }, [["Demain", 1], ["Dans 1 semaine", 7], ["Dans 1 mois", 30]].map(function (x) {
      return el("button", { type: "button", class: "puce-choix", text: x[0], onclick: function () { suiteLe.value = isoJour(new Date(Date.now() + x[1] * JOUR)); } });
    }));
    var formS = el("form", { class: "noter-echange" }, [el("div", { class: "rangee" }, [typeS]), texteS,
      el("p", { class: "etiquette", text: "Et ensuite" }), el("div", { class: "rangee" }, [suite, suiteLe]), raccourcis,
      el("button", { type: "submit", class: "btn-plein", text: "Noter l'échange" })]);
    formS.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var texte = texteS.value.trim();
      var maj = { prochaine_action: suite.value.trim() || null, prochaine_action_le: suiteLe.value || null };
      var change = maj.prochaine_action !== (c.prochaine_action || null) || maj.prochaine_action_le !== (c.prochaine_action_le || null);
      if (!texte && !change) { signaler("Écris ce qui s'est dit, ou la prochaine action"); return; }
      var envois = [];
      if (texte) envois.push(db.from("suivis").insert({ activite_id: c.activite_id, client_id: c.id, type: typeS.value, contenu: texte }).select().single().then(verifier).then(function (res) { S.suivis.unshift(res.data); }));
      if (change) { Object.assign(c, maj); envois.push(db.from("clients").update(maj).eq("id", c.id).then(verifier)); }
      Promise.all(envois).then(function () { signaler(texte ? "Échange noté" : "Prochaine action mise à jour"); S.ongletPart = "historique"; dessiner(); });
    });
    var journal = el("ol", { class: "journal" }, hist.length ? hist.map(function (s) {
      var le = s.le ? new Date(s.le) : new Date();
      return el("li", {}, [el("time", { text: fmt(le, le.getFullYear() !== new Date().getFullYear() ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" }) }),
        el("b", { text: TYPES_SUIVI[s.type] || s.type }), el("span", { text: s.contenu })]);
    }) : [el("li", { class: "vide", text: "Pas encore d'échange noté." })]);
    return [formS, journal];
  }
  function panneauPartenaireSuite(c, a, d, form, formS, journal, hist, contreparties, fermer, onglet) {
    var enregistrerCp = function () {
      c.donnees = Object.assign({}, c.donnees || {}, { contreparties: contreparties });
      db.from("clients").update({ donnees: c.donnees }).eq("id", c.id).then(verifier); dessiner();
    };
    var nouvelleCp = el("input", { type: "text", placeholder: "Ajouter une contrepartie (ex. Logo sur le maillot, 4 places VIP par match)", "aria-label": "Nouvelle contrepartie" });
    var formCp = el("form", { class: "ajout" }, [nouvelleCp]);
    formCp.addEventListener("submit", function (ev) { ev.preventDefault(); if (!nouvelleCp.value.trim()) return; contreparties.push({ texte: nouvelleCp.value.trim(), fait: false }); enregistrerCp(); });
    var faites = contreparties.filter(function (x) { return x.fait; }).length;
    var listeCp = el("ul", { class: "contreparties" }, contreparties.length ? contreparties.map(function (x, i) {
      return el("li", { class: x.fait ? "faite" : "" }, [
        el("label", {}, [el("input", { type: "checkbox", checked: x.fait ? true : null, onchange: function (ev) { contreparties[i] = Object.assign({}, x, { fait: ev.target.checked, le: ev.target.checked ? isoJour(new Date()) : null }); enregistrerCp(); } }), el("span", { text: x.texte })]),
        x.fait && x.le ? el("small", { text: "livrée le " + fmt(lireJour(x.le), { day: "numeric", month: "short" }) }) : null,
        el("button", { type: "button", class: "btn-texte danger", "aria-label": "Retirer", text: "Retirer", onclick: function () { contreparties.splice(i, 1); enregistrerCp(); } })
      ]);
    }) : [el("li", { class: "vide", text: "Aucune contrepartie notée. Ajoute ce qui a été promis dans le contrat." })]);
    var p = presencePartenaire(c);
    var onglets = [["infos", "Infos"], ["historique", "Historique" + (hist.length ? " · " + hist.length : "")], ["contreparties", "Contreparties" + (contreparties.length ? " · " + faites + "/" + contreparties.length : "")]];
    var contenu = onglet === "historique" ? el("div", { class: "panneau-corps" }, [formS, journal])
      : onglet === "contreparties" ? el("div", { class: "panneau-corps" }, [listeCp, formCp])
      : el("div", { class: "panneau-corps" }, [form]);
    var panneau = el("aside", { class: "panneau-part", role: "dialog", "aria-label": "Fiche " + c.nom, style: "--c:" + a.couleur + ";--pc:" + couleurPartenaire(c) }, [
      el("header", { class: "panneau-tete teinte-part" }, [
        el("div", {}, [el("p", { class: "surtitre", text: estSigne(c) ? "Partenaire" : estAbandonne(c) ? "Perdu" : "Prospect" }), el("h3", { text: c.nom }),
          el("div", { class: "panneau-puces" }, [pastilleSuivi(c), d.pack ? el("span", { class: "hs-pack petit", style: "--p:" + (COULEURS_PACK[d.pack] || a.couleur), text: d.pack }) : null,
            el("span", { class: "part-etape " + (estAbandonne(c) ? "perdu" : estSigne(c) ? "signe" : "prospect"), text: c.etape || "Sans étape" }),
            c.montant ? el("span", { class: "panneau-montant", text: fmtN.format(Math.round(+c.montant)) + " €" }) : null,
            p && p.match ? el("span", { class: "presence " + (p.places_prochain ? "oui" : p.dans_appli === false ? "hors" : "non"), title: p.match,
              text: p.places_prochain ? p.places_prochain + (p.places_prochain > 1 ? " places" : " place") + " au prochain match" : p.dans_appli === false ? "Pas dans l'appli du club" : "Pas inscrit au prochain match" }) : null,
            p && p.dans_appli ? el("span", { class: "panneau-appli", text: p.comptes + (p.comptes > 1 ? " comptes" : " compte") + " dans l'appli" + (p.places_vip ? " · " + p.places_vip + " places VIP par match" : "") }) : null])]),
        el("button", { type: "button", class: "btn-icone fermer-panneau", "aria-label": "Fermer", onclick: fermer }, [el("span", { text: "×" })])
      ]),
      el("nav", { class: "panneau-onglets" }, onglets.map(function (o) {
        return el("button", { type: "button", class: onglet === o[0] ? "actif" : "", "aria-pressed": onglet === o[0] ? "true" : "false", text: o[1], onclick: function () { S.ongletPart = o[0]; dessiner(); } });
      })),
      contenu
    ]);
    return el("div", { class: "panneau-part-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), panneau]);
  }

  // ---------- Recrutement (Harnes, 5 décembre 2026) : joueurs suivis, comme un logiciel de recruteur ----------
  // Table joueurs (une fiche par joueur) ; partagée avec les invités du projet comme les partenaires.
  var POSTES = [
    { id: "passeur", nom: "Passeur", court: "Pa", c: "#2f6fde" },
    { id: "pointu", nom: "Pointu", court: "Po", c: "#c2255c" },
    { id: "receptionneur-attaquant", nom: "Réceptionneur-attaquant", court: "R4", c: "#e0752d" },
    { id: "central", nom: "Central", court: "Ce", c: "#1f9d6b" },
    { id: "libero", nom: "Libéro", court: "Li", c: "#7b5ea7" }
  ];
  var STATUTS_JOUEUR = [
    { id: "repere", nom: "Repéré" }, { id: "observe", nom: "Observé" }, { id: "contacte", nom: "Contacté" },
    { id: "negociation", nom: "En négociation" }, { id: "offre", nom: "Offre faite" }, { id: "signe", nom: "Signé" }, { id: "ecarte", nom: "Écarté" }
  ];
  var DIVISIONS = ["Ligue A", "Ligue B", "Élite", "Nationale 1", "Nationale 2", "Nationale 3", "Pré-nationale", "Régionale", "Universitaire", "Étranger"];
  var TYPES_ECHANGE = { appel: "Appel", message: "Message", rdv: "Rencontre", match: "Vu en match", video: "Vidéo regardée", note: "Note" };
  // Poste d'un joueur suivi : celui de sa fiche, sinon celui de son championnat (corrections comprises) ou de la base
  // mondiale (7 décembre 2026 : un joueur suivi sans poste saisi tombait dans « Sans poste » alors que sa fiche disait Passeur).
  function posteDe(j) {
    var id = j.poste;
    if (!id && j.donnees) {
      var l = lnvDe(j); if (l) id = posteIdLnv(l.poste);
      if (!id && j.donnees.personne) { var c = ((rechercheParId["monde:" + j.donnees.personne] || {}).corrections) || {}; id = c.poste || null; }
    }
    return POSTES.filter(function (p) { return p.id === id; })[0] || null;
  }
  function statutDe(j) { return STATUTS_JOUEUR.filter(function (s) { return s.id === j.statut; })[0] || STATUTS_JOUEUR[0]; }
  function joueurActif(j) { return j.statut !== "signe" && j.statut !== "ecarte"; }
  function nomJoueur(j) { return [j.prenom, j.nom].filter(Boolean).join(" ") || "Sans nom"; }
  function ageJoueur(j) {
    var d = j.donnees || {};
    if (d.naissance) {
      var n = lireJour(d.naissance), auj = new Date(), age = auj.getFullYear() - n.getFullYear();
      if (auj.getMonth() < n.getMonth() || (auj.getMonth() === n.getMonth() && auj.getDate() < n.getDate())) age--;
      return age;
    }
    return d.age ? +d.age : null;
  }
  function lienSur(url) { url = String(url || "").trim(); return /^https?:\/\//i.test(url) ? url : /^www\./i.test(url) ? "https://" + url : null; }
  function lienTel(t) { var n = String(t || "").replace(/[^\d+]/g, ""); return n.length >= 6 ? "tel:" + n : null; }
  function etoiles(n, petit) {
    n = +n || 0;
    return el("span", { class: "rc-etoiles" + (petit ? " petit" : ""), title: n ? n + " sur 5" : "Pas encore noté", "aria-label": n ? "Note " + n + " sur 5" : "Pas noté" },
      [0, 1, 2, 3, 4].map(function (i) { return el("i", { class: i < n ? "pleine" : "", "aria-hidden": "true", text: "★" }); }));
  }
  function puceStatut(j) { return el("span", { class: "rc-statut st-" + statutDe(j).id, text: statutDe(j).nom }); }
  function pucePoste(j, court) {
    var p = posteDe(j);
    return p ? el("span", { class: "rc-poste", style: "--p:" + p.c, text: court ? p.court : p.nom }) : el("span", { class: "rc-poste vide", text: "Poste ?" });
  }
  // Photo choisie à la main (7 décembre 2026) : image réduite à 320 px en JPEG, gardée dans la fiche (pas de stockage de fichiers)
  var PHOTO_MAIN = "ajoutée à la main dans le cockpit";
  function imageReduite(fichier) {
    return new Promise(function (ok, ko) {
      if (!fichier || !/^image\//.test(fichier.type || "")) return ko(new Error("Choisis une image (JPEG, PNG, HEIC…)."));
      var url = URL.createObjectURL(fichier), img = new Image();
      img.onerror = function () { URL.revokeObjectURL(url); ko(new Error("Image illisible.")); };
      img.onload = function () {
        var r = Math.min(1, 320 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        var c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * r)); c.height = Math.max(1, Math.round(img.naturalHeight * r));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", 0.85));
      };
      img.src = url;
    });
  }
  function choisirPhoto(siChoisie) {
    var champ = el("input", { type: "file", accept: "image/*", style: "position:fixed;left:-9999px" });
    champ.addEventListener("change", function () {
      var f = champ.files && champ.files[0]; champ.remove(); if (!f) return;
      imageReduite(f).then(siChoisie).catch(function (e) { signaler(e.message); });
    });
    document.body.appendChild(champ); champ.click();
  }
  // Joueur d'un championnat : la photo va dans capacites_recherche (partagée avec les invités de Harnes)
  function enregistrerPhotoLnv(l, data) {
    var avant = l.photo, avantR = l.recherche;
    l.photo = data || l.photoAppli || null;
    l.recherche = Object.assign({}, l.recherche || {}, { photo: data, photo_credit: data ? PHOTO_MAIN : null });
    dessiner();
    db.from("capacites_recherche").upsert({ joueur_id: l.id, nom: nomLnv(l), photo: data, photo_credit: data ? PHOTO_MAIN : null }, { onConflict: "joueur_id" }).then(function (r) {
      if (r.error) { l.photo = avant; l.recherche = avantR; signaler("Photo non enregistrée : " + r.error.message); dessiner(); }
      else signaler(data ? "Photo enregistrée" : "Photo retirée");
    });
  }
  function photoModifiable(src, initiales, choisir, retirer, classe) {
    return el("div", { class: "lm-photo-cadre" }, [
      src ? el("img", { class: classe || "lm-photo", src: src, alt: "", referrerpolicy: "no-referrer" }) : el("span", { class: (classe || "lm-photo") + " vide", text: initiales }),
      el("div", { class: "lm-photo-actions" }, [
        el("button", { type: "button", class: "lm-photo-btn", text: src ? "Changer la photo" : "Ajouter une photo", onclick: function () { choisirPhoto(choisir); } }),
        src && retirer ? el("button", { type: "button", class: "lm-photo-btn discret", text: "Retirer", onclick: retirer }) : null])
    ]);
  }
  // Parcours d'un joueur de championnat (7 décembre 2026) : clubs et équipe nationale tirés de la base mondiale (Wikidata),
  // complétés par la recherche (faits publiés). Lu une fois par joueur.
  var parcoursLnv = {};
  function chargerParcours(l) {
    if (!l.id || (l.id in parcoursLnv)) return;
    parcoursLnv[l.id] = null;
    db.from("volley_identites").select("personne_id").eq("source", "appli-club").eq("ref", String(l.id)).limit(1).then(function (r) {
      var pid = r.data && r.data[0] && r.data[0].personne_id;
      if (!pid) return [];
      return db.from("volley_carrieres").select("*").eq("personne_id", pid).then(function (r2) { return r2.data || []; });
    }).then(function (liste) { parcoursLnv[l.id] = liste || []; }, function () { parcoursLnv[l.id] = []; })
      .then(function () { if ((S.lnvOuvert || S.joueurOuvert || S.mondeOuvert) && !enSaisie()) dessiner(); });
  }
  var JEUNES = /(moins de|under|\bu ?\d{2}\b|junior|jeunes|youth|espoir|universit)/i;
  function blocParcours(l) {
    var carr = parcoursLnv[l.id], rch = l.recherche || {};
    if (carr === null || carr === undefined) return el("p", { class: "lnv-intro", text: "Chargement du parcours…" });
    var annees = function (c) { return c.debut && c.fin ? (c.debut === c.fin ? String(c.debut) : c.debut + "–" + c.fin) : c.debut ? "depuis " + c.debut : c.fin ? "jusqu'en " + c.fin : "—"; };
    var vus = {}, clubs = carr.filter(function (c) { return !c.selection; }).sort(function (x, y) { return (y.debut || 0) - (x.debut || 0); })
      .filter(function (c) { var k = sansAccent(c.club) + "|" + (c.debut || ""); if (vus[k]) return false; vus[k] = 1; return true; });
    var actuel = equipeLnv(l);
    // Club actuel : celui de son championnat ; une ligne de Wikidata au nom proche (« Grand Nancy » / « Grand Nancy Volley-Ball ») est fondue dedans
    var proche = function (x, y) { x = sansAccent(x).replace(/[^a-z0-9 ]/g, " ").trim(); y = sansAccent(y).replace(/[^a-z0-9 ]/g, " ").trim(); return !!x && !!y && (x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0); };
    if (actuel) {
      clubs = clubs.filter(function (c) { return !(proche(c.club, actuel) && (!c.fin || c.fin >= new Date().getFullYear() - 1)); });
      clubs.unshift({ club: actuel, debut: null, fin: null, actuel: true });
    }
    var selA = carr.filter(function (c) { return c.selection && !JEUNES.test(c.club); });
    var selJ = carr.filter(function (c) { return c.selection && JEUNES.test(c.club); });
    // La recherche écrit « Allemagne A : … » pour une sélection en équipe A, et parfois le nombre de sélections
    var mA = /S[ée]lection A\s*:\s*([A-ZÉ][^,;.(]+)/.exec(rch.faits || "");
    if (mA) mA = [mA[0], "", mA[1].trim()];
    else {
      mA = /(^|[;:.] |^)([A-ZÉ][\wÀ-ÿ'-]+(?: [A-Z][\wÀ-ÿ'-]+)?) A\b/.exec(rch.faits || "");
      if (mA && /^S[ée]lection$/.test(mA[2])) mA = null;
    }
    var mNb = /(\d+) sélections?\b/.exec(rch.faits || "");
    // Sélections : la recherche d'abord (chiffre publié et daté), sinon Wikidata (matchs joués avec l'équipe nationale A)
    var nbWd = selA.reduce(function (t, c) { return t + (c.matchs || 0); }, 0);
    var nb = rch.selection && rch.selection.nb ? rch.selection.nb : mNb ? +mNb[1] : nbWd || null;
    var srcNb = rch.selection && rch.selection.nb ? (rch.selection.source || "recherche") : mNb ? "recherche" : nbWd ? "Wikidata" : null;
    var inter = selA.length || mA || (rch.selection && rch.selection.pays);
    var pays = rch.selection && rch.selection.pays ? rch.selection.pays : mA ? mA[2] : selA.length ? selA[0].club : null;
    if (pays && rch.selection && rch.selection.depuis && !selA.length) pays += " · depuis " + rch.selection.depuis;
    var ligneNat = el("div", { class: "lm-nat" + (inter ? " oui" : "") }, [
      el("b", { text: inter ? "International" : "Pas international connu" }),
      el("span", { text: inter ? (pays || "") + (selA.length && selA[0].debut ? " · depuis " + selA[0].debut : "") : selJ.length ? "Sélections jeunes seulement" : "Aucune sélection A trouvée dans nos sources" }),
      el("em", { title: srcNb ? "Source : " + srcNb : null, text: nb ? nb + " sélection" + (nb > 1 ? "s" : "") : inter ? "Nombre de sélections non publié" : "" }),
      rch.selection && rch.selection.url ? el("a", { class: "lm-nat-src", href: rch.selection.url, target: "_blank", rel: "noopener noreferrer", text: "source" }) : null
    ]);
    return el("div", { class: "lm-parcours" }, [ligneNat,
      clubs.length ? el("ul", { class: "mo-carriere" }, clubs.map(function (c) {
        return el("li", {}, [el("b", { text: c.actuel ? "actuel" : annees(c) }), el("span", { text: c.club + (c.pays ? " · " + (PAYS_NOMS[c.pays] || c.pays) : "") }), el("em", { text: c.actuel ? "championnat" : "Wikidata" })]);
      })) : null,
      selJ.length ? el("p", { class: "lnv-intro", text: "Sélections jeunes : " + selJ.map(function (c) { return c.club; }).join(", ") + "." }) : null,
      clubs.length <= 1 ? el("p", { class: "lnv-intro", text: "Anciens clubs inconnus de nos sources ouvertes (Wikidata) pour ce joueur." }) : null
    ]);
  }
  function avatarJoueur(j) {
    var p = posteDe(j), init = [j.prenom, j.nom].filter(Boolean).map(function (m) { return m.charAt(0); }).join("").toUpperCase() || "?", l = lnvDe(j);
    if ((j.donnees || {}).photo) return el("img", { class: "rc-avatar photo", src: j.donnees.photo, alt: "", loading: "lazy", style: "--p:" + (p ? p.c : "#9a968f") });
    if (l && l.photo) return el("img", { class: "rc-avatar photo", src: l.photo, alt: "", loading: "lazy", referrerpolicy: "no-referrer", style: "--p:" + (p ? p.c : "#9a968f") });
    return el("span", { class: "rc-avatar", style: "--p:" + (p ? p.c : "#9a968f"), "aria-hidden": "true", text: init });
  }
  function eurosJ(v) { return v || v === 0 ? fmtN.format(Math.round(+v)) + " €" : "—"; }
  // Validation par Antonin (7 décembre 2026) : tout changement d'un collaborateur sur une fiche de joueur est retenu par la
  // base (déclencheur retenir_modification) et attend sa validation dans « À valider ». Le propriétaire écrit directement.
  var MSG_VALIDATION = "Envoyé à Antonin : le changement s'appliquera quand il l'aura validé";
  function enregistrerJoueur(j, maj) {
    Object.assign(j, maj);
    return db.from("joueurs").update(maj).eq("id", j.id).then(verifier).then(function (r) { if (S.invite) signaler(MSG_VALIDATION); return r; });
  }
  function insererJoueur(ligne, ouvrir) {
    if (S.invite) return db.from("joueurs").insert(ligne).then(verifier).then(function () { signaler("Ajout envoyé à Antonin : le joueur apparaîtra quand il l'aura validé"); });
    return db.from("joueurs").insert(ligne).select().single().then(verifier).then(ouvrir);
  }

  // ---------- Base LNV (5 décembre 2026) : tous les joueurs de la division, lus dans l'appli du club ----------
  // L'appli du club relit chaque jour (7 h 40 et 23 h 40) les effectifs et les statistiques de la LNV (tables publiques
  // joueurs_lnv et equipes_lnv, lecture seule avec sa clé publique) : on les cherche ici sans rien recopier.
  var baseLnv = { joueurs: null, equipes: {}, lu: 0, enCours: false, erreur: null }, clientClubLnv = null;
  // 6 décembre 2026 : les 10 championnats de l'appli du club sont recopiés dans le cockpit par collecte-volley
  // (fonction cockpit-joueurs de l'appli) ; avant la première copie, lecture directe des tables publiques de l'appli.
  function chargerBaseLnv(force) {
    if (baseLnv.enCours || (!force && baseLnv.joueurs && Date.now() - baseLnv.lu < 3600000)) return;
    baseLnv.enCours = true;
    var lignes = [];
    var page = function (n) {
      return db.from("ligue_joueurs").select("id, id_club, club, ligue, numero, prenom, nom, poste, annee, nationalite, photo, stats, detail, notes, maj_le, vu_le, actif").eq("actif", true).order("id").range(n * 1000, n * 1000 + 999).then(function (r) {
        if (r.error) throw r.error;
        lignes = lignes.concat(r.data || []);
        return (r.data || []).length === 1000 ? page(n + 1) : null;
      });
    };
    Promise.all([page(0), db.from("ligue_clubs").select("*")]).then(function (r) {
      if (r[1].error) throw r[1].error;
      baseLnv.enCours = false;
      if (!lignes.length) { chargerAncienneBase(); return; }
      baseLnv.source = "ligues";
      baseLnv.equipes = {};
      (r[1].data || []).forEach(function (e) { baseLnv.equipes[e.id_lnv] = { id: e.id_lnv, nom: e.nom, nom_court: e.nom_court, ligue: e.ligue, logo: e.logo }; });
      baseLnv.joueurs = dedoublonner(lignes.map(function (x) {
        return { id: x.id, equipe: x.id_club, numero: x.numero, prenom: x.prenom, nom: x.nom, poste: x.poste, annee: x.annee, photo: x.photo,
          photo_id: (/TeamPlayer_\d+_(\d+)/.exec(x.photo || "") || [])[1] || null, nationalite: x.nationalite, stats: x.stats || {},
          notes: x.notes || {}, maj_le: x.maj_le, ligue: x.ligue, club: x.club, detail: x.detail || null };
      }));
      profilerBaseLnv(baseLnv.joueurs); baseLnv.parNom = null;
      baseLnv.lu = Date.now(); baseLnv.erreur = null;
      chargerRecherche();
      if (S.rubrique === "recrutement" && !enSaisie()) dessiner();
    }).catch(function () { baseLnv.enCours = false; chargerAncienneBase(); });
  }
  // Corrections à la main d'une fiche de championnat ou de la base mondiale (7 décembre 2026) : gardées dans
  // capacites_recherche.corrections et posées par-dessus les sources ; les valeurs d'origine restent dans _orig.
  var rechercheParId = {};
  var CHAMPS_CORRIGES = ["prenom", "nom", "poste", "nationalite", "annee", "taille", "club"];
  function corrigerLnv(l) {
    var c = (l.recherche && l.recherche.corrections) || {};
    if (!l._orig) { l._orig = {}; CHAMPS_CORRIGES.forEach(function (k) { l._orig[k] = k === "taille" ? (l.detail || {}).taille : l[k]; }); }
    CHAMPS_CORRIGES.forEach(function (k) {
      var v = c[k] != null && c[k] !== "" ? c[k] : l._orig[k];
      if (k === "taille") { if (v != null) l.detail = Object.assign({}, l.detail, { taille: v }); }
      else if (k === "club") l.clubCorrige = c.club || null;
      else l[k] = v;
    });
  }
  function corrigerPersonne(p) {
    var c = ((rechercheParId["monde:" + p.id] || {}).corrections) || {};
    var q = Object.assign({}, p);
    CHAMPS_CORRIGES.forEach(function (k) { if (c[k] != null && c[k] !== "") q[k] = k === "taille" || k === "annee" ? +c[k] : c[k]; });
    return q;
  }
  function lienVBCorrige(cle, defaut) { var c = (rechercheParId[cle] || {}).corrections || {}; return lienSur(c.volleybox) || defaut; }
  // Fenêtre « Modifier la fiche » (championnat ou base mondiale). Un collaborateur envoie sa modification à Antonin,
  // qui la valide dans « À valider » ; Antonin enregistre directement.
  function ouvrirCorrection(o) {
    var ligne = rechercheParId[o.cle] || {}, c = ligne.corrections || {}, capa = ligne.capacites || {};
    var dlg = el("dialog", { class: "dialogue dialogue-correction", "aria-labelledby": "corr-titre" });
    var champ = function (k, etiquette, type, val, extra) {
      var i = el("input", Object.assign({ type: type || "text", name: k, value: val == null ? "" : String(val), "aria-label": etiquette }, extra || {}));
      return el("label", { class: "champ" }, [el("span", { text: etiquette }), i]);
    };
    var choixPoste = el("select", { name: "poste", "aria-label": "Poste" }, [el("option", { value: "", text: "—" })].concat(POSTES.map(function (p) {
      return el("option", { value: p.id, text: p.nom, selected: (c.poste || o.valeurs.poste) === p.id });
    })));
    // Toutes les qualités, une par une (7 décembre 2026, demande d'Antonin) : celles du radar de son poste, famille par famille,
    // puis les qualités observées. Case vide = valeur calculée sur ses statistiques (affichée en gris).
    var clesCapa = [], grille = el("div", { class: "corr-capa-groupes" });
    var dessinerCapa = function () {
      clesCapa.forEach(function (k) { var i = grille.querySelector('[name="capa_' + k + '"]'); if (i) { if (i.value !== "") capa[k] = i.value; else delete capa[k]; } });
      var profil = choixPoste.value === "receptionneur-attaquant" || PROFILS_LNV[choixPoste.value] ? choixPoste.value : o.profil;
      var prof = PROFILS_LNV[profil] || PROFILS_LNV.attaquant;
      var groupes = prof.map(function (fam) { return [fam.nom, fam.m.map(function (x) { return x[0]; }).concat(fam.cle === "pro" ? [] : fam.main)]; }).concat([["Qualités observées", MAIN_COMMUN]]);
      clesCapa = [];
      grille.replaceChildren.apply(grille, groupes.map(function (g) {
        return el("fieldset", { class: "corr-capa-groupe" }, [el("legend", { text: g[0] }), el("div", { class: "corr-capa" }, g[1].map(function (k) {
          clesCapa.push(k);
          var calc = o.l && o.l.capa && o.l.capa[k] != null ? o.l.capa[k] : null;
          return champ("capa_" + k, CAPACITES[k][0], "number", capa[k], { min: "1", max: "20", step: "1", placeholder: calc != null ? calc + " (calculé)" : "sur 20", title: CAPACITES[k][1] });
        }))]);
      }));
    };
    choixPoste.addEventListener("change", dessinerCapa);
    // Saisons dans ses anciens clubs (capacites_recherche.saisons) : une ligne par saison, ajout et retrait libres
    var saisons = editeurLignes(ligne.saisons, [{ cle: "saison", nom: "Saison", ph: "2024-25" }, { cle: "club", nom: "Club", ph: "Club" }, { cle: "ligue", nom: "Ligue", ph: "Ex. Ligue A" },
      { cle: "m", nom: "Matchs", type: "number" }, { cle: "s", nom: "Sets", type: "number" }, { cle: "pts", nom: "Points", type: "number" },
      { cle: "att_pc", nom: "Attaque %", ph: "Ex. 48" }, { cle: "ace", nom: "Aces", type: "number" }, { cle: "blk", nom: "Contres", type: "number" }, { cle: "source", nom: "Source (lien)", ph: "https://…" }], false, "+ Ajouter une saison");
    var faits = el("textarea", { name: "faits", rows: "4", "aria-label": "Faits et sources" }); faits.value = ligne.faits || "";
    var info = el("p", { class: "conge-aide", text: S.invite ? "Ta modification part chez Antonin : elle s'appliquera quand il l'aura validée." : "Ce que tu changes passe devant les sources. Un champ vidé reprend la valeur des sources." });
    var ok = el("button", { type: "submit", class: "btn-plein", text: S.invite ? "Envoyer à Antonin" : "Enregistrer" });
    var v = function (k) { var x = c[k]; return x != null && x !== "" ? x : o.valeurs[k]; };
    var form = el("form", { method: "dialog", onsubmit: function (ev) {
      ev.preventDefault();
      var fd = new FormData(form), nc = {}, ncapa = Object.assign({}, capa);
      CHAMPS_CORRIGES.concat(["volleybox"]).forEach(function (k) {
        var val = String(fd.get(k) || "").trim();
        var orig = o.valeurs[k] == null ? "" : String(o.valeurs[k]);
        if (val && val !== orig) nc[k] = k === "annee" || k === "taille" ? +val : val;
      });
      clesCapa.forEach(function (k) { var val = String(fd.get("capa_" + k) || "").trim(); if (val) ncapa[k] = Math.max(1, Math.min(20, Math.round(+val))); else delete ncapa[k]; });
      ok.disabled = true; info.textContent = "Enregistrement…";
      var ns = saisons.valeur();
      var maj = { joueur_id: o.cle, nom: o.nom, corrections: nc, capacites: ncapa, faits: faits.value.trim() || null, saisons: ns.length ? ns : null };
      db.from("capacites_recherche").upsert(maj, { onConflict: "joueur_id" }).then(function (r) {
        if (r.error) { ok.disabled = false; info.textContent = "Non enregistré : " + r.error.message; return; }
        dlg.close();
        if (S.invite) { signaler(MSG_VALIDATION); return; }
        rechercheParId[o.cle] = Object.assign({}, ligne, maj); S.versionRech = (S.versionRech || 0) + 1;   // notes de la fiche à recalculer
        if (o.apres) o.apres(rechercheParId[o.cle]);
        signaler("Fiche modifiée"); dessiner();
      });
    } }, [
      el("p", { class: "surtitre", text: o.surtitre || "Fiche de joueur" }),
      el("h2", { id: "corr-titre", class: "conge-titre", text: "Modifier la fiche de " + o.nom }),
      el("div", { class: "corr-grille" }, [
        champ("prenom", "Prénom", "text", v("prenom")), champ("nom", "Nom", "text", v("nom")),
        el("label", { class: "champ" }, [el("span", { text: "Poste" }), choixPoste]),
        champ("nationalite", "Nationalité", "text", v("nationalite")),
        champ("annee", "Année de naissance", "number", v("annee"), { min: "1960", max: "2015" }),
        champ("taille", "Taille (cm)", "number", v("taille"), { min: "150", max: "230" }),
        champ("club", "Club actuel", "text", v("club")),
        champ("volleybox", "Lien Volleybox", "url", c.volleybox || "", { placeholder: "https://volleybox.net/…" })
      ]),
      el("h3", { class: "fp-titre", text: "Qualités (notes sur 20)" }),
      el("p", { class: "conge-aide", text: "20 = exceptionnel, 10 = dans la moyenne du niveau. Une case vide garde la valeur calculée sur ses statistiques (en gris) ; ta note la remplace dans le radar." }),
      grille,
      el("h3", { class: "fp-titre", text: "Saisons dans ses anciens clubs" }), saisons.bloc,
      el("h3", { class: "fp-titre", text: "Faits, sélections et sources" }),
      el("label", { class: "champ" }, [el("span", { text: "Ce qu'on sait de lui (palmarès, sélections, blessures publiées), avec les sources" }), faits]),
      info,
      el("div", { class: "rangee fin" }, [el("span", { class: "espace" }),
        el("button", { type: "button", class: "btn-texte", text: "Annuler", onclick: function () { dlg.close(); } }), ok])
    ]);
    // Documents analysés par l'IA, en haut de la fenêtre (on dépose, puis on vérifie les cases en dessous)
    var champNom = function (k) { return form.querySelector('[name="' + k + '"]'); };
    form.insertBefore(window.DocumentsIA({ db: db, capacites: CAPACITES, invite: S.invite,
      form: form, sourceCapa: null,
      champs: { prenom: champNom("prenom"), nom: champNom("nom"), poste: choixPoste, nationalite: champNom("nationalite"), annee_naissance: champNom("annee"),
        taille: champNom("taille"), club_actuel: champNom("club"), volleybox: champNom("volleybox") },
      saisons: { editeur: saisons, cles: { saison: "saison", club: "club", ligue: "ligue", m: "matchs", s: "sets", pts: "points", att_pc: "attaque_pc", ace: "aces", blk: "contres", source: "source" } },
      textes: { faits: faits },
      joueur: function () { return { nom: o.nom, poste: choixPoste.value || null, club: v("club") || null, annee: v("annee") || null }; }
    }), form.querySelector(".corr-grille"));
    dlg.appendChild(form);
    dessinerCapa();
    dlg.addEventListener("close", function () { dlg.remove(); });
    document.body.appendChild(dlg);
    dlg.showModal();
  }
  // Notes trouvées par recherche (table capacites_recherche, 6 décembre 2026) : posées sur chaque joueur (l.recherche)
  function chargerRecherche() {
    var lignes = [];
    var page = function (n) {
      return db.from("capacites_recherche").select("*").range(n * 1000, n * 1000 + 999).then(function (r) {
        if (r.error) throw r.error;
        lignes = lignes.concat(r.data || []);
        return (r.data || []).length === 1000 ? page(n + 1) : null;
      });
    };
    page(0).then(function () {
      var par = {}; lignes.forEach(function (x) { par[x.joueur_id] = x; });
      rechercheParId = par;
      (baseLnv.joueurs || []).forEach(function (l) {
        if (!("photoAppli" in l)) l.photoAppli = l.photo || null;
        l.recherche = par[l.id] || null;
        corrigerLnv(l);
        // Une photo choisie à la main passe devant celle de l'appli ; une photo libre trouvée par recherche ne fait que combler
        var r = l.recherche;
        l.photo = r && r.photo && (r.photo_credit === PHOTO_MAIN || !l.photoAppli) ? r.photo : l.photoAppli;
      });
      S.versionRech = (S.versionRech || 0) + 1;   // notes de la fiche à recalculer
      if (lignes.length && S.rubrique === "recrutement" && !enSaisie()) dessiner();
    }).catch(function () { /* table absente : rien à afficher */ });
  }
  // Un même joueur peut figurer dans deux clubs de l'appli (prêt, deux poules) : une seule ligne, celle où il a le plus
  // joué ; l'autre club est noté (autresClubs). Jamais sans année de naissance (homonymes).
  function dedoublonner(liste) {
    var parCle = {}, garde = [];
    liste.forEach(function (l) {
      var k = l.annee ? sansAccent(l.prenom) + "|" + sansAccent(l.nom) + "|" + l.annee : null;
      if (!k) { garde.push(l); return; }
      var deja = parCle[k];
      if (!deja) { parCle[k] = l; garde.push(l); return; }
      var a = ((deja.stats || {}).s || 0) >= ((l.stats || {}).s || 0) ? deja : l, b = a === deja ? l : deja;
      a.autresClubs = (a.autresClubs || []).concat([b]).concat(b.autresClubs || []);
      if (a !== deja) { garde[garde.indexOf(deja)] = a; parCle[k] = a; }
    });
    return garde;
  }
  function chargerAncienneBase() {
    var cfg = (window.COCKPIT_CONFIG || {}).appliClub;
    if (!cfg) { baseLnv.erreur = "Les championnats ne sont pas encore recopiés dans le cockpit."; dessiner(); return; }
    if (!clientClubLnv) clientClubLnv = window.supabase.createClient(cfg.url, cfg.cle, { auth: { persistSession: false, autoRefreshToken: false, storageKey: "cockpit-appli-club" } });
    baseLnv.enCours = true;
    Promise.all([
      clientClubLnv.from("joueurs_lnv").select("equipe, numero, prenom, nom, poste, annee, photo, photo_id, nationalite, stats, notes, maj_le"),
      clientClubLnv.from("equipes_lnv").select("*")
    ]).then(function (r) {
      baseLnv.enCours = false;
      if (r[0].error || r[1].error) { baseLnv.erreur = "La base de l'appli du club ne répond pas."; return; }
      baseLnv.source = "appli";
      baseLnv.equipes = {}; (r[1].data || []).forEach(function (e) { baseLnv.equipes[e.id] = e; });
      baseLnv.joueurs = dedoublonner(r[0].data || []); baseLnv.lu = Date.now(); baseLnv.erreur = null;
      baseLnv.sourceEquipe = {};
      baseLnv.joueurs.forEach(function (l) { var src = sourcePhoto(l.photo); if (src) baseLnv.sourceEquipe[l.equipe] = src; });
      profilerBaseLnv(baseLnv.joueurs); baseLnv.parNom = null;
      if (S.rubrique === "recrutement" && !enSaisie()) dessiner();
    }, function () { baseLnv.enCours = false; baseLnv.erreur = "La base de l'appli du club ne répond pas."; });
  }
  // Lien Volleybox de chaque joueur (6 décembre 2026) : profil exact quand la base mondiale le connaît (lien repris de
  // Wikidata, P9823, ou vérifié à la main le 7 décembre 2026), sinon la recherche de Volleybox à son nom (plus de
  // détour par Google). Ce n'est qu'un lien : le site ne lit rien chez Volleybox.
  var liensVB = {}, vbDemandes = {};
  function chargerLiensVB(refsAppli, personnes) {
    refsAppli = refsAppli.filter(function (x) { return x && !(("a:" + x) in vbDemandes); });
    personnes = personnes.filter(function (x) { return x && !(("p:" + x) in vbDemandes); });
    if (!refsAppli.length && !personnes.length) return;
    refsAppli.forEach(function (x) { vbDemandes["a:" + x] = 1; }); personnes.forEach(function (x) { vbDemandes["p:" + x] = 1; });
    var parRef = {};
    var etape1 = refsAppli.length ? db.from("volley_identites").select("ref, personne_id").eq("source", "appli-club").in("ref", refsAppli).then(function (r) {
      (r.data || []).forEach(function (x) { parRef[x.ref] = x.personne_id; });
    }) : Promise.resolve();
    etape1.then(function () {
      var ids = personnes.concat(Object.keys(parRef).map(function (k) { return parRef[k]; }));
      if (!ids.length) return;
      return db.from("volley_identites").select("personne_id, url").eq("source", "volleybox").in("personne_id", ids).then(function (r) {
        var url = {}; (r.data || []).forEach(function (x) { if (x.url) url[x.personne_id] = x.url; });
        personnes.forEach(function (id) { liensVB["p:" + id] = url[id] || null; });
        refsAppli.forEach(function (ref) { liensVB["a:" + ref] = parRef[ref] ? url[parRef[ref]] || null : null; });
        if (S.rubrique === "recrutement" && !enSaisie()) dessiner();
      });
    }).catch(function () {});
  }
  function lienVB(nom, url, classe) {
    // Sur une fiche (bouton) : libellé clair et même gabarit que « Modifier la fiche » (7 décembre 2026) ; dans les listes : court
    var bouton = !!classe;
    return el("a", { class: bouton ? classe + " btn-vb" : "lnv-vb", href: url || "https://volleybox.net/fr/search?q=" + encodeURIComponent(nom),
      target: "_blank", rel: "noopener noreferrer", title: url ? "Profil Volleybox de " + nom : "Chercher " + nom + " sur Volleybox",
      text: bouton ? (url ? "Voir sur Volleybox" : "Chercher sur Volleybox") : url ? "Volleybox" : "Volleybox ?" });
  }
  function sansAccent(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  function posteIdLnv(p) {
    p = sansAccent(p);
    return /libero/.test(p) ? "libero" : /central|middle|mittel/.test(p) ? "central" : /passeur|setter|zuspiel/.test(p) ? "passeur" : /pointu|opposite|diagonal/.test(p) ? "pointu" : /recep|outside|angreifer|annahme|attaquant/.test(p) ? "receptionneur-attaquant" : null;
  }
  function nomLnv(l) { return [l.prenom, l.nom ? l.nom.toLowerCase().replace(/(^|[\s'-])(\S)/g, function (m, a, b) { return a + b.toUpperCase(); }) : ""].filter(Boolean).join(" "); }
  function equipeLnv(l) { if (l.clubCorrige) return l.clubCorrige; var e = baseLnv.equipes[l.equipe]; return (e && (e.nom || e.nom_appli)) || l.club || ""; }
  var LIGUES = { A: ["France", "Ligue A"], B: ["France", "Ligue B"], DE1: ["Allemagne", "1. Bundesliga"], IT1: ["Italie", "SuperLega"],
    IT2: ["Italie", "Serie A2"], IT3: ["Italie", "Serie A3"], PL1: ["Pologne", "TAURON Liga"], PL2: ["Pologne", "TAURON 1. Liga"],
    US1: ["États-Unis", "NCAA Div. I-II"], US3: ["États-Unis", "NCAA Div. III"], ES1: ["Espagne", "Superliga"], ES2: ["Espagne", "Superliga 2"],
    RS1: ["Serbie", "Superliga"], SRB1: ["Serbie", "Superliga"], SR1: ["Serbie", "Superliga"],
    PT1: ["Portugal", "1re division"], BE1: ["Belgique", "Volley League"], CZ1: ["Tchéquie", "Extraliga"],
    AR1: ["Argentine", "Superliga"], FI1: ["Finlande", "Mestaruusliiga"] };
  var ORDRE_LIGUES = ["A", "B", "DE1", "IT1", "IT2", "IT3", "ES1", "ES2", "PT1", "BE1", "CZ1", "RS1", "SRB1", "SR1", "PL1", "PL2", "FI1", "AR1", "US1", "US3"];
  // Tchéquie (7 décembre 2026) : affichée « Extraliga (CZE) », y compris dans les saisons passées des autres joueurs.
  // Argentine (8 décembre 2026) : « Superliga (ARG) », comme la Belgique (statistiques Data Project, notes, saisons 2022-23 à 2025-26).
  // Finlande (8 décembre 2026) : « Mestaruusliiga (FIN) », comme la Belgique ; saisons passées = saisons régulières seulement.
  var NOM_LIGUE_FIXE = { CZ1: "Extraliga (CZE)", AR1: "Superliga (ARG)", FI1: "Mestaruusliiga (FIN)" };
  function nomLigue(code) { if (NOM_LIGUE_FIXE[code]) return NOM_LIGUE_FIXE[code]; var x = LIGUES[code]; return x ? x[0] + ", " + x[1] : String(code || ""); }
  // Ligues dont la source ne publie pas les statistiques de la saison (Tchéquie : effectifs seulement) : jamais classées
  var LIGUES_SANS_STATS = { CZ1: true };
  function statsNonPubliees(l) { return !!(l && LIGUES_SANS_STATS[l.ligue]); }
  // Championnat d'un joueur (6 décembre 2026 : l'appli du club lit aussi la Ligue A et la Bundesliga allemande)
  var NOMS_LIGUES = { lnv: "LNV", vbl: "Bundesliga (Allemagne)", lega: "Italie (Lega Volley)" };
  function sourcePhoto(u) { var m = /dataproject\.com\/([a-z]+)\//.exec(u || ""); return m ? m[1] : /legavolley\.it/.test(u || "") ? "lega" : null; }
  function champLnv(l) {
    if (l.ligue) return nomLigue(l.ligue);
    var e = baseLnv.equipes[l.equipe];
    if (e) return !e.ligue ? "LNV" : /^[AB]$/.test(e.ligue) ? "Ligue " + e.ligue : String(e.ligue);   // equipes_lnv = équipes de la LNV
    var src = (baseLnv.sourceEquipe || {})[l.equipe];
    return src ? NOMS_LIGUES[src] || src.toUpperCase() : "Autre";
  }
  function estLnv(l) { if (l.ligue) return l.ligue === "A" || l.ligue === "B"; var c = champLnv(l); return c === "LNV" || /^Ligue [AB]$/.test(c); }
  function aJoue(l) { return !!(statsLnv(l).s > 0 && l.notes && l.notes.gen); }
  function ageLnv(l) { return l.annee ? new Date().getFullYear() - l.annee : null; }
  // Fiche du cockpit <-> joueur LNV : lien posé au « Suivre », sinon même nom (et même prénom, ou nom unique dans la base)
  function lnvDe(j) {
    if (!baseLnv.joueurs) return null;
    var lien = (j.donnees || {}).lnv;
    if (lien) return baseLnv.joueurs.filter(function (l) { return l.equipe === lien.equipe && l.numero === lien.numero; })[0] || null;
    var nom = sansAccent(j.nom), prenom = sansAccent(j.prenom).split(" ")[0];
    if (!nom) return null;
    var memes = baseLnv.joueurs.filter(function (l) { return sansAccent(l.nom) === nom; });
    var exact = memes.filter(function (l) { return sansAccent(l.prenom).split(" ").indexOf(prenom) >= 0 || sansAccent(l.prenom).indexOf(prenom) >= 0; });
    return exact.length === 1 ? exact[0] : memes.length === 1 ? memes[0] : null;
  }
  // Profil de jeu calculé dans le cockpit (6 décembre 2026 : « toutes les statistiques », un radar propre
  // au libéro et à chaque poste). Chaque ligue publie des chiffres différents : ils sont d'abord ramenés à une même forme
  // (statsLnv), une valeur inconnue restant vide (null) et jamais à 0. Chaque caractéristique est ensuite classée parmi les
  // joueurs du même poste et de la même ligue : 95 = le meilleur, 50 = le moins bon. Un taux n'est calculé qu'au-delà d'un
  // volume minimum (pas de 100 % sur 3 ballons).
  function nbLnv(v) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    var t = String(v).replace(/\s/g, "").replace("%", "").replace(",", ".");
    if (!t || t === "-") return null;
    var n = parseFloat(t); return isNaN(n) ? null : n;
  }
  function sourceStatsLnv(l) {
    var d = l.detail || {};
    if (d.cle_ncaa || d.source === "ncaa.com") return "ncaa";
    if (d.code_lega) return "lega";
    if (d.id_pls) return "pls";
    if (Object.keys(d).some(function (k) { return k.indexOf(" / ") > 0; })) return "vbl";
    return "base";
  }
  var SOURCES_STATS = { ncaa: "NCAA (ncaa.com)", lega: "Lega Volley", pls: "PlusLiga", vbl: "Volleyball Bundesliga", base: "feuilles de match (Data Project)" };
  function statsLnv(l) {
    if (l._sn) return l._sn;
    var s = l.stats || {}, d = l.detail || {}, src = sourceStatsLnv(l), o = { source: src };
    var champs = ["m", "s", "pts", "att", "attWin", "attErr", "attBlk", "srv", "ace", "srvErr", "rec", "recPos", "recPerf", "recErr", "recNeg", "blk", "blkTouch", "dig", "ast", "bp", "bilan", "fautes"];
    champs.forEach(function (k) { o[k] = null; });
    if (src === "base") {
      ["m", "s", "pts", "att", "attWin", "attErr", "attBlk", "srv", "ace", "srvErr", "rec", "recPos", "recPerf", "recErr", "blk"].forEach(function (k) { o[k] = s[k] == null ? null : +s[k] || 0; });
    } else if (src === "lega") {
      o.m = nbLnv(d.matchs); o.s = nbLnv(d.sets); o.pts = nbLnv(d.points); o.att = nbLnv(d.att); o.attWin = nbLnv(d.attWin); o.attErr = nbLnv(d.attErr);
      o.attBlk = nbLnv(d.attBlk); o.srv = nbLnv(d.srv); o.ace = nbLnv(d.ace); o.srvErr = nbLnv(d.srvErr); o.rec = nbLnv(d.rec); o.recPerf = nbLnv(d.recPerf);
      o.recErr = nbLnv(d.recErr); o.recNeg = nbLnv(d.recNeg); o.blk = nbLnv(d.blk); o.bp = nbLnv(d.bp); o.recEff = nbLnv(d.recEff);
      // La Lega laisse vide ce qui vaut 0 pour un joueur qui a joué : un libéro n'a ni attaque ni service
      if (o.s) ["pts", "att", "attWin", "attErr", "attBlk", "srv", "ace", "srvErr", "rec", "recPerf", "recErr", "recNeg", "blk", "bp"].forEach(function (k) { if (o[k] == null) o[k] = 0; });
    } else if (src === "pls") {
      var pc = function (v) { var n = nbLnv(v); return n == null ? null : n / 100; };
      o.m = nbLnv(d.matchs); o.s = nbLnv(d.sets); o.pts = nbLnv(d.points); o.att = nbLnv(d.attaque); o.attWin = nbLnv(d.attaque_points);
      o.attErr = nbLnv(d.attaque_fautes); o.attBlk = nbLnv(d.attaque_contrees); o.srv = nbLnv(d.service); o.ace = nbLnv(d.aces); o.srvErr = nbLnv(d.service_fautes);
      o.rec = nbLnv(d.reception); o.recErr = nbLnv(d.reception_fautes); o.blk = nbLnv(d.contres); o.blkTouch = nbLnv(d.contres_touches);
      o.dig = nbLnv(d.defenses); o.ast = nbLnv(d.passes_decisives); o.bp = nbLnv(d.bp); o.bilan = nbLnv(d.bilan);
      if (o.rec != null && pc(d.reception_positive) != null) o.recPos = Math.round(o.rec * pc(d.reception_positive));
      if (o.rec != null && pc(d.reception_parfaite) != null) o.recPerf = Math.round(o.rec * pc(d.reception_parfaite));
    } else if (src === "vbl") {
      // Bundesliga : une liste par geste ; un joueur absent d'une liste n'y est pas classé (inconnu, pas zéro)
      var cherche = function (cle) { var v = null; Object.keys(d).forEach(function (c) { var x = d[c]; if (x && typeof x === "object" && x[cle] != null && v == null) v = nbLnv(x[cle]); }); return v; };
      o.s = cherche("Anzahl Sätze"); o.m = cherche("Anzahl Spiele"); o.pts = cherche("Punkte gesamt"); o.fautes = cherche("Fehler gesamt");
      o.att = cherche("Angriffe"); o.attWin = cherche("Angriffspunkte"); o.attErr = cherche("Angriffsfehler");
      o.srv = cherche("Aufschläge"); o.ace = cherche("Aufschlagpunkte"); o.srvErr = cherche("Aufschlagfehler");
      o.rec = cherche("Annahmen"); o.recPos = cherche("perfekte u. gute Annahmen"); o.recPerf = cherche("perfekte Annahmen"); o.recErr = cherche("Annahmefehler");
      o.blk = cherche("Blockpunkte");
      if (o.recPos == null && o.recPerf != null && cherche("gute Annahmen") != null) o.recPos = o.recPerf + cherche("gute Annahmen");
      if (o.s == null && s.s) o.s = +s.s;
      if (o.m == null && s.m) o.m = +s.m;
    } else if (src === "ncaa") {
      var cat = function (c, k) { return d[c] && d[c][k] != null ? nbLnv(d[c][k]) : null; };
      ["points", "kills", "attaques", "efficacite", "aces", "contres", "defense", "passes"].forEach(function (c) { if (o.s == null) o.s = cat(c, "S"); });
      if (o.s == null && s.s) o.s = +s.s;
      o.att = cat("efficacite", "Total Attacks"); if (o.att == null) o.att = cat("attaques", "Total Attacks");
      o.attWin = cat("efficacite", "Kills"); if (o.attWin == null) o.attWin = cat("kills", "Kills"); if (o.attWin == null) o.attWin = cat("attaques", "Kills"); if (o.attWin == null) o.attWin = cat("points", "Kills");
      o.attErr = cat("efficacite", "Errors"); if (o.attErr == null) o.attErr = cat("attaques", "Errors");
      o.ace = cat("aces", "Aces"); if (o.ace == null) o.ace = cat("points", "Aces");
      var solo = cat("contres", "Block Solos"), assist = cat("contres", "Block Assists");
      if (solo == null) { solo = cat("points", "Block Solos"); assist = cat("points", "Block Assists"); }
      // Points de contre NCAA : contre seul = 1, contre à plusieurs = 0,5 (règle officielle de la NCAA)
      if (solo != null || assist != null) o.blk = (solo || 0) + (assist || 0) / 2;
      o.dig = cat("defense", "Digs"); o.ast = cat("passes", "Assists");
      var pps = cat("points", "Per Set");
      if (pps != null && o.s) o.pts = Math.round(pps * o.s * 10) / 10;
      else if (o.attWin != null && o.ace != null && o.blk != null) o.pts = o.attWin + o.ace + o.blk;
    }
    l._sn = o; return o;
  }
  // Saisons passées : liste [{ saison, ligue?, club?, stats }] ou objet { "2025-2026": {…} } (forme libre de l'appli),
  // la plus récente d'abord, sans la saison en cours
  function saisonsLnv(l) {
    var d = l.detail || {}, mois = new Date().getMonth(), an = new Date().getFullYear(), cours = mois >= 6 ? an + "-" + (an + 1) : (an - 1) + "-" + an;
    var liste = [];
    Object.keys(d).some(function (k) {
      var v = d[k];
      if (v && typeof v === "object" && !Array.isArray(v) && /saison|histor/i.test(k)) v = Object.keys(v).map(function (s) { return Object.assign({ saison: s }, typeof v[s] === "object" ? v[s] : {}); });
      if (Array.isArray(v) && v.length && v.every(function (x) { return x && typeof x === "object" && (x.saison || x.season); })) { liste = v; return true; }
      return false;
    });
    return liste.filter(function (x) { return String(x.saison || x.season).replace("/", "-") !== cours; })
      .sort(function (x, y) { return String(y.saison || y.season).localeCompare(String(x.saison || x.season)); });
  }
  // Capacités façon Football Manager (6 décembre 2026) : chaque capacité est notée de 1 à 20 parmi les joueurs du même poste
  // de la même ligue. Les capacités « calculées » viennent des statistiques ; les autres (main) se notent dans la fiche de
  // suivi. Elles se regroupent en familles, qui forment le radar (notes 50 à 95, comme la note générale).
  function saisonAvant(l) { var s = saisonsLnv(l)[0]; return s ? s.stats || s : null; }
  var MESURES_LNV = {
    // Attaque
    fin: function (o) { return o.att >= 15 && o.attWin != null ? o.attWin / o.att : null; },
    eff: function (o) { return o.att >= 15 && o.attWin != null ? (o.attWin - (o.attErr || 0) - (o.attBlk || 0)) / o.att : null; },
    vol: function (o) { return o.s >= 3 && o.attWin != null ? o.attWin / o.s : null; },
    antiBlk: function (o) { return o.att >= 15 && o.attBlk != null && o.source !== "vbl" && o.source !== "ncaa" ? -o.attBlk / o.att : null; },
    disc: function (o) { return o.att >= 15 && o.attErr != null ? -o.attErr / o.att : null; },
    // Service
    agr: function (o) { return o.s >= 3 && o.ace != null ? o.ace / o.s : null; },
    reg: function (o) { return o.srv >= 15 && o.srvErr != null ? -o.srvErr / o.srv : null; },
    rend: function (o) { return o.srv >= 15 && o.ace != null && o.srvErr != null ? (o.ace - o.srvErr) / o.srv : null; },
    press: function (o) { return o.s >= 3 && o.bp != null ? o.bp / o.s : null; },
    // Réception
    qual: function (o) {
      if (!(o.rec >= 15)) return null;
      if (o.recPos != null) return o.recPos / o.rec;
      if (o.recEff != null) return o.recEff;                        // Lega : efficacité de réception publiée
      if (o.recPerf != null) return (o.recPerf - (o.recErr || 0) - (o.recNeg || 0) / 2) / o.rec;
      return null;
    },
    prec: function (o) { return o.rec >= 15 && o.recPerf != null ? o.recPerf / o.rec : null; },
    sur: function (o) { return o.rec >= 15 && o.recErr != null ? -o.recErr / o.rec : null; },
    charge: function (o) { return o.s >= 3 && o.rec != null ? o.rec / o.s : null; },
    const: function (o) { return o.rec >= 15 && o.recNeg != null ? -o.recNeg / o.rec : null; },
    // Contre
    blk: function (o) { return o.s >= 3 && o.blk != null ? o.blk / o.s : null; },
    lecture: function (o) { return o.s >= 3 && o.blkTouch != null ? o.blkTouch / o.s : null; },
    taille: function (o, l) { var t = +((l.detail || {}).taille || 0); return t > 150 && t < 240 ? t : null; },
    // Défense et passe
    dig: function (o) { return o.s >= 3 && o.dig != null ? o.dig / o.s : null; },
    ast: function (o) { return o.s >= 3 && o.ast != null ? o.ast / o.s : null; },
    // Profil
    tdj: function (o) { return o.s ? (o.m ? o.s / o.m : o.s) : null; },
    dispo: function (o) { return o.m != null ? o.m : o.s || null; },
    decisif: function (o) { return o.s >= 3 && o.pts != null ? o.pts / o.s : null; },
    fiab: function (o) {
      if (!(o.s >= 3)) return null;
      if (o.bilan != null) return o.bilan / o.s;
      if (o.fautes != null && o.pts != null) return (o.pts - o.fautes) / o.s;
      if (o.pts != null && o.attErr != null && o.srvErr != null) return (o.pts - o.attErr - o.srvErr - (o.recErr || 0)) / o.s;
      return null;
    },
    exp: function (o, l) { var n = saisonsLnv(l).filter(function (x) { var t = x.stats || x; return +t.s > 0 || +t.sets > 0; }).length; return n || (o.s ? 0 : null); },
    prog: function (o, l) {
      var p = saisonAvant(l); if (!p || !o.s) return null;
      var ps = nbLnv(p.s) || nbLnv(p.sets); if (!(ps >= 10) || !(o.s >= 6)) return null;
      if (profilIdLnv(l) === "libero") { var pr = nbLnv(p.rec), pp = nbLnv(p.recPos); return pr >= 30 && pp != null && o.rec >= 15 && o.recPos != null ? o.recPos / o.rec - pp / pr : null; }
      var pts = nbLnv(p.pts); return pts != null && o.pts != null ? o.pts / o.s - pts / ps : null;
    }
  };
  // Liste des capacités : cle, nom, aide ; main = à noter dans la fiche de suivi (aucune statistique ne la mesure)
  var CAPACITES = {
    fin: ["Finition", "Part d'attaques gagnantes"], eff: ["Efficacité", "(points − fautes − contrées) / attaques"], vol: ["Volume offensif", "Points d'attaque par set"],
    antiBlk: ["Jeu face au contre", "Se fait peu contrer"], disc: ["Discipline", "Peu de fautes d'attaque"],
    agr: ["Agressivité", "Aces par set"], reg: ["Régularité", "Peu de fautes de service"], rend: ["Rendement", "(aces − fautes) / services"], press: ["Pression", "Points marqués sur son service, par set"],
    qual: ["Qualité", "Réceptions positives"], prec: ["Précision", "Réceptions parfaites"], sur: ["Sûreté", "Peu d'aces encaissés"], charge: ["Charge", "Réceptions par set"], const: ["Constance", "Peu de réceptions négatives"],
    blk: ["Contre", "Points de contre par set"], lecture: ["Lecture", "Ballons touchés au contre, par set"], taille: ["Taille", "En centimètres"],
    dig: ["Défense", "Défenses par set"], ast: ["Distribution", "Passes décisives par set"], deux: ["Deuxième main", "Efficacité de ses attaques"],
    tdj: ["Temps de jeu", "Sets par match"], dispo: ["Disponibilité", "Matchs joués"], decisif: ["Décisif", "Points par set"], fiab: ["Fiabilité", "Points moins fautes, par set"],
    exp: ["Expérience", "Saisons passées connues"], prog: ["Progression", "Comparé à sa saison précédente"],
    // À noter à la main
    qpasse: ["Qualité de passe", "Précision et régularité de la passe", 1], vision: ["Vision du jeu", "Lecture du bloc adverse, choix de l'attaquant", 1],
    rapid: ["Rapidité de passe", "Vitesse du ballon, jeu rapide avec les centraux", 1], suspension: ["Jeu en suspension", "Passe et feinte en l'air", 1],
    choix: ["Choix sous pression", "Décisions en fin de set et sur balle difficile", 1],
    technique: ["Technique", "Geste, coordination", 1], detente: ["Détente", "Hauteur de saut", 1], vitesse: ["Vitesse", "Déplacements, réactivité", 1],
    mental: ["Mental", "Gestion de la pression, constance", 1], leadership: ["Leadership", "Communication, influence sur le groupe", 1]
  };
  MESURES_LNV.deux = MESURES_LNV.eff;
  var MAIN_COMMUN = ["technique", "detente", "vitesse", "mental", "leadership"];
  var MAIN_PASSEUR = ["qpasse", "vision", "rapid", "suspension", "choix"];
  // Familles du radar, poste par poste : m = capacités et leur poids, p = poids dans la note générale, main = capacités à la main
  var F = function (cle, nom, aide, m, p, main) { return { cle: cle, nom: nom, aide: aide, m: m, p: p, main: main || [] }; };
  var F_ATT = function (p) { return F("att", "Attaque", "Finition, efficacité, volume, jeu face au contre, discipline", [["fin", 0.3], ["eff", 0.4], ["vol", 0.2], ["antiBlk", 0.05], ["disc", 0.05]], p); };
  var F_SER = function (p) { return F("ser", "Service", "Agressivité, régularité, rendement, pression", [["agr", 0.45], ["reg", 0.25], ["rend", 0.2], ["press", 0.1]], p); };
  var F_REC = function (p) { return F("rec", "Réception", "Qualité, précision, sûreté, charge, constance", [["qual", 0.4], ["prec", 0.2], ["sur", 0.25], ["charge", 0.1], ["const", 0.05]], p); };
  var F_CON = function (p) { return F("con", "Contre", "Points de contre, lecture, taille", [["blk", 0.75], ["lecture", 0.2], ["taille", 0.05]], p); };
  var F_DEF = function (p) { return F("def", "Défense", "Défenses par set (publié en Pologne et aux États-Unis)", [["dig", 1]], p); };
  var F_PRO = function (p, sansPoints) { return F("pro", "Profil", "Temps de jeu, disponibilité, " + (sansPoints ? "" : "décisif, fiabilité, ") + "expérience, progression",
    (sansPoints ? [["tdj", 0.45], ["dispo", 0.25]] : [["tdj", 0.3], ["dispo", 0.15], ["decisif", 0.25], ["fiab", 0.1]]).concat([["exp", 0.1], ["prog", 0.1]]), p, MAIN_COMMUN); };
  var PROFILS_LNV = {
    libero: [F("rec", "Réception", "Qualité et précision de la réception", [["qual", 0.65], ["prec", 0.35]], 0.3),
      F("sur", "Sûreté", "Peu d'aces encaissés, peu de réceptions négatives", [["sur", 0.8], ["const", 0.2]], 0.2),
      F("charge", "Charge", "Réceptions par set : la part du terrain qu'il couvre", [["charge", 1]], 0.1),
      F_DEF(0.2), F("rel", "Relance", "Passes décisives par set (Pologne, États-Unis)", [["ast", 1]], 0.05), F_PRO(0.15, true)],
    passeur: [F("pas", "Passe", "Distribution, deuxième main, et les qualités notées à la main", [["ast", 0.8], ["deux", 0.2]], 0.35, MAIN_PASSEUR),
      F_SER(0.2), F_CON(0.15), F_DEF(0.1), F_ATT(0.05), F_PRO(0.15)],
    central: [F_ATT(0.3), F_CON(0.35), F_SER(0.15), F_DEF(0.05), F_PRO(0.15)],
    pointu: [F_ATT(0.4), F_SER(0.2), F_CON(0.15), F_DEF(0.05), F_PRO(0.2)],
    "receptionneur-attaquant": [F_ATT(0.28), F_REC(0.27), F_SER(0.15), F_CON(0.08), F_DEF(0.07), F_PRO(0.15)],
    // États-Unis : « Attaquant » (poste estimé, la NCAA ne publie pas la réception)
    attaquant: [F_ATT(0.4), F_SER(0.2), F_CON(0.15), F_DEF(0.1), F_PRO(0.15)]
  };
  var TOUS_AXES_LNV = [];
  Object.keys(PROFILS_LNV).forEach(function (k) { PROFILS_LNV[k].forEach(function (x) { if (!TOUS_AXES_LNV.some(function (y) { return y.cle === x.cle; })) TOUS_AXES_LNV.push(x); }); });
  function profilIdLnv(l) { return l.poste === "Attaquant" ? "attaquant" : posteIdLnv(l.poste) || "attaquant"; }
  function axesLnv(l) { return PROFILS_LNV[profilIdLnv(l)]; }
  // Rang 0 (le moins bon) à 1 (le meilleur) dans un groupe ; ex aequo = même rang
  function rangsLnv(liste, val) {
    var v = liste.map(function (x) { return [x, val(x)]; }).filter(function (x) { return x[1] != null && isFinite(x[1]); });
    var r = new Map(); if (v.length < 3) return r;
    var tri = v.map(function (x) { return x[1]; }).sort(function (a, b) { return a - b; }), n = tri.length;
    v.forEach(function (x) {
      var bas = 0, eg = 0; for (var i = 0; i < n; i++) { if (tri[i] < x[1]) bas++; else if (tri[i] === x[1]) eg++; }
      r.set(x[0], (bas + (eg - 1) / 2) / (n - 1));
    });
    return r;
  }
  function profilerBaseLnv(joueurs) {
    var groupes = {};
    joueurs.forEach(function (l) {
      l._sn = null; statsLnv(l);
      if (!l.notesAppli) l.notesAppli = l.notes || {};
      var k = (l.ligue || champLnv(l)) + "|" + profilIdLnv(l); (groupes[k] = groupes[k] || []).push(l);
    });
    Object.keys(groupes).forEach(function (k) {
      var g = groupes[k], axes = PROFILS_LNV[profilIdLnv(g[0])], scores = new Map();
      var rangMesure = {};
      Object.keys(MESURES_LNV).forEach(function (m) { rangMesure[m] = rangsLnv(g, function (l) { return MESURES_LNV[m](l._sn, l); }); });
      g.forEach(function (l) {
        l.notes = { gen: null }; scores.set(l, {}); l.capa = {};
        Object.keys(rangMesure).forEach(function (m) { var r = rangMesure[m].get(l); if (r != null) l.capa[m] = 1 + Math.round(19 * r); });
      });
      axes.forEach(function (ax) {
        // Score de l'axe = moyenne pondérée des rangs des mesures connues, puis classé à son tour
        var brut = new Map();
        g.forEach(function (l) {
          var t = 0, p = 0; ax.m.forEach(function (x) { var r = rangMesure[x[0]].get(l); if (r != null) { t += r * x[1]; p += x[1]; } });
          if (p >= 0.3) brut.set(l, t / p);  // pas de note de famille sur une capacité secondaire seule (la taille, par ex.)
        });
        var r = rangsLnv(g, function (l) { return brut.has(l) ? brut.get(l) : null; });
        g.forEach(function (l) { if (r.has(l)) { l.notes[ax.cle] = Math.round(50 + 45 * r.get(l)); scores.get(l)[ax.cle] = r.get(l); } else l.notes[ax.cle] = null; });
      });
      // Note générale : au moins deux gestes connus en plus du temps de jeu ; un seul suffit là où la ligue ne publie que
      // quelques gestes (NCAA : la défense pour un libéro, les passes pour un passeur ; Bundesliga : ses classements)
      var gen = rangsLnv(g, function (l) {
        var sc = scores.get(l), t = 0, p = 0, gestes = 0, peu = /^(ncaa|vbl)$/.test(l._sn.source);
        axes.forEach(function (ax) { if (sc[ax.cle] != null) { t += sc[ax.cle] * ax.p; p += ax.p; if (ax.cle !== "pro") gestes++; } });
        return (gestes >= 2 || (peu && gestes >= 1)) && p ? t / p : null;
      });
      g.forEach(function (l) { if (gen.has(l)) l.notes.gen = Math.round(50 + 45 * gen.get(l)); });
      g.forEach(function (l) { if (statsNonPubliees(l)) { l.notes = { gen: null }; axes.forEach(function (ax) { l.notes[ax.cle] = null; }); l.capa = {}; } });
    });
  }
  function chiffresLnv(l) {
    var o = statsLnv(l), pc = function (a, b) { return a != null && b ? Math.round(a / b * 100) : null; };
    return { m: o.m, s: o.s || 0, pts: o.pts, pps: o.s && o.pts != null ? Math.round(o.pts / o.s * 10) / 10 : null,
      att: o.att >= 5 ? pc(o.attWin, o.att) : null, rec: o.rec >= 5 ? pc(o.recPos, o.rec) : null, ace: o.ace, blk: o.blk, dig: o.dig, ast: o.ast,
      note: (l && l.notes && l.notes.gen) || null };
  }
  // Valeur estimée (6 décembre 2026) : linéaire sur la note LNV, entre deux bornes réglables par le club (reglages.grille_valeur)
  function grilleValeur(a) { var g = reglages(a).grille_valeur || {}; return { min: +g.min || 800, max: +g.max || 3500, reglee: !!(g.min && g.max) }; }
  // Retirée de l'écran pour le moment (6 décembre 2026 : « pas possible de savoir ça ») ; remettre true pour la réafficher
  var VALEUR_ESTIMEE = false;
  function valeurLnv(l, a) {
    var n = VALEUR_ESTIMEE && l && l.notes && l.notes.gen; if (!n) return null;
    var g = grilleValeur(a), v = g.min + (Math.min(95, Math.max(50, n)) - 50) / 45 * (g.max - g.min);
    return Math.round(v / 50) * 50;
  }
  function blocStatsLnv(l) {
    var c = chiffresLnv(l), case_ = function (lib, v, aide) { return el("div", { class: "lnv-case", title: aide || null }, [el("span", { text: lib }), el("b", { text: v == null ? "—" : String(v) })]); };
    return el("section", { class: "fp-section lnv-stats" }, [
      el("h4", { class: "fp-titre" }, ["Saison en cours", el("small", { text: " " + equipeLnv(l) + " · n° " + l.numero + (l.maj_le ? " · mis à jour " + quand(new Date(l.maj_le)) : "") })]),
      el("div", { class: "lnv-grille" }, [case_("Matchs", c.m), case_("Sets", c.s), case_("Points", c.pts), case_("Pts / set", c.pps),
        case_("Attaque", c.att == null ? null : c.att + " %", "Attaques gagnantes / attaques"), case_("Réception +", c.rec == null ? null : c.rec + " %", "Réceptions positives / réceptions"),
        case_("Aces", c.ace), case_("Contres", c.blk == null ? null : Math.round(c.blk)), case_("Note", c.note, "Note calculée sur ses statistiques, de 50 à 95, parmi les joueurs du même poste de sa ligue")])
    ]);
  }

  // Fiche d'un joueur de la base LNV, en fenêtre par-dessus la liste (5 décembre 2026, demande d'Antonin)
  var NOTES_LNV = [["att", "Attaque"], ["ser", "Service"], ["rec", "Réception"], ["con", "Contre"], ["pts", "Points / set"], ["pre", "Temps de jeu"]];
  // Toile d'araignée (6 décembre 2026, demande d'Antonin, façon Football Manager) : les 6 notes du joueur (calculées sur
  // ses vraies statistiques LNV) face à la moyenne des joueurs du même poste ; une note absente (pas assez de jeu) reste vide.
  function radarLnv(l, autre) {
    var poste = posteIdLnv(l.poste), AX = axesLnv(l).map(function (x) { return [x.cle, x.nom, x.aide]; });
    var sr = l.saisonRadar;   // radar d'une saison passée : pas de moyenne de la ligue actuelle (autre saison, parfois autre ligue)
    var pairs = sr ? [] : (baseLnv.joueurs || []).filter(function (x) { return profilIdLnv(x) === profilIdLnv(l) && champLnv(x) === champLnv(l) && x.notes && x.notes.gen; });
    var moy = {};
    AX.forEach(function (n) {
      var v = pairs.map(function (x) { return x.notes[n[0]]; }).filter(function (v) { return v != null; });
      moy[n[0]] = v.length ? Math.round(v.reduce(function (a, b) { return a + b; }, 0) / v.length) : null;
    });
    var notesJ = l.notes || {}, vide = function (k) { return notesJ[k] == null; };
    var NS = "http://www.w3.org/2000/svg", T = 340, C = T / 2, R = 118, n = AX.length;
    var svg = function (tag, at) { var e = document.createElementNS(NS, tag); Object.keys(at || {}).forEach(function (k) { e.setAttribute(k, at[k]); }); return e; };
    var pt = function (i, v) { var ang = -Math.PI / 2 + i * 2 * Math.PI / n, r = R * Math.max(0, Math.min(1, (v - 40) / 60)); return [C + r * Math.cos(ang), C + r * Math.sin(ang)]; };
    var racine = svg("svg", { viewBox: "0 0 " + T + " " + T, class: "radar", role: "img", "aria-label": "Notes de " + nomLnv(l) + " comparées aux joueurs de sa ligue" });
    [55, 70, 85, 100].forEach(function (v) {
      racine.appendChild(svg("polygon", { class: "radar-grille", points: AX.map(function (x, i) { return pt(i, v).join(","); }).join(" ") }));
    });
    AX.forEach(function (x, i) { var e = pt(i, 100); racine.appendChild(svg("line", { class: "radar-axe" + (vide(x[0]) ? " vide" : ""), x1: C, y1: C, x2: e[0], y2: e[1] })); });
    // Seuls les axes notés pour ce joueur forment la toile : une note absente n'est pas un zéro
    var axes = AX.map(function (x, i) { return i; }).filter(function (i) { return !vide(AX[i][0]); });
    var forme = function (vals, cls) {
      var ok = AX.map(function (x, i) { return i; }).filter(function (i) { return vals[AX[i][0]] != null; });
      if (ok.length >= 2) racine.appendChild(svg(ok.length >= 3 ? "polygon" : "polyline", { class: cls, points: ok.map(function (i) { return pt(i, vals[AX[i][0]]).join(","); }).join(" ") }));
    };
    if (!autre) forme(moy, "radar-moyenne");
    if (autre) forme(autre.notes || {}, "radar-autre");
    forme(notesJ, "radar-joueur");
    axes.forEach(function (i) { var q = pt(i, notesJ[AX[i][0]]); racine.appendChild(svg("circle", { class: "radar-point", cx: q[0], cy: q[1], r: 3.5 })); });
    // Étiquettes : note du joueur (vert, en couleur si au-dessus), puis moyenne du poste (bleu) ou joueur comparé (orange)
    var etiquettes = el("div", { class: "radar-etiquettes" }, AX.map(function (x, i) {
      var ang = -Math.PI / 2 + i * 2 * Math.PI / n, v = notesJ[x[0]], m = autre ? (autre.notes || {})[x[0]] : moy[x[0]];
      var gauche = 50 + 46 * Math.cos(ang), haut = 50 + 46 * Math.sin(ang);
      return el("span", { class: "radar-lib" + (v == null ? " vide" : ""), style: "left:" + gauche + "%;top:" + haut + "%", title: v == null ? "Pas mesuré : la ligue ne le publie pas, ou pas assez de jeu" : x[2] }, [
        el("b", { class: "rj" + (v != null && m != null && v > m ? " mieux" : ""), text: v == null ? "—" : String(v) }),
        el("i", { class: (autre ? "ra" : "rm") + (v != null && m != null && m > v ? " mieux" : ""), text: m == null ? "—" : String(m) }), el("span", { text: x[1] })]);
    }));
    var p = POSTES.filter(function (x) { return x.id === poste; })[0], src = statsLnv(l).source;
    return el("div", { class: "radar-cadre" }, [el("div", { class: "radar-zone" }, [racine, etiquettes]),
      el("p", { class: "radar-legende" }, [el("span", { class: "rj-l", text: nomLnv(l) }),
        autre ? el("span", { class: "ra-l", text: nomLnv(autre) + " (" + equipeLnv(autre) + ")" })
          : sr ? null : el("span", { class: "rm-l", text: "Moyenne des " + (p ? p.nom.toLowerCase() + "s" : "joueurs") + " de sa ligue (" + pairs.length + ")" })]),
      el("p", { class: "radar-note", text: sr ? "Saison " + sr.saison + (sr.ligue ? " (" + nomLigue(sr.ligue) + ")" : "") + ", sa dernière saison connue : " + (statsNonPubliees(l) ? "les statistiques de cette saison ne sont pas publiées" : "pas encore joué cette saison") + ". Notes de 50 à 95 comparées aux joueurs de sa ligue cette saison-là (calcul de l'appli du club) : 95 = le meilleur. Ne pas comparer deux ligues sur cette échelle." : "Notes de 50 à 95 comparées aux joueurs de sa ligue (" + champLnv(l) + ") : 95 = le meilleur de la ligue. Ne pas comparer deux ligues sur cette échelle." +
        (src === "ncaa" ? " La NCAA ne publie ni la réception ni les matchs joués ; un joueur absent d'un classement NCAA n'y est pas mesuré." : "") +
        (src === "vbl" ? " La Bundesliga ne publie que les meilleurs de chaque geste : un geste absent n'est pas mesuré." : "") +
        (src === "base" && (profilIdLnv(l) === "passeur") ? " La passe n'est pas publiée par cette ligue : le passeur est jugé sur le service, le contre et le temps de jeu." : "") +
        (src === "base" && (profilIdLnv(l) === "libero") ? " La défense n'est pas publiée par cette ligue." : "") })]);
  }
  // Grille des capacités façon Football Manager : une carte par famille du radar, chaque capacité de 1 à 20 ;
  // celles qui ne se mesurent pas viennent de la fiche de suivi (donnees.capacites), sinon « à noter »
  function noteCapacite(l, cle, suivi) {
    var c = CAPACITES[cle]; if (!c) return null;
    var m = suivi && suivi.donnees && suivi.donnees.capacites;
    if (m && m[cle] != null && m[cle] !== "") return +m[cle];
    var rc = l.recherche && l.recherche.capacites;
    if (rc && rc[cle] != null) return +rc[cle];
    if (c[2]) return null;
    return l.capa && l.capa[cle] != null ? l.capa[cle] : null;
  }
  // Radar d'un joueur suivi (6 décembre 2026) : une famille où Antonin a mis au moins une note est recalculée avec
  // toutes ses capacités sur 20 (les siennes et les calculées) ; la note générale suit. Les autres familles ne bougent pas.
  function notesAvecSuivi(l, suivi) {
    var m = Object.assign({}, l.recherche && l.recherche.capacites, suivi && suivi.donnees && suivi.donnees.capacites);
    if (!Object.keys(m).some(function (k) { return k in CAPACITES; })) return l;
    var lv = Object.create(l), n = Object.assign({}, l.notes), change = false, t = 0, p = 0;
    axesLnv(l).forEach(function (f) {
      var cles = f.m.concat(f.main.map(function (k) { return [k, 0.15]; }));
      if (cles.some(function (x) { return m[x[0]] != null; })) {
        var s = 0, w = 0;
        cles.forEach(function (x) { var v = noteCapacite(l, x[0], suivi); if (v != null) { s += v * x[1]; w += x[1]; } });
        if (w) { n[f.cle] = Math.round(50 + 45 * (s / w - 1) / 19); change = true; }
      }
      if (n[f.cle] != null) { t += n[f.cle] * f.p; p += f.p; }
    });
    if (!change) return l;
    if (p) n.gen = Math.round(t / p);
    lv.notes = n; lv.avecSuivi = !!(suivi && suivi.donnees && suivi.donnees.capacites); lv.avecRecherche = !lv.avecSuivi; return lv;
  }
  // Estimation des qualités observées à partir des capacités calculées (6 décembre 2026) : en attendant une note
  // sourcée, moyenne des capacités qui s'en approchent le plus ; affichée « ≈ », jamais comptée dans le radar.
  var ESTIMATIONS = {
    technique: ["eff", "disc", "qual", "reg", "ast"], detente: ["taille", "blk", "vol", "agr"], vitesse: ["dig", "charge", "lecture"],
    mental: ["fiab", "decisif", "sur", "tdj"], leadership: ["exp", "tdj", "dispo"],
    qpasse: ["ast", "fiab"], vision: ["ast", "deux"], rapid: ["ast", "blk"], suspension: ["deux", "blk", "agr"], choix: ["fiab", "ast", "tdj"]
  };
  function estimeCapacite(l, cle) {
    var src = (ESTIMATIONS[cle] || []).filter(function (k) { return l.capa && l.capa[k] != null; });
    if (src.length < 2) return null;
    return { v: Math.round(src.reduce(function (s, k) { return s + l.capa[k]; }, 0) / src.length), de: src.map(function (k) { return CAPACITES[k][0].toLowerCase(); }) };
  }
  function grilleCapacites(l, suivi, autre) {
    var classe = function (v) { return v == null ? "vide" : v >= 16 ? "haut" : v >= 11 ? "bon" : v >= 6 ? "moyen" : "bas"; };
    var ligne = function (cle) {
      var c = CAPACITES[cle], v = noteCapacite(l, cle, suivi), w = autre ? noteCapacite(autre, cle, null) : null;
      var perso = suivi && suivi.donnees && suivi.donnees.capacites && suivi.donnees.capacites[cle] != null;
      var trouve = !perso && l.recherche && l.recherche.capacites && l.recherche.capacites[cle] != null;
      var vide = c[2] ? (suivi ? "à noter" : "—") : "—", est = v == null && c[2] ? estimeCapacite(l, cle) : null;
      if (est) return el("li", { title: c[1] + " : estimé à partir de " + est.de.join(", ") + (suivi ? " ; ta note dans la fiche de suivi le remplace" : "") }, [el("span", { text: c[0] }),
        el("b", { class: "lm-capa-v estime " + classe(est.v) }, ["≈ " + est.v, el("small", { text: "/20" })])]);
      return el("li", { title: c[1] + (perso ? " (ta note, fiche de suivi)" : trouve ? " (trouvée par recherche : " + (l.recherche.faits || "voir les sources") + ")" : c[2] ? " (à noter dans la fiche de suivi)" : "") }, [el("span", {}, [c[0], perso ? el("i", { class: "lm-capa-perso", text: " · ta note" }) : trouve ? el("i", { class: "lm-capa-perso recherche", text: " · recherche" }) : null]),
        w != null && !c[2] ? el("small", { class: "lm-capa-autre", title: "Valeur de " + nomLnv(autre), text: String(w) }) : null,
        el("b", { class: "lm-capa-v " + classe(v) + (c[2] && v == null ? " main" : "") }, v == null ? [vide] : [String(v), el("small", { text: "/20" })])]);
    };
    var cartes = axesLnv(l).map(function (f) {
      var cles = f.m.map(function (x) { return x[0]; }).concat(f.cle === "pro" ? [] : f.main);
      var v = l.notes && l.notes[f.cle];
      return el("div", { class: "lm-capa-carte" }, [el("h4", {}, [el("span", { text: f.nom }), el("b", { title: "Note de la famille (50 à 95)", text: v ? String(v) : "—" })]),
        el("ul", {}, cles.map(ligne))]);
    });
    cartes.push(el("div", { class: "lm-capa-carte main" }, [el("h4", {}, [el("span", { text: "Qualités observées" }), el("small", { text: "à la main" })]),
      el("ul", {}, MAIN_COMMUN.map(ligne))]));
    var rch = l.recherche;
    var blocRecherche = rch ? el("div", { class: "lm-recherche" }, [
      el("h4", { text: "Ce que la recherche a trouvé" }),
      rch.faits ? el("p", { text: rch.faits }) : null,
      (rch.blessures || []).length ? el("p", { class: "lm-blessures" }, [el("b", { text: "Blessures publiées : " })].concat((rch.blessures || []).map(function (b, i) {
        return el("span", {}, [i ? " ; " : "", (b.periode ? b.periode + " : " : "") + (b.texte || ""), b.url ? el("a", { href: b.url, target: "_blank", rel: "noopener noreferrer", text: " (source)" }) : null]);
      }))) : el("p", { class: "lm-blessures", text: "Blessures : aucune publiée trouvée." }),
      (rch.sources || []).length ? el("p", { class: "lm-sources" }, ["Sources : "].concat((rch.sources || []).map(function (s, i) {
        return el("span", {}, [i ? ", " : "", el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", text: s.titre || s.url })]);
      }))) : null,
      rch.photo_credit ? el("p", { class: "lm-sources", text: "Photo : " + rch.photo_credit }) : null
    ]) : null;
    return el("div", {}, [
      autre ? el("p", { class: "lm-capa-legende" }, [el("span", { text: "En gris : " }), el("b", { text: nomLnv(autre) })]) : null,
      el("div", { class: "lm-capa" }, cartes), blocRecherche,
      el("p", { class: "lnv-intro", text: "Calculées sur ses statistiques : 20 = le meilleur du poste dans sa ligue, 1 = le moins bon ; « — » = chiffre non publié par la ligue ou trop peu de ballons. " +
        "« ≈ » : qualité estimée à partir de ses statistiques, en attendant une note observée. Pour un joueur suivi, toutes les notes se modifient dans sa fiche de suivi (« ta note »), et son radar en tient compte." })
    ]);
  }
  // Comparaison (6 décembre 2026, aussi sur la fiche d'un joueur suivi depuis le 7 décembre) : recherche par nom parmi tous les
  // joueurs des championnats, toutes ligues ; le joueur choisi se superpose sur le radar.
  function cleLnv(x) { return x ? x.equipe + "-" + x.numero : null; }
  function joueurCompare(l) {
    if (!S.lnvCompare || !baseLnv.joueurs || S.lnvComparePour !== cleLnv(l)) return null;
    return baseLnv.joueurs.filter(function (x) { return cleLnv(x) === S.lnvCompare; })[0] || null;
  }
  function blocComparer(l, autre) {
    var ligneComp = function (x) {
      var px = POSTES.filter(function (q) { return q.id === posteIdLnv(x.poste); })[0];
      return el("li", {}, [el("button", { type: "button", class: "lm-comp-choix", onclick: function () { S.lnvCompare = x.equipe + "-" + x.numero; S.lnvComparePour = cleLnv(l); dessiner(); } }, [
        x.photo ? el("img", { src: x.photo, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : el("span", { class: "rc-avatar", style: "--p:" + (px ? px.c : "#9a968f"), text: (x.prenom || "?").charAt(0) + (x.nom || "").charAt(0) }),
        el("span", {}, [el("b", { text: nomLnv(x) }), el("small", { text: [px ? px.nom : x.poste, equipeLnv(x), champLnv(x)].filter(Boolean).join(" · ") })]),
        el("em", { text: noteLnv(x) ? String(noteLnv(x)) : "—" })])]);
    };
    var resultatsComp = el("ul", { class: "lm-comp-liste" });
    var proposer = function (q) {
      q = sansAccent(q);
      var liste;
      if (!q) liste = baseLnv.joueurs.filter(function (x) { return x !== l && profilIdLnv(x) === profilIdLnv(l) && champLnv(x) === champLnv(l) && aJoue(x); })
        .sort(function (x, y) { return noteLnv(y) - noteLnv(x); }).slice(0, 6);
      else {
        var mots = q.split(" ");
        liste = baseLnv.joueurs.filter(function (x) {
          if (x === l) return false; var t = sansAccent([x.prenom, x.nom, equipeLnv(x)].join(" "));
          return mots.every(function (m) { return t.indexOf(m) >= 0; });
        }).sort(function (x, y) { return (profilIdLnv(y) === profilIdLnv(l)) - (profilIdLnv(x) === profilIdLnv(l)) || (noteLnv(y) || 0) - (noteLnv(x) || 0); }).slice(0, 10);
      }
      resultatsComp.replaceChildren.apply(resultatsComp, liste.length ? liste.map(ligneComp) : [el("li", { class: "vide", text: "Aucun joueur trouvé." })]);
      if (!q) resultatsComp.insertBefore(el("li", { class: "lm-comp-titre", text: "Les meilleurs du poste dans sa ligue" }), resultatsComp.firstChild);
    };
    var champComp = el("input", { type: "search", class: "rc-recherche", placeholder: "Comparer avec un joueur : tape un nom ou un club", "aria-label": "Chercher un joueur à comparer", autocomplete: "off" });
    champComp.addEventListener("input", function () { proposer(champComp.value); resultatsComp.hidden = false; });
    champComp.addEventListener("focus", function () { proposer(champComp.value); resultatsComp.hidden = false; });
    champComp.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && !resultatsComp.hidden) { ev.stopPropagation(); resultatsComp.hidden = true; } });
    resultatsComp.hidden = true;
    var comparer = el("div", { class: "lm-comparer" }, [
      autre ? el("div", { class: "lm-comp-actuel" }, [el("span", { text: "Comparé à " }), el("b", { text: nomLnv(autre) }), el("small", { text: " · " + equipeLnv(autre) + " · " + champLnv(autre) }),
        el("button", { type: "button", class: "btn-contour petit", text: "Retirer", onclick: function () { S.lnvCompare = null; dessiner(); } })]) : null,
      el("div", { class: "lm-comp-cherche" }, [champComp, resultatsComp]),
      autre && champLnv(autre) !== champLnv(l) ? el("p", { class: "lm-comp-avert", text: "Attention : ces deux joueurs ne sont pas dans la même ligue. Chaque note le classe dans sa propre ligue : un 90 en Ligue B ne vaut pas un 90 en SuperLega." }) : null,
      autre && profilIdLnv(autre) !== profilIdLnv(l) ? el("p", { class: "lm-comp-avert", text: "Postes différents : seuls les axes communs aux deux postes se superposent." }) : null
    ]);
    return comparer;
  }
  // opts (7 décembre 2026, une seule présentation pour toutes les fiches) : fermer, photo de secours, liens et sections
  // en plus (Base mondiale : informations et sources, carrière, statistiques de toutes les saisons).
  function modaleLnv(a, l, suivi, suivre, opts) {
    opts = opts || {};
    var lv = notesAvecSuivi(l, suivi);
    // Sans statistiques cette saison (Tchéquie : non publiées) : radar de la dernière saison connue, avec sa saison
    // (notes de l'appli : att, ser, rec, con ; pre = temps de jeu, l'axe « Profil » du cockpit)
    var sRadar = !aJoue(l) && !lv.avecSuivi && !lv.avecRecherche ? saisonsLnv(l).filter(function (x) { return x.notes && x.notes.gen; })[0] : null;
    var lr = lv;
    if (sRadar) {
      var ns = sRadar.notes; lr = Object.create(lv);
      lr.notes = { gen: ns.gen, att: ns.att, ser: ns.ser, rec: ns.rec, con: ns.con, pro: ns.pre, def: null, pas: null, sur: null, charge: null, rel: null };
      lr.saisonRadar = { saison: String(sRadar.saison || sRadar.season).replace("/", "-"), ligue: sRadar.ligue || null };
    }
    var s = statsLnv(l), c = chiffresLnv(l), nom = nomLnv(l), p = POSTES.filter(function (x) { return x.id === posteIdLnv(l.poste); })[0];
    var fermer = opts.fermer || function () { S.lnvOuvert = null; S.lnvCompare = null; dessiner(); };
    var photoL = l.photo || opts.photo || null;
    // Nationalité : championnat, sinon base mondiale, sinon la recherche (« Nationalité : Pologne. »)
    var mNat = /Nationalit[ée] : ([^.;(]+)/.exec((l.recherche || {}).faits || "");
    var natL = l.nationalite || opts.nat || (mNat ? mNat[1].trim() : null);
    var pc = function (x, y) { return x != null && y ? Math.round(x / y * 100) + " %" : "—"; };
    var n0 = function (x) { return x == null ? "—" : fmtN.format(Math.round(x * 10) / 10 + 0); };
    var det = l.detail || {}, taille = +(det.taille || 0);
    var parSet = function (x) { return s.s && x != null ? (Math.round(x / s.s * 100) / 100).toLocaleString("fr-FR") : "—"; };
    var bloc = function (titre, lignes) {
      return el("div", { class: "lm-bloc" }, [el("h4", { text: titre }), el("dl", {}, lignes.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", { text: x[1] == null ? "—" : String(x[1]) })]); }))]);
    };
    // Rang parmi les joueurs du même poste de la division (note de la carte)
    var memePoste = baseLnv.joueurs.filter(function (x) { return profilIdLnv(x) === profilIdLnv(l) && champLnv(x) === champLnv(l) && noteLnv(x); })
      .sort(function (x, y) { return noteLnv(y) - noteLnv(x); });
    var rang = memePoste.indexOf(l) < 0 ? 0 : 1 + memePoste.filter(function (x) { return noteLnv(x) > noteLnv(l); }).length;   // ex aequo : même rang (comme la liste)
    var recherche = encodeURIComponent(nom + " volley");
    var liens = [
      l.photo_id && estLnv(l) ? el("a", { class: "btn-contour petit", href: "https://lnv-web.dataproject.com/PlayerDetails.aspx?TeamID=" + l.equipe + "&PlayerID=" + l.photo_id + "&ID=139", target: "_blank", rel: "noopener noreferrer", text: "Fiche LNV" }) : null,
      el("a", { class: "btn-contour petit", href: "https://www.youtube.com/results?search_query=" + recherche, target: "_blank", rel: "noopener noreferrer", text: "▶ Vidéos" }),
      lienVB(nom, lienVBCorrige(l.id, liensVB["a:" + l.id]), "btn-contour petit"),
      l.id && !opts.sansModifier ? el("button", { type: "button", class: "btn-contour petit", text: "Modifier la fiche", onclick: function () {
        if (suivi) { S.lnvOuvert = null; S.mondeOuvert = null; S.joueurOuvert = suivi.id; S.ongletJoueur = "modifier"; dessiner(); return; }   // une seule fiche
        var org = l._orig || {};
        var club0 = (function () { var e = baseLnv.equipes[l.equipe]; return (e && (e.nom || e.nom_appli)) || l.club || ""; })();
        ouvrirCorrection({ cle: l.id, nom: nom, profil: profilIdLnv(l), surtitre: champLnv(l), l: l,
          valeurs: { prenom: "prenom" in org ? org.prenom : l.prenom, nom: "nom" in org ? org.nom : l.nom, poste: posteIdLnv("poste" in org ? org.poste : l.poste),
            nationalite: ("nationalite" in org ? org.nationalite : l.nationalite) || opts.nat || (mNat ? mNat[1].trim() : null), annee: "annee" in org ? org.annee : l.annee, taille: "taille" in org ? org.taille : taille || null, club: club0 },
          apres: function (rangee) { l.recherche = rangee; corrigerLnv(l); } });
      } }) : null
    ];
    if (l.id) { chargerLiensVB([l.id], []); chargerParcours(l); }
    var tete = el("header", { class: "lm-tete", style: "--p:" + (p ? p.c : "#9a968f") }, [
      l.id ? photoModifiable(photoL, (l.prenom || "?").charAt(0) + (l.nom || "").charAt(0), function (data) { enregistrerPhotoLnv(l, data); },
        l.recherche && l.recherche.photo_credit === PHOTO_MAIN ? function () { enregistrerPhotoLnv(l, null); } : null)
        : photoL ? el("img", { class: "lm-photo", src: photoL, alt: "Photo de " + nom, referrerpolicy: "no-referrer" }) : el("span", { class: "lm-photo vide", text: (l.prenom || "?").charAt(0) + (l.nom || "").charAt(0) }),
      el("div", { class: "lm-id" }, [
        el("p", { class: "surtitre", text: [equipeLnv(l), champLnv(l), det.numero_fictif ? null : "n° " + l.numero].filter(Boolean).join(" · ") +
          (l.autresClubs && l.autresClubs.length ? " (aussi " + l.autresClubs.map(equipeLnv).join(", ") + ")" : "") }),
        el("h2", { text: nom }),
        el("div", { class: "panneau-puces" }, [p ? el("span", { class: "rc-poste", style: "--p:" + p.c, text: p.nom + (det.poste_estime ? " (estimé)" : "") }) : null,
          taille > 150 ? el("span", { class: "panneau-montant", text: (taille / 100).toFixed(2).replace(".", ",") + " m" }) : null,
          ageLnv(l) ? el("span", { class: "panneau-montant", text: ageLnv(l) + " ans" + (l.annee ? " (" + l.annee + ")" : "") }) : null,
          !ageLnv(l) && opts.age ? el("span", { class: "panneau-montant", text: opts.age + " ans" }) : null,
          natL ? natPuce(natL) : null,
          suivi ? puceStatut(suivi) : null, suivi && suivi.note ? etoiles(suivi.note, true) : null]),
        el("div", { class: "rc-raccourcis" }, [suivi ? el("button", { type: "button", class: "btn-plein petit", text: "Ouvrir sa fiche de suivi", onclick: function () { S.lnvOuvert = null; S.mondeOuvert = null; S.joueurOuvert = suivi.id; S.ongletJoueur = "fiche"; dessiner(); } })
          : el("button", { type: "button", class: "btn-plein petit", text: "+ Suivre ce joueur", onclick: function () { S.lnvOuvert = null; suivre(l); } })].concat(liens, opts.liens || []))
      ]),
      el("div", { class: "lm-note", title: lv.avecSuivi || lv.avecRecherche ? "Note avec " + (lv.avecSuivi ? "tes notes de la fiche de suivi" : "les notes trouvées par recherche") + " (50 à 95) ; sur les seules statistiques : " + (c.note || "—") : "Note de la carte (50 à 95)" }, [el("b", { text: lr.notes && lr.notes.gen ? String(lr.notes.gen) : "—" }), el("span", { text: lr.saisonRadar ? "en " + lr.saisonRadar.saison : lv.avecSuivi ? "avec tes notes" : lv.avecRecherche ? "avec la recherche" : "note" }),
        valeurLnv(l, a) ? el("em", { class: "lm-valeur", text: "≈ " + fmtN.format(valeurLnv(l, a)) + " € net / mois" }) : null,
        rang ? el("small", { text: rang + (rang === 1 ? "er" : "e") + " sur " + memePoste.length + (p ? " au poste" : "") }) : null]),
      el("button", { type: "button", class: "btn-icone fermer-panneau lm-fermer", "aria-label": "Fermer", onclick: fermer }, [el("span", { text: "×" })])
    ]);
    var autre = joueurCompare(l);
    // Clubs tchèques (stats_cvf.clubs_cvf, 7 décembre 2026) : arrivée, départ, prêt
    var dateCvf = function (x) { var d = x ? new Date(x) : null; return d && !isNaN(d) ? fmt(d, { day: "numeric", month: "short", year: "numeric" }) : "—"; };
    var listeCvf = Array.isArray(det.clubs_cvf) ? det.clubs_cvf.filter(function (x) { return x && x.club; }) : [];
    var clubsCvf = listeCvf.length ? el("div", { class: "lm-saisons" }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, ["Club", "Arrivée", "Départ", ""].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, listeCvf.map(function (x) {
        return el("tr", {}, [x.club, dateCvf(x.arrivee), x.depart ? dateCvf(x.depart) : "en cours", x.pret ? "prêt" : ""].map(function (v) { return el("td", { text: v }); }));
      }))])]) : null;
    var notes = el("div", { class: "lm-notes" }, axesLnv(l).map(function (ax) {
      var v = lr.notes && lr.notes[ax.cle];
      return el("div", { class: "lm-jauge", title: ax.aide }, [el("span", { text: ax.nom }), el("i", {}, [el("i", { style: "width:" + (v ? Math.max(4, (v - 45) / 50 * 100) : 0) + "%" })]), el("b", { text: v ? String(v) : "—" })]);
    }));
    var capacites = grilleCapacites(lv, suivi, autre);
    var eff = function (g, f, b, t) { return g != null && t >= 1 ? Math.round((g - (f || 0) - (b || 0)) / t * 100) + " %" : "—"; };
    var blocs = [
      bloc("Saison", [["Matchs", n0(s.m)], ["Sets joués", n0(s.s)], ["Points", n0(s.pts)], ["Points par set", parSet(s.pts)]].concat(s.bp != null ? [["Points sur son service", n0(s.bp)]] : []).concat(s.bilan != null ? [["Bilan (points − fautes)", n0(s.bilan)]] : []).concat(s.fautes != null ? [["Fautes (toutes)", n0(s.fautes)]] : [])),
      bloc("Attaque", [["Attaques", n0(s.att)], ["Points d'attaque", n0(s.attWin)], ["Fautes", n0(s.attErr)], ["Contrées", n0(s.attBlk)],
        ["Réussite", pc(s.attWin, s.att)], ["Efficacité", eff(s.attWin, s.attErr, s.attBlk, s.att)], ["Points d'attaque par set", parSet(s.attWin)]]),
      bloc("Réception", [["Réceptions", n0(s.rec)], ["Positives", pc(s.recPos, s.rec)], ["Parfaites", pc(s.recPerf, s.rec)], ["Négatives", pc(s.recNeg, s.rec)], ["Fautes", n0(s.recErr)],
        ["Fautes (%)", pc(s.recErr, s.rec)], ["Efficacité", s.recEff != null ? Math.round(s.recEff * 100) + " %" : s.recPerf != null && s.rec ? eff(s.recPerf, s.recErr, null, s.rec) : "—"], ["Réceptions par set", parSet(s.rec)]]),
      bloc("Service", [["Services", n0(s.srv)], ["Aces", n0(s.ace)], ["Fautes", n0(s.srvErr)], ["Fautes (%)", pc(s.srvErr, s.srv)], ["Aces par set", parSet(s.ace)]]),
      bloc("Contre", [["Points de contre", n0(s.blk)], ["Contres par set", parSet(s.blk)]].concat(s.blkTouch != null ? [["Ballons touchés au contre", n0(s.blkTouch)]] : [])),
      bloc("Défense", [["Défenses", n0(s.dig)], ["Défenses par set", parSet(s.dig)]]),
      bloc("Passe", [["Passes décisives", n0(s.ast)], ["Passes décisives par set", parSet(s.ast)]])
    ];
    // Ordre selon le poste ; un geste sans aucun chiffre (attaque d'un libéro, passe non publiée…) n'est pas affiché
    var ordre = { libero: ["Saison", "Réception", "Défense", "Passe"], passeur: ["Saison", "Passe", "Service", "Contre", "Défense", "Attaque", "Réception"],
      central: ["Saison", "Attaque", "Contre", "Service", "Défense", "Réception"] }[profilIdLnv(l)];
    var chiffresDe = { Saison: [s.s], Attaque: [s.att, s.attWin], Réception: [s.rec], Service: [s.srv, s.ace], Contre: [s.blk, s.blkTouch], Défense: [s.dig], Passe: [s.ast] };
    blocs = blocs.filter(function (b) {
      var t = b.querySelector("h4").textContent;
      return t === "Saison" || chiffresDe[t].some(function (v) { return v != null && v !== 0; });
    });
    if (ordre) blocs.sort(function (x, y) { var a1 = ordre.indexOf(x.querySelector("h4").textContent), b1 = ordre.indexOf(y.querySelector("h4").textContent); return (a1 < 0 ? 99 : a1) - (b1 < 0 ? 99 : b1); });
    var stats = el("div", { class: "lm-blocs" }, blocs);
    // Saisons passées envoyées par l'appli du club (6 décembre 2026 : les 4 dernières saisons)
    var anciennes = saisonsLnv(l);
    var tableSaisons = anciennes.length ? el("div", { class: "lm-saisons" }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, ["Saison", "Club", "Ligue", "M", "Sets", "Pts", "Pts/set", "Att. %", "Eff. att.", "Réc. +", "Aces", "Contres", "Déf.", "Passes"].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, anciennes.map(function (x) {
        var t = x.stats || x, nb = function (k) { var v = nbLnv(t[k]); return v; }, sets = nb("s") != null ? nb("s") : nb("sets");
        var pcx = function (a1, b1) { return a1 != null && b1 ? Math.round(a1 / b1 * 100) + " %" : "—"; };
        var att = nb("att"), win = nb("attWin"), rec = nb("rec");
        return el("tr", {}, [String(x.saison || x.season).replace("/", "-"), x.club || x.equipe || "—", x.ligue ? nomLigue(x.ligue) : x.competition || "—",
          nb("m"), sets, nb("pts"), sets && nb("pts") != null ? (Math.round(nb("pts") / sets * 100) / 100).toLocaleString("fr-FR") : null,
          att >= 5 ? pcx(win, att) : "—", att >= 5 && win != null ? Math.round((win - (nb("attErr") || 0) - (nb("attBlk") || 0)) / att * 100) + " %" : "—",
          rec >= 5 ? pcx(nb("recPos"), rec) : "—", nb("ace"), nb("blk"), nb("dig"), nb("ast")]
          .map(function (v) { return el("td", { text: v == null ? "—" : String(v) }); }));
      }))])]) : null;
    // Saisons passées trouvées par la recherche (7 décembre 2026) : chiffres publiés page par page, avec leur source
    var sr = ((l.recherche || {}).saisons || []).filter(function (x) { return x && x.saison; });
    var tableRecherche = sr.length ? el("div", { class: "lm-saisons" }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, ["Saison", "Club", "Ligue", "M", "Sets", "Pts", "Att. %", "Aces", "Contres", "Source"].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, sr.map(function (x) {
        return el("tr", {}, [x.saison, x.club, x.ligue, x.m, x.s, x.pts, x.att_pc != null ? x.att_pc + " %" : null, x.ace, x.blk].map(function (v) { return el("td", { text: v == null || v === "" ? "—" : String(v) }); })
          .concat([el("td", {}, [lienSur(x.source) ? el("a", { href: lienSur(x.source), target: "_blank", rel: "noopener noreferrer", text: "voir" }) : document.createTextNode(x.source || "—")])]));
      }))])]) : null;
    // Comparaison (6 décembre 2026) : recherche par nom parmi tous les joueurs de la base, toutes ligues ; le joueur choisi
    // se superpose sur le radar. Sans recherche : les meilleurs du même poste dans sa ligue.
    var comparer = blocComparer(l, autre);
    // Détail brut de la source (Bundesliga, Lega Volley, NCAA, PlusLiga), replié
    var detailSource = l.detail ? el("details", { class: "lm-source" }, [el("summary", { text: "Détail de la source" }),
      el("dl", {}, (function () {
        var plat = [];
        Object.keys(l.detail).forEach(function (k) {
          var v = l.detail[k]; if (v === "" || v == null || Array.isArray(v) || /saison|histor/i.test(k)) return;
          if (typeof v === "object" && !Array.isArray(v)) Object.keys(v).forEach(function (k2) { if (v[k2] !== "" && v[k2] != null) plat.push([k + " · " + k2, v[k2]]); });
          else plat.push([k, v]);
        });
        return plat.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", { text: typeof x[1] === "object" ? JSON.stringify(x[1]) : String(x[1]) })]); });
      })())]) : null;
    var boite = el("div", { class: "lm", role: "dialog", "aria-modal": "true", "aria-label": "Fiche de " + nom }, [tete,
      el("div", { class: "lm-corps" }, [
        el("h3", { class: "fp-titre", text: "Parcours et équipe nationale" }), l.id ? blocParcours(l) : null,
        el("h3", { class: "fp-titre" }, ["Profil de jeu", lr.saisonRadar ? el("small", { text: " saison " + lr.saisonRadar.saison + (lr.saisonRadar.ligue ? ", " + nomLigue(lr.saisonRadar.ligue) : "") + " (dernière saison connue)" }) : null]), comparer, el("div", { class: "lm-profil" }, [radarLnv(lr, autre), notes]),
        clubsCvf ? el("h3", { class: "fp-titre" }, ["Clubs en Tchéquie", el("small", { text: " selon la fédération tchèque" })]) : null, clubsCvf,
        el("h3", { class: "fp-titre" }, ["Capacités", el("small", { text: " de 1 à 20, parmi les joueurs du même poste de sa ligue" })]), capacites,
        el("h3", { class: "fp-titre", text: "Statistiques de la saison" }), s.s ? stats : el("p", { class: "lnv-intro", text: statsNonPubliees(l) ? "Statistiques non publiées : la fédération tchèque ne permet pas de les lire cette saison." : "Pas encore joué cette saison." }),
        opts.saisons ? el("h3", { class: "fp-titre" }, ["Toutes les saisons", el("small", { text: " avec la source de chaque ligne" })]) : tableSaisons ? el("h3", { class: "fp-titre", text: "Saisons précédentes" }) : null, opts.saisons || tableSaisons,
        tableRecherche ? el("h3", { class: "fp-titre" }, ["Saisons dans ses anciens clubs", el("small", { text: " trouvées par recherche, avec la source" })]) : null, tableRecherche,
        detailSource
      ].concat(opts.sections || [], [
        el("p", { class: "lnv-intro", text: "Source : " + champLnv(l) + " (" + (statsNonPubliees(l) ? "effectifs du site de la fédération tchèque" : SOURCES_STATS[s.source]) + "), reprise par l'appli du club" + (l.maj_le ? " (dernière mise à jour " + quand(new Date(l.maj_le)) + ")" : "") + ". Notes : rang du joueur parmi ceux du même poste de sa ligue, de 50 à 95 ; un taux n'est compté qu'à partir de 15 ballons. « — » : chiffre non publié par la ligue." })
      ]))
    ]);
    teteFixe(boite);
    return el("div", { class: "lm-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), boite]);
  }

  function vueBaseLnv(a, suivis) {
    chargerBaseLnv(false);
    if (!baseLnv.joueurs) return el("div", { class: "lnv-vide" }, [el("p", { text: baseLnv.erreur || (baseLnv.enCours ? "Chargement des championnats…" : "Championnats indisponibles.") }),
      baseLnv.erreur ? el("button", { type: "button", class: "btn-contour petit", text: "Réessayer", onclick: function () { chargerBaseLnv(true); } }) : null]);
    var q = sansAccent(S.chercheLnv || ""), poste = S.posteLnv || "", equipe = S.equipeLnv || "", tri = S.triLnv || "note";
    // Filtres (6 décembre 2026) : championnat (si l'appli du club en donne plusieurs), nationalité, âge
    var champ = S.champLnv || "", nat = S.natLnv ? natCle(S.natLnv) : "", ages = S.ageLnv || "";
    var champDe = champLnv;
    var champs = {}, nats = {};
    baseLnv.joueurs.forEach(function (l) { champs[champDe(l)] = 1; if (l.nationalite) nats[l.nationalite] = (nats[l.nationalite] || 0) + 1; });
    var tranche = S.trancheLnv || "";
    var dansTranche = function (l) { return dansTrancheNote(tranche, noteLnv(l)); };
    var dansChamp = function (l) {
      if (!champ) return true;
      if (champ.indexOf("pays:") === 0) return !!(l.ligue && LIGUES[l.ligue] && LIGUES[l.ligue][0] === champ.slice(5));
      if (champ.indexOf("code:") === 0) return l.ligue === champ.slice(5);
      return champDe(l) === champ;
    };
    var dansAge = function (l) { return dansAgeChoisi(ages, ageLnv(l)); };
    var suiviDe = {};
    suivis.forEach(function (j) { var l = lnvDe(j); if (l) suiviDe[l.equipe + "-" + l.numero] = j; });
    var js = baseLnv.joueurs.filter(function (l) {
      return (!poste || posteIdLnv(l.poste) === poste) && (!equipe || String(l.equipe) === equipe)
        && dansChamp(l) && (!nat || natCle(l.nationalite) === nat) && dansAge(l) && dansTranche(l)
        && (!q || sansAccent([l.prenom, l.nom, equipeLnv(l), l.nationalite].join(" ")).indexOf(q) >= 0);
    });
    var cle = cleTriLnv(tri, a);
    // Les joueurs qui n'ont pas encore joué cette saison restent visibles, en fin de liste
    js.sort(function (x, y) { return aJoue(y) - aJoue(x) || cle(y) - cle(x) || nomLnv(x).localeCompare(nomLnv(y)); });

    var recherche = el("input", { type: "search", class: "rc-recherche", value: S.chercheLnv || "", placeholder: "Chercher un nom, un club, une nationalité", "aria-label": "Chercher dans la base LNV" });
    recherche.addEventListener("input", function () {
      S.chercheLnv = recherche.value; clearTimeout(S.minuterieJoueurs);
      S.minuterieJoueurs = setTimeout(function () { dessiner(); var r = app.querySelector(".lnv-barre .rc-recherche"); if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); } }, 200);
    });
    // Ligues regroupées par pays (copie des 10 championnats), sinon les championnats trouvés dans l'ancienne lecture
    var choixChamp = function () {
      var codes = {};
      baseLnv.joueurs.forEach(function (l) { if (l.ligue) codes[l.ligue] = (codes[l.ligue] || 0) + 1; });
      var sel;
      if (Object.keys(codes).length) {
        var pays = [];
        ORDRE_LIGUES.concat(Object.keys(codes).filter(function (c) { return ORDRE_LIGUES.indexOf(c) < 0; })).forEach(function (c) {
          if (!codes[c]) return; var py = (LIGUES[c] || [c])[0]; if (pays.indexOf(py) < 0) pays.push(py);
        });
        sel = el("select", { class: "rc-tri", "aria-label": "Pays et ligue" }, [el("option", { value: "", text: "Toutes les ligues" })].concat(pays.map(function (py) {
          var leurs = ORDRE_LIGUES.concat(Object.keys(codes)).filter(function (c, i, t) { return t.indexOf(c) === i && codes[c] && (LIGUES[c] || [c])[0] === py; });
          return el("optgroup", { label: py }, [el("option", { value: "pays:" + py, selected: champ === "pays:" + py, text: py + " (toutes ligues)" })].concat(leurs.map(function (c) {
            return el("option", { value: "code:" + c, selected: champ === "code:" + c, text: nomLigue(c) + " (" + codes[c] + ")" });
          })));
        })));
      } else {
        if (Object.keys(champs).length < 2) return null;
        sel = el("select", { class: "rc-tri", "aria-label": "Championnat" }, [["", "Tous les championnats"]].concat(Object.keys(champs).sort().map(function (c) { return [c, c]; }))
          .map(function (x) { return el("option", { value: x[0], selected: champ === x[0], text: x[1] }); }));
      }
      sel.addEventListener("change", function () { S.champLnv = sel.value; S.equipeLnv = ""; dessiner(); });
      return sel;
    };
    var clubsVus = {};
    baseLnv.joueurs.forEach(function (l) { if (dansChamp(l)) clubsVus[l.equipe] = 1; });
    var barre = barreJoueurs({
      k: { poste: "posteLnv", club: "equipeLnv", nat: "natLnv", age: "ageLnv", tranche: "trancheLnv", tri: "triLnv" },
      recherche: recherche, choixChamp: choixChamp(),
      clubs: Object.keys(clubsVus).map(function (id) { return baseLnv.equipes[id] || { id: id, nom: (baseLnv.joueurs.filter(function (l) { return String(l.equipe) === id; })[0] || {}).club || id }; })
        .sort(function (x, y) { return String(x.nom).localeCompare(String(y.nom)); }).map(function (e) { return [String(e.id), e.nom]; }),
      nats: optionsNats(nats, true),
      tris: trisLnv(), defautTri: "note", change: function () { dessiner(); }
    });
    var suivre = function (l) {
      var donnees = { lnv: { equipe: l.equipe, numero: l.numero }, equipe: equipeLnv(l), division: champLnv(l), source: "Base LNV" };
      if (l.nationalite) donnees.nationalite = l.nationalite;
      if (ageLnv(l)) donnees.age = ageLnv(l);
      if (S.filtreSuiviJ && S.filtreSuiviJ !== "personne") donnees.suivi_par = S.filtreSuiviJ;
      var mots = nomLnv(l).split(" ");
      insererJoueur({ activite_id: a.id, prenom: l.prenom || null, nom: mots.slice(1).join(" ") || l.nom, poste: posteIdLnv(l.poste), statut: "repere", donnees: donnees }, function (res) { S.joueurs.push(res.data); S.joueurOuvert = res.data.id; S.ongletJoueur = "fiche"; dessiner(); signaler("Ajouté à tes joueurs suivis"); });
    };
    // Classement (6 décembre 2026) : rang d'après la note LNV, dans toute la division ou au poste choisi (la recherche et le club n'y changent rien)
    var rangDe = {};
    // Rang calculé dans le championnat du joueur (on ne compare pas une note de Ligue B à une note de Bundesliga)
    var parChamp = {};
    // d'après la note de la fiche (7 décembre 2026)
    baseLnv.joueurs.filter(function (l) { return noteLnv(l) && (!poste || posteIdLnv(l.poste) === poste); })
      .forEach(function (l) { var kc = champLnv(l) + "|" + profilIdLnv(l); (parChamp[kc] = parChamp[kc] || []).push(l); });
    Object.keys(parChamp).forEach(function (c) {
      parChamp[c].sort(function (x, y) { return noteLnv(y) - noteLnv(x); }).forEach(function (l, i, t) {
        rangDe[l.equipe + "-" + l.numero] = i > 0 && noteLnv(t[i - 1]) === noteLnv(l) ? rangDe[t[i - 1].equipe + "-" + t[i - 1].numero] : i + 1;
      });
    });
    var nbVus = S.nbLnv || 300;
    var lignes = js.slice(0, nbVus).map(function (l) {
      var rg = rangDe[l.equipe + "-" + l.numero];
      var c = chiffresLnv(l), deja = suiviDe[l.equipe + "-" + l.numero], p = POSTES.filter(function (x) { return x.id === posteIdLnv(l.poste); })[0];
      // Joueur déjà suivi : une seule fiche, celle de suivi (7 décembre 2026)
      var ouvrirL = function () { if (deja) { S.joueurOuvert = deja.id; S.ongletJoueur = "fiche"; } else S.lnvOuvert = l.equipe + "-" + l.numero; dessiner(); };
      return el("li", { class: "lnv-ligne", tabindex: "0", title: "Voir la fiche de " + nomLnv(l),
        onclick: function (ev) { if (ev.target.closest("button, a")) return; ouvrirL(); },
        onkeydown: function (ev) { if (ev.key === "Enter" && ev.target === ev.currentTarget) ouvrirL(); } }, [
        el("span", { class: "lnv-rang" + (rg && rg <= 3 ? " podium r" + rg : ""), title: rg ? "Rang au poste dans sa ligue, d'après la note" : "Pas classé : pas assez de jeu", text: rg ? String(rg) : "—" }),
        (deja && (deja.donnees || {}).photo) || l.photo ? el("img", { class: "lnv-photo", src: (deja && (deja.donnees || {}).photo) || l.photo, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : el("span", { class: "rc-avatar", style: "--p:" + (p ? p.c : "#9a968f"), text: (l.prenom || "?").charAt(0) + (l.nom || "").charAt(0) }),
        el("span", { class: "part-nom" }, [el("b", { text: nomLnv(l) }), el("small", { text: [ageLnv(l) ? ageLnv(l) + " ans" : null, natTexte(l.nationalite), equipeLnv(l),
          champ && champ.indexOf("code:") === 0 ? null : (l.ligue ? nomLigue(l.ligue) : null), aJoue(l) ? null : statsNonPubliees(l) ? "statistiques non publiées" : "pas encore joué cette saison"].filter(Boolean).join(" · ") })]),
        el("span", { class: "rc-col-poste" }, [p ? el("span", { class: "rc-poste", style: "--p:" + p.c, text: p.nom }) : el("span", { class: "rc-poste vide", text: l.poste || "?" })]),
        el("span", { class: "lnv-n", title: c.m == null ? "Sets joués (matchs non publiés)" : "Matchs" }, [el("em", { text: c.m == null ? "S " : "M " }), String(c.m == null ? c.s : c.m)]),
        el("span", { class: "lnv-n lnv-pts", title: "Points" }, [el("em", { text: "Pts " }), c.pts == null ? "—" : String(Math.round(c.pts))]),
        el("span", { class: "lnv-n", title: "Attaque gagnante" }, [el("em", { text: "Att " }), c.att == null ? "—" : c.att + "%"]),
        profilIdLnv(l) === "libero" || (c.rec == null && c.dig != null) ? el("span", { class: "lnv-n", title: "Défenses par set" }, [el("em", { text: "Déf " }), c.dig != null && c.s ? (Math.round(c.dig / c.s * 10) / 10).toLocaleString("fr-FR") : c.rec == null ? "—" : c.rec + "%"])
          : el("span", { class: "lnv-n", title: "Réception positive" }, [el("em", { text: "Réc " }), c.rec == null ? "—" : c.rec + "%"]),
        profilIdLnv(l) === "passeur" && c.ast != null ? el("span", { class: "lnv-n", title: "Passes décisives par set" }, [el("em", { text: "Pas " }), c.s ? (Math.round(c.ast / c.s * 10) / 10).toLocaleString("fr-FR") : "—"])
          : el("span", { class: "lnv-n", title: "Aces / contres" }, [el("em", { text: "A/C " }), (c.ace == null ? "—" : String(c.ace)) + "/" + (c.blk == null ? "—" : String(Math.round(c.blk)))]),
        el("span", { class: "lnv-note", title: "Note générale (50 à 95), comparée aux joueurs de sa ligue : la même que sur sa fiche", text: noteLnv(l) ? String(noteLnv(l)) : "—" }),
        el("span", { class: "lnv-valeur", title: VALEUR_ESTIMEE ? "Valeur estimée (€ net par mois) d'après la note et la grille du club" : null, text: valeurLnv(l, a) ? "≈ " + fmtN.format(valeurLnv(l, a)) + " €" : VALEUR_ESTIMEE ? "—" : "" }),
        el("span", { class: "lnv-actions" }, [lienVB(nomLnv(l), liensVB["a:" + l.id]),
          deja ? el("button", { type: "button", class: "btn-contour petit lnv-suivi", text: "Ouvrir la fiche", onclick: function () { S.joueurOuvert = deja.id; S.ongletJoueur = "fiche"; dessiner(); } })
            : el("button", { type: "button", class: "btn-plein petit", text: "+ Suivre", onclick: function () { suivre(l); } })])
      ]);
    });
    chargerLiensVB(js.slice(0, nbVus).map(function (l) { return l.id; }), []);
    return el("div", { class: "lnv" }, [
      el("p", { class: "lnv-intro", text: "Classement d'après la note, calculée dans le cockpit sur toutes les statistiques publiées de la saison, avec des caractéristiques propres à chaque poste (libéro : réception positive, réception parfaite, sûreté, volume, défense ; passeur : distribution, service, contre… ; poids selon le poste). Le rang est donné dans le championnat du joueur" + (poste ? ", au poste" : "") + ". " + Object.keys(champs).length + " championnat" + (Object.keys(champs).length > 1 ? "s" : "") + " (" + Object.keys(champs).sort().join(", ") + ") : " + Object.keys(baseLnv.joueurs.reduce(function (o, l) { o[l.equipe] = 1; return o; }, {})).length + " clubs, " + baseLnv.joueurs.length + " joueurs), repris de l'appli du club (France deux fois par jour, ligues étrangères le lundi). « Suivre » ajoute le joueur à ta liste ; ses statistiques restent à jour dans sa fiche." + " " + fmtN.format(js.length) + " joueurs pour ces filtres." }),
      (function () {
        if (!VALEUR_ESTIMEE) return null;
        var g = grilleValeur(a);
        var mini = el("input", { type: "number", step: "50", min: "0", value: String(g.min), "aria-label": "Valeur pour une note de 50" });
        var maxi = el("input", { type: "number", step: "50", min: "0", value: String(g.max), "aria-label": "Valeur pour une note de 95" });
        var f = el("form", { class: "lnv-grille-valeur" }, [el("span", { text: "Valeur estimée (€ net / mois) : " }), mini, el("span", { text: " pour une note de 50, " }), maxi,
          el("span", { text: " pour 95." }), el("button", { type: "submit", class: "btn-contour petit", text: "Enregistrer" }),
          g.reglee ? null : el("em", { text: "Grille par défaut, à régler avec vos vrais salaires." })]);
        f.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var r = Object.assign({}, reglages(a), { grille_valeur: { min: +mini.value || 0, max: +maxi.value || 0 } });
          if (!(r.grille_valeur.max > r.grille_valeur.min)) { signaler("La valeur pour 95 doit être plus haute que pour 50"); return; }
          a.reglages = r; db.from("activites").update({ reglages: r }).eq("id", a.id).then(verifier).then(function () { signaler("Grille de valeur enregistrée"); dessiner(); });
        });
        return f;
      })(),
      barre,
      el("ul", { class: "liste-part lnv-liste" }, lignes.length ? [enteteLnv(tri, function (t) { S.triLnv = t; S.nbLnv = 0; dessiner(); })].concat(lignes) : [el("li", { class: "vide", text: "Aucun joueur pour cette recherche." })]),
      js.length > nbVus ? el("div", { class: "lnv-plus" }, [el("span", { text: fmtN.format(nbVus) + " joueurs affichés sur " + fmtN.format(js.length) }),
        el("button", { type: "button", class: "btn-contour petit", text: "Voir " + Math.min(300, js.length - nbVus) + " de plus", onclick: function () { S.nbLnv = nbVus + 300; dessiner(); } }),
        el("button", { type: "button", class: "btn-contour petit", text: "Tout afficher", onclick: function () { S.nbLnv = js.length; dessiner(); } })]) : null,
      (function () {
        var l = S.lnvOuvert && baseLnv.joueurs.filter(function (x) { return x.equipe + "-" + x.numero === S.lnvOuvert; })[0];
        return l ? modaleLnv(a, l, suiviDe[S.lnvOuvert], suivre) : null;
      })()
    ]);
  }

  // Nationalité avec drapeau (7 décembre 2026). Les sources mélangent codes ISO (FRA, DEU), codes olympiques (GER, NED, IRI)
  // et texte libre (« Française ») : tout est ramené à un pays (code ISO à 2 lettres + nom en français).
  var PAYS_ISO2 = { FRA: "FR|France", ITA: "IT|Italie", POL: "PL|Pologne", ESP: "ES|Espagne", PRT: "PT|Portugal", POR: "PT|Portugal",
    BEL: "BE|Belgique", DEU: "DE|Allemagne", GER: "DE|Allemagne", DDR: "DE|Allemagne", CHE: "CH|Suisse", SUI: "CH|Suisse", TUR: "TR|Turquie",
    GRC: "GR|Grèce", GRE: "GR|Grèce", NLD: "NL|Pays-Bas", NED: "NL|Pays-Bas", CZE: "CZ|Tchéquie", CSK: "CZ|Tchécoslovaquie", AUT: "AT|Autriche",
    SVN: "SI|Slovénie", SLO: "SI|Slovénie", SRB: "RS|Serbie", RUS: "RU|Russie", SUN: "RU|URSS", UKR: "UA|Ukraine", BRA: "BR|Brésil",
    USA: "US|États-Unis", HRV: "HR|Croatie", CRO: "HR|Croatie", BGR: "BG|Bulgarie", BUL: "BG|Bulgarie", ARG: "AR|Argentine", JPN: "JP|Japon",
    CHN: "CN|Chine", IRN: "IR|Iran", IRI: "IR|Iran", CAN: "CA|Canada", CUB: "CU|Cuba", SWE: "SE|Suède", ROU: "RO|Roumanie", KOR: "KR|Corée du Sud",
    PRK: "KP|Corée du Nord", PER: "PE|Pérou", MNE: "ME|Monténégro", FIN: "FI|Finlande", DZA: "DZ|Algérie", ALG: "DZ|Algérie", HUN: "HU|Hongrie",
    ISR: "IL|Israël", LVA: "LV|Lettonie", LAT: "LV|Lettonie", AUS: "AU|Australie", NGA: "NG|Nigeria", NGR: "NG|Nigeria", THA: "TH|Thaïlande",
    SVK: "SK|Slovaquie", RWA: "RW|Rwanda", PRI: "PR|Porto Rico", PUR: "PR|Porto Rico", CMR: "CM|Cameroun", KAZ: "KZ|Kazakhstan",
    DOM: "DO|République dominicaine", MEX: "MX|Mexique", KEN: "KE|Kenya", GBR: "GB|Royaume-Uni", NOR: "NO|Norvège", EST: "EE|Estonie",
    TUN: "TN|Tunisie", BLR: "BY|Biélorussie", COL: "CO|Colombie", PHL: "PH|Philippines", PHI: "PH|Philippines", VNM: "VN|Viêt Nam",
    VIE: "VN|Viêt Nam", AZE: "AZ|Azerbaïdjan", IDN: "ID|Indonésie", INA: "ID|Indonésie", IRQ: "IQ|Irak", MKD: "MK|Macédoine du Nord",
    EGY: "EG|Égypte", VEN: "VE|Venezuela", GMB: "GM|Gambie", GAM: "GM|Gambie", GEO: "GE|Géorgie", IRL: "IE|Irlande", BIH: "BA|Bosnie-Herzégovine",
    DEN: "DK|Danemark", DNK: "DK|Danemark", KOS: "XK|Kosovo", XKX: "XK|Kosovo", BAH: "BS|Bahamas", BHS: "BS|Bahamas", MLI: "ML|Mali",
    ALB: "AL|Albanie", LUX: "LU|Luxembourg", MAR: "MA|Maroc", SEN: "SN|Sénégal", CIV: "CI|Côte d'Ivoire", CHI: "CL|Chili",
    CHL: "CL|Chili", URU: "UY|Uruguay", URY: "UY|Uruguay", ISL: "IS|Islande", LTU: "LT|Lituanie", MDA: "MD|Moldavie", CYP: "CY|Chypre",
    QAT: "QA|Qatar", IND: "IN|Inde", PAK: "PK|Pakistan", NZL: "NZ|Nouvelle-Zélande", RSA: "ZA|Afrique du Sud", ZAF: "ZA|Afrique du Sud",
    MRI: "MU|Maurice", MUS: "MU|Maurice", HAI: "HT|Haïti", HTI: "HT|Haïti", GUA: "GT|Guatemala", ECU: "EC|Équateur", COD: "CD|RD Congo",
    CGO: "CG|Congo", COG: "CG|Congo", GAB: "GA|Gabon", MAD: "MG|Madagascar", MDG: "MG|Madagascar", TPE: "TW|Taïwan", TWN: "TW|Taïwan",
    MGL: "MN|Mongolie", MNG: "MN|Mongolie", UZB: "UZ|Ouzbékistan", ARM: "AM|Arménie", LBN: "LB|Liban", LIB: "LB|Liban", JOR: "JO|Jordanie",
    KSA: "SA|Arabie saoudite", SAU: "SA|Arabie saoudite", ANT: "AG|Antigua-et-Barbuda", ESA: "SV|Salvador", AND: "AD|Andorre", ANG: "AO|Angola", AGO: "AO|Angola", CPV: "CV|Cap-Vert", LCA: "LC|Sainte-Lucie", ROM: "RO|Roumanie", TRI: "TT|Trinité-et-Tobago", TTO: "TT|Trinité-et-Tobago", ZIM: "ZW|Zimbabwe", ZWE: "ZW|Zimbabwe" };
  var NATIONALITES = { francais: "FRA", italien: "ITA", polonais: "POL", espagnol: "ESP", portugais: "PRT", belge: "BEL", allemand: "DEU",
    suisse: "CHE", turc: "TUR", grec: "GRC", neerlandais: "NLD", hollandais: "NLD", tcheque: "CZE", autrichien: "AUT", slovene: "SVN",
    serbe: "SRB", russe: "RUS", ukrainien: "UKR", bresilien: "BRA", americain: "USA", croate: "HRV", bulgare: "BGR", argentin: "ARG",
    japonais: "JPN", chinois: "CHN", iranien: "IRN", canadien: "CAN", cubain: "CUB", suedois: "SWE", roumain: "ROU", finlandais: "FIN",
    algerien: "DZA", hongrois: "HUN", letton: "LVA", australien: "AUS", slovaque: "SVK", camerounais: "CMR", mexicain: "MEX", britannique: "GBR",
    anglais: "GBR", norvegien: "NOR", estonien: "EST", tunisien: "TUN", bielorusse: "BLR", colombien: "COL", egyptien: "EGY", venezuelien: "VEN",
    irlandais: "IRL", danois: "DNK", albanais: "ALB", marocain: "MAR", senegalais: "SEN", ivoirien: "CIV", chilien: "CHL", uruguayen: "URY",
    lituanien: "LTU", montenegrin: "MNE", bosnien: "BIH", macedonien: "MKD", kosovar: "XKX", luxembourgeois: "LUX", islandais: "ISL",
    peruvien: "PER", portoricain: "PRI", dominicain: "DOM", georgien: "GEO", kazakh: "KAZ", nigerian: "NGA", kenyan: "KEN", malien: "MLI" };
  // Une valeur -> { nom, iso2, code } ou null. Plusieurs nationalités (« FRA/ITA », « Française, Italienne ») : la première sert au drapeau.
  function paysDe(v) {
    if (!v) return null;
    var t = String(v).trim(), brut = t.split(/\s*[\/,;+]\s*|\s+et\s+/)[0];
    var code = brut.toUpperCase();
    if (!PAYS_ISO2[code]) {
      var mot = sansAccent(brut).toLowerCase().replace(/[^a-z]/g, "").replace(/(e|es|s)$/, "").replace(/(ienn|ienne)$/, "ien");
      code = NATIONALITES[mot] || NATIONALITES[mot.replace(/e$/, "")] || null;
      if (!code) for (var k in PAYS_ISO2) { var x = PAYS_ISO2[k].split("|"); if (x[1] && sansAccent(x[1]).toLowerCase() === sansAccent(brut).toLowerCase()) { code = k; break; } }
    }
    var p = code && PAYS_ISO2[code] ? PAYS_ISO2[code].split("|") : null;
    return p ? { iso2: p[0], nom: p[1], code: code, texte: t } : { iso2: null, nom: t, code: null, texte: t };
  }
  // Un pays = une seule entrée dans les filtres (8 décembre 2026) : GER et DEU, NED et NLD… donnent la même clé (code à 2 lettres).
  var ISO2_CONNUS = Object.keys(PAYS_ISO2).reduce(function (o, k) { o[PAYS_ISO2[k].split("|")[0]] = 1; return o; }, {});
  function natCle(v) { if (/^[A-Z]{2}$/.test(v || "") && ISO2_CONNUS[v]) return v; var p = paysDe(v); return p ? (p.iso2 || sansAccent(p.nom).toLowerCase()) : ""; }
  function nomNat(cle) { for (var k in PAYS_ISO2) { var x = PAYS_ISO2[k].split("|"); if (x[0] === cle) return x[1]; } return cle; }
  // Toutes les écritures connues d'un pays, pour la lecture en base (nationalite in (...)).
  function codesNat(cle) {
    var l = Object.keys(PAYS_ISO2).filter(function (k) { return PAYS_ISO2[k].split("|")[0] === cle; });
    return l.length ? l : [cle];
  }
  // Liste d'options [clé, libellé] sans doublon, à partir de valeurs brutes ({ valeur: nombre } ; nombre 0 = sans compte).
  function optionsNats(comptes, avecNombre) {
    var g = {};
    Object.keys(comptes).forEach(function (v) { var c = natCle(v); if (!c) return; if (!g[c]) g[c] = { n: 0, nom: paysDe(v).iso2 ? nomNat(c) : paysDe(v).nom }; g[c].n += comptes[v] || 0; });
    return Object.keys(g).sort(function (x, y) { return avecNombre ? (g[y].n - g[x].n || g[x].nom.localeCompare(g[y].nom)) : g[x].nom.localeCompare(g[y].nom); })
      .map(function (c) { return [c, g[c].nom + (avecNombre ? " (" + g[c].n + ")" : "")]; });
  }
  // Drapeau en caractères Unicode (lettres régionales) : aucune image à charger.
  function drapeauDe(v) {
    var p = paysDe(v);
    if (!p || !p.iso2 || !/^[A-Z]{2}$/.test(p.iso2)) return "";
    return String.fromCodePoint(0x1F1E6 + p.iso2.charCodeAt(0) - 65, 0x1F1E6 + p.iso2.charCodeAt(1) - 65);
  }
  // Texte court pour les lignes de liste : « 🇫🇷 France ».
  function natTexte(v) { var p = paysDe(v); if (!p) return null; var f = drapeauDe(v); return (f ? f + " " : "") + p.nom; }
  // Pastille pour les fiches.
  function natPuce(v, cls) {
    var p = paysDe(v); if (!p) return null;
    var f = drapeauDe(v);
    return el("span", { class: (cls || "panneau-montant") + " nat-puce", title: "Nationalité : " + p.nom + (p.code && p.code !== p.texte ? "" : "") }, [
      f ? el("span", { class: "drapeau", text: f, "aria-hidden": "true" }) : null, el("span", { text: p.nom })]);
  }

  // Haut de fiche (photo, nom, poste, note) gardé en haut quand on fait défiler la fiche, en plus petit (7 décembre 2026).
  // 8 décembre 2026 : le grand haut défile normalement ; une petite barre séparée (photo, nom, note) apparaît par-dessus
  // une fois qu'il est passé. Rien ne change de taille pendant le défilement : plus de saut ni de clignement sur iPhone.
  function teteFixe(boite) {
    var tete = boite.querySelector(".lm-tete");
    if (!tete) return;
    var photo = tete.querySelector(".lm-photo"), h2 = tete.querySelector(".lm-id h2"), note = tete.querySelector(".lm-note b"),
      fermerBtn = tete.querySelector(".lm-fermer");
    var mini = el("div", { class: "lm-mini" }, [el("div", { class: "lm-mini-barre", style: tete.getAttribute("style") || "" }, [
      photo ? photo.cloneNode(true) : null,
      el("strong", { text: h2 ? h2.textContent : "" }),
      note ? el("b", { class: "lm-mini-note", text: note.textContent }) : null,
      fermerBtn ? el("button", { type: "button", class: "btn-icone fermer-panneau", "aria-label": "Fermer", onclick: function () { fermerBtn.click(); } }, [el("span", { text: "×" })]) : null
    ])]);
    boite.insertBefore(mini, boite.firstChild);
    var maj = function () {
      var y = boite.scrollTop, seuil = Math.max(60, tete.offsetHeight - 50), r = boite.classList.contains("lm-replie");
      if (!r && y > seuil) boite.classList.add("lm-replie"); else if (r && y <= seuil) boite.classList.remove("lm-replie");
    };
    boite.addEventListener("scroll", maj, { passive: true });
    requestAnimationFrame(maj);
  }
  // ---------- Base mondiale des joueurs (6 décembre 2026) ----------
  // Base unifiée (tables volley_*) remplie par la fonction serveur collecte-volley, seulement depuis des sources
  // autorisées : Wikidata (données ouvertes) et la LNV reprise par l'appli du club. Un joueur = une fiche, quelle que
  // soit la source ; chaque valeur garde sa source ; les écarts entre sources sont montrés, jamais masqués.
  var PAYS_NOMS = { FRA: "France", ITA: "Italie", POL: "Pologne", ESP: "Espagne", PRT: "Portugal", BEL: "Belgique", DEU: "Allemagne", CHE: "Suisse",
    TUR: "Turquie", GRC: "Grèce", NLD: "Pays-Bas", CZE: "Tchéquie", AUT: "Autriche", SVN: "Slovénie", SRB: "Serbie", RUS: "Russie", UKR: "Ukraine",
    BRA: "Brésil", USA: "États-Unis", GER: "Allemagne", NED: "Pays-Bas", SUI: "Suisse", POR: "Portugal", SLO: "Slovénie", CRO: "Croatie", BUL: "Bulgarie", GRE: "Grèce", ARG: "Argentine", JPN: "Japon", CHN: "Chine", IRN: "Iran", CAN: "Canada", BGR: "Bulgarie", HRV: "Croatie", CUB: "Cuba" };
  var CHAMPS_FAITS = [["naissance", "Naissance"], ["annee", "Année de naissance"], ["genre", "Genre"], ["nationalite", "Nationalité"], ["taille", "Taille"],
    ["poste", "Poste"], ["main", "Main"], ["club", "Club actuel"], ["photo", "Photo"]];
  var monde = { sources: null, liste: null, total: 0, enCours: false, cle: "", manque: false, erreur: null, fiche: null, ficheId: null };
  function chargerSourcesMonde(force) {
    if (monde.manque || (monde.sources && !force)) return;
    db.from("sources_joueurs").select("*").order("priorite", { ascending: false }).then(function (r) {
      if (r.error) { monde.manque = /does not exist|schema cache|relation/i.test(r.error.message || ""); monde.erreur = monde.manque ? null : r.error.message; }
      else monde.sources = r.data || [];
      if (S.rubrique === "recrutement" && !enSaisie()) dessiner();
    });
  }
  function cleMonde() { return JSON.stringify([S.chercheMonde || "", S.posteMonde || "", S.natMonde || "", S.ageMonde || "", S.triMonde || "taille", S.pageMonde || 0, S.clubMonde || "", S.champMonde || ""]); }
  // Championnat choisi (même liste que la vue Championnats : pays, puis ligue) -> clubs de ce championnat
  // dans les championnats lus ; la base mondiale garde le club actuel de chaque joueur.
  function clubsDuChamp(champ) {
    if (!champ || !baseLnv.joueurs) return null;
    var vus = {};
    baseLnv.joueurs.forEach(function (l) {
      var ok = champ.indexOf("pays:") === 0 ? !!(l.ligue && LIGUES[l.ligue] && LIGUES[l.ligue][0] === champ.slice(5))
        : champ.indexOf("code:") === 0 ? l.ligue === champ.slice(5) : champLnv(l) === champ;
      if (ok && l.club) vus[l.club] = 1;
    });
    return Object.keys(vus);
  }
  // Liste des championnats, regroupés par pays, comme dans la vue Championnats
  function choixChampionnat(valeur, changer) {
    if (!baseLnv.joueurs) return null;
    var codes = {};
    baseLnv.joueurs.forEach(function (l) { if (l.ligue) codes[l.ligue] = (codes[l.ligue] || 0) + 1; });
    if (!Object.keys(codes).length) return null;
    var pays = [];
    ORDRE_LIGUES.concat(Object.keys(codes).filter(function (c) { return ORDRE_LIGUES.indexOf(c) < 0; })).forEach(function (c) {
      if (!codes[c]) return; var py = (LIGUES[c] || [c])[0]; if (pays.indexOf(py) < 0) pays.push(py);
    });
    var sel = el("select", { class: "rc-tri", "aria-label": "Pays et ligue" }, [el("option", { value: "", text: "Toutes les ligues" })].concat(pays.map(function (py) {
      var leurs = ORDRE_LIGUES.concat(Object.keys(codes)).filter(function (c, i, t) { return t.indexOf(c) === i && codes[c] && (LIGUES[c] || [c])[0] === py; });
      return el("optgroup", { label: py }, [el("option", { value: "pays:" + py, selected: valeur === "pays:" + py, text: py + " (toutes ligues)" })].concat(leurs.map(function (c) {
        return el("option", { value: "code:" + c, selected: valeur === "code:" + c, text: nomLigue(c) + " (" + codes[c] + ")" });
      })));
    })));
    sel.addEventListener("change", function () { changer(sel.value); });
    return sel;
  }
  function chargerMonde() {
    var cle = cleMonde();
    if (monde.manque || monde.enCours || monde.cle === cle) return;
    if (S.champMonde && !baseLnv.joueurs) { chargerBaseLnv(false); return; }   // les clubs du championnat viennent des championnats lus
    monde.enCours = true; monde.cle = cle;
    var q = db.from("volley_personnes").select("id, prenom, nom, naissance, annee, genre, nationalite, taille, poste, main, photo, club, a_verifier", { count: "exact" });
    var mots = sansAccent(S.chercheMonde || "");
    if (mots) mots.split(" ").forEach(function (m) { if (m) q = q.like("cle", "%" + m + "%"); });
    q = q.eq("genre", "M");   // hommes seulement (choix d'Antonin, 6 décembre 2026)
    if (S.posteMonde) q = q.eq("poste", S.posteMonde);
    if (S.natMonde) q = q.in("nationalite", codesNat(natCle(S.natMonde)));
    var an = new Date().getFullYear();
    if (S.ageMonde === "-23") q = q.gte("annee", an - 23); else if (S.ageMonde === "24-29") q = q.gte("annee", an - 29).lte("annee", an - 24); else if (S.ageMonde === "30+") q = q.lte("annee", an - 30);
    var clubs = S.clubMonde ? [S.clubMonde] : clubsDuChamp(S.champMonde);
    if (clubs) q = q.in("club", clubs.length ? clubs : ["-"]);
    // En activité (choix d'Antonin, 6 décembre 2026) : un club actuel connu (LNV de la saison, ou club Wikidata commencé il y a
    // 2 ans au plus et sans date de fin) et pas né il y a plus de 42 ans.
    q = q.not("club", "is", null).or("annee.is.null,annee.gte." + (an - 42));
    var tri = S.triMonde || "taille";
    q = tri === "jeunes" || tri === "age" ? q.order("annee", { ascending: false, nullsFirst: false }) : tri === "nom" ? q.order("cle") : q.order("taille", { ascending: false, nullsFirst: false });
    q = q.order("id");   // à égalité, toujours le même ordre (le même que l'application Recrutement)
    var page = S.pageMonde || 0;
    q.range(page * 100, page * 100 + 99).then(function (r) {
      monde.enCours = false;
      if (r.error) { monde.manque = /does not exist|schema cache|relation/i.test(r.error.message || ""); monde.erreur = monde.manque ? null : r.error.message; }
      else { monde.liste = r.data || []; monde.total = r.count || 0; monde.erreur = null; }
      if (cle !== cleMonde()) { monde.cle = ""; chargerMonde(); return; }
      // Résultats arrivés pendant qu'on tape dans la recherche : on redessine quand même et on rend le curseur au champ
      // (avant, la liste ne changeait jamais tant que le champ avait le curseur).
      var actif = document.activeElement, dansRecherche = !!(actif && actif.closest && actif.closest(".mo-barre"));
      if (S.rubrique === "recrutement" && (!enSaisie() || (dansRecherche && !app.querySelector("form.fiche[data-modifiee]")))) {
        var pos = dansRecherche && actif.tagName === "INPUT" ? actif.selectionStart : null;
        dessiner();
        if (pos != null) { var r2 = app.querySelector(".mo-barre .rc-recherche"); if (r2) { r2.focus(); r2.setSelectionRange(pos, pos); } }
      }
    });
  }
  function chargerFicheMonde(id) {
    if (monde.ficheId === id) return;
    monde.ficheId = id; monde.fiche = null;
    Promise.all([
      db.from("volley_personnes").select("*").eq("id", id).single(),
      db.from("volley_faits").select("champ, source, valeur, vu_le").eq("personne_id", id),
      db.from("volley_identites").select("source, ref, url, nom_source, vu_le").eq("personne_id", id),
      db.from("volley_carrieres").select("*").eq("personne_id", id),
      db.from("volley_stats").select("competition, saison, match_ref, equipe, stats, source, maj_le").eq("personne_id", id).order("saison", { ascending: false }),
      db.from("volley_historique").select("champ, avant, apres, le").eq("personne_id", id).order("le", { ascending: false }).limit(30)
    ]).then(function (r) {
      if (monde.ficheId !== id) return;
      monde.fiche = { p: r[0].data, faits: r[1].data || [], ids: r[2].data || [], carrieres: r[3].data || [], stats: r[4].data || [], histo: r[5].data || [] };
      dessiner();
    });
  }
  function nomSource(id) { var s = (monde.sources || []).filter(function (x) { return x.id === id; })[0]; return s ? s.nom : id; }
  function valeurLisible(champ, v) {
    if (v == null || v === "") return "—";
    if (champ === "naissance") return lireJour(v).toLocaleDateString("fr-FR");
    if (champ === "taille") return v + " cm";
    if (champ === "poste") return ((POSTES.filter(function (p) { return p.id === v; })[0]) || { nom: v }).nom;
    if (champ === "main") return v === "gaucher" ? "Gaucher" : "Droitier";
    if (champ === "genre") return v === "F" ? "Femme" : "Homme";
    if (champ === "nationalite") return (PAYS_NOMS[v] ? PAYS_NOMS[v] + " (" + v + ")" : v);
    return String(v);
  }
  function agePersonne(p) { return p.naissance ? ageJoueur({ donnees: { naissance: p.naissance } }) : p.annee ? new Date().getFullYear() - p.annee : null; }

  // Joueur de la base mondiale retrouvé dans les championnats de l'appli du club (même prénom et nom, même année si connue) :
  // c'est là que sont ses notes et capacités.
  function lnvDePersonne(p) {
    if (!baseLnv.joueurs || !p.nom) return null;
    if (!baseLnv.parNom) {
      baseLnv.parNom = {};
      baseLnv.joueurs.forEach(function (l) { var k = sansAccent((l.prenom || "") + " " + (l.nom || "")); (baseLnv.parNom[k] = baseLnv.parNom[k] || []).push(l); });
    }
    var t = baseLnv.parNom[sansAccent((p.prenom || "") + " " + p.nom)] || [];
    if (p.annee) t = t.filter(function (l) { return !l.annee || Math.abs(l.annee - p.annee) <= 1; });
    return t.length === 1 ? t[0] : null;
  }
  // Barre de recherche commune aux vues Championnats et Base mondiale (7 décembre 2026, demande d'Antonin :
  // « la même barre de recherche avec notes, âges, etc. pour les deux »). o.k : noms des réglages dans S.
  var AGES_RC = [["", "Tous âges"], ["-23", "23 ans et moins"], ["24-29", "24 à 29 ans"], ["30+", "30 ans et plus"]];
  var TRANCHES_RC = [["", "Toutes notes"], ["85", "Note 85 et plus"], ["75", "Note 75 à 84"], ["65", "Note 65 à 74"], ["0", "Note sous 65"], ["aucune", "Pas encore de note"]];
  // Noms des colonnes au-dessus de la liste des championnats (8 décembre 2026, demande d'Antonin, comme l'application) :
  // un clic trie du meilleur au moins bon sur cette colonne (même tri que le menu « Tri »).
  function enteteLnv(tri, choisir) {
    var col = function (cle, lib, aide, cls) {
      return el("button", { type: "button", class: "lnv-col" + (cls ? " " + cls : "") + (tri === cle ? " actif" : ""), "aria-pressed": tri === cle ? "true" : "false",
        title: "Trier du meilleur au moins bon : " + aide, onclick: function () { choisir(cle); } }, [lib, el("i", { "aria-hidden": "true", text: "▼" })]);
    };
    var txt = function (lib, cls) { return el("span", { class: "lnv-col-txt" + (cls ? " " + cls : ""), text: lib || "" }); };
    return el("li", { class: "lnv-ligne lnv-entete", role: "toolbar", "aria-label": "Trier la liste" }, [
      col("note", "Rg", "rang (note générale)", "lnv-col-rang"), txt(""), txt("Joueur", "lnv-col-nom"), txt("Poste", "rc-col-poste"),
      col("sets", "M/S", "sets joués"), col("points", "Pts", "points"), col("attaque", "Att", "attaque %"), col("reception", "Réc", "réception %"),
      col("aces", "A/C", "aces"), col("note", "Note", "note générale", "lnv-col-note"),
      VALEUR_ESTIMEE ? col("valeur", "Valeur", "valeur estimée") : txt(""), txt("")
    ]);
  }
  function trisLnv() {
    return [["note", "Tri : note générale"]].concat(VALEUR_ESTIMEE ? [["valeur", "Tri : valeur"]] : []).concat([["points", "Tri : points"], ["sets", "Tri : sets"], ["pps", "Tri : points par set"], ["attaque", "Tri : attaque %"],
      ["reception", "Tri : réception %"], ["aces", "Tri : aces"], ["contres", "Tri : contres"], ["defense", "Tri : défenses"], ["passes", "Tri : passes décisives"], ["age", "Tri : plus jeunes"]])
      .concat(TOUS_AXES_LNV.map(function (x) { return ["n-" + x.cle, "Tri : note " + x.nom.toLowerCase()]; }));
  }
  function cleTriLnv(tri, a) {
    return { note: function (l) { return noteLnv(l) || 0; }, points: function (l) { return chiffresLnv(l).pts || 0; }, pps: function (l) { return chiffresLnv(l).pps || 0; },
      attaque: function (l) { return statsLnv(l).att >= 15 ? chiffresLnv(l).att : -1; }, reception: function (l) { return statsLnv(l).rec >= 15 && chiffresLnv(l).rec != null ? chiffresLnv(l).rec : -1; },
      aces: function (l) { return chiffresLnv(l).ace || 0; }, valeur: function (l) { return valeurLnv(l, a) || 0; }, contres: function (l) { return chiffresLnv(l).blk || 0; }, age: function (l) { return -(ageLnv(l) || 99); },
      defense: function (l) { return chiffresLnv(l).dig || 0; }, passes: function (l) { return chiffresLnv(l).ast || 0; },
      sets: function (l) { return chiffresLnv(l).s; } }[tri] || (function (k) { return function (l) { var v = (l.notes || {})[k]; return v == null ? -1 : v; }; })(String(tri).replace(/^n-/, ""));
  }
  function dansTrancheNote(tranche, g) {
    if (!tranche) return true;
    return tranche === "aucune" ? g == null : g != null && (tranche === "85" ? g >= 85 : tranche === "75" ? g >= 75 && g < 85 : tranche === "65" ? g >= 65 && g < 75 : g < 65);
  }
  function dansAgeChoisi(ages, g) {
    if (!ages) return true; if (!g) return false;
    return ages === "-23" ? g <= 23 : ages === "24-29" ? g >= 24 && g <= 29 : g >= 30;
  }
  function barreJoueurs(o) {
    var k = o.k, poste = S[k.poste] || "";
    var choix = function (cle, liste, aria, defaut) {
      var v = S[cle] || defaut || "";
      var sel = el("select", { class: "rc-tri", "aria-label": aria }, liste.map(function (x) { return el("option", { value: x[0], selected: v === x[0], text: x[1] }); }));
      sel.addEventListener("change", function () { S[cle] = sel.value; o.change(); });
      return sel;
    };
    return el("div", { class: "barre-partenaires rc-barre lnv-barre" + (o.classe ? " " + o.classe : "") }, [
      el("div", { class: "groupe-choix" }, [["", "Tous les postes"]].concat(POSTES.map(function (p) { return [p.id, p.nom]; })).map(function (x) {
        return el("button", { type: "button", class: "puce-choix" + (poste === x[0] ? " actif" : ""), "aria-pressed": poste === x[0] ? "true" : "false", text: x[1], onclick: function () { S[k.poste] = x[0]; o.change(); } });
      })),
      o.recherche,
      o.choixChamp,
      choix(k.club, [["", "Tous les clubs"]].concat(o.clubs), "Club"),
      choix(k.nat, [["", "Toutes nationalités"]].concat(o.nats), "Nationalité"),
      choix(k.age, AGES_RC, "Âge"),
      choix(k.tranche, TRANCHES_RC, "Note"),
      choix(k.tri, o.tris, "Trier par", o.defautTri)
    ]);
  }

  // Base mondiale : les tris par note ou statistique et le filtre « Note » ne portent que sur les joueurs des championnats lus
  // (les seuls notés). On lit alors une fois tous les joueurs de la base mondiale de ces clubs, puis tri et filtres sur l'appareil.
  var mondeLigues = { liste: null, enCours: false, erreur: null };
  var TRIS_SERVEUR_MONDE = ["taille", "nom", "age", "jeunes"];
  function modeNoteMonde() { return !!S.trancheMonde || TRIS_SERVEUR_MONDE.indexOf(S.triMonde || "taille") < 0; }
  function chargerMondeLigues() {
    if (mondeLigues.liste || mondeLigues.enCours || !baseLnv.joueurs) return;
    mondeLigues.enCours = true;
    var clubs = Object.keys(baseLnv.joueurs.reduce(function (o, l) { if (l.club) o[l.club] = 1; return o; }, {}));
    var paquets = []; for (var i = 0; i < clubs.length; i += 40) paquets.push(clubs.slice(i, i + 40));
    var lire = function (cl, n, acc) {
      return db.from("volley_personnes").select("id, prenom, nom, naissance, annee, genre, nationalite, taille, poste, main, photo, club, a_verifier")
        .eq("genre", "M").in("club", cl).order("id").range(n * 1000, n * 1000 + 999).then(function (r) {
          if (r.error) throw r.error; acc = acc.concat(r.data || []); return (r.data || []).length === 1000 ? lire(cl, n + 1, acc) : acc;
        });
    };
    Promise.all(paquets.map(function (cl) { return lire(cl, 0, []); })).then(function (t) {
      mondeLigues.liste = [].concat.apply([], t); mondeLigues.enCours = false; mondeLigues.erreur = null;
      if (S.rubrique === "recrutement" && !enSaisie()) dessiner();
    }, function (e) { mondeLigues.enCours = false; mondeLigues.erreur = e.message || String(e); dessiner(); });
  }
  function listeMondeNotes(a) {
    chargerMondeLigues();
    if (!mondeLigues.liste) return null;
    var an = new Date().getFullYear(), mots = sansAccent(S.chercheMonde || "").split(" ").filter(Boolean);
    var clubs = S.clubMonde ? [S.clubMonde] : clubsDuChamp(S.champMonde), dans = clubs ? clubs.reduce(function (o, c) { o[c] = 1; return o; }, {}) : null;
    var tri = S.triMonde || "taille", cle = cleTriLnv(tri === "jeunes" ? "age" : tri, a);
    var t = mondeLigues.liste.filter(function (p) {
      if (S.posteMonde && p.poste !== S.posteMonde) return false;
      if (S.natMonde && natCle(p.nationalite) !== natCle(S.natMonde)) return false;
      if (dans && !dans[p.club]) return false;
      if (p.annee && p.annee < an - 42) return false;
      if (!dansAgeChoisi(S.ageMonde || "", agePersonne(p))) return false;
      if (mots.length) { var c = sansAccent((p.prenom || "") + " " + (p.nom || "")); if (mots.some(function (m) { return c.indexOf(m) < 0; })) return false; }
      var lc = lnvDePersonne(p); p._lc = lc;
      return dansTrancheNote(S.trancheMonde || "", lc && aJoue(lc) ? noteLnv(lc) : null);
    });
    var val = function (p) { return p._lc && aJoue(p._lc) ? (tri === "note" ? noteLnv(p._lc) || 0 : cle(p._lc)) : -Infinity; };   // même note que celle affichée
    t.sort(function (x, y) { return val(y) - val(x) || String(x.nom || "").localeCompare(String(y.nom || "")); });
    return t;
  }
  // Note de la fiche partout (7 décembre 2026, demande d'Antonin : cockpit et application identiques) : la note générale
  // tient compte des qualités notées (recherche, fiche de suivi), comme sur la fiche ; listes, tris, filtres et rangs aussi.
  // Mémoire : la clé (suivis, leurs notes, recherche) n'est recalculée qu'une fois par passage ; les notes sont gardées tant
  // qu'elle ne change pas.
  var cacheSuivisLnv = { cle: "", par: {} }, memoNotesLnv = new Map(), cleLnvVerifiee = false;
  function verifierCleLnv() {
    if (cleLnvVerifiee) return;
    cleLnvVerifiee = true; Promise.resolve().then(function () { cleLnvVerifiee = false; });
    var js = (S.joueurs || []).filter(function (j) { return j.activite_id === "harnes-volley"; });
    var cle = js.map(function (j) { return j.id + ":" + JSON.stringify(j.donnees && j.donnees.capacites || {}) + JSON.stringify(j.donnees && j.donnees.lnv || {}); }).join(",")
      + "|" + (baseLnv.joueurs ? baseLnv.joueurs.length : 0) + "|" + baseLnv.lu + "|" + Object.keys(rechercheParId).length + "|" + (S.versionRech || 0);
    if (cacheSuivisLnv.cle !== cle || cacheSuivisLnv.de !== baseLnv.joueurs) {
      cacheSuivisLnv = { cle: cle, de: baseLnv.joueurs, par: {} }; memoNotesLnv = new Map();
      js.forEach(function (j) { var x = lnvDe(j); if (x) cacheSuivisLnv.par[x.equipe + "-" + x.numero] = j; });
    }
  }
  function suiviPourLnv(l) { verifierCleLnv(); return cacheSuivisLnv.par[l.equipe + "-" + l.numero] || null; }
  function noteLnv(l) {
    if (!l || !aJoue(l)) return null;
    verifierCleLnv();
    if (memoNotesLnv.has(l)) return memoNotesLnv.get(l);
    var lv = notesAvecSuivi(l, cacheSuivisLnv.par[l.equipe + "-" + l.numero] || null), n = lv && lv.notes && lv.notes.gen ? lv.notes.gen : null;
    memoNotesLnv.set(l, n); return n;
  }
  function vueMonde(a, suivis) {
    chargerSourcesMonde(false); chargerMonde();
    if (monde.manque) return el("div", { class: "lnv-vide" }, [el("p", { text: "La base mondiale n'est pas encore installée (mise à jour de la base à appliquer)." })]);
    var suiviDe = {};
    suivis.forEach(function (j) { var d = j.donnees || {}; if (d.personne) suiviDe[d.personne] = j; });
    var recherche = el("input", { type: "search", class: "rc-recherche", value: S.chercheMonde || "", placeholder: "Chercher un joueur (nom, prénom)", "aria-label": "Chercher dans la base mondiale" });
    recherche.addEventListener("input", function () {
      S.chercheMonde = recherche.value; S.pageMonde = 0; clearTimeout(S.minuterieJoueurs);
      S.minuterieJoueurs = setTimeout(function () { chargerMonde(); dessiner(); var r = app.querySelector(".mo-barre .rc-recherche"); if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); } }, 300);
    });
    // Même barre que la vue Championnats (7 décembre 2026) ; en plus, tri par taille ou par nom (base mondiale seulement)
    var clubsMonde = clubsDuChamp(S.champMonde) || (baseLnv.joueurs ? Object.keys(baseLnv.joueurs.reduce(function (o, l) { if (l.club) o[l.club] = 1; return o; }, {})) : []);
    var barre = barreJoueurs({
      k: { poste: "posteMonde", club: "clubMonde", nat: "natMonde", age: "ageMonde", tranche: "trancheMonde", tri: "triMonde" }, classe: "mo-barre",
      recherche: recherche,
      choixChamp: choixChampionnat(S.champMonde || "", function (v) { S.champMonde = v; S.clubMonde = ""; S.pageMonde = 0; dessiner(); }),
      clubs: clubsMonde.slice().sort(function (x, y) { return x.localeCompare(y); }).map(function (c) { return [c, c]; }),
      nats: optionsNats(Object.keys(PAYS_NOMS).reduce(function (o, k) { o[k] = 0; return o; }, {}), false),
      tris: trisLnv().concat([["taille", "Tri : taille"], ["nom", "Tri : nom"]]), defautTri: "taille",
      change: function () { S.pageMonde = 0; dessiner(); }
    });
    var suivre = function (p) {
      var d = { personne: p.id, source: "Base mondiale" };
      if (p.naissance) d.naissance = p.naissance; else if (agePersonne(p)) d.age = agePersonne(p);
      ["nationalite", "taille", "main"].forEach(function (k) { if (p[k] != null) d[k] = p[k]; });
      if (p.club) d.equipe = p.club;
      if (S.filtreSuiviJ && S.filtreSuiviJ !== "personne") d.suivi_par = S.filtreSuiviJ;
      insererJoueur({ activite_id: a.id, prenom: p.prenom || null, nom: p.nom, poste: p.poste || null, statut: "repere", donnees: d }, function (res) { S.mondeOuvert = null; S.joueurs.push(res.data); S.joueurOuvert = res.data.id; S.ongletJoueur = "fiche"; dessiner(); signaler("Ajouté à tes joueurs suivis"); });
    };
    chargerBaseLnv(false);
    var liste = monde.liste, total = monde.total;
    if (modeNoteMonde()) {
      var tn = baseLnv.joueurs ? listeMondeNotes(a) : null;
      liste = tn ? tn.slice((S.pageMonde || 0) * 100, (S.pageMonde || 0) * 100 + 100) : null; total = tn ? tn.length : 0;
    }
    var lignes = (liste || []).map(function (p0) {
      var p = corrigerPersonne(p0);
      var po = POSTES.filter(function (x) { return x.id === p.poste; })[0], deja = suiviDe[p.id], age = agePersonne(p);
      var lc = lnvDePersonne(p), notec = lc ? noteLnv(lc) : null;
      // La liste reprend ce que sait la fiche (7 décembre 2026) : photo, poste, âge et nationalité du joueur suivi ou de son championnat
      var ld = deja ? lnvDe(deja) : null, dd = deja ? deja.donnees || {} : {};
      var photoFiche = dd.photo || (ld && ld.photo) || (lc && lc.photo) || null;
      if (!po && deja) po = posteDe(deja);
      if (!po && (lc || ld)) po = POSTES.filter(function (x) { return x.id === posteIdLnv((lc || ld).poste); })[0];
      if (!age && deja) age = ageJoueur(deja);
      if (!age && (lc || ld)) age = ageLnv(lc || ld);
      var natL = p.nationalite || dd.nationalite || ((lc || ld) && (lc || ld).nationalite) || null;
      var ouvrir = function () { if (deja) { S.joueurOuvert = deja.id; S.ongletJoueur = "fiche"; } else S.mondeOuvert = p.id; dessiner(); };
      return el("li", { class: "lnv-ligne mo-ligne", tabindex: "0", title: "Voir la fiche de " + [p.prenom, p.nom].filter(Boolean).join(" "),
        onclick: function (ev) { if (ev.target.closest("button, a")) return; ouvrir(); }, onkeydown: function (ev) { if (ev.key === "Enter" && ev.target === ev.currentTarget) ouvrir(); } }, [
        photoFiche ? el("img", { class: "lnv-photo", src: photoFiche, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
          : p.photo ? el("img", { class: "lnv-photo", src: p.photo + (p.photo.indexOf("?") < 0 ? "?width=96" : ""), alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
          : el("span", { class: "rc-avatar", style: "--p:" + (po ? po.c : "#9a968f"), text: (p.prenom || "?").charAt(0) + (p.nom || "").charAt(0) }),
        el("span", { class: "part-nom" }, [el("b", { text: [p.prenom, p.nom].filter(Boolean).join(" ") + (p.a_verifier ? " ?" : "") }),
          el("small", { text: [age ? age + " ans" : null, natTexte(natL)].filter(Boolean).join(" · ") || "Âge et nationalité inconnus" })]),
        el("span", { class: "rc-col-poste" }, [po ? el("span", { class: "rc-poste", style: "--p:" + po.c, text: po.nom }) : el("span", { class: "rc-poste vide", text: "Poste inconnu" })]),
        el("span", { class: "lnv-n mo-club", text: p.club || "Club actuel inconnu" }),
        el("span", { class: "lnv-n", title: "Taille" }, [el("em", { text: "T " }), p.taille ? p.taille + " cm" : "—"]),
        lc ? el("button", { type: "button", class: "lnv-note mo-note", title: "Note générale (50 à 95) dans son championnat : ouvrir la fiche (radar, capacités)", text: notec ? String(notec) : "—",
          onclick: ouvrir }) : el("span", { class: "lnv-note mo-note vide", title: "Pas dans les championnats lus : pas encore de note", text: "—" }),
        el("span", { class: "lnv-actions" }, [lienVB([p.prenom, p.nom].filter(Boolean).join(" "), liensVB["p:" + p.id]),
          deja ? el("button", { type: "button", class: "btn-contour petit lnv-suivi", text: "Ouvrir la fiche", onclick: function () { S.joueurOuvert = deja.id; S.ongletJoueur = "fiche"; dessiner(); } })
            : el("button", { type: "button", class: "btn-plein petit", text: "+ Suivre", onclick: function () { suivre(p); } })])
      ]);
    });
    chargerLiensVB([], (liste || []).map(function (p) { return p.id; }));
    var page = S.pageMonde || 0, pages = Math.ceil(total / 100);
    var sourcesOk = (monde.sources || []).filter(function (s) { return s.etat === "autorisee"; });
    return el("div", { class: "lnv mo" }, [
      el("p", { class: "lnv-intro", text: (liste ? fmtN.format(total) + " joueurs en activité (club actuel connu) pour ces filtres" + (modeNoteMonde() ? ", parmi les clubs des championnats lus (les seuls notés). " : ". ") : (mondeLigues.erreur || "Chargement… ")) + "Sources lues : " + (sourcesOk.map(function (s) { return s.nom; }).join(", ") || "aucune pour l'instant") + ". Une valeur absente est marquée « inconnu » : rien n'est deviné." }),
      barre,
      el("ul", { class: "liste-part lnv-liste mo-liste" }, liste ? (lignes.length ? lignes : [el("li", { class: "vide", text: monde.erreur || "Aucun joueur pour cette recherche." })]) : [el("li", { class: "vide", text: "Chargement…" })]),
      pages > 1 ? el("div", { class: "mo-pages" }, [
        el("button", { type: "button", class: "btn-contour petit", disabled: page <= 0, text: "← Précédents", onclick: function () { S.pageMonde = page - 1; dessiner(); } }),
        el("span", { text: "Page " + (page + 1) + " sur " + fmtN.format(pages) }),
        el("button", { type: "button", class: "btn-contour petit", disabled: page >= pages - 1, text: "Suivants →", onclick: function () { S.pageMonde = page + 1; dessiner(); } })]) : null,
      S.mondeOuvert ? modaleMonde(S.mondeOuvert, suiviDe[S.mondeOuvert], suivre, a) : null
    ]);
  }

  // Fiche d'un joueur de la base mondiale (7 décembre 2026 : même présentation que la fiche de championnat).
  // Joueur retrouvé dans un championnat : la fiche de championnat complète (radar, capacités, saison), plus ce que la base
  // mondiale sait en propre (informations par source, carrière, statistiques de toutes les saisons). Sinon : même en-tête,
  // mêmes sections en cartes, avec ce qui est connu.
  function modaleMonde(id, suivi, suivre, a) {
    chargerFicheMonde(id);
    var fermer = function () { S.mondeOuvert = null; S.lnvOuvert = null; S.lnvCompare = null; monde.ficheId = null; dessiner(); };
    var f = monde.fiche;
    if (!f || !f.p) return el("div", { class: "lm-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), el("div", { class: "lm" }, [el("p", { class: "lnv-intro", text: "Chargement de la fiche…" })])]);
    var p0 = f.p, p = corrigerPersonne(p0), po = POSTES.filter(function (x) { return x.id === p.poste; })[0], nom = [p.prenom, p.nom].filter(Boolean).join(" "), age = agePersonne(p);
    // Une ligne par champ : valeur retenue + valeur de chaque source (les écarts sautent aux yeux)
    var lignesFaits = CHAMPS_FAITS.filter(function (c) { return c[0] !== "photo"; }).map(function (c) {
      var parSource = f.faits.filter(function (x) { return x.champ === c[0]; });
      var valeurs = {}; parSource.forEach(function (x) { valeurs[x.valeur] = true; });
      var ecart = Object.keys(valeurs).length > 1;
      return el("tr", { class: ecart ? "mo-ecart" : "" }, [el("th", { text: c[1] }), el("td", { text: valeurLisible(c[0], p[c[0]]) }),
        el("td", { class: "mo-sources" }, parSource.length ? parSource.map(function (x) { return el("span", { text: nomSource(x.source) + " : " + valeurLisible(c[0], x.valeur) }); }) : [el("span", { class: "mo-manque", text: "Aucune source" })])]);
    });
    var carr = f.carrieres.slice().sort(function (x, y) { return (y.debut || 0) - (x.debut || 0) || (y.fin || 0) - (x.fin || 0); });
    var annees = function (c) { return c.debut && c.fin ? (c.debut === c.fin ? String(c.debut) : c.debut + "–" + c.fin) : c.debut ? "depuis " + c.debut : c.fin ? "jusqu'en " + c.fin : "années inconnues"; };
    // Même joueur vu deux fois par la même source (ancienne et nouvelle liste de l'appli du club) : une seule ligne.
    var vuStat = {};
    var s = f.stats.filter(function (x) {
      if (x.match_ref) return false;
      var t = x.stats || {}, k = [x.saison, x.source, t.m, t.s, t.pts].join("|");
      if (vuStat[k]) return false; vuStat[k] = 1; return true;
    });
    var vuId = {};
    var idsUniques = f.ids.filter(function (x) { if (vuId[x.source]) return false; vuId[x.source] = 1; return true; });
    // Fiche de championnat du même joueur (appli du club) : photo et accès à la fiche complète (radar, capacités, stats).
    chargerBaseLnv(false);
    var lnv = null;
    f.ids.forEach(function (x) { if (!lnv && x.source === "appli-club" && /^\d+-\d+$/.test(x.ref || "") && baseLnv.joueurs) lnv = baseLnv.joueurs.filter(function (l) { return l.id === x.ref || cleLnv(l) === x.ref; })[0] || null; });
    if (!lnv) lnv = lnvDePersonne(p);
    var photoM = p.photo ? p.photo + (p.photo.indexOf("?") < 0 && p.photo.indexOf("wikimedia") >= 0 ? "?width=300" : "") : lnv && lnv.photo ? lnv.photo : null;
    var pc = function (a1, b1) { return b1 ? Math.round(a1 / b1 * 100) + " %" : "—"; };
    var liensSources = idsUniques.filter(function (x) { return lienSur(x.url) && !/volleybox/i.test(x.url); }).map(function (x) {
      return el("a", { class: "btn-contour petit", href: x.url, target: "_blank", rel: "noopener noreferrer", text: nomSource(x.source) });
    });
    // Ce que la base mondiale sait en propre, présenté en cartes comme le reste de la fiche
    var carteInfos = el("div", { class: "mo-carte" }, [el("table", { class: "mo-faits" }, [el("thead", {}, [el("tr", {}, [el("th", { text: "" }), el("th", { text: "Retenu" }), el("th", { text: "Selon chaque source" })])]), el("tbody", {}, lignesFaits)])]);
    var listeCarriere = carr.length ? el("ul", { class: "mo-carriere" }, carr.map(function (c) {
      return el("li", { class: c.selection ? "selection" : "" }, [el("b", { text: annees(c) }), el("span", { text: c.club + (c.pays ? " · " + (PAYS_NOMS[c.pays] || c.pays) : "") + (c.selection ? " (sélection)" : "") }), el("em", { text: nomSource(c.source) })]);
    })) : el("p", { class: "mo-manque", text: "Aucun club connu dans les sources lues." });
    var tableStats = s.length ? el("div", { class: "lm-saisons mo-saisons" }, [el("table", {}, [el("thead", {}, [el("tr", {}, ["Saison", "Compétition", "Équipe", "M", "Sets", "Pts", "Att. %", "Réc. + %", "Aces", "Contres", "Source"].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, s.map(function (x) { var t = x.stats || {}; return el("tr", {}, [x.saison, x.competition, x.equipe || "—", t.m, t.s, t.pts, t.att ? pc(t.attWin || 0, t.att) : "—", t.rec ? pc(t.recPos || 0, t.rec) : "—", t.ace, t.blk, nomSource(x.source)].map(function (v) { return el("td", { text: v == null ? "—" : String(v) }); })); }))])])
      : el("p", { class: "lnv-intro", text: "Aucune statistique dans les sources lues (seuls les championnats repris par l'appli du club sont couverts)." });
    var histo = f.histo.length ? el("details", { class: "lm-source mo-histo" }, [el("summary", { text: "Historique des modifications (" + f.histo.length + ")" }), el("ul", {}, f.histo.map(function (h) {
      return el("li", { text: quand(new Date(h.le)) + " · " + h.champ + " : " + (h.avant || "vide") + " → " + (h.apres || "vide") });
    }))]) : null;
    var noteSources = el("p", { class: "lnv-intro", text: "Base mondiale, sources : " + idsUniques.map(function (x) { return nomSource(x.source) + " (vu " + quand(new Date(x.vu_le)) + ")"; }).join(", ") + ". La valeur retenue est celle de la source la plus fiable ; une ligne surlignée = les sources ne sont pas d'accord." });
    var titre = function (t, petit) { return el("h3", { class: "fp-titre" }, [t, petit ? el("small", { text: " " + petit }) : null]); };

    if (lnv && a) {
      return modaleLnv(a, lnv, suivi, function () { suivre(p); }, { fermer: fermer, photo: photoM, nat: p.nationalite, age: age, liens: liensSources, saisons: s.length ? tableStats : null, sections: [
        titre("Informations et sources"), carteInfos,
        titre("Carrière" + (carr.length ? " (" + carr.length + ")" : ""), "toutes sources"), el("div", { class: "mo-carte" }, [listeCarriere]),
        histo, noteSources] });
    }

    // Pas dans un championnat lu : même en-tête (note absente), mêmes sections
    var cleP = "monde:" + p.id;
    if (!parcoursLnv[cleP]) parcoursLnv[cleP] = f.carrieres;
    var pseudo = { id: cleP, club: p.club, recherche: null };
    var parcours = blocParcours(pseudo);
    Array.prototype.slice.call(parcours.querySelectorAll("ul, p")).forEach(function (n) { n.remove(); });
    parcours.appendChild(listeCarriere);
    var recherche = encodeURIComponent(nom + " volley");
    var boite = el("div", { class: "lm mo-fiche", role: "dialog", "aria-modal": "true", "aria-label": "Fiche de " + nom }, [
      el("header", { class: "lm-tete", style: "--p:" + (po ? po.c : "#9a968f") }, [
        photoM ? el("img", { class: "lm-photo", src: photoM, alt: "Photo de " + nom, referrerpolicy: "no-referrer" })
          : el("span", { class: "lm-photo vide", text: (p.prenom || "?").charAt(0) + (p.nom || "").charAt(0) }),
        el("div", { class: "lm-id" }, [
          el("p", { class: "surtitre", text: (p.club || "Club actuel inconnu") + " · Base mondiale" }),
          el("h2", { text: nom }),
          el("div", { class: "panneau-puces" }, [po ? el("span", { class: "rc-poste", style: "--p:" + po.c, text: po.nom }) : null,
            p.taille > 150 ? el("span", { class: "panneau-montant", text: (p.taille / 100).toFixed(2).replace(".", ",") + " m" }) : null,
            age ? el("span", { class: "panneau-montant", text: age + " ans" + (p.annee ? " (" + p.annee + ")" : p.naissance ? " (" + String(p.naissance).slice(0, 4) + ")" : "") }) : null,
            p.nationalite ? natPuce(p.nationalite) : null, suivi ? puceStatut(suivi) : null, suivi && suivi.note ? etoiles(suivi.note, true) : null,
            p.a_verifier ? el("span", { class: "rc-statut st-observe", text: "Homonyme possible : à vérifier" }) : null]),
          el("div", { class: "rc-raccourcis" }, [suivi ? el("button", { type: "button", class: "btn-plein petit", text: "Ouvrir sa fiche de suivi", onclick: function () { S.mondeOuvert = null; monde.ficheId = null; S.joueurOuvert = suivi.id; S.ongletJoueur = "fiche"; dessiner(); } })
            : el("button", { type: "button", class: "btn-plein petit", text: "+ Suivre ce joueur", onclick: function () { suivre(p); } }),
            el("a", { class: "btn-contour petit", href: "https://www.youtube.com/results?search_query=" + recherche, target: "_blank", rel: "noopener noreferrer", text: "▶ Vidéos" }),
            lienVB(nom, lienVBCorrige("monde:" + p.id, liensVB["p:" + p.id]), "btn-contour petit"),
            el("button", { type: "button", class: "btn-contour petit", text: "Modifier la fiche", onclick: function () {
              if (suivi) { S.mondeOuvert = null; monde.ficheId = null; S.joueurOuvert = suivi.id; S.ongletJoueur = "modifier"; dessiner(); return; }   // une seule fiche
              ouvrirCorrection({ cle: "monde:" + p.id, nom: nom, profil: p0.poste, surtitre: "Base mondiale",
                valeurs: { prenom: p0.prenom, nom: p0.nom, poste: p0.poste, nationalite: p0.nationalite, annee: p0.annee || (p0.naissance ? +String(p0.naissance).slice(0, 4) : null), taille: p0.taille, club: p0.club } });
            } })].concat(liensSources))
        ]),
        el("div", { class: "lm-note vide", title: "Les notes viennent des statistiques d'un championnat lu par l'appli du club" }, [el("b", { text: "—" }), el("span", { text: "note" }), el("small", { text: "pas dans les championnats lus" })]),
        el("button", { type: "button", class: "btn-icone fermer-panneau lm-fermer", "aria-label": "Fermer", onclick: fermer }, [el("span", { text: "×" })])
      ]),
      el("div", { class: "lm-corps" }, [
        titre("Parcours et équipe nationale"), parcours,
        titre("Profil de jeu"),
        el("p", { class: "lm-vide-profil" }, [el("b", { text: "Pas de radar ni de capacités pour l'instant. " }), "Ils se calculent à partir des statistiques d'un championnat lu par l'appli du club (France, Pologne, Italie, Allemagne…), et ce joueur n'y est pas cette saison."]),
        titre("Toutes les saisons", "avec la source de chaque ligne"), tableStats,
        titre("Informations et sources"), carteInfos,
        histo, noteSources
      ])
    ]);
    chargerLiensVB([], [p.id]);
    teteFixe(boite);
    return el("div", { class: "lm-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), boite]);
  }

  // « À valider » (7 décembre 2026, propriétaire seulement) : changements des collaborateurs sur les fiches de joueurs,
  // retenus par la base ; Valider applique le changement (decider_modification), Refuser le laisse de côté.
  var aValider = { liste: null, lu: 0, enCours: false, manque: false };
  function chargerAValider() {
    if (S.invite || aValider.enCours || aValider.manque || Date.now() - aValider.lu < 60000) return;
    aValider.enCours = true;
    db.from("modifications_fiches").select("*").eq("statut", "en_attente").order("cree_le", { ascending: false }).limit(300).then(function (r) {
      aValider.enCours = false; aValider.lu = Date.now();
      if (r.error) { aValider.manque = true; return; }
      var avant = JSON.stringify((aValider.liste || []).map(function (m) { return m.id; }));
      aValider.liste = r.data || [];
      if (avant !== JSON.stringify(aValider.liste.map(function (m) { return m.id; })) && S.rubrique === "recrutement" && !enSaisie()) dessiner();
    });
  }
  var NOMS_CHAMPS = { prenom: "Prénom", nom: "Nom", poste: "Poste", statut: "Avancement", prix: "Prix demandé", note: "Note", prochaine_action: "Prochaine action",
    prochaine_action_le: "Pour le", donnees: "Détails de la fiche", capacites: "Qualités sur 20", corrections: "Corrections", faits: "Faits et sources",
    photo: "Photo", photo_credit: "Crédit photo", saisons: "Saisons passées", nationalite: "Nationalité", annee: "Année de naissance", taille: "Taille",
    club: "Club", volleybox: "Lien Volleybox", equipe: "Équipe", agent: "Agent" };
  function valeurCourte(k, v) {
    if (v == null || v === "") return "vide";
    if (k === "photo") return "nouvelle photo";
    if (typeof v === "object") return Object.keys(v).length ? Object.keys(v).map(function (x) { return (NOMS_CHAMPS[x] || (CAPACITES[x] || [x])[0]) + " : " + valeurCourte(x, v[x]); }).join(" ; ") : "vide";
    var s = String(v); return s.length > 140 ? s.slice(0, 140) + "…" : s;
  }
  // Lignes avant → après ; dans un objet (donnees, corrections, capacites) seules les clés changées sont montrées
  function lignesChangement(m) {
    var out = [], ch = m.champs || {}, av = m.avant || {};
    if (m.action === "suppression") return [el("li", { text: "Supprimer la fiche" })];
    Object.keys(ch).filter(function (k) { return ["id", "joueur_id", "activite_id", "modifie_le", "cree_le"].indexOf(k) < 0 && ch[k] != null; }).forEach(function (k) {
      var a1 = av[k], b1 = ch[k];
      if (b1 && typeof b1 === "object" && !Array.isArray(b1) && k !== "saisons") {
        var aa = a1 && typeof a1 === "object" ? a1 : {};
        Object.keys(Object.assign({}, aa, b1)).forEach(function (x) {
          if (JSON.stringify(aa[x]) === JSON.stringify(b1[x])) return;
          out.push(el("li", {}, [el("b", { text: (NOMS_CHAMPS[x] || (CAPACITES[x] || [x])[0]) + " " }), el("s", { text: valeurCourte(x, aa[x]) }), " → ", el("span", { text: valeurCourte(x, b1[x]) })]));
        });
      } else out.push(el("li", {}, [el("b", { text: (NOMS_CHAMPS[k] || k) + " " }), m.action === "ajout" ? null : el("s", { text: valeurCourte(k, a1) }), m.action === "ajout" ? null : " → ", el("span", { text: valeurCourte(k, b1) })]));
    });
    return out;
  }
  function vueAValider() {
    chargerAValider();
    if (aValider.manque) return el("div", { class: "lnv-vide" }, [el("p", { text: "La validation n'est pas encore installée (mise à jour de la base à appliquer)." })]);
    if (!aValider.liste) return el("div", { class: "lnv-vide" }, [el("p", { text: "Chargement…" })]);
    var decider = function (ids, ok, bouton) {
      if (bouton) bouton.disabled = true;
      Promise.all(ids.map(function (id) { return db.rpc("decider_modification", { mid: id, accepter: ok }); })).then(function (rs) {
        var err = rs.filter(function (r) { return r.error; })[0];
        if (err) signaler("Erreur : " + err.error.message); else signaler(ok ? (ids.length > 1 ? ids.length + " changements validés" : "Changement validé") : (ids.length > 1 ? "Changements refusés" : "Changement refusé"));
        aValider.liste = aValider.liste.filter(function (m) { return ids.indexOf(m.id) < 0; });
        aValider.lu = 0; chargerAValider();
        if (ok) { rechargerPuisDessiner(); if (baseLnv.joueurs) chargerRecherche(); } else dessiner();
      });
    };
    var liste = aValider.liste;
    if (!liste.length) return el("div", { class: "lnv-vide" }, [el("p", { text: "Rien à valider. Les changements de tes collaborateurs sur les fiches de joueurs arrivent ici avant de s'appliquer." })]);
    var ACT = { ajout: "Ajout", modification: "Modification", suppression: "Suppression" };
    var OU = { joueurs: "Joueur suivi", capacites_recherche: "Fiche de championnat" };
    return el("div", { class: "av" }, [
      el("div", { class: "av-tete" }, [el("p", { class: "lnv-intro", text: liste.length + (liste.length > 1 ? " changements attendent" : " changement attend") + " ta validation. Rien ne s'applique avant." }),
        liste.length > 1 ? el("button", { type: "button", class: "btn-plein petit", text: "Tout valider", onclick: function (ev) { if (confirm("Valider les " + liste.length + " changements ?")) decider(liste.map(function (m) { return m.id; }), true, ev.currentTarget); } }) : null]),
      el("ul", { class: "av-liste" }, liste.map(function (m) {
        var ou = m.table_cible === "capacites_recherche" && /^monde:/.test(m.cle) ? "Base mondiale" : OU[m.table_cible];
        return el("li", { class: "av-carte av-" + m.action }, [
          el("div", { class: "av-qui" }, [el("b", { text: m.nom || "Joueur" }), el("span", { class: "av-type", text: ACT[m.action] + " · " + ou }),
            el("small", { text: (m.auteur_nom || "Un collaborateur") + " · " + quand(new Date(m.cree_le)) })]),
          el("ul", { class: "av-champs" }, lignesChangement(m)),
          el("div", { class: "av-actions" }, [
            el("button", { type: "button", class: "btn-texte", text: "Refuser", onclick: function (ev) { decider([m.id], false, ev.currentTarget); } }),
            el("button", { type: "button", class: "btn-plein petit", text: "Valider", onclick: function (ev) { decider([m.id], true, ev.currentTarget); } })])
        ]);
      }))
    ]);
  }

  // Sources : état de l'accord, dernier passage, lancement d'une collecte
  function vueSourcesMonde(a) {
    chargerSourcesMonde(false);
    if (monde.manque) return el("div", { class: "lnv-vide" }, [el("p", { text: "La base mondiale n'est pas encore installée (mise à jour de la base à appliquer)." })]);
    if (!monde.sources) return el("div", { class: "lnv-vide" }, [el("p", { text: monde.erreur || "Chargement des sources…" })]);
    var ETATS = { "a-demander": "Accord à demander", demande: "Accord demandé", autorisee: "Autorisée", refusee: "Refusée", suspendue: "Suspendue" };
    var lancer = function (s, ev) {
      var b = ev.currentTarget; b.disabled = true; b.textContent = "Collecte en cours…";
      db.functions.invoke("collecte-volley", { body: { source: s.id } }).then(function (r) {
        var d = r.data || {};
        signaler(d.erreur ? "Collecte : " + d.erreur : s.nom + " : " + (d.lus || 0) + " lus, " + (d.nouveaux || 0) + " nouveaux, " + (d.rapproches || 0) + " rapprochés");
        chargerSourcesMonde(true); monde.cle = "";
      });
    };
    return el("div", { class: "pj" }, [
      el("p", { class: "lnv-intro", text: "Chaque source de données joueurs et son accord. Seules les sources « Autorisées » sont lues ; les autres attendent un accord écrit (ou un export fourni par la source). Mise à jour automatique : Wikidata chaque semaine, la LNV de l'appli du club chaque jour." }),
      el("ul", { class: "liste-part pj-sources" }, monde.sources.map(function (s) {
        var b = s.bilan || {}, c = s.curseur || {};
        return el("li", { class: "pj-source" }, [
          el("div", { class: "pj-source-tete" }, [
            el("span", { class: "part-nom" }, [el("b", { text: s.nom }), el("small", { text: s.licence || "" })]),
            el("span", { class: "pj-etat e-" + s.etat, text: ETATS[s.etat] || s.etat }),
            el("span", { class: "lnv-n", text: c.en_cours ? "en cours (" + fmtN.format(c.offset || 0) + " lus)" : s.derniere_maj ? "à jour " + quand(new Date(s.derniere_maj)) : "jamais lue" }),
            el("span", { class: "lnv-n", text: b.lus != null ? b.lus + " lus · " + (b.nouveaux || 0) + " nouveaux · " + (b.rapproches || 0) + " rapprochés" : "" }),
            s.etat === "autorisee" && !S.invite ? el("button", { type: "button", class: "btn-contour petit", text: "Lancer maintenant", onclick: function (ev) { lancer(s, ev); } })
              : s.site ? el("a", { class: "btn-texte", href: s.site, target: "_blank", rel: "noopener noreferrer", text: "Site" }) : null
          ])
        ]);
      }))
    ]);
  }

  function sectionRecrutement(a) {
    chargerBaseLnv(false);
    if (S.joueursManque) return el("section", { class: "section" }, [el("div", { class: "entete" }, [el("h2", { text: "Recrutement" })]),
      el("p", { class: "vide", text: "La liste des joueurs n'est pas encore prête : la base doit d'abord être mise à jour (table « joueurs »)." })]);
    var tous = (S.joueurs || []).filter(function (j) { return j.activite_id === a.id; });
    var vue = lirePref("vue-recrutement", "liste");
    var etat = S.filtreJoueurs || "en-cours", poste = S.filtrePoste || "", q = (S.chercheJoueur || "").trim().toLowerCase(), tri = S.triJoueurs || "statut";
    var nbs = { "en-cours": tous.filter(joueurActif).length, signe: tous.filter(function (j) { return j.statut === "signe"; }).length,
      ecarte: tous.filter(function (j) { return j.statut === "ecarte"; }).length, tous: tous.length };
    var cherche = function (j) {
      if (!q) return true;
      var d = j.donnees || {}, ag = d.agent || {};
      return [nomJoueur(j), d.equipe, d.division, d.nationalite, ag.nom, ag.agence, (posteDe(j) || {}).nom].join(" ").toLowerCase().indexOf(q) >= 0;
    };
    var base = tous.filter(function (j) { return etat === "tous" ? true : etat === "en-cours" ? joueurActif(j) : j.statut === etat; }).filter(cherche)
      .filter(function (j) { return !S.filtreSuiviJ || (S.filtreSuiviJ === "personne" ? !suiviPar(j) : suiviPar(j) === S.filtreSuiviJ); });
    var liste = base.filter(function (j) { var pj = posteDe(j); return !poste || (poste === "aucun" ? !pj : !!pj && pj.id === poste); });
    var ordreStatut = ["offre", "negociation", "contacte", "observe", "repere", "signe", "ecarte"];
    liste.sort(function (x, y) {
      if (tri === "note") return (+y.note || 0) - (+x.note || 0) || nomJoueur(x).localeCompare(nomJoueur(y));
      if (tri === "prix") return (x.prix == null ? 1e12 : +x.prix) - (y.prix == null ? 1e12 : +y.prix);
      if (tri === "age") return (ageJoueur(x) || 99) - (ageJoueur(y) || 99);
      if (tri === "nom") return (x.nom || "").localeCompare(y.nom || "");
      // Tris des noms de colonnes de la vue Liste (8 décembre 2026)
      if (tri === "poste") { var ix = POSTES.indexOf(posteDe(x)), iy = POSTES.indexOf(posteDe(y)); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy) || (+y.note || 0) - (+x.note || 0); }
      if (tri === "equipe") { var ex = ((x.donnees || {}).equipe || "").trim(), ey = ((y.donnees || {}).equipe || "").trim(); return (!ex) - (!ey) || ex.localeCompare(ey); }
      if (tri === "action") { var ax = x.prochaine_action_le || "9999", ay = y.prochaine_action_le || "9999"; return ax < ay ? -1 : ax > ay ? 1 : (!x.prochaine_action) - (!y.prochaine_action); }
      return ordreStatut.indexOf(x.statut) - ordreStatut.indexOf(y.statut) || (+y.note || 0) - (+x.note || 0) || nomJoueur(x).localeCompare(nomJoueur(y));
    });

    // Ajout rapide : « Prénom Nom », la fiche s'ouvre aussitôt pour compléter
    var champNom = el("input", { type: "text", placeholder: "+ Nouveau joueur (prénom et nom)", "aria-label": "Prénom et nom du joueur" });
    var ajout = el("form", { class: "ajout rc-ajout" }, [champNom]);
    ajout.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var mots = champNom.value.trim().split(/\s+/).filter(Boolean);
      if (!mots.length) return;
      var nouveau = { activite_id: a.id, prenom: mots.length > 1 ? mots[0] : null, nom: mots.length > 1 ? mots.slice(1).join(" ") : mots[0],
        poste: poste && poste !== "aucun" ? poste : null, statut: "repere", donnees: S.filtreSuiviJ && S.filtreSuiviJ !== "personne" ? { suivi_par: S.filtreSuiviJ } : {} };
      insererJoueur(nouveau, function (res) {
        S.joueurs.push(res.data); S.joueurOuvert = res.data.id; S.ongletJoueur = "modifier"; dessiner();
      }).then(function () { champNom.value = ""; });
    });

    var bouton = function (actif, contenu, clic, style, cls) {
      return el("button", { type: "button", class: "puce-choix" + (cls ? " " + cls : "") + (actif ? " actif" : ""), style: style || null, "aria-pressed": actif ? "true" : "false", onclick: clic }, contenu);
    };
    var recherche = el("input", { type: "search", class: "rc-recherche", value: S.chercheJoueur || "", placeholder: "Chercher un joueur, une équipe, un agent", "aria-label": "Chercher" });
    recherche.addEventListener("input", function () {
      S.chercheJoueur = recherche.value; clearTimeout(S.minuterieJoueurs);
      S.minuterieJoueurs = setTimeout(function () { dessiner(); var r = app.querySelector(".rc-recherche"); if (r) { r.focus(); r.setSelectionRange(r.value.length, r.value.length); } }, 200);
    });
    var choixTri = el("select", { class: "rc-tri", "aria-label": "Trier par" }, [["statut", "Tri : avancement"], ["note", "Tri : note"], ["prix", "Tri : prix"], ["age", "Tri : âge"], ["nom", "Tri : nom"], ["poste", "Tri : poste"], ["equipe", "Tri : équipe"], ["action", "Tri : prochaine action"]].map(function (x) {
      return el("option", { value: x[0], selected: tri === x[0], text: x[1] });
    }));
    choixTri.addEventListener("change", function () { S.triJoueurs = choixTri.value; dessiner(); });
    var membres = membresRecrutement(a.id);
    var barre = el("div", { class: "barre-partenaires rc-barre" }, [
      el("div", { class: "groupe-choix" }, [["en-cours", "En cours"], ["signe", "Signés"], ["ecarte", "Écartés"], ["tous", "Tous"]].map(function (x) {
        return bouton(etat === x[0], [x[1], el("em", { text: String(nbs[x[0]]) })], function () { S.filtreJoueurs = x[0]; dessiner(); });
      })),
      membres.length > 1 ? el("div", { class: "groupe-choix filtre-personnes", role: "group", "aria-label": "Suivi par" },
        membres.map(function (m) { return [m.user_id, (m.nom || "Membre").split(" ")[0], couleurMembre(m.user_id)]; }).concat([["personne", "Personne", null]]).map(function (x) {
          var actif = S.filtreSuiviJ === x[0], n = tous.filter(joueurActif).filter(function (j) { return x[0] === "personne" ? !suiviPar(j) : suiviPar(j) === x[0]; }).length;
          return bouton(actif, [x[2] ? el("i", { "aria-hidden": "true" }) : null, x[1], el("em", { text: String(n) })], function () { S.filtreSuiviJ = actif ? "" : x[0]; dessiner(); }, x[2] ? "--m:" + x[2] : null, "puce-personne");
        })) : null,
      recherche, choixTri
    ]);
    var vues = el("div", { class: "groupe-choix rc-vues", role: "group", "aria-label": "Affichage" }, [["liste", "Liste"], ["postes", "Par poste"], ["base", "Championnats"], ["monde", "Base mondiale"], ["sources", "Sources"]].concat(S.invite ? [] : [["valider", "À valider"]]).map(function (x) {
      var n = x[0] === "valider" && aValider.liste ? aValider.liste.length : 0;
      return bouton(vue === x[0], [x[1], n ? el("em", { class: "av-compte", text: String(n) }) : null], function () { ecrirePref("vue-recrutement", x[0]); dessiner(); });
    }));
    chargerAValider();
    // Effectif visé : un bloc par poste (nombre de joueurs suivis, signés), qui filtre la liste
    var postesBloc = el("div", { class: "rc-postes" }, POSTES.map(function (p) {
      var js = base.filter(function (j) { return (posteDe(j) || {}).id === p.id; }), signes = tous.filter(function (j) { return (posteDe(j) || {}).id === p.id && j.statut === "signe"; }).length;
      var actif = poste === p.id;
      return el("button", { type: "button", class: "rc-poste-carte" + (actif ? " actif" : ""), style: "--p:" + p.c, "aria-pressed": actif ? "true" : "false",
        onclick: function () { S.filtrePoste = actif ? "" : p.id; dessiner(); } }, [
        el("span", { class: "rc-poste-nom", text: p.nom }), el("b", { text: String(js.length) }),
        el("small", { text: (js.length > 1 ? "joueurs" : "joueur") + (signes ? " · " + signes + " signé" + (signes > 1 ? "s" : "") : "") })
      ]);
    }));
    var horsListe = ["base", "monde", "sources", "valider"].indexOf(vue) >= 0;
    var corps = vue === "base" ? vueBaseLnv(a, tous) : vue === "monde" ? vueMonde(a, tous) : vue === "sources" ? vueSourcesMonde(a) : vue === "valider" ? (S.invite ? listeJoueurs(a, liste, tri) : vueAValider()) : vue === "postes" ? tableauPostes(a, liste) : listeJoueurs(a, liste, tri);
    // « Fiche de championnat » ouverte depuis la fiche d'un joueur suivi (vue Liste ou Par poste) : la fiche s'ouvre par-dessus.
    var modaleHors = null;
    if (vue !== "base" && S.lnvOuvert) {
      chargerBaseLnv(false);
      var lo = baseLnv.joueurs && baseLnv.joueurs.filter(function (x) { return cleLnv(x) === S.lnvOuvert; })[0];
      if (lo) modaleHors = modaleLnv(a, lo, tous.filter(function (x) { return cleLnv(lnvDe(x)) === S.lnvOuvert; })[0], function () {});
    }
    var panneau = null;
    if (S.joueurOuvert) { var jo = tous.filter(function (j) { return j.id === S.joueurOuvert; })[0]; if (jo) panneau = panneauJoueur(jo, a); }
    return el("section", { class: "section rc", id: "s-recrutement", style: "--c:" + a.couleur }, [
      el("div", { class: "volets-part" }, [
        el("p", { class: "aside", text: nbs["en-cours"] + (nbs["en-cours"] > 1 ? " joueurs suivis" : " joueur suivi") + (nbs.signe ? " · " + nbs.signe + " signé" + (nbs.signe > 1 ? "s" : "") : "") }),
        // Lien vers l'application des invités (Roman, Nicolas) pour vérifier ce qu'ils voient (demande d'Antonin, 7 décembre 2026)
        el("a", { class: "rc-lien-appli", href: "recrutement/", target: "_blank", rel: "noopener", title: "Ce que voient Roman et Nicolas", text: "Application Recrutement" }), vues]),
      horsListe ? null : postesBloc, horsListe ? null : barre,
      poste && !horsListe ? el("div", { class: "liste-part-titre" }, [el("button", { type: "button", class: "puce-choix actif", onclick: function () { S.filtrePoste = ""; dessiner(); } },
        [poste === "aucun" ? "Sans poste" : (posteDe({ poste: poste }) || {}).nom, el("em", { text: "×" })])]) : null,
      horsListe ? null : ajout, corps, panneau, modaleHors
    ]);
  }

  function listeJoueurs(a, js, tri) {
    var lignes = js.map(function (j) {
      var d = j.donnees || {}, age = ageJoueur(j), jr = j.prochaine_action_le ? joursDepuis(lireJour(j.prochaine_action_le)) : null;
      var sous = [age ? age + " ans" : null, natTexte(d.nationalite), d.taille ? d.taille + " cm" : null].filter(Boolean).join(" · ");
      return el("li", { class: "ligne-part rc-ligne" + (S.joueurOuvert === j.id ? " ouverte" : "") + (j.statut === "ecarte" ? " abandon" : ""), "data-id": j.id }, [
        el("button", { type: "button", class: "ligne-part-btn", onclick: function () { S.joueurOuvert = j.id; S.ongletJoueur = "fiche"; dessiner(); } }, [
          avatarJoueur(j),
          el("span", { class: "part-nom" }, [el("span", { class: "part-nom-tete" }, [el("b", { text: nomJoueur(j) }), pastilleSuivi(j)]), el("small", { text: sous || "À compléter" })]),
          el("span", { class: "rc-col-poste" }, [pucePoste(j)]),
          el("span", { class: "rc-equipe" }, [el("span", { text: d.equipe || "—" }), d.division ? el("em", { text: d.division }) : null]),
          el("span", { class: "part-montant" + (j.prix ? " fort" : ""), text: j.prix ? eurosJ(j.prix) : "—", title: "Prix demandé (par mois)" }),
          el("span", { class: "rc-col-note" }, [etoiles(j.note, true)]),
          el("span", { class: "part-action" + (jr != null && jr < 0 ? " retard" : jr === 0 ? " auj" : "") }, [
            el("span", { text: j.prochaine_action || (j.prochaine_action_le ? "Relancer" : "") }), j.prochaine_action_le ? el("em", { text: quand(lireJour(j.prochaine_action_le)) }) : null]),
          puceStatut(j)
        ])
      ]);
    });
    return el("div", { class: "liste-part-cadre rc-liste" }, [
      // Noms des colonnes : un clic trie du meilleur au moins bon (8 décembre 2026, comme les championnats et l'application)
      (function () {
        var col = function (cle, lib, aide, cls) {
          return el("button", { type: "button", class: "lnv-col" + (cls ? " " + cls : "") + ((tri || "statut") === cle ? " actif" : ""), "aria-pressed": (tri || "statut") === cle ? "true" : "false",
            title: "Trier : " + aide, onclick: function () { S.triJoueurs = cle; dessiner(); } }, [lib, el("i", { "aria-hidden": "true", text: "▼" })]);
        };
        return el("div", { class: "entete-part rc-entete-tri", role: "toolbar", "aria-label": "Trier la liste" }, [el("span"), col("nom", "Joueur", "nom, de A à Z"), col("poste", "Poste", "par poste"),
          col("equipe", "Équipe actuelle", "équipe, de A à Z"), col("prix", "Prix / mois", "le moins cher d'abord", "nb"), col("note", "Note", "la meilleure note d'abord"),
          col("action", "Prochaine action", "la plus proche d'abord"), col("statut", "Statut", "le plus avancé d'abord")]);
      })(),
      el("ul", { class: "liste-part" }, lignes.length ? lignes : [el("li", { class: "vide", text: "Aucun joueur pour ce filtre. Ajoute le premier ci-dessus." })])
    ]);
  }

  // Par poste : une colonne par poste, une carte par joueur (pour voir d'un coup d'œil l'effectif en construction)
  function tableauPostes(a, js) {
    var colonnes = POSTES.concat(js.some(function (j) { return !posteDe(j); }) ? [{ id: "", nom: "Sans poste", c: "#9a968f" }] : []);
    return el("div", { class: "rc-colonnes", style: "--n:" + colonnes.length }, colonnes.map(function (p) {
      var cs = js.filter(function (j) { var pj = posteDe(j); return p.id ? !!pj && pj.id === p.id : !pj; });
      return el("div", { class: "rc-colonne", style: "--p:" + p.c }, [
        el("div", { class: "rc-colonne-tete" }, [el("b", { text: p.nom }), el("em", { text: String(cs.length) })]),
        el("div", { class: "rc-cartes" }, cs.length ? cs.map(function (j) {
          var d = j.donnees || {}, age = ageJoueur(j);
          return el("button", { type: "button", class: "rc-carte" + (j.statut === "ecarte" ? " abandon" : ""), onclick: function () { S.joueurOuvert = j.id; S.ongletJoueur = "fiche"; dessiner(); } }, [
            el("span", { class: "rc-carte-tete" }, [el("b", { text: nomJoueur(j) }), pastilleSuivi(j)]),
            el("small", { text: [age ? age + " ans" : null, d.taille ? d.taille + " cm" : null, d.equipe].filter(Boolean).join(" · ") || "À compléter" }),
            el("span", { class: "rc-carte-pied" }, [puceStatut(j), etoiles(j.note, true), j.prix ? el("span", { class: "rc-prix", text: eurosJ(j.prix) }) : null])
          ]);
        }) : [el("p", { class: "rc-colonne-vide", text: "Personne pour l'instant" })])
      ]);
    }));
  }

  function panneauJoueur(j, a) {
    var onglet = S.ongletJoueur || "fiche";
    var fermer = function () { S.joueurOuvert = null; dessiner(); };
    var d = j.donnees || {}, ag = d.agent || {}, age = ageJoueur(j), echanges = Array.isArray(d.echanges) ? d.echanges : [];
    var videos = (d.videos || []).filter(function (v) { return lienSur(v.url); });
    var raccourcis = [
      lienTel(d.tel) ? el("a", { class: "btn-contour petit", href: lienTel(d.tel), text: "Appeler le joueur" }) : null,
      lienTel(ag.tel) ? el("a", { class: "btn-contour petit", href: lienTel(ag.tel), text: "Appeler l'agent" + (ag.nom ? " (" + ag.nom.split(" ")[0] + ")" : "") }) : null,
      ag.email ? el("a", { class: "btn-contour petit", href: "mailto:" + ag.email, text: "Écrire à l'agent" }) : null,
      lienSur(d.volleybox) ? el("a", { class: "btn-contour petit", href: lienSur(d.volleybox), target: "_blank", rel: "noopener noreferrer", text: "Profil Volleybox" }) : null
    ].concat(videos.slice(0, 3).map(function (v, i) {
      return el("a", { class: "btn-contour petit rc-video-lien", href: lienSur(v.url), target: "_blank", rel: "noopener noreferrer", text: "▶ " + (v.titre || "Vidéo " + (i + 1)) });
    })).filter(Boolean);
    var panneau = el("aside", { class: "panneau-part rc-panneau rc-large", role: "dialog", "aria-label": "Fiche " + nomJoueur(j), style: "--c:" + a.couleur + ";--pc:" + couleurPartenaire(j) }, [
      el("header", { class: "panneau-tete teinte-part" }, [
        el("div", {}, [el("p", { class: "surtitre", text: (posteDe(j) || { nom: "Joueur" }).nom }), el("h3", { text: nomJoueur(j) }),
          el("div", { class: "panneau-puces" }, [pastilleSuivi(j), puceStatut(j), etoiles(j.note),
            age ? el("span", { class: "panneau-montant", text: age + " ans" }) : null,
            d.taille ? el("span", { class: "panneau-montant", text: d.taille + " cm" }) : null,
            j.prix ? el("span", { class: "panneau-montant", text: eurosJ(j.prix) + " / mois" }) : null,
            d.equipe ? el("span", { class: "panneau-appli", text: d.equipe + (d.division ? " (" + d.division + ")" : "") }) : null]),
          raccourcis.length ? el("div", { class: "rc-raccourcis" }, raccourcis) : null]),
        el("button", { type: "button", class: "btn-icone fermer-panneau", "aria-label": "Fermer", onclick: fermer }, [el("span", { text: "×" })])
      ]),
      el("nav", { class: "panneau-onglets" }, [["fiche", "Fiche"], ["modifier", "Modifier"], ["echanges", "Échanges" + (echanges.length ? " · " + echanges.length : "")]].map(function (o) {
        return el("button", { type: "button", class: onglet === o[0] ? "actif" : "", "aria-pressed": onglet === o[0] ? "true" : "false", text: o[1], onclick: function () { S.ongletJoueur = o[0]; dessiner(); } });
      })),
      el("div", { class: "panneau-corps" }, onglet === "echanges" ? echangesJoueur(j) : onglet === "modifier" ? [lnvDe(j) ? blocStatsLnv(lnvDe(j)) : null, ficheJoueur(j, a)] : [vueJoueur(j, a)])
    ]);
    return el("div", { class: "panneau-part-cadre" }, [el("div", { class: "panneau-voile", onclick: fermer }), panneau]);
  }

  // Petit éditeur de lignes (vidéos, statistiques) : une ligne par élément, ajout et retrait libres
  function editeurLignes(liste, colonnes, vide, ajoutTexte) {
    var corps = el("div", { class: "rc-lignes" });
    var ajouter = function (v) {
      var ligne = el("div", { class: "rc-ligne-ed", style: "--n:" + colonnes.length }, colonnes.map(function (c) {
        return el("label", { class: "fp-champ" }, [el("span", { text: c.nom }), el("input", { type: c.type || "text", step: "any", value: v[c.cle] == null ? "" : v[c.cle], placeholder: c.ph || "", "data-cle": c.cle, inputmode: c.type === "number" ? "decimal" : null })]);
      }).concat([el("button", { type: "button", class: "fp-retirer", "aria-label": "Retirer cette ligne", text: "Retirer", onclick: function () { ligne.remove(); } })]));
      corps.appendChild(ligne);
    };
    (liste || []).forEach(ajouter);
    if (!(liste || []).length && vide) ajouter({});
    return {
      bloc: el("div", {}, [corps, el("button", { type: "button", class: "fp-ajout", text: ajoutTexte, onclick: function () { ajouter({}); } })]),
      // Ligne proposée par l'analyse de documents : complète la ligne de la même saison (cases vides seulement), sinon en ajoute une
      fusionner: function (v) {
        var cle0 = colonnes[0].cle, meme = Array.prototype.filter.call(corps.children, function (ligne) {
          var i = ligne.querySelector('[data-cle="' + cle0 + '"]'), c = ligne.querySelector('[data-cle="club"]');
          return i && i.value.trim() === String(v[cle0] || "").trim() && (!c || !v.club || !c.value.trim() || sansAccent(c.value) === sansAccent(v.club));
        })[0];
        if (!meme) { ajouter(v); return; }
        Array.prototype.forEach.call(meme.querySelectorAll("input"), function (i) { if (i.value.trim() === "" && v[i.dataset.cle] != null) i.value = v[i.dataset.cle]; });
      },
      valeur: function () {
        return Array.prototype.map.call(corps.children, function (ligne) {
          var v = {}, plein = false;
          Array.prototype.forEach.call(ligne.querySelectorAll("input"), function (i) {
            var x = i.value.trim(); if (x !== "") plein = true;
            v[i.dataset.cle] = x === "" ? null : i.type === "number" ? +x : x;
          });
          return plein ? v : null;
        }).filter(Boolean);
      }
    };
  }

  // Vue d'un joueur suivi (7 décembre 2026, demande d'Antonin) : la fiche s'ouvre comme celle d'un joueur de championnat
  // (photo, radar, capacités, parcours) ; « Modifier la fiche » passe au formulaire, qui revient ici une fois enregistré.
  function vueJoueur(j, a) {
    var d = j.donnees || {}, ag = d.agent || {}, l = lnvDe(j), p = posteDe(j);
    if (l && l.id) chargerParcours(l);
    var lv = l ? notesAvecSuivi(l, j) : null;
    var photo = d.photo || (l && l.photo) || null, init = ((j.prenom || "?").charAt(0) + (j.nom || "").charAt(0)).toUpperCase();
    var modifier = function () { S.ongletJoueur = "modifier"; dessiner(); };
    var info = function (lib, v) { return v == null || v === "" ? null : el("div", {}, [el("dt", { text: lib }), el("dd", { text: String(v) })]); };
    var age = ageJoueur(j);
    var infos = [
      info("Poste", p ? p.nom : null), info("Âge", age ? age + " ans" : null), info("Taille", d.taille ? d.taille + " cm" : null),
      info("Main", d.main === "gaucher" ? "Gaucher" : d.main === "droitier" ? "Droitier" : null),
      info("Hauteur d'attaque", d.attaque ? d.attaque + " cm" : null), info("Hauteur au contre", d.contre ? d.contre + " cm" : null),
      info("Nationalité", natTexte(d.nationalite || (l && l.nationalite))), info("Formé localement (JFL)", d.jfl === "oui" ? "Oui" : d.jfl === "non" ? "Non" : null),
      info("Équipe", d.equipe ? d.equipe + (d.division ? " (" + d.division + ")" : "") : l ? equipeLnv(l) + " (" + champLnv(l) + ")" : null),
      info("Fin de contrat", d.fin_contrat), info("Prix demandé", j.prix ? eurosJ(j.prix) + " net / mois" + (d.mois ? " sur " + d.mois + " mois" : "") : null),
      info("Avantages demandés", d.avantages), info("Repéré par", d.source)
    ].filter(Boolean);
    var haut = el("div", { class: "rv-haut" }, [
      photo ? el("img", { class: "rv-photo", src: photo, alt: "Photo de " + nomJoueur(j), referrerpolicy: "no-referrer" }) : el("span", { class: "rv-photo vide", style: "--p:" + (p ? p.c : "#9a968f"), text: init }),
      el("div", { class: "rv-infos" }, [infos.length ? el("dl", { class: "rv-dl" }, infos) : el("p", { class: "lnv-intro", text: "Fiche encore vide : clique sur « Modifier la fiche » pour la remplir." }),
        el("div", { class: "rv-actions" }, [el("button", { type: "button", class: "btn-plein petit", text: "Modifier la fiche", onclick: modifier }),
          lienVB(nomJoueur(j), lienSur(d.volleybox) || (l ? lienVBCorrige(l.id, liensVB["a:" + l.id]) : null), "btn-contour petit")])]),
      lv && lv.notes && lv.notes.gen ? el("div", { class: "lm-note rv-note", title: "Note générale de 50 à 95" + (lv.avecSuivi ? ", avec tes notes" : "") }, [el("b", { text: String(lv.notes.gen) }), el("span", { text: lv.avecSuivi ? "avec tes notes" : lv.avecRecherche ? "avec la recherche" : "note" })]) : null
    ]);
    var parties = [haut];
    var section = function (titre, contenu) { if (contenu && (!Array.isArray(contenu) || contenu.filter(Boolean).length)) parties.push(el("h3", { class: "fp-titre", text: titre })); parties = parties.concat(contenu); };
    if (l) {
      var jauges = el("div", { class: "lm-notes" }, axesLnv(l).map(function (ax) {
        var v = lv.notes && lv.notes[ax.cle];
        return el("div", { class: "lm-jauge", title: ax.aide }, [el("span", { text: ax.nom }), el("i", {}, [el("i", { style: "width:" + (v ? Math.max(4, (v - 45) / 50 * 100) : 0) + "%" })]), el("b", { text: v ? String(v) : "—" })]);
      }));
      var autreJ = joueurCompare(l);
      section("Profil de jeu", [blocComparer(l, autreJ), el("div", { class: "lm-profil rv-profil" }, [radarLnv(lv, autreJ), jauges])]);
      section("Capacités", [grilleCapacites(lv, j, null)]);
      if (l.id) section("Parcours et équipe nationale", [blocParcours(l)]);
      parties.push(blocStatsLnv(l));
    } else {
      var capa = d.capacites || {}, cles = Object.keys(capa).filter(function (k) { return k in CAPACITES; });
      section("Capacités", cles.length ? [el("ul", { class: "rv-capa" }, cles.map(function (k) { return el("li", {}, [el("span", { text: CAPACITES[k][0] }), el("b", { text: capa[k] + "/20" })]); })),
        capa.source ? el("p", { class: "lnv-intro", text: "D'où viennent ces notes : " + capa.source }) : null]
        : [el("p", { class: "lnv-intro", text: "Pas de radar : ce joueur n'est relié à aucun championnat de la base, et aucune note n'a encore été mise dans sa fiche." })]);
    }
    if (d.points_forts || d.points_faibles) section("Ce qu'il apporte", [el("div", { class: "rv-deux" }, [
      d.points_forts ? el("div", { class: "rv-bloc forts" }, [el("h4", { text: "Points forts" }), el("p", { text: d.points_forts })]) : null,
      d.points_faibles ? el("div", { class: "rv-bloc faibles" }, [el("h4", { text: "Points à travailler" }), el("p", { text: d.points_faibles })]) : null])]);
    var videos = (d.videos || []).filter(function (v) { return lienSur(v.url); });
    if (videos.length) section("Vidéos", [el("ul", { class: "rv-videos" }, videos.map(function (v, i) { return el("li", {}, [el("a", { href: lienSur(v.url), target: "_blank", rel: "noopener noreferrer", text: "▶ " + (v.titre || "Vidéo " + (i + 1)) })]); }))]);
    if ((d.stats || []).length) section("Statistiques notées à la main", [el("div", { class: "lm-saisons" }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, ["Saison", "Matchs", "Sets", "Points", "Attaque %", "Récep. %", "Aces", "Contres"].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, d.stats.map(function (s) { return el("tr", {}, ["saison", "matchs", "sets", "points", "attaque", "reception", "aces", "contres"].map(function (k) { return el("td", { text: s[k] == null ? "—" : String(s[k]) }); })); }))])])]);
    if (ag.nom || ag.agence || ag.tel || ag.email || ag.frais) section("Agent", [el("dl", { class: "rv-dl" }, [info("Nom", ag.nom), info("Agence", ag.agence), info("Téléphone", ag.tel), info("E-mail", ag.email), info("Commission", ag.frais)].filter(Boolean))]);
    if (j.prochaine_action || d.notes) section("Suivi", [el("dl", { class: "rv-dl" }, [info("Prochaine action", j.prochaine_action ? j.prochaine_action + (j.prochaine_action_le ? " (" + quand(lireJour(j.prochaine_action_le)) + ")" : "") : null)].filter(Boolean)),
      d.notes ? el("p", { class: "rv-notes", text: d.notes }) : null]);
    return el("div", { class: "rv" }, parties);
  }

  function ficheJoueur(j, a) {
    var d = j.donnees || {}, ag = d.agent || {};
    var saisie = function (v, ph, type, extra) { return el("input", Object.assign({ type: type || "text", value: v == null ? "" : v, placeholder: ph || "" }, type === "number" ? { step: "any", inputmode: "decimal" } : {}, extra || {})); };
    var choix = function (liste, v, vide) {
      return el("select", {}, [el("option", { value: "", text: vide })].concat(liste.map(function (x) { return el("option", { value: x[0], selected: x[0] === v, text: x[1] }); })));
    };
    var f = {
      prenom: saisie(j.prenom, "Prénom"), nom: saisie(j.nom, "Nom", "text", { required: true }),
      naissance: saisie(d.naissance, "", "date"), age: saisie(d.age, ageJoueur(j) ? String(ageJoueur(j)) : "Ex. 24", "number"),
      nationalite: saisie(d.nationalite, "Ex. Française"),
      jfl: choix([["oui", "Oui"], ["non", "Non"]], d.jfl, "Ne sait pas"),
      tel: saisie(d.tel, "06 …", "tel"), email: saisie(d.email, "Adresse e-mail", "email"),
      poste: choix(POSTES.map(function (p) { return [p.id, p.nom]; }), j.poste, "À préciser"),
      statut: choix(STATUTS_JOUEUR.map(function (s) { return [s.id, s.nom]; }), j.statut, "Statut"),
      taille: saisie(d.taille, "Ex. 198", "number"), main: choix([["droitier", "Droitier"], ["gaucher", "Gaucher"]], d.main, "—"),
      attaque: saisie(d.attaque, "Ex. 345", "number"), contre: saisie(d.contre, "Ex. 325", "number"),
      equipe: saisie(d.equipe, "Ex. VB Calais"), division: saisie(d.division, "Ex. Nationale 1", "text", { list: "rc-divisions" }),
      fin_contrat: saisie(d.fin_contrat, "Ex. juin 2027"), volleybox: saisie(d.volleybox, "https://volleybox.net/fr/…", "url"), source: saisie(d.source, "Ex. son agent, vu contre Tourcoing, vidéo reçue"),
      prix: saisie(j.prix, "Ex. 1 500", "number"), mois: saisie(d.mois, "Ex. 8", "number"),
      avantages: saisie(d.avantages, "Ex. logement, voiture, emploi pour sa compagne"),
      ag_nom: saisie(ag.nom, "Prénom Nom"), ag_agence: saisie(ag.agence, "Agence"), ag_tel: saisie(ag.tel, "06 …", "tel"), ag_email: saisie(ag.email, "Adresse e-mail", "email"),
      frais: saisie(ag.frais, "Ex. 10 % ou 1 000 €"),
      forts: el("textarea", { rows: "3", placeholder: "Ex. Service puissant, très bon en réception, leader dans le vestiaire" }),
      faibles: el("textarea", { rows: "2", placeholder: "Ex. Contre à travailler, souvent blessé à l'épaule" }),
      notes: el("textarea", { rows: "3", placeholder: "Tout ce qui compte : caractère, situation, projet, avis du coach…" }),
      action: saisie(j.prochaine_action, "Ex. Rappeler son agent"), actionLe: saisie(j.prochaine_action_le, "", "date")
    };
    f.forts.value = d.points_forts || ""; f.faibles.value = d.points_faibles || ""; f.notes.value = d.notes || "";
    // Photo (7 décembre 2026) : choisie à la main, sinon celle de son championnat
    var photoSuivi = d.photo || null, blocPhoto = el("div", { class: "rc-photo-bloc" });
    var dessinerPhoto = function () {
      var lp = lnvDe(j);
      blocPhoto.replaceChildren(photoModifiable(photoSuivi || (lp && lp.photo) || null, ((j.prenom || "?").charAt(0) + (j.nom || "").charAt(0)).toUpperCase(),
        function (data) { photoSuivi = data; dessinerPhoto(); }, photoSuivi ? function () { photoSuivi = null; dessinerPhoto(); } : null, "rc-photo"),
        el("p", { class: "aide-champ", text: photoSuivi ? "Photo choisie à la main (enregistrée avec la fiche)." : lp && lp.photo ? "Photo de son championnat." : "Aucune photo pour l'instant." }));
    };
    dessinerPhoto();
    // Note : 5 étoiles cliquables (un second clic sur la même étoile remet à zéro)
    var note = +j.note || 0, blocNote = el("div", { class: "rc-noter", role: "radiogroup", "aria-label": "Note" });
    var dessinerNote = function () {
      blocNote.textContent = "";
      [1, 2, 3, 4, 5].forEach(function (n) {
        blocNote.appendChild(el("button", { type: "button", class: n <= note ? "pleine" : "", role: "radio", "aria-checked": n === note ? "true" : "false", "aria-label": n + " sur 5", text: "★",
          onclick: function () { note = note === n ? 0 : n; dessinerNote(); } }));
      });
    };
    dessinerNote();
    var membres = membresRecrutement(a.id);
    var suivi = membres.length > 1 ? choix(membres.map(function (m) { return [m.user_id, m.nom || "Membre"]; }), suiviPar(j) || "", "Personne") : null;
    var videos = editeurLignes(d.videos, [{ cle: "titre", nom: "Titre", ph: "Ex. Match contre Tourcoing" }, { cle: "url", nom: "Lien", ph: "https://youtube.com/…", type: "url" }], true, "+ Ajouter une vidéo");
    // Capacités sur 20 (6 décembre 2026) : toutes modifiables pour un joueur suivi ; vide = valeur calculée sur ses statistiques
    var capa = d.capacites || {}, champsCapa = {}, lieLnv = lnvDe(j);
    var blocCapa = el("div", { class: "rc-capa-bloc" });
    var dessinerCapa = function () {
      Object.keys(champsCapa).forEach(function (k) { if (champsCapa[k].value !== "") capa[k] = champsCapa[k].value; else delete capa[k]; });
      champsCapa = {};
      var prof = PROFILS_LNV[f.poste.value] || PROFILS_LNV.attaquant;
      var groupes = prof.map(function (fam) { return [fam.nom, fam.m.map(function (x) { return x[0]; }).concat(fam.cle === "pro" ? [] : fam.main)]; })
        .concat([["Qualités observées", MAIN_COMMUN]]);
      blocCapa.replaceChildren.apply(blocCapa, groupes.map(function (g) {
        return el("div", { class: "rc-capa-groupe" }, [el("p", { class: "aide-champ", text: g[0] }), el("div", { class: "fp-grille rc-capa" }, g[1].map(function (cle) {
          var c = CAPACITES[cle], calc = !c[2] && lieLnv && lieLnv.capa ? lieLnv.capa[cle] : null;
          champsCapa[cle] = el("input", { type: "number", name: "capa_" + cle, min: "1", max: "20", step: "1", inputmode: "numeric", value: capa[cle] == null ? "" : capa[cle],
            placeholder: calc != null ? calc + " (calculé)" : "sur 20", title: c[1] });
          return champFiche(c[0] + " /20", champsCapa[cle]);
        }))]);
      }));
    };
    var sourceCapa = saisie(capa.source, "Ex. vu en vidéo contre Tours, avis de son ancien coach, article de presse (lien)");
    f.poste.addEventListener("change", dessinerCapa); dessinerCapa();
    var stats = editeurLignes(d.stats, [{ cle: "saison", nom: "Saison", ph: "2025-26" }, { cle: "matchs", nom: "Matchs", type: "number" }, { cle: "sets", nom: "Sets", type: "number" },
      { cle: "points", nom: "Points", type: "number" }, { cle: "attaque", nom: "Attaque %", type: "number" }, { cle: "reception", nom: "Récep. %", type: "number" },
      { cle: "aces", nom: "Aces", type: "number" }, { cle: "contres", nom: "Contres", type: "number" }], false, "+ Ajouter une saison");
    // Une seule fiche (7 décembre 2026, demande d'Antonin) : ce que la recherche a trouvé sur le joueur de championnat
    // (saisons dans ses anciens clubs, faits, sélections, sources) se modifie ici aussi, plus dans une seconde fiche.
    var rech = lieLnv && lieLnv.id ? (rechercheParId[lieLnv.id] || { joueur_id: lieLnv.id }) : null;
    var saisonsRech = rech ? editeurLignes(rech.saisons, [{ cle: "saison", nom: "Saison", ph: "2024-25" }, { cle: "club", nom: "Club", ph: "Club" }, { cle: "ligue", nom: "Ligue", ph: "Ex. Ligue A" },
      { cle: "m", nom: "Matchs", type: "number" }, { cle: "s", nom: "Sets", type: "number" }, { cle: "pts", nom: "Points", type: "number" },
      { cle: "att_pc", nom: "Attaque %", ph: "Ex. 48" }, { cle: "ace", nom: "Aces", type: "number" }, { cle: "blk", nom: "Contres", type: "number" }, { cle: "source", nom: "Source (lien)", ph: "https://…" }], false, "+ Ajouter une saison") : null;
    var faitsRech = rech ? el("textarea", { name: "faits", rows: "4", placeholder: "Palmarès, sélections A, blessures publiées… avec la source" }) : null;
    if (faitsRech) faitsRech.value = rech.faits || "";
    var form = el("form", { class: "fiche fiche-part rc-fiche" }, [
      el("datalist", { id: "rc-divisions" }, DIVISIONS.map(function (x) { return el("option", { value: x }); })),
      sectionFiche("Joueur", [blocPhoto, el("div", { class: "fp-grille" }, [champFiche("Prénom", f.prenom), champFiche("Nom", f.nom),
        champFiche("Poste", f.poste), champFiche("Statut", f.statut),
        champFiche("Date de naissance", f.naissance), champFiche("Âge (si pas de date)", f.age),
        champFiche("Nationalité", f.nationalite), champFiche("Joueur formé localement (JFL)", f.jfl),
        champFiche("Téléphone", f.tel), champFiche("E-mail", f.email),
        suivi ? champFiche("Suivi par", suivi) : null, champFiche("Note", blocNote)])]),
      sectionFiche("Profil sportif", [el("div", { class: "fp-grille" }, [champFiche("Taille (cm)", f.taille), champFiche("Main", f.main),
        champFiche("Hauteur d'attaque (cm)", f.attaque), champFiche("Hauteur au contre (cm)", f.contre),
        champFiche("Équipe actuelle", f.equipe), champFiche("Division", f.division),
        champFiche("Fin de contrat", f.fin_contrat), champFiche("Comment on l'a repéré", f.source),
        champFiche("Profil Volleybox (lien)", f.volleybox, "large")])]),
      sectionFiche("Ce qu'il apporte", [champFiche("Points forts", f.forts, "large"), champFiche("Points à travailler", f.faibles, "large")]),
      sectionFiche("Capacités (notes sur 20)", [el("p", { class: "aide-champ", text: "20 = exceptionnel, 10 = dans la moyenne du niveau. Une case vide garde la note calculée sur ses statistiques (en gris) ; ta note la remplace dans sa fiche de championnat." }),
        blocCapa, champFiche("D'où viennent ces notes", sourceCapa, "large")]),
      sectionFiche("Vidéos", [videos.bloc]),
      rech ? sectionFiche("Saisons dans ses anciens clubs", [el("p", { class: "aide-champ", text: "Trouvées par la recherche (sources publiques) : corrige, ajoute ou retire une saison." }), saisonsRech.bloc]) : null,
      rech ? sectionFiche("Faits, sélections et sources", [champFiche("Ce qu'on sait de lui", faitsRech, "large")]) : null,
      sectionFiche("Statistiques notées à la main", [stats.bloc]),
      sectionFiche("Conditions demandées", [el("div", { class: "fp-grille" }, [champFiche("Prix demandé (€ net / mois)", f.prix), champFiche("Nombre de mois", f.mois),
        champFiche("Avantages demandés", f.avantages, "large")]), (function () {
          var total = el("p", { class: "aide-champ" });
          var calc = function () { var p = +f.prix.value || 0, m = +f.mois.value || 0; total.textContent = p && m ? "Soit " + eurosJ(p * m) + " sur la saison, hors avantages et frais d'agent." : ""; };
          f.prix.addEventListener("input", calc); f.mois.addEventListener("input", calc); calc();
          return total;
        })()]),
      sectionFiche("Agent", [el("div", { class: "fp-grille" }, [champFiche("Nom", f.ag_nom), champFiche("Agence", f.ag_agence),
        champFiche("Téléphone", f.ag_tel), champFiche("E-mail", f.ag_email), champFiche("Commission de l'agent", f.frais, "large")])]),
      sectionFiche("Suivi", [el("div", { class: "fp-grille" }, [champFiche("Prochaine action", f.action, "large"), champFiche("Pour le", f.actionLe)]),
        champFiche("Notes", f.notes, "large")]),
      el("div", { class: "fp-actions" }, [
        el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
        el("button", { type: "button", class: "btn-texte", text: "En faire une tâche", onclick: function () {
          creerTache({ titre: (f.action.value.trim() || "Suivre") + " – " + nomJoueur(j), activite_id: j.activite_id, echeance: f.actionLe.value || isoJour(new Date()), priorite: "moyenne" });
        } }),
        el("button", { type: "button", class: "btn-texte danger", text: "Supprimer la fiche", onclick: function () {
          if (!confirm(S.invite ? "Demander à Antonin de supprimer la fiche de « " + nomJoueur(j) + " » ?" : "Supprimer la fiche de « " + nomJoueur(j) + " » ?")) return;
          if (S.invite) { db.from("joueurs").delete().eq("id", j.id).then(verifier).then(function () { signaler("Suppression envoyée à Antonin pour validation"); }); return; }
          S.joueurs = S.joueurs.filter(function (x) { return x.id !== j.id; }); S.joueurOuvert = null;
          db.from("joueurs").delete().eq("id", j.id).then(verifier); dessiner();
        } })
      ])
    ]);
    // Documents analysés par l'IA, en haut du formulaire (on dépose, puis on vérifie les cases en dessous)
    form.insertBefore(window.DocumentsIA({ db: db, capacites: CAPACITES, invite: S.invite,
      form: form, sourceCapa: sourceCapa,
      champs: { prenom: f.prenom, nom: f.nom, poste: f.poste, nationalite: f.nationalite, date_naissance: f.naissance, age: f.age, taille: f.taille, main: f.main,
        hauteur_attaque: f.attaque, hauteur_contre: f.contre, club_actuel: f.equipe, division: f.division, fin_contrat: f.fin_contrat, volleybox: f.volleybox,
        telephone: f.tel, email: f.email, agent_nom: f.ag_nom, agent_agence: f.ag_agence, agent_telephone: f.ag_tel, agent_email: f.ag_email,
        agent_commission: f.frais, prix_mensuel: f.prix, nombre_mois: f.mois, avantages: f.avantages },
      saisons: saisonsRech ? { editeur: saisonsRech, cles: { saison: "saison", club: "club", ligue: "ligue", m: "matchs", s: "sets", pts: "points", att_pc: "attaque_pc", ace: "aces", blk: "contres", source: "source" } }
        : { editeur: stats, cles: { saison: "saison", matchs: "matchs", sets: "sets", points: "points", attaque: "attaque_pc", reception: "reception_pc", aces: "aces", contres: "contres" } },
      textes: { points_forts: f.forts, points_faibles: f.faibles, faits: faitsRech || f.notes },
      joueur: function () { var lp = lnvDe(j); return { nom: [f.prenom.value, f.nom.value].filter(Boolean).join(" ") || nomJoueur(j), poste: f.poste.value || null, club: f.equipe.value || (lp && lp.club) || null, annee: lp && lp.annee || null }; }
    }), form.children[1] || null);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = function (i) { var x = i.value.trim(); return x === "" ? null : x; };
      var n = function (i) { var x = i.value.trim().replace(",", "."); return x === "" || isNaN(+x) ? null : +x; };
      var donnees = Object.assign({}, j.donnees || {}, {
        naissance: v(f.naissance), age: n(f.age), nationalite: v(f.nationalite), jfl: v(f.jfl), tel: v(f.tel), email: v(f.email),
        taille: n(f.taille), main: v(f.main), attaque: n(f.attaque), contre: n(f.contre), equipe: v(f.equipe), division: v(f.division),
        fin_contrat: v(f.fin_contrat), source: v(f.source), volleybox: lienSur(v(f.volleybox)), mois: n(f.mois), avantages: v(f.avantages),
        agent: { nom: v(f.ag_nom), agence: v(f.ag_agence), tel: v(f.ag_tel), email: v(f.ag_email), frais: v(f.frais) },
        points_forts: v(f.forts), points_faibles: v(f.faibles), notes: v(f.notes),
        videos: videos.valeur(), stats: stats.valeur(), photo: photoSuivi
      });
      var nCapa = {};
      Object.keys(champsCapa).forEach(function (k) { var x = n(champsCapa[k]); if (x != null) nCapa[k] = Math.max(1, Math.min(20, Math.round(x))); });
      if (v(sourceCapa)) nCapa.source = v(sourceCapa);
      donnees.capacites = Object.keys(nCapa).length ? nCapa : null;
      if (suivi) donnees.suivi_par = suivi.value || null;
      Object.keys(donnees).forEach(function (k) { if (donnees[k] == null) delete donnees[k]; });
      var maj = { prenom: v(f.prenom), nom: v(f.nom) || j.nom, poste: v(f.poste), statut: f.statut.value || "repere", prix: n(f.prix), note: note || null,
        prochaine_action: v(f.action), prochaine_action_le: v(f.actionLe), donnees: donnees };
      enregistrerJoueur(j, maj).then(function () { signaler("Fiche enregistrée"); });
      if (rech) {
        var ns = saisonsRech.valeur(), nf = v(faitsRech);
        var avant = JSON.stringify([rech.saisons || null, rech.faits || null]), apres = JSON.stringify([ns.length ? ns : null, nf]);
        if (avant !== apres) {
          var mr = { joueur_id: rech.joueur_id, nom: nomJoueur(j), saisons: ns.length ? ns : null, faits: nf };
          if (!rech.capacites) mr.capacites = {};
          if (!rech.sources) mr.sources = [];
          db.from("capacites_recherche").upsert(mr, { onConflict: "joueur_id" }).then(verifier).then(function () {
            if (S.invite) return;
            rechercheParId[rech.joueur_id] = Object.assign({}, rech, mr); S.versionRech = (S.versionRech || 0) + 1; if (lieLnv) lieLnv.recherche = rechercheParId[rech.joueur_id]; dessiner();
          });
        }
      }
      S.ongletJoueur = "fiche"; dessiner();
    });
    return form;
  }

  // Échanges avec le joueur ou son agent (gardés dans la fiche) ; fixe aussi la prochaine action
  function echangesJoueur(j) {
    var d = j.donnees || {}, echanges = Array.isArray(d.echanges) ? d.echanges.slice() : [];
    var type = el("select", { "aria-label": "Type d'échange" }, Object.keys(TYPES_ECHANGE).map(function (t) { return el("option", { value: t, text: TYPES_ECHANGE[t] }); }));
    var texte = el("textarea", { rows: "2", placeholder: "Ce qui s'est dit (ex. intéressé, attend une offre avant fin janvier)", "aria-label": "Échange" });
    var suite = el("input", { type: "text", value: j.prochaine_action || "", placeholder: "Prochaine action (ex. Envoyer l'offre)", "aria-label": "Prochaine action" });
    var suiteLe = el("input", { type: "date", value: j.prochaine_action_le || "", "aria-label": "Date de la prochaine action" });
    var raccourcis = el("div", { class: "raccourcis-dates" }, [["Demain", 1], ["Dans 1 semaine", 7], ["Dans 1 mois", 30]].map(function (x) {
      return el("button", { type: "button", class: "puce-choix", text: x[0], onclick: function () { suiteLe.value = isoJour(new Date(Date.now() + x[1] * JOUR)); } });
    }));
    var form = el("form", { class: "noter-echange" }, [el("div", { class: "rangee" }, [type]), texte,
      el("p", { class: "etiquette", text: "Et ensuite" }), el("div", { class: "rangee" }, [suite, suiteLe]), raccourcis,
      el("button", { type: "submit", class: "btn-plein", text: "Noter l'échange" })]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var t = texte.value.trim(), maj = { prochaine_action: suite.value.trim() || null, prochaine_action_le: suiteLe.value || null };
      var change = maj.prochaine_action !== (j.prochaine_action || null) || maj.prochaine_action_le !== (j.prochaine_action_le || null);
      if (!t && !change) { signaler("Écris ce qui s'est dit, ou la prochaine action"); return; }
      if (t) { echanges.unshift({ le: new Date().toISOString(), type: type.value, texte: t, par: S.moi || null }); maj.donnees = Object.assign({}, d, { echanges: echanges }); }
      if (t && j.statut === "repere" && /appel|message|rdv/.test(type.value)) maj.statut = "contacte"; // premier contact : le statut suit
      enregistrerJoueur(j, maj).then(function () { signaler(t ? "Échange noté" : "Prochaine action mise à jour"); });
      dessiner();
    });
    var journal = el("ol", { class: "journal" }, echanges.length ? echanges.map(function (e, i) {
      var le = new Date(e.le), qui = e.par && nomMembre(e.par);
      return el("li", {}, [el("time", { text: fmt(le, le.getFullYear() !== new Date().getFullYear() ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" }) }),
        el("b", { text: (TYPES_ECHANGE[e.type] || e.type) + (qui ? " · " + qui.split(" ")[0] : "") }), el("span", { text: e.texte }),
        el("button", { type: "button", class: "btn-texte danger rc-retirer-echange", text: "Retirer", onclick: function () {
          if (!confirm("Retirer cet échange ?")) return;
          echanges.splice(i, 1); enregistrerJoueur(j, { donnees: Object.assign({}, d, { echanges: echanges }) }); dessiner();
        } })]);
    }) : [el("li", { class: "vide", text: "Pas encore d'échange noté." })]);
    return [form, journal];
  }

  function ligneClient(c, etapes, a) {
    var ouvert = S.ouvert === c.id;
    var j = c.prochaine_action_le ? joursDepuis(lireJour(c.prochaine_action_le)) : null;
    var tete = el("button", { type: "button", class: "client-tete", "aria-expanded": ouvert ? "true" : "false", onclick: function () { S.ouvert = ouvert ? null : c.id; dessiner(); } }, [
      el("b", { text: c.nom }),
      el("span", { class: "puce", text: c.etape || "—" }),
      el("span", { class: "montant", text: c.montant ? nombre(+c.montant, "€") : "" }),
      el("span", { class: "action" }, [c.prochaine_action || "", c.prochaine_action_le ? el("em", { class: j < 0 ? "retard" : j === 0 ? "auj" : "", text: quand(lireJour(c.prochaine_action_le)) }) : null])
    ]);
    if (!ouvert) return el("li", { class: "client" + (S.vientDeBouger === c.id ? " vient-de-bouger" : ""), "data-id": c.id }, [tete]);
    return el("li", { class: "client ouvert" }, [tete, ficheClient(c, etapes, a)]);
  }

  function ficheClient(c, etapes, a) {
    var r = reglages(a);
    var etape = el("select", { "aria-label": "Étape" }, [el("option", { value: "", text: "Étape" })].concat(etapes.map(function (e) { return el("option", { value: e, selected: e === c.etape, text: e }); })));
    var type = el("select", { "aria-label": "Type" }, ["prospect", "client", "partenaire", "fournisseur", "autre"].map(function (t) { return el("option", { value: t, selected: t === c.type, text: t }); }));
    var montant = el("input", { type: "number", step: "any", value: c.montant == null ? "" : c.montant, placeholder: (r.libelle_montant || "Montant") + " €", "aria-label": r.libelle_montant || "Montant" });
    var pm = estPartenaires(a);
    // Suivi des partenaires : pack, saisons, avantages, contacts et entreprise sont dans le bloc partenaire de la fiche
    var champs = (r.champs || []).filter(function (ch) { return !(pm && CHAMPS_PARTENAIRE.indexOf(ch.cle) >= 0) && !(r.besoins && ch.cle === "besoin"); }).map(function (ch) {
      var v = (c.donnees || {})[ch.cle];
      var aide = ch.taux ? " (vide = " + fmtN.format(ch.taux * 100) + " % du prix)" : "";
      return { ch: ch, input: el("input", { type: ch.type === "euros" ? "number" : ch.type === "date" ? "date" : "text", step: "any", value: v == null ? "" : v, placeholder: ch.label + (ch.type === "euros" ? " €" : "") + aide, "aria-label": ch.label,
        title: ch.label + aide }) };
    });
    var listeBesoins = r.besoins ? editeurBesoins(c, r) : null;
    // Commission totale (ex. Berkay : vente + frais), recalculée pendant la saisie ; une case vide prend le taux du projet
    var totalFiche = null;
    if (r.total) {
      var valeurTotal = el("b", {}), detailTotal = el("small", {});
      totalFiche = el("div", { class: "total-fiche", style: "--c:" + a.couleur }, [el("span", { text: r.total.label }), valeurTotal, detailTotal]);
      var recalculer = function () {
        var prix = montant.value === "" ? 0 : +montant.value, morceaux = [];
        var t = r.total.de.reduce(function (somme, cle) {
          var x = champs.filter(function (y) { return y.ch.cle === cle; })[0], v = x ? x.input.value.trim() : valeurChamp(c, cle);
          var n = v === "" || v == null ? (x && x.ch.taux && prix ? Math.round(prix * x.ch.taux) : 0) : +v;
          if (x) morceaux.push(x.ch.label.replace(/^Comm\. /, "").replace(/ TTC$/, "") + " " + fmtN.format(n) + " €");
          return somme + n;
        }, 0);
        valeurTotal.textContent = fmtN.format(Math.round(t)) + " €";
        detailTotal.textContent = morceaux.join(" + ");
      };
      [montant].concat(champs.map(function (x) { return x.input; })).forEach(function (i) { i.addEventListener("input", recalculer); });
      recalculer();
    }
    var ep = pm ? editeurPartenaire(c, a, montant) : null;
    var contact = el("input", { type: "text", value: c.contact || "", placeholder: "Contact (nom, téléphone, e-mail)", "aria-label": "Contact" });
    var action = el("input", { type: "text", value: c.prochaine_action || "", placeholder: "Prochaine action", "aria-label": "Prochaine action" });
    var actionLe = el("input", { type: "date", value: c.prochaine_action_le || "", "aria-label": "Date de la prochaine action" });
    var notes = el("textarea", { rows: "3", placeholder: "Notes", "aria-label": "Notes" }); notes.value = c.notes || "";
    var nom = el("input", { type: "text", class: "nom-fiche", value: c.nom || "", placeholder: "Nom", "aria-label": "Nom", required: true });
    var fiche = pm ? el("form", { class: "fiche fiche-part" }, [
      el("div", { class: "fp-grille" }, [champFiche("Nom affiché", nom), champFiche("Étape", etape)]),
      ep.bloc,
      sectionFiche("Suivi", [el("div", { class: "fp-grille" }, [champFiche("Prochaine action", action, "large"), champFiche("Pour le", actionLe)]),
        champFiche("Notes", notes, "large")]),
      el("div", { class: "fp-actions" }, [
        el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
        el("button", { type: "button", class: "btn-texte", text: "En faire une tâche", onclick: function () {
          creerTache({ titre: (action.value.trim() || "Suivre") + " – " + c.nom, activite_id: c.activite_id, client_id: c.id, echeance: actionLe.value || isoJour(new Date()), priorite: "moyenne" });
        } }),
        el("button", { type: "button", class: "btn-texte danger", text: "Supprimer la fiche", onclick: function () {
          if (!confirm("Supprimer la fiche « " + c.nom + " » et son historique ?")) return;
          S.clients = S.clients.filter(function (x) { return x.id !== c.id; }); S.ouvert = null;
          db.from("clients").delete().eq("id", c.id).then(verifier); dessiner();
        } })
      ])
    ]) : el("form", { class: "fiche" }, [
      el("label", { class: "champ-nom" }, [el("span", { text: "Nom" }), nom]),
      el("div", { class: "rangee" }, [etape, r.champs || pm ? null : type, pm ? null : montant]),
      ep ? ep.bloc : null,
      champs.length ? el("div", { class: "rangee champs" }, champs.map(function (x) { return el("label", {}, [el("span", { text: x.ch.label }), x.input]); })) : null,
      totalFiche,
      r.besoins ? listeBesoins.bloc : null,
      pm ? null : contact, el("div", { class: "rangee" }, [action, actionLe]), notes,
      el("div", { class: "rangee" }, [
        el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
        r.factures ? el("button", { type: "button", class: "btn-texte", text: FACTURATION[a.id] ? "Lancer la facture" : "Créer la facture", onclick: function () {
          var montant = r.total ? totalClient(a, c) : null;
          if (FACTURATION[a.id]) { ouvrirFacturation(a, { affaire: c.nom, client_id: c.id, montant: montant ? Math.round(montant / 1.2 * 100) / 100 : null }); return; }
          creerFacture(a, { client_id: c.id, objet: (r.total ? "Commission d'apport d'affaires – " : "Commission – ") + c.nom, montant_ht: montant || null });
        } }) : null,
        el("button", { type: "button", class: "btn-texte", text: "En faire une tâche", onclick: function () {
          creerTache({ titre: (action.value.trim() || "Suivre") + " – " + c.nom, activite_id: c.activite_id, client_id: c.id, echeance: actionLe.value || isoJour(new Date()), priorite: "moyenne" });
        } }),
        el("button", { type: "button", class: "btn-texte danger", text: "Supprimer la fiche", onclick: function () {
          if (!confirm("Supprimer la fiche « " + c.nom + " » et son historique ?")) return;
          S.clients = S.clients.filter(function (x) { return x.id !== c.id; });
          db.from("clients").delete().eq("id", c.id).then(verifier); dessiner();
        } })
      ])
    ]);
    fiche.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var prix = montant.value === "" ? null : +montant.value;
      var donnees = Object.assign({}, c.donnees || {});
      if (listeBesoins) {
        // Besoins ligne par ligne ; le résumé texte alimente la colonne du tableau, la prime totale le montant si rien n'est saisi
        var lignesB = listeBesoins.valeur();
        donnees.besoins = lignesB;
        donnees.besoin = lignesB.map(function (b) { return b.produit + (b.assureur ? " (" + b.assureur + ")" : ""); }).join(", ") || null;
        var totalPrimes = lignesB.filter(function (b) { return b.statut !== "Refusé"; }).reduce(function (t, b) { return t + (+b.prime || 0); }, 0);
        if (montant.value === "" && totalPrimes) montant.value = totalPrimes;
      }
      champs.forEach(function (x) {
        var v = x.input.value.trim();
        // Commission laissée vide : calculée avec le taux du projet si le prix est connu.
        if (v === "" && x.ch.taux && prix) v = String(Math.round(prix * x.ch.taux));
        if (v === "") delete donnees[x.ch.cle]; else donnees[x.ch.cle] = x.ch.type === "euros" ? +v : v;
      });
      // Une date de signature saisie fait avancer l'étape (ex. Berkay : compromis, puis acte où la commission est due)
      var nouvelleEtape = etape.value || null, avant = nouvelleEtape;
      (r.etapes_auto || []).forEach(function (regle) {
        if (donnees[regle.champ] && !estAbandonne({ etape: nouvelleEtape }) && etapes.indexOf(nouvelleEtape) < etapes.indexOf(regle.etape)) nouvelleEtape = regle.etape;
      });
      var contactTexte = contact.value.trim() || null, leType = type.value;
      if (ep) {
        ep.appliquer(donnees);
        var k = (donnees.contacts || [])[0];
        contactTexte = k ? [k.nom, k.tel, k.email].filter(Boolean).join(" · ") : null;
        leType = estSigne({ etape: nouvelleEtape }) ? "partenaire" : estAbandonne({ etape: nouvelleEtape }) ? c.type : "prospect";
      }
      var maj = { nom: nom.value.trim() || c.nom, etape: nouvelleEtape, type: leType, montant: prix, contact: contactTexte, donnees: donnees,
        prochaine_action: action.value.trim() || null, prochaine_action_le: actionLe.value || null, notes: notes.value.trim() || null };
      Object.assign(c, maj);
      db.from("clients").update(maj).eq("id", c.id).then(verifier).then(function () { signaler(nouvelleEtape !== avant ? "Fiche enregistrée · passée en « " + nouvelleEtape + " »" : "Fiche enregistrée"); });
      S.ouvert = null; S.vientDeBouger = c.id; // la fiche se referme, la ligne reprend sa place mise à jour
      dessiner();
      // La ligne enregistrée a pris sa nouvelle place : on la montre et on la fait briller un instant
      var ligne = app.querySelector('.ligne-affaire[data-id="' + c.id + '"], .client[data-id="' + c.id + '"], .carte-partenaire[data-id="' + c.id + '"], .ligne-part[data-id="' + c.id + '"]');
      if (ligne) { ligne.scrollIntoView({ block: "center", behavior: mouvementReduit ? "auto" : "smooth" }); setTimeout(function () { S.vientDeBouger = null; }, 1600); }
    });
    var hist = S.suivis.filter(function (s) { return s.client_id === c.id; });
    var typeS = el("select", { "aria-label": "Type de suivi" }, Object.keys(TYPES_SUIVI).map(function (t) { return el("option", { value: t, text: TYPES_SUIVI[t] }); }));
    var texteS = el("input", { type: "text", placeholder: "Noter un échange (Entrée)", "aria-label": "Suivi" });
    var formS = el("form", { class: "ajout suivi" }, [typeS, texteS]);
    formS.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!texteS.value.trim()) return;
      db.from("suivis").insert({ activite_id: c.activite_id, client_id: c.id, type: typeS.value, contenu: texteS.value.trim() }).select().single().then(verifier).then(function (res) {
        S.suivis.unshift(res.data); dessiner();
      });
    });
    var journal = el("ol", { class: "journal" }, hist.length ? hist.map(function (s) {
      return el("li", {}, [el("time", { text: fmt(new Date(s.le), { day: "numeric", month: "short" }) }), el("b", { text: TYPES_SUIVI[s.type] || s.type }), el("span", { text: s.contenu })]);
    }) : [el("li", { class: "vide", text: "Pas encore d'échange noté." })]);
    return el("div", { class: "client-corps", onclick: function (ev) { ev.stopPropagation(); } }, [fiche, el("div", { class: "historique" }, [el("p", { class: "etiquette", text: "Historique" }), formS, journal]),
      r.recommandations ? tableauRecommandations(c) : null]);
  }

  // ---------- Fiche partenaire (Harnes) : pack, saisons, avantages, contacts et entreprise, tout se modifie ici ----------
  // Packs 2026-2027 du site du club et de l'appli (3 décembre 2026, demande d'Antonin) ; mécénat sur mesure
  var COULEURS_PACK = { "Basic": "#7a838e", "Club": "#2c5d8f", "Business": "#111111", "Premium": "#c8141b", "Mécénat": "#7b5ea7" };
  var PRIX_PACK = { "Basic": 3000, "Club": 8000, "Business": 15000, "Premium": 25000 };
  // Une couleur par partenaire (3 décembre 2026) : automatique d'après la fiche, ou choisie dans la fiche (donnees.couleur)
  var PALETTE_PARTENAIRES = ["#d9480f", "#c2255c", "#9c36b5", "#6741d9", "#3b5bdb", "#1971c2", "#0c8599", "#099268",
    "#2f9e44", "#66a80f", "#e67700", "#a5602b", "#5c7cfa", "#e8590c", "#ae3ec9", "#495057"];
  // Le soir même, Antonin a précisé : la couleur dit QUI suit le partenaire (donnees.suivi_par), avec les couleurs des tâches ; gris = personne
  function suiviPar(c) { var id = ((c && c.donnees) || {}).suivi_par; return id && nomMembre(id) ? id : null; }
  function couleurPartenaire(c) {
    var id = suiviPar(c);
    return id ? couleurMembre(id) : "#9a968f";
  }
  function pastilleSuivi(c) {
    var id = suiviPar(c);
    return id ? pastillePour({ pour: id }) : null;
  }
  var AVANTAGES_PARTENAIRE = ["Visibilité terrain", "Communication digitale", "Places VIP", "Animation de match"];
  // Fiche soignée (2 décembre 2026) : sections titrées, chaque champ avec son intitulé au-dessus
  function sectionFiche(titre, contenu) { return el("section", { class: "fp-section" }, [el("h4", { class: "fp-titre", text: titre })].concat(contenu)); }
  function champFiche(libelle, saisie, cls) { return el("label", { class: "fp-champ" + (cls ? " " + cls : "") }, [el("span", { text: libelle }), saisie]); }
  // Contacts : une carte par personne (nom, fonction, téléphone, e-mail), ajout et retrait libres
  function editeurContacts(liste) {
    var corps = el("div", { class: "fp-contacts" });
    var ajouter = function (k) {
      var saisie = function (cle, ph, type) { return el("input", { type: type || "text", value: k[cle] || "", placeholder: ph, "data-cle": cle }); };
      var carte = el("div", { class: "fp-contact" }, [
        el("div", { class: "fp-grille" }, [champFiche("Nom", saisie("nom", "Prénom Nom")), champFiche("Fonction", saisie("fonction", "Ex. Directeur commercial")),
          champFiche("Téléphone", saisie("tel", "06 …", "tel")), champFiche("E-mail", saisie("email", "nom@entreprise.fr", "email"))]),
        el("button", { type: "button", class: "fp-retirer", title: "Retirer ce contact", "aria-label": "Retirer ce contact", text: "Retirer", onclick: function () { carte.remove(); } })]);
      corps.appendChild(carte);
    };
    (liste || []).forEach(ajouter);
    if (!(liste || []).length) ajouter({});
    return {
      bloc: el("div", {}, [corps, el("button", { type: "button", class: "fp-ajout", text: "+ Ajouter un contact", onclick: function () { ajouter({}); } })]),
      valeur: function () {
        return Array.prototype.map.call(corps.children, function (carte) {
          var k = {}; Array.prototype.forEach.call(carte.querySelectorAll("input"), function (i) { k[i.dataset.cle] = i.value.trim() || null; }); return k;
        }).filter(function (k) { return k.nom || k.email || k.tel; });
      }
    };
  }
  var CHAMPS_PARTENAIRE = ["pack", "nature", "avantages", "cloture", "saison_precedente", "saison_suivante", "description", "contacts", "entreprise", "appli_nom", "couleur", "suivi_par"];
  function editeurPartenaire(c, a, montant) {
    var d = c.donnees || {};
    var packs = Object.keys(COULEURS_PACK);
    if (d.pack && packs.indexOf(d.pack) < 0) packs.push(d.pack);
    var pack = el("select", { "aria-label": "Pack" }, [el("option", { value: "", text: "Pack à choisir" })].concat(packs.map(function (x) { return el("option", { value: x, selected: x === d.pack, text: x === "Mécénat" ? "Mécénat (sur mesure)" : "Pack " + x + (PRIX_PACK[x] ? " · " + fmtN.format(PRIX_PACK[x]) + " €" : "") }); })));
    // Un pack choisi remplit le montant 2026-2027 s'il est vide
    pack.addEventListener("change", function () { if (PRIX_PACK[pack.value] && montant.value === "") montant.value = PRIX_PACK[pack.value]; });
    var pastille = el("span", { class: "hs-pack" });
    var majPastille = function () { pastille.textContent = pack.value ? (pack.value === "Mécénat" ? "Mécénat" : "Pack " + pack.value) : "Sans pack"; pastille.style.setProperty("--p", COULEURS_PACK[pack.value] || "#8f8c85"); };
    pack.addEventListener("change", majPastille); majPastille();
    var cloture = el("input", { type: "date", value: d.cloture || "", "aria-label": "Fin du contrat", title: "Fin du contrat" });
    var nature = el("select", { "aria-label": "Nature du partenariat" }, [el("option", { value: "", text: "Nature à choisir" })].concat(Object.keys(NATURES).map(function (k) {
      return el("option", { value: k, selected: d.nature === k, text: NATURES[k] + (k === "services" ? " (prestations, produits)" : k === "mixte" ? " (argent et services)" : " (argent versé)") });
    })));
    var euros = function (v, label) { return el("input", { type: "number", step: "any", class: "saisie-montant", value: v == null ? "" : v, placeholder: "—", "aria-label": label }); };
    var avant = euros(d.saison_precedente, "Montant 2025-2026"), apres = euros(d.saison_suivante, "Montant 2027-2028 prévu");
    montant.classList.add("saisie-montant"); montant.placeholder = "—";
    var nouveau = el("input", { type: "checkbox", checked: d.nouveau ? true : null });
    var saisons = el("div", { class: "hs-saisons" }, [
      el("label", {}, [el("small", { text: "2025-2026" }), avant, el("span", { class: "case-nouveau" }, [nouveau, " nouveau partenaire"])]),
      el("label", { class: "courante" }, [el("small", { text: "2026-2027" }), montant]),
      el("label", {}, [el("small", { text: "2027-2028 prévu" }), apres])
    ]);
    var choisis = String(d.avantages || "").split(", ").filter(Boolean);
    var tous = AVANTAGES_PARTENAIRE.concat(choisis.filter(function (x) { return AVANTAGES_PARTENAIRE.indexOf(x) < 0; }));
    var avantages = el("div", { class: "hs-avantages choix" }, tous.map(function (x) {
      var b = el("button", { type: "button", class: choisis.indexOf(x) >= 0 ? "actif" : "", "aria-pressed": choisis.indexOf(x) >= 0 ? "true" : "false", text: x });
      b.addEventListener("click", function () { var on = !b.classList.contains("actif"); b.classList.toggle("actif", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
      return b;
    }));
    var contacts = editeurContacts(d.contacts);
    var ent = d.entreprise || {};
    var champE = function (cle, ph) { return el("input", { type: "text", value: ent[cle] || "", placeholder: ph, "aria-label": ph }); };
    var entNom = champE("nom", "Ex. Garage Dupont SAS"), entVille = champE("ville", "Ex. Lens"), entSite = champE("site", "www…"), entTel = champE("tel", "03 …");
    var entActivite = el("textarea", { rows: "2", placeholder: "Ce que fait l'entreprise. Ex. Concession automobile, vente et entretien de véhicules neufs et d'occasion", "aria-label": "Métier, activité" });
    entActivite.value = ent.activite || "";
    var description = el("textarea", { rows: "3", placeholder: "Ce qui a été promis dans le contrat", "aria-label": "Contrat et contreparties" }); description.value = d.description || "";
    // Lien avec l'appli du club : automatique par le nom ; sinon on choisit l'entreprise parmi celles que la synchro n'a pas reconnues
    var club = (a.reglages || {}).appli_club || {}, p = presencePartenaire(c);
    var choixAppli = (club.sans_fiche || []).slice();
    if (d.appli_nom && choixAppli.indexOf(d.appli_nom) < 0) choixAppli.unshift(d.appli_nom);
    var lienAppli = (choixAppli.length || d.appli_nom) && !(p && p.dans_appli && !d.appli_nom) ? el("select", { "aria-label": "Entreprise dans l'appli du club" },
      [el("option", { value: "", text: "Pas encore reliée à l'appli du club" })].concat(choixAppli.map(function (n) { return el("option", { value: n, selected: n === d.appli_nom, text: n }); }))) : null;
    // Suivi par : Antonin, Yannick, Arnaud (couleurs des tâches) ou personne
    var suiviChoisi = suiviPar(c) || "";
    var suivi = el("div", { class: "groupe-choix fp-suivi", role: "radiogroup", "aria-label": "Suivi par" });
    var dessinerSuivi = function () {
      suivi.textContent = "";
      membresDuProjet(a.id).map(function (m) { return [m.user_id, (m.nom || "Membre").split(" ")[0], couleurMembre(m.user_id)]; })
        .concat([["", "Personne", null]]).forEach(function (x) {
          var actif = x[0] === suiviChoisi;
          suivi.appendChild(el("button", { type: "button", class: "puce-choix puce-personne" + (actif ? " actif" : ""), role: "radio", "aria-checked": actif ? "true" : "false",
            style: x[2] ? "--m:" + x[2] : null, onclick: function () { suiviChoisi = x[0]; dessinerSuivi(); } }, [x[2] ? el("i", { "aria-hidden": "true" }) : null, x[1]]));
        });
    };
    dessinerSuivi();
    var bloc = el("div", { class: "hs-fiche fp", style: "--c:" + a.couleur }, [
      sectionFiche("Partenariat", [
        membresDuProjet(a.id).length > 1 ? champFiche("Suivi par", suivi, "large") : null,
        el("div", { class: "fp-grille trois" }, [champFiche("Pack", pack), champFiche("Nature", nature), champFiche("Fin du contrat", cloture)]),
        saisons]),
      sectionFiche("Entreprise", [
        el("div", { class: "fp-grille" }, [champFiche("Raison sociale", entNom, "large"), champFiche("Métier, activité", entActivite, "large"),
          champFiche("Ville", entVille), champFiche("Téléphone", entTel), champFiche("Site internet", entSite, "large")])]),
      sectionFiche("Contacts", [contacts.bloc]),
      sectionFiche("Avantages", [avantages]),
      sectionFiche("Contrat et contreparties", [description]),
      lienAppli ? sectionFiche("Appli du club", [champFiche("Nom dans l'appli", lienAppli, "large"),
        el("p", { class: "aide-champ", text: "Si le nom diffère de celui de l'appli : choisis-le ici, ses inscriptions aux matchs apparaîtront au prochain passage de la synchro." })]) : null
    ]);
    var nombreOuNul = function (i) { return i.value === "" ? null : +i.value; };
    return { bloc: bloc, appliquer: function (donnees) {
      donnees.pack = pack.value || null;
      donnees.cloture = cloture.value || null;
      donnees.nature = nature.value || null;
      donnees.saison_precedente = nombreOuNul(avant);
      donnees.saison_suivante = nombreOuNul(apres);
      donnees.nouveau = nouveau.checked || null;
      donnees.avantages = Array.prototype.filter.call(avantages.children, function (b) { return b.classList.contains("actif"); }).map(function (b) { return b.textContent; }).join(", ") || null;
      donnees.contacts = contacts.valeur();
      var e = { nom: entNom.value.trim() || null, activite: entActivite.value.trim() || null, ville: entVille.value.trim() || null, site: entSite.value.trim() || null, tel: entTel.value.trim() || null };
      donnees.entreprise = e.nom || e.activite || e.ville || e.site || e.tel ? e : null;
      donnees.description = description.value.trim() || null;
      if (lienAppli) donnees.appli_nom = lienAppli.value || null;
      donnees.suivi_par = suiviChoisi || null;
      delete donnees.couleur;
    } };
  }

  // ---------- Besoins d'un client, ligne par ligne, choisis dans le catalogue du projet (Evoa : produits du DER) ----------
  function besoinsDe(c) {
    var d = c.donnees || {};
    if (Array.isArray(d.besoins)) return d.besoins.map(function (b) { return Object.assign({}, b); });
    // Reprise de l'ancien champ texte : « Prévoyance (UNIM), assurance de prêt » -> une ligne par besoin
    return String(d.besoin || "").split(/,|\s\/\s/).map(function (x) { return x.trim(); }).filter(Boolean).map(function (x) {
      var m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(x), nom = m ? m[1] : x;
      var devis = /^devis\s+(.+)$/i.exec(nom); // « Devis Abeille » : l'assureur est connu, le produit reste à préciser
      return { produit: devis ? "" : produitDuCatalogue(nom), assureur: m ? m[2] : devis ? devis[1] : "", prime: null, statut: devis ? "Devis en cours" : "À étudier" };
    });
  }
  // Rapproche un libellé libre d'un produit du catalogue Evoa (« assurance de prêt » -> « Assurance emprunteur »)
  var ALIAS_PRODUITS = [[/pr[eê]t|emprunt/i, "Assurance emprunteur"], [/^pno|non occupant/i, "Propriétaire non occupant (PNO)"], [/habitation|mrh/i, "Multirisque habitation"],
    [/pr[ée]voyance collective/i, "Prévoyance collective"], [/sant[ée] collective|mutuelle collective/i, "Santé collective"], [/mutuelle|compl[ée]mentaire sant/i, "Complémentaire santé"],
    [/^per\b|[ée]pargne retraite/i, "Plan d'épargne retraite (PER)"], [/assurance[- ]vie/i, "Assurance-vie"], [/auto|voiture/i, "Assurance auto"], [/d[ée]cennale/i, "Décennale"],
    [/rc pro|responsabilit[ée] civile/i, "Responsabilité civile professionnelle"], [/^gav|accidents? de la vie/i, "Garantie des accidents de la vie (GAV)"], [/pr[ée]voyance/i, "Prévoyance"]];
  function produitDuCatalogue(nom) {
    for (var i = 0; i < ALIAS_PRODUITS.length; i++) if (ALIAS_PRODUITS[i][0].test(nom)) return ALIAS_PRODUITS[i][1];
    return nom.charAt(0).toUpperCase() + nom.slice(1);
  }
  function editeurBesoins(c, r) {
    var lignes = besoinsDe(c), corps = el("div", { class: "besoins-lignes" }), total = el("span", { class: "besoins-total" });
    var statuts = r.statuts_besoin || ["À étudier", "Devis en cours", "Devis présenté", "Signé", "Refusé"];
    var choixProduit = function (valeur) {
      var connus = [], s = el("select", { class: "cellule", "aria-label": "Produit" }, [el("option", { value: "", text: "Choisir un produit…" })].concat((r.produits || []).map(function (g) {
        return el("optgroup", { label: g.famille }, g.produits.map(function (p) { connus.push(p); return el("option", { value: p, text: p }); }));
      })));
      if (valeur && connus.indexOf(valeur) < 0) s.appendChild(el("option", { value: valeur, text: valeur }));
      s.value = valeur || "";
      return s;
    };
    var majTotal = function () {
      var t = lignes.filter(function (b) { return b.statut !== "Refusé"; }).reduce(function (s, b) { return s + (+b.prime || 0); }, 0);
      total.textContent = t ? "Primes : " + fmtN.format(Math.round(t)) + " € / an" : "";
    };
    var dessinerLignes = function () {
      corps.textContent = "";
      lignes.forEach(function (b, i) {
        var produit = choixProduit(b.produit);
        var assureur = el("input", { type: "text", class: "cellule", value: b.assureur || "", placeholder: "Assureur", list: "assureurs-" + c.id, "aria-label": "Assureur" });
        var prime = el("input", { type: "number", step: "any", class: "cellule", value: b.prime == null ? "" : b.prime, placeholder: "Prime / an €", "aria-label": "Prime par an" });
        var statut = el("select", { class: "cellule statut-besoin", "aria-label": "Statut" }, statuts.map(function (x) { return el("option", { value: x, selected: x === b.statut, text: x }); }));
        statut.dataset.statut = b.statut || statuts[0];
        produit.addEventListener("change", function () { b.produit = produit.value; });
        assureur.addEventListener("input", function () { b.assureur = assureur.value.trim(); });
        prime.addEventListener("input", function () { b.prime = prime.value === "" ? null : +prime.value; majTotal(); });
        statut.addEventListener("change", function () { b.statut = statut.value; statut.dataset.statut = statut.value; majTotal(); });
        corps.appendChild(el("div", { class: "besoin-ligne" }, [produit, assureur, prime, statut,
          el("button", { type: "button", class: "btn-texte danger", "aria-label": "Retirer ce besoin", title: "Retirer", text: "×", onclick: function () { lignes.splice(i, 1); dessinerLignes(); majTotal(); } })]));
      });
      if (!lignes.length) corps.appendChild(el("p", { class: "vide", text: "Aucun besoin noté : ajoutez-en un ci-dessous." }));
    };
    dessinerLignes(); majTotal();
    var bloc = el("div", { class: "besoins" }, [
      el("div", { class: "besoins-tete" }, [el("span", { class: "etiquette", text: "Besoins" }), total]),
      corps,
      el("datalist", { id: "assureurs-" + c.id }, (r.assureurs || []).map(function (x) { return el("option", { value: x }); })),
      el("button", { type: "button", class: "btn-contour petit ajout-besoin", text: "+ Ajouter un besoin", onclick: function () {
        lignes.push({ produit: "", assureur: "", prime: null, statut: statuts[0] }); dessinerLignes();
        var d = corps.querySelectorAll(".besoin-ligne select"); if (d.length) d[d.length - 2].focus();
      } })
    ]);
    return { bloc: bloc, valeur: function () { return lignes.filter(function (b) { return b.produit; }); } };
  }

  // ---------- Production d'Evoa (= sa facturation), au format du « TABLEAU DE PROD » ----------
  var MOIS_LONGS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
  var MOIS_COURTS = ["Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];
  var MONTANTS_PROD = [["pp", "PP"], ["pu_uc", "PU UC"], ["pu_fe", "PU FE"], ["structure", "Structure"], ["iard", "IARD"]];
  // Mêmes calculs que la base (colonnes calculées) pour l'affichage immédiat pendant la saisie
  function calculProd(x) {
    var base = MONTANTS_PROD.reduce(function (t, m) { return t + (+x[m[0]] || 0); }, 0), com = base * (+x.taux || 0), acp = com * (x.taux_acp == null ? 0.1 : +x.taux_acp);
    var commercial = (com - acp) * 0.8, associe = commercial * (+x.taux_associe || 0); // l'associé touche une part de la commission d'Antonin
    return { base: base, com_cab: com, acp: acp, commercial: commercial, evoa: (com - acp) * 0.2, part_associe: associe, net: commercial - associe };
  }
  function sectionProduction(a) {
    var tout = (S.production || []).filter(function (x) { return x.activite_id === a.id; }), an = new Date().getFullYear();
    var annees = Array.from(new Set(tout.map(function (x) { return x.annee; }).concat([an, an + 1]))).sort();
    if (!S.prodAnnee || annees.indexOf(S.prodAnnee) < 0) S.prodAnnee = tout.some(function (x) { return x.annee === an; }) ? an : (tout.length ? tout[tout.length - 1].annee : an);
    var dAnnee = tout.filter(function (x) { return x.annee === S.prodAnnee; });
    var mois = S.prodMois || 0, lignes = mois ? dAnnee.filter(function (x) { return x.mois === mois; }) : dAnnee;
    var somme = function (l, k) { return l.reduce(function (t, x) { var c = calculProd(x); return t + (k in c ? c[k] : +x[k] || 0); }, 0); };
    var euros = function (v) { return fmtN.format(Math.round(v)) + " €"; };
    var periode = (mois ? MOIS_LONGS[mois - 1] + " " : "") + S.prodAnnee;

    var onglets = el("div", { class: "vues" }, annees.map(function (y) {
      return el("button", { type: "button", role: "tab", "aria-selected": y === S.prodAnnee ? "true" : "false", text: String(y), onclick: function () { S.prodAnnee = y; S.prodMois = 0; avecTransition(dessiner, "jour"); } });
    }));
    var puces = el("div", { class: "mois-prod" }, [el("button", { type: "button", "aria-pressed": !mois ? "true" : "false", text: "Toute l'année", onclick: function () { S.prodMois = 0; dessiner(); } })]
      .concat(MOIS_LONGS.map(function (nm, i) {
        var n = dAnnee.filter(function (x) { return x.mois === i + 1; }).length;
        return el("button", { type: "button", class: n ? "plein" : "", "aria-pressed": mois === i + 1 ? "true" : "false", onclick: function () { S.prodMois = i + 1; dessiner(); } },
          [MOIS_COURTS[i], n ? el("small", { text: String(n) }) : null]);
      })));
    var associes = reglages(a).associes || [], versAssocies = somme(lignes, "part_associe");
    var chiffres = el("div", { class: "chiffres-prod" }, [
      ["Primes", euros(somme(lignes, "base")), lignes.length + " contrat" + (lignes.length > 1 ? "s" : "")], ["COM CAB", euros(somme(lignes, "com_cab")), "commission du cabinet"],
      ["Votre part", euros(somme(lignes, "net")), "80 % après ACP" + (versAssocies ? ", moins les associés" : "")], ["Part EVOA", euros(somme(lignes, "evoa")), "20 % après ACP"],
      ["ACP", euros(somme(lignes, "acp")), ""], ["Associés", euros(versAssocies), versAssocies ? "reversé sur vos dossiers" : "aucun dossier partagé"]
    ].map(function (k, i) { return el("div", { class: i === 2 ? "mise-en-avant" : "" }, [el("span", { text: k[0] }), el("b", { text: k[1] }), k[2] ? el("small", { text: k[2] }) : null]); }));
    // Histogramme : votre part mois par mois
    var parMois = MOIS_LONGS.map(function (nm, i) { return somme(dAnnee.filter(function (x) { return x.mois === i + 1; }), "net"); });
    var max = Math.max.apply(null, parMois.concat([1]));
    var histo = el("div", { class: "histo-prod", "aria-label": "Votre part par mois" }, parMois.map(function (v, i) {
      return el("button", { type: "button", class: "barre-mois" + (mois === i + 1 ? " choisie" : ""), title: MOIS_LONGS[i] + " : " + euros(v), onclick: function () { S.prodMois = i + 1; dessiner(); } },
        [el("i", { style: "height:" + Math.max(2, v / max * 100) + "%" }), el("small", { text: MOIS_LONGS[i].slice(0, 1) })]);
    }));

    // Tableau éditable comme l'Excel : chaque case s'enregistre à la sortie, les commissions se recalculent
    var cases = function (x) {
      var calc = calculProd(x), ligne;
      var maj = function (champ, valeur) {
        var m = {}; if (typeof champ === "object") m = champ; else m[champ] = valeur; Object.assign(x, m);
        var c2 = calculProd(x);
        ["com_cab", "acp", "commercial", "evoa", "part_associe", "net"].forEach(function (k) { var td = ligne.querySelector('[data-calc="' + k + '"]'); if (td) td.textContent = c2[k] ? fmtN.format(Math.round(c2[k] * 100) / 100) : "–"; });
        db.from("production").update(m).eq("id", x.id).then(verifier);
      };
      var texte = function (champ, place, liste) {
        return el("td", {}, [el("input", { type: "text", class: "cellule", value: x[champ] || "", placeholder: place, list: liste || null, "aria-label": place, onchange: function (ev) { maj(champ, ev.target.value.trim() || null); } })]);
      };
      var nombre = function (champ, place, pct) {
        var v = x[champ] == null ? "" : pct ? Math.round(x[champ] * 1000) / 10 : x[champ];
        return el("td", { class: "nb" }, [el("input", { type: "number", step: "any", class: "cellule", value: v, "aria-label": place,
          onchange: function (ev) { var t = ev.target.value; maj(champ, t === "" ? null : pct ? +t / 100 : +t); } })]);
      };
      var calcule = function (k) { return el("td", { class: "nb calc", "data-calc": k, text: calc[k] ? fmtN.format(Math.round(calc[k] * 100) / 100) : "–" }); };
      ligne = el("tr", {}, [
        el("td", {}, [el("select", { class: "cellule", "aria-label": "Mois", onchange: function (ev) { maj("mois", +ev.target.value); dessiner(); } },
          MOIS_LONGS.map(function (nm, i) { return el("option", { value: String(i + 1), selected: x.mois === i + 1, text: nm }); }))]),
        texte("client", "Client"), texte("compagnie", "Compagnie", "assureurs-prod"), texte("risque", "Risque", "risques-prod"),
        nombre("pp", "PP"), nombre("pu_uc", "PU UC"), nombre("pu_fe", "PU FE"), nombre("structure", "Structure"), nombre("iard", "IARD"),
        nombre("taux", "Taux %", true), calcule("com_cab"), nombre("taux_acp", "ACP %", true), calcule("acp"), calcule("commercial"), calcule("evoa"),
        // Associé : choisi dans la liste des réglages, son taux habituel se pose tout seul (modifiable)
        el("td", {}, [el("select", { class: "cellule", "aria-label": "Associé", onchange: function (ev) {
          var nom = ev.target.value || null, as = associes.find(function (y) { return y.nom === nom; });
          maj({ associe: nom, taux_associe: nom ? (as ? as.taux : x.taux_associe) : null }); dessiner();
        } }, [el("option", { value: "", text: "—" })].concat(associes.map(function (y) { return y.nom; }).concat(x.associe && !associes.some(function (y) { return y.nom === x.associe; }) ? [x.associe] : [])
          .map(function (nom) { return el("option", { value: nom, selected: x.associe === nom, text: nom }); })))]),
        nombre("taux_associe", "Taux associé %", true), calcule("part_associe"), calcule("net"),
        texte("contrat", "N° contrat"),
        el("td", {}, [el("input", { type: "date", class: "cellule", value: x.date_effet || "", min: "2015-01-01", max: "2099-12-31", "aria-label": "Date d'effet", onchange: function (ev) { maj("date_effet", ev.target.value || null); } })]),
        el("td", {}, [el("button", { type: "button", class: "btn-texte danger", text: "×", title: "Supprimer la ligne", "aria-label": "Supprimer la ligne", onclick: function () {
          if (!confirm("Supprimer la ligne " + (x.client || "") + " " + (x.risque || "") + " ?")) return;
          S.production = S.production.filter(function (y) { return y.id !== x.id; });
          db.from("production").delete().eq("id", x.id).then(verifier); dessiner();
        } })])
      ]);
      return ligne;
    };
    var entetes = ["Période", "Client", "Compagnie", "Risque", "PP", "PU UC", "PU FE", "Structure", "IARD", "Taux", "COM CAB", "Taux ACP", "ACP", "Commercial", "EVOA", "Associé", "Taux assoc.", "Part associé", "Votre net", "N° contrat", "Date effet", ""];
    var totaux = el("tr", { class: "total-prod" }, entetes.map(function (h, j) {
      var k = { 4: "pp", 5: "pu_uc", 6: "pu_fe", 7: "structure", 8: "iard", 10: "com_cab", 12: "acp", 13: "commercial", 14: "evoa", 17: "part_associe", 18: "net" }[j];
      return el("td", { class: k ? "nb" : "", text: j === 0 ? "Total" : k ? fmtN.format(Math.round(somme(lignes, k))) : "" });
    }));
    var risques = Array.from(new Set(tout.map(function (x) { return x.risque; }).filter(Boolean).concat(((reglages(a).produits || []).reduce(function (t, g) { return t.concat(g.produits); }, [])))));
    var assureurs = Array.from(new Set(tout.map(function (x) { return x.compagnie; }).filter(Boolean).concat(reglages(a).assureurs || [])));
    var ajouter = el("button", { type: "button", class: "btn-plein petit", text: "+ Nouvelle ligne", onclick: function () {
      var m = mois || (S.prodAnnee === an ? new Date().getMonth() + 1 : 1);
      db.from("production").insert({ activite_id: a.id, annee: S.prodAnnee, mois: m, taux_acp: 0.1 }).select().single().then(verifier).then(function (r) {
        S.production.push(r.data); dessiner();
        var champs = app.querySelectorAll('.tableau-prod input[aria-label="Client"]'); if (champs.length) champs[champs.length - 1].focus();
      });
    } });
    var exporter = function (seulMois) {
      var l = (seulMois ? dAnnee.filter(function (x) { return x.mois === seulMois; }) : dAnnee).slice().sort(function (x, y) { return x.mois - y.mois; });
      var nomP = (seulMois ? MOIS_LONGS[seulMois - 1] + " " : "") + S.prodAnnee;
      return exporterExcel({
        projet: a.id, titre: "Production " + nomP, fichier: "Production EVOA " + (seulMois ? S.prodAnnee + "-" + String(seulMois).padStart(2, "0") : S.prodAnnee) + ".xlsx",
        sousTitre: "Tableau de production · " + l.length + " contrat" + (l.length > 1 ? "s" : "") + " · exporté le " + fmt(new Date(), { day: "numeric", month: "long", year: "numeric" }),
        chiffres: [["Contrats", l.length], ["COM CAB", euros(somme(l, "com_cab"))], ["Votre part", euros(somme(l, "net"))], ["Part EVOA", euros(somme(l, "evoa"))], ["Associés", euros(somme(l, "part_associe"))]],
        colonnes: [{ titre: "Période", largeur: 12 }, { titre: "Client", largeur: 18 }, { titre: "Compagnie", largeur: 14 }, { titre: "Risque", largeur: 22 },
          { titre: "PP", largeur: 12, type: "euros" }, { titre: "PU UC", largeur: 12, type: "euros" }, { titre: "PU FE", largeur: 12, type: "euros" }, { titre: "Structure", largeur: 12, type: "euros" },
          { titre: "IARD", largeur: 12, type: "euros" }, { titre: "Taux", largeur: 8, type: "pct" }, { titre: "COM CAB", largeur: 13, type: "euros" }, { titre: "Taux ACP", largeur: 9, type: "pct" },
          { titre: "ACP", largeur: 11, type: "euros" }, { titre: "Commercial", largeur: 13, type: "euros" }, { titre: "EVOA", largeur: 12, type: "euros" },
          { titre: "Associé", largeur: 18 }, { titre: "Taux associé", largeur: 10, type: "pct" }, { titre: "Part associé", largeur: 13, type: "euros" }, { titre: "Votre net", largeur: 13, type: "euros" },
          { titre: "N° contrat", largeur: 15 }, { titre: "Date effet", largeur: 12, type: "date" }],
        lignes: l.map(function (x) { var c = calculProd(x); return [MOIS_LONGS[x.mois - 1].toUpperCase(), x.client || "", x.compagnie || "", x.risque || "", x.pp, x.pu_uc, x.pu_fe, x.structure, x.iard,
          x.taux, Math.round(c.com_cab * 100) / 100, x.taux_acp, Math.round(c.acp * 100) / 100, Math.round(c.commercial * 100) / 100, Math.round(c.evoa * 100) / 100,
          x.associe || "", x.associe ? x.taux_associe : null, Math.round(c.part_associe * 100) / 100 || null, Math.round(c.net * 100) / 100, x.contrat || "", x.date_effet || ""]; }),
        total: true
      });
    };
    return el("section", { class: "section", id: "s-production" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Production " + periode }), onglets,
        el("div", { class: "actions-prod" }, [mois ? el("button", { type: "button", class: "btn-contour", text: "Excel du mois", onclick: function () { exporter(mois); } }) : null,
          el("button", { type: "button", class: "btn-contour", text: "Excel de l'année", onclick: function () { exporter(0); } })])]),
      puces, el("div", { class: "prod-haut" }, [chiffres, histo]),
      el("div", { class: "liste-notion tableau-prod" }, [el("table", {}, [
        el("thead", {}, [el("tr", {}, entetes.map(function (h) { return el("th", { text: h }); }))]),
        el("tbody", {}, lignes.length ? lignes.slice().sort(function (x, y) { return x.mois - y.mois; }).map(cases).concat([totaux])
          : [el("tr", {}, [el("td", { class: "vide", colspan: String(entetes.length), text: "Aucune ligne pour " + periode + "." })])])
      ])]),
      el("datalist", { id: "assureurs-prod" }, assureurs.map(function (x) { return el("option", { value: x }); })),
      el("datalist", { id: "risques-prod" }, risques.map(function (x) { return el("option", { value: x }); })),
      ajouter
    ]);
  }

  // ---------- Recommandations (parrainage) : les personnes qu'un client recommande, notées à chaque rendez-vous ----------
  var STATUTS_RECO = { "a-appeler": "À appeler", "contacte": "Contacté", "rdv-pris": "RDV pris", "devenu-client": "Devenu client", "sans-suite": "Sans suite" };
  function majReco(x, champ, valeur) {
    var maj = {}; maj[champ] = valeur === "" ? null : valeur;
    if (champ === "nom" && !valeur) return;
    Object.assign(x, maj);
    db.from("recommandations").update(maj).eq("id", x.id).then(verifier);
  }
  // Tableau au format PRT d'Evoa : Recommandeur | Nom | Prénom | Adresse | Tél. | Appelé | RDV | Commentaire (+ date du rendez-vous)
  function appele(x) { return ["contacte", "rdv-pris", "devenu-client"].indexOf(x.statut) >= 0; }
  function rdvPris(x) { return ["rdv-pris", "devenu-client"].indexOf(x.statut) >= 0; }
  function nomClient(id) { var c = S.clients.filter(function (y) { return y.id === id; })[0]; return c ? c.nom : "—"; }
  function ligneReco(x, avecRecommandeur) {
    var cellule = function (champ, type, place) {
      return el("td", {}, [el("input", { type: type || "text", class: "cellule", value: x[champ] || "", placeholder: place, "aria-label": place,
        onchange: function (ev) { majReco(x, champ, ev.target.value.trim()); } })]);
    };
    var coche = function (classe, actif, titre, siCoche, sinon) {
      return el("td", { class: "case-prt " + classe }, [el("input", { type: "checkbox", class: "coche", checked: actif, "aria-label": titre, title: titre,
        onchange: function (ev) { majReco(x, "statut", ev.target.checked ? siCoche : sinon); dessiner(); } })]);
    };
    return el("tr", { class: "reco " + x.statut }, [
      avecRecommandeur ? el("td", { class: "recommandeur", text: nomClient(x.client_id) }) : null,
      cellule("nom", "text", "Nom"), cellule("prenom", "text", "Prénom"), cellule("adresse", "text", "Adresse"), cellule("contact", "tel", "Tél."),
      coche("prt-appele", appele(x), "Appelé", "contacte", "a-appeler"),
      coche("prt-rdv", rdvPris(x), "RDV pris", "rdv-pris", "contacte"),
      cellule("notes", "text", "Commentaire"), cellule("recue_le", "date", "Reçue le"),
      el("td", { class: "reco-actions" }, [
        el("button", { type: "button", class: "btn-texte", title: "Créer la tâche d'appel", text: "Tâche", onclick: function () {
          creerTache({ titre: "Appeler " + [x.prenom, x.nom].filter(Boolean).join(" ") + " (recommandé par " + nomClient(x.client_id) + ")", activite_id: x.activite_id,
            client_id: x.client_id, echeance: isoJour(new Date()), priorite: "moyenne", notes: [x.contact, x.notes].filter(Boolean).join(" · ") || null });
        } }),
        el("button", { type: "button", class: "btn-texte danger", "aria-label": "Supprimer la recommandation", title: "Supprimer", text: "×", onclick: function () {
          if (!confirm("Supprimer la recommandation « " + [x.prenom, x.nom].filter(Boolean).join(" ") + " » ?")) return;
          S.recommandations = S.recommandations.filter(function (y) { return y.id !== x.id; });
          db.from("recommandations").delete().eq("id", x.id).then(verifier); dessiner();
        } })
      ])
    ]);
  }
  // Ligne de saisie rapide (Entrée pour ajouter) ; dans la vue globale, on choisit le recommandeur.
  function ligneAjoutReco(client, activiteId) {
    var choix = client ? null : el("select", { class: "cellule", "aria-label": "Recommandeur" },
      S.clients.filter(function (c) { return c.activite_id === activiteId && !estDepense(c); }).map(function (c) { return el("option", { value: c.id, text: c.nom }); }));
    var champ = function (place, type) { return el("input", { type: type || "text", class: "cellule", placeholder: place, "aria-label": place }); };
    var nNom = champ("+ Nom"), nPrenom = champ("Prénom"), nAdresse = champ("Adresse"), nTel = champ("Tél.", "tel"), nNotes = champ("Commentaire"), nDate = champ("Reçue le", "date");
    nDate.value = isoJour(new Date());
    var ajouter = function () {
      if (!nNom.value.trim() && !nPrenom.value.trim()) { nNom.focus(); return; }
      var clientId = client ? client.id : choix && choix.value;
      if (!clientId) { signaler("Choisissez le client qui recommande"); return; }
      db.from("recommandations").insert({ client_id: clientId, activite_id: client ? client.activite_id : activiteId, nom: nNom.value.trim() || nPrenom.value.trim(),
        prenom: nNom.value.trim() ? nPrenom.value.trim() || null : null, adresse: nAdresse.value.trim() || null, contact: nTel.value.trim() || null,
        notes: nNotes.value.trim() || null, recue_le: nDate.value || isoJour(new Date()) }).select().single().then(verifier).then(function (res) {
        S.recommandations.unshift(res.data); dessiner(); signaler("Recommandation ajoutée : " + [res.data.prenom, res.data.nom].filter(Boolean).join(" "));
        var c = document.querySelector(".tableau-prt .ligne-ajout input"); if (c) c.focus();
      });
    };
    [nNom, nPrenom, nAdresse, nTel, nNotes, nDate].forEach(function (i) { i.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); ajouter(); } }); });
    return el("tr", { class: "ligne-ajout" }, [choix ? el("td", {}, [choix]) : null, el("td", {}, [nNom]), el("td", {}, [nPrenom]), el("td", {}, [nAdresse]), el("td", {}, [nTel]),
      el("td", { class: "case-prt prt-appele" }), el("td", { class: "case-prt prt-rdv" }), el("td", {}, [nNotes]), el("td", {}, [nDate]),
      el("td", {}, [el("button", { type: "button", class: "btn-plein petit", text: "Ajouter", onclick: ajouter })])]);
  }
  function tableauPRT(recos, client, activiteId) {
    var global = !client;
    var titres = (global ? ["Recommandeur"] : []).concat(["Nom", "Prénom", "Adresse", "Tél.", "Appelé", "RDV", "Commentaire", "Reçue le", ""]);
    return el("div", { class: "liste-notion tableau-prt" + (global ? " global" : "") }, [el("table", {}, [
      el("thead", {}, [el("tr", {}, titres.map(function (t) { return el("th", { class: t === "Appelé" ? "case-prt prt-appele" : t === "RDV" ? "case-prt prt-rdv" : "", text: t }); }))]),
      el("tbody", {}, recos.map(function (x) { return ligneReco(x, global); }).concat([ligneAjoutReco(client, activiteId)]))
    ])]);
  }
  function compteRecos(recos) {
    var aAppeler = recos.filter(function (x) { return x.statut === "a-appeler"; }).length, rdv = recos.filter(rdvPris).length;
    return recos.length ? recos.length + " recommandation" + (recos.length > 1 ? "s" : "") + (aAppeler ? " · " + aAppeler + " à appeler" : "") + (rdv ? " · " + rdv + " RDV" : "") : "À compléter à chaque rendez-vous";
  }
  function tableauRecommandations(c) {
    var recos = (S.recommandations || []).filter(function (x) { return x.client_id === c.id; });
    return el("div", { class: "recommandations" }, [
      el("div", { class: "reco-tete" }, [el("p", { class: "etiquette", text: "Recommandations" }), el("span", { class: "reco-compte", text: compteRecos(recos) })]),
      tableauPRT(recos, c)
    ]);
  }
  // Vue de toutes les recommandations du projet (le tableau PRT complet), avec export Excel au même format
  // ---------- Exports Excel mis en forme aux couleurs du projet (ExcelJS chargé à la demande) ----------
  // Classeur : bandeau (logo, titre, sous-titre), chiffres clés, tableau à en-tête en dégradé, lignes alternées,
  // filtres, en-tête figé, impression paysage ajustée à la largeur ; feuilles de synthèse en option.
  var MARQUES_EXCEL = {
    "evoa-courtage": { logo: "assets/marques/evoa.png", logoTaille: [168, 63], c1: "204E99", c2: "38297C", fond: "F2F5FB", texte: "2B2B2E", police: "Montserrat",
      signature: "EVOA Courtage · L'assurance qui évolue avec vous" }
  };
  function chargerExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return new Promise(function (ok, ko) {
      var s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js";
      s.onload = function () { ok(window.ExcelJS); }; s.onerror = function () { ko(new Error("bibliothèque Excel non chargée")); };
      document.head.appendChild(s);
    });
  }
  function imageBase64(url) {
    return fetch(url).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) {
      if (!b) return null;
      return new Promise(function (ok) { var f = new FileReader(); f.onload = function () { ok(String(f.result).split(",")[1]); }; f.readAsDataURL(b); });
    }).catch(function () { return null; });
  }
  // d = { projet, titre, sousTitre, fichier, chiffres: [[libellé, valeur]], colonnes: [{ titre, largeur, type: texte|date|euros|case, fond? }],
  //       lignes: [[…]], surligner?: (ligne) => "RRGGBB", feuilles?: [{ nom, colonnes, lignes }] }
  function exporterExcel(d) {
    var m = MARQUES_EXCEL[d.projet] || { c1: "1D1C19", c2: "4D483E", fond: "F4F3F0", texte: "1D1C19", police: "Calibri", signature: nomActivite(d.projet) };
    var argb = function (h) { return "FF" + h; };
    var police = function (o) { return Object.assign({ name: m.police, color: { argb: argb(m.texte) }, size: 10 }, o || {}); };
    var filet = { style: "thin", color: { argb: "FFDCE1EB" } };
    signaler("Préparation du fichier Excel…");
    return Promise.all([chargerExcelJS(), m.logo ? imageBase64(m.logo) : Promise.resolve(null)]).then(function (r) {
      var ExcelJS = r[0], logo = r[1];
      var wb = new ExcelJS.Workbook(); wb.creator = "AR CONSEIL"; wb.created = new Date();
      var ncol = d.colonnes.length;
      var ws = wb.addWorksheet(d.titre.slice(0, 31), { views: [{ state: "frozen", ySplit: 8, showGridLines: false }],
        pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .4, right: .4, top: .5, bottom: .6, header: .2, footer: .3 } },
        headerFooter: { oddFooter: "&L&8" + m.signature + "&R&8Page &P / &N" } });
      ws.columns = d.colonnes.map(function (c) { return { width: c.largeur || 16 }; });
      // Bandeau : logo à gauche, titre et sous-titre à droite du logo
      ws.getRow(1).height = 26; ws.getRow(2).height = 30; ws.getRow(3).height = 18; ws.getRow(4).height = 10;
      if (logo) ws.addImage(wb.addImage({ base64: logo, extension: "png" }), { tl: { col: 0.15, row: 0.4 }, ext: { width: m.logoTaille[0], height: m.logoTaille[1] } });
      var colTitre = logo ? 3 : 1;
      ws.mergeCells(2, colTitre, 2, ncol); ws.mergeCells(3, colTitre, 3, ncol);
      Object.assign(ws.getCell(2, colTitre), { value: d.titre, font: police({ size: 20, bold: true, color: { argb: argb(m.c1) } }), alignment: { vertical: "middle" } });
      Object.assign(ws.getCell(3, colTitre), { value: d.sousTitre, font: police({ size: 10, color: { argb: "FF7A7F8C" } }) });
      // Liseré dégradé sous le bandeau
      for (var i = 1; i <= ncol; i++) ws.getCell(5, i).fill = { type: "gradient", gradient: "angle", degree: 0,
        stops: [{ position: 0, color: { argb: argb(m.c1) } }, { position: 1, color: { argb: argb(m.c2) } }] };
      ws.getRow(5).height = 4;
      // Chiffres clés : libellé en petit, valeur en grand, sur deux colonnes chacun
      ws.getRow(6).height = 34;
      (d.chiffres || []).slice(0, Math.floor(ncol / 2)).forEach(function (k, j) {
        var c = 1 + j * 2; ws.mergeCells(6, c, 6, c + 1);
        Object.assign(ws.getCell(6, c), { value: { richText: [{ text: k[0].toUpperCase() + "\n", font: police({ size: 8, color: { argb: "FF7A7F8C" } }) },
          { text: String(k[1]), font: police({ size: 15, bold: true, color: { argb: argb(m.c1) } }) }] },
          alignment: { vertical: "middle", horizontal: "left", wrapText: true, indent: 1 },
          fill: { type: "pattern", pattern: "solid", fgColor: { argb: argb(m.fond) } }, border: { left: { style: "medium", color: { argb: argb(m.c1) } } } });
      });
      ws.getRow(7).height = 10;
      // En-tête du tableau (ligne 8) : dégradé de la marque, ou couleur propre à la colonne (cases du PRT)
      var tete = ws.getRow(8); tete.height = 24;
      d.colonnes.forEach(function (c, j) {
        var cell = tete.getCell(j + 1);
        cell.value = c.titre;
        cell.font = police({ bold: true, size: 10, color: { argb: c.fond ? "FF1D1C19" : "FFFFFFFF" } });
        cell.alignment = { vertical: "middle", horizontal: c.type === "case" ? "center" : "left", indent: c.type === "case" ? 0 : 1 };
        cell.fill = c.fond ? { type: "pattern", pattern: "solid", fgColor: { argb: argb(c.fond) } }
          : { type: "gradient", gradient: "angle", degree: 0, stops: [{ position: 0, color: { argb: argb(m.c1) } }, { position: 1, color: { argb: argb(m.c2) } }] };
      });
      // Lignes
      d.lignes.forEach(function (l, k) {
        var row = ws.getRow(9 + k); row.height = 20;
        var teinte = d.surligner && d.surligner(l, k);
        d.colonnes.forEach(function (c, j) {
          var cell = row.getCell(j + 1), v = l[j];
          if (c.type === "case") v = v ? "✓" : "";
          else if (c.type === "date" && v) v = lireJour(v);
          else if ((c.type === "euros" || c.type === "pct") && v !== "" && v != null) v = +v;
          cell.value = v === "" ? null : v;
          cell.font = police(c.type === "case" ? { bold: true, size: 12, color: { argb: argb(m.c1) } } : j === 0 ? { bold: true } : {});
          cell.alignment = { vertical: "middle", horizontal: c.type === "case" ? "center" : c.type === "euros" ? "right" : "left", indent: c.type === "case" ? 0 : 1, wrapText: c.type === "texte-long" };
          if (c.type === "date") cell.numFmt = "dd/mm/yyyy";
          if (c.type === "euros") cell.numFmt = "#,##0.00 €";
          if (c.type === "pct") { cell.numFmt = "0%"; cell.alignment.horizontal = "right"; }
          var fond = teinte || (c.fond ? melanger(c.fond, "FFFFFF", .55) : k % 2 ? m.fond : "FFFFFF");
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(fond) } };
          cell.border = { bottom: filet };
        });
      });
      ws.autoFilter = { from: { row: 8, column: 1 }, to: { row: 8 + d.lignes.length, column: ncol } };
      // Ligne de total (colonnes en euros)
      if (d.total) {
        var rt = ws.getRow(9 + d.lignes.length); rt.height = 22;
        d.colonnes.forEach(function (c, j) {
          var cell = rt.getCell(j + 1);
          if (j === 0) cell.value = "TOTAL";
          else if (c.type === "euros") cell.value = Math.round(d.lignes.reduce(function (t, l) { return t + (+l[j] || 0); }, 0) * 100) / 100 || null;
          cell.font = police({ bold: true, color: { argb: argb(m.c1) } });
          if (c.type === "euros") { cell.numFmt = "#,##0.00 €"; cell.alignment = { horizontal: "right", vertical: "middle" }; }
          cell.border = { top: { style: "medium", color: { argb: argb(m.c1) } } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(m.fond) } };
        });
      }
      ws.pageSetup.printTitlesRow = "8:8";
      // Feuilles de synthèse
      (d.feuilles || []).forEach(function (f) {
        var s2 = wb.addWorksheet(f.nom.slice(0, 31), { views: [{ state: "frozen", ySplit: 1, showGridLines: false }] });
        s2.columns = f.colonnes.map(function (c) { return { width: c.largeur || 16 }; });
        var t = s2.getRow(1); t.height = 24;
        f.colonnes.forEach(function (c, j) {
          Object.assign(t.getCell(j + 1), { value: c.titre, font: police({ bold: true, color: { argb: "FFFFFFFF" } }), alignment: { vertical: "middle", indent: 1 },
            fill: { type: "gradient", gradient: "angle", degree: 0, stops: [{ position: 0, color: { argb: argb(m.c1) } }, { position: 1, color: { argb: argb(m.c2) } }] } });
        });
        f.lignes.forEach(function (l, k) {
          var row = s2.getRow(2 + k); row.height = 20;
          l.forEach(function (v, j) {
            Object.assign(row.getCell(j + 1), { value: v, font: police(j === 0 ? { bold: true } : {}), alignment: { vertical: "middle", indent: 1, horizontal: typeof v === "number" ? "center" : "left" },
              fill: { type: "pattern", pattern: "solid", fgColor: { argb: argb(k % 2 ? m.fond : "FFFFFF") } }, border: { bottom: filet } });
          });
        });
      });
      return wb.xlsx.writeBuffer();
    }).then(function (buf) {
      var url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      var lien = el("a", { href: url, download: d.fichier }); document.body.appendChild(lien); lien.click(); lien.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      signaler("Fichier Excel prêt : " + d.fichier);
      return buf;
    }).catch(function (e) { signaler("Export impossible : " + e.message); });
  }
  function melanger(h1, h2, t) {
    var a = parseInt(h1, 16), b = parseInt(h2, 16), m = function (s) { return Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t); };
    return [16, 8, 0].map(function (s) { return ("0" + m(s).toString(16)).slice(-2); }).join("").toUpperCase();
  }
  function exporterPRT(a, recos) {
    var tri = recos.slice().sort(function (x, y) { return nomClient(x.client_id).localeCompare(nomClient(y.client_id)) || String(y.recue_le).localeCompare(String(x.recue_le)); });
    var parClient = {};
    tri.forEach(function (x) { var k = nomClient(x.client_id); var p = parClient[k] = parClient[k] || [k, 0, 0, 0]; p[1]++; if (appele(x)) p[2]++; if (rdvPris(x)) p[3]++; });
    var aujourdhui = fmt(new Date(), { day: "numeric", month: "long", year: "numeric" });
    return exporterExcel({
      projet: a.id, titre: "Recommandations clients", fichier: "Recommandations " + nomCourt(a.nom) + " " + isoJour(new Date()) + ".xlsx",
      sousTitre: "Tableau PRT · " + tri.length + " personne" + (tri.length > 1 ? "s" : "") + " recommandée" + (tri.length > 1 ? "s" : "") + " · exporté le " + aujourdhui,
      chiffres: [["Recommandations", tri.length], ["À appeler", tri.filter(function (x) { return !appele(x); }).length],
        ["Appelés", tri.filter(appele).length], ["RDV pris", tri.filter(rdvPris).length], ["Recommandeurs", Object.keys(parClient).length]],
      colonnes: [{ titre: "Recommandeur", largeur: 24 }, { titre: "Nom", largeur: 18 }, { titre: "Prénom", largeur: 16 }, { titre: "Adresse", largeur: 30 },
        { titre: "Tél.", largeur: 16 }, { titre: "Appelé", largeur: 9, type: "case", fond: "BFEFF0" }, { titre: "RDV", largeur: 9, type: "case", fond: "FFF0A3" },
        { titre: "Commentaire", largeur: 34 }, { titre: "Reçue le", largeur: 13, type: "date" }],
      lignes: tri.map(function (x) { return [nomClient(x.client_id), (x.nom || "").toUpperCase(), x.prenom || "", x.adresse || "", x.contact || "", appele(x), rdvPris(x), x.notes || "", x.recue_le || ""]; }),
      surligner: function (l) { return l[6] ? "E6F4EC" : null; },
      feuilles: [{ nom: "Par recommandeur", colonnes: [{ titre: "Recommandeur", largeur: 28 }, { titre: "Recommandations", largeur: 18 }, { titre: "Appelés", largeur: 12 }, { titre: "RDV pris", largeur: 12 }],
        lignes: Object.keys(parClient).map(function (k) { return parClient[k]; }).sort(function (x, y) { return y[1] - x[1]; }) }]
    });
  }
  function sectionRecommandations(a) {
    var toutes = (S.recommandations || []).filter(function (x) { return x.activite_id === a.id; });
    var recos = S.recosAAppeler ? toutes.filter(function (x) { return !appele(x); }) : toutes;
    return el("section", { class: "section", id: "s-recos" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Recommandations" }), el("p", { class: "aside", text: compteRecos(toutes) }),
        el("div", { class: "vues" }, [["toutes", "Toutes"], ["appeler", "À appeler"]].map(function (v) {
          return el("button", { type: "button", role: "tab", "aria-selected": (v[0] === "appeler") === !!S.recosAAppeler ? "true" : "false", text: v[1],
            onclick: function () { S.recosAAppeler = v[0] === "appeler"; avecTransition(dessiner, "jour"); } });
        })),
        el("button", { type: "button", class: "btn-contour", text: "Exporter en Excel", onclick: function () { exporterPRT(a, toutes); } })]),
      tableauPRT(recos, null, a.id)
    ]);
  }

  // ---------- Factures (projets avec reglages.factures : Berkay, Wealthy, Evoa) ----------
  var STATUTS_FACTURE = { "a-emettre": "À émettre", "emise": "Émise", "payee": "Payée", "annulee": "Annulée" };
  function facturesDe(a) { return S.factures.filter(function (f) { return f.activite_id === a.id; }); }
  function factureEnRetard(f) { return f.statut === "emise" && f.echeance && f.echeance < isoJour(new Date()); }
  function ttc(f) { return f.montant_ttc != null ? +f.montant_ttc : (+f.montant_ht || 0) * (1 + (+f.tva || 0) / 100); }
  function resumeFactures(liste) {
    var r = { aEmettre: 0, attente: 0, retard: 0, nbRetard: 0, paye: 0 }, annee = String(new Date().getFullYear());
    liste.forEach(function (f) {
      if (ttc(f) < 0) return; // avoir : il annule une facture déjà marquée « Annulée », ce n'est pas de l'argent rendu
      if (f.statut === "a-emettre") r.aEmettre += ttc(f);
      if (f.statut === "emise") { r.attente += ttc(f); if (factureEnRetard(f)) { r.retard += ttc(f); r.nbRetard++; } }
      if (f.statut === "payee" && (f.payee_le || f.emise_le || "").slice(0, 4) === annee) r.paye += ttc(f);
    });
    return r;
  }
  // L'entreprise individuelle numérote ses factures en une seule suite continue, tous clients confondus.
  function numeroSuivant() {
    var max = 0, largeur = 1; // même présentation que le dernier numéro (Tiime : 28, 29…)
    S.factures.forEach(function (f) { var m = String(f.numero || "").match(/(\d+)\s*$/); if (m && +m[1] >= max) { max = +m[1]; largeur = m[1].length; } });
    return String(max + 1).padStart(largeur, "0");
  }
  function creerFacture(a, base) {
    var reg = reglages(a).factures || {};
    var f = Object.assign({ activite_id: a.id, objet: "Commission", destinataire: reg.destinataire || null, tva: reg.tva || 0, statut: "a-emettre", numero: numeroSuivant() }, base);
    if (f.montant_ht != null && f.montant_ttc == null) f.montant_ttc = Math.round(f.montant_ht * (1 + f.tva / 100) * 100) / 100;
    return db.from("factures").insert(f).select().single().then(verifier).then(function (r) {
      S.factures.unshift(r.data); S.factureOuverte = r.data.id; dessiner(); signaler("Facture " + (r.data.numero || "") + " créée");
      var cible = document.getElementById("s-factures"); if (cible) cible.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }
  function majFacture(f, maj, a) {
    var reg = reglages(a).factures || {}, auj = isoJour(new Date());
    if (maj.statut === "emise" && !f.emise_le && !maj.emise_le) maj.emise_le = auj;
    if (maj.statut === "emise" && !f.echeance && !maj.echeance) maj.echeance = isoJour(ajouterJours(lireJour(maj.emise_le || f.emise_le || auj), reg.echeance_jours || 30));
    if (maj.statut === "payee" && !f.payee_le && !maj.payee_le) maj.payee_le = auj;
    Object.assign(f, maj);
    db.from("factures").update(maj).eq("id", f.id).then(verifier);
    dessiner();
  }
  // ---------- Facturation dans Tiime (Berkay, Wealthy) : la facture est faite par Tiime, le mail part de la boîte perso ----------
  // Modèles par défaut (sans donnée personnelle : destinataires et textes propres à Antonin sont dans activites.reglages.facturation).
  var FACTURATION = {
    berkay: { client: "berkay", parAffaire: true, tva: "TVA 20 %, comme les factures Berkay précédentes",
      objet: "Commission d'apporteur d'affaire - {affaire}",
      ligne: "Commission d’apporteur d’affaires Acquisition d’un immeuble (conformément aux conditions convenues)",
      mail_objet: "FACTURE {PRENOM}",
      mail_texte: "Bonjour,\n\nComme convenu, je t'envoie ci-jointe la facture n°{numero} correspondant à ma commission d'apporteur d'affaires sur l'acquisition de l'immeuble de {affaire}.\n\nMontant : {ht} HT, soit {ttc} TTC.\n\nLe règlement est à réception, par virement sur le compte indiqué sur la facture.\n\nMerci encore pour ta confiance sur ce dossier. N'hésite pas si tu as la moindre question.\n\nBien à toi," },
    wealthy: { client: "wealthy", parMois: true, tva: "TVA non facturée (opération exonérée), comme les factures Wealthy précédentes",
      objet: "Commission d’intermédiation",
      ligne: "Présentation, constitution du dossier, accompagnement à la souscription Période de prestation : du {debut} au {fin}",
      mail_objet: "FACTURE {MOIS}",
      mail_texte: "Bonjour,\n\nTu trouveras ci-joint ma facture correspondant aux prestations réalisées en {mois} {annee}.\n\nN’hésite pas si tu as la moindre question ou besoin de précisions.\n\nÀ bientôt,\n\nAntonin" }
  };
  var MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  function modeleFacturation(a) { var m = FACTURATION[a.id]; return m ? Object.assign({}, m, reglages(a).facturation || {}) : null; }
  function euros(v) { return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(+v || 0) + " €"; }
  function remplir(modele, v) { return String(modele || "").replace(/\{(\w+)\}/g, function (t, k) { return v[k] != null ? v[k] : t; }); }
  function appelFacturer(corps) {
    return db.functions.invoke("facturer", { body: corps }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data && r.data.erreur) throw new Error(r.data.erreur);
      return r.data;
    });
  }
  function urlPdf(b64) {
    var bin = atob(b64), oct = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([oct], { type: "application/pdf" }));
  }
  // Relit Tiime (fonction facturer > sync-tiime) puis la table factures : au plus une fois toutes les 10 minutes sans clic
  function relireTiime(aLaMain) {
    if (!aLaMain && (S.tiimeLu && Date.now() - S.tiimeLu < 600000)) return Promise.resolve();
    S.tiimeLu = Date.now();
    return appelFacturer({ action: "synchro" }).then(function () { return db.from("factures").select("*"); }).then(function (r) {
      if (r && r.data) { S.factures = r.data; dessiner(); }
      if (aLaMain) signaler("Factures relues dans Tiime");
    }).catch(function (e) { if (aLaMain) signaler("Tiime non relu : " + e.message); });
  }
  var dlgFacture = null;
  function ouvrirFacturation(a, pre) {
    pre = pre || {};
    var mod = modeleFacturation(a);
    if (!mod) return;
    if (!dlgFacture) {
      dlgFacture = el("dialog", { class: "redaction facturation", "aria-label": "Nouvelle facture" });
      dlgFacture.addEventListener("cancel", function (ev) { ev.preventDefault(); if (dlgFacture.quitter) dlgFacture.quitter(); });
      document.body.appendChild(dlgFacture);
    }
    var dlg = dlgFacture, brouillon = null, url = null, valeurs = null;
    var auj = new Date(), moisDefaut = auj.getDate() >= 20 ? auj : new Date(auj.getFullYear(), auj.getMonth() - 1, 1);
    var cAffaire = el("input", { type: "text", list: "facturation-affaires", placeholder: "ex. Prénom NOM de l'investisseur", "aria-label": "Affaire" });
    var affaires = el("datalist", { id: "facturation-affaires" }, S.clients.filter(function (c) { return c.activite_id === a.id; }).map(function (c) { return el("option", { value: c.nom }); }));
    var cMois = el("input", { type: "month", value: moisDefaut.getFullYear() + "-" + pad(moisDefaut.getMonth() + 1), "aria-label": "Mois facturé" });
    var cObjet = el("input", { type: "text", "aria-label": "Objet de la facture" });
    var cLigne = el("textarea", { rows: "3", "aria-label": "Désignation" });
    var cMontant = el("input", { type: "number", step: "0.01", min: "0", placeholder: "0,00", "aria-label": "Montant HT" });
    var cDate = el("input", { type: "date", value: isoJour(auj), "aria-label": "Date d'émission" });
    var info = el("p", { class: "redaction-info" });
    var periode = function () {
      var p = (cMois.value || "").split("-"), an = +p[0], mo = +p[1];
      if (!an || !mo) return null;
      var fin = new Date(an, mo, 0);
      return { debut: "01/" + pad(mo) + "/" + an, fin: pad(fin.getDate()) + "/" + pad(mo) + "/" + an, mois: MOIS_FR[mo - 1], annee: String(an) };
    };
    var vars = function () {
      var p = periode() || {}, aff = cAffaire.value.trim();
      return { affaire: aff, PRENOM: (aff.split(/\s+/)[0] || "").toUpperCase(), debut: p.debut, fin: p.fin,
        mois: p.mois ? p.mois.charAt(0).toUpperCase() + p.mois.slice(1) : "", MOIS: (p.mois || "").toUpperCase(), annee: p.annee || "" };
    };
    var auto = { objet: true, ligne: true };
    var majAuto = function () {
      var v = vars();
      if (auto.objet) cObjet.value = remplir(mod.objet, v).replace(/\s+-\s*$/, "");
      if (auto.ligne) cLigne.value = remplir(mod.ligne, v);
    };
    cObjet.addEventListener("input", function () { auto.objet = false; });
    cLigne.addEventListener("input", function () { auto.ligne = false; });
    cAffaire.addEventListener("input", majAuto); cMois.addEventListener("input", majAuto);
    if (pre.affaire) cAffaire.value = pre.affaire;
    if (pre.montant) cMontant.value = pre.montant.toFixed(2);
    majAuto();
    var corps = el("div", { class: "facturation-corps" });
    var titre = el("b", { text: "Nouvelle facture " + a.nom });
    var fermer = function () { dlg.quitter = null; if (url) URL.revokeObjectURL(url); dlg.close(); };
    var abandonner = function () {
      if (brouillon) { var id = brouillon; brouillon = null; appelFacturer({ action: "supprimer", id: id }).catch(function (e) { signaler("Brouillon Tiime non supprimé : " + e.message); }); }
      fermer();
    };
    dlg.quitter = abandonner;
    var ligneChamp = function (label, champ) { return el("label", { class: "redaction-champ" }, [el("span", { text: label }), champ]); };

    // Étape 1 : la saisie
    function etapeSaisie() {
      titre.textContent = "Nouvelle facture " + a.nom;
      corps.textContent = "";
      corps.appendChild(el("form", { class: "facturation-form", onsubmit: function (ev) {
        ev.preventDefault();
        var prix = +cMontant.value;
        if (mod.parAffaire && !cAffaire.value.trim()) { info.textContent = "Indique l'affaire (le nom de l'investisseur)."; cAffaire.focus(); return; }
        if (!(prix > 0)) { info.textContent = "Indique le montant HT."; cMontant.focus(); return; }
        valeurs = vars();
        info.textContent = "Tiime prépare le brouillon…";
        ev.target.querySelector("button[type=submit]").disabled = true;
        appelFacturer({ action: "brouillon", client: mod.client, titre: cObjet.value.trim(), ligne: cLigne.value.trim(), prix: prix, date: cDate.value })
          .then(function (r) { brouillon = r.facture.id; etapeApercu(r); })
          .catch(function (e) { info.textContent = "Brouillon non créé : " + e.message; ev.target.querySelector("button[type=submit]").disabled = false; });
      } }, [
        mod.parAffaire ? ligneChamp("Affaire", cAffaire) : null, mod.parAffaire ? affaires : null,
        mod.parMois ? ligneChamp("Mois", cMois) : null,
        ligneChamp("Objet", cObjet),
        ligneChamp("Désignation", cLigne),
        el("div", { class: "rangee champs" }, [
          el("label", {}, [el("span", { text: "Montant HT €" }), cMontant]),
          el("label", {}, [el("span", { text: "Date d'émission" }), cDate])]),
        el("p", { class: "vide", text: (pre.montant ? "Montant HT calculé depuis la commission TTC de l'affaire : à vérifier. " : "") + mod.tva + ". Client, adresse, IBAN et mentions repris de la dernière facture dans Tiime." }),
        info,
        el("footer", { class: "redaction-pied" }, [
          el("button", { type: "button", class: "btn-contour", text: "Annuler", onclick: abandonner }),
          el("span", { class: "redaction-espace" }),
          el("button", { type: "submit", class: "btn-plein", text: "Voir l'aperçu" })])
      ]));
      info.textContent = "Rien n'est validé à cette étape : Tiime fait un brouillon, sans numéro.";
      (mod.parAffaire ? cAffaire : cMontant).focus();
    }
    // Étape 2 : l'aperçu du brouillon Tiime
    function etapeApercu(r) {
      if (url) URL.revokeObjectURL(url);
      url = urlPdf(r.pdf);
      titre.textContent = "Aperçu (brouillon Tiime)";
      corps.textContent = "";
      var valider = el("button", { type: "button", class: "btn-plein", text: "Valider la facture" });
      var corriger = el("button", { type: "button", class: "btn-contour", text: "Corriger" });
      corps.appendChild(el("iframe", { class: "facturation-pdf", src: url, title: "Aperçu de la facture" }));
      corps.appendChild(info);
      info.textContent = "Total : " + euros(r.facture.ht) + " HT, " + euros(r.facture.ttc) + " TTC. En validant, Tiime donne le numéro définitif : la facture ne pourra plus être supprimée (seulement annulée par un avoir).";
      corps.appendChild(el("footer", { class: "redaction-pied" }, [
        el("button", { type: "button", class: "btn-contour", text: "Abandonner", onclick: abandonner }), corriger,
        el("span", { class: "redaction-espace" }), valider]));
      corriger.onclick = function () {
        var id = brouillon; brouillon = null;
        appelFacturer({ action: "supprimer", id: id }).catch(function () { /* brouillon resté dans Tiime : sans numéro, sans conséquence */ });
        etapeSaisie();
      };
      valider.onclick = function () {
        valider.disabled = true; corriger.disabled = true; valider.textContent = "Validation…";
        appelFacturer({ action: "valider", id: brouillon, client_id: pre.client_id || null }).then(function (v) {
          brouillon = null; dlg.quitter = fermer;
          if (v.ligne) { S.factures = S.factures.filter(function (x) { return x.id !== v.ligne.id; }); S.factures.unshift(v.ligne); dessiner(); }
          etapeFinale(v);
        }).catch(function (e) { valider.disabled = false; corriger.disabled = false; valider.textContent = "Valider la facture"; info.textContent = "Non validée : " + e.message; });
      };
    }
    // Étape 3 : facture validée, mail prêt
    function etapeFinale(v) {
      if (url) URL.revokeObjectURL(url);
      url = urlPdf(v.pdf);
      var f = v.facture, n = f.numero;
      var nomFichier = "Facture_" + String(n).padStart(6, "0") + "_AR_CONSEIL_" + String(f.client || a.nom).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "") + ".pdf";
      titre.textContent = "Facture n° " + n + " validée";
      corps.textContent = "";
      corps.appendChild(el("iframe", { class: "facturation-pdf", src: url, title: "Facture n° " + n }));
      info.textContent = "La facture est dans Tiime et dans la rubrique Factures. Le mail est prêt : tu le relis, puis tu cliques sur Envoyer.";
      corps.appendChild(info);
      var preparer = function () {
        var x = Object.assign({}, valeurs || {}, { numero: n, ht: euros(f.ht), ttc: euros(f.ttc) });
        var piece = { nom: nomFichier, type: "application/pdf", taille: Math.round(v.pdf.length * 3 / 4), contenu: v.pdf };
        fermer();
        ecrireMail({ mode: "nouveau", de: BOITES.gmail.email, a: mod.mail_a || "", objet: remplir(mod.mail_objet, x), texte: remplir(mod.mail_texte, x), pieces: [piece],
          apresEnvoi: function (envoi) {
            var ligne = v.ligne && S.factures.filter(function (y) { return y.id === v.ligne.id; })[0];
            if (ligne) majFacture(ligne, { notes: ((ligne.notes || "") + " Envoyée le " + fmt(new Date(), { day: "numeric", month: "long" }) + " à " + envoi.a + ".").trim() }, a);
            // Le destinataire est retenu pour la prochaine facture
            if (!mod.mail_a && envoi.a) {
              var r = Object.assign({}, a.reglages || {}); r.facturation = Object.assign({}, r.facturation || {}, { mail_a: envoi.a });
              a.reglages = r; db.from("activites").update({ reglages: r }).eq("id", a.id).then(verifier);
            }
          } });
      };
      corps.appendChild(el("footer", { class: "redaction-pied" }, [
        el("a", { class: "btn-contour", href: url, download: nomFichier, text: "Télécharger le PDF" }),
        el("span", { class: "redaction-espace" }),
        el("button", { type: "button", class: "btn-contour", text: "Fermer", onclick: fermer }),
        el("button", { type: "button", class: "btn-plein", text: "Préparer le mail", onclick: preparer })]));
    }
    dlg.textContent = "";
    dlg.appendChild(el("div", { class: "redaction-form" }, [
      el("header", { class: "redaction-haut" }, [titre,
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Fermer", text: "×", onclick: function () { dlg.quitter(); } })]),
      corps]));
    if (!dlg.open) dlg.showModal();
    etapeSaisie();
  }
  // Modèle du mail d'envoi, modifiable (destinataire, objet, texte), gardé dans activites.reglages.facturation
  function reglagesMailFacture(a) {
    var mod = modeleFacturation(a);
    var cA = el("input", { type: "text", value: mod.mail_a || "", placeholder: "Adresse du destinataire", "aria-label": "Destinataire" });
    var cO = el("input", { type: "text", value: mod.mail_objet, "aria-label": "Objet du mail" });
    var cT = el("textarea", { rows: "9", "aria-label": "Texte du mail" }); cT.value = mod.mail_texte;
    var form = el("form", { class: "fiche facturation-modele" }, [
      el("label", {}, [el("span", { text: "Destinataire" }), cA]),
      el("label", {}, [el("span", { text: "Objet" }), cO]),
      el("label", {}, [el("span", { text: "Texte (la signature de la boîte est ajoutée toute seule)" }), cT]),
      el("p", { class: "vide", text: "Mots remplacés : {numero}, {ht}, {ttc}" + (FACTURATION[a.id].parAffaire ? ", {affaire}, {PRENOM}" : ", {mois}, {MOIS}, {annee}") + "." }),
      el("div", { class: "rangee" }, [el("button", { type: "submit", class: "btn-plein", text: "Enregistrer le modèle" })])]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var r = Object.assign({}, a.reglages || {});
      r.facturation = Object.assign({}, r.facturation || {}, { mail_a: cA.value.trim(), mail_objet: cO.value.trim() || FACTURATION[a.id].mail_objet, mail_texte: cT.value.trim() || FACTURATION[a.id].mail_texte });
      a.reglages = r;
      db.from("activites").update({ reglages: r }).eq("id", a.id).then(verifier).then(function () { signaler("Modèle du mail enregistré"); });
    });
    return el("details", { class: "facturation-reglages" }, [el("summary", { text: "Modèle du mail d'envoi" }), form]);
  }
  function sectionFactures(a) {
    if (FACTURATION[a.id]) relireTiime(false);
    var liste = facturesDe(a).sort(function (x, y) {
      var ordre = { "a-emettre": 0, "emise": 1, "payee": 2, "annulee": 3 };
      return (ordre[x.statut] - ordre[y.statut]) || String(y.emise_le || "").localeCompare(String(x.emise_le || "")) || String(y.numero || "").localeCompare(String(x.numero || ""));
    });
    var r = resumeFactures(liste), argent = function (v) { return fmtN.format(Math.round(v * 100) / 100) + " €"; };
    var objet = el("input", { type: "text", placeholder: "+ Nouvelle facture (objet, ex. Commission d'apporteur d'affaires – novembre 2026)", "aria-label": "Objet de la nouvelle facture" });
    var ajout = el("form", { class: "ajout" }, [objet]);
    ajout.addEventListener("submit", function (ev) { ev.preventDefault(); if (objet.value.trim()) creerFacture(a, { objet: objet.value.trim() }); });
    var lignes = [];
    liste.forEach(function (f) {
      var ouverte = S.factureOuverte === f.id, retard = factureEnRetard(f);
      var statut = el("select", { class: "statut-facture " + f.statut + (retard ? " retard" : ""), "aria-label": "Statut de la facture " + (f.numero || ""),
        onclick: function (ev) { ev.stopPropagation(); }, onchange: function (ev) { majFacture(f, { statut: ev.target.value }, a); } },
        Object.keys(STATUTS_FACTURE).map(function (k) { return el("option", { value: k, selected: k === f.statut, text: STATUTS_FACTURE[k] }); }));
      lignes.push(el("tr", { class: "ligne-affaire" + (ouverte ? " ouverte" : "") + (f.statut === "annulee" ? " abandon" : "") + (S.vientDeBouger === f.id ? " vient-de-bouger" : ""), "data-id": f.id,
        onclick: function () { S.factureOuverte = ouverte ? null : f.id; dessiner(); } }, [
        el("td", { class: "num", text: f.numero || "—" }),
        el("th", { scope: "row" }, [el("button", { type: "button", "aria-expanded": ouverte ? "true" : "false", text: f.objet })]),
        el("td", { text: f.destinataire || "—" }),
        el("td", { text: f.emise_le ? fmt(lireJour(f.emise_le), { day: "numeric", month: "short", year: "numeric" }) : "—" }),
        el("td", { class: retard ? "retard" : "", text: f.statut === "payee" ? (f.payee_le ? "payée le " + fmt(lireJour(f.payee_le), { day: "numeric", month: "short" }) : "payée") : f.echeance ? (retard ? "retard " + (-joursDepuis(lireJour(f.echeance))) + " j" : fmt(lireJour(f.echeance), { day: "numeric", month: "short" })) : "—" }),
        el("td", { class: "nb", text: argent(ttc(f)) }),
        el("td", {}, [statut])
      ]));
      if (ouverte) lignes.push(el("tr", { class: "detail-affaire" }, [el("td", { colspan: "7" }, [formFacture(f, a)])]));
    });
    var tableau = liste.length ? el("div", { class: "tableau-defile", style: "--c:" + a.couleur }, [el("table", { class: "affaires factures" }, [
      el("thead", {}, [el("tr", {}, ["N°", "Objet", "Destinataire", "Émise le", "Échéance", "Montant TTC", "Statut"].map(function (t, i) { return el("th", { scope: "col", class: i === 5 ? "nb" : "", text: t }); }))]),
      el("tbody", {}, lignes)
    ])]) : el("p", { class: "vide", text: "Aucune facture pour l'instant." });
    return el("section", { class: "section", id: "s-factures" }, [
      el("div", { class: "entete" }, [el("h2", { text: FACTURATION[a.id] ? "Facturation" : "Factures" }),
        FACTURATION[a.id] ? el("div", { class: "rangee entete-boutons" }, [
          el("button", { type: "button", class: "btn-contour", text: "Relire Tiime", onclick: function () { relireTiime(true); } }),
          el("button", { type: "button", class: "btn-plein", text: "Faire une facture", onclick: function () { ouvrirFacturation(a); } })])
          : el("p", { class: "aside", text: "prochain numéro : " + numeroSuivant() })]),
      el("div", { class: "resume-factures" }, [
        el("div", {}, [el("span", { class: "etiquette", text: "À émettre" }), el("b", { text: argent(r.aEmettre) })]),
        el("div", { class: r.nbRetard ? "alerte" : "" }, [el("span", { class: "etiquette", text: "À encaisser" }), el("b", { text: argent(r.attente) }),
          r.nbRetard ? el("small", { text: "dont " + argent(r.retard) + " en retard (" + r.nbRetard + ")" }) : null]),
        el("div", {}, [el("span", { class: "etiquette", text: "Encaissé en " + new Date().getFullYear() }), el("b", { text: argent(r.paye) })])
      ]),
      tableau, FACTURATION[a.id] ? reglagesMailFacture(a) : ajout
    ]);
  }
  function formFacture(f, a) {
    var champ = function (type, v, label, extra) { return el("label", {}, [el("span", { text: label }), el("input", Object.assign({ type: type, value: v == null ? "" : v, "aria-label": label }, extra || {}))]); };
    var cNum = champ("text", f.numero, "N°"), cObj = champ("text", f.objet, "Objet"), cDest = champ("text", f.destinataire, "Destinataire");
    var bornes = { min: "2015-01-01", max: "2099-12-31" }; // évite une année tapée de travers (2926 au lieu de 2026)
    var cEm = champ("date", f.emise_le, "Émise le", bornes), cEch = champ("date", f.echeance, "Échéance", bornes), cPay = champ("date", f.payee_le, "Payée le", bornes);
    var cHt = champ("number", f.montant_ht, "Montant HT €", { step: "any" }), cTva = champ("number", f.tva, "TVA %", { step: "any" });
    var cNotes = el("textarea", { rows: "2", placeholder: "Notes (lien du PDF, mode de paiement…)", "aria-label": "Notes" }); cNotes.value = f.notes || "";
    var v = function (l) { return l.querySelector("input").value.trim(); };
    var form = el("form", { class: "fiche", onclick: function (ev) { ev.stopPropagation(); } }, [
      el("div", { class: "rangee champs" }, [cNum, cObj, cDest]),
      el("div", { class: "rangee champs" }, [cEm, cEch, cPay, cHt, cTva]),
      el("p", { class: "vide", text: (+f.tva ? "" : "TVA non applicable, art. 293 B du CGI. ") + "Montant TTC calculé à l'enregistrement." }),
      cNotes,
      el("div", { class: "rangee" }, [
        el("button", { type: "submit", class: "btn-plein", text: "Enregistrer" }),
        el("button", { type: "button", class: "btn-texte danger", text: "Supprimer la facture", onclick: function () {
          if (!confirm("Supprimer la facture " + (f.numero || "") + " ? Pour garder une numérotation continue, préférez le statut « Annulée ».")) return;
          S.factures = S.factures.filter(function (x) { return x.id !== f.id; });
          db.from("factures").delete().eq("id", f.id).then(verifier); dessiner();
        } })
      ])
    ]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var ht = v(cHt) === "" ? null : +v(cHt), tva = v(cTva) === "" ? 0 : +v(cTva);
      majFacture(f, { numero: v(cNum) || null, objet: v(cObj) || f.objet, destinataire: v(cDest) || null, emise_le: v(cEm) || null, echeance: v(cEch) || null,
        payee_le: v(cPay) || null, montant_ht: ht, tva: tva, montant_ttc: ht == null ? null : Math.round(ht * (1 + tva / 100) * 100) / 100, notes: cNotes.value.trim() || null }, a);
      // La fiche se referme et la facture reprend sa place dans la liste, mise en évidence
      S.factureOuverte = null; S.vientDeBouger = f.id; dessiner();
      var ligneF = app.querySelector('.ligne-affaire[data-id="' + f.id + '"]');
      if (ligneF) { ligneF.scrollIntoView({ block: "center", behavior: mouvementReduit ? "auto" : "smooth" }); setTimeout(function () { S.vientDeBouger = null; }, 1600); }
      signaler("Facture " + (f.numero || "") + " enregistrée");
      signaler("Facture enregistrée");
    });
    return form;
  }

  // ---------- Rendez-vous : fenêtre de création / modification (écrit dans Google ou Outlook) ----------
  var dlgRdv = document.getElementById("rdv"), rdvCourant = null;
  function agendasEcriture() { return S.agendas.filter(function (g) { return g.actif && g.ecriture && g.compte_id && !agendaAutreMembre(g); }); }
  function ouvrirRdv(e, jour) {
    rdvCourant = e || null;
    var $ = function (id) { return document.getElementById(id); };
    var ag = e ? S.agendas.filter(function (g) { return g.id === e.agenda_id; })[0] : null;
    var modifiable = e ? !!e.modifiable : agendasEcriture().length > 0;
    var d = e ? new Date(e.debut) : null, f = e ? new Date(e.fin) : null;
    if (!e) { // nouveau : prochaine demi-heure du jour choisi, une heure
      d = new Date(jour || S.jour); var n = new Date();
      if (jour && (jour.getHours() || jour.getMinutes())) { /* heure choisie d'un clic dans le calendrier */ }
      else if (memeJour(d, n)) d.setHours(n.getHours() + (n.getMinutes() >= 30 ? 1 : 0), n.getMinutes() >= 30 ? 0 : 30, 0, 0); else d.setHours(9, 0, 0, 0);
      f = new Date(d.getTime() + 3600000);
    }
    $("rdv-surtitre").textContent = e ? (modifiable ? "Modifier le rendez-vous" : "Rendez-vous (lecture seule)") : "Nouveau rendez-vous";
    $("rdv-titre").value = e ? e.titre || "" : "";
    $("rdv-jour").value = isoJour(d);
    $("rdv-journee").checked = e ? !!e.journee : false;
    $("rdv-debut").value = hm(d); $("rdv-fin").value = e && e.journee ? "" : hm(f);
    var selA = $("rdv-agenda"); selA.textContent = "";
    (e ? [ag || { id: "", nom: "Agenda inconnu" }] : agendasEcriture()).forEach(function (g) { selA.appendChild(el("option", { value: g.id, text: g.nom + (g.compte_id ? "" : " (iCal)") })); });
    if (!e) { var parProjet = agendasEcriture().filter(function (g) { return g.activite_id === S.route; })[0]; if (parProjet) selA.value = parProjet.id; }
    selA.disabled = !!e;
    preparerLieuVisio(e, modifiable);
    preparerInvites(e, modifiable);
    var selP = $("rdv-projet"); selP.textContent = "";
    [el("option", { value: "", text: e ? "Automatique (" + nomActivite(e.activite_id) + ")" : "Automatique" })].concat(optionsActivites(e ? e.activite_forcee : S.route || null)).forEach(function (o) { selP.appendChild(o); });
    if (e && !e.activite_forcee) selP.value = "";
    ["rdv-titre", "rdv-jour", "rdv-debut", "rdv-fin", "rdv-journee", "rdv-lieu", "rdv-visio-lien"].forEach(function (id) { $(id).disabled = !modifiable; });
    $("rdv-supprimer").hidden = !e || (!modifiable && !!S.invite);
    $("rdv-supprimer").textContent = modifiable ? "Supprimer" : "Effacer du cockpit";
    $("rdv-ok").disabled = !e && !modifiable;
    $("rdv-info").textContent = !e && !modifiable ? "Pour créer un rendez-vous, connectez d'abord un compte Google ou Outlook (page Agendas)."
      : e && !modifiable ? "Agenda en lecture seule (adresse iCal) : seul le projet se change ici. Connectez ce compte dans la page Agendas pour tout modifier."
      : e && e.serie ? "Rendez-vous récurrent : seule cette date est modifiée." : (ag ? "Agenda : " + ag.nom : "");
    majJournee();
    dlgRdv.showModal();
    if (modifiable) $("rdv-titre").focus();
  }
  // ---------- Invités d'un rendez-vous : carnet d'adresses tiré des mails, invitation envoyée depuis l'adresse du projet ----------
  var rdvInvites = { deja: [], nouveaux: [], sugg: [], index: -1, minuterie: null };
  var EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function projetDuRdv() {
    var p = document.getElementById("rdv-projet").value;
    if (p) return p;
    var agId = rdvCourant ? rdvCourant.agenda_id : document.getElementById("rdv-agenda").value, g = S.agendas.filter(function (a) { return a.id === agId; })[0];
    return (rdvCourant && (rdvCourant.activite_forcee || rdvCourant.activite_id)) || (g && g.activite_id) || null;
  }
  function expediteurInvitation() {
    if (projetDuRdv() === "harnes-volley") return BOITES.harnes.email;
    var agId = rdvCourant ? rdvCourant.agenda_id : document.getElementById("rdv-agenda").value, g = S.agendas.filter(function (a) { return a.id === agId; })[0];
    var c = g && S.comptes.filter(function (x) { return x.id === g.compte_id; })[0];
    return c ? c.email : null;
  }
  function afficherInvites() {
    var zone = document.getElementById("rdv-invites-puces"), info = document.getElementById("rdv-invites-info");
    zone.textContent = "";
    rdvInvites.deja.forEach(function (x) { zone.appendChild(el("span", { class: "puce-invite deja", title: "Déjà invité", text: x })); });
    rdvInvites.nouveaux.forEach(function (x, i) {
      zone.appendChild(el("span", { class: "puce-invite" }, [x, el("button", { type: "button", "aria-label": "Retirer " + x, text: "×", onclick: function () { rdvInvites.nouveaux.splice(i, 1); afficherInvites(); } })]));
    });
    var de = expediteurInvitation();
    info.textContent = rdvInvites.nouveaux.length ? "L'invitation partira de " + (de || "ton agenda") + " à l'enregistrement." : (rdvInvites.deja.length ? "" : "Les invités reçoivent l'invitation " + (de ? "de " + de : "de ton agenda") + ", avec le lieu ou le lien de visio.");
  }
  function ajouterInvite(adresse) {
    var a = String(adresse || "").trim().toLowerCase().replace(/[,;]+$/, "");
    if (!EMAIL_OK.test(a)) return false;
    if (rdvInvites.deja.indexOf(a) < 0 && rdvInvites.nouveaux.indexOf(a) < 0) rdvInvites.nouveaux.push(a);
    var champ = document.getElementById("rdv-invite"); champ.value = ""; fermerSuggInvites(); afficherInvites(); champ.focus();
    return true;
  }
  function fermerSuggInvites() { var ul = document.getElementById("rdv-invites-sugg"); ul.hidden = true; ul.textContent = ""; rdvInvites.sugg = []; rdvInvites.index = -1; }
  function montrerSuggInvites() {
    var ul = document.getElementById("rdv-invites-sugg"); ul.textContent = "";
    rdvInvites.sugg.forEach(function (x, i) {
      ul.appendChild(el("li", { role: "option", "aria-selected": i === rdvInvites.index ? "true" : "false", class: "sugg-contact",
        onmousedown: function (ev) { ev.preventDefault(); ajouterInvite(x.email); } }, [el("b", { text: x.nom || x.email }), el("span", { text: x.email })]));
    });
    ul.hidden = !rdvInvites.sugg.length;
  }
  // ---------- Suggestions d'adresses dans les champs À, Cc et Cci (2 décembre 2026) ----------
  // Sources réunies : le carnet de toutes les boîtes (personnes écrites et reçues, fonction messagerie « contacts », gardé sur l'appareil
  // 12 h), les fiches clients et partenaires, les invités des rendez-vous, les membres, les mails déjà affichés et les expéditeurs triés.
  var CLE_CARNET = "cockpit-carnet-v1", CARNET = null, carnetEnCours = null;
  function carnetAdresses() {
    if (!CARNET) { try { CARNET = JSON.parse(localStorage.getItem(CLE_CARNET) || "null"); } catch (e) { CARNET = null; } }
    var frais = CARNET && CARNET.le > Date.now() - 12 * 3600e3;
    if (!frais && !carnetEnCours) {
      carnetEnCours = appelMessagerie({ action: "contacts" }).then(function (r) {
        CARNET = { le: Date.now(), contacts: (r.contacts || []).map(function (x) { return [x.nom || "", x.email, x.n || 1]; }) };
        try { localStorage.setItem(CLE_CARNET, JSON.stringify(CARNET)); } catch (e) { /* stockage plein : gardé en mémoire */ }
      }).catch(function () { /* pas de carnet : les autres sources restent */ }).then(function () { carnetEnCours = null; });
    }
    return carnetEnCours || Promise.resolve();
  }
  function contactsPour(q, exclus) {
    // Sans texte tapé (champ vide ou juste après une adresse) : tous les contacts, les plus utilisés d'abord (3 décembre 2026)
    var mots = normeTexte(q).split(" ").filter(Boolean), vus = {}, l = [];
    var ajoute = function (nom, email, poids) {
      email = String(email || "").trim().toLowerCase(); nom = String(nom || "").replace(/^["']+|["']+$/g, "").trim();
      if (!EMAIL_OK.test(email) || exclus.indexOf(email) >= 0) return;
      if (nom.indexOf("@") >= 0 || nom.toLowerCase() === email) nom = "";
      var x = vus[email];
      if (x) { x.poids += poids; if (!x.nom && nom) x.nom = nom; return; }
      var cible = normeTexte(nom + " " + email);
      if (!mots.every(function (m) { return cible.indexOf(m) >= 0; })) return;
      // Un nom ou une adresse qui COMMENCE par ce qui est tapé passe devant
      var mots2 = " " + cible.replace(/[@._\-]/g, " ");
      var debut = mots.every(function (m) { return mots2.indexOf(" " + m) >= 0; }) ? 1 : 0;
      vus[email] = { nom: nom, email: email, poids: poids, debut: debut }; l.push(vus[email]);
    };
    ((CARNET && CARNET.contacts) || []).forEach(function (x) { ajoute(x[0], x[1], x[2]); });
    contactsLocaux(q).forEach(function (x) { ajoute(x.nom, x.email, 4 + x.poids); });
    Object.keys(LISTES).forEach(function (k) {
      ((LISTES[k] && LISTES[k].mails) || []).forEach(function (m) {
        [m.de, m.a].forEach(function (t) {
          String(t || "").split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(function (bout) {
            var e = courriels(bout)[0]; if (e) ajoute(bout.replace(/<[^>]*>/, "").trim(), e, 1);
          });
        });
      });
    });
    return l.sort(function (x, y) { return (y.debut - x.debut) || (y.poids - x.poids) || x.email.localeCompare(y.email); });
  }
  // Champ d'adresses à bulles (À, Cc, Cci) : { bloc, input, value (adresses séparées par des virgules), focus(), ajouter(email, nom) }.
  // Entrée, virgule, point-virgule, Tab ou sortie du champ transforment une adresse tapée en bulle ; Retour arrière sur un champ vide
  // reprend la dernière bulle pour la corriger ; une adresse collée (ou plusieurs) devient des bulles.
  function champBulles(depart, place, label) {
    var adresses = [], noms = {};
    var input = el("input", { type: "text", placeholder: place, "aria-label": label, autocomplete: "off", spellcheck: "false",
      autocapitalize: "off", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false" });
    var puces = el("span", { class: "bulles-liste" });
    var bloc = el("div", { class: "bulles-champ", onclick: function (ev) { if (ev.target === bloc || ev.target === puces) input.focus(); } }, [puces, input]);
    var signaleChange = function () { if (input.form) input.form.dispatchEvent(new Event("input")); };
    var dessiner = function () {
      puces.textContent = "";
      adresses.forEach(function (e, i) {
        var ok = EMAIL_OK.test(e);
        puces.appendChild(el("span", { class: "bulle-adresse" + (ok ? "" : " erreur"), title: ok ? e : e + " : adresse incomplète" }, [
          el("span", { class: "bulle-texte", text: noms[e] || e }),
          el("button", { type: "button", class: "bulle-retirer", "aria-label": "Retirer " + e, text: "×", tabindex: "-1",
            onclick: function (ev) { ev.preventDefault(); ev.stopPropagation(); adresses.splice(i, 1); dessiner(); signaleChange(); input.focus(); } })]));
      });
      input.placeholder = adresses.length ? "" : place;
    };
    var ajouter = function (e, nom) {
      e = String(e || "").replace(/^.*</, "").replace(/>.*$/, "").trim().toLowerCase().replace(/^mailto:/, "");
      if (!e) return false;
      if (nom && !noms[e]) noms[e] = String(nom).replace(/^["']+|["']+$/g, "").trim();
      if (adresses.indexOf(e) < 0) adresses.push(e);
      input.value = ""; dessiner(); signaleChange();
      return true;
    };
    // Ce qui est tapé, découpé aux virgules : chaque morceau qui ressemble à une adresse devient une bulle
    var valider = function () {
      var t = input.value.trim().replace(/[,;]+$/, "");
      if (!t) return false;
      var l = courriels(t);
      if (!l.length) return false;
      l.forEach(function (e) { ajouter(e); });
      return true;
    };
    input.bulles = { ajouter: ajouter };
    // Écouté sur le bloc, donc après la liste de suggestions : si elle a déjà pris la touche (contact choisi), on ne fait rien
    bloc.addEventListener("keydown", function (ev) {
      if (ev.defaultPrevented || ev.target !== input) return;
      if ((ev.key === "Enter" && !ev.metaKey && !ev.ctrlKey) || ev.key === "," || ev.key === ";" || (ev.key === "Tab" && input.value.trim())) {
        if (valider()) { ev.preventDefault(); input.dispatchEvent(new Event("input")); }
        else if (ev.key === "Enter") ev.preventDefault();   // jamais d'envoi par Entrée dans un champ d'adresse
      } else if (ev.key === "Backspace" && !input.value && adresses.length && input.selectionStart === 0) {
        ev.preventDefault();
        input.value = adresses.pop(); dessiner(); signaleChange();
      }
    });
    input.addEventListener("input", function () { if (/[,;]\s*$/.test(input.value) && valider()) input.dispatchEvent(new Event("input")); });
    input.addEventListener("paste", function (ev) {
      var t = ev.clipboardData && ev.clipboardData.getData("text");
      if (t && courriels(t).length) { ev.preventDefault(); courriels(t).forEach(function (e) { ajouter(e); }); input.dispatchEvent(new Event("input")); }
    });
    input.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement !== input) valider(); }, 150); });
    (depart || []).forEach(function (e) { if (e) adresses.push(String(e).toLowerCase()); });
    dessiner();
    return {
      bloc: bloc, input: input, ajouter: ajouter, focus: function () { input.focus(); },
      get value() { return adresses.concat(input.value.trim() ? [input.value.trim()] : []).join(", "); }
    };
  }
  function suggestionsDestinataires(champ, exclus) {
    var liste = el("ul", { class: "rdv-suggestions redaction-sugg", role: "listbox", hidden: true }), sugg = [], index = -1, minuterie = null, demande = 0;
    var morceau = function () { return champ.value.split(/[,;]/).pop().trim(); };
    var fermer = function () { sugg = []; index = -1; liste.hidden = true; liste.textContent = ""; champ.setAttribute("aria-expanded", "false"); };
    var montrer = function () {
      if (!liste.parentNode && champ.parentNode) (champ.closest(".redaction-champ") || champ.parentNode).appendChild(liste);
      liste.textContent = "";
      sugg.forEach(function (x, i) {
        liste.appendChild(el("li", { role: "option", "aria-selected": i === index ? "true" : "false", class: "sugg-contact",
          onmousedown: function (ev) { ev.preventDefault(); ev.stopPropagation(); choisir(x, true); } }, [el("b", { text: x.nom || x.email }), el("span", { text: x.nom ? x.email : "" })]));
      });
      liste.hidden = !sugg.length; champ.setAttribute("aria-expanded", sugg.length ? "true" : "false");
      var actif = liste.children[index]; if (actif && actif.scrollIntoView) actif.scrollIntoView({ block: "nearest" });
    };
    var choisir = function (x, souris) {
      if (champ.bulles) champ.bulles.ajouter(x.email, x.nom);   // champ à bulles : l'adresse choisie devient une bulle
      else {
        var avant = champ.value.split(/[,;]/).slice(0, -1).map(function (t) { return t.trim(); }).filter(Boolean);
        champ.value = avant.concat([x.email]).join(", ") + ", ";
      }
      fermer(); champ.focus();
      if (champ.form) champ.form.dispatchEvent(new Event("input"));   // le message est marqué comme modifié
      // La liste se rouvre pour l'adresse suivante (comme Evoalys) ; après un clic, seulement une fois le bouton relâché,
      // sinon le relâchement tombait sur la nouvelle liste ou sur ce qu'il y a dessous (3 décembre 2026)
      if (souris) setTimeout(function () { if (document.activeElement === champ) chercher(); }, 250); else chercher();
    };
    // Champ vide ou adresse terminée par une virgule : la liste des contacts les plus utilisés s'ouvre d'elle-même,
    // sans présélection (Entrée et Tab gardent leur rôle ; flèche du bas pour choisir).
    var habituels = function (n) {
      var l = contactsPour("", exclus());
      sugg = l.slice(0, 8); index = -1; if (n === demande && document.activeElement === champ) montrer();
    };
    var chercher = function () {
      var q = morceau(), n = ++demande;
      if (!q) {
        clearTimeout(minuterie);
        if (document.activeElement !== champ) { fermer(); return; }
        habituels(n);
        carnetAdresses().then(function () { if (!morceau() && n === demande) habituels(n); });
        return;
      }
      var maj = function (plus) {
        if (n !== demande) return;
        var ex = exclus(), l = contactsPour(q, ex), vus = {};
        l.forEach(function (x) { vus[x.email] = true; });
        (plus || []).forEach(function (x) {
          var e = String(x.email || "").toLowerCase();
          if (!vus[e] && EMAIL_OK.test(e) && ex.indexOf(e) < 0) { vus[e] = true; l.push({ nom: x.nom || "", email: e }); }
        });
        sugg = l.slice(0, 8); index = sugg.length ? 0 : -1; montrer();
      };
      maj();   // tout de suite avec ce qui est déjà sur l'appareil
      clearTimeout(minuterie);
      if (q.length < 2) return;
      minuterie = setTimeout(function () {
        carnetAdresses().then(function () { if (morceau() === q) maj(); });
        if (!S.invite) db.rpc("contacts_mail", { q: q, n: 8 }).then(function (r) { if (morceau() === q) maj(r.data || []); }, function () { /* hors ligne */ });
      }, 180);
    };
    champ.addEventListener("input", chercher);
    champ.addEventListener("focus", function () { if (!morceau()) chercher(); });
    champ.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement !== champ) fermer(); }, 120); });
    champ.addEventListener("keydown", function (ev) {
      if (!sugg.length || liste.hidden) return;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        index = index < 0 ? (ev.key === "ArrowDown" ? 0 : sugg.length - 1) : (index + (ev.key === "ArrowDown" ? 1 : -1) + sugg.length) % sugg.length; montrer();
      } else if ((ev.key === "Enter" || ev.key === "Tab") && index >= 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey) {
        ev.preventDefault(); choisir(sugg[index]);
      } else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); fermer(); }
    });
  }
  // Carnet d'adresses tiré de ce qui est déjà chargé : contacts des fiches clients et partenaires, invités des rendez-vous passés,
  // membres de l'espace partagé. Complété par les expéditeurs des mails (contacts_mail), qui ne couvrent que 60 jours.
  function contactsLocaux(q) {
    var nq = normeTexte(q), vus = {}, l = [];
    var ajoute = function (nom, email, poids) {
      email = String(email || "").trim().toLowerCase();
      if (!EMAIL_OK.test(email)) return;
      if (vus[email]) { vus[email].poids += poids; if (!vus[email].nom && nom) vus[email].nom = nom; return; }
      vus[email] = { nom: nom || "", email: email, poids: poids }; l.push(vus[email]);
    };
    (S.clients || []).forEach(function (c) {
      var d = c.donnees || {};
      if (c.email) ajoute(c.contact || c.nom, c.email, 3);
      (d.contacts || []).forEach(function (k) { if (k && k.email) ajoute([k.nom, c.nom && k.nom !== c.nom ? "(" + c.nom + ")" : ""].filter(Boolean).join(" "), k.email, 3); });
    });
    (S.tousEvenements || S.evenements || []).forEach(function (e) { (e.invites || []).forEach(function (x) { ajoute("", x, 1); }); });
    (S.membres || []).forEach(function (m) { if (m.email) ajoute(m.nom, m.email, 2); });
    return l.filter(function (x) { return normeTexte(x.nom + " " + x.email).indexOf(nq) >= 0; })
      .sort(function (a, b) { return b.poids - a.poids; });
  }
  function preparerInvites(e, modifiable) {
    rdvInvites.deja = (e && e.invites) || []; rdvInvites.nouveaux = [];
    var champ = document.getElementById("rdv-invite"); champ.value = ""; champ.disabled = !modifiable;
    fermerSuggInvites(); afficherInvites();
  }
  (function () {
    var champ = document.getElementById("rdv-invite");
    champ.addEventListener("input", function () {
      clearTimeout(rdvInvites.minuterie);
      var q = champ.value.trim();
      if (/[,;\s]$/.test(champ.value) && EMAIL_OK.test(q.replace(/[,;]+$/, ""))) { ajouterInvite(q); return; }
      if (q.length < 2) { fermerSuggInvites(); return; }
      var pasDeja = function (x) { return rdvInvites.nouveaux.indexOf(x.email) < 0 && rdvInvites.deja.indexOf(x.email) < 0; };
      var montrer = function (liste) {
        var vus = {};
        rdvInvites.sugg = liste.filter(function (x) { if (!x || !x.email || vus[x.email] || !pasDeja(x)) return false; vus[x.email] = true; return true; }).slice(0, 8);
        rdvInvites.index = rdvInvites.sugg.length ? 0 : -1; montrerSuggInvites();
      };
      var locaux = contactsLocaux(q);
      montrer(locaux);   // tout de suite, sans attendre le serveur
      rdvInvites.minuterie = setTimeout(function () {
        db.rpc("contacts_mail", { q: q, n: 8 }).then(function (r) {
          if (champ.value.trim() !== q) return;
          var mails = (r.data || []).map(function (x) { return { nom: x.nom || "", email: String(x.email || "").toLowerCase() }; });
          // Un contact connu par son nom (fiche, mails) passe devant une simple adresse
          montrer(locaux.filter(function (x) { return x.nom; }).concat(mails, locaux));
        }, function () { /* hors ligne : les contacts locaux restent affichés */ });
      }, 180);
    });
    champ.addEventListener("keydown", function (ev) {
      if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && rdvInvites.sugg.length) {
        ev.preventDefault(); rdvInvites.index = (rdvInvites.index + (ev.key === "ArrowDown" ? 1 : -1) + rdvInvites.sugg.length) % rdvInvites.sugg.length; montrerSuggInvites();
      } else if (ev.key === "Enter") {
        if (rdvInvites.index >= 0 && rdvInvites.sugg[rdvInvites.index]) { ev.preventDefault(); ajouterInvite(rdvInvites.sugg[rdvInvites.index].email); }
        else if (EMAIL_OK.test(champ.value.trim())) { ev.preventDefault(); ajouterInvite(champ.value); }
      } else if (ev.key === "Backspace" && !champ.value && rdvInvites.nouveaux.length) { rdvInvites.nouveaux.pop(); afficherInvites(); }
      else if (ev.key === "Escape" && !ev.defaultPrevented && rdvInvites.sugg.length) { ev.preventDefault(); fermerSuggInvites(); }
    });
    champ.addEventListener("blur", function () { setTimeout(function () { if (EMAIL_OK.test(champ.value.trim())) ajouterInvite(champ.value); fermerSuggInvites(); }, 150); });
    ["rdv-projet", "rdv-agenda"].forEach(function (id) { document.getElementById(id).addEventListener("change", afficherInvites); });
  })();

  // ---------- Lieu ou visio d'un rendez-vous ----------
  // Visio créée par l'agenda lui-même : Google Meet sur un agenda Google, Teams sur un agenda Outlook ; ou un lien collé (Zoom, Webex…).
  // Lieu : recherche d'adresse automatique (Base Adresse Nationale pour les adresses, OpenStreetMap / Photon pour les lieux et commerces).
  var rdvModeVisio = { mode: "lieu", visio: null, avant: null };
  function fournisseurAgenda(agendaId) {
    var g = S.agendas.filter(function (x) { return x.id === agendaId; })[0];
    var c = g && S.comptes.filter(function (x) { return x.id === g.compte_id; })[0];
    return c ? c.fournisseur : null;
  }
  function visioDe(e) {
    if (!e) return null;
    if (e.visio) return e.visio;
    var m = /https?:\/\/(?:meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|[\w.-]*zoom\.us|[\w.-]*webex\.com|whereby\.com|meet\.jit\.si)\/[^\s<>"')]+/i.exec([e.lieu, e.description].filter(Boolean).join(" "));
    return m ? m[0] : null;
  }
  function nomVisio(url) {
    return /meet\.google/.test(url) ? "Google Meet" : /teams\./.test(url) ? "Microsoft Teams" : /zoom\.us/.test(url) ? "Zoom" : /webex/.test(url) ? "Webex" : "Visio";
  }
  function preparerLieuVisio(e, modifiable) {
    var $ = function (id) { return document.getElementById(id); };
    var lien = visioDe(e), lieuEstLien = e && e.lieu && /^https?:\/\//.test(e.lieu.trim());
    rdvModeVisio = { mode: lien ? "visio" : e && e.lieu ? "lieu" : (e ? "aucun" : "lieu"), visio: null, avant: e && e.visio ? (/meet\.google/.test(e.visio) ? "meet" : /teams\./.test(e.visio) ? "teams" : null) : null, lien: lien };
    rdvModeVisio.visio = rdvModeVisio.avant || (lien ? "lien" : null);
    $("rdv-lieu").value = e && !lieuEstLien && !(lien && e.lieu && e.lieu.indexOf(lien) >= 0) ? e.lieu || "" : "";
    $("rdv-visio-lien").value = rdvModeVisio.visio === "lien" ? lien : "";
    document.querySelectorAll("#rdv-ou .rdv-mode button").forEach(function (b) { b.disabled = !modifiable; });
    afficherLieuVisio();
  }
  function afficherLieuVisio() {
    var $ = function (id) { return document.getElementById(id); }, m = rdvModeVisio.mode;
    document.querySelectorAll("#rdv-ou .rdv-mode button").forEach(function (b) { b.setAttribute("aria-checked", b.dataset.mode === m ? "true" : "false"); });
    $("rdv-lieu-zone").hidden = m !== "lieu"; $("rdv-visio-zone").hidden = m !== "visio";
    fermerSuggestions();
    if (m !== "visio") return;
    var agendaId = rdvCourant ? rdvCourant.agenda_id : $("rdv-agenda").value, f = fournisseurAgenda(agendaId);
    var natif = f === "google" ? ["meet", "Google Meet"] : f === "microsoft" ? ["teams", "Microsoft Teams"] : null;
    if (!rdvModeVisio.visio) rdvModeVisio.visio = natif ? natif[0] : "lien";
    if (rdvModeVisio.visio !== "lien" && (!natif || natif[0] !== rdvModeVisio.visio)) rdvModeVisio.visio = natif ? natif[0] : "lien";
    var zone = $("rdv-visio-choix"); zone.textContent = "";
    (natif ? [natif] : []).concat([["lien", "Autre lien (Zoom, Webex…)"]]).forEach(function (o) {
      zone.appendChild(el("button", { type: "button", role: "radio", "aria-checked": rdvModeVisio.visio === o[0] ? "true" : "false", class: "visio-" + o[0],
        disabled: $("rdv-titre").disabled, onclick: function () { rdvModeVisio.visio = o[0]; afficherLieuVisio(); if (o[0] === "lien") $("rdv-visio-lien").focus(); } }, [o[1]]));
    });
    $("rdv-visio-lien").hidden = rdvModeVisio.visio !== "lien";
    var info = $("rdv-visio-info"); info.textContent = "";
    var existant = rdvModeVisio.lien && rdvModeVisio.visio !== "lien" ? rdvModeVisio.lien : null;
    if (existant) info.appendChild(el("a", { href: existant, target: "_blank", rel: "noopener", class: "rejoindre", text: "Rejoindre " + nomVisio(existant) + " ↗" }));
    else if (rdvModeVisio.visio === "meet") info.textContent = "Le lien Google Meet est créé dans l'agenda à l'enregistrement et envoyé aux invités.";
    else if (rdvModeVisio.visio === "teams") info.textContent = "La réunion Teams est créée dans Outlook à l'enregistrement, avec son lien.";
    if (existant) info.appendChild(el("button", { type: "button", class: "btn-texte", text: "Copier le lien", onclick: function () {
      navigator.clipboard.writeText(existant).then(function () { signaler("Lien copié"); });
    } }));
  }
  function lireLieuVisio() {
    var $ = function (id) { return document.getElementById(id); }, m = rdvModeVisio.mode;
    var retirer = rdvModeVisio.avant && !(m === "visio" && rdvModeVisio.visio === rdvModeVisio.avant) ? null : undefined;
    if (m === "lieu") return { lieu: $("rdv-lieu").value.trim() || null, visio: retirer };
    if (m === "aucun") return { lieu: null, visio: retirer };
    if (rdvModeVisio.visio === "lien") {
      var l = $("rdv-visio-lien").value.trim();
      if (l && !/^https?:\/\//i.test(l)) return { erreur: "Le lien de visio doit commencer par https://" };
      return { lieu: l || null, visio: retirer };
    }
    return { lieu: null, visio: rdvModeVisio.visio };
  }
  document.querySelectorAll("#rdv-ou .rdv-mode button").forEach(function (b) {
    b.addEventListener("click", function () { rdvModeVisio.mode = b.dataset.mode; afficherLieuVisio(); if (b.dataset.mode === "lieu") document.getElementById("rdv-lieu").focus(); });
  });
  document.getElementById("rdv-agenda").addEventListener("change", function () { if (rdvModeVisio.mode === "visio") { if (rdvModeVisio.visio !== "lien") rdvModeVisio.visio = null; afficherLieuVisio(); } });

  // Recherche d'adresse : saisie -> suggestions (adresses françaises, puis lieux nommés), flèches + Entrée, ou clic
  var suggestionsLieu = [], indexSuggestion = -1, minuterieLieu = null, requeteLieu = 0;
  function fermerSuggestions() {
    var ul = document.getElementById("rdv-suggestions"); ul.hidden = true; ul.textContent = ""; suggestionsLieu = []; indexSuggestion = -1;
    document.getElementById("rdv-lieu").setAttribute("aria-expanded", "false");
  }
  function montrerSuggestions() {
    var ul = document.getElementById("rdv-suggestions"); ul.textContent = "";
    suggestionsLieu.forEach(function (x, i) {
      ul.appendChild(el("li", { role: "option", id: "sugg-" + i, "aria-selected": i === indexSuggestion ? "true" : "false", class: "sugg-" + x.type,
        onmousedown: function (ev) { ev.preventDefault(); choisirSuggestion(i); } }, [el("b", { text: x.nom }), x.detail ? el("span", { text: x.detail }) : null]));
    });
    ul.hidden = !suggestionsLieu.length;
    var champ = document.getElementById("rdv-lieu");
    champ.setAttribute("aria-expanded", suggestionsLieu.length ? "true" : "false");
    if (indexSuggestion >= 0) champ.setAttribute("aria-activedescendant", "sugg-" + indexSuggestion); else champ.removeAttribute("aria-activedescendant");
  }
  function choisirSuggestion(i) {
    var x = suggestionsLieu[i]; if (!x) return;
    document.getElementById("rdv-lieu").value = x.complet;
    fermerSuggestions();
  }
  function chercherLieu(q) {
    var n = ++requeteLieu;
    var ban = fetch("https://api-adresse.data.gouv.fr/search/?limit=4&autocomplete=1&q=" + encodeURIComponent(q) + "&lat=50.63&lon=3.06")
      .then(function (r) { return r.json(); }).then(function (j) {
        return (j.features || []).map(function (f) { var p = f.properties; return { type: "adresse", nom: p.name, detail: p.postcode + " " + p.city, complet: p.label }; });
      }).catch(function () { return []; });
    var photon = fetch("https://photon.komoot.io/api/?limit=5&lang=fr&lat=50.63&lon=3.06&q=" + encodeURIComponent(q))
      .then(function (r) { return r.json(); }).then(function (j) {
        return (j.features || []).filter(function (f) { return f.properties.name && f.properties.osm_key !== "place" && f.properties.osm_key !== "boundary"; }).map(function (f) {
          var p = f.properties, rue = [p.housenumber, p.street].filter(Boolean).join(" "), ville = [p.postcode, p.city || p.town || p.village].filter(Boolean).join(" ");
          return { type: "lieu", nom: p.name, detail: [rue, ville].filter(Boolean).join(", "), complet: [p.name, rue, ville].filter(Boolean).join(", ") };
        });
      }).catch(function () { return []; });
    Promise.all([ban, photon]).then(function (r) {
      if (n !== requeteLieu || document.activeElement !== document.getElementById("rdv-lieu")) return;
      var vus = {}, tout = r[1].slice(0, 3).concat(r[0]).concat(r[1].slice(3));
      suggestionsLieu = tout.filter(function (x) { var k = x.complet.toLowerCase(); if (vus[k]) return false; vus[k] = true; return true; }).slice(0, 7);
      indexSuggestion = -1; montrerSuggestions();
    });
  }
  (function () {
    var champ = document.getElementById("rdv-lieu");
    champ.addEventListener("input", function () {
      clearTimeout(minuterieLieu);
      var q = champ.value.trim();
      if (q.length < 3) { fermerSuggestions(); return; }
      minuterieLieu = setTimeout(function () { chercherLieu(q); }, 220);
    });
    champ.addEventListener("keydown", function (ev) {
      if (!suggestionsLieu.length) return;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        indexSuggestion = (indexSuggestion + (ev.key === "ArrowDown" ? 1 : -1) + suggestionsLieu.length + 1) % (suggestionsLieu.length + 1);
        if (indexSuggestion === suggestionsLieu.length) indexSuggestion = -1;
        montrerSuggestions();
      } else if (ev.key === "Enter" && indexSuggestion >= 0) { ev.preventDefault(); choisirSuggestion(indexSuggestion); }
      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); fermerSuggestions(); }
    });
    champ.addEventListener("blur", function () { setTimeout(fermerSuggestions, 120); });
  })();

  function majJournee() {
    var j = document.getElementById("rdv-journee").checked;
    document.getElementById("rdv-debut").parentNode.hidden = j; document.getElementById("rdv-fin").parentNode.hidden = j;
  }
  document.getElementById("rdv-journee").addEventListener("change", majJournee);
  document.getElementById("rdv-annuler").addEventListener("click", function () { dlgRdv.close(); });
  document.getElementById("btn-rdv").addEventListener("click", function () { ouvrirRdv(null); });
  function ecrireRdv(corps, apres) {
    return db.functions.invoke("agenda-ecrire", { body: corps }).then(function (r) {
      var erreur = r.error ? (r.error.context && r.error.context.json ? null : r.error.message) : r.data && r.data.erreur;
      if (r.error && r.error.context && typeof r.error.context.json === "function") {
        return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      }
      if (erreur) throw new Error(erreur);
      return r.data;
    }).then(apres).catch(function (e) { signaler("Agenda non modifié : " + e.message); chargerTout().then(dessiner); });
  }
  document.getElementById("form-rdv").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var $ = function (id) { return document.getElementById(id); }, e = rdvCourant;
    var projet = $("rdv-projet").value || null;
    if (e && !e.modifiable) { // iCal : seul le projet change, côté cockpit
      e.activite_forcee = projet;
      db.from("evenements").update({ activite_forcee: projet }).eq("id", e.id).then(verifier);
      dlgRdv.close(); dessiner(); return;
    }
    var jour = lireJour($("rdv-jour").value), journee = $("rdv-journee").checked, debut, fin;
    if (journee) { debut = jour; fin = ajouterJours(jour, 1); }
    else {
      var h = function (v) { var p = (v || "00:00").split(":"); var x = new Date(jour); x.setHours(+p[0], +p[1], 0, 0); return x; };
      debut = h($("rdv-debut").value); fin = h($("rdv-fin").value);
      if (fin <= debut) { $("rdv-info").textContent = "La fin doit être après le début."; return; }
    }
    var lv = lireLieuVisio();
    if (lv.erreur) { $("rdv-info").textContent = lv.erreur; return; }
    var corps = { action: e ? "modifier" : "creer", agenda_id: e ? e.agenda_id : $("rdv-agenda").value, evenement_id: e ? e.id : undefined,
      titre: $("rdv-titre").value.trim(), debut: debut.toISOString(), fin: fin.toISOString(), journee: journee, lieu: lv.lieu, visio: lv.visio, activite_forcee: projet,
      invites: rdvInvites.nouveaux.slice() };
    if (!corps.titre) return;
    // Affichage immédiat, puis confirmation par Google / Outlook.
    if (e) Object.assign(e, { titre: corps.titre, debut: corps.debut, fin: corps.fin, journee: journee, lieu: corps.lieu, activite_forcee: projet });
    else S.evenements.push({ id: "temp-" + Date.now(), agenda_id: corps.agenda_id, titre: corps.titre, debut: corps.debut, fin: corps.fin, journee: journee, lieu: corps.lieu, activite_forcee: projet, modifiable: true });
    S.evenements.sort(function (x, y) { return new Date(x.debut) - new Date(y.debut); });
    dlgRdv.close(); dessiner();
    ecrireRdv(corps, function (d) {
      var lien = d && d.evenement && d.evenement.visio;
      signaler((e ? "Rendez-vous modifié" : "Rendez-vous ajouté") + (lien && corps.visio ? " avec son lien " + (corps.visio === "meet" ? "Google Meet" : "Teams") : " dans votre agenda")
        + (corps.invites.length ? " · invitation envoyée à " + corps.invites.length + " personne" + (corps.invites.length > 1 ? "s" : "") : ""));
      chargerTout().then(dessiner);
    });
  });
  // Un même rendez-vous peut exister dans plusieurs agendas (invitation copiée dans « Famille »…) : on supprime toutes les copies modifiables.
  document.getElementById("rdv-supprimer").addEventListener("click", function () {
    var e = rdvCourant;
    if (!e) return;
    var cle = function (x) { return (x.titre || "") + "|" + x.debut + "|" + x.fin; };
    var ecrit = function (x) { var g = S.agendas.filter(function (a) { return a.id === x.agenda_id; })[0]; return !!(x.modifiable && g && g.ecriture && g.compte_id); };
    if (!ecrit(e)) { dlgRdv.close(); effacerDuCockpit(e); return; }
    var copies = (S.tousEvenements || [e]).filter(function (x) { return x.id === e.id || (cle(x) === cle(e) && ecrit(x)); });
    // Copies du même rendez-vous dans un agenda en lecture seule (abonnement) : effacées du cockpit en même temps
    var lecture = (S.tousEvenements || []).filter(function (x) { return cle(x) === cle(e) && !ecrit(x); }).map(function (x) { return x.id; });
    var noms = copies.map(function (x) { var g = S.agendas.filter(function (a) { return a.id === x.agenda_id; })[0]; return g ? g.nom : "agenda"; });
    if (!confirm("Supprimer « " + (e.titre || "ce rendez-vous") + " » " + (copies.length > 1 ? "de vos " + copies.length + " agendas (" + noms.join(", ") + ")" : "de votre agenda (" + noms[0] + ")") + " ?")) return;
    var ids = copies.map(function (x) { return x.id; }).concat(lecture);
    if (lecture.length) db.from("evenements").update({ masque: true }).in("id", lecture).then(function () {});
    S.evenements = S.evenements.filter(function (x) { return ids.indexOf(x.id) < 0; });
    S.tousEvenements = (S.tousEvenements || []).filter(function (x) { return ids.indexOf(x.id) < 0; });
    dlgRdv.close(); dessiner();
    var restants = copies.length;
    copies.forEach(function (x) {
      ecrireRdv({ action: "supprimer", evenement_id: x.id }, function () {
        if (--restants === 0) signaler(copies.length > 1 ? "Rendez-vous supprimé de " + copies.length + " agendas" : "Rendez-vous supprimé de votre agenda");
      });
    });
  });

  // Rendez-vous d'un agenda en lecture seule (abonnement iCal…) : impossible de l'effacer à la source, on l'efface du cockpit
  // (colonne masque, gardée d'une synchro à l'autre) : il disparaît sur tous les appareils, pour Victor et la journée organisée.
  function effacerDuCockpit(e) {
    var cle = function (x) { return (x.titre || "") + "|" + x.debut + "|" + x.fin; };
    var ids = (S.tousEvenements || [e]).filter(function (x) { return x.id === e.id || cle(x) === cle(e); }).map(function (x) { return x.id; });
    var avantE = S.evenements, avantT = S.tousEvenements;
    S.evenements = S.evenements.filter(function (x) { return ids.indexOf(x.id) < 0; });
    S.tousEvenements = (S.tousEvenements || []).filter(function (x) { return ids.indexOf(x.id) < 0; });
    dessiner();
    db.from("evenements").update({ masque: true }).in("id", ids).then(function (r) {
      if (r.error) { S.evenements = avantE; S.tousEvenements = avantT; dessiner(); signaler("Effacement impossible : " + r.error.message); return; }
      signalerAnnulable("« " + (e.titre || "Rendez-vous") + " » effacé du cockpit", function () { reafficherRdv(ids); });
    });
  }
  function reafficherRdv(ids) {
    db.from("evenements").update({ masque: false }).in("id", ids).then(verifier).then(function () { chargerTout().then(dessiner); signaler("Rendez-vous réaffiché"); });
  }

  // ---------- Page Agendas : comptes connectés et agendas suivis ----------
  function connecter(fournisseur, usage) {
    db.functions.invoke("agenda-connexion", { body: { fournisseur: fournisseur, usage: usage || "agenda" } }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data.erreur) throw new Error(r.data.erreur);
      location.href = r.data.url;
    }).catch(function (e) { signaler("Connexion impossible : " + e.message); });
  }
  function vueTaches() {
    var f = document.createDocumentFragment(), iso = isoJour(new Date());
    if (S.filtreTaches && !activite(S.filtreTaches)) S.filtreTaches = "";
    var filtre = S.filtreTaches || "", vue = lirePref("vue-taches", "tableau");
    var ts = S.taches.filter(function (t) { return !filtre || t.activite_id === filtre; });
    var barrePersonnes = filtrePersonnes(filtre, ts);
    if (barrePersonnes) ts = filtrerPour(ts);
    var ouvertes = ts.filter(function (t) { return t.statut !== "fait"; });
    var retard = ouvertes.filter(function (t) { return t.echeance && t.echeance < iso; }).length;
    var jour = ouvertes.filter(function (t) { return t.echeance === iso; }).length;
    f.appendChild(el("section", { class: "hero-projet", style: "--c:" + (filtre ? couleur(filtre) : "var(--encre-2)") }, [
      el("div", {}, [filtre ? iconeProjet(activite(filtre), true) : icone("taches", "grande"), el("p", { class: "surtitre", text: filtre ? nomActivite(filtre) : "Toutes les activités" }), el("h1", { text: "Tâches" }),
        el("p", { class: "chapo", text: ouvertes.length + " ouvertes · " + jour + " pour aujourd'hui" + (retard ? " · " + retard + " en retard" : "") + ". Glissez une carte d'une colonne à l'autre pour changer son statut." })])
    ]));
    var filtres = [{ id: "", nom: "Toutes", couleur: "var(--encre)" }].concat(S.activites).map(function (a) {
      var n = S.taches.filter(function (t) { return t.statut !== "fait" && (!a.id || t.activite_id === a.id); }).length;
      return el("button", { type: "button", class: "filtre", style: "--c:" + a.couleur, "aria-pressed": a.id === filtre ? "true" : "false", onclick: function () {
        if (a.id === filtre) return;
        S.filtreTaches = a.id; S.edition = null; avecTransition(dessiner, "jour");
      } }, [a.id ? iconeProjet(a) : null, nomCourt(a.nom), el("small", { text: String(n) })]);
    });
    f.appendChild(el("nav", { class: "barre-rubriques barre-vues", "aria-label": "Vues des tâches" }, [el("div", { class: "rubriques" }, [commutateurVue("vue-taches", vue), el("span", { class: "sep" })].concat(filtres))]));
    f.appendChild(el("section", { class: "section section-taches" }, [
      barrePersonnes,
      vue === "liste" ? listeNotion(ts, { projet: !filtre }) : tableauTaches(ts, { projet: !filtre, activite: filtre, choixProjet: !filtre })
    ]));
    return f;
  }
  // ---------- Agenda (#agenda, et rubrique Agenda de chaque projet) ----------
  // Mise en page d'une vraie application d'agenda : panneau de gauche (nouveau rendez-vous, mini-calendrier, agendas affichés,
  // à venir), grande zone à droite en Jour / Semaine / Mois / Planning. Chaque agenda a sa couleur. Clic sur un rendez-vous :
  // fiche rapide (rejoindre, modifier, supprimer). Grille : clic ou glisser sur un créneau libre = nouveau rendez-vous ;
  // à la souris, glisser un rendez-vous le déplace et tirer son bas change la fin. Agendas iCal : lecture seule.
  var AG_HEURE = 64; // pixels par heure dans les vues Jour et Semaine (une heure = titre sur 2 lignes + heure, lisibles)
  var VUES_AGENDA = [["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"], ["planning", "Planning"]];
  var PALETTE_AGENDAS = ["#2f6fdb", "#0f9d76", "#e0782b", "#8b5cf6", "#d6455d", "#0e8fa8", "#b8860b", "#5b6b84", "#c0569e", "#4d7c0f"];
  function telephone() { return matchMedia("(max-width: 700px)").matches; }
  function vueAgenda() {
    var v = lirePref("vue-agenda", telephone() ? "planning" : "semaine");
    if (v === "liste") v = "planning";
    return VUES_AGENDA.some(function (x) { return x[0] === v; }) ? v : "semaine";
  }
  function agendasMasques() { try { return JSON.parse(lirePref("agendas-masques", "[]")) || []; } catch (e) { return []; } }
  function agendaDe(e) { return S.agendas.filter(function (g) { return g.id === e.agenda_id; })[0] || null; }
  function deplacable(e) { var g = agendaDe(e); return !!(e.modifiable && g && g.ecriture && g.compte_id && String(e.id).indexOf("temp-") !== 0); }
  // Couleur d'un agenda : celle de son projet pour le premier agenda du projet, sinon une couleur de la palette (toujours la même)
  function couleurAgenda(g) {
    if (!g) return "#8a877f";
    var actifs = S.agendas.filter(function (x) { return x.actif; }), i = actifs.indexOf(g);
    var premier = g.activite_id && activite(g.activite_id) && actifs.filter(function (x) { return x.activite_id === g.activite_id; })[0] === g;
    return premier ? couleur(g.activite_id) : PALETTE_AGENDAS[(i < 0 ? 0 : i) % PALETTE_AGENDAS.length];
  }
  function couleurRdv(e) { return couleurAgenda(agendaDe(e)); }
  function estLong(e) { var a = new Date(e.debut), b = new Date(e.fin); return e.journee || (b - a) >= JOUR || !memeJour(a, new Date(b - 1)); }
  // Rendez-vous des agendas affichés (et du projet, dans une page projet), une seule fois chacun : la copie modifiable d'abord
  function rdvAgenda(debut, fin, projet) {
    var masques = agendasMasques(), vus = {}, prefere = {};
    S.evenements.forEach(function (e) { prefere[e.id] = true; });
    return (S.tousEvenements || S.evenements).filter(function (e) {
      return masques.indexOf(e.agenda_id) < 0 && (!projet || actEv(e) === projet) && new Date(e.debut) < fin && new Date(e.fin) > debut;
    }).sort(function (x, y) { return (prefere[y.id] ? 1 : 0) - (prefere[x.id] ? 1 : 0) || (y.modifiable ? 1 : 0) - (x.modifiable ? 1 : 0); })
      .filter(function (e) { var k = (e.titre || "") + "|" + e.debut + "|" + e.fin; if (vus[k]) return false; vus[k] = true; return true; })
      .sort(function (x, y) { return new Date(x.debut) - new Date(y.debut); });
  }
  function periodeAgenda(vue) {
    if (vue === "jour") return { debut: debutJour(S.jour), fin: ajouterJours(debutJour(S.jour), 1) };
    if (vue === "mois") {
      var p = new Date(S.jour.getFullYear(), S.jour.getMonth(), 1), d = lundi(p), dern = new Date(S.jour.getFullYear(), S.jour.getMonth() + 1, 0);
      return { debut: d, fin: ajouterJours(d, Math.ceil((Math.round((dern - d) / JOUR) + 1) / 7) * 7), mois: p };
    }
    if (vue === "planning") return { debut: debutJour(S.jour), fin: ajouterJours(debutJour(S.jour), 30) };
    return { debut: lundi(S.jour), fin: ajouterJours(lundi(S.jour), 7) };
  }
  function numeroSemaine(d) { var x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), j = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - j); return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / JOUR + 1) / 7); }
  function titrePeriode(vue, p) {
    if (vue === "jour") return fmt(S.jour, { weekday: "long", day: "numeric", month: "long" });
    if (vue === "mois") return fmt(p.mois, { month: "long", year: "numeric" });
    var a = p.debut, b = ajouterJours(p.fin, -1);
    return a.getMonth() === b.getMonth() ? fmt(a, { month: "long", year: "numeric" }) : fmt(a, { month: "short" }).replace(".", "") + " – " + fmt(b, { month: "short", year: "numeric" }).replace(".", "");
  }
  function changerPeriode(sens) {
    var vue = vueAgenda();
    fermerFicheRdv();
    if (sens === 0) return changerJour(new Date());
    if (vue === "mois") return changerJour(new Date(S.jour.getFullYear(), S.jour.getMonth() + sens, 1));
    changerJour(ajouterJours(S.jour, sens * (vue === "jour" ? 1 : vue === "planning" ? 30 : 7)));
  }
  function choisirVue(v) { ecrirePref("vue-agenda", v); S.agCale = null; fermerFicheRdv(); avecTransition(dessiner, "jour"); }
  function nouveauRdv(debut, fin) {
    if (S.agCreer === false) { signaler("Les agendas de ce projet sont en lecture seule : ajoutez ce rendez-vous dans son propre outil."); return; }
    if (!agendasEcriture().length) { signaler(S.invite ? "Aucun agenda de ce projet n'accepte les nouveaux rendez-vous." : "Connectez un compte Google ou Outlook dans Réglages › Agendas pour créer un rendez-vous."); return; }
    fermerFicheRdv(); ouvrirRdv(null, debut);
    if (fin && !document.getElementById("rdv-journee").checked) document.getElementById("rdv-fin").value = hm(fin);
  }
  function plage(e) {
    var a = new Date(e.debut), b = new Date(e.fin);
    if (e.journee) { var der = new Date(b - 1); return memeJour(a, der) ? "Toute la journée" : "Du " + fmt(a, { day: "numeric", month: "short" }) + " au " + fmt(der, { day: "numeric", month: "short" }); }
    return memeJour(a, new Date(b - 1)) ? hm(a) + " – " + hm(b) : fmt(a, { weekday: "short", day: "numeric" }) + " " + hm(a) + " – " + fmt(b, { weekday: "short", day: "numeric" }) + " " + hm(b);
  }
  function nomCompte(c) { return c.email || ""; }
  function compteDe(g) { return g && (S.comptes || []).filter(function (x) { return x.id === g.compte_id; })[0]; }

  // Fiche rapide d'un rendez-vous, posée à côté de lui
  var ficheRdv = null;
  function fermerFicheRdv() { if (ficheRdv) { ficheRdv.remove(); ficheRdv = null; } }
  document.addEventListener("pointerdown", function (ev) { if (ficheRdv && !ficheRdv.contains(ev.target) && !(ev.target.closest && ev.target.closest(".agx-rdv, .agx-barre, .agx-puce, .agx-ligne, .agx-p-rdv"))) fermerFicheRdv(); }, true);
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && ficheRdv) { fermerFicheRdv(); ev.stopPropagation(); } }, true);
  function montrerFicheRdv(e, ancre) {
    fermerFicheRdv();
    var g = agendaDe(e), c = couleurRdv(e), a = new Date(e.debut), lien = visioDe(e), modif = deplacable(e), compte = compteDe(g);
    ficheRdv = el("div", { class: "agx-fiche", role: "dialog", "aria-label": e.titre || "Rendez-vous", style: "--c:" + c }, [
      el("button", { type: "button", class: "agx-fiche-x", "aria-label": "Fermer", text: "×", onclick: fermerFicheRdv }),
      el("div", { class: "agx-fiche-titre" }, [el("i"), el("h3", { text: e.titre || "(sans titre)" })]),
      el("p", { class: "agx-fiche-quand" }, [el("span", { class: "cap", text: fmt(a, { weekday: "long", day: "numeric", month: "long" }) }), el("b", { text: plage(e) })]),
      e.lieu && !(lien && e.lieu === lien) ? el("p", { class: "agx-fiche-ligne lieu", text: e.lieu.split("\n")[0] }) : null,
      lien ? el("a", { class: "agx-rejoindre", href: lien, target: "_blank", rel: "noopener", text: "Rejoindre " + nomVisio(lien) }) : null,
      el("p", { class: "agx-fiche-ligne agenda" }, [el("u", { style: "background:" + c }), (g ? g.nom : "Agenda") + (agendaAutreMembre(g) ? " · agenda de " + (nomMembre(g.membre_id) || "l'équipe") : compte && !S.invite ? " · " + nomCompte(compte) : g && !g.compte_id ? " · iCal" : "")]),
      actEv(e) ? el("p", { class: "agx-fiche-ligne" }, [pastilleProjet(actEv(e))]) : null,
      (e.invites || []).length ? el("p", { class: "agx-fiche-ligne invites", text: e.invites.length + " invité" + (e.invites.length > 1 ? "s" : "") + " : " + e.invites.slice(0, 3).join(", ") + (e.invites.length > 3 ? "…" : "") }) : null,
      el("div", { class: "agx-fiche-actions" }, modif ? [
        el("button", { type: "button", class: "btn-plein petit", text: "Modifier", onclick: function () { fermerFicheRdv(); ouvrirRdv(e); } }),
        el("button", { type: "button", class: "btn-contour petit agx-suppr", text: "Supprimer", onclick: function () { fermerFicheRdv(); rdvCourant = e; document.getElementById("rdv-supprimer").click(); } })
      ] : [
        el("p", { class: "agx-lecture", text: S.invite ? "Lecture seule : ce rendez-vous se modifie dans son agenda d'origine."
          : "Agenda en lecture seule (" + (g && !g.compte_id ? "abonnement" : "sans droit d'écriture") + ") : « Effacer » le retire du cockpit, de Victor et de la journée organisée, sur tous tes appareils ; il reste dans " + (g ? g.nom : "son agenda d'origine") + "." }),
        S.invite ? null : el("button", { type: "button", class: "btn-contour petit agx-suppr", text: "Effacer", onclick: function () { fermerFicheRdv(); effacerDuCockpit(e); } }),
        S.invite ? null : el("button", { type: "button", class: "btn-contour petit", text: "Changer de projet", onclick: function () { fermerFicheRdv(); ouvrirRdv(e); } })
      ])
    ]);
    document.body.appendChild(ficheRdv);
    var r = ancre.getBoundingClientRect(), l = 340, h = ficheRdv.offsetHeight, m = 10;
    var x = r.right + m + l < innerWidth ? r.right + m : r.left - m - l >= 0 ? r.left - m - l : Math.max(m, Math.min(innerWidth - l - m, r.left));
    var y = Math.max(m, Math.min(innerHeight - h - m, r.top));
    if (innerWidth < 560) ficheRdv.classList.add("bas"); else { ficheRdv.style.left = x + "px"; ficheRdv.style.top = y + "px"; }
  }

  // ---------- Page ----------
  function agendaComplet(opts) {
    opts = opts || {};
    var vue = vueAgenda(), p = periodeAgenda(vue), projet = opts.projet || null;
    // Dans un projet dont aucun agenda n'est modifiable (Evoa : iCal en lecture), on ne crée rien : sinon le rendez-vous irait dans un autre agenda
    S.agCreer = !projet || agendasEcriture().some(function (g) { return g.activite_id === projet; });
    var evs = rdvAgenda(p.debut, p.fin, projet);
    var corps = vue === "mois" ? agxMois(p, evs) : vue === "planning" ? agxPlanning(p, evs)
      : agxGrille(vue === "jour" ? [debutJour(S.jour)] : [0, 1, 2, 3, 4, 5, 6].map(function (i) { return ajouterJours(p.debut, i); }), evs);
    var auj = new Date(), dedans = auj >= p.debut && auj < p.fin;
    var tete = el("header", { class: "agx-tete" }, [
      el("button", { type: "button", class: "btn-icone agx-menu", "aria-label": "Agendas et mini-calendrier", title: "Agendas", onclick: function () { document.querySelector(".agx").classList.toggle("cote-ouvert"); } }, [icone("agendas")]),
      el("div", { class: "agx-titre" }, [el("h1", { class: "cap", text: titrePeriode(vue, p) }),
        vue === "semaine" || vue === "jour" ? el("span", { class: "agx-sem", text: "S" + numeroSemaine(p.debut) }) : null]),
      el("div", { class: "agx-nav" }, [
        el("button", { type: "button", class: "btn-contour" + (dedans ? " doux" : ""), text: "Aujourd'hui", title: "Aujourd'hui (T)", onclick: function () { changerPeriode(0); } }),
        el("button", { type: "button", class: "btn-icone", "aria-label": "Précédent", title: "Précédent (←)", onclick: function () { changerPeriode(-1); } }, [icone("retour")]),
        el("button", { type: "button", class: "btn-icone", "aria-label": "Suivant", title: "Suivant (→)", onclick: function () { changerPeriode(1); } }, [icone("fleche")])
      ]),
      el("div", { class: "vues agx-vues", role: "tablist", "aria-label": "Affichage" }, VUES_AGENDA.map(function (v) {
        return el("button", { type: "button", role: "tab", "aria-selected": v[0] === vue ? "true" : "false", text: v[1], onclick: function () { if (v[0] !== vue) choisirVue(v[0]); } });
      }))
    ]);
    return el("div", { class: "agx" + (projet ? " agx-projet" : ""), style: projet ? "--c:" + couleur(projet) : null }, [
      agxCote(vue, p, projet),
      el("section", { class: "agx-principal" }, [tete, el("div", { class: "agx-corps agx-" + vue }, [corps])]),
      el("div", { class: "agx-voile", onclick: function () { document.querySelector(".agx").classList.remove("cote-ouvert"); } })
    ]);
  }
  function vueAgendaPage() { var f = document.createDocumentFragment(); f.appendChild(agendaComplet({})); return f; }

  // Panneau de gauche
  function agxCote(vue, p, projet) {
    var n = new Date();
    if (!S.agMois || S.agMoisJour !== isoJour(S.jour)) { S.agMois = new Date(S.jour.getFullYear(), S.jour.getMonth(), 1); S.agMoisJour = isoJour(S.jour); }
    var mois = S.agMois, d0 = lundi(mois), cases = [], tous = rdvAgenda(d0, ajouterJours(d0, 42), projet);
    for (var i = 0; i < 42; i++) (function (d) {
      var choisi = vue === "semaine" ? lundi(d).getTime() === lundi(S.jour).getTime() : vue === "mois" ? false : memeJour(d, S.jour);
      var plein = tous.some(function (e) { return new Date(e.debut) < ajouterJours(d, 1) && new Date(e.fin) > d; });
      cases.push(el("button", { type: "button", class: "agx-mini-j" + (d.getMonth() !== mois.getMonth() ? " hors" : "") + (memeJour(d, n) ? " auj" : "") + (choisi ? " choisi" : "") + (plein ? " plein" : ""),
        text: String(d.getDate()), "aria-label": fmt(d, { weekday: "long", day: "numeric", month: "long" }), onclick: function () { fermerFicheRdv(); changerJour(d); } }));
    })(ajouterJours(d0, i));
    var mini = el("div", { class: "agx-mini" }, [
      el("div", { class: "agx-mini-tete" }, [el("b", { class: "cap", text: fmt(mois, { month: "long", year: "numeric" }) }),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mois précédent", onclick: function () { S.agMois = new Date(mois.getFullYear(), mois.getMonth() - 1, 1); dessiner(); } }, [icone("retour")]),
        el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Mois suivant", onclick: function () { S.agMois = new Date(mois.getFullYear(), mois.getMonth() + 1, 1); dessiner(); } }, [icone("fleche")])]),
      el("div", { class: "agx-mini-noms" }, ["L", "M", "M", "J", "V", "S", "D"].map(function (x) { return el("span", { text: x }); })),
      el("div", { class: "agx-mini-grille" }, cases)
    ]);
    // Agendas, regroupés par compte
    var masques = agendasMasques(), actifs = S.agendas.filter(function (g) { return g.actif; });
    if (projet) actifs = actifs.filter(function (g) { return g.activite_id === projet || (S.tousEvenements || []).some(function (e) { return e.agenda_id === g.id && actEv(e) === projet; }); });
    var groupes = {};
    actifs.forEach(function (g) {
      var c = compteDe(g), cle = agendaAutreMembre(g) ? "Agenda de " + (nomMembre(g.membre_id) || "l'équipe")
        : g.membre_id ? "Partagés par moi" : c ? (c.fournisseur === "google" ? "Google" : "Outlook") + " · " + nomCompte(c) : "Abonnements iCal";
      (groupes[cle] = groupes[cle] || []).push(g);
    });
    var liste = el("div", { class: "agx-agendas" }, [el("p", { class: "agx-etiquette", text: projet ? "Agendas du projet" : "Mes agendas" })].concat(Object.keys(groupes).map(function (cle) {
      return el("div", { class: "agx-groupe" }, [S.invite && !groupes[cle][0].membre_id ? null : el("p", { class: "agx-compte", text: cle, title: cle })].concat(groupes[cle].map(function (g) {
        var vu = masques.indexOf(g.id) < 0, lecture = !(g.ecriture && g.compte_id);
        return el("button", { type: "button", class: "agx-agenda", role: "checkbox", "aria-checked": vu ? "true" : "false", style: "--c:" + couleurAgenda(g),
          title: (vu ? "Masquer" : "Afficher") + " « " + g.nom + " »" + (lecture ? " (lecture seule)" : "") + (g.derniere_erreur ? "\nErreur de lecture : " + g.derniere_erreur : ""),
          onclick: function () {
            var m = agendasMasques(), k = m.indexOf(g.id);
            if (k >= 0) m.splice(k, 1); else m.push(g.id);
            ecrirePref("agendas-masques", JSON.stringify(m)); fermerFicheRdv(); dessiner();
          } }, [el("i"), el("span", { text: g.nom }), g.derniere_erreur ? el("small", { class: "agx-erreur", text: "erreur" }) : lecture ? el("small", { text: "lecture" }) : null]);
      })));
    })).concat(actifs.length ? [] : [el("p", { class: "agx-vide", text: S.invite ? "Aucun agenda partagé pour l'instant." : "Aucun agenda : reliez Google ou Outlook dans Réglages › Agendas." })]));
    // À venir
    var prochains = rdvAgenda(n, ajouterJours(n, 30), projet).filter(function (e) { return !e.journee; }).slice(0, 5);
    var avenir = el("div", { class: "agx-avenir" }, [el("p", { class: "agx-etiquette", text: "À venir" })].concat(prochains.length ? prochains.map(function (e) {
      var a = new Date(e.debut), enCours = a <= n;
      var b = el("button", { type: "button", class: "agx-ligne" + (enCours ? " en-cours" : ""), style: "--c:" + couleurRdv(e) }, [
        el("i"), el("span", {}, [el("b", { text: e.titre || "(sans titre)" }), el("small", { text: enCours ? "En cours · jusqu'à " + hm(new Date(e.fin)) : (memeJour(a, n) ? "Aujourd'hui" : quand(a)) + " · " + hm(a) })])]);
      b.addEventListener("click", function () { montrerFicheRdv(e, b); });
      return b;
    }) : [el("p", { class: "agx-vide", text: "Rien de prévu dans les 30 jours." })]));
    return el("aside", { class: "agx-cote" }, [
      S.agCreer === false ? null : el("button", { type: "button", class: "btn-plein agx-nouveau", disabled: !agendasEcriture().length, onclick: function () { nouveauRdv(null); } }, [el("span", { text: "+" }), "Nouveau rendez-vous"]),
      mini, liste, avenir
    ]);
  }

  // ---------- Jour et Semaine : grille des heures ----------
  function agxGrille(jours, evs) {
    var n = new Date(), nb = jours.length, y = function (h) { return h * AG_HEURE; };
    var idx = function (d) { return Math.round((debutJour(d) - jours[0]) / JOUR); };
    var tete = el("div", { class: "agx-g-tete", style: "--n:" + nb }, [el("span", { class: "agx-g-coin" })].concat(jours.map(function (d) {
      var nbJ = evs.filter(function (e) { return new Date(e.debut) < ajouterJours(d, 1) && new Date(e.fin) > d; }).length;
      return el("button", { type: "button", class: "agx-g-jour" + (memeJour(d, n) ? " auj" : "") + (d.getDay() % 6 === 0 ? " we" : ""), title: nb > 1 ? "Voir la journée" : null,
        onclick: function () { if (nb > 1) { S.jour = debutJour(d); choisirVue("jour"); } } }, [
        el("span", { text: fmt(d, { weekday: nb > 1 ? "short" : "long" }).replace(".", "") }), el("b", { text: String(d.getDate()) }),
        nb === 1 ? el("small", { text: nbJ ? nbJ + " rendez-vous" : "Journée libre" }) : null]);
    })));
    // Journée entière et rendez-vous sur plusieurs jours : des barres qui s'étirent d'une colonne à l'autre
    var longs = evs.filter(estLong).map(function (e) {
      return { e: e, s: Math.max(0, idx(new Date(e.debut))), f: Math.min(nb - 1, idx(new Date(new Date(e.fin) - 1))) };
    }).filter(function (x) { return x.f >= x.s && x.s < nb; }).sort(function (a, b) { return a.s - b.s || (b.f - b.s) - (a.f - a.s); });
    var couloirs = [];
    longs.forEach(function (x) { var k = couloirs.findIndex(function (f) { return f < x.s; }); if (k < 0) { k = couloirs.length; couloirs.push(-1); } couloirs[k] = x.f; x.k = k; });
    var bande = el("div", { class: "agx-g-bande", style: "--n:" + nb }, [el("span", { class: "agx-g-coin", style: "grid-row:1 / span " + Math.max(1, couloirs.length), text: "Journée" })].concat(longs.map(function (x) {
      var e = x.e, b = el("button", { type: "button", class: "agx-barre", style: "grid-column:" + (x.s + 2) + " / " + (x.f + 3) + ";grid-row:" + (x.k + 1) + ";--c:" + couleurRdv(e), title: (e.titre || "") + " · " + plage(e) }, [e.titre || "(sans titre)"]);
      b.addEventListener("click", function () { montrerFicheRdv(e, b); });
      return b;
    })));
    var heures = el("div", { class: "agx-g-heures" });
    for (var h = 1; h < 24; h++) heures.appendChild(el("span", { style: "top:" + y(h) + "px", text: pad(h) + ":00" }));
    var cols = jours.map(function (d, rang) {
      var col = el("div", { class: "agx-g-col" + (memeJour(d, n) ? " auj" : "") + (d.getDay() % 6 === 0 ? " we" : ""), "data-rang": String(rang) });
      activerCreation(col, d);
      var fj = ajouterJours(d, 1);
      var items = evs.filter(function (e) { return !estLong(e) && new Date(e.debut) < fj && new Date(e.fin) > d; })
        .map(function (e) { return { ev: e, s: hDec(new Date(e.debut)), e: memeJour(new Date(e.fin), d) ? hDec(new Date(e.fin)) : 24 }; })
        .sort(function (a, b) { return a.s - b.s || b.e - a.e; });
      var groupes = [], g = null;
      items.forEach(function (x) { if (!g || x.s >= g.fin) { g = { items: [], fin: x.e }; groupes.push(g); } g.items.push(x); g.fin = Math.max(g.fin, x.e); });
      groupes.forEach(function (gr) {
        var c = [];
        gr.items.forEach(function (x) { var k = c.findIndex(function (f) { return f <= x.s + 1e-6; }); if (k < 0) { k = c.length; c.push(0); } c[k] = x.e; x.col = k; });
        // Un rendez-vous s'élargit vers la droite tant que les colonnes voisines sont libres sur son créneau
        gr.items.forEach(function (x) {
          x.span = 1;
          for (var j = x.col + 1; j < c.length; j++) {
            if (gr.items.some(function (o) { return o.col === j && o.s < x.e && o.e > x.s; })) break;
            x.span++;
          }
        });
        gr.items.forEach(function (x) {
          var e = x.ev, a = new Date(e.debut), b = new Date(e.fin), haut = Math.max(20, y(x.e) - y(x.s) - 2), mobile = deplacable(e);
          var serre = nb > 1 && c.length / x.span >= 2.5 || c.length / x.span >= 5;
          var etat = b < n ? " passe" : a <= n ? " en-cours" : "", taille = haut < 34 ? " court" : haut >= 70 ? " grand" : "";
          if (serre) taille += " serre";
          var lien = visioDe(e);
          // Nombre de lignes du titre selon la hauteur du bloc : tout ce qui tient s'affiche, sans ligne coupée à moitié
          var petit = serre || (nb > 1 && telephone()), lignes = taille.indexOf("court") >= 0 ? 1
            : Math.max(1, Math.floor((haut - (petit ? 6 : 8) - (petit ? 0 : 14)) / (petit ? 13.2 : 15)));
          if (!petit && lignes > 2 && taille.indexOf("grand") >= 0 && (e.lieu || lien)) lignes--; // place pour le lieu
          var infobulle = (e.titre || "(sans titre)") + "\n" + plage(e) + (e.lieu ? "\n" + e.lieu.split("\n")[0] : "");
          var bt = el("button", { type: "button", class: "agx-rdv" + etat + taille + (mobile ? " mobile" : "") + (taille.indexOf("court") >= 0 ? " coupe" : ""), "aria-label": (e.titre || "Rendez-vous") + ", " + plage(e), title: infobulle,
            style: "top:" + y(x.s) + "px;height:" + haut + "px;--h:" + haut + "px;left:calc((100% - 6px) * " + x.col / c.length + ");width:calc((100% - 6px) * " + x.span / c.length + " - 2px);z-index:" + (1 + x.col) + ";--c:" + couleurRdv(e) + ";--l:" + lignes }, [
            el("b", { text: e.titre || "(sans titre)" }),
            el("span", { class: "agx-heure", text: hm(a) + " – " + hm(b) }),
            e.lieu && !(lien && e.lieu === lien) ? el("span", { class: "agx-lieu", text: e.lieu.split("\n")[0] }) : lien ? el("span", { class: "agx-lieu visio", text: nomVisio(lien) }) : null,
            mobile ? el("i", { class: "agx-poignee", "aria-hidden": "true" }) : null]);
          bt.addEventListener("click", function () { if (!S.agVientDeGlisser) montrerFicheRdv(e, bt); });
          if (mobile) bt.addEventListener("pointerdown", function (ev) { glisserRdv(ev, bt, e, col, nb); });
          col.appendChild(bt);
        });
      });
      return col;
    });
    var grille = el("div", { class: "agx-g-grille", style: "--n:" + nb + ";height:" + y(24) + "px" }, [heures].concat(cols));
    var ji = jours.findIndex(function (d) { return memeJour(d, n); });
    if (ji >= 0) grille.appendChild(el("div", { class: "agx-maintenant", id: "ag-maintenant", style: "top:" + y(hDec(n)) + "px;--rang:" + ji }, [el("span", { text: hm(n) })]));
    return el("div", { class: "agx-g" }, [tete, bande, el("div", { class: "agx-g-defile", id: "ag-defile" }, [grille])]);
  }

  // Créer en cliquant, ou en glissant sur des créneaux libres (souris) : l'heure de fin suit le glisser
  function hTexteQ(q) { return pad(Math.floor(q / 4)) + ":" + pad((q % 4) * 15); }
  function activerCreation(col, d) {
    col.addEventListener("pointerdown", function (ev) {
      if (ev.target !== col || ev.button !== 0 || ev.pointerType === "touch") return;
      var r = col.getBoundingClientRect(), quart = function (cy) { return Math.max(0, Math.min(96, Math.round((cy - r.top) / AG_HEURE * 4))); };
      var q0 = Math.max(0, Math.min(94, Math.floor((ev.clientY - r.top) / AG_HEURE * 2) * 2)), a = q0, b = q0 + 4, parti = false, choix = null;
      function bouge(m) {
        if (!parti && Math.abs(m.clientY - ev.clientY) < 6) return;
        if (!parti) { parti = true; S.agGlisse = true; fermerFicheRdv(); choix = el("div", { class: "agx-choix" }, [el("span")]); col.appendChild(choix); }
        var q = quart(m.clientY);
        if (q > q0) { a = q0; b = Math.max(q0 + 1, q); } else { a = Math.min(q, q0); b = q0 + 2; }
        choix.style.top = a * AG_HEURE / 4 + "px"; choix.style.height = (b - a) * AG_HEURE / 4 + "px";
        choix.firstChild.textContent = hTexteQ(a) + " – " + hTexteQ(b);
      }
      function lache() {
        document.removeEventListener("pointermove", bouge); document.removeEventListener("pointerup", lache);
        S.agGlisse = false;
        if (choix) choix.remove();
        var x = new Date(d), z = new Date(d); x.setHours(0, a * 15, 0, 0); z.setHours(0, Math.min(b * 15, 24 * 60 - 1), 0, 0);
        nouveauRdv(x, z);
      }
      document.addEventListener("pointermove", bouge); document.addEventListener("pointerup", lache);
    });
    col.addEventListener("click", function (ev) { // au doigt : un appui sur un créneau libre crée un rendez-vous d'une heure
      if (ev.target !== col || ev.pointerType !== "touch") return;
      var r = col.getBoundingClientRect(), h = Math.max(0, Math.min(23, (ev.clientY - r.top) / AG_HEURE)), x = new Date(d);
      x.setHours(Math.floor(h), Math.floor((h % 1) * 2) * 30, 0, 0); nouveauRdv(x, new Date(x.getTime() + 3600000));
    });
  }

  // Glisser un rendez-vous à la souris : déplacer (corps) ou changer la fin (poignée du bas), par quarts d'heure, d'un jour à l'autre.
  function glisserRdv(ev, bt, e, col, nb) {
    if (ev.pointerType === "touch" || ev.button !== 0) return;
    var etirer = ev.target.classList.contains("agx-poignee"), x0 = ev.clientX, y0 = ev.clientY;
    var d0 = new Date(e.debut), f0 = new Date(e.fin), dureeMin = Math.round((f0 - d0) / 60000), top0 = parseFloat(bt.style.top), h0 = parseFloat(bt.style.height);
    var largeur = col.getBoundingClientRect().width, rang = +col.dataset.rang, minDebut = d0.getHours() * 60 + d0.getMinutes();
    var parti = false, dj = 0, dm = 0, heure = bt.querySelector(".agx-heure");
    var borne = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
    function nouveauDebut() { var x = new Date(d0.getTime() + dm * 60000); x.setDate(x.getDate() + dj); return x; }
    function bouge(m) {
      if (!parti && Math.abs(m.clientX - x0) + Math.abs(m.clientY - y0) < 5) return;
      if (!parti) { parti = true; S.agGlisse = true; bt.classList.add("glisse"); fermerFicheRdv(); }
      dm = Math.round((m.clientY - y0) / AG_HEURE * 4) * 15;
      if (etirer) {
        dm = borne(dm, 15 - dureeMin, 1440 - minDebut - dureeMin);
        bt.style.height = Math.max(20, h0 + dm / 60 * AG_HEURE) + "px";
        heure.textContent = hm(d0) + " – " + hm(new Date(f0.getTime() + dm * 60000));
      } else {
        dj = borne(Math.round((m.clientX - x0) / largeur), -rang, nb - 1 - rang);
        dm = borne(dm, -minDebut, Math.max(-minDebut, 1440 - minDebut - dureeMin));
        var nd = nouveauDebut();
        bt.style.top = (top0 + dm / 60 * AG_HEURE) + "px";
        bt.style.transform = "translateX(" + dj * largeur + "px)";
        heure.textContent = (dj ? fmt(nd, { weekday: "short" }).replace(".", "") + " " : "") + hm(nd) + " – " + hm(new Date(nd.getTime() + dureeMin * 60000));
      }
    }
    function lache() {
      document.removeEventListener("pointermove", bouge); document.removeEventListener("pointerup", lache); document.removeEventListener("pointercancel", lache);
      S.agGlisse = false;
      if (!parti) return;
      S.agVientDeGlisser = true; setTimeout(function () { S.agVientDeGlisser = false; }, 0);
      if (!dm && !dj) { bt.classList.remove("glisse"); bt.style.transform = ""; return; }
      var debut = etirer ? d0 : nouveauDebut(), fin = etirer ? new Date(f0.getTime() + dm * 60000) : new Date(debut.getTime() + dureeMin * 60000);
      Object.assign(e, { debut: debut.toISOString(), fin: fin.toISOString() });
      S.evenements.sort(function (a, b) { return new Date(a.debut) - new Date(b.debut); });
      dessiner();
      ecrireRdv({ action: "modifier", evenement_id: e.id, titre: e.titre || "(sans titre)", debut: e.debut, fin: e.fin, journee: false, lieu: e.lieu || null }, function () {
        signaler("« " + (e.titre || "Rendez-vous") + " » " + (etirer ? "se termine à " + hm(fin) : "déplacé au " + fmt(debut, { weekday: "long", day: "numeric", month: "long" }) + " à " + hm(debut)));
        chargerTout().then(dessinerFond);
      });
    }
    document.addEventListener("pointermove", bouge); document.addEventListener("pointerup", lache); document.addEventListener("pointercancel", lache);
  }

  // ---------- Mois ----------
  function agxMois(p, evs) {
    var n = new Date(), cases = [], semaines = Math.round((p.fin - p.debut) / JOUR / 7);
    for (var d = p.debut; d < p.fin; d = ajouterJours(d, 1)) (function (jour) {
      var fj = ajouterJours(jour, 1);
      var du = evs.filter(function (e) { return new Date(e.debut) < fj && new Date(e.fin) > jour; })
        .sort(function (a, b) { return (estLong(b) ? 1 : 0) - (estLong(a) ? 1 : 0) || new Date(a.debut) - new Date(b.debut); });
      var max = 3, montres = du.slice(0, du.length > max ? max - 1 : max);
      var cell = el("div", { class: "agx-m-case" + (jour.getMonth() !== p.mois.getMonth() ? " hors" : "") + (memeJour(jour, n) ? " auj" : "") + (jour.getDay() % 6 === 0 ? " we" : "") }, [
        el("button", { type: "button", class: "agx-m-num", text: jour.getDate() === 1 ? fmt(jour, { day: "numeric", month: "short" }).replace(".", "") : String(jour.getDate()), title: "Voir la journée",
          onclick: function () { S.jour = debutJour(jour); choisirVue("jour"); } })
      ].concat(montres.map(function (e) {
        var long = estLong(e), b = el("button", { type: "button", class: "agx-puce" + (long ? " long" : "") + (new Date(e.fin) < n ? " passe" : ""), style: "--c:" + couleurRdv(e) },
          [long ? null : el("i"), long ? null : el("span", { text: hm(new Date(e.debut)) }), el("b", { text: e.titre || "(sans titre)" })]);
        b.addEventListener("click", function () { montrerFicheRdv(e, b); });
        return b;
      }), du.length > montres.length ? [el("button", { type: "button", class: "agx-plus", text: (du.length - montres.length) + " de plus",
        onclick: function () { S.jour = debutJour(jour); choisirVue("jour"); } })] : []));
      cell.addEventListener("click", function (ev) { if (ev.target === cell) { var x = new Date(jour); x.setHours(9, 0, 0, 0); nouveauRdv(memeJour(jour, n) ? null : x); } });
      cases.push(cell);
    })(d);
    var noms = [];
    for (var i = 0; i < 7; i++) noms.push(el("span", { text: fmt(ajouterJours(p.debut, i), { weekday: telephone() ? "narrow" : "short" }).replace(".", "") }));
    return el("div", { class: "agx-m" }, [el("div", { class: "agx-m-noms" }, noms), el("div", { class: "agx-m-grille", style: "--s:" + semaines }, cases)]);
  }

  // ---------- Planning : 30 jours, jour par jour ----------
  function agxPlanning(p, evs) {
    var n = new Date(), blocs = [];
    for (var d = p.debut; d < p.fin; d = ajouterJours(d, 1)) (function (jour) {
      var fj = ajouterJours(jour, 1);
      var du = evs.filter(function (e) { return new Date(e.debut) < fj && new Date(e.fin) > jour; })
        .sort(function (a, b) { return (estLong(b) ? 1 : 0) - (estLong(a) ? 1 : 0) || new Date(a.debut) - new Date(b.debut); });
      if (!du.length && !memeJour(jour, n)) return;
      blocs.push(el("section", { class: "agx-p-jour" + (memeJour(jour, n) ? " auj" : "") }, [
        el("header", {}, [el("b", { text: String(jour.getDate()) }), el("span", {}, [el("strong", { class: "cap", text: fmt(jour, { weekday: "long" }) }), el("small", { class: "cap", text: fmt(jour, { month: "long", year: "numeric" }) })]),
          memeJour(jour, n) ? el("em", { text: "Aujourd'hui" }) : null]),
        el("div", { class: "agx-p-liste" }, (du.length ? du.map(function (e) {
          var a = new Date(e.debut), b = new Date(e.fin), g = agendaDe(e), lien = visioDe(e), etat = b < n ? " passe" : a <= n ? " en-cours" : "";
          var ligne = el("div", { class: "agx-p-rdv" + etat, style: "--c:" + couleurRdv(e), tabindex: "0", role: "button" }, [
            el("time", {}, estLong(e) ? [el("span", { text: "Journée" })] : [el("span", { text: hm(a) }), el("small", { text: hm(b) })]),
            el("i"),
            el("div", {}, [el("b", { text: e.titre || "(sans titre)" }), el("small", { text: [g ? g.nom : null, e.lieu && !(lien && e.lieu === lien) ? e.lieu.split("\n")[0] : null].filter(Boolean).join(" · ") })]),
            lien && b >= n && a - n < 30 * 60000 ? el("a", { class: "agx-rejoindre petit", href: lien, target: "_blank", rel: "noopener", text: "Rejoindre", onclick: function (ev) { ev.stopPropagation(); } }) : null
          ]);
          ligne.addEventListener("click", function () { montrerFicheRdv(e, ligne); });
          ligne.addEventListener("keydown", function (ev) { if (ev.key === "Enter") montrerFicheRdv(e, ligne); });
          return ligne;
        }) : [el("p", { class: "agx-vide", text: "Rien de prévu aujourd'hui." })]).concat(agendasEcriture().length ? [el("button", { type: "button", class: "agx-p-ajout", text: "+ Ajouter",
          onclick: function () { var x = new Date(jour); x.setHours(9, 0, 0, 0); nouveauRdv(memeJour(jour, n) ? null : x); } })] : []))
      ]));
    })(d);
    return el("div", { class: "agx-p" }, blocs.length ? blocs : [el("p", { class: "agx-vide grand", text: "Aucun rendez-vous sur les 30 prochains jours." })]);
  }

  // ---------- Page Tri des boîtes : ce que Victor range chaque matin, et les boîtes qu'il lit ----------
  var PERIODES_TRI = [{ id: "1", nom: "Aujourd'hui" }, { id: "7", nom: "7 jours" }, { id: "30", nom: "30 jours" }];
  function chargerTri() {
    var p = S.triPeriode || "1", cle = p + "|" + Math.floor(Date.now() / 60000);
    if (S.triCle === cle || S.triEnCours) return;
    S.triEnCours = true;
    var depuis = p === "1" ? debutJour(new Date()) : ajouterJours(debutJour(new Date()), -(+p - 1));
    db.rpc("tri_resume", { depuis: depuis.toISOString() }).then(function (r) {
      S.triEnCours = false; verifier(r); S.tri = r.data; S.triCle = cle;
      if (S.route === "mails" && !enSaisie()) dessiner();
    });
  }
  // Signatures : une par boîte, ajoutée par Victor à ce qu'il rédige depuis cette boîte (réponses préparées, invitations, réponses d'absence).
  // Comme la page Signature d'Evoalys : photo, informations, aperçu en direct, copie pour Outlook (HTML ou image) et JPEG.
  // Les informations sont dans signatures.infos ; html et texte en sont tirés à l'enregistrement.
  var NOMS_BOITES = { "arouzier@gmail.com": "Gmail", "camprouziermarechal@gmail.com": "Camp", "a.rouzier@evoa-courtage.fr": "Evoa", "antonin.rouzier@harnes-volleyball.fr": "Harnes" };
  // --- Signatures : la carte mise en forme et la version texte, tirées des informations de chaque boîte (signatures.infos) ---
  function echapper(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function siteCourt(s) { return String(s || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""); }
  function lienTel(t) { var c = String(t || "").replace(/[^\d+]/g, ""); return c.charAt(0) === "0" && c.length === 10 ? "+33" + c.slice(1) : c; }
  var POLICE = "font-family:Arial,Helvetica,sans-serif;", ETROITE = "font-family:'Arial Narrow',Arial,sans-serif;";
  // o.mentions === false : sans les mentions légales ; o.avis === false : sans le lien d'avis Google (version image)
  function signatureHtml(i, o) {
    o = o || {};
    if (i.modele === "evoalys") return signatureEvoalys(i, o);
    var c = i.couleur || "#111", e = echapper, lig = POLICE + "font-size:12px;line-height:18px;color:#111;";
    var texte = '<div style="' + ETROITE + 'font-size:19px;line-height:22px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#111">' + e(i.nom) + "</div>"
      + (i.fonction ? '<div style="' + POLICE + 'font-size:13px;line-height:18px;color:#5f5b57;padding-top:2px">' + e(i.fonction) + "</div>" : "")
      + (i.marque ? '<div style="' + ETROITE + "font-size:14px;line-height:19px;font-weight:700;letter-spacing:" + (i.marque_espacement || ".6px") + ";text-transform:uppercase;color:" + c + ';padding-top:6px">' + e(i.marque) + "</div>" : "");
    var puce = function (l) { return '<span style="color:' + c + ';font-weight:700">' + l + "</span>&nbsp;"; };
    var contact = [];
    if (i.telephone) contact.push(puce("T") + '<a href="tel:' + e(lienTel(i.telephone)) + '" style="color:#111;text-decoration:none;">' + e(i.telephone) + "</a>");
    if (i.contact === "site" && i.site) contact.push(puce("W") + '<a href="' + e(i.site) + '" style="color:#111;text-decoration:none;">' + e(siteCourt(i.site)) + "</a>");
    else if (i.mail) contact.push(puce("M") + '<a href="mailto:' + e(i.mail) + '" style="color:#111;text-decoration:none;">' + e(i.mail) + "</a>");
    if (contact.length) texte += '<div style="' + lig + 'padding-top:4px;">' + contact.join("&nbsp;&nbsp; ") + "</div>";
    (i.lignes || []).forEach(function (l) { if (l) texte += '<div style="' + lig + '"><span style="color:#5f5b57">' + e(l) + "</span></div>"; });
    if (i.contact !== "site" && i.site) texte += '<div style="' + lig + '"><a href="' + e(i.site) + '" style="color:' + c + ';text-decoration:none;font-weight:700;">' + e(siteCourt(i.site)) + "</a>"
      + (i.accroche ? '<span style="color:#5f5b57">&nbsp;·&nbsp;' + e(i.accroche) + "</span>" : "") + "</div>";
    if (o.avis !== false && i.avis && /^https:\/\//.test(i.lien_avis || "")) texte += '<div style="' + lig + '"><a href="' + e(i.lien_avis) + '" style="color:' + c + ';text-decoration:none;font-weight:700;">Laissez-moi votre avis sur Google →</a></div>';
    var lw = +i.logo_largeur || 100, lh = +i.logo_hauteur || 0;
    var logo = function (max) {
      var w = Math.min(lw, max), h = lh ? Math.round(lh * w / lw) : 0;
      return i.logo ? '<img src="' + e(i.logo) + '" alt="' + e(i.marque || "") + '" width="' + w + '"' + (h ? ' height="' + h + '"' : "") + ' style="display:block;width:' + w + "px;height:" + (h ? h + "px" : "auto") + ";border:0" + (i.logo_arrondi ? ";border-radius:" + i.logo_arrondi + "px" : "") + '">' : "";
    };
    var cellules;
    if (i.photo) cellules = '<td style="padding:0 16px 0 0;vertical-align:middle"><img src="' + e(i.photo) + '" alt="' + e(i.nom) + '" width="84" height="84" style="display:block;width:84px;height:84px;border:0;border-radius:42px"></td>'
      + '<td style="padding:0 18px 0 16px;border-left:3px solid ' + c + ';vertical-align:middle">' + texte + "</td>"
      + (i.logo ? '<td style="padding:0 0 0 18px;border-left:1px solid #e6e2dc;vertical-align:middle">' + logo(84) + "</td>" : "");
    else cellules = (i.logo ? '<td style="padding:0 16px 0 0;border-right:3px solid ' + c + ';vertical-align:middle">' + logo(lw) + "</td>" : "")
      + '<td style="padding:0 0 0 ' + (i.logo ? 16 : 0) + 'px;vertical-align:middle">' + texte + "</td>";
    var h = '<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0"><tr>' + cellules + "</tr></table>";
    if (o.mentions !== false && i.mentions) h += '<div style="' + POLICE + 'font-size:10px;line-height:14px;color:#8a8580;max-width:620px;padding-top:12px">'
      + i.mentions.split("\n").filter(Boolean).map(function (l) {
        return e(l).replace(/\b(www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi, '<a href="https://$1" style="color:#5f5b57;text-decoration:none;">$1</a>');
      }).join("<br>") + "</div>";
    return h;
  }
  // Modèle Evoalys (boîte Evoa) : la carte de la page Signature d'Evoalys, photo dans un anneau, logo à droite, bandeau d'avis Google
  var EVO_1 = "#2F5D9F", EVO_2 = "#3D2A6E", EVO_DEGRADE = "background:#2F5D9F;background-image:linear-gradient(135deg,#2F5D9F,#3D2A6E);";
  function signatureEvoalys(i, o) {
    o = o || {};
    var e = echapper, police = "font-family:'Segoe UI',Arial,Helvetica,sans-serif;";
    var visage = i.avatar || i.photo
      ? '<img src="' + e(i.avatar || i.photo) + '" width="90" height="90" alt="' + e(i.nom) + '" style="display:block;width:90px;height:90px;border:0;outline:none;border-radius:45px;">'
      : '<table cellpadding="0" cellspacing="0" border="0" role="presentation"><tr><td width="90" height="90" align="center" valign="middle" bgcolor="' + EVO_1 + '" style="width:90px;height:90px;border-radius:45px;' + EVO_DEGRADE + 'color:#fff;font-size:30px;font-weight:700;' + police + '">' + e(initialesSig(i.nom)) + "</td></tr></table>";
    var puce = function (l) {
      return '<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-collapse:separate;"><tr><td width="20" height="20" align="center" valign="middle" bgcolor="' + EVO_1 + '" style="width:20px;height:20px;min-width:20px;border-radius:10px;' + EVO_DEGRADE
        + 'color:#ffffff;font-size:10px;font-weight:700;line-height:20px;mso-line-height-rule:exactly;text-align:center;font-family:Arial,Helvetica,sans-serif;">' + l + "</td></tr></table>";
    };
    var lignes = "";
    if (i.telephone) lignes += '<tr><td style="padding:0 8px 6px 0;vertical-align:middle;">' + puce("T") + '</td><td style="padding:0 0 6px 0;font-size:13px;line-height:20px;vertical-align:middle;"><a href="tel:' + e(lienTel(i.telephone)) + '" style="color:#4F4F51;text-decoration:none;font-weight:600;">' + e(i.telephone) + "</a></td></tr>";
    if (i.site) lignes += '<tr><td style="padding:0 8px 0 0;vertical-align:middle;">' + puce("W") + '</td><td style="font-size:13px;line-height:20px;vertical-align:middle;"><a href="' + e(i.site) + '" style="color:#4F4F51;text-decoration:none;font-weight:600;">' + e(siteCourt(i.site)) + "</a></td></tr>";
    var logo = i.logo ? '<td width="132" style="width:132px;padding:20px 22px 20px 6px;vertical-align:middle;border-left:1px solid #e4e7f0;"><a href="' + e(i.site || "#") + '" style="text-decoration:none;"><img src="' + e(i.logo) + '" width="118" alt="' + e(i.marque || "") + '" style="display:block;width:118px;height:auto;border:0;margin-left:14px;"></a></td>' : "";
    var col = logo ? 4 : 3, avis = "";
    if (o.avis !== false && i.avis && /^https:\/\//.test(i.lien_avis || "")) avis = '<tr><td colspan="' + col + '" style="padding:0;"><table cellpadding="0" cellspacing="0" border="0" role="presentation" width="100%" style="border-collapse:collapse;"><tr>'
      + '<td style="background:#f5f7fc;border-top:1px solid #e4e7f0;border-radius:0 0 16px 16px;padding:11px 22px 11px 28px;"><table cellpadding="0" cellspacing="0" border="0" role="presentation" width="100%" style="border-collapse:collapse;"><tr>'
      + '<td style="font-size:12px;line-height:18px;color:#4F4F51;vertical-align:middle;"><span style="color:#f4b400;font-size:14px;letter-spacing:1px;">&#9733;&#9733;&#9733;&#9733;&#9733;</span>&nbsp;Satisfait de notre accompagnement&nbsp;?</td>'
      + '<td align="right" style="vertical-align:middle;"><table cellpadding="0" cellspacing="0" border="0" role="presentation" align="right" style="border-collapse:separate;"><tr><td bgcolor="' + EVO_1 + '" style="border-radius:16px;' + EVO_DEGRADE + 'padding:7px 16px;mso-padding-alt:7px 16px;">'
      + '<a href="' + e(i.lien_avis) + '" style="color:#ffffff;text-decoration:none;font-size:12px;font-weight:700;white-space:nowrap;font-family:Arial,Helvetica,sans-serif;">Laisser un avis Google</a></td></tr></table></td></tr></table></td></tr></table></td></tr>';
    var mentions = o.mentions !== false && i.mentions ? '<tr><td style="padding:14px 6px 0 6px;font-size:9.5px;line-height:13.5px;color:#9a9ca6;">' + i.mentions.split("\n").filter(Boolean).map(e).join("<br>") + "</td></tr>" : "";
    return '<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="' + police + 'color:#4F4F51;border-collapse:separate;width:560px;max-width:560px;">'
      + '<tr><td style="border:1px solid #e4e7f0;border-radius:16px;background:#ffffff;box-shadow:0 6px 22px rgba(31,87,151,.10);overflow:hidden;padding:0;">'
      + '<table cellpadding="0" cellspacing="0" border="0" role="presentation" width="100%" style="border-collapse:collapse;"><tr>'
      + '<td width="6" style="width:6px;min-width:6px;background:' + EVO_1 + ';background-image:linear-gradient(180deg,' + EVO_1 + " 0%," + EVO_2 + ' 100%);border-radius:16px 0 0 0;font-size:0;line-height:0;">&nbsp;</td>'
      + '<td width="90" style="width:90px;padding:22px 16px 22px 22px;vertical-align:middle;">' + visage + "</td>"
      + '<td style="padding:20px 12px 20px 4px;vertical-align:middle;"><div style="font-size:20px;line-height:24px;font-weight:700;color:#173F6E;letter-spacing:.2px;">' + e(i.nom) + "</div>"
      + (i.fonction ? '<div style="font-size:11px;line-height:16px;font-weight:700;color:' + EVO_2 + ';letter-spacing:1.6px;text-transform:uppercase;padding-top:4px;padding-bottom:14px;">' + e(i.fonction) + "</div>" : '<div style="height:12px;line-height:12px;font-size:0;">&nbsp;</div>')
      + (lignes ? '<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-collapse:collapse;">' + lignes + "</table>" : "")
      + "</td>" + logo + "</tr>" + avis + "</table></td></tr>" + mentions + "</table>";
  }
  // Photo ronde dans un anneau dégradé (PNG transparent) : les messageries n'arrondissent pas toutes les images
  function avatarAnneau(blob) {
    return new Promise(function (ok, ko) {
      var img = new Image(), url = URL.createObjectURL(blob);
      img.onload = function () {
        var n = 180, cv = document.createElement("canvas"); cv.width = cv.height = n;
        var g = cv.getContext("2d"), d = g.createLinearGradient(0, 0, n, n); d.addColorStop(0, EVO_1); d.addColorStop(1, EVO_2);
        g.fillStyle = d; g.beginPath(); g.arc(n / 2, n / 2, n / 2, 0, 2 * Math.PI); g.fill();
        g.save(); g.beginPath(); g.arc(n / 2, n / 2, n / 2 - 7, 0, 2 * Math.PI); g.clip();
        g.drawImage(img, 7, 7, n - 14, n - 14); g.restore();
        URL.revokeObjectURL(url); cv.toBlob(ok, "image/png");
      };
      img.onerror = function () { URL.revokeObjectURL(url); ko(new Error("image illisible")); };
      img.src = url;
    });
  }
  function signatureTexte(i) {
    var l = [i.nom, [i.fonction, i.marque].filter(Boolean).join(" · ")];
    var contact = [i.telephone ? "T " + i.telephone : "", i.contact === "site" && i.site ? siteCourt(i.site) : i.mail || ""].filter(Boolean).join(" · ");
    l.push(contact);
    (i.lignes || []).forEach(function (x) { l.push(x); });
    if (i.contact !== "site" && i.site) l.push(siteCourt(i.site) + (i.accroche ? " · " + i.accroche : ""));
    var t = l.filter(Boolean).join("\n");
    return i.mentions ? t + "\n\n" + i.mentions.trim() : t;
  }
  function nomBoiteSig(b) { return NOMS_BOITES[b] || (/palomano/.test(b) ? "Palomano" : b); }
  function initialesSig(nom) { var m = String(nom || "").split(/[\s-]+/).filter(Boolean); return ((m[0] || "?").charAt(0) + (m.length > 1 ? m[m.length - 1].charAt(0) : "")).toUpperCase(); }
  function lireInfos(x) { var i = {}; Object.keys(x.infos || {}).forEach(function (k) { i[k] = x.infos[k]; }); return i; }
  // Aperçu dans un cadre isolé (les styles du cockpit ne touchent pas la signature), hauteur ajustée au contenu
  function cadreSignature(html) {
    var f = el("iframe", { class: "signature-apercu", title: "Aperçu de la signature", sandbox: "allow-same-origin allow-popups" });
    f.addEventListener("load", function () { try { f.style.height = (f.contentDocument.body.scrollHeight + 28) + "px"; } catch (e) { /* cadre isolé */ } });
    f.majHtml = function (h) { f.srcdoc = '<!doctype html><meta charset="utf-8"><base target="_blank"><body style="margin:14px;background:#fff">' + h + "</body>"; };
    f.majHtml(html);
    return f;
  }
  function copierRiche(html) {
    var boite = el("div", { style: "position:fixed;left:-10000px;top:0;background:#fff" }); boite.innerHTML = html; document.body.appendChild(boite);
    var texte = boite.innerText;
    function ancienne() {
      var s = getSelection(), r = document.createRange(); r.selectNodeContents(boite); s.removeAllRanges(); s.addRange(r);
      var ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      s.removeAllRanges(); return ok ? Promise.resolve() : Promise.reject(new Error("copie impossible"));
    }
    var p = navigator.clipboard && window.ClipboardItem
      ? navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([texte], { type: "text/plain" }) })]).catch(ancienne)
      : ancienne();
    return p.then(function () { boite.remove(); }, function (e) { boite.remove(); throw e; });
  }
  function chargerHtml2canvas() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    return new Promise(function (ok, ko) {
      var s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
      s.onload = function () { ok(window.html2canvas); }; s.onerror = function () { ko(new Error("html2canvas indisponible")); };
      document.head.appendChild(s);
    });
  }
  // La carte (sans mentions ni lien d'avis) dessinée en image, deux fois plus fine qu'affichée
  function carteEnImage(i) {
    return chargerHtml2canvas().then(function (h2c) {
      var boite = el("div", { style: "position:fixed;left:-10000px;top:0;padding:14px;background:#fff;width:max-content" });
      boite.innerHTML = signatureHtml(i, { mentions: false, avis: false });
      document.body.appendChild(boite);
      var imgs = Array.prototype.slice.call(boite.querySelectorAll("img"));
      return Promise.all(imgs.map(function (im) { im.crossOrigin = "anonymous"; im.src = im.src; return im.complete && im.naturalWidth ? null : new Promise(function (r) { im.onload = im.onerror = r; }); }))
        .then(function () { return h2c(boite, { scale: 2, useCORS: true, backgroundColor: "#ffffff", logging: false }); })
        .then(function (c) { boite.remove(); return c; }, function (e) { boite.remove(); throw e; });
    });
  }
  function enBlob(canvas, qualite) { return new Promise(function (ok) { canvas.toBlob(ok, "image/jpeg", qualite || .92); }); }
  // Dépôt dans le stockage public « signatures », sous un nom unique (une signature déjà collée garde son image)
  function deposerImage(prefixe, blob) {
    var png = blob.type === "image/png", nom = prefixe + "-" + Date.now().toString(36) + (png ? ".png" : ".jpg");
    return db.storage.from("signatures").upload(nom, blob, { contentType: png ? "image/png" : "image/jpeg", cacheControl: "31536000" }).then(verifier)
      .then(function () { return db.storage.from("signatures").getPublicUrl(nom).data.publicUrl; });
  }
  // Photo recadrée au carré et réduite sur l'appareil (une photo de téléphone pèse lourd)
  function photoCarree(fichier) {
    return new Promise(function (ok, ko) {
      var img = new Image(), url = URL.createObjectURL(fichier);
      img.onload = function () {
        var c = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement("canvas"); cv.width = cv.height = 252;
        cv.getContext("2d").drawImage(img, (img.naturalWidth - c) / 2, (img.naturalHeight - c) / 2, c, c, 0, 0, 252, 252);
        URL.revokeObjectURL(url); enBlob(cv, .9).then(ok);
      };
      img.onerror = function () { URL.revokeObjectURL(url); ko(new Error("image illisible")); };
      img.src = url;
    });
  }
  function enregistrerSignature(x, infos) {
    var maj = { infos: infos, html: signatureHtml(infos), texte: signatureTexte(infos), mis_a_jour: new Date().toISOString() };
    return db.from("signatures").update(maj).eq("boite", x.boite).then(verifier).then(function () { x.infos = maj.infos; x.html = maj.html; x.texte = maj.texte; delete x.essai; delete x.infosAvant; });
  }
  function prefixeSig(x) { return nomBoiteSig(x.boite).toLowerCase().replace(/[^a-z0-9]+/g, "-"); }

  function sectionSignatures() {
    if (!S.signatures && !S.signaturesEnCours) {
      S.signaturesEnCours = true;
      db.from("signatures").select("*").order("boite").then(function (r) { S.signaturesEnCours = false; S.signatures = r.data || []; if (S.route === "reglages" && !enSaisie()) dessiner(); });
    }
    var liste = S.signatures || [];
    var x = liste.filter(function (s) { return s.boite === S.sigBoite; })[0] || liste[0];
    var tete = el("div", { class: "entete" }, [el("h2", { text: "Signatures" }),
      el("p", { class: "aside", text: "Une signature par boîte. Victor l'ajoute à ce qu'il rédige depuis cette boîte (réponses préparées, invitations, réponses d'absence) : modifiez-la ici, les prochains messages partent avec la nouvelle version." })]);
    if (!x) return el("section", { class: "section signatures" }, [tete, el("p", { class: "vide", text: S.signatures ? "Aucune signature." : "Chargement…" })]);
    var choix = choixReglage("Boîte", x.boite, liste.map(function (s) { return [s.boite, nomBoiteSig(s.boite)]; }), function (b) { S.sigBoite = b; dessiner(); });
    var corps = x.infos && (x.infos.modele === "carte" || x.infos.modele === "evoalys") ? editeurSignature(x) : signatureFixe(x);
    return el("section", { class: "section signatures" }, [tete, el("div", { class: "sig-boites" }, [choix, el("span", { class: "sig-adresse", text: x.boite })]), corps]);
  }
  // Signature en image (fournie par l'enseigne) : l'image se remplace depuis le cockpit, ou la boîte passe à une
  // signature modifiable (modèle « carte ») ; l'image est gardée dans infos.image_html pour pouvoir y revenir.
  function htmlAvecImage(ancien, url, largeur, hauteur) {
    var e = echapper, w = Math.min(largeur || 600, 600), h = largeur && hauteur ? Math.round(hauteur * w / largeur) : 0;
    var d = new DOMParser().parseFromString("<body>" + (ancien || "") + "</body>", "text/html"), img = d.body.querySelector("img");
    if (img) {
      var wa = +img.getAttribute("width") || 0; if (wa) { w = wa; h = largeur && hauteur ? Math.round(hauteur * w / largeur) : 0; }
      img.setAttribute("src", url); img.setAttribute("width", String(w));
      if (h) img.setAttribute("height", String(h)); else img.removeAttribute("height");
      img.style.width = w + "px"; img.style.height = h ? h + "px" : "auto";
      return d.body.innerHTML;
    }
    return '<img src="' + e(url) + '" width="' + w + '"' + (h ? ' height="' + h + '"' : "") + ' alt="Signature" style="display:block;width:' + w + "px;height:" + (h ? h + "px" : "auto") + ';max-width:100%;border:0">';
  }
  function tailleImage(fichier) {
    return new Promise(function (ok) {
      var img = new Image(), url = URL.createObjectURL(fichier);
      img.onload = function () { URL.revokeObjectURL(url); ok({ l: img.naturalWidth, h: img.naturalHeight }); };
      img.onerror = function () { URL.revokeObjectURL(url); ok({ l: 0, h: 0 }); };
      img.src = url;
    });
  }
  // Informations de départ pour passer une signature en image à une signature modifiable (tirées de la version texte)
  function infosDepuisImage(x) {
    var garde = lireInfos(x).carte || {}, i = {};
    var lignes = (x.texte || "").split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
    Object.keys(garde).forEach(function (k) { i[k] = garde[k]; });
    i.modele = "carte"; i.image_html = x.html || ""; i.image_texte = x.texte || "";
    if (!i.nom) i.nom = lignes[0] || "";
    if (!i.fonction && lignes[1] && !/@|\d{2}[ .]?\d{2}/.test(lignes[1])) i.fonction = lignes[1];
    if (!i.marque) i.marque = nomBoiteSig(x.boite);
    if (!i.couleur) i.couleur = "#111111";
    if (!i.mail) i.mail = x.boite;
    if (!i.telephone) { var t = (x.texte || "").match(/(?:\+33\s?|0)[1-9](?:[ .-]?\d{2}){4}/); if (t) i.telephone = t[0]; }
    return i;
  }
  function signatureFixe(x) {
    var zone = el("textarea", { class: "notes", rows: String(Math.min(9, (x.texte || "").split("\n").length + 1)), "aria-label": "Version texte " + x.boite });
    zone.value = x.texte || "";
    var bouton = el("button", { type: "button", class: "btn-contour", text: "Enregistrer", disabled: true, onclick: function () {
      bouton.disabled = true;
      db.from("signatures").update({ texte: zone.value.trim(), mis_a_jour: new Date().toISOString() }).eq("boite", x.boite).then(verifier)
        .then(function () { x.texte = zone.value.trim(); signaler("Signature enregistrée"); });
    } });
    zone.addEventListener("input", function () { bouton.disabled = zone.value.trim() === x.texte; });
    var fichier = el("input", { type: "file", accept: "image/png,image/jpeg", hidden: true });
    var etiquette = el("label", { class: "btn-plein petit" }, ["Remplacer l'image", fichier]);
    fichier.addEventListener("change", function () {
      var f = fichier.files[0]; if (!f) return;
      if (!/^image\/(png|jpeg)$/.test(f.type)) { signaler("Choisissez une image PNG ou JPEG"); fichier.value = ""; return; }
      if (f.size > 2 * 1024 * 1024) { signaler("Image trop lourde (2 Mo au plus)"); fichier.value = ""; return; }
      etiquette.classList.add("attente");
      tailleImage(f).then(function (t) {
        return deposerImage("image-" + prefixeSig(x), f).then(function (url) {
          var html = htmlAvecImage(x.html, url, t.l, t.h);
          return db.from("signatures").update({ html: html, mis_a_jour: new Date().toISOString() }).eq("boite", x.boite).then(verifier)
            .then(function () { x.html = html; signaler("Image de la signature " + nomBoiteSig(x.boite) + " remplacée"); dessiner(); });
        });
      }).catch(function () { etiquette.classList.remove("attente"); signaler("L'image n'a pas pu être remplacée"); });
    });
    return el("div", { class: "sig-carte" }, [
      el("div", { class: "sig-carte-tete" }, [el("h3", { text: "Aperçu" }), el("p", { text: "Signature en image pour la boîte " + nomBoiteSig(x.boite) + ". Remplacez l'image par une nouvelle (PNG ou JPEG, à la bonne taille), ou passez à une signature que vous remplissez vous-même, comme les autres boîtes." })]),
      x.html ? cadreSignature(x.html) : el("p", { class: "vide", text: "Pas encore d'image." }),
      el("div", { class: "sig-actions" }, [etiquette,
        el("button", { type: "button", class: "btn-contour", text: "Passer à une signature modifiable", onclick: function () {
          x.infosAvant = x.infos; x.infos = infosDepuisImage(x); x.essai = true; dessiner();
        } })]),
      el("details", { class: "signature-texte" }, [el("summary", { text: "Version texte (messageries sans mise en forme)" }), zone, bouton])]);
  }
  // Retour à la signature en image : l'image gardée revient, les informations remplies restent dans infos.carte pour plus tard
  function blocRetourImage(x) {
    var i = lireInfos(x); if (!i.image_html) return null;
    if (x.essai) return el("div", { class: "sig-carte sig-retour" }, [
      el("p", { text: "Rien n'est encore changé : remplissez vos informations puis cliquez sur « Enregistrer ». Jusque-là, la signature en image reste celle utilisée." }),
      el("div", { class: "sig-actions" }, [el("button", { type: "button", class: "btn-contour petit", text: "Annuler, garder l'image", onclick: function () {
        x.infos = x.infosAvant; delete x.essai; delete x.infosAvant; dessiner();
      } })])]);
    return el("div", { class: "sig-carte sig-retour" }, [
      el("p", { text: "Cette boîte avait une signature en image. Vous pouvez y revenir à tout moment ; vos informations restent gardées." }),
      el("div", { class: "sig-actions" }, [el("button", { type: "button", class: "btn-contour petit", text: "Revenir à la signature en image", onclick: function (ev) {
        ev.currentTarget.disabled = true;
        var carte = lireInfos(x); delete carte.image_html; delete carte.image_texte; carte.modele = "carte";
        var maj = { infos: { modele: "image", carte: carte }, html: i.image_html, texte: i.image_texte || x.texte, mis_a_jour: new Date().toISOString() };
        db.from("signatures").update(maj).eq("boite", x.boite).then(verifier).then(function () {
          x.infos = maj.infos; x.html = maj.html; x.texte = maj.texte; signaler("Signature en image remise"); dessiner();
        });
      } })])]);
  }
  function editeurSignature(x) {
    var i0 = lireInfos(x), c = i0.couleur || "#204e99";
    var cNom = el("input", { type: "text", value: i0.nom || null, maxlength: "120", required: true, autocomplete: "name" });
    var cFonction = el("input", { type: "text", value: i0.fonction || null, maxlength: "120", placeholder: "ex. Manager général" });
    var cTel = el("input", { type: "text", inputmode: "tel", value: i0.telephone || null, maxlength: "40", placeholder: "ex. 06 12 34 56 78", autocomplete: "tel" });
    var cAvis = el("input", { type: "checkbox", checked: !!i0.avis });
    var cLien = el("input", { type: "url", inputmode: "url", value: i0.lien_avis || null, maxlength: "1000", placeholder: "https://g.page/r/…" });
    var cMarque = el("input", { type: "text", value: i0.marque || null, maxlength: "80" });
    var cCouleur = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(c) ? c : "#204e99" });
    var cSite = el("input", { type: "url", inputmode: "url", value: i0.site || null, maxlength: "200", placeholder: "https://…" });
    var cAccroche = el("input", { type: "text", value: i0.accroche || null, maxlength: "120", placeholder: "ex. Champion de France Élite 2025" });
    var cLignes = el("textarea", { rows: "2", placeholder: "Une ligne par information (adresse, SIRET, devise…)" }); cLignes.value = (i0.lignes || []).join("\n");
    var cMentions = el("textarea", { rows: "4", placeholder: "Aucune" }); cMentions.value = i0.mentions || "";
    var enregistrer = el("button", { type: "submit", class: "btn-plein", text: "Enregistrer", disabled: true });
    var info = el("p", { class: "sig-info", "aria-live": "polite", text: "« Copier pour Outlook » est le meilleur choix : tout reste cliquable, téléphone compris. Version image : à afficher à sa taille dans Outlook." });
    function lire() {
      var i = lireInfos(x);
      i.nom = cNom.value.trim(); i.fonction = cFonction.value.trim(); i.telephone = cTel.value.trim();
      i.avis = cAvis.checked; i.lien_avis = cLien.value.trim();
      i.marque = cMarque.value.trim(); i.couleur = cCouleur.value;
      var site = cSite.value.trim(); if (site && !/^https?:\/\//i.test(site)) site = "https://" + site;
      i.site = site; i.accroche = cAccroche.value.trim();
      i.lignes = cLignes.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
      i.mentions = cMentions.value.trim();
      return i;
    }
    var depart = JSON.stringify(lire());
    var apercu = cadreSignature(signatureHtml(i0));
    var minute = null;
    function etat() {
      var i = lire();
      cLien.closest(".champ-reglage").hidden = !cAvis.checked;
      enregistrer.disabled = !i.nom || JSON.stringify(i) === depart;
      clearTimeout(minute);
      minute = setTimeout(function () { apercu.majHtml(signatureHtml(i)); texteApercu.textContent = signatureTexte(i); }, 150);
    }
    var texteApercu = el("pre", { class: "sig-texte", text: signatureTexte(i0) });
    var form = el("form", { class: "fiche sig-grille", onsubmit: function (ev) {
      ev.preventDefault();
      var i = lire(); if (!i.nom) return;
      if (i.avis && !/^https:\/\//.test(i.lien_avis)) { signaler("Le lien de l'avis Google doit commencer par https://"); cLien.focus(); return; }
      enregistrer.disabled = true;
      enregistrerSignature(x, i).then(function () {
        delete form.dataset.modifiee; depart = JSON.stringify(lire()); signaler("Signature " + nomBoiteSig(x.boite) + " enregistrée"); dessiner();
      }).catch(function () { enregistrer.disabled = false; });
    } }, [
      el("div", { class: "sig-carte" }, [
        el("div", { class: "sig-carte-tete" }, [el("h3", { text: "Mes informations" }), el("p", { text: "Pour la boîte " + nomBoiteSig(x.boite) + "." })]),
        el("div", { class: "sig-champs" }, [
          champReglage("Prénom NOM", cNom),
          champReglage("Fonction", cFonction),
          champReglage("Téléphone", cTel),
          el("label", { class: "sig-case" }, [cAvis, " Afficher le lien « Laissez-moi votre avis sur Google »"]),
          champReglage("Lien de l'avis Google", cLien),
          el("details", { class: "sig-boite-details" }, [el("summary", { text: "La boîte : marque, couleur, lignes et mentions" }),
            el("div", { class: "sig-champs" }, [
              el("div", { class: "sig-deux" }, [champReglage("Marque", cMarque), champReglage("Couleur", cCouleur)]),
              champReglage("Site", cSite, i0.contact === "site" ? "Affiché à côté du téléphone." : "Affiché en dernière ligne, avec l'accroche."),
              i0.contact === "site" ? null : champReglage("Accroche", cAccroche),
              champReglage("Lignes sous le contact", cLignes),
              champReglage("Mentions légales", cMentions, "En petit sous la signature.")])]),
          el("div", {}, [enregistrer])])]),
      el("div", { class: "sig-carte" }, [
        el("div", { class: "sig-carte-tete" }, [el("h3", { text: "Aperçu" }), el("p", { text: "Ajoutée aux messages préparés par Victor. Pour Outlook ou Gmail : copiez-la, puis collez-la dans les réglages de signature." })]),
        apercu,
        el("div", { class: "sig-actions" }, [
          el("button", { type: "button", class: "btn-plein", text: "Copier pour Outlook", onclick: function () {
            copierRiche(signatureHtml(lire())).then(function () { info.textContent = "Copiée. Collez-la dans Outlook › Paramètres › Comptes › Signatures."; },
              function () { info.textContent = "Copie impossible ici : sélectionnez l'aperçu et copiez-le (Cmd + C)."; });
          } }),
          el("button", { type: "button", class: "btn-contour", text: "Copier pour Outlook (version image)", onclick: function (ev) {
            var b = ev.currentTarget, i = lire(); b.disabled = true; info.textContent = "Préparation de l'image…";
            carteEnImage(i).then(function (cv) {
              return enBlob(cv).then(function (blob) { return deposerImage("carte-" + prefixeSig(x), blob); }).then(function (url) {
                var w = Math.round(cv.width / 2), e = echapper;
                var h = '<div><a href="' + e(i.site || "#") + '" style="text-decoration:none;"><img src="' + e(url) + '" width="' + w + '" alt="' + e(i.nom + (i.marque ? " – " + i.marque : "")) + '" style="display:block;width:' + w + 'px;max-width:100%;height:auto;border:0;"></a>'
                  + (i.avis && /^https:\/\//.test(i.lien_avis) ? '<div style="' + POLICE + 'font-size:12px;line-height:18px;padding:6px 0 0 14px"><a href="' + e(i.lien_avis) + '" style="color:' + e(i.couleur) + ';text-decoration:none;font-weight:700;">Laissez-moi votre avis sur Google →</a></div>' : "")
                  + (i.mentions ? '<div style="' + POLICE + 'font-size:10px;line-height:14px;color:#8a8580;max-width:620px;padding:12px 0 0 14px">' + e(i.mentions).split("\n").filter(Boolean).join("<br>") + "</div>" : "") + "</div>";
                return copierRiche(h).then(function () { info.textContent = "Version image copiée (" + w + " px de large). Collez-la dans Outlook › Paramètres › Signatures."; });
              });
            }).catch(function () { info.textContent = "L'image n'a pas pu être préparée."; }).then(function () { b.disabled = false; });
          } }),
          el("button", { type: "button", class: "btn-contour", text: "Télécharger en JPEG", onclick: function (ev) {
            var b = ev.currentTarget; b.disabled = true;
            carteEnImage(lire()).then(function (cv) { return enBlob(cv); }).then(function (blob) {
              var a = el("a", { href: URL.createObjectURL(blob), download: "signature-" + prefixeSig(x) + ".jpg" });
              document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
            }).catch(function () { info.textContent = "L'image n'a pas pu être préparée."; }).then(function () { b.disabled = false; });
          } })]),
        info,
        el("details", { class: "signature-texte" }, [el("summary", { text: "Version texte (messageries sans mise en forme)" }), texteApercu])])
    ]);
    form.addEventListener("input", etat); form.addEventListener("change", etat);
    cLien.closest(".champ-reglage").hidden = !cAvis.checked;
    return el("div", { class: "sig-editeur" }, [blocRetourImage(x), blocPhoto(x, function (photo) { var avant = JSON.parse(depart); avant.photo = photo; depart = JSON.stringify(avant); etat(); }), form]);
  }
  function blocPhoto(x, apres) {
    var i = lireInfos(x), c = i.couleur || "#204e99";
    var autres = (S.signatures || []).filter(function (s) { return s !== x && s.infos && (s.infos.modele === "carte" || s.infos.modele === "evoalys") && s.infos.photo !== i.photo; });
    var fichier = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/heic,image/*", hidden: true });
    function poser(photo, message, avatar) {
      var maj = lireInfos(x); maj.photo = photo; maj.avatar = avatar || "";
      return enregistrerSignature(x, maj).then(function () { apres(photo); bloc.replaceWith(blocPhoto(x, apres)); signaler(message); });
    }
    fichier.addEventListener("change", function () {
      var f = fichier.files[0]; if (!f) return;
      etiquette.classList.add("attente");
      photoCarree(f).then(function (blob) {
        return Promise.all([deposerImage("photo-" + prefixeSig(x), blob), avatarAnneau(blob).then(function (a) { return deposerImage("avatar-" + prefixeSig(x), a); })]);
      }).then(function (u) { return poser(u[0], "Photo ajoutée à la signature " + nomBoiteSig(x.boite), u[1]); })
        .catch(function () { etiquette.classList.remove("attente"); signaler("La photo n'a pas pu être ajoutée"); });
    });
    var etiquette = el("label", { class: "btn-plein petit" }, [i.photo ? "Changer de photo" : "Ajouter une photo", fichier]);
    var bloc = el("div", { class: "sig-carte sig-photo" }, [
      el("span", { class: "sig-anneau", style: "--c:" + c }, [i.photo ? el("img", { src: i.photo, alt: "Ma photo" }) : el("span", { text: initialesSig(i.nom) })]),
      el("div", { class: "sig-photo-texte" }, [
        el("h3", { text: "Ma photo" }),
        el("p", { text: (i.photo ? "Elle s'affiche dans la signature " + nomBoiteSig(x.boite) + "." : i.modele === "evoalys" ? "Sans photo, la signature montre vos initiales." : "Sans photo, la signature montre le logo seul.") + " Sur téléphone, vous pouvez la prendre directement ; elle est recadrée au carré." }),
        el("div", { class: "sig-actions" }, [etiquette,
          i.photo ? el("button", { type: "button", class: "btn-contour petit", text: "Retirer", onclick: function () {
            if (confirm("Retirer la photo de la signature " + nomBoiteSig(x.boite) + " ?")) poser("", "Photo retirée");
          } }) : null,
          i.photo && autres.length ? el("button", { type: "button", class: "btn-texte", text: "Mettre aussi sur " + autres.map(function (s) { return nomBoiteSig(s.boite); }).join(", "), onclick: function (ev) {
            ev.currentTarget.disabled = true;
            Promise.all(autres.map(function (s) { var m = lireInfos(s); m.photo = i.photo; m.avatar = i.avatar || ""; return enregistrerSignature(s, m); }))
              .then(function () { bloc.replaceWith(blocPhoto(x, apres)); signaler("Photo ajoutée aux autres signatures"); });
          } }) : null])])]);
    return bloc;
  }
  function sectionBoitesMail() {
    var boites = S.comptes.filter(function (c) { return c.usage === "mail"; });
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Boîtes connectées" }),
        el("p", { class: "aside", text: "Chaque matin, Victor lit les boîtes connectées ici (et Harnes, IONOS) : mails classés par thème (ils restent non lus), gardés 14 jours dans la réception puis rangés dans leur dossier, importants signalés, publicités à la corbeille (récupérables 30 jours). Il n'envoie jamais rien et n'efface rien définitivement." })]),
      el("div", { class: "liens-boutons rangee" }, [
        el("button", { type: "button", class: "btn-contour", text: "Connecter une boîte Gmail", onclick: function () { connecter("google", "mail"); } }),
        el("button", { type: "button", class: "btn-contour", text: "Connecter une boîte Outlook", onclick: function () { connecter("microsoft", "mail"); } })
      ]),
      el("ul", { class: "agenda" }, boites.length ? boites.map(function (c) {
        var trie = function (x) { return /gmail\.modify|Mail\.ReadWrite/i.test(x.droits || ""); };
        return el("li", { class: "compte" }, [
          el("span", { class: "fournisseur", text: c.fournisseur === "google" ? "G" : "O" }),
          el("div", {}, [el("b", { text: c.email }), el("span", { class: c.derniere_erreur || !trie(c) ? "retard" : "", text: c.derniere_erreur ? "Erreur : " + c.derniere_erreur : trie(c) ? "Mails · lus et classés par Victor" : "Lecture seule : reconnectez la boîte pour autoriser le tri" })]),
          trie(c) ? null : el("button", { type: "button", class: "btn-contour petit", text: "Autoriser le tri", onclick: function () { connecter(c.fournisseur, "mail"); } }),
          // Droits en plus : envoi (Outlook, Mail.Send) et réponse d'absence du mode congé (gmail.settings.basic, MailboxSettings.ReadWrite)
          trie(c) && (c.fournisseur === "microsoft" ? !/Mail\.Send/i.test(c.droits || "") || !/MailboxSettings/i.test(c.droits || "") : !/gmail\.settings\.basic/i.test(c.droits || ""))
            ? el("button", { type: "button", class: "btn-contour petit", text: c.fournisseur === "microsoft" ? (/Mail\.Send/i.test(c.droits || "") ? "Autoriser l'absence" : "Autoriser l'envoi et l'absence") : "Autoriser l'absence",
              title: "Envoi depuis le cockpit et réponse d'absence du mode congé", onclick: function () { connecter(c.fournisseur, "mail"); } }) : null,
          el("button", { type: "button", class: "btn-texte danger", text: "Déconnecter", onclick: function () {
            if (!confirm("Ne plus faire lire " + c.email + " par Victor ?")) return;
            db.from("comptes_agenda").delete().eq("id", c.id).then(verifier).then(function () { chargerTout().then(dessiner); });
          } })
        ]);
      }) : [el("li", { class: "vide", text: "Aucune boîte connectée : Camp (Gmail) et Evoa (Outlook) à connecter ici." })])
    ]);
  }
  // ---------- Réponses préparées par Victor (dictées depuis l'iPhone) : rien ne part sans validation ici ----------
  function agirReponse(x, action, texte, bouton) {
    if (action === "abandonner" && !confirm("Abandonner ce brouillon ? Il sera retiré de la boîte " + x.boite + ".")) return;
    if (bouton) bouton.disabled = true;
    db.functions.invoke("reponses", { body: { id: x.id, action: action, texte: texte } }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data && r.data.erreur) throw new Error(r.data.erreur);
      signaler(action === "envoyer" ? "Envoyé à " + x.destinataire : action === "modifier" ? "Brouillon enregistré" : "Brouillon abandonné");
      chargerTout().then(dessiner);
    }).catch(function (e) { if (bouton) bouton.disabled = false; signaler(e.message); chargerTout().then(dessiner); });
  }
  function carteReponse(x) {
    var quand = function (d) { return fmt(new Date(d), { weekday: "short", day: "numeric", month: "short" }) + " · " + hm(new Date(d)); };
    var zone = el("textarea", { class: "notes reponse-texte", rows: "8", "aria-label": "Texte de la réponse" });
    zone.value = x.texte;
    var compte = S.comptes.filter(function (c) { return c.usage === "mail" && c.email === x.boite; })[0];
    var outlook = x.fournisseur === "microsoft" && !(compte && /Mail\.Send/i.test(compte.droits || "")); // Outlook sans droit d'envoi
    var envoyer = el("button", { type: "button", class: "btn-plein", onclick: function () {
      if (!confirm("Envoyer cette réponse à " + x.destinataire + " depuis " + x.boite + " ?")) return;
      agirReponse(x, "envoyer", zone.value, envoyer);
    } }, ["Envoyer"]);
    var carte = el("article", { class: "reponse" + (S.rubrique === x.id ? " ouverte" : ""), id: "reponse-" + x.id }, [
      el("p", { class: "reponse-tete" }, [el("b", { text: x.destinataire || "" }), el("small", { text: "depuis " + x.boite + " · " + quand(x.cree_le) })]),
      el("p", { class: "reponse-objet", text: x.objet || "" }),
      el("details", { class: "reponse-origine" }, [el("summary", { text: "Mail reçu de " + (x.original_de || "") + (x.original_recu_le ? ", " + quand(x.original_recu_le) : "") }),
        el("p", { text: x.original_extrait || "" })]),
      el("p", { class: "aside", text: "Vous avez dicté : « " + x.consigne + " »" }),
      zone,
      outlook ? el("p", { class: "aside" }, ["Le cockpit n'a pas encore le droit d'envoyer depuis cette boîte Outlook : enregistrez ici si besoin, puis envoyez le brouillon depuis Outlook (dossier Brouillons), ou ",
        el("a", { href: "#reglages/boites", text: "autorisez l'envoi" }), " (Réglages › Boîtes mail)."]) : null,
      x.erreur ? el("p", { class: "aside erreur", text: "Dernière erreur : " + x.erreur }) : null,
      el("div", { class: "reponse-actions" }, [
        outlook ? null : envoyer,
        el("button", { type: "button", class: "btn-contour", onclick: function (ev) { agirReponse(x, "modifier", zone.value, ev.currentTarget); } }, [outlook ? "Enregistrer dans Outlook" : "Enregistrer le brouillon"]),
        el("button", { type: "button", class: "btn-texte danger", onclick: function (ev) { agirReponse(x, "abandonner", null, ev.currentTarget); } }, ["Abandonner"])
      ])
    ]);
    return carte;
  }
  function vueReponses() {
    var f = document.createDocumentFragment(), toutes = S.reponses || [];
    var attente = toutes.filter(function (x) { return x.statut === "brouillon"; });
    var journal = toutes.filter(function (x) { return x.statut !== "brouillon"; });
    f.appendChild(el("section", { class: "hero-projet", style: "--c:var(--encre-2)" }, [
      el("div", {}, [icone("mails", "grande"), el("p", { class: "surtitre", text: "Victor" }), el("h1", { text: "Réponses" }),
        el("p", { class: "chapo", text: "Les réponses que vous dictez à Victor depuis l'iPhone. Un mail est déposé en brouillon dans le bon fil : rien ne part avant que vous le validiez ici. Un SMS ou un WhatsApp s'ouvre sur le téléphone, et vous l'envoyez vous-même." })])
    ]));
    f.appendChild(el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "À valider" })]),
      attente.length ? el("div", { class: "reponses" }, attente.map(carteReponse))
        : el("p", { class: "vide", text: "Aucun brouillon en attente. Dites par exemple « Tâche pour Victor », puis « Réponds à Toynamics que je passe vendredi »." })
    ]));
    if (journal.length) f.appendChild(el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Journal" }), el("p", { class: "aside", text: "30 derniers jours" })]),
      el("ul", { class: "tri-liste" }, journal.map(function (x) {
        var etat = x.statut === "envoye" ? "envoyé le " + fmt(new Date(x.envoye_le), { day: "numeric", month: "short" }) + " · " + hm(new Date(x.envoye_le))
          : x.statut === "abandonne" ? "abandonné" : (x.canal === "sms" ? "SMS" : "WhatsApp") + " ouvert sur l'iPhone";
        return el("li", {}, [el("small", { text: [x.canal === "mail" ? "Mail" : x.canal === "sms" ? "SMS" : "WhatsApp", x.destinataire, etat].filter(Boolean).join(" · ") }),
          el("span", { text: x.texte })]);
      }))
    ]));
    if (S.rubrique) setTimeout(function () { var c = document.getElementById("reponse-" + S.rubrique); if (c) c.scrollIntoView({ block: "start" }); }, 0);
    return f;
  }
  function vueMails() {
    chargerTri();
    var f = document.createDocumentFragment(), t = S.tri, p = S.triPeriode || "1";
    var nb = function (n) { return (n || 0).toLocaleString("fr-FR"); };
    var jetes = t ? ((t.par_dossier || []).filter(function (x) { return x.dossier === "Corbeille"; })[0] || { n: 0 }).n : 0;
    f.appendChild(el("section", { class: "hero-projet", style: "--c:var(--encre-2)" }, [
      el("div", {}, [icone("mails", "grande"), el("p", { class: "surtitre", text: "Victor" }), el("h1", { text: "Tri des boîtes" }),
        el("p", { class: "chapo", text: "Chaque matin, après son point, Victor lit les mails arrivés dans tes boîtes et les classe par activité ou par thème, sans les marquer comme lus. Chaque mail reste 14 jours dans la boîte de réception, étiqueté, puis part dans son dossier. Les importants sont signalés (« À faire » dans Gmail, drapeau dans Outlook) et les publicités vont à la corbeille, où elles restent récupérables 30 jours." })]),
      t ? el("dl", { class: "hero-chiffres" }, [
        el("div", {}, [el("dt", { text: "Classés" }), el("dd", { text: nb(t.total - jetes) }), el("small", { text: "étiquetés, restés non lus" })]),
        el("div", {}, [el("dt", { text: "Importants" }), el("dd", { text: nb(t.importants_total) }), el("small", { text: "étoilés" })]),
        el("div", {}, [el("dt", { text: "Publicités" }), el("dd", { text: nb(jetes) }), el("small", { text: "à la corbeille" })])
      ]) : null
    ]));
    f.appendChild(el("nav", { class: "barre-rubriques barre-vues", "aria-label": "Période" }, [el("div", { class: "rubriques" }, PERIODES_TRI.map(function (x) {
      return el("button", { type: "button", class: "filtre", "aria-pressed": x.id === p ? "true" : "false", onclick: function () {
        if (x.id === p) return; S.triPeriode = x.id; S.triCle = null; chargerTri(); dessiner();
      } }, [x.nom]);
    }))]));
    if (!t) f.appendChild(el("section", { class: "section" }, [el("p", { class: "vide", text: "Chargement du bilan…" })]));
    else if (!t.total) f.appendChild(el("section", { class: "section" }, [el("p", { class: "vide", text: "Rien de rangé sur cette période. Victor passe chaque matin, juste après son point de 6 h 30." })]));
    else {
      f.appendChild(el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Par boîte" })]),
        el("div", { class: "tableau-defile", style: "--c:var(--encre)" }, [el("table", { class: "affaires tri-boites" }, [
          el("thead", {}, [el("tr", {}, ["Boîte", "Lus et classés", "Importants", "Publicités jetées", "Dernier passage"].map(function (x) { return el("th", { scope: "col", text: x }); }))]),
          el("tbody", {}, (t.par_boite || []).map(function (b) {
            return el("tr", {}, [el("th", { scope: "row", text: b.boite }), el("td", { text: nb(b.n - b.jetes) }), el("td", { text: nb(b.importants) }),
              el("td", { text: nb(b.jetes) }), el("td", { class: "suite", text: fmt(new Date(b.dernier), { day: "numeric", month: "short" }) + " · " + hm(new Date(b.dernier)) })]);
          }))])])
      ]));
      f.appendChild(el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Par dossier" })]),
        el("ul", { class: "tri-dossiers" }, (t.par_dossier || []).filter(function (x) { return x.dossier !== "Corbeille"; }).map(function (x) {
          return el("li", {}, [el("span", { text: x.dossier }), el("b", { text: nb(x.n) })]);
        }))
      ]));
      f.appendChild(el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Importants" }), el("p", { class: "aside", text: "reçus ces deux dernières semaines ; ils sont étoilés dans leur dossier" })]),
        (t.importants || []).length ? el("ul", { class: "tri-liste" }, t.importants.map(function (m) {
          return el("li", {}, [el("small", { text: [m.boite, m.de, "rangé dans " + m.dossier, fmt(new Date(m.recu_le), { day: "numeric", month: "short" })].filter(Boolean).join(" · ") }),
            el("b", { text: m.objet || "(sans objet)" }), m.resume ? el("span", { text: m.resume }) : null]);
        })) : el("p", { class: "vide", text: "Aucun mail important récent sur cette période." })
      ]));
      if ((t.corbeille || []).length) f.appendChild(el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Publicités jetées" }), el("p", { class: "aside", text: "les plus récentes ; récupérables 30 jours dans la corbeille de chaque boîte" })]),
        el("details", { class: "tri-corbeille" }, [el("summary", { text: "Voir la liste (" + t.corbeille.length + ")" }),
          el("ul", { class: "tri-liste" }, t.corbeille.map(function (m) { return el("li", {}, [el("small", { text: [m.boite, m.de].filter(Boolean).join(" · ") }), el("span", { text: m.objet || "(sans objet)" })]); }))])
      ]));
    }
    if (S.message) f.appendChild(el("p", { class: "bandeau", role: "status", text: S.message }));
    f.appendChild(el("p", { class: "renvoi-reglages" }, ["Boîtes lues par Victor et signatures : ", el("a", { href: "#reglages/boites", text: "Réglages › Boîtes mail" }), "."]));
    return f;
  }
  // ---------- Wispr Flow : notes vocales « Victor, … » lues en ligne (fonctions wispr-connexion, wispr-veille) ----------
  function chargerWispr() {
    if (S.wisprEnCours) return;
    S.wisprEnCours = true;
    db.rpc("wispr_etat").then(function (r) { S.wisprEnCours = false; S.wispr = r.data || {}; if (S.route === "reglages" && !enSaisie()) dessiner(); });
  }
  function actionWispr(action, bouton) {
    if (action === "deconnecter" && !confirm("Déconnecter Wispr Flow ? Tes notes « Victor, … » n'arriveront plus dans le cockpit.")) return;
    bouton.disabled = true;
    db.functions.invoke("wispr-connexion", { body: { action: action } }).then(function (r) {
      if (r.error) throw r.error;
      if (r.data && r.data.url) { location.href = r.data.url; return; }
      S.wispr = null; chargerWispr(); signaler("Wispr Flow déconnecté");
    }).catch(function (e) { bouton.disabled = false; signaler("Wispr Flow : " + e.message); });
  }
  function sectionWispr() {
    if (!S.wispr) chargerWispr();
    var w = S.wispr || {}, ok = w.connecte && !w.erreur;
    var etat = !S.wispr ? "Lecture…" : !w.connecte ? "Non connecté" : w.erreur ? w.erreur
      : "Connecté" + (w.derniere_synchro ? " · vérifié à " + hm(new Date(w.derniere_synchro)) : "") + (w.recues ? " · " + w.recues + " demande" + (w.recues > 1 ? "s" : "") + " cette semaine" : "");
    return el("section", { class: "section wispr" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Wispr Flow" }),
        el("p", { class: "aside", text: "Dis « Victor, … » dans une note vocale Wispr Flow, même en voiture, téléphone seul : Victor l'exécute dans la minute (tâche, rendez-vous, mail, réponse à valider). Les autres notes ne sont pas lues par le cockpit." })]),
      el("div", { class: "wispr-ligne" + (ok ? " ok" : w.connecte ? " alerte" : "") }, [
        el("span", { class: "wispr-pastille", "aria-hidden": "true" }),
        el("span", { class: "wispr-etat", text: etat }),
        w.connecte ? el("button", { type: "button", class: "btn-texte", text: w.erreur ? "Reconnecter" : "Déconnecter", onclick: function (ev) { actionWispr(w.erreur ? "connecter" : "deconnecter", ev.currentTarget); } })
          : el("button", { type: "button", class: "btn-plein", text: "Connecter Wispr Flow", onclick: function (ev) { actionWispr("connecter", ev.currentTarget); } })
      ])
    ]);
  }
  // ---------- Réglages : tout ce qui se règle dans l'appli, rangé par onglets (comme Evoalys) ----------
  var ONGLETS_REGLAGES = [
    { id: "general", nom: "Général", texte: "L'appli sur cet appareil : affichage, préférences et installation." },
    { id: "projets", nom: "Projets", texte: "Le nom, la couleur, l'objectif d'heures, les mots-clés des rendez-vous et les liens utiles de chaque projet." },
    { id: "agendas", nom: "Agendas", texte: "Les comptes Google et Outlook dont le cockpit lit et modifie les rendez-vous." },
    { id: "boites", nom: "Boîtes mail", texte: "Les boîtes que Victor lit et range chaque matin, et depuis lesquelles tu écris dans Mails." },
    { id: "signatures", nom: "Signatures", texte: "La signature ajoutée aux mails écrits depuis chaque boîte." },
    { id: "victor", nom: "Victor", texte: "Ton assistant : ce qu'il fait chaque jour, et la dictée par Wispr Flow." },
    { id: "partage", nom: "Partage", texte: "Les personnes qui ont accès à un projet (ex. Harnes Volley) : elles ne voient que ce projet." }
  ];
  // ---------- Mes comptes (membre invité) : sa boîte mail et son agenda, à lui seul ----------
  function appelMesComptes(corps) {
    return db.functions.invoke("mes-comptes", { body: corps }).then(function (r) {
      if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
      if (r.error) throw r.error;
      if (r.data && r.data.erreur) throw new Error(r.data.erreur);
      return r.data;
    });
  }
  function chargerMesComptes() {
    if (!S.invite) return Promise.resolve();
    return appelMesComptes({ action: "lister" }).then(function (d) { S.mesComptes = d; })
      .catch(function (e) { S.mesComptes = S.mesComptes || { comptes: [], agendas: [], projets: [], erreur: e.message }; });
  }
  function majMesComptes(promesse, ok) {
    S.mesComptesEnCours = true; dessiner();
    return promesse.then(function (d) {
      S.mesComptesEnCours = false; if (d && d.comptes) S.mesComptes = d; if (ok) signaler(ok);
      return chargerTout().then(dessiner);
    }).catch(function (e) { S.mesComptesEnCours = false; dessiner(); signaler(e.message); });
  }
  function vueMesComptes() {
    var m = S.mesComptes || { comptes: [], agendas: [], projets: [] }, f = document.createDocumentFragment();
    var projet = (m.projets || [])[0], nomProjet = projet ? projet.nom : "le projet";
    f.appendChild(el("header", { class: "tete-reglages" }, [
      el("p", { class: "surtitre", text: "Mon espace" }), el("h1", { text: "Mes comptes" }),
      el("p", { class: "chapo", text: "Ta boîte mail et ton agenda dans le cockpit. Ta boîte n'est visible que par toi. Ton agenda n'apparaît pour l'équipe que si tu le partages." })]));
    if (S.message) f.appendChild(el("p", { class: "bandeau", role: "status", text: S.message }));
    if (!S.mesComptes) f.appendChild(el("p", { class: "vide", text: "Chargement…" }));
    if (m.erreur) f.appendChild(el("p", { class: "bandeau retard", text: "Lecture impossible : " + m.erreur }));

    // Comptes reliés
    var comptes = el("ul", { class: "agenda" }, m.comptes.length ? m.comptes.map(function (c) {
      var genre = c.fournisseur === "google" ? "Gmail et Google Agenda" : c.fournisseur === "microsoft" ? "Outlook : mails et agenda" : "Boîte IONOS (mails)";
      return el("li", { class: "compte" }, [
        el("span", { class: "fournisseur", text: c.fournisseur === "google" ? "G" : c.fournisseur === "microsoft" ? "O" : "@" }),
        el("div", {}, [el("b", { text: c.email }), el("span", { class: c.derniere_erreur ? "retard" : "", text: c.derniere_erreur ? "Erreur : " + c.derniere_erreur : genre })]),
        el("button", { type: "button", class: "btn-texte danger", text: "Retirer", onclick: function () {
          if (!confirm("Retirer " + c.email + " du cockpit ? Rien n'est supprimé dans ta boîte ni dans ton agenda.")) return;
          majMesComptes(appelMesComptes({ action: "retirer", compte_id: c.id }), "Compte retiré");
        } })
      ]);
    }) : [el("li", { class: "vide", text: "Aucun compte relié pour l'instant." })]);

    var email = el("input", { type: "email", placeholder: "prenom.nom@harnes-volleyball.fr", "aria-label": "Adresse de ta boîte IONOS", required: true, autocomplete: "username" });
    var mdp = el("input", { type: "password", placeholder: "Mot de passe de la boîte", "aria-label": "Mot de passe de la boîte", required: true, autocomplete: "current-password" });
    var formIonos = el("form", { class: "fiche formulaire-compte" }, [el("div", { class: "rangee" }, [email, mdp]),
      el("button", { type: "submit", class: "btn-plein", text: S.mesComptesEnCours ? "Vérification…" : "Relier ma boîte", disabled: !!S.mesComptesEnCours })]);
    formIonos.addEventListener("submit", function (ev) {
      ev.preventDefault();
      majMesComptes(appelMesComptes({ action: "ionos", email: email.value.trim(), mdp: mdp.value }), "Boîte reliée : tes mails sont dans la rubrique Mails");
    });

    var nomIcal = el("input", { type: "text", placeholder: "Nom (ex. Mon agenda)", "aria-label": "Nom de l'agenda" });
    var urlIcal = el("input", { type: "url", placeholder: "Adresse iCal (https://… ou webcal://…)", "aria-label": "Adresse iCal", required: true });
    var formIcal = el("form", { class: "fiche formulaire-compte" }, [el("div", { class: "rangee" }, [nomIcal, urlIcal]),
      el("button", { type: "submit", class: "btn-contour", text: "Ajouter l'agenda", disabled: !!S.mesComptesEnCours })]);
    formIcal.addEventListener("submit", function (ev) {
      ev.preventDefault();
      majMesComptes(appelMesComptes({ action: "ical", nom: nomIcal.value.trim(), url: urlIcal.value.trim() }), "Agenda ajouté : coche-le pour le partager");
    });

    // Agendas : partagés ou non
    var lignes = (m.agendas || []).map(function (g) {
      var compte = m.comptes.filter(function (c) { return c.id === g.compte_id; })[0];
      var coche = el("input", { type: "checkbox", class: "coche", checked: !!g.actif, disabled: !!S.mesComptesEnCours, "aria-label": "Partager « " + g.nom + " » avec l'équipe", onchange: function (ev) {
        majMesComptes(appelMesComptes({ action: "partager", agenda_id: g.id, actif: ev.target.checked }),
          ev.target.checked ? "« " + g.nom + " » est partagé avec " + nomProjet : "« " + g.nom + " » n'est plus partagé");
      } });
      return el("tr", {}, [
        el("td", {}, [coche]),
        el("th", { scope: "row", text: g.nom }),
        el("td", { text: compte ? compte.email : "Lien iCal" }),
        el("td", {}, [el("span", { class: "puce" + (g.ecriture && g.compte_id ? " gagne" : ""), text: g.ecriture && g.compte_id ? "Modifiable" : "Lecture seule" })]),
        el("td", { class: g.derniere_erreur ? "retard" : "suite", text: !g.actif ? "privé" : g.derniere_erreur ? "Erreur : " + g.derniere_erreur : g.derniere_synchro ? (g.nb_evenements || 0) + " RDV · " + hm(new Date(g.derniere_synchro)) : "en attente" }),
        el("td", {}, [g.ical ? el("button", { type: "button", class: "btn-texte danger", text: "Retirer", onclick: function () {
          if (!confirm("Retirer l'agenda « " + g.nom + " » ?")) return;
          majMesComptes(appelMesComptes({ action: "retirer", agenda_id: g.id }), "Agenda retiré");
        } }) : null])
      ]);
    });

    f.appendChild(el("div", { class: "reglages-sections" }, [
      el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Relier un compte" }),
          el("p", { class: "aside", text: "Google ou Outlook : un seul accord donne ta boîte mail et ton agenda." })]),
        el("div", { class: "liens-boutons rangee" }, [
          el("button", { type: "button", class: "btn-contour", text: "Relier un compte Google", onclick: function () { connecter("google"); } }),
          el("button", { type: "button", class: "btn-contour", text: "Relier Outlook / Microsoft 365", onclick: function () { connecter("microsoft"); } })
        ]),
        comptes
      ]),
      el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Boîte du club (IONOS)" }),
          el("p", { class: "aside", text: "Pour une adresse @harnes-volleyball.fr. Le mot de passe est vérifié auprès d'IONOS puis gardé chiffré sur le serveur ; il n'est jamais réaffiché dans le cockpit." })]),
        formIonos
      ]),
      el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Mes agendas" }),
          el("p", { class: "aside", text: "Coche ceux que l'équipe de " + nomProjet + " peut voir. Les autres restent privés." })]),
        lignes.length ? el("div", { class: "tableau-defile", style: "--c:var(--encre)" }, [el("table", { class: "affaires" }, [
          el("thead", {}, [el("tr", {}, ["Partagé", "Agenda", "Compte", "Droits", "État", ""].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
          el("tbody", {}, lignes)])]) : el("p", { class: "vide", text: "Aucun agenda : relie un compte Google ou Outlook, ou ajoute un lien iCal (iPhone, IONOS…)." }),
        el("details", { class: "ajout-ical" }, [el("summary", { text: "Ajouter un agenda par lien iCal" }), formIcal])
      ])
    ]));
    return f;
  }
  // Boîtes du membre invité : celles de ses comptes (Google, Outlook, IONOS)
  function mesBoites() { return ((S.mesComptes || {}).comptes || []).map(function (c) { return { email: c.email, nom: c.email }; }); }

  function sectionPartage() {
    var invites = (S.membres || []).filter(function (m) { return m.role === "invite"; });
    var appel = function (corps) {
      return db.functions.invoke("membres", { body: corps }).then(function (r) {
        var d = r.data || {}; if (r.error || d.erreur) throw new Error(d.erreur || (r.error && r.error.message) || "erreur");
        return d;
      });
    };
    var montrerLien = function (nom, lien, recrutement) {
      // Lien vers le cockpit lui-même (?bienvenue=<jeton>) plutôt que le lien Supabase à usage unique, que les aperçus
      // de lien des messageries consomment avant la personne. Invité « recrutement » : lien vers l'application Recrutement.
      try { var t = new URL(lien).searchParams.get("token"); if (t) lien = location.origin + location.pathname + (recrutement ? "recrutement/" : "") + "?bienvenue=" + encodeURIComponent(t); } catch (e) { /* lien gardé tel quel */ }
      S.lienPartage = { nom: nom, lien: lien }; dessiner();
    };
    var seulRecrutement = function (m) { return !(m.activites || []).length && (m.espaces || []).indexOf("recrutement") >= 0; };
    var lignes = invites.map(function (m) {
      var projets = (m.activites || []).map(function (id) { var a = activite(id); return a ? a.nom : id; })
        .concat((m.espaces || []).indexOf("recrutement") >= 0 ? ["application Recrutement"] : []).join(", ");
      return ligneReglage(m.nom || "Membre", "Accès : " + (projets || "aucun projet"), el("div", { class: "rangee" }, [
        el("button", { type: "button", class: "btn-contour", text: "Nouveau lien", onclick: function () {
          appel({ action: "lien", user_id: m.user_id }).then(function (d) { montrerLien(m.nom, d.lien, seulRecrutement(m)); }).catch(function (e) { signaler("Lien impossible : " + e.message); });
        } }),
        el("button", { type: "button", class: "btn-texte danger", text: "Retirer l'accès", onclick: function () {
          if (!confirm("Retirer l'accès de " + (m.nom || "ce membre") + " ? Son compte sera supprimé ; ses tâches restent.")) return;
          appel({ action: "retirer", user_id: m.user_id }).then(function () { signaler("Accès retiré"); return chargerMembres(); }).then(dessiner).catch(function (e) { signaler("Impossible : " + e.message); });
        } })
      ]));
    });
    var nom = el("input", { type: "text", placeholder: "Prénom et nom", "aria-label": "Nom", required: true });
    var email = el("input", { type: "email", placeholder: "Adresse e-mail", "aria-label": "Adresse e-mail", required: true });
    var cases = S.activites.map(function (a) {
      return el("label", { class: "case-projet" }, [el("input", { type: "checkbox", value: a.id }), " " + a.nom]);
    });
    // Application Recrutement seule (7 décembre 2026) : tout le recrutement de Harnes, rien d'autre
    var caseRecrutement = el("label", { class: "case-projet" }, [el("input", { type: "checkbox", value: "recrutement" }), " Application Recrutement seulement"]);
    cases.push(caseRecrutement);
    var form = el("form", { class: "fiche invitation" }, [el("div", { class: "rangee" }, [nom, email]), el("div", { class: "cases-projets" }, cases),
      el("button", { type: "submit", class: "btn-plein", text: "Créer l'accès" })]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var activites = cases.map(function (c) { return c.querySelector("input"); }).filter(function (i) { return i.checked && i.value !== "recrutement"; }).map(function (i) { return i.value; });
      var recrut = caseRecrutement.querySelector("input").checked;
      if (!activites.length && !recrut) { signaler("Choisis au moins un projet"); return; }
      appel({ action: "inviter", nom: nom.value.trim(), email: email.value.trim(), activites: activites, espaces: recrut ? ["recrutement"] : [] })
        .then(function (d) { return chargerMembres().then(function () { montrerLien(nom.value.trim(), d.lien, recrut && !activites.length); }); })
        .catch(function (e) { signaler("Accès impossible : " + e.message); });
    });
    var lien = S.lienPartage;
    return el("div", { class: "reglages-sections" }, [
      lien ? el("section", { class: "section bandeau-lien" }, [
        el("p", { text: "Lien de première connexion pour " + (lien.nom || "ce membre") + " : envoie-le-lui toi-même (SMS, WhatsApp). Il choisira son mot de passe en l'ouvrant. Le lien ne sert qu'une fois et expire vite : en cas de souci, demande un nouveau lien." }),
        el("div", { class: "rangee" }, [el("input", { type: "text", readonly: true, value: lien.lien, "aria-label": "Lien" }),
          el("button", { type: "button", class: "btn-plein", text: "Copier", onclick: function () { navigator.clipboard.writeText(lien.lien).then(function () { signaler("Lien copié"); }); } }),
          el("button", { type: "button", class: "btn-texte", text: "Fermer", onclick: function () { S.lienPartage = null; dessiner(); } })])
      ]) : null,
      el("section", { class: "section" }, [el("div", { class: "entete" }, [el("h2", { text: "Personnes invitées" })]),
        lignes.length ? el("ul", { class: "liste-reglages" }, lignes) : el("p", { class: "vide", text: "Personne pour l'instant." })]),
      el("section", { class: "section" }, [el("div", { class: "entete" }, [el("h2", { text: "Donner un accès" })]),
        el("p", { class: "aside", text: "La personne ne verra que les projets cochés : leurs tâches, rendez-vous, partenaires ou clients, chiffres et notes. Jamais tes mails, tes autres projets ni Victor. « Application Recrutement seulement » : tout le recrutement de Harnes (joueurs suivis, salaires et agents compris, championnats, base mondiale) dans une application à part, et rien d'autre. Les membres de Harnes Volley y ont accès aussi." }),
        form])
    ]);
  }
  function ongletReglages() { return ONGLETS_REGLAGES.filter(function (x) { return x.id === S.rubrique; })[0] || ONGLETS_REGLAGES[0]; }
  function ligneReglage(titre, texte, controle) {
    return el("li", { class: "ligne-reglage" }, [el("div", {}, [el("b", { text: titre }), texte ? el("span", { text: texte }) : null]), controle || null]);
  }
  function choixReglage(nom, valeur, options, changer) {
    return el("div", { class: "choix-reglage", role: "radiogroup", "aria-label": nom }, options.map(function (o) {
      return el("button", { type: "button", role: "radio", "aria-checked": o[0] === valeur ? "true" : "false", onclick: function () { if (o[0] !== valeur) changer(o[0]); } }, [o[1]]);
    }));
  }
  function appliquerTheme(t) {
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  }
  function sectionGeneral() {
    var theme = lirePref("theme", "auto"), vueT = lirePref("vue-taches", "tableau");
    var version = ((document.querySelector('script[src*="app.js"]') || {}).src || "").split("v=")[1] || "";
    var installable = boutonInstall && !boutonInstall.hidden;
    return el("div", { class: "reglages-sections" }, [
      el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Affichage" })]),
        el("ul", { class: "liste-reglages" }, [
          ligneReglage("Thème", "Automatique suit le réglage de l'ordinateur ou du téléphone.",
            choixReglage("Thème", theme, [["auto", "Automatique"], ["light", "Clair"], ["dark", "Sombre"]], function (v) {
              ecrirePref("theme", v); appliquerTheme(v); dessiner();
            })),
          ligneReglage("Tâches", "La vue ouverte par défaut dans Tâches et dans chaque projet.",
            choixReglage("Vue des tâches", vueT, [["tableau", "Tableau"], ["liste", "Liste"]], function (v) {
              ecrirePref("vue-taches", v); ecrirePref("vue-taches-projet", v); signaler("Vue des tâches : " + (v === "liste" ? "liste" : "tableau")); dessiner();
            }))
        ])
      ]),
      el("section", { class: "section" }, [
        el("div", { class: "entete" }, [el("h2", { text: "Cet appareil" })]),
        el("ul", { class: "liste-reglages" }, [
          ligneReglage("Application", installee ? "AR CONSEIL est installée sur cet appareil." : "Installe AR CONSEIL pour l'ouvrir comme une application, sans navigateur.",
            installee ? el("span", { class: "puce gagne", text: "Installée" }) : installable
              ? el("button", { type: "button", class: "btn-contour", text: "Installer l'app", onclick: function () { boutonInstall.click(); } })
              : el("span", { class: "puce", text: "Depuis Chrome ou Safari" })),
          ligneReglage("Données", "Relit tout de suite les agendas, les tâches et les mails, sans attendre la prochaine mise à jour.",
            el("button", { type: "button", class: "btn-contour", text: "Relire maintenant", onclick: function () { document.getElementById("btn-synchro").click(); } })),
          ligneReglage("Mémoire de l'appareil", "Le cockpit garde une copie des données et des listes de mails pour s'ouvrir vite. À vider si quelque chose semble figé.",
            el("button", { type: "button", class: "btn-contour", text: "Vider et recharger", onclick: function () {
              try { localStorage.removeItem(CLE_CACHE); localStorage.removeItem("cockpit-mails-v1"); localStorage.removeItem(CLE_CARNET); } catch (e) { /* rien */ }
              afficheDepuisCache = false; location.reload();
            } })),
          ligneReglage("Session", "Ferme le cockpit sur cet appareil. Il faudra te reconnecter.",
            el("button", { type: "button", class: "btn-texte danger", text: "Se déconnecter", onclick: function () { document.getElementById("deconnexion").click(); } })),
          version ? ligneReglage("Version", null, el("code", { class: "version", text: version })) : null
        ])
      ])
    ]);
  }
  // Projets : nom, couleur, objectif d'heures, mots-clés (rendez-vous rangés tout seuls), liens utiles, ordre dans le menu
  function champReglage(lib, controle, aide, large) {
    return el("label", { class: "champ-reglage" + (large ? " large" : "") }, [el("span", { class: "lib", text: lib }), controle, aide ? el("span", { class: "aide", text: aide }) : null]);
  }
  function deplacerProjet(i, sens) {
    var liste = S.activites.slice(), j = i + sens;
    if (j < 0 || j >= liste.length) return;
    var x = liste[i]; liste[i] = liste[j]; liste[j] = x;
    var changes = [];
    liste.forEach(function (a, k) { if (a.ordre !== k) { a.ordre = k; changes.push(db.from("activites").update({ ordre: k }).eq("id", a.id).then(verifier)); } });
    S.activites = liste; dessiner();
    Promise.all(changes).then(function () { signaler("Ordre des projets enregistré"); }).catch(function () { chargerTout().then(dessiner); });
  }
  function carteReglageProjet(a, i, n) {
    var cNom = el("input", { type: "text", value: a.nom, maxlength: "60", required: true });
    var cCouleur = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(a.couleur || "") ? a.couleur : "#6a4fe0" });
    var cHeures = el("input", { type: "number", min: "0", max: "80", step: "0.5", inputmode: "decimal", value: a.cible_heures == null ? null : String(a.cible_heures), placeholder: "Aucun" });
    var cDesc = el("textarea", { rows: "2", placeholder: "Une phrase pour situer le projet" }); cDesc.value = a.description || "";
    var cMots = el("textarea", { rows: "2", placeholder: "Ex. : showroom, fournisseur, salon" }); cMots.value = (a.mots_cles || []).join(", ");
    var liens = el("div", { class: "liens-reglage" });
    var enregistrer = el("button", { type: "submit", class: "btn-plein", text: "Enregistrer", disabled: true });
    function ligneLien(l) {
      var r = el("div", { class: "lien-reglage" }, [
        el("input", { type: "text", value: l.label || null, placeholder: "Nom", "aria-label": "Nom du lien" }),
        el("input", { type: "url", value: l.url || null, placeholder: "https://…", "aria-label": "Adresse du lien" }),
        el("button", { type: "button", class: "btn-texte danger", text: "Retirer", "aria-label": "Retirer ce lien", onclick: function () { r.remove(); etat(); } })
      ]);
      return r;
    }
    (a.liens || []).forEach(function (l) { liens.appendChild(ligneLien(l)); });
    function lire() {
      return {
        nom: cNom.value.trim(), description: cDesc.value.trim() || null, couleur: cCouleur.value,
        cible_heures: cHeures.value === "" ? null : Math.max(0, +cHeures.value || 0),
        mots_cles: cMots.value.split(/[,;\n]/).map(function (m) { return m.trim(); }).filter(Boolean),
        liens: Array.prototype.map.call(liens.children, function (r) {
          var x = r.querySelectorAll("input"), url = x[1].value.trim(), label = x[0].value.trim();
          if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
          if (url && !label) { try { label = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { label = url; } }
          return { label: label, url: url };
        }).filter(function (l) { return l.url; })
      };
    }
    var depart = JSON.stringify(lire());
    function etat() { enregistrer.disabled = !cNom.value.trim() || JSON.stringify(lire()) === depart; }
    var form = el("form", { class: "fiche carte-reglage", style: "--c:" + a.couleur, onsubmit: function (ev) {
      ev.preventDefault();
      var maj = lire(); if (!maj.nom) return;
      enregistrer.disabled = true;
      db.from("activites").update(maj).eq("id", a.id).then(verifier).then(function () {
        Object.keys(maj).forEach(function (k) { a[k] = maj[k]; });
        delete form.dataset.modifiee; signaler(maj.nom + " enregistré"); dessiner();
      }).catch(function () { enregistrer.disabled = false; });
    } }, [
      el("div", { class: "carte-reglage-tete" }, [iconeProjet(a),
        el("div", {}, [el("b", { text: a.nom }), el("small", { text: "#" + a.id })]),
        el("div", { class: "ordre-reglage" }, [
          el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Monter " + a.nom + " dans le menu", title: "Monter dans le menu", disabled: i === 0, text: "↑", onclick: function () { deplacerProjet(i, -1); } }),
          el("button", { type: "button", class: "btn-icone-mini", "aria-label": "Descendre " + a.nom + " dans le menu", title: "Descendre dans le menu", disabled: i === n - 1, text: "↓", onclick: function () { deplacerProjet(i, 1); } })
        ])]),
      el("div", { class: "grille-reglage" }, [
        champReglage("Nom", cNom),
        champReglage("Couleur", cCouleur, "Pastille, titres et fond de la page du projet."),
        champReglage("Heures visées par semaine", cHeures, "Comparées aux heures de rendez-vous de la semaine."),
        champReglage("Description", cDesc, null, true),
        champReglage("Mots-clés des rendez-vous", cMots, "Un rendez-vous dont le titre contient l'un de ces mots est rangé dans ce projet. Séparés par des virgules.", true)
      ]),
      el("div", { class: "champ-reglage large" }, [el("span", { class: "lib", text: "Liens utiles" }), liens,
        el("button", { type: "button", class: "btn-texte ajout-lien", text: "+ Ajouter un lien", onclick: function () {
          var r = ligneLien({}); liens.appendChild(r); r.querySelector("input").focus(); etat();
        } })]),
      el("div", { class: "carte-reglage-pied" }, [el("a", { class: "btn-texte", href: "#" + a.id, text: "Ouvrir le projet" }), enregistrer])
    ]);
    form.addEventListener("input", etat);
    return form;
  }
  function sectionProjets() {
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Projets" }), el("p", { class: "aside", text: "Les flèches changent l'ordre dans le menu (et les raccourcis 1, 2, 3…)." })]),
      el("div", { class: "cartes-reglage" }, S.activites.map(function (a, i) { return carteReglageProjet(a, i, S.activites.length); }))
    ]);
  }
  function sectionComptesAgenda() {
    var comptes = S.comptes.filter(function (c) { return c.usage !== "mail"; });
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Comptes connectés" }),
        el("p", { class: "aside", text: "Les changements faits dans le cockpit partent aussitôt dans ton agenda ; ceux faits ailleurs remontent ici chaque minute." })]),
      el("div", { class: "liens-boutons rangee" }, [
        el("button", { type: "button", class: "btn-contour", text: "Connecter un compte Google", onclick: function () { connecter("google"); } }),
        el("button", { type: "button", class: "btn-contour", text: "Connecter Outlook / Microsoft 365", onclick: function () { connecter("microsoft"); } })
      ]),
      el("ul", { class: "agenda" }, comptes.length ? comptes.map(function (c) {
        return el("li", { class: "compte" }, [
          el("span", { class: "fournisseur", text: c.fournisseur === "google" ? "G" : "O" }),
          el("div", {}, [el("b", { text: c.email }), el("span", { class: c.derniere_erreur ? "retard" : "", text: c.derniere_erreur ? "Erreur : " + c.derniere_erreur : (c.fournisseur === "google" ? "Google Agenda" : "Outlook / Microsoft 365") + " · lecture et écriture" })]),
          el("button", { type: "button", class: "btn-texte danger", text: "Déconnecter", onclick: function () {
            if (!confirm("Déconnecter " + c.email + " ? Ses rendez-vous disparaîtront du cockpit (rien n'est supprimé dans votre agenda).")) return;
            db.from("comptes_agenda").delete().eq("id", c.id).then(verifier).then(function () { chargerTout().then(dessiner); });
          } })
        ]);
      }) : [el("li", { class: "vide", text: "Aucun compte connecté pour l'instant." })])
    ]);
  }
  function sectionAgendasSuivis() {
    var lignes = S.agendas.filter(function (g) { return !g.membre_id; }).map(function (g) {
      var compte = S.comptes.filter(function (c) { return c.id === g.compte_id; })[0];
      var projet = el("select", { "aria-label": "Projet par défaut de " + g.nom, onchange: function (ev) {
        g.activite_id = ev.target.value || null; db.from("agendas").update({ activite_id: g.activite_id }).eq("id", g.id).then(verifier).then(function () { signaler("Projet par défaut enregistré : prochaine synchro dans une minute"); });
      } }, [el("option", { value: "", text: "Selon les mots-clés" })].concat(optionsActivites(g.activite_id)));
      if (!g.activite_id) projet.value = "";
      var actif = el("input", { type: "checkbox", class: "coche", checked: g.actif, "aria-label": "Suivre " + g.nom, onchange: function (ev) {
        g.actif = ev.target.checked; db.from("agendas").update({ actif: g.actif }).eq("id", g.id).then(verifier); dessiner();
      } });
      return el("tr", {}, [
        el("td", {}, [actif]),
        el("th", { scope: "row", text: g.nom }),
        el("td", { text: compte ? compte.email : "Adresse iCal" }),
        el("td", {}, [el("span", { class: "puce" + (g.ecriture && g.compte_id ? " gagne" : ""), text: g.ecriture && g.compte_id ? "Modifiable" : "Lecture seule" })]),
        el("td", {}, [projet]),
        el("td", { class: g.derniere_erreur ? "retard" : "suite", text: g.derniere_erreur ? "Erreur : " + g.derniere_erreur : g.derniere_synchro ? (g.nb_evenements || 0) + " RDV · " + hm(new Date(g.derniere_synchro)) : g.actif ? "en attente" : "non suivi" })
      ]);
    });
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Agendas suivis" }), el("p", { class: "aside", text: "coche ceux à afficher ; le projet par défaut range les rendez-vous sans mot-clé" })]),
      lignes.length ? el("div", { class: "tableau-defile", style: "--c:var(--encre)" }, [el("table", { class: "affaires" }, [
        el("thead", {}, [el("tr", {}, ["", "Agenda", "Compte", "Droits", "Projet par défaut", "Dernière lecture"].map(function (t) { return el("th", { scope: "col", text: t }); }))]),
        el("tbody", {}, lignes)])]) : el("p", { class: "vide", text: "Aucun agenda : connecte un compte ci-dessus." })
    ]);
  }
  function sectionRdvEffaces() {
    var effaces = (S.rdvEffaces || []).slice().sort(function (x, y) { return new Date(x.debut) - new Date(y.debut); });
    if (!effaces.length) return null;
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Rendez-vous effacés du cockpit" }), el("p", { class: "aside", text: "ils restent dans leur agenda d'origine ; « Réafficher » les remet partout" })]),
      el("ul", { class: "agenda" }, effaces.map(function (e) {
        var g = agendaDe(e);
        return el("li", { class: "compte" }, [
          el("span", { class: "fournisseur", style: "background:" + couleurAgenda(g), text: String(new Date(e.debut).getDate()) }),
          el("div", {}, [el("b", { text: e.titre || "(sans titre)" }), el("span", { text: fmt(new Date(e.debut), { weekday: "long", day: "numeric", month: "long" }) + " · " + plage(e) + (g ? " · " + g.nom : "") })]),
          el("button", { type: "button", class: "btn-texte", text: "Réafficher", onclick: function () { reafficherRdv([e.id]); } })
        ]);
      }))
    ]);
  }
  function sectionVictor() {
    return el("section", { class: "section" }, [
      el("div", { class: "entete" }, [el("h2", { text: "Chaque jour" })]),
      el("ul", { class: "liste-reglages" }, [
        ligneReglage("Le point du matin", "Vers 6 h 30, Victor lit tes agendas et tes boîtes connectées, puis publie son point sur Aujourd'hui.",
          el("a", { class: "btn-contour", href: "#", text: "Aujourd'hui" })),
        ligneReglage("Le tri des boîtes", "Juste après le point, il classe les mails reçus (ils restent non lus), signale les importants et jette les publicités.",
          el("a", { class: "btn-contour", href: "#mails", text: "Tri des boîtes" })),
        ligneReglage("Les mails à faire", "Un mail Gmail étiqueté « 1. À faire » devient une tâche, et la tâche terminée retire l'étiquette.",
          el("a", { class: "btn-contour", href: "#taches", text: "Tâches" })),
        ligneReglage("Les réponses dictées", "Victor prépare un brouillon dans le bon fil : rien ne part avant que tu le valides.",
          el("a", { class: "btn-contour", href: "#reponses", text: "Réponses" }))
      ])
    ]);
  }
  function vueReglages() {
    var o = ongletReglages(), f = document.createDocumentFragment();
    f.appendChild(el("header", { class: "tete-reglages" }, [
      el("p", { class: "surtitre", text: "Réglages" }), el("h1", { text: o.nom }), el("p", { class: "chapo", text: o.texte })]));
    f.appendChild(el("div", { class: "onglets-mails onglets-reglages" }, [el("nav", { "aria-label": "Réglages" }, ONGLETS_REGLAGES.map(function (x) {
      var l = el("a", { href: "#reglages/" + x.id, text: x.nom });
      if (x.id === o.id) l.setAttribute("aria-current", "page");
      return l;
    }))]));
    if (S.message) f.appendChild(el("p", { class: "bandeau", role: "status", text: S.message }));
    if (o.id === "general") f.appendChild(sectionGeneral());
    else if (o.id === "projets") f.appendChild(sectionProjets());
    else if (o.id === "agendas") { f.appendChild(sectionComptesAgenda()); f.appendChild(sectionAgendasSuivis()); var se = sectionRdvEffaces(); if (se) f.appendChild(se); }
    else if (o.id === "boites") f.appendChild(sectionBoitesMail());
    else if (o.id === "signatures") f.appendChild(sectionSignatures());
    else if (o.id === "victor") { f.appendChild(sectionVictor()); f.appendChild(sectionWispr()); }
    else if (o.id === "partage") f.appendChild(sectionPartage());
    return f;
  }

  // ---------- Fluidité : transitions entre pages, apparition au défilement, rubriques suivies ----------
  var mouvementReduit = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function avecTransition(maj, type) {
    // Premier affichage (après le squelette) : pas de transition, le navigateur n'a encore rien peint à capturer.
    if (mouvementReduit || !document.startViewTransition || !S.dejaDessine) { S.dejaDessine = true; maj(); return; }
    document.documentElement.dataset.transition = type || "page";
    var t = document.startViewTransition(maj);
    t.updateCallbackDone.catch(function () {});
    t.ready.catch(function () {}); // transition annulée (onglet caché, autre transition en cours) : la page est quand même dessinée
    t.finished.catch(function () {}).then(function () { delete document.documentElement.dataset.transition; });
  }
  // Les blocs hors de l'écran apparaissent en douceur quand on descend ; ceux déjà visibles arrivent avec la transition de page.
  function revelerAuDefilement() {
    if (mouvementReduit || !window.IntersectionObserver) return;
    if (S.revelation) S.revelation.disconnect();
    var obs = S.revelation = new IntersectionObserver(function (entrees) {
      entrees.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("revele"); obs.unobserve(en.target); } });
    }, { rootMargin: "0px 0px -6% 0px" });
    var rang = 0;
    app.querySelectorAll(".section, .panneau, .carte-projet, .chiffre-grand, .bas-bloc").forEach(function (c) {
      if (c.getBoundingClientRect().top < window.innerHeight) return;
      c.classList.add("a-reveler"); c.style.setProperty("--d", (rang++ % 4) * 60 + "ms"); obs.observe(c);
    });
  }
  function suivreRubriques() {
    if (S.espion) S.espion.disconnect();
    var barre = app.querySelector(".barre-rubriques");
    if (!barre || !window.IntersectionObserver) return;
    var boutons = barre.querySelectorAll("button[data-cible]");
    S.espion = new IntersectionObserver(function (entrees) {
      entrees.forEach(function (en) {
        if (en.isIntersecting) boutons.forEach(function (b) { b.classList.toggle("actif", b.dataset.cible === en.target.id); });
      });
    }, { rootMargin: "-35% 0px -60% 0px" });
    boutons.forEach(function (b) { var sec = document.getElementById(b.dataset.cible); if (sec) S.espion.observe(sec); });
  }
  function mesurerNav() { document.documentElement.style.setProperty("--haut-nav", document.getElementById("barre-haut").offsetHeight + "px"); }
  window.addEventListener("resize", mesurerNav);

  // ---------- Rendu ----------
  // Position des zones qui défilent dans la page (colonne « À faire », tableau des tâches…), retrouvées après redessin
  // par leur première classe et leur rang parmi les zones de même classe.
  function cleDefilement(e) {
    if (e.id) return "#" + e.id;
    var c = e.classList[0]; if (!c) return null;
    return "." + c + "|" + Array.prototype.indexOf.call(app.getElementsByClassName(c), e);
  }
  function memoriserDefilements() {
    var m = [];
    app.querySelectorAll("*").forEach(function (e) {
      if (e.scrollTop > 0 || e.scrollLeft > 0) { var k = cleDefilement(e); if (k) m.push([k, e.scrollTop, e.scrollLeft]); }
    });
    return m;
  }
  function restaurerDefilements(m) {
    m.forEach(function (x) {
      var k = x[0], e;
      if (k[0] === "#") e = document.getElementById(k.slice(1));
      else { var p = k.slice(1).split("|"); e = app.getElementsByClassName(p[0])[+p[1]]; }
      if (e && app.contains(e)) { e.scrollTop = x[1]; e.scrollLeft = x[2]; }
    });
  }
  function dessiner() {
    if (!db) return;
    var a = activite(S.route);
    if (S.route && !a && S.route !== "reglages" && S.route !== "boite" && S.route !== "taches" && S.route !== "agenda" && S.route !== "mails" && S.route !== "recherche" && S.route !== "reponses" && S.route !== "mes-comptes") S.route = "";
    if (S.invite && (ROUTES_MAILS.indexOf(S.route) >= 0 || S.route === "reglages")) { S.route = a ? a.id : ""; S.rubrique = ""; a = activite(S.route); }
    if (!S.invite && S.route === "mes-comptes") S.route = "";
    // Un invité n'a pas de page « Aujourd'hui » (elle est faite pour l'agenda et le point de Victor d'Antonin) :
    // il arrive directement sur son projet, la page Partenaires pour Harnes.
    if (S.invite && !S.route && S.activites.length) {
      var p0 = S.activites[0], partenairesP0 = p0.reglages && (p0.reglages.partenaires || p0.reglages.hubspot);
      S.route = p0.id; S.rubrique = partenairesP0 ? "clients" : ""; a = p0;
      history.replaceState(null, "", "#" + p0.id + (S.rubrique ? "/" + S.rubrique : ""));
    }
    // Un redessin (temps réel, relecture toutes les 5 min) ne doit pas faire remonter les listes qui défilent.
    var cote = document.querySelector(".cote"), coteScroll = cote ? cote.scrollTop : 0, defilements = memoriserDefilements();
    dessinerNav();
    dessinerSynchro();
    var y = window.scrollY, defileAvant = document.getElementById("cal-defile");
    S.calScroll = defileAvant ? defileAvant.scrollTop : null;
    // Fiche ouverte sur le côté (joueur, partenaire…) : redessinée quand ses données arrivent (parcours, liens, photos).
    // Elle ne doit pas rejouer son entrée (voile qui s'éclaircit puis fiche qui glisse) : c'était le scintillement à l'ouverture.
    var panAvant = app.querySelector(".panneau-part-cadre, .lm-cadre"), clePanAvant = panAvant ? panAvant.className.split(" ")[0] : null;
    app.textContent = "";
    // Mails d'un projet : même largeur que les autres rubriques, pour que rien ne bouge en passant de l'une à l'autre.
    app.classList.toggle("large", S.route === "boite" || S.route === "agenda"); app.classList.toggle("page-agenda", S.route === "agenda");
    if (!a && ROUTES_MAILS.indexOf(S.route) >= 0) app.appendChild(ongletsMails());
    app.appendChild(a ? vueProjet(a) : S.route === "reglages" ? vueReglages() : S.route === "mes-comptes" ? vueMesComptes() : S.route === "mails" ? vueMails() : S.route === "boite" ? vueBoite() : S.route === "recherche" ? vueRecherche() : S.route === "reponses" ? vueReponses() : S.route === "taches" ? vueTaches() : S.route === "agenda" ? vueAgendaPage() : vueAccueil());
    document.body.style.setProperty("--projet", a ? a.couleur : "var(--encre)");
    var chA = a && CHARTES[a.id];
    app.dataset.projet = a ? a.id : "";
    app.style.setProperty("--marque", a ? a.couleur : "var(--encre)");
    app.style.setProperty("--bouton-marque", chA && chA.bouton || (a ? a.couleur : "var(--encre)"));
    var panApres = clePanAvant && app.querySelector("." + clePanAvant);
    if (panApres) panApres.classList.add("deja-ouvert");
    window.scrollTo({ top: y, behavior: "instant" });
    restaurerDefilements(defilements);
    if (cote) cote.scrollTop = coteScroll;
    var defile = document.getElementById("cal-defile"), ligne = document.getElementById("cal-maintenant");
    if (defile && S.calCale !== isoJour(S.jour) + S.route) {
      S.calCale = isoJour(S.jour) + S.route;
      defile.scrollTop = ligne ? Math.max(0, ligne.offsetTop - defile.clientHeight / 3) : (9 - (+defile.firstChild.dataset.h0)) * H_HEURE;
    } else if (defile && S.calScroll != null) defile.scrollTop = S.calScroll;
    // Agenda en semaine : à l'arrivée sur une semaine, on cale la grille sur l'heure actuelle (ou 7 h)
    var agD = document.getElementById("ag-defile");
    if (agD && S.agCale !== isoJour(S.jour) + vueAgenda()) {
      S.agCale = isoJour(S.jour) + vueAgenda();
      var agM = document.getElementById("ag-maintenant");
      // On montre la journée de travail (dès 7 h 30), sauf si l'heure actuelle en sortirait : on la garde alors aux deux tiers de l'écran.
      var agHaut = 7.5 * AG_HEURE, agN = agM ? parseFloat(agM.style.top) : -1;
      agD.scrollTop = agN > agHaut + agD.clientHeight - AG_HEURE ? Math.max(0, agN - agD.clientHeight * 2 / 3) : agHaut;
    }
    // Sur petit écran, la frise défile : on la cale pour que l'heure actuelle soit visible.
    app.querySelectorAll(".frise-defile").forEach(function (d) {
      var c = d.querySelector(".curseur");
      if (c && d.scrollWidth > d.clientWidth) d.scrollLeft = Math.max(0, c.offsetLeft - d.clientWidth / 3);
    });
    var rubT = a && rubriquesDe(a).filter(function (x) { return x.id === S.rubrique; })[0];
    document.title = (a ? (rubT ? rubT.nom + " · " : "") + a.nom : S.route === "reglages" ? "Réglages · " + ongletReglages().nom : S.route === "mes-comptes" ? "Mes comptes" : S.route === "mails" ? "Tri des boîtes" : S.route === "boite" ? "Mails" : S.route === "recherche" ? "Rechercher un mail" : S.route === "reponses" ? "Réponses" : S.route === "taches" ? "Tâches" : S.route === "agenda" ? "Agenda" : "Aujourd'hui") + " · AR CONSEIL";
    var hh = document.getElementById("horloge-haut"), mt = new Date(); hh.textContent = fmt(mt, { weekday: "long", day: "numeric", month: "long" }) + " · " + hm(mt);
    mesurerNav(); suivreRubriques();
  }
  function router() {
    var h = decodeURIComponent(location.hash.replace(/^#/, "")), m = h.match(/^([^?]*)\?message=(.*)$/);
    S.route = m ? m[1] : h; S.message = m ? m[2] : "";
    // Pages de projet : #palomano (présentation) ou #palomano/taches, #palomano/factures…
    var morceaux = S.route.split("/"); S.route = morceaux[0]; S.rubrique = morceaux[1] || "";
    // Anciennes adresses : la page Agendas est devenue l'onglet Agendas des Réglages
    if (S.route === "agendas") { S.route = "reglages"; S.rubrique = "agendas"; }
    if (m || h.split("?")[0] === "agendas") history.replaceState(null, "", "#" + (S.route === "reglages" ? "reglages/" + S.rubrique : m[1]));
    S.edition = null; S.voirFaites = false;
    if (!activite(S.route)) { S.ouvert = null; S.factureOuverte = null; }
    if (S.rubrique !== "recrutement") { S.joueurOuvert = null; S.lnvOuvert = null; S.mondeOuvert = null; }
    avecTransition(function () {
      dessiner(); window.scrollTo({ top: 0, behavior: "instant" });
      var cible = (S.factureOuverte && document.getElementById("s-factures")) || (S.ouvert && document.querySelector(".client.ouvert, .ligne-affaire.ouverte"));
      if (cible) cible.scrollIntoView({ block: "center" });
      revelerAuDefilement();
    });
  }
  function dessinerSynchro() {
    var etat = document.getElementById("etat-synchro"), bouton = document.getElementById("btn-synchro");
    var dates = S.agendas.filter(function (g) { return g.actif && g.derniere_synchro; }).map(function (g) { return new Date(g.derniere_synchro); });
    var erreurs = S.agendas.filter(function (g) { return g.actif && g.derniere_erreur; });
    var plusAncien = dates.length ? new Date(Math.min.apply(null, dates)) : null;
    var frais = plusAncien && Date.now() - plusAncien < 15 * 60000;
    bouton.className = "direct" + (erreurs.length || !S.agendas.length ? " alerte" : frais ? "" : " ancien");
    etat.textContent = !S.agendas.length ? "Aucun agenda" : erreurs.length ? erreurs.length + " agenda(s) en erreur" : plusAncien ? "En direct · " + duree(Date.now() - plusAncien) : "Jamais synchronisé";
    bouton.title = "Cliquer pour relire tous les agendas maintenant\n" + S.agendas.map(function (g) {
      return g.nom + " : " + (g.derniere_erreur ? "erreur (" + g.derniere_erreur + ")" : g.derniere_synchro ? (g.nb_evenements || 0) + " rendez-vous, lu à " + hm(new Date(g.derniere_synchro)) : "jamais lu");
    }).join("\n");
  }

  // Horloge, phrase du moment et curseur de la frise : toutes les 20 s, sans redessiner la page.
  function tic() {
    if (!db || barre.hidden) return;
    var n = new Date();
    var h = document.getElementById("grande-heure"); if (h) h.textContent = hm(n);
    document.getElementById("horloge-haut").textContent = fmt(n, { weekday: "long", day: "numeric", month: "long" }) + " · " + hm(n);
    if (!enSaisie()) { var p = document.getElementById("phrase"); if (p) p.replaceWith(phraseDuMoment()); }
    if (!enSaisie()) { var bm = document.getElementById("bloc-maintenant"); if (bm) bm.replaceWith(blocMaintenant()); }
    var am = document.getElementById("ag-maintenant"); if (am) { am.style.top = hDec(n) * AG_HEURE + "px"; am.firstChild.textContent = hm(n); }
    var cm = document.getElementById("cal-maintenant");
    if (cm) { cm.style.top = (hDec(n) - +cm.parentNode.dataset.h0) * H_HEURE + "px"; cm.firstChild.textContent = hm(n); }
    var c = document.getElementById("curseur");
    if (c) {
      var h0 = +c.dataset.h0, h1 = +c.dataset.h1;
      c.style.left = ((hDec(n) - h0) / (h1 - h0) * 100) + "%"; c.firstChild.textContent = hm(n);
      document.querySelectorAll("#frise .rdv").forEach(function (b) { b.classList.toggle("passe", false); });
    }
    dessinerSynchro();
  }
  var dernierJour = isoJour(new Date()), derniereMinute = -1;
  setInterval(function () {
    tic();
    var n = new Date(), j = isoJour(n);
    if (j !== dernierJour && db) { if (isoJour(S.jour) === dernierJour) S.jour = debutJour(n); dernierJour = j; chargerTout().then(dessiner); return; }
    // Toutes les 5 minutes : on redessine pour faire passer les rendez-vous terminés en grisé.
    if (n.getMinutes() % 5 === 0 && n.getMinutes() !== derniereMinute && db && !enSaisie()) { derniereMinute = n.getMinutes(); dessiner(); }
  }, 20000);

  function synchroniser() {
    var b = document.getElementById("btn-synchro"), etat = document.getElementById("etat-synchro");
    b.disabled = true; etat.textContent = "Lecture des agendas…";
    db.functions.invoke("sync-agendas").then(function (r) {
      if (r.error) throw r.error;
      var nb = (r.data.bilan || []).reduce(function (s, x) { return s + (x.evenements || 0); }, 0);
      var err = (r.data.bilan || []).filter(function (x) { return x.erreur; });
      signaler(err.length ? err.length + " agenda(s) en erreur : " + err.map(function (x) { return x.agenda; }).join(", ") : nb + " rendez-vous à jour");
      return chargerTout().then(dessiner);
    }).catch(function (e) { signaler("Synchronisation impossible : " + e.message); dessinerSynchro(); })
      .then(function () { b.disabled = false; });
  }

  // ---------- Saisie rapide et raccourcis ----------
  var dialogue = document.getElementById("ajout-rapide");
  function ouvrirAjout() {
    var sel = document.getElementById("ajout-activite");
    sel.textContent = "";
    optionsActivites(S.route || (S.activites[0] && S.activites[0].id)).forEach(function (o) { sel.appendChild(o); });
    document.getElementById("ajout-echeance").value = isoJour(S.route ? new Date() : S.jour);
    document.getElementById("ajout-titre").value = "";
    dialogue.showModal();
    document.getElementById("ajout-titre").focus();
  }
  document.getElementById("form-ajout").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var t = document.getElementById("ajout-titre").value.trim();
    if (!t) return;
    creerTache({ titre: t, activite_id: document.getElementById("ajout-activite").value,
      echeance: document.getElementById("ajout-echeance").value || null, priorite: document.getElementById("ajout-priorite").value });
    dialogue.close();
  });
  document.getElementById("ajout-annuler").addEventListener("click", function () { dialogue.close(); });
  document.getElementById("btn-ajout").addEventListener("click", ouvrirAjout);
  document.getElementById("btn-ajout-mobile").addEventListener("click", ouvrirAjout);
  document.getElementById("btn-synchro").addEventListener("click", synchroniser);
  document.addEventListener("keydown", function (ev) {
    if (!db || barre.hidden || dialogue.open || dlgRdv.open || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var t = ev.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
      if (ev.key === "Escape") { t.blur(); if (S.edition) { S.edition = null; dessiner(); } }
      return;
    }
    if (ev.key === "/") { ev.preventDefault(); victorChamp.focus(); return; }
    if (/^[0-9]$/.test(ev.key)) {
      var i = +ev.key, cible = i === 0 ? "" : S.activites[i - 1] && S.activites[i - 1].id;
      if (cible != null) { location.hash = cible; ev.preventDefault(); }
    } else if (ev.key === "n" || ev.key === "N") { ev.preventDefault(); ouvrirAjout(); }
    else if (ev.key === "r" || ev.key === "R") { ev.preventDefault(); ouvrirRdv(null); }
    else if (S.route === "agenda" && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) changerPeriode(ev.key === "ArrowRight" ? 1 : -1);
    else if (S.route === "agenda" && (ev.key === "t" || ev.key === "T")) changerPeriode(0);
    else if (ev.key === "a" || ev.key === "A") location.hash = "agenda";
    else if (!S.route && ev.key === "ArrowLeft") changerJour(ajouterJours(S.jour, -1));
    else if (!S.route && ev.key === "ArrowRight") changerJour(ajouterJours(S.jour, 1));
    else if (ev.key === "Escape" && S.lnvOuvert && app.querySelector(".lm")) { S.lnvOuvert = null; S.lnvCompare = null; dessiner(); }
    else if (ev.key === "Escape" && S.mondeOuvert && app.querySelector(".lm")) { S.mondeOuvert = null; monde.ficheId = null; dessiner(); }
    else if (ev.key === "Escape" && S.joueurOuvert && app.querySelector(".rc-panneau")) { S.joueurOuvert = null; dessiner(); }
    else if (ev.key === "Escape" && S.ouvert && app.querySelector(".panneau-part")) { S.ouvert = null; dessiner(); }
    else if (ev.key === "Escape" && activite(S.route) && S.rubrique) location.hash = S.route;
    else if (activite(S.route) && S.rubrique && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
      var rs = rubriquesDe(activite(S.route)), k = rs.findIndex(function (x) { return x.id === S.rubrique; }) + (ev.key === "ArrowRight" ? 1 : -1);
      if (rs[k]) location.hash = S.route + "/" + rs[k].id;
    }
    else if (ev.key === "b" || ev.key === "B") location.hash = "taches";
    else if (ev.key === ",") location.hash = "reglages";
    else if (ev.key === "f" || ev.key === "F") { ev.preventDefault(); location.hash = "recherche"; }
    else if (ev.key === "t" || ev.key === "T") { location.hash = ""; changerJour(new Date()); }
  });

  // ---------- Connexion et temps réel ----------
  var ecranConnexion = document.getElementById("connexion");
  var formConnexion = document.getElementById("form-connexion");
  var message = document.getElementById("message-connexion");
  var canal = null, attenteSaisie = false;

  function afficherConnexion(texte) {
    barre.hidden = true; app.hidden = true; ecranConnexion.hidden = false; cockpitOuvert = false;
    logoConnexion3D();
    message.textContent = texte || "";
    if (canal) { db.removeChannel(canal); canal = null; }
  }
  var afficheDepuisCache = false, cockpitOuvert = false;
  // Membres du cockpit : le propriétaire voit tout ; un invité (ex. Yannick pour Harnes) ne voit que ses projets.
  // Les règles de la base font la vraie séparation ; ici on retire seulement ce qu'un invité ne peut pas utiliser.
  function chargerMembres() {
    return Promise.all([db.rpc("est_proprietaire"), db.from("membres").select("*"), db.auth.getSession()]).then(function (r) {
      S.invite = r[0].data === false;
      S.membres = r[1].data || [];
      S.moi = r[2].data && r[2].data.session ? r[2].data.session.user.id : null;
      // Invité « recrutement » seulement (7 décembre 2026) : il n'a que l'application Recrutement
      var moi = S.membres.filter(function (m) { return m.user_id === S.moi; })[0];
      if (S.invite && moi && !(moi.activites || []).length && (moi.espaces || []).indexOf("recrutement") >= 0) { location.replace("recrutement/"); return new Promise(function () {}); }
      document.documentElement.classList.toggle("mode-invite", S.invite);
      var nomEspace = document.querySelector(".espace-nom small");
      if (nomEspace && S.invite) nomEspace.textContent = nomMembre(S.moi) || "Invité";
      verrouillerRdvMembres();
      return chargerMesComptes();
    }).catch(function () { S.invite = false; S.membres = []; });
  }
  function nomMembre(id) { var m = (S.membres || []).filter(function (x) { return x.user_id === id; })[0]; return m ? (m.nom || "Membre") : null; }
  function ouvrirCockpit() {
    if (cockpitOuvert) return;
    cockpitOuvert = true;
    chargerMembres().then(function () { if (S.invite) dessiner(); });
    ecranConnexion.hidden = true; barre.hidden = false; app.hidden = false;
    if (afficheDepuisCache) { chargerTout().then(function (change) { if (change && !enSaisie()) dessinerFond(); abonner(); }); return; }
    app.textContent = "";
    app.appendChild(el("div", { class: "squelette", "aria-label": "Chargement", role: "status" }, [
      el("i", { class: "s-titre" }), el("div", { class: "s-grille" }, [el("i", { class: "s-bloc grand" }), el("div", { class: "s-pile" }, [el("i", { class: "s-bloc" }), el("i", { class: "s-bloc" }), el("i", { class: "s-bloc" })])])
    ]));
    chargerTout().then(function () {
      router();
      abonner();
    }).catch(function (e) {
      app.textContent = ""; app.appendChild(el("p", { class: "chargement erreur", text: "Impossible de charger le cockpit : " + e.message }));
    });
  }
  function abonner() {
      if (!canal) {
        canal = db.channel("cockpit");
        ["evenements", "taches", "clients", "suivis", "activites", "factures", "briefings", "propositions", "recommandations", "production", "reponses", "dictees", "joueurs"].forEach(function (table) {
          canal.on("postgres_changes", { event: "*", schema: "public", table: table }, function () {
            if (enSaisie() || dialogue.open || dlgRdv.open || S.glisse) { attenteSaisie = true; return; }
            rechargerPuisDessiner();
          });
        });
        // Changements envoyés par les collaborateurs (propriétaire seulement) : la liste « À valider » se met à jour seule
        if (!S.invite) canal.on("postgres_changes", { event: "*", schema: "public", table: "modifications_fiches" }, function () {
          aValider.lu = 0; chargerAValider();
        });
        canal.subscribe();
      }
  }
  // Une modification arrivée pendant une saisie est appliquée dès que le champ est quitté.
  function appliquerAttente() {
    setTimeout(function () { if (attenteSaisie && !enSaisie() && !dialogue.open) { attenteSaisie = false; rechargerPuisDessiner(); } }, 300);
  }
  document.addEventListener("focusout", appliquerAttente);
  document.addEventListener("submit", function () { setTimeout(appliquerAttente, 400); }, true); // fiche enregistrée et refermée
  document.addEventListener("click", function () { setTimeout(appliquerAttente, 400); }); // fiche annulée
  // Filet de sécurité si le temps réel se coupe (veille de l'ordinateur) : relecture toutes les 5 min et au retour sur l'onglet.
  setInterval(function () { if (db && !barre.hidden && !enSaisie()) rechargerPuisDessiner(); }, 300000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && db && !barre.hidden && !enSaisie() && Date.now() - dernierChargement > 60000) rechargerPuisDessiner(); });

  formConnexion.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var b = formConnexion.querySelector("button[type=submit]");
    b.disabled = true; message.textContent = "Connexion…";
    db.auth.signInWithPassword({ email: document.getElementById("email").value.trim(), password: document.getElementById("mot-de-passe").value })
      .then(function (r) {
        if (r.error) { message.textContent = "E-mail ou mot de passe incorrect."; return; }
        document.getElementById("mot-de-passe").value = ""; message.textContent = "";
      }).then(function () { b.disabled = false; });
  });
  // Première connexion d'un invité (lien de Réglages › Partage) : ?bienvenue=<jeton>. Le jeton n'est utilisé qu'au clic
  // sur « Enregistrer » : les aperçus de lien (iMessage, WhatsApp, antivirus de messagerie) ne peuvent plus le griller.
  // Sert aussi au retour de « Mot de passe oublié » (évènement PASSWORD_RECOVERY, session déjà ouverte).
  var formMdp = document.getElementById("form-mdp"), messageMdp = document.getElementById("message-mdp");
  var jetonBienvenue = new URLSearchParams(location.search).get("bienvenue"), choixMdp = false;
  var MSG_LIEN_MORT = "Ce lien a expiré ou a déjà servi. Demande un nouveau lien à Antonin, ou saisis ton e-mail puis « Mot de passe oublié ».";
  function demanderMotDePasse() {
    choixMdp = true;
    barre.hidden = true; app.hidden = true; ecranConnexion.hidden = false;
    formConnexion.hidden = true; formMdp.hidden = false; messageMdp.textContent = "";
  }
  function finChoixMdp() {
    choixMdp = false; jetonBienvenue = null; messageMdp.textContent = "";
    formMdp.hidden = true; formConnexion.hidden = false;
    history.replaceState(null, "", location.pathname + (/access_token|error/.test(location.hash) ? "" : location.hash));
  }
  formMdp.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var c1 = document.getElementById("mdp-1"), c2 = document.getElementById("mdp-2");
    if (c1.value.length < 8) { messageMdp.textContent = "8 caractères minimum."; return; }
    if (c1.value !== c2.value) { messageMdp.textContent = "Les deux mots de passe ne sont pas identiques."; return; }
    var b = formMdp.querySelector("button[type=submit]"); b.disabled = true; messageMdp.textContent = "Enregistrement…";
    var etape = jetonBienvenue ? db.auth.verifyOtp({ token_hash: jetonBienvenue, type: "recovery" }) : Promise.resolve({});
    etape.then(function (r) {
      if (r.error) { var e = new Error(MSG_LIEN_MORT); e.mort = true; throw e; }
      return db.auth.updateUser({ password: c1.value });
    }).then(function (r) {
      if (r.error) throw new Error(/least|caract/i.test(r.error.message) ? "Mot de passe trop court." : r.error.message);
      c1.value = c2.value = "";
      finChoixMdp(); signaler("Mot de passe enregistré");
      if (cockpitOuvert) { ecranConnexion.hidden = true; barre.hidden = false; app.hidden = false; } else ouvrirCockpit();
    }).catch(function (e) {
      if (e.mort) { finChoixMdp(); afficherConnexion(""); message.textContent = e.message; } else messageMdp.textContent = e.message;
    }).then(function () { b.disabled = false; });
  });
  document.getElementById("oubli").addEventListener("click", function () {
    var email = document.getElementById("email").value.trim();
    if (!email) { message.textContent = "Saisis d'abord ton e-mail."; return; }
    db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }).then(function (r) {
      message.textContent = r.error ? r.error.message : "Un e-mail de réinitialisation vient d'être envoyé.";
    });
  });
  document.getElementById("deconnexion").addEventListener("click", function () { try { localStorage.removeItem(CLE_CACHE); localStorage.removeItem(CLE_CARNET); } catch (e) { /* rien */ } afficheDepuisCache = false; db.auth.signOut(); });

  if (!CFG.url || !CFG.cle || !window.supabase) {
    ecranConnexion.hidden = false;
    message.textContent = "Cockpit pas encore relié à Supabase (assets/config.js).";
    formConnexion.querySelector("button[type=submit]").disabled = true;
    return;
  }
  db = window.supabase.createClient(CFG.url, CFG.cle, { auth: { persistSession: true, autoRefreshToken: true } });
  window.addEventListener("hashchange", function () { if (!barre.hidden) router(); });
  // Lien grillé (Mot de passe oublié) : Supabase revient avec #error=…&error_code=otp_expired.
  var lienMort = /error_code=|error=access_denied/.test(location.hash);
  if (lienMort) history.replaceState(null, "", location.pathname + location.search);
  (function () {
    var sessionLocale = false;
    try { sessionLocale = Object.keys(localStorage).some(function (k) { return /^sb-.*-auth-token$/.test(k); }); } catch (e) { /* stockage indisponible */ }
    var d = sessionLocale && donneesMemorisees();
    if (!d) return;
    try {
      appliquerDonnees(d);
      ecranConnexion.hidden = true; barre.hidden = false; app.hidden = false;
      afficheDepuisCache = true; router();
    } catch (e) { afficheDepuisCache = false; }
  })();
  if (jetonBienvenue) demanderMotDePasse();
  else if (lienMort) { afficherConnexion(""); message.textContent = MSG_LIEN_MORT; }
  db.auth.onAuthStateChange(function (evenement, session) {
    var enChoix = choixMdp; // lu tout de suite : le choix du mot de passe peut finir avant le setTimeout
    // Sortir du rappel avant de relire la base (sinon supabase-js peut se bloquer sur son verrou de session).
    setTimeout(function () {
      if (enChoix) return;
      if (evenement === "PASSWORD_RECOVERY") { demanderMotDePasse(); return; }
      if (choixMdp) return;
      if (session && !cockpitOuvert) ouvrirCockpit();
      if (!session) afficherConnexion(evenement === "SIGNED_OUT" ? "À bientôt." : lienMort ? MSG_LIEN_MORT : "");
    }, 0);
  });
})();
