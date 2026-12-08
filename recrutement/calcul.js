/* Application Recrutement (7 décembre 2026) : calculs repris du cockpit (assets/app.js, rubrique Recrutement).
   Statistiques ramenées à une même forme, capacités sur 20, familles du radar et note générale (50 à 95) classées
   parmi les joueurs du même poste et de la même ligue. Si la méthode change dans le cockpit, la reporter ici. */
(function () {
  "use strict";
  var RC = window.RC = {};
  var base = RC.base = { joueurs: null, equipes: {} };

  var POSTES = RC.POSTES = [
    { id: "passeur", nom: "Passeur", court: "Pa", c: "#4c8dff" },
    { id: "pointu", nom: "Pointu", court: "Po", c: "#ff4f7b" },
    { id: "receptionneur-attaquant", nom: "Réceptionneur-attaquant", court: "R4", c: "#ff8a3d" },
    { id: "central", nom: "Central", court: "Ce", c: "#2fd49a" },
    { id: "libero", nom: "Libéro", court: "Li", c: "#b48cff" }
  ];
  RC.STATUTS = [
    { id: "repere", nom: "Repéré" }, { id: "observe", nom: "Observé" }, { id: "contacte", nom: "Contacté" },
    { id: "negociation", nom: "En négociation" }, { id: "offre", nom: "Offre faite" }, { id: "signe", nom: "Signé" }, { id: "ecarte", nom: "Écarté" }
  ];
  RC.posteParId = function (id) { return POSTES.filter(function (p) { return p.id === id; })[0] || null; };

  function sansAccent(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  RC.sansAccent = sansAccent;
  function posteIdLnv(p) {
    p = sansAccent(p);
    return /libero/.test(p) ? "libero" : /central|middle|mittel/.test(p) ? "central" : /passeur|setter|zuspiel/.test(p) ? "passeur" : /pointu|opposite|diagonal/.test(p) ? "pointu" : /recep|outside|angreifer|annahme|attaquant/.test(p) ? "receptionneur-attaquant" : null;
  }
  RC.posteIdLnv = posteIdLnv;
  RC.nomLnv = function (l) { return [l.prenom, l.nom ? l.nom.toLowerCase().replace(/(^|[\s'-])(\S)/g, function (m, a, b) { return a + b.toUpperCase(); }) : ""].filter(Boolean).join(" "); };
  RC.equipeLnv = function (l) { if (l.clubCorrige) return l.clubCorrige; var e = base.equipes[l.equipe]; return (e && (e.nom || e.nom_appli)) || l.club || ""; };   // comme le cockpit : club corrigé à la main d'abord
  RC.logoEquipe = function (l) { var e = base.equipes[l.equipe]; return (e && e.logo) || null; };
  var LIGUES = RC.LIGUES = { A: ["France", "Ligue A"], B: ["France", "Ligue B"], DE1: ["Allemagne", "1. Bundesliga"], IT1: ["Italie", "SuperLega"],
    IT2: ["Italie", "Serie A2"], IT3: ["Italie", "Serie A3"], PL1: ["Pologne", "TAURON Liga"], PL2: ["Pologne", "TAURON 1. Liga"],
    US1: ["États-Unis", "NCAA Div. I-II"], US3: ["États-Unis", "NCAA Div. III"], ES1: ["Espagne", "Superliga"], ES2: ["Espagne", "Superliga 2"],
    RS1: ["Serbie", "Superliga"], SRB1: ["Serbie", "Superliga"], SR1: ["Serbie", "Superliga"],
    PT1: ["Portugal", "1re division"], BE1: ["Belgique", "Volley League"], CZ1: ["Tchéquie", "Extraliga"],
    AR1: ["Argentine", "Superliga"], FI1: ["Finlande", "Mestaruusliiga"] };
  RC.ORDRE_LIGUES = ["A", "B", "DE1", "IT1", "IT2", "IT3", "ES1", "ES2", "PT1", "BE1", "CZ1", "RS1", "SRB1", "SR1", "PL1", "PL2", "FI1", "AR1", "US1", "US3"];
  var NOM_LIGUE_FIXE = RC.NOM_LIGUE_FIXE = { CZ1: "Extraliga (CZE)", AR1: "Superliga (ARG)", FI1: "Mestaruusliiga (FIN)" };
  RC.nomLigue = function (code) { if (NOM_LIGUE_FIXE[code]) return NOM_LIGUE_FIXE[code]; var x = LIGUES[code]; return x ? x[0] + ", " + x[1] : String(code || ""); };
  // Ligues dont la source ne publie pas les statistiques de la saison (Tchéquie : effectifs seulement) : jamais classées (comme le cockpit)
  var LIGUES_SANS_STATS = RC.LIGUES_SANS_STATS = { CZ1: true };
  RC.statsNonPubliees = function (l) { return !!(l && LIGUES_SANS_STATS[l.ligue]); };
  RC.ligueCourte = function (code) { if (NOM_LIGUE_FIXE[code]) return NOM_LIGUE_FIXE[code]; var x = LIGUES[code]; return x ? x[1] : String(code || ""); };
  var champLnv = RC.champLnv = function (l) { return l.ligue ? RC.nomLigue(l.ligue) : "Autre"; };
  RC.ageLnv = function (l) { return l.annee ? new Date().getFullYear() - l.annee : null; };
  RC.aJoue = function (l) { return !!(statsLnv(l).s > 0 && l.notes && l.notes.gen); };
  RC.cle = function (l) { return l ? l.equipe + "-" + l.numero : null; };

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
  RC.SOURCES_STATS = { ncaa: "NCAA (ncaa.com)", lega: "Lega Volley", pls: "PlusLiga", vbl: "Volleyball Bundesliga", base: "feuilles de match (Data Project)" };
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
      if (solo != null || assist != null) o.blk = (solo || 0) + (assist || 0) / 2;
      o.dig = cat("defense", "Digs"); o.ast = cat("passes", "Assists");
      var pps = cat("points", "Per Set");
      if (pps != null && o.s) o.pts = Math.round(pps * o.s * 10) / 10;
      else if (o.attWin != null && o.ace != null && o.blk != null) o.pts = o.attWin + o.ace + o.blk;
    }
    l._sn = o; return o;
  }
  RC.statsLnv = statsLnv;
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
  RC.saisonsLnv = saisonsLnv;
  function saisonAvant(l) { var s = saisonsLnv(l)[0]; return s ? s.stats || s : null; }
  var MESURES_LNV = {
    fin: function (o) { return o.att >= 15 && o.attWin != null ? o.attWin / o.att : null; },
    eff: function (o) { return o.att >= 15 && o.attWin != null ? (o.attWin - (o.attErr || 0) - (o.attBlk || 0)) / o.att : null; },
    vol: function (o) { return o.s >= 3 && o.attWin != null ? o.attWin / o.s : null; },
    antiBlk: function (o) { return o.att >= 15 && o.attBlk != null && o.source !== "vbl" && o.source !== "ncaa" ? -o.attBlk / o.att : null; },
    disc: function (o) { return o.att >= 15 && o.attErr != null ? -o.attErr / o.att : null; },
    agr: function (o) { return o.s >= 3 && o.ace != null ? o.ace / o.s : null; },
    reg: function (o) { return o.srv >= 15 && o.srvErr != null ? -o.srvErr / o.srv : null; },
    rend: function (o) { return o.srv >= 15 && o.ace != null && o.srvErr != null ? (o.ace - o.srvErr) / o.srv : null; },
    press: function (o) { return o.s >= 3 && o.bp != null ? o.bp / o.s : null; },
    qual: function (o) {
      if (!(o.rec >= 15)) return null;
      if (o.recPos != null) return o.recPos / o.rec;
      if (o.recEff != null) return o.recEff;
      if (o.recPerf != null) return (o.recPerf - (o.recErr || 0) - (o.recNeg || 0) / 2) / o.rec;
      return null;
    },
    prec: function (o) { return o.rec >= 15 && o.recPerf != null ? o.recPerf / o.rec : null; },
    sur: function (o) { return o.rec >= 15 && o.recErr != null ? -o.recErr / o.rec : null; },
    charge: function (o) { return o.s >= 3 && o.rec != null ? o.rec / o.s : null; },
    const: function (o) { return o.rec >= 15 && o.recNeg != null ? -o.recNeg / o.rec : null; },
    blk: function (o) { return o.s >= 3 && o.blk != null ? o.blk / o.s : null; },
    lecture: function (o) { return o.s >= 3 && o.blkTouch != null ? o.blkTouch / o.s : null; },
    taille: function (o, l) { var t = +((l.detail || {}).taille || 0); return t > 150 && t < 240 ? t : null; },
    dig: function (o) { return o.s >= 3 && o.dig != null ? o.dig / o.s : null; },
    ast: function (o) { return o.s >= 3 && o.ast != null ? o.ast / o.s : null; },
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
  var CAPACITES = RC.CAPACITES = {
    fin: ["Finition", "Part d'attaques gagnantes"], eff: ["Efficacité", "(points − fautes − contrées) / attaques"], vol: ["Volume offensif", "Points d'attaque par set"],
    antiBlk: ["Jeu face au contre", "Se fait peu contrer"], disc: ["Discipline", "Peu de fautes d'attaque"],
    agr: ["Agressivité", "Aces par set"], reg: ["Régularité", "Peu de fautes de service"], rend: ["Rendement", "(aces − fautes) / services"], press: ["Pression", "Points marqués sur son service, par set"],
    qual: ["Qualité", "Réceptions positives"], prec: ["Précision", "Réceptions parfaites"], sur: ["Sûreté", "Peu d'aces encaissés"], charge: ["Charge", "Réceptions par set"], const: ["Constance", "Peu de réceptions négatives"],
    blk: ["Contre", "Points de contre par set"], lecture: ["Lecture", "Ballons touchés au contre, par set"], taille: ["Taille", "En centimètres"],
    dig: ["Défense", "Défenses par set"], ast: ["Distribution", "Passes décisives par set"], deux: ["Deuxième main", "Efficacité de ses attaques"],
    tdj: ["Temps de jeu", "Sets par match"], dispo: ["Disponibilité", "Matchs joués"], decisif: ["Décisif", "Points par set"], fiab: ["Fiabilité", "Points moins fautes, par set"],
    exp: ["Expérience", "Saisons passées connues"], prog: ["Progression", "Comparé à sa saison précédente"],
    qpasse: ["Qualité de passe", "Précision et régularité de la passe", 1], vision: ["Vision du jeu", "Lecture du bloc adverse, choix de l'attaquant", 1],
    rapid: ["Rapidité de passe", "Vitesse du ballon, jeu rapide avec les centraux", 1], suspension: ["Jeu en suspension", "Passe et feinte en l'air", 1],
    choix: ["Choix sous pression", "Décisions en fin de set et sur balle difficile", 1],
    technique: ["Technique", "Geste, coordination", 1], detente: ["Détente", "Hauteur de saut", 1], vitesse: ["Vitesse", "Déplacements, réactivité", 1],
    mental: ["Mental", "Gestion de la pression, constance", 1], leadership: ["Leadership", "Communication, influence sur le groupe", 1]
  };
  MESURES_LNV.deux = MESURES_LNV.eff;
  var MAIN_COMMUN = RC.MAIN_COMMUN = ["technique", "detente", "vitesse", "mental", "leadership"];
  var MAIN_PASSEUR = ["qpasse", "vision", "rapid", "suspension", "choix"];
  var F = function (cle, nom, aide, m, p, main) { return { cle: cle, nom: nom, aide: aide, m: m, p: p, main: main || [] }; };
  var F_ATT = function (p) { return F("att", "Attaque", "Finition, efficacité, volume, jeu face au contre, discipline", [["fin", 0.3], ["eff", 0.4], ["vol", 0.2], ["antiBlk", 0.05], ["disc", 0.05]], p); };
  var F_SER = function (p) { return F("ser", "Service", "Agressivité, régularité, rendement, pression", [["agr", 0.45], ["reg", 0.25], ["rend", 0.2], ["press", 0.1]], p); };
  var F_REC = function (p) { return F("rec", "Réception", "Qualité, précision, sûreté, charge, constance", [["qual", 0.4], ["prec", 0.2], ["sur", 0.25], ["charge", 0.1], ["const", 0.05]], p); };
  var F_CON = function (p) { return F("con", "Contre", "Points de contre, lecture, taille", [["blk", 0.75], ["lecture", 0.2], ["taille", 0.05]], p); };
  var F_DEF = function (p) { return F("def", "Défense", "Défenses par set (publié en Pologne et aux États-Unis)", [["dig", 1]], p); };
  var F_PRO = function (p, sansPoints) { return F("pro", "Profil", "Temps de jeu, disponibilité, " + (sansPoints ? "" : "décisif, fiabilité, ") + "expérience, progression",
    (sansPoints ? [["tdj", 0.45], ["dispo", 0.25]] : [["tdj", 0.3], ["dispo", 0.15], ["decisif", 0.25], ["fiab", 0.1]]).concat([["exp", 0.1], ["prog", 0.1]]), p, MAIN_COMMUN); };
  var PROFILS_LNV = RC.PROFILS = {
    libero: [F("rec", "Réception", "Qualité et précision de la réception", [["qual", 0.65], ["prec", 0.35]], 0.3),
      F("sur", "Sûreté", "Peu d'aces encaissés, peu de réceptions négatives", [["sur", 0.8], ["const", 0.2]], 0.2),
      F("charge", "Charge", "Réceptions par set : la part du terrain qu'il couvre", [["charge", 1]], 0.1),
      F_DEF(0.2), F("rel", "Relance", "Passes décisives par set (Pologne, États-Unis)", [["ast", 1]], 0.05), F_PRO(0.15, true)],
    passeur: [F("pas", "Passe", "Distribution, deuxième main, et les qualités notées à la main", [["ast", 0.8], ["deux", 0.2]], 0.35, MAIN_PASSEUR),
      F_SER(0.2), F_CON(0.15), F_DEF(0.1), F_ATT(0.05), F_PRO(0.15)],
    central: [F_ATT(0.3), F_CON(0.35), F_SER(0.15), F_DEF(0.05), F_PRO(0.15)],
    pointu: [F_ATT(0.4), F_SER(0.2), F_CON(0.15), F_DEF(0.05), F_PRO(0.2)],
    "receptionneur-attaquant": [F_ATT(0.28), F_REC(0.27), F_SER(0.15), F_CON(0.08), F_DEF(0.07), F_PRO(0.15)],
    attaquant: [F_ATT(0.4), F_SER(0.2), F_CON(0.15), F_DEF(0.1), F_PRO(0.15)]
  };
  function profilIdLnv(l) { return l.poste === "Attaquant" ? "attaquant" : posteIdLnv(l.poste) || "attaquant"; }
  RC.profilIdLnv = profilIdLnv;
  var axesLnv = RC.axesLnv = function (l) { return PROFILS_LNV[profilIdLnv(l)]; };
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
  RC.profiler = function (joueurs) {
    var groupes = {};
    joueurs.forEach(function (l) {
      l._sn = null; statsLnv(l);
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
        var brut = new Map();
        g.forEach(function (l) {
          var t = 0, p = 0; ax.m.forEach(function (x) { var r = rangMesure[x[0]].get(l); if (r != null) { t += r * x[1]; p += x[1]; } });
          if (p >= 0.3) brut.set(l, t / p);
        });
        var r = rangsLnv(g, function (l) { return brut.has(l) ? brut.get(l) : null; });
        g.forEach(function (l) { if (r.has(l)) { l.notes[ax.cle] = Math.round(50 + 45 * r.get(l)); scores.get(l)[ax.cle] = r.get(l); } else l.notes[ax.cle] = null; });
      });
      var gen = rangsLnv(g, function (l) {
        var sc = scores.get(l), t = 0, p = 0, gestes = 0, peu = /^(ncaa|vbl)$/.test(l._sn.source);
        axes.forEach(function (ax) { if (sc[ax.cle] != null) { t += sc[ax.cle] * ax.p; p += ax.p; if (ax.cle !== "pro") gestes++; } });
        return (gestes >= 2 || (peu && gestes >= 1)) && p ? t / p : null;
      });
      g.forEach(function (l) { if (gen.has(l)) l.notes.gen = Math.round(50 + 45 * gen.get(l)); });
      g.forEach(function (l) { if (RC.statsNonPubliees(l)) { l.notes = { gen: null }; axes.forEach(function (ax) { l.notes[ax.cle] = null; }); l.capa = {}; } });
    });
    // Rang dans sa ligue, au poste
    var parGroupe = {};
    joueurs.filter(function (l) { return l.notes && l.notes.gen; }).forEach(function (l) { var k = (l.ligue || "") + "|" + profilIdLnv(l); (parGroupe[k] = parGroupe[k] || []).push(l); });
    Object.keys(parGroupe).forEach(function (k) {
      parGroupe[k].sort(function (x, y) { return y.notes.gen - x.notes.gen; }).forEach(function (l, i, t) { l.rang = i > 0 && t[i - 1].notes.gen === l.notes.gen ? t[i - 1].rang : i + 1; l.rangSur = t.length; });
    });
  };
  RC.chiffres = function (l) {
    var o = statsLnv(l), pc = function (a, b) { return a != null && b ? Math.round(a / b * 100) : null; };
    return { m: o.m, s: o.s || 0, pts: o.pts, pps: o.s && o.pts != null ? Math.round(o.pts / o.s * 10) / 10 : null,
      att: o.att >= 5 ? pc(o.attWin, o.att) : null, rec: o.rec >= 5 ? pc(o.recPos, o.rec) : null, ace: o.ace, blk: o.blk, dig: o.dig, ast: o.ast,
      note: (l && l.notes && l.notes.gen) || null };
  };
  var noteCapacite = RC.noteCapacite = function (l, cle, suivi) {
    var c = CAPACITES[cle]; if (!c) return null;
    var m = suivi && suivi.donnees && suivi.donnees.capacites;
    if (m && m[cle] != null && m[cle] !== "") return +m[cle];
    var rc = l.recherche && l.recherche.capacites;
    if (rc && rc[cle] != null) return +rc[cle];
    if (c[2]) return null;
    return l.capa && l.capa[cle] != null ? l.capa[cle] : null;
  };
  RC.notesAvecSuivi = function (l, suivi) {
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
  };
  var ESTIMATIONS = {
    technique: ["eff", "disc", "qual", "reg", "ast"], detente: ["taille", "blk", "vol", "agr"], vitesse: ["dig", "charge", "lecture"],
    mental: ["fiab", "decisif", "sur", "tdj"], leadership: ["exp", "tdj", "dispo"],
    qpasse: ["ast", "fiab"], vision: ["ast", "deux"], rapid: ["ast", "blk"], suspension: ["deux", "blk", "agr"], choix: ["fiab", "ast", "tdj"]
  };
  RC.estimeCapacite = function (l, cle) {
    var src = (ESTIMATIONS[cle] || []).filter(function (k) { return l.capa && l.capa[k] != null; });
    if (src.length < 2) return null;
    return { v: Math.round(src.reduce(function (s, k) { return s + l.capa[k]; }, 0) / src.length), de: src.map(function (k) { return CAPACITES[k][0].toLowerCase(); }) };
  };

  // Nationalité et drapeau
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
  var paysDe = RC.paysDe = function (v) {
    if (!v) return null;
    var t = String(v).trim(), brut = t.split(/\s*[\/,;+]\s*|\s+et\s+/)[0];
    var code = brut.toUpperCase();
    if (!PAYS_ISO2[code]) {
      var mot = sansAccent(brut).replace(/[^a-z]/g, "").replace(/(e|es|s)$/, "").replace(/(ienn|ienne)$/, "ien");
      code = NATIONALITES[mot] || NATIONALITES[mot.replace(/e$/, "")] || null;
      if (!code) for (var k in PAYS_ISO2) { var x = PAYS_ISO2[k].split("|"); if (x[1] && sansAccent(x[1]) === sansAccent(brut)) { code = k; break; } }
    }
    var p = code && PAYS_ISO2[code] ? PAYS_ISO2[code].split("|") : null;
    return p ? { iso2: p[0], nom: p[1], code: code, texte: t } : { iso2: null, nom: t, code: null, texte: t };
  };
  // Un pays = une seule entrée dans les filtres (8 décembre 2026, comme le cockpit) : GER et DEU, NED et NLD… même clé.
  var ISO2_CONNUS = Object.keys(PAYS_ISO2).reduce(function (o, k) { o[PAYS_ISO2[k].split("|")[0]] = 1; return o; }, {});
  var natCle = RC.natCle = function (v) { if (/^[A-Z]{2}$/.test(v || "") && ISO2_CONNUS[v]) return v; var p = paysDe(v); return p ? (p.iso2 || sansAccent(p.nom)) : ""; };
  var nomNat = RC.nomNat = function (cle) { for (var k in PAYS_ISO2) { var x = PAYS_ISO2[k].split("|"); if (x[0] === cle) return x[1]; } return cle; };
  RC.codesNat = function (cle) { var l = Object.keys(PAYS_ISO2).filter(function (k) { return PAYS_ISO2[k].split("|")[0] === cle; }); return l.length ? l : [cle]; };
  // Options [clé, libellé] sans doublon ({ valeur brute: nombre } ; avecNombre : tri par nombre et « (n) »).
  RC.optionsNats = function (comptes, avecNombre) {
    var g = {};
    Object.keys(comptes).forEach(function (v) { var c = natCle(v); if (!c) return; var p = paysDe(v); if (!g[c]) g[c] = { n: 0, nom: p.iso2 ? nomNat(c) : p.nom, v: v }; g[c].n += comptes[v] || 0; });
    return Object.keys(g).sort(function (x, y) { return avecNombre ? (g[y].n - g[x].n || g[x].nom.localeCompare(g[y].nom)) : g[x].nom.localeCompare(g[y].nom); })
      .map(function (c) { var d = RC.drapeau(g[c].v); return [c, (d ? d + " " : "") + g[c].nom + (avecNombre ? " (" + g[c].n + ")" : "")]; });
  };
  RC.drapeau = function (v) {
    var p = paysDe(v);
    if (!p || !p.iso2 || !/^[A-Z]{2}$/.test(p.iso2)) return "";
    return String.fromCodePoint(0x1F1E6 + p.iso2.charCodeAt(0) - 65, 0x1F1E6 + p.iso2.charCodeAt(1) - 65);
  };
})();
