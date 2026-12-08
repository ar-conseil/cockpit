/* Application Recrutement de Harnes Volley-Ball (7 décembre 2026).
   Une application à part du cockpit, pour la cellule recrutement : joueurs suivis, championnats, fiches, comparaison.
   Mêmes données que la rubrique Recrutement du cockpit (tables joueurs, ligue_joueurs, ligue_clubs, capacites_recherche,
   volley_carrieres). Les droits sont dans la base : un invité « recrutement » ne voit que le recrutement (voit_recrutement()). */
(function () {
  "use strict";
  var CFG = window.COCKPIT_CONFIG || {};
  var RC = window.RC;
  var db = null;
  var ACTIVITE = "harnes-volley";
  var S = { moi: null, membres: [], joueurs: [], ligue: null, chargement: true, erreur: null, route: [], filtres: {}, nbVus: 60 };
  var $ = function (id) { return document.getElementById(id); };
  var page = $("page");
  var fmt = new Intl.NumberFormat("fr-FR");

  // ---------- Outils ----------
  function el(tag, at, enfants) {
    var e = document.createElement(tag);
    Object.keys(at || {}).forEach(function (k) {
      var v = at[k]; if (v == null || v === false) return;
      if (k === "text") e.textContent = v;
      else if (k === "class") e.className = v;
      else if (k.indexOf("on") === 0 && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (k === "html") e.innerHTML = v;
      else e.setAttribute(k, v === true ? "" : v);
    });
    (enfants || []).forEach(function (c) { if (c == null || c === false) return; e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); });
    return e;
  }
  var NS = "http://www.w3.org/2000/svg";
  function svg(tag, at) { var e = document.createElementNS(NS, tag); Object.keys(at || {}).forEach(function (k) { e.setAttribute(k, at[k]); }); return e; }
  function toast(t) {
    var b = $("toast"); b.textContent = t; b.hidden = false; b.classList.remove("sort");
    clearTimeout(toast.m); toast.m = setTimeout(function () { b.classList.add("sort"); setTimeout(function () { b.hidden = true; }, 300); }, 2600);
  }
  function verifier(r) { if (r && r.error) { toast("Erreur : " + r.error.message); throw r.error; } return r; }
  function lireJour(s) { var p = String(s).split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function isoJour(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function quand(d) {
    var auj = new Date(); auj.setHours(0, 0, 0, 0); var x = new Date(d); x.setHours(0, 0, 0, 0);
    var n = Math.round((x - auj) / 864e5);
    if (n === 0) return "aujourd'hui"; if (n === 1) return "demain"; if (n === -1) return "hier";
    if (n > 1 && n < 7) return "dans " + n + " jours"; if (n < -1 && n > -7) return "il y a " + (-n) + " jours";
    return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: x.getFullYear() !== auj.getFullYear() ? "numeric" : undefined });
  }
  function euros(v) { return v || v === 0 ? fmt.format(Math.round(+v)) + " €" : "—"; }
  function lienSur(url) { url = String(url || "").trim(); return /^https?:\/\//i.test(url) ? url : /^www\./i.test(url) ? "https://" + url : null; }
  function lienTel(t) { var n = String(t || "").replace(/[^\d+]/g, ""); return n.length >= 6 ? "tel:" + n : null; }
  function initiales(p, n) { return ((p || "").charAt(0) + (n || "").charAt(0)).toUpperCase() || "?"; }
  function saisonCourante() { var d = new Date(), a = d.getFullYear(); return d.getMonth() >= 6 ? a + "-" + (a + 1) : (a - 1) + "-" + a; }
  function saisonVisee() { var d = new Date(), a = d.getFullYear() + (d.getMonth() >= 6 ? 1 : 0); return a + "-" + (a + 1); }
  function nomMembre(id) { var m = S.membres.filter(function (x) { return x.user_id === id; })[0]; return m ? (m.nom || "Membre") : null; }
  function aller(h) { if (location.hash === h) router(); else location.hash = h; }

  // ---------- Joueurs suivis <-> championnats ----------
  function nomJoueur(j) { return [j.prenom, j.nom].filter(Boolean).join(" ") || "Sans nom"; }
  function statutDe(j) { return RC.STATUTS.filter(function (s) { return s.id === j.statut; })[0] || RC.STATUTS[0]; }
  function actif(j) { return j.statut !== "signe" && j.statut !== "ecarte"; }
  function ageJoueur(j) {
    var d = j.donnees || {};
    if (d.naissance) { var n = lireJour(d.naissance), a = new Date(), age = a.getFullYear() - n.getFullYear(); if (a.getMonth() < n.getMonth() || (a.getMonth() === n.getMonth() && a.getDate() < n.getDate())) age--; return age; }
    if (d.age) return +d.age;
    var l = lnvDe(j); return l ? RC.ageLnv(l) : null;
  }
  var parCle = {};
  function lnvDe(j) {
    if (!S.ligue) return null;
    var lien = (j.donnees || {}).lnv;
    if (lien) return parCle[lien.equipe + "-" + lien.numero] || null;
    var nom = RC.sansAccent(j.nom), prenom = RC.sansAccent(j.prenom).split(" ")[0];
    if (!nom) return null;
    var memes = S.ligue.filter(function (l) { return RC.sansAccent(l.nom) === nom; });
    var exact = memes.filter(function (l) { return RC.sansAccent(l.prenom).split(" ").indexOf(prenom) >= 0 || RC.sansAccent(l.prenom).indexOf(prenom) >= 0; });
    return exact.length === 1 ? exact[0] : memes.length === 1 ? memes[0] : null;
  }
  function suiviDe(l) {
    var k = RC.cle(l);
    return S.joueurs.filter(function (j) { var x = lnvDe(j); return x && RC.cle(x) === k; })[0] || null;
  }
  // Note de la fiche partout (7 décembre 2026, demande d'Antonin : cockpit et application identiques) : la note générale
  // tient compte des qualités notées (recherche, fiche de suivi), comme sur la fiche ; listes, tris, filtres et rangs aussi.
  // Mémoire : la clé (suivis et leurs notes) n'est recalculée qu'une fois par passage ; les notes sont gardées tant qu'elle ne change pas
  var cacheSuivis = { cle: "", par: {} }, memoNotes = new Map(), cleVerifiee = false;
  function verifierCle() {
    if (cleVerifiee) return;
    cleVerifiee = true; Promise.resolve().then(function () { cleVerifiee = false; });
    var cle = S.joueurs.map(function (j) { return j.id + ":" + JSON.stringify(j.donnees && j.donnees.capacites || {}) + JSON.stringify(j.donnees && j.donnees.lnv || {}); }).join(",")
      + "|" + (S.ligue ? S.ligue.length : 0) + "|" + (S.versionRech || 0);
    if (cacheSuivis.cle !== cle || cacheSuivis.de !== S.ligue) {
      cacheSuivis = { cle: cle, de: S.ligue, par: {} }; memoNotes = new Map();
      S.joueurs.forEach(function (j) { var x = lnvDe(j); if (x) cacheSuivis.par[RC.cle(x)] = j; });
    }
  }
  function suiviDeVite(l) { verifierCle(); return cacheSuivis.par[RC.cle(l)] || null; }
  function noteFiche(l) {
    if (!l || !RC.aJoue(l)) return null;
    verifierCle();
    if (memoNotes.has(l)) return memoNotes.get(l);
    var lv = RC.notesAvecSuivi(l, cacheSuivis.par[RC.cle(l)] || null), n = lv && lv.notes && lv.notes.gen ? lv.notes.gen : null;
    memoNotes.set(l, n); return n;
  }
  // Rang au poste dans sa ligue, d'après la note de la fiche
  var rangs = { cle: "", par: new Map() };
  function rangDe(l) {
    if (!S.ligue) return null;
    verifierCle();
    var cle = cacheSuivis.cle;
    if (rangs.cle !== cle || rangs.de !== S.ligue) {
      rangs = { cle: cle, de: S.ligue, par: new Map() };
      var g = {};
      S.ligue.forEach(function (x) { var n = noteFiche(x); if (n) { var k = (x.ligue || "") + "|" + RC.profilIdLnv(x); (g[k] = g[k] || []).push([x, n]); } });
      Object.keys(g).forEach(function (k) { g[k].sort(function (a, b) { return b[1] - a[1]; }).forEach(function (e, i, t) { rangs.par.set(e[0], { r: i > 0 && t[i - 1][1] === e[1] ? rangs.par.get(t[i - 1][0]).r : i + 1, sur: t.length }); }); });
    }
    return rangs.par.get(l) || null;
  }
  function photoJ(j) { var d = j.donnees || {}, l = lnvDe(j); return d.photo || (l && l.photo) || null; }
  // Poste d'un joueur suivi : celui de sa fiche, sinon celui de son championnat (7 décembre 2026)
  function posteJ(j) { var l; return RC.posteParId(j.poste) || ((l = lnvDe(j)) ? posteL(l) : null); }
  function posteL(l) { return RC.posteParId(RC.posteIdLnv(l.poste)); }

  // ---------- Petits éléments ----------
  function drapeau(v, avecNom) {
    var p = RC.paysDe(v); if (!p) return null;
    var f = RC.drapeau(v);
    return el("span", { class: "nat", title: p.nom }, [f ? el("span", { class: "nat-drapeau", text: f }) : null, avecNom ? el("span", { text: p.nom }) : null]);
  }
  function pucePoste(p, court) { return p ? el("span", { class: "poste", style: "--p:" + p.c, text: court ? p.court : p.nom }) : el("span", { class: "poste vide", text: "Poste ?" }); }
  function puceStatut(j) { return el("span", { class: "statut st-" + statutDe(j).id, text: statutDe(j).nom }); }
  function noteAnneau(v, petit, titre) {
    var cls = v == null ? "vide" : v >= 85 ? "elite" : v >= 75 ? "fort" : v >= 65 ? "bon" : "moyen";
    return el("span", { class: "anneau " + cls + (petit ? " petit" : ""), title: titre || "Note générale de 50 à 95, parmi les joueurs du même poste de sa ligue", style: "--v:" + (v == null ? 0 : Math.max(0, (v - 45) / 50)) }, [el("b", { text: v == null ? "—" : String(v) })]);
  }
  function etoiles(n, cliquable, surChoix) {
    n = +n || 0;
    return el("span", { class: "etoiles" + (cliquable ? " cliquables" : ""), "aria-label": n ? "Note " + n + " sur 5" : "Pas noté" }, [1, 2, 3, 4, 5].map(function (i) {
      return el(cliquable ? "button" : "i", { type: cliquable ? "button" : null, class: i <= n ? "pleine" : "", text: "★", "aria-label": cliquable ? i + " sur 5" : null,
        onclick: cliquable ? function () { surChoix(n === i ? 0 : i); } : null });
    }));
  }
  function avatar(src, init, p, cls) {
    return src ? el("img", { class: "avatar " + (cls || ""), src: src, alt: "", loading: "lazy", referrerpolicy: "no-referrer", style: "--p:" + (p ? p.c : "#6b6b75"),
      onerror: function () { this.replaceWith(el("span", { class: "avatar vide " + (cls || ""), style: "--p:" + (p ? p.c : "#6b6b75"), text: init })); } })
      : el("span", { class: "avatar vide " + (cls || ""), style: "--p:" + (p ? p.c : "#6b6b75"), text: init });
  }
  function logoClub(l) { var u = RC.logoEquipe(l); return u ? el("img", { class: "logo-club", src: u, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: function () { this.remove(); } }) : null; }

  // ---------- Chargement ----------
  function chargerJoueurs() {
    return db.from("joueurs").select("*").eq("activite_id", ACTIVITE).order("nom").then(function (r) {
      if (r.error) throw r.error; S.joueurs = r.data || [];
    });
  }
  function toutesLesPages(table, filtre, colonnes) {
    var lignes = [];
    var lire = function (n) {
      var q = db.from(table).select(colonnes || "*"); if (filtre) q = filtre(q);
      return q.range(n * 1000, n * 1000 + 999).then(function (r) {
        if (r.error) throw r.error; lignes = lignes.concat(r.data || []);
        return (r.data || []).length === 1000 ? lire(n + 1) : lignes;
      });
    };
    return lire(0);
  }
  function chargerLigue() {
    return Promise.all([
      // Sans qualites ni saisons_detail (lourdes) : la fiche les lit à part (chargerQualites)
      toutesLesPages("ligue_joueurs", function (q) { return q.eq("actif", true).order("id"); }, "id, id_club, club, ligue, numero, prenom, nom, poste, annee, nationalite, photo, stats, detail, notes, maj_le, vu_le, actif"),
      db.from("ligue_clubs").select("*"),
      toutesLesPages("capacites_recherche", function (q) { return q.order("joueur_id"); }).catch(function () { return []; })
    ]).then(function (r) {
      if (r[1].error) throw r[1].error;
      RC.base.equipes = {};
      (r[1].data || []).forEach(function (e) { RC.base.equipes[e.id_lnv] = { id: e.id_lnv, nom: e.nom, nom_court: e.nom_court, ligue: e.ligue, logo: e.logo }; });
      var rech = {}; r[2].forEach(function (x) { rech[x.joueur_id] = x; });
      S.rech = rech;   // aussi les fiches « monde:<id> » de la base mondiale
      var vus = {}, liste = [];
      r[0].forEach(function (x) {
        var l = { id: x.id, equipe: x.id_club, numero: x.numero, prenom: x.prenom, nom: x.nom, poste: x.poste, annee: x.annee, nationalite: x.nationalite,
          stats: x.stats || {}, detail: x.detail || null, ligue: x.ligue, club: x.club, maj_le: x.maj_le, photoAppli: x.photo || null, recherche: rech[x.id] || null,
          notesAppli: x.notes || null };   // notes de l'appli du club (6 axes), gardées : RC.profiler recalcule l.notes par poste
        var rc = l.recherche;
        corriger(l);
        l.photo = rc && rc.photo && (rc.photo_credit === "ajoutée à la main dans le cockpit" || !l.photoAppli) ? rc.photo : l.photoAppli;
        // Même joueur dans deux clubs (prêt, deux poules) : une seule ligne, celle où il a le plus joué
        var k = l.annee ? RC.sansAccent(l.prenom) + "|" + RC.sansAccent(l.nom) + "|" + l.annee : null;
        if (k && vus[k]) { var a = vus[k]; if ((+(l.stats.s) || 0) > (+(a.stats.s) || 0)) { liste[liste.indexOf(a)] = l; vus[k] = l; } return; }
        if (k) vus[k] = l; liste.push(l);
      });
      RC.profiler(liste);
      S.ligue = liste; RC.base.joueurs = liste;
      parCle = {}; liste.forEach(function (l) { parCle[RC.cle(l)] = l; });
    });
  }
  // Corrections à la main (capacites_recherche.corrections, comme dans le cockpit) posées par-dessus l'appli du club
  function corriger(l) {
    var c = (l.recherche && l.recherche.corrections) || {};
    if (!l._orig) l._orig = { prenom: l.prenom, nom: l.nom, poste: l.poste, nationalite: l.nationalite, annee: l.annee, taille: (l.detail || {}).taille };
    ["prenom", "nom", "nationalite"].forEach(function (k) { l[k] = c[k] ? c[k] : l._orig[k]; });
    l.annee = c.annee ? +c.annee : l._orig.annee;
    var po = c.poste ? (RC.POSTES.filter(function (p) { return p.id === c.poste; })[0] || {}).nom : null;
    l.poste = po || l._orig.poste;
    if (c.taille) l.detail = Object.assign({}, l.detail, { taille: +c.taille });
    l.clubCorrige = c.club || null;   // club corrigé à la main (comme le cockpit)
  }
  var parcours = {};
  function chargerParcours(l) {
    if (!l || !l.id || (l.id in parcours)) return;
    parcours[l.id] = null;
    db.from("volley_identites").select("personne_id").eq("source", "appli-club").eq("ref", String(l.id)).limit(1).then(function (r) {
      var pid = r.data && r.data[0] && r.data[0].personne_id;
      if (!pid) return [];
      return db.from("volley_carrieres").select("*").eq("personne_id", pid).then(function (r2) { return r2.data || []; });
    }).then(function (x) { parcours[l.id] = x || []; }, function () { parcours[l.id] = []; }).then(function () { if (!enSaisie()) router(); });
  }
  function enSaisie() { var a = document.activeElement; return !!(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.closest("form")); }

  // ---------- Routeur ----------
  function router() {
    var h = (location.hash || "#/").replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
    S.route = h;
    var vue = h[0] || "accueil";
    var vueNav = S.club ? (/^(recrutement|suivis|championnats|comparer|j|l)$/.test(vue) ? "recrutement" : vue === "p" ? "partenaires" : vue) : vue;
    document.querySelectorAll("[data-vue]").forEach(function (a) { a.classList.toggle("actif", a.dataset.vue === vueNav || (vueNav === "j" && a.dataset.vue === "suivis") || (vueNav === "l" && a.dataset.vue === "championnats") || (vueNav === "m" && a.dataset.vue === "monde")); });
    var y = window.scrollY, meme = router.derniere === location.hash;
    // Le contenu est construit au moment de l'affichage : une transition de vue en attente ne remet jamais un ancien état
    var construire = function () {
      h = (location.hash || "#/").replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent); S.route = h; vue = h[0] || "accueil";
      if (S.erreur) return vueErreur();
      if (S.club) { var vc = S.club.vue(h); if (vc) return vc; }
      if (vue === "recrutement") return avecSousNav(vueAccueil());
      if (vue === "suivis") return avecSousNav(vueSuivis());
      if (vue === "championnats") return avecSousNav(vueChampionnats());
      if (vue === "comparer") return avecSousNav(vueComparer(h[1], h[2]));
      if (vue === "monde") return avecSousNav(vueMonde());
      if (vue === "m") return vueFicheMonde(h[1]);
      if (vue === "j") return vueFicheSuivi(h[1]);
      if (vue === "l") return vueFicheLigue(h[1]);
      return vueAccueil();
    };
    var faire = function () { router.enCours = null; page.replaceChildren(construire()); window.scrollTo(0, meme ? y : 0); };
    if (router.enCours) return;   // une transition va afficher l'état le plus récent
    if (!meme && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) router.enCours = document.startViewTransition(faire); else faire();
    router.derniere = location.hash;
  }
  function vueErreur() {
    return el("section", { class: "vide-page" }, [el("h2", { text: "Accès au recrutement indisponible" }), el("p", { text: S.erreur }),
      el("button", { type: "button", class: "btn-secondaire", text: "Se déconnecter", onclick: function () { db.auth.signOut(); } })]);
  }
  // Espace club : le recrutement a ses propres sous-onglets sous la barre du haut
  function avecSousNav(contenu) {
    if (!S.club) return contenu;
    var v = S.route[0] || "", act = v === "j" ? "suivis" : v === "l" ? "championnats" : v;
    var nav = el("nav", { class: "sous-onglets", "aria-label": "Recrutement" }, [["#/recrutement", "recrutement", "Vue d'ensemble"], ["#/suivis", "suivis", "Joueurs suivis"], ["#/championnats", "championnats", "Championnats"], ["#/comparer", "comparer", "Comparer"]].map(function (x) {
      return el("a", { href: x[0], class: x[1] === act ? "actif" : "", text: x[2] });
    }));
    if (v === "j" || v === "l") { var c = contenu.querySelector(".fiche-corps"); if (c) c.insertBefore(nav, c.firstChild); return contenu; }
    return el("div", {}, [nav, contenu]);
  }
  function chargementBloc(t) { return el("div", { class: "chargement" }, [el("span", { class: "rond" }), el("span", { text: t || "Chargement des championnats…" })]); }

  // ---------- Accueil ----------
  function vueAccueil() {
    var suivis = S.joueurs.filter(actif), signes = S.joueurs.filter(function (j) { return j.statut === "signe"; });
    var chauds = S.joueurs.filter(function (j) { return j.statut === "negociation" || j.statut === "offre"; });
    var actions = S.joueurs.filter(function (j) { return actif(j) && (j.prochaine_action || j.prochaine_action_le); })
      .sort(function (a, b) { return String(a.prochaine_action_le || "9999").localeCompare(String(b.prochaine_action_le || "9999")); }).slice(0, 6);
    var hero = el("section", { class: "hero" }, [
      el("div", { class: "hero-texte" }, [
        el("p", { class: "surtitre", text: "Saison " + saisonVisee() }),
        el("h1", {}, ["Construire l'équipe", el("br"), el("em", { text: "de demain." })]),
        el("p", { class: "hero-sous", text: S.ligue ? fmt.format(S.ligue.length) + " joueurs analysés dans " + Object.keys(S.ligue.reduce(function (o, l) { o[l.ligue] = 1; return o; }, {})).length + " championnats, notés poste par poste sur leurs statistiques de la saison." : "Chargement des championnats…" })
      ]),
      el("div", { class: "hero-chiffres" }, [
        chiffre(suivis.length, "joueurs suivis", "#/suivis"),
        chiffre(chauds.length, "en négociation", "#/suivis/chauds"),
        chiffre(signes.length, signes.length > 1 ? "signés" : "signé", "#/suivis/signe")
      ])
    ]);
    // Effectif visé : un bloc par poste
    var effectif = el("section", { class: "bloc" }, [
      el("div", { class: "bloc-tete" }, [el("h2", { text: "Effectif en construction" }), el("a", { href: "#/suivis", class: "lien-fleche", text: "Tous les joueurs suivis" })]),
      el("div", { class: "postes-grille" }, RC.POSTES.map(function (p) {
        var js = S.joueurs.filter(function (j) { return (posteJ(j) || {}).id === p.id && j.statut !== "ecarte"; })
          .sort(function (a, b) { return (b.statut === "signe") - (a.statut === "signe") || (+b.note || 0) - (+a.note || 0); });
        return el("a", { class: "poste-carte", href: "#/suivis/poste:" + p.id, style: "--p:" + p.c }, [
          el("div", { class: "poste-carte-tete" }, [el("span", { text: p.nom }), el("b", { text: String(js.length) })]),
          el("div", { class: "poste-carte-visages" }, js.slice(0, 5).map(function (j) { return avatar(photoJ(j), initiales(j.prenom, j.nom), p, "mini" + (j.statut === "signe" ? " signe" : "")); })
            .concat(js.length > 5 ? [el("span", { class: "avatar vide mini plus", text: "+" + (js.length - 5) })] : js.length ? [] : [el("span", { class: "poste-carte-vide", text: "Personne pour l'instant" })])),
          el("small", { text: js.filter(function (j) { return j.statut === "signe"; }).length + " signé · " + js.filter(actif).length + " en cours" })
        ]);
      }))
    ]);
    var blocActions = el("section", { class: "bloc demi" }, [
      el("div", { class: "bloc-tete" }, [el("h2", { text: "Prochaines actions" })]),
      actions.length ? el("ul", { class: "actions" }, actions.map(function (j) {
        var en = j.prochaine_action_le ? lireJour(j.prochaine_action_le) : null, retard = en && en < new Date(new Date().toDateString());
        return el("li", {}, [el("a", { href: "#/j/" + j.id }, [avatar(photoJ(j), initiales(j.prenom, j.nom), posteJ(j), "petit"),
          el("span", { class: "actions-txt" }, [el("b", { text: nomJoueur(j) }), el("small", { text: j.prochaine_action || "À relancer" })]),
          en ? el("em", { class: retard ? "retard" : "", text: quand(en) }) : null])]);
      })) : el("p", { class: "muet", text: "Rien de prévu. Les prochaines actions notées dans les fiches apparaissent ici." })
    ]);
    // Révélations : meilleurs joueurs de chaque poste, non suivis, 25 ans et moins
    var revel = el("section", { class: "bloc demi" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Pépites à surveiller" }), el("a", { href: "#/championnats", class: "lien-fleche", text: "Championnats" })])]);
    if (!S.ligue) revel.appendChild(chargementBloc());
    else {
      var pepites = RC.POSTES.map(function (p) {
        return S.ligue.filter(function (l) { return RC.posteIdLnv(l.poste) === p.id && RC.aJoue(l) && (RC.ageLnv(l) || 99) <= 25 && /^(A|B|DE1|IT1|IT2|PL1|PL2)$/.test(l.ligue || "") && !suiviDe(l); })
          .sort(function (a, b) { return noteFiche(b) - noteFiche(a); })[0];
      }).filter(Boolean);
      revel.appendChild(el("ul", { class: "actions" }, pepites.map(function (l) {
        return el("li", {}, [el("a", { href: "#/l/" + encodeURIComponent(l.id) }, [avatar(l.photo, initiales(l.prenom, l.nom), posteL(l), "petit"),
          el("span", { class: "actions-txt" }, [el("b", {}, [RC.nomLnv(l), " ", drapeau(l.nationalite)]), el("small", { text: [(posteL(l) || {}).nom, RC.ageLnv(l) + " ans", RC.equipeLnv(l), RC.ligueCourte(l.ligue)].filter(Boolean).join(" · ") })]),
          noteAnneau(noteFiche(l), true)])]);
      })));
    }
    return el("div", { class: "accueil" }, [hero, effectif, el("div", { class: "deux-colonnes" }, [blocActions, revel])]);
  }
  function chiffre(n, lib, href) { return el("a", { class: "chiffre", href: href }, [el("b", { text: String(n) }), el("span", { text: lib })]); }

  // ---------- Joueurs suivis ----------
  function vueSuivis() {
    var filtre = S.route[1] || "";
    var etat = /^(signe|ecarte|tous|chauds)$/.test(filtre) ? filtre : "en-cours";
    var poste = filtre.indexOf("poste:") === 0 ? filtre.slice(6) : (S.filtres.posteSuivis || "");
    var q = RC.sansAccent(S.filtres.qSuivis || "");
    var tous = S.joueurs;
    var nbs = { "en-cours": tous.filter(actif).length, chauds: tous.filter(function (j) { return j.statut === "negociation" || j.statut === "offre"; }).length,
      signe: tous.filter(function (j) { return j.statut === "signe"; }).length, ecarte: tous.filter(function (j) { return j.statut === "ecarte"; }).length, tous: tous.length };
    var liste = tous.filter(function (j) {
      if (etat === "en-cours" && !actif(j)) return false;
      if (etat === "chauds" && !(j.statut === "negociation" || j.statut === "offre")) return false;
      if ((etat === "signe" || etat === "ecarte") && j.statut !== etat) return false;
      if (poste && (posteJ(j) || {}).id !== poste) return false;
      if (q) { var d = j.donnees || {}; if (RC.sansAccent([nomJoueur(j), d.equipe, d.division, d.nationalite, (d.agent || {}).nom].join(" ")).indexOf(q) < 0) return false; }
      return true;
    });
    var ordre = ["offre", "negociation", "contacte", "observe", "repere", "signe", "ecarte"];
    // Tri choisi par un appui sur le nom d'une colonne de la vue Liste (8 décembre 2026, comme le cockpit) : du meilleur au moins bon
    var triS = S.filtres.triSuivis || "statut";
    var noteDe = function (j) { var l = lnvDe(j), lv = l ? RC.notesAvecSuivi(l, j) : null; return lv && lv.notes && lv.notes.gen ? 100 + lv.notes.gen : (+j.note || 0); };
    var parStatut = function (x, y) { return ordre.indexOf(x.statut) - ordre.indexOf(y.statut) || (+y.note || 0) - (+x.note || 0) || nomJoueur(x).localeCompare(nomJoueur(y)); };
    var clubDe = function (j) { var l = lnvDe(j); return ((j.donnees || {}).equipe || (l ? RC.equipeLnv(l) : "") || "").trim(); };
    liste.sort(function (x, y) {
      if (triS === "nom") return (x.nom || "").localeCompare(y.nom || "") || nomJoueur(x).localeCompare(nomJoueur(y));
      if (triS === "poste") { var ix = RC.POSTES.indexOf(posteJ(x)), iy = RC.POSTES.indexOf(posteJ(y)); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy) || noteDe(y) - noteDe(x); }
      if (triS === "equipe") { var ex = clubDe(x), ey = clubDe(y); return (!ex) - (!ey) || ex.localeCompare(ey); }
      if (triS === "note") return noteDe(y) - noteDe(x) || parStatut(x, y);
      if (triS === "prix") return (x.prix == null ? 1e12 : +x.prix) - (y.prix == null ? 1e12 : +y.prix) || parStatut(x, y);
      if (triS === "action") { var ax = x.prochaine_action_le || "9999", ay = y.prochaine_action_le || "9999"; return ax < ay ? -1 : ax > ay ? 1 : (!x.prochaine_action) - (!y.prochaine_action); }
      return parStatut(x, y);
    });
    var champ = el("input", { type: "search", class: "champ-recherche", placeholder: "Nom, équipe, agent…", value: S.filtres.qSuivis || "", "aria-label": "Chercher dans les joueurs suivis" });
    champ.addEventListener("input", function () { S.filtres.qSuivis = champ.value; clearTimeout(S.m); S.m = setTimeout(function () { router(); var c = page.querySelector(".champ-recherche"); if (c) { c.focus(); c.setSelectionRange(c.value.length, c.value.length); } }, 180); });
    var ajout = el("form", { class: "ajout-rapide" }, [el("input", { type: "text", name: "nom", placeholder: "Ajouter un joueur : prénom et nom", "aria-label": "Prénom et nom du nouveau joueur" }), el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
    ajout.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var mots = ajout.nom.value.trim().split(/\s+/).filter(Boolean); if (!mots.length) return;
      insererJoueur({ activite_id: ACTIVITE, prenom: mots.length > 1 ? mots[0] : null, nom: mots.length > 1 ? mots.slice(1).join(" ") : mots[0],
        poste: poste || null, statut: "repere", donnees: { source: "Ajouté dans l'application Recrutement" } }, function (r) {
        S.joueurs.push(r.data); toast("Joueur ajouté"); aller("#/j/" + r.data.id + "/modifier");
      });
    });
    var vueCartes = (S.filtres.affichage || "cartes") === "cartes";
    return el("div", { class: "suivis" }, [
      el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: "Cellule recrutement" }), el("h1", { text: "Joueurs suivis" })]), ajout]),
      el("div", { class: "filtres" }, [
        el("div", { class: "segments" }, [["en-cours", "En cours"], ["chauds", "En négociation"], ["signe", "Signés"], ["ecarte", "Écartés"], ["tous", "Tous"]].map(function (x) {
          return el("a", { href: "#/suivis/" + (x[0] === "en-cours" ? "" : x[0]), class: etat === x[0] ? "actif" : "" }, [x[1], el("em", { text: String(nbs[x[0]]) })]);
        })),
        el("div", { class: "puces" }, [["", "Tous les postes"]].concat(RC.POSTES.map(function (p) { return [p.id, p.nom, p.c]; })).map(function (x) {
          return el("button", { type: "button", class: "puce" + (poste === x[0] ? " actif" : ""), style: x[2] ? "--p:" + x[2] : null, text: x[1], onclick: function () { S.filtres.posteSuivis = x[0]; aller("#/suivis/" + (etat === "en-cours" ? "" : etat)); } });
        })),
        el("div", { class: "filtres-droite" }, [champ, el("div", { class: "bascule" }, [["cartes", "Cartes"], ["liste", "Liste"]].map(function (x) {
          return el("button", { type: "button", class: (S.filtres.affichage || "cartes") === x[0] ? "actif" : "", text: x[1], onclick: function () { S.filtres.affichage = x[0]; router(); } });
        }))])
      ]),
      liste.length ? (vueCartes ? el("div", { class: "cartes" }, liste.map(carteJoueur)) : listeSuivis(liste))
        : el("p", { class: "vide-page muet", text: "Aucun joueur pour ce filtre." })
    ]);
  }
  function carteJoueur(j) {
    var d = j.donnees || {}, p = posteJ(j), l = lnvDe(j), lv = l ? RC.notesAvecSuivi(l, j) : null, age = ageJoueur(j), ph = photoJ(j);
    return el("a", { class: "carte" + (j.statut === "ecarte" ? " ecarte" : ""), href: "#/j/" + j.id, style: "--p:" + (p ? p.c : "#6b6b75") }, [
      el("div", { class: "carte-photo" }, [ph ? el("img", { src: ph, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: function () { this.remove(); } }) : null,
        el("span", { class: "carte-init", text: initiales(j.prenom, j.nom) }),
        el("div", { class: "carte-haut" }, [pucePoste(p, true), lv && lv.notes && lv.notes.gen ? noteAnneau(lv.notes.gen, true) : null])]),
      el("div", { class: "carte-corps" }, [
        el("h3", {}, [el("span", { text: j.prenom || "" }), el("b", { text: j.nom || "" })]),
        el("p", { class: "carte-ligne" }, [drapeau(d.nationalite || (l && l.nationalite)), el("span", { text: [age ? age + " ans" : null, d.taille ? d.taille + " cm" : null].filter(Boolean).join(" · ") || "À compléter" })]),
        el("p", { class: "carte-club", text: d.equipe || (l ? RC.equipeLnv(l) : "Équipe inconnue") }),
        el("div", { class: "carte-pied" }, [puceStatut(j), j.prix ? el("span", { class: "prix", text: euros(j.prix) }) : etoiles(j.note)])
      ])
    ]);
  }
  function listeSuivis(liste) {
    var triS = S.filtres.triSuivis || "statut";
    var col = function (cle, lib, aide) {
      return el("button", { type: "button", class: "base-col tableau-col" + (triS === cle ? " actif" : ""), "aria-pressed": triS === cle ? "true" : "false",
        title: "Trier : " + aide, onclick: function () { S.filtres.triSuivis = cle; router(); } }, [lib, el("i", { "aria-hidden": "true", text: "▼" })]);
    };
    return el("div", { class: "tableau" }, [el("div", { class: "tableau-tete", role: "toolbar", "aria-label": "Trier la liste" }, [el("span"), col("nom", "Joueur", "nom, de A à Z"),
      col("poste", "Poste", "par poste"), col("equipe", "Équipe", "équipe, de A à Z"), col("note", "Note", "la meilleure note d'abord"), col("prix", "Prix / mois", "le moins cher d'abord"),
      col("action", "Prochaine action", "la plus proche d'abord"), col("statut", "Statut", "le plus avancé d'abord")]),
      el("ul", {}, liste.map(function (j) {
        var d = j.donnees || {}, l = lnvDe(j), lv = l ? RC.notesAvecSuivi(l, j) : null;
        return el("li", {}, [el("a", { href: "#/j/" + j.id }, [avatar(photoJ(j), initiales(j.prenom, j.nom), posteJ(j), "petit"),
          el("span", { class: "t-nom" }, [el("b", {}, [nomJoueur(j), " ", drapeau(d.nationalite || (l && l.nationalite))]), el("small", { text: [ageJoueur(j) ? ageJoueur(j) + " ans" : null, d.taille ? d.taille + " cm" : null].filter(Boolean).join(" · ") })]),
          el("span", {}, [pucePoste(posteJ(j), true)]), el("span", { class: "t-club", text: d.equipe || (l ? RC.equipeLnv(l) : "—") }),
          el("span", {}, [lv && lv.notes.gen ? noteAnneau(lv.notes.gen, true) : etoiles(j.note)]), el("span", { class: "mono", text: j.prix ? euros(j.prix) : "—" }),
          el("span", { class: "t-action", text: j.prochaine_action ? j.prochaine_action + (j.prochaine_action_le ? " · " + quand(lireJour(j.prochaine_action_le)) : "") : "—" }), el("span", {}, [puceStatut(j)])])]);
      }))]);
  }

  // ---------- Championnats ----------
  function vueChampionnats() {
    if (!S.ligue) return el("div", {}, [tetePage("Base de données", "Championnats"), chargementBloc()]);
    var f = S.filtres, poste = f.poste || "", ligue = f.ligue || "", nat = f.nat || "", age = f.age || "", tri = f.tri || "note", q = RC.sansAccent(f.q || "");
    var club = f.club || "", tranche = f.note || "";   // même barre que le cockpit (7 décembre 2026) : club et note en plus
    var dansLigue = function (l) { return !ligue || (ligue.indexOf("pays:") === 0 ? (RC.LIGUES[l.ligue] || [])[0] === ligue.slice(5) : l.ligue === ligue); };
    var clubs = {}; S.ligue.forEach(function (l) { if (dansLigue(l)) clubs[RC.equipeLnv(l)] = 1; });
    var codes = {}, nats = {};
    S.ligue.forEach(function (l) { codes[l.ligue] = (codes[l.ligue] || 0) + 1; if (l.nationalite) nats[l.nationalite] = (nats[l.nationalite] || 0) + 1; });
    var js = S.ligue.filter(function (l) {
      if (poste && RC.posteIdLnv(l.poste) !== poste) return false;
      if (ligue && (ligue.indexOf("pays:") === 0 ? (RC.LIGUES[l.ligue] || [])[0] !== ligue.slice(5) : l.ligue !== ligue)) return false;
      if (nat && l.nationalite !== nat) return false;
      if (age) { var a = RC.ageLnv(l); if (!a || (age === "-23" ? a > 23 : age === "24-29" ? a < 24 || a > 29 : a < 30)) return false; }
      if (q && RC.sansAccent([l.prenom, l.nom, RC.equipeLnv(l), l.nationalite].join(" ")).indexOf(q) < 0) return false;
      if (club && RC.equipeLnv(l) !== club) return false;
      if (tranche) { var g = noteFiche(l);
        if (tranche === "aucune" ? g != null : g == null || (tranche === "85" ? g < 85 : tranche === "75" ? g < 75 || g >= 85 : tranche === "65" ? g < 65 || g >= 75 : g >= 65)) return false; }
      return true;
    });
    var val = { note: function (l) { return noteFiche(l) || 0; }, points: function (l) { return RC.chiffres(l).pts || 0; }, sets: function (l) { return RC.chiffres(l).s || 0; },
      pps: function (l) { return RC.chiffres(l).pps || 0; },
      attaque: function (l) { return RC.statsLnv(l).att >= 15 ? RC.chiffres(l).att : -1; }, reception: function (l) { return RC.statsLnv(l).rec >= 15 && RC.chiffres(l).rec != null ? RC.chiffres(l).rec : -1; },
      aces: function (l) { return RC.chiffres(l).ace || 0; }, contres: function (l) { return RC.chiffres(l).blk || 0; }, defense: function (l) { return RC.chiffres(l).dig || 0; },
      passes: function (l) { return RC.chiffres(l).ast || 0; }, jeunes: function (l) { return -(RC.ageLnv(l) || 99); } }[tri] || function (l) { return noteFiche(l) || 0; };
    js.sort(function (x, y) { return RC.aJoue(y) - RC.aJoue(x) || val(y) - val(x) || RC.nomLnv(x).localeCompare(RC.nomLnv(y)); });
    var choix = function (cle, options, aria) {
      var s = el("select", { "aria-label": aria }, options.map(function (o) { return o.groupe ? el("optgroup", { label: o.groupe }, o.options.map(function (x) { return el("option", { value: x[0], selected: (f[cle] || "") === x[0], text: x[1] }); })) : el("option", { value: o[0], selected: (f[cle] || "") === o[0], text: o[1] }); }));
      s.addEventListener("change", function () { f[cle] = s.value; if (cle === "ligue") f.club = ""; S.nbVus = 60; router(); });
      return s;
    };
    var pays = [];
    RC.ORDRE_LIGUES.concat(Object.keys(codes)).forEach(function (c) { if (!codes[c]) return; var p = (RC.LIGUES[c] || [c])[0]; if (pays.indexOf(p) < 0) pays.push(p); });
    var optionsLigues = [["", "Toutes les ligues"]].concat(pays.map(function (p) {
      return { groupe: p, options: [["pays:" + p, p + " (toutes)"]].concat(RC.ORDRE_LIGUES.concat(Object.keys(codes)).filter(function (c, i, t) { return t.indexOf(c) === i && codes[c] && (RC.LIGUES[c] || [c])[0] === p; })
        .map(function (c) { return [c, RC.ligueCourte(c) + " (" + codes[c] + ")"]; })) };
    }));
    var champ = el("input", { type: "search", class: "champ-recherche", placeholder: "Nom, club, nationalité…", value: f.q || "", "aria-label": "Chercher un joueur" });
    champ.addEventListener("input", function () { f.q = champ.value; S.nbVus = 60; clearTimeout(S.m); S.m = setTimeout(function () { router(); var c = page.querySelector(".champ-recherche"); if (c) { c.focus(); c.setSelectionRange(c.value.length, c.value.length); } }, 180); });
    var vus = js.slice(0, S.nbVus);
    return el("div", { class: "championnats" }, [
      tetePage("Base de données", "Championnats", fmt.format(S.ligue.length) + " joueurs dans " + Object.keys(codes).length + " ligues. Note de 50 à 95 calculée sur toutes les statistiques publiées de la saison, parmi les joueurs du même poste de sa ligue."),
      el("div", { class: "filtres" }, [
        el("div", { class: "puces" }, [["", "Tous"]].concat(RC.POSTES.map(function (p) { return [p.id, p.nom, p.c]; })).map(function (x) {
          return el("button", { type: "button", class: "puce" + (poste === x[0] ? " actif" : ""), style: x[2] ? "--p:" + x[2] : null, text: x[1], onclick: function () { f.poste = x[0]; S.nbVus = 60; router(); } });
        })),
        el("div", { class: "filtres-droite" }, [champ,
          choix("ligue", optionsLigues, "Ligue"),
          choix("club", [["", "Tous les clubs"]].concat(Object.keys(clubs).filter(Boolean).sort(function (a, b) { return a.localeCompare(b); }).map(function (c) { return [c, c]; })), "Club"),
          choix("nat", [["", "Toutes nationalités"]].concat(Object.keys(nats).sort(function (a, b) { return nats[b] - nats[a]; }).map(function (n) { var p = RC.paysDe(n); return [n, (RC.drapeau(n) ? RC.drapeau(n) + " " : "") + (p ? p.nom : n) + " (" + nats[n] + ")"]; })), "Nationalité"),
          choix("age", [["", "Tous âges"], ["-23", "23 ans et moins"], ["24-29", "24 à 29 ans"], ["30+", "30 ans et plus"]], "Âge"),
          choix("note", [["", "Toutes notes"], ["85", "Note 85 et plus"], ["75", "Note 75 à 84"], ["65", "Note 65 à 74"], ["0", "Note sous 65"], ["aucune", "Pas encore de note"]], "Note"),
          choix("tri", [["note", "Tri : note générale"], ["points", "Tri : points"], ["sets", "Tri : sets"], ["pps", "Tri : points par set"], ["attaque", "Tri : attaque %"], ["reception", "Tri : réception %"],
            ["aces", "Tri : aces"], ["contres", "Tri : contres"], ["defense", "Tri : défenses"], ["passes", "Tri : passes décisives"], ["jeunes", "Tri : plus jeunes"]], "Trier")])
      ]),
      el("p", { class: "compte muet", text: fmt.format(js.length) + " joueurs" }),
      enteteBase(tri, function (t) { f.tri = t; S.nbVus = 60; router(); }),
      el("ul", { class: "base" }, vus.map(ligneBase)),
      js.length > vus.length ? el("div", { class: "plus" }, [el("button", { type: "button", class: "btn-secondaire", text: "Afficher " + Math.min(120, js.length - vus.length) + " de plus", onclick: function () { S.nbVus += 120; router(); } })]) : null
    ]);
  }
  function tetePage(sur, titre, texte) { return el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: sur }), el("h1", { text: titre }), texte ? el("p", { class: "page-texte", text: texte }) : null])]); }
  // Noms des colonnes au-dessus de la liste (8 décembre 2026, demande d'Antonin, comme le cockpit) : un appui trie la liste
  // du meilleur au moins bon sur cette colonne (même tri que le menu « Tri »). Joueur et club ne trient pas.
  var COLONNES_BASE = [["sets", "Sets"], ["pps", "Pts/set"], ["attaque", "Att."], ["reception", "Réc."], ["aces", "Aces"]];
  function enteteBase(tri, choisir) {
    var bouton = function (cle, lib, aide) {
      return el("button", { type: "button", class: "base-col" + (tri === cle ? " actif" : ""), "aria-pressed": tri === cle ? "true" : "false",
        title: "Trier du meilleur au moins bon : " + aide, onclick: function () { choisir(cle); } }, [lib, el("i", { "aria-hidden": "true", text: "▼" })]);
    };
    return el("div", { class: "base-entete", role: "toolbar", "aria-label": "Trier la liste" }, [
      el("span"), el("span"), el("span", { class: "base-col-txt", text: "Joueur" }), el("span", { class: "base-col-txt", text: "Club" }),
      el("span", { class: "base-stats" }, COLONNES_BASE.map(function (x) { return bouton(x[0], x[1], x[1]); })),
      bouton("note", "Note", "note générale")
    ]);
  }
  function ligneBase(l) {
    var c = RC.chiffres(l), p = posteL(l), suivi = suiviDe(l);
    var stat = function (lib, v) { return el("span", { class: "stat" }, [el("b", { text: v == null ? "—" : String(v) }), el("small", { text: lib })]); };
    return el("li", {}, [el("a", { href: "#/l/" + encodeURIComponent(l.id), style: "--p:" + (p ? p.c : "#6b6b75") }, [
      el("span", { class: "base-rang mono", text: S.filtres.poste && rangDe(l) ? "#" + rangDe(l).r : "", title: "Rang au poste dans sa ligue" }),
      avatar((suivi && photoJ(suivi)) || l.photo, initiales(l.prenom, l.nom), p, "moyen"),
      el("span", { class: "base-nom" }, [el("b", {}, [RC.nomLnv(l), suivi ? el("span", { class: "marque-suivi", title: "Déjà suivi", text: "Suivi" }) : null]),
        el("small", {}, [drapeau(l.nationalite), " ", [RC.ageLnv(l) ? RC.ageLnv(l) + " ans" : null, (p || {}).nom || l.poste].filter(Boolean).join(" · ")])]),
      el("span", { class: "base-club" }, [logoClub(l), el("span", {}, [el("b", { text: RC.equipeLnv(l) }), el("small", { text: RC.ligueCourte(l.ligue) + (!c.s && RC.statsNonPubliees(l) ? " · statistiques non publiées" : "") })])]),
      el("span", { class: "base-stats" }, [stat("sets", c.s || null), stat("pts/set", c.pps), stat("att.", c.att == null ? null : c.att + "%"), stat("réc.", c.rec == null ? null : c.rec + "%"), stat("aces", c.ace)]),
      noteAnneau(noteFiche(l), true)
    ])]);
  }

  // ---------- Base mondiale (7 décembre 2026, comme le cockpit) ----------
  // Même table (volley_personnes), mêmes règles : hommes seulement, en activité (club actuel connu, 42 ans au plus),
  // même barre de recherche que les Championnats, tri par taille par défaut. Les tris par note ou statistique et le filtre
  // « Note » ne portent que sur les joueurs des championnats lus (les seuls notés), comme dans le cockpit.
  var M = { liste: null, total: 0, cle: "", enCours: false, erreur: null, tous: null, tousEnCours: false, fiche: null, ficheId: null, parNom: null };
  var COLS_MONDE = "id, prenom, nom, naissance, annee, genre, nationalite, taille, poste, main, photo, club, a_verifier";
  var TRIS_SERVEUR = ["taille", "nom", "jeunes"];
  function fm() { return S.filtresMonde || (S.filtresMonde = {}); }
  function modeNote() { var f = fm(); return !!f.note || TRIS_SERVEUR.indexOf(f.tri || "taille") < 0; }
  function clubsDuChoix(ligue) {
    if (!ligue || !S.ligue) return null;
    var vus = {};
    S.ligue.forEach(function (l) { if ((ligue.indexOf("pays:") === 0 ? (RC.LIGUES[l.ligue] || [])[0] === ligue.slice(5) : l.ligue === ligue) && l.club) vus[l.club] = 1; });
    return Object.keys(vus);
  }
  function corrigerPersonne(p) {
    var c = ((S.rech || {})["monde:" + p.id] || {}).corrections || {}, q = Object.assign({}, p);
    ["prenom", "nom", "poste", "nationalite", "annee", "taille", "club"].forEach(function (k) { if (c[k] != null && c[k] !== "") q[k] = k === "taille" || k === "annee" ? +c[k] : c[k]; });
    return q;
  }
  function agePersonne(p) {
    if (p.naissance) { var n = lireJour(p.naissance), a = new Date(), x = a.getFullYear() - n.getFullYear(); if (a.getMonth() < n.getMonth() || (a.getMonth() === n.getMonth() && a.getDate() < n.getDate())) x--; return x; }
    return p.annee ? new Date().getFullYear() - p.annee : null;
  }
  // Joueur de la base mondiale retrouvé dans les championnats (même prénom et nom, même année à un an près) : sa fiche complète
  function lnvDePersonne(p) {
    if (!S.ligue || !p.nom) return null;
    if (!M.parNom || M.parNomDe !== S.ligue) {
      M.parNom = {}; M.parNomDe = S.ligue;
      S.ligue.forEach(function (l) { var o = l._orig || l, k = RC.sansAccent((o.prenom || "") + " " + (o.nom || "")); (M.parNom[k] = M.parNom[k] || []).push(l); });
    }
    var t = M.parNom[RC.sansAccent((p.prenom || "") + " " + p.nom)] || [];
    if (p.annee) t = t.filter(function (l) { return !l.annee || Math.abs(l.annee - p.annee) <= 1; });
    return t.length === 1 ? t[0] : null;
  }
  function cleMonde() { var f = fm(); return JSON.stringify([f.q || "", f.poste || "", f.nat || "", f.age || "", f.tri || "taille", f.club || "", f.ligue || "", S.nbMonde || 60]); }
  function chargerMonde() {
    var cle = cleMonde(), f = fm();
    if (M.enCours || M.cle === cle) return;
    if (f.ligue && !S.ligue) return;   // les clubs d'une ligue viennent des championnats lus
    M.enCours = true; M.cle = cle;
    var q = db.from("volley_personnes").select(COLS_MONDE, { count: "exact" }).eq("genre", "M");
    var mots = RC.sansAccent(f.q || "");
    if (mots) mots.split(" ").forEach(function (m) { if (m) q = q.like("cle", "%" + m + "%"); });
    if (f.poste) q = q.eq("poste", f.poste);
    if (f.nat) q = q.eq("nationalite", f.nat);
    var an = new Date().getFullYear();
    if (f.age === "-23") q = q.gte("annee", an - 23); else if (f.age === "24-29") q = q.gte("annee", an - 29).lte("annee", an - 24); else if (f.age === "30+") q = q.lte("annee", an - 30);
    var clubs = f.club ? [f.club] : clubsDuChoix(f.ligue);
    if (clubs) q = q.in("club", clubs.length ? clubs : ["-"]);
    q = q.not("club", "is", null).or("annee.is.null,annee.gte." + (an - 42));
    var tri = f.tri || "taille";
    q = tri === "jeunes" ? q.order("annee", { ascending: false, nullsFirst: false }) : tri === "nom" ? q.order("cle") : q.order("taille", { ascending: false, nullsFirst: false });
    q = q.order("id");   // à égalité, toujours le même ordre (le même que le cockpit)
    q.range(0, (S.nbMonde || 60) - 1).then(function (r) {
      M.enCours = false;
      if (r.error) M.erreur = r.error.message; else { M.liste = r.data || []; M.total = r.count || 0; M.erreur = null; }
      if (cle !== cleMonde()) { M.cle = ""; chargerMonde(); return; }
      if (S.route[0] === "monde") redessinerMonde();
    });
  }
  // Redessine la liste en gardant le curseur dans la recherche
  function redessinerMonde() {
    var a = document.activeElement, dans = a && a.classList && a.classList.contains("champ-recherche"), pos = dans ? a.selectionStart : null;
    router();
    if (dans) { var c = page.querySelector(".champ-recherche"); if (c) { c.focus(); c.setSelectionRange(pos, pos); } }
  }
  function chargerMondeTous() {
    if (M.tous || M.tousEnCours || !S.ligue) return;
    M.tousEnCours = true;
    var clubs = Object.keys(S.ligue.reduce(function (o, l) { if (l.club) o[l.club] = 1; return o; }, {}));
    var paquets = []; for (var i = 0; i < clubs.length; i += 40) paquets.push(clubs.slice(i, i + 40));
    Promise.all(paquets.map(function (cl) { return toutesLesPages("volley_personnes", function (q) { return q.eq("genre", "M").in("club", cl).order("id"); }, COLS_MONDE); })).then(function (t) {
      M.tous = [].concat.apply([], t); M.tousEnCours = false; if (S.route[0] === "monde") redessinerMonde();
    }, function (e) { M.tousEnCours = false; M.erreur = e.message || String(e); router(); });
  }
  function listeMondeNotes() {
    chargerMondeTous();
    if (!M.tous) return null;
    var f = fm(), an = new Date().getFullYear(), mots = RC.sansAccent(f.q || "").split(" ").filter(Boolean);
    var clubs = f.club ? [f.club] : clubsDuChoix(f.ligue), dans = clubs ? clubs.reduce(function (o, c) { o[c] = 1; return o; }, {}) : null;
    var val = valeurTri(f.tri || "note");
    var t = M.tous.filter(function (p) {
      if (f.poste && p.poste !== f.poste) return false;
      if (f.nat && p.nationalite !== f.nat) return false;
      if (dans && !dans[p.club]) return false;
      if (p.annee && p.annee < an - 42) return false;
      var g = agePersonne(p);
      if (f.age && (!g || (f.age === "-23" ? g > 23 : f.age === "24-29" ? g < 24 || g > 29 : g < 30))) return false;
      if (mots.length) { var c = RC.sansAccent((p.prenom || "") + " " + (p.nom || "")); if (mots.some(function (m) { return c.indexOf(m) < 0; })) return false; }
      var lc = lnvDePersonne(p); p._lc = lc;
      return dansTranche(f.note || "", lc ? noteFiche(lc) : null);
    });
    var v = function (p) { return p._lc && RC.aJoue(p._lc) ? val(p._lc) : -Infinity; };
    t.sort(function (x, y) { return v(y) - v(x) || String(x.nom || "").localeCompare(String(y.nom || "")); });
    return t;
  }
  function dansTranche(tranche, g) {
    if (!tranche) return true;
    return tranche === "aucune" ? g == null : g != null && (tranche === "85" ? g >= 85 : tranche === "75" ? g >= 75 && g < 85 : tranche === "65" ? g >= 65 && g < 75 : g < 65);
  }
  // Mêmes tris que les Championnats
  function valeurTri(tri) {
    return { note: function (l) { return noteFiche(l) || 0; }, points: function (l) { return RC.chiffres(l).pts || 0; }, sets: function (l) { return RC.chiffres(l).s || 0; },
      pps: function (l) { return RC.chiffres(l).pps || 0; },
      attaque: function (l) { return RC.statsLnv(l).att >= 15 ? RC.chiffres(l).att : -1; }, reception: function (l) { return RC.statsLnv(l).rec >= 15 && RC.chiffres(l).rec != null ? RC.chiffres(l).rec : -1; },
      aces: function (l) { return RC.chiffres(l).ace || 0; }, contres: function (l) { return RC.chiffres(l).blk || 0; }, defense: function (l) { return RC.chiffres(l).dig || 0; },
      passes: function (l) { return RC.chiffres(l).ast || 0; }, jeunes: function (l) { return -(RC.ageLnv(l) || 99); } }[tri] || function (l) { return noteFiche(l) || 0; };
  }
  var TRIS_LIGUE = [["note", "Tri : note générale"], ["points", "Tri : points"], ["sets", "Tri : sets"], ["pps", "Tri : points par set"], ["attaque", "Tri : attaque %"], ["reception", "Tri : réception %"],
    ["aces", "Tri : aces"], ["contres", "Tri : contres"], ["defense", "Tri : défenses"], ["passes", "Tri : passes décisives"], ["jeunes", "Tri : plus jeunes"]];
  function optionsLigues(codes) {
    var pays = [];
    RC.ORDRE_LIGUES.concat(Object.keys(codes)).forEach(function (c) { if (!codes[c]) return; var p = (RC.LIGUES[c] || [c])[0]; if (pays.indexOf(p) < 0) pays.push(p); });
    return [["", "Toutes les ligues"]].concat(pays.map(function (p) {
      return { groupe: p, options: [["pays:" + p, p + " (toutes)"]].concat(RC.ORDRE_LIGUES.concat(Object.keys(codes)).filter(function (c, i, t) { return t.indexOf(c) === i && codes[c] && (RC.LIGUES[c] || [c])[0] === p; })
        .map(function (c) { return [c, RC.ligueCourte(c) + " (" + codes[c] + ")"]; })) };
    }));
  }
  function vueMonde() {
    var f = fm();
    chargerMonde();
    var codes = {}, nats = {};
    (S.ligue || []).forEach(function (l) { codes[l.ligue] = (codes[l.ligue] || 0) + 1; if (l.nationalite) nats[l.nationalite] = 1; });
    var clubs = clubsDuChoix(f.ligue) || Object.keys((S.ligue || []).reduce(function (o, l) { if (l.club) o[l.club] = 1; return o; }, {}));
    var choix = function (cle, options, aria) {
      var s = el("select", { "aria-label": aria }, options.map(function (o) { return o.groupe ? el("optgroup", { label: o.groupe }, o.options.map(function (x) { return el("option", { value: x[0], selected: (f[cle] || "") === x[0], text: x[1] }); })) : el("option", { value: o[0], selected: (f[cle] || (cle === "tri" ? "taille" : "")) === o[0], text: o[1] }); }));
      s.addEventListener("change", function () { f[cle] = s.value; if (cle === "ligue") f.club = ""; S.nbMonde = 60; router(); });
      return s;
    };
    var champ = el("input", { type: "search", class: "champ-recherche", placeholder: "Nom, prénom…", value: f.q || "", "aria-label": "Chercher dans la base mondiale" });
    champ.addEventListener("input", function () { f.q = champ.value; S.nbMonde = 60; clearTimeout(S.mm); S.mm = setTimeout(function () { chargerMonde(); redessinerMonde(); }, 300); });
    var liste = M.liste, total = M.total;
    if (modeNote()) { var tn = S.ligue ? listeMondeNotes() : null; liste = tn ? tn.slice(0, S.nbMonde || 60) : null; total = tn ? tn.length : 0; }
    var natsTous = Object.keys(nats);
    return el("div", { class: "championnats monde" }, [
      tetePage("Base de données", "Base mondiale", "Joueurs en activité dans le monde (club actuel connu), hommes seulement. Sources : Wikidata et les championnats de l'appli du club. Un joueur aussi présent dans un championnat lu a sa note et sa fiche complète ; une valeur absente reste « inconnue », rien n'est deviné."),
      el("div", { class: "filtres" }, [
        el("div", { class: "puces" }, [["", "Tous"]].concat(RC.POSTES.map(function (p) { return [p.id, p.nom, p.c]; })).map(function (x) {
          return el("button", { type: "button", class: "puce" + ((f.poste || "") === x[0] ? " actif" : ""), style: x[2] ? "--p:" + x[2] : null, text: x[1], onclick: function () { f.poste = x[0]; S.nbMonde = 60; router(); } });
        })),
        el("div", { class: "filtres-droite" }, [champ,
          choix("ligue", optionsLigues(codes), "Ligue"),
          choix("club", [["", "Tous les clubs"]].concat(clubs.filter(Boolean).sort(function (a, b) { return a.localeCompare(b); }).map(function (c) { return [c, c]; })), "Club"),
          choix("nat", [["", "Toutes nationalités"]].concat(natsTous.map(function (n) { var p = RC.paysDe(n); return [n, (RC.drapeau(n) ? RC.drapeau(n) + " " : "") + (p ? p.nom : n)]; }).sort(function (a, b) { return a[1].replace(/^\S+ /, "").localeCompare(b[1].replace(/^\S+ /, "")); })), "Nationalité"),
          choix("age", [["", "Tous âges"], ["-23", "23 ans et moins"], ["24-29", "24 à 29 ans"], ["30+", "30 ans et plus"]], "Âge"),
          choix("note", [["", "Toutes notes"], ["85", "Note 85 et plus"], ["75", "Note 75 à 84"], ["65", "Note 65 à 74"], ["0", "Note sous 65"], ["aucune", "Pas encore de note"]], "Note"),
          choix("tri", TRIS_LIGUE.concat([["taille", "Tri : taille"], ["nom", "Tri : nom"]]), "Trier")])
      ]),
      el("p", { class: "compte muet", text: liste ? fmt.format(total) + " joueurs" + (modeNote() ? " parmi les clubs des championnats lus (les seuls notés)" : "") : M.erreur || "Chargement…" }),
      liste ? (liste.length ? el("ul", { class: "base" }, liste.map(ligneMonde)) : el("p", { class: "muet vide-liste", text: M.erreur || "Aucun joueur pour cette recherche." })) : chargementBloc("Chargement de la base mondiale…"),
      liste && total > liste.length ? el("div", { class: "plus" }, [el("button", { type: "button", class: "btn-secondaire", text: "Afficher " + Math.min(120, total - liste.length) + " de plus", onclick: function () { S.nbMonde = (S.nbMonde || 60) + 120; chargerMonde(); router(); } })]) : null
    ]);
  }
  function suiviDePersonne(p, lc) {
    return S.joueurs.filter(function (j) { return (j.donnees || {}).personne === p.id; })[0] || (lc ? suiviDe(lc) : null);
  }
  function ligneMonde(p0) {
    var p = corrigerPersonne(p0), lc = p0._lc !== undefined ? p0._lc : lnvDePersonne(p), suivi = suiviDePersonne(p, lc);
    var po = RC.posteParId(p.poste) || (lc ? posteL(lc) : null) || (suivi ? posteJ(suivi) : null);
    var age = agePersonne(p) || (lc ? RC.ageLnv(lc) : null), nat = p.nationalite || (lc && lc.nationalite) || null;
    var rch = (S.rech || {})["monde:" + p.id] || {};
    var photo = (suivi && photoJ(suivi)) || (rch.photo_credit === "ajoutée à la main dans le cockpit" && rch.photo) || (lc && lc.photo) || (p.photo ? p.photo + (p.photo.indexOf("?") < 0 ? "?width=96" : "") : null);
    var c = lc ? RC.chiffres(lc) : {};
    var stat = function (lib, v) { return el("span", { class: "stat" }, [el("b", { text: v == null ? "—" : String(v) }), el("small", { text: lib })]); };
    var lien = suivi ? "#/j/" + suivi.id : lc ? "#/l/" + encodeURIComponent(lc.id) : "#/m/" + p.id;
    return el("li", {}, [el("a", { href: lien, style: "--p:" + (po ? po.c : "#6b6b75") }, [
      el("span", { class: "base-rang mono", text: "" }),
      avatar(photo, initiales(p.prenom, p.nom), po, "moyen"),
      el("span", { class: "base-nom" }, [el("b", {}, [[p.prenom, p.nom].filter(Boolean).join(" ") + (p.a_verifier ? " ?" : ""), suivi ? el("span", { class: "marque-suivi", title: "Déjà suivi", text: "Suivi" }) : null]),
        el("small", {}, [drapeau(nat), " ", [age ? age + " ans" : null, po ? po.nom : "Poste inconnu"].filter(Boolean).join(" · ")])]),
      el("span", { class: "base-club" }, [lc ? logoClub(lc) : null, el("span", {}, [el("b", { text: p.club || "Club actuel inconnu" }), el("small", { text: lc ? RC.ligueCourte(lc.ligue) : "hors championnats lus" })])]),
      el("span", { class: "base-stats" }, [stat("taille", p.taille ? p.taille + " cm" : null), stat("sets", lc ? c.s || null : null), stat("pts/set", lc ? c.pps : null), stat("att.", lc && c.att != null ? c.att + "%" : null), stat("aces", lc ? c.ace : null)]),
      noteAnneau(lc ? noteFiche(lc) : null, true, lc ? null : "Pas dans les championnats lus : pas encore de note")
    ])]);
  }
  // Fiche d'un joueur de la base mondiale qui n'est dans aucun championnat lu (les autres ouvrent leur fiche de championnat)
  function chargerFicheMonde(id) {
    if (M.ficheId === id) return;
    M.ficheId = id; M.fiche = null;
    Promise.all([
      db.from("volley_personnes").select("*").eq("id", id).single(),
      db.from("volley_identites").select("source, ref, url, nom_source, vu_le").eq("personne_id", id),
      db.from("volley_carrieres").select("*").eq("personne_id", id),
      db.from("volley_stats").select("competition, saison, match_ref, equipe, stats, source, maj_le").eq("personne_id", id).order("saison", { ascending: false })
    ]).then(function (r) {
      if (M.ficheId !== id) return;
      M.fiche = { p: r[0].data, ids: r[1].data || [], carrieres: r[2].data || [], stats: r[3].data || [] };
      parcours["monde:" + id] = M.fiche.carrieres;
      if (S.route[0] === "m") router();
    });
  }
  // Joueur « pseudo-championnat » pour réutiliser la fiche, le parcours et « Modifier la fiche »
  function pseudoLigue(p0) {
    var po = RC.posteParId(p0.poste);
    var l = { id: "monde:" + p0.id, prenom: p0.prenom, nom: p0.nom, poste: po ? po.nom : null, annee: p0.annee || (p0.naissance ? +String(p0.naissance).slice(0, 4) : null), nationalite: p0.nationalite,
      detail: { taille: p0.taille }, stats: {}, ligue: null, club: p0.club, photoAppli: p0.photo ? p0.photo + (p0.photo.indexOf("?") < 0 && p0.photo.indexOf("wikimedia") >= 0 ? "?width=400" : "") : null, recherche: (S.rech || {})["monde:" + p0.id] || null, monde: true };
    corriger(l);
    var rc = l.recherche; l.photo = rc && rc.photo && rc.photo_credit === "ajoutée à la main dans le cockpit" ? rc.photo : l.photoAppli;
    return l;
  }
  function vueFicheMonde(id) {
    if (!S.ligue) return chargementBloc();
    var lc = null, suivi = S.joueurs.filter(function (j) { return String((j.donnees || {}).personne) === String(id); })[0];
    if (suivi) { setTimeout(function () { aller("#/j/" + suivi.id); }, 0); return chargementBloc("Ouverture de la fiche…"); }
    chargerFicheMonde(id);
    var fch = M.ficheId === id ? M.fiche : null;
    if (!fch) return chargementBloc("Chargement de la fiche…");
    if (!fch.p) return el("section", { class: "vide-page" }, [el("h2", { text: "Joueur introuvable" }), el("a", { href: "#/monde", class: "btn-secondaire", text: "Retour à la base mondiale" })]);
    lc = lnvDePersonne(corrigerPersonne(fch.p));
    if (lc) { setTimeout(function () { aller("#/l/" + encodeURIComponent(lc.id)); }, 0); return chargementBloc("Ouverture de la fiche…"); }
    var l = pseudoLigue(fch.p), p = RC.posteParId(RC.posteIdLnv(l.poste)), nom = RC.nomLnv(l), rch = l.recherche || {};
    var age = agePersonne(Object.assign({}, fch.p, { annee: l.annee })), taille = (l.detail || {}).taille;
    var faits = [["Âge", age ? age + " ans" : null], ["Taille", taille ? taille + " cm" : null], ["Main", fch.p.main === "gaucher" ? "Gaucher" : fch.p.main === "droitier" ? "Droitier" : null]].filter(function (x) { return x[1]; });
    var vb = fch.ids.filter(function (x) { return /volleybox/i.test(x.url || ""); })[0];
    var actions = el("div", { class: "fiche-actions" }, [
      el("button", { type: "button", class: "btn-principal", text: "+ Suivre ce joueur", onclick: function () { suivrePersonne(fch.p); } }),
      el("button", { type: "button", class: "btn-secondaire", text: "Modifier la fiche", onclick: function () { ouvrirEditionLigue(l); } }),
      boutonVB(nom, lienSur(rch.corrections && rch.corrections.volleybox) || (vb && lienSur(vb.url)))
    ]);
    var hero = el("section", { class: "fiche-hero", style: "--p:" + (p ? p.c : "#6b6b75") }, [
      el("div", { class: "fiche-hero-fond" }, [l.photo ? el("img", { src: l.photo, alt: "", referrerpolicy: "no-referrer", onerror: function () { this.remove(); } }) : null]),
      el("a", { class: "retour", href: "#/monde", text: "Base mondiale" }),
      el("div", { class: "fiche-hero-grille" }, [
        el("div", { class: "fiche-portrait" }, [l.photo ? el("img", { src: l.photo, alt: "Photo de " + nom, referrerpolicy: "no-referrer", onerror: function () { this.replaceWith(el("span", { class: "fiche-init", text: initiales(l.prenom, l.nom) })); } }) : el("span", { class: "fiche-init", text: initiales(l.prenom, l.nom) })]),
        el("div", { class: "fiche-identite" }, [
          el("div", { class: "fiche-puces" }, [pucePoste(p), drapeau(l.nationalite, true), fch.p.a_verifier ? el("span", { class: "statut st-observe", text: "Homonyme possible : à vérifier" }) : null]),
          el("h1", {}, [el("span", { text: l.prenom || "" }), el("b", { text: l.nom || "" })]),
          el("p", { class: "fiche-club" }, [el("span", { text: RC.equipeLnv(l) || "Club actuel inconnu" }), el("em", { text: "Base mondiale, hors championnats lus" })]),
          faits.length ? el("dl", { class: "fiche-faits" }, faits.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", { text: x[1] })]); })) : null,
          actions
        ]),
        el("div", { class: "fiche-note" }, [noteAnneau(null, false, "Les notes viennent des statistiques d'un championnat lu par l'appli du club"), el("span", { text: "pas dans les championnats lus" })])
      ])
    ]);
    var vus = {}, s = fch.stats.filter(function (x) { if (x.match_ref) return false; var t = x.stats || {}, k = [x.saison, x.source, t.m, t.s, t.pts].join("|"); if (vus[k]) return false; vus[k] = 1; return true; });
    var pc = function (a1, b1) { return b1 ? Math.round(a1 / b1 * 100) + " %" : "—"; };
    var sections = [
      blocSection("Parcours", blocParcours(l)),
      blocSection("Profil de jeu", el("p", { class: "muet", text: "Pas de radar ni de capacités calculées : ils viennent des statistiques d'un championnat lu par l'appli du club, et ce joueur n'y est pas cette saison. Ses qualités peuvent se noter dans « Modifier la fiche »." }))
    ];
    var capa = rch.capacites || {}, cles = Object.keys(capa).filter(function (k) { return k in RC.CAPACITES; });
    if (cles.length) sections.push(blocSection("Capacités", el("ul", { class: "capa-plate" }, cles.map(function (k) { return el("li", {}, [el("span", { text: RC.CAPACITES[k][0] }), el("b", { class: classeCapa(+capa[k]), text: capa[k] })]); })), "Sur 20, notées à la main ou par la recherche."));
    sections.push(blocSection("Toutes les saisons", s.length ? el("div", { class: "saisons-table" }, [el("table", {}, [el("thead", {}, [el("tr", {}, ["Saison", "Compétition", "Équipe", "M", "Sets", "Pts", "Att. %", "Réc. + %", "Aces", "Contres"].map(function (t) { return el("th", { text: t }); }))]),
      el("tbody", {}, s.map(function (x) { var t = x.stats || {}; return el("tr", {}, [x.saison, x.competition, x.equipe || "—", t.m, t.s, t.pts, t.att ? pc(t.attWin || 0, t.att) : "—", t.rec ? pc(t.recPos || 0, t.rec) : "—", t.ace, t.blk].map(function (v) { return el("td", { text: v == null ? "—" : String(v) }); })); }))])])
      : el("p", { class: "muet", text: "Aucune statistique dans les sources lues." })));
    if (rch.saisons && rch.saisons.length) sections.push(blocSection("Saisons dans ses anciens clubs", tableRecherche(rch.saisons), "Relevées dans les sources publiques (ligues, fédérations). « Modifier la fiche » pour corriger ou compléter."));
    if (rch.faits) sections.push(blocSection("Faits, sélections et sources", blocFaits(rch.faits)));
    var liens = fch.ids.filter(function (x) { return lienSur(x.url) && !/volleybox/i.test(x.url); });
    if (liens.length) sections.push(blocSection("Sources", el("div", { class: "fiche-actions" }, liens.map(function (x) { return el("a", { class: "btn-secondaire", href: x.url, target: "_blank", rel: "noopener noreferrer", text: x.nom_source || x.source }); }))));
    return el("div", { class: "fiche" }, [hero, el("div", { class: "fiche-corps" }, sections)]);
  }
  function suivrePersonne(p) {
    var d = { personne: p.id, source: "Base mondiale (application Recrutement)" };
    if (p.naissance) d.naissance = p.naissance; else if (agePersonne(p)) d.age = agePersonne(p);
    ["nationalite", "taille", "main"].forEach(function (k) { if (p[k] != null) d[k] = p[k]; });
    if (p.club) d.equipe = p.club;
    insererJoueur({ activite_id: ACTIVITE, prenom: p.prenom || null, nom: p.nom, poste: p.poste || null, statut: "repere", donnees: d }, function (r) { S.joueurs.push(r.data); toast("Ajouté aux joueurs suivis"); aller("#/j/" + r.data.id); });
  }

  // ---------- Fiches ----------
  function vueFicheSuivi(id) {
    var j = S.joueurs.filter(function (x) { return x.id === id; })[0];
    if (!j) return el("section", { class: "vide-page" }, [el("h2", { text: "Joueur introuvable" }), el("a", { href: "#/suivis", class: "btn-secondaire", text: "Retour aux joueurs suivis" })]);
    if (S.route[2] === "modifier") setTimeout(function () { ouvrirEdition(j); history.replaceState(null, "", "#/j/" + j.id); router.derniere = location.hash; }, 0);
    return fiche(lnvDe(j), j);
  }
  function vueFicheLigue(id) {
    if (!S.ligue) return chargementBloc();
    var l = S.ligue.filter(function (x) { return x.id === id; })[0];
    if (!l) return el("section", { class: "vide-page" }, [el("h2", { text: "Joueur introuvable" }), el("a", { href: "#/championnats", class: "btn-secondaire", text: "Retour aux championnats" })]);
    var j = suiviDe(l);
    if (j) { setTimeout(function () { history.replaceState(null, "", "#/j/" + j.id); router.derniere = location.hash; }, 0); }
    return fiche(l, j);
  }
  function fiche(l, j) {
    if (l) { chargerParcours(l); chargerQualites(l); }
    var d = (j && j.donnees) || {}, lv = l ? RC.notesAvecSuivi(l, j) : null;
    var p = j ? posteJ(j) || (l && posteL(l)) : posteL(l);
    var nomP = j ? j.prenom : l.prenom, nomN = j ? j.nom : (l.nom || "").toLowerCase().replace(/(^|[\s'-])(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
    var photo = (j && photoJ(j)) || (l && l.photo) || null;
    var age = j ? ageJoueur(j) : RC.ageLnv(l);
    var nat = d.nationalite || (l && l.nationalite) || (l && l.detail && l.detail.international && l.detail.international.pays) || null;
    // Sans statistiques cette saison (Tchéquie : non publiées) : radar de la dernière saison connue, avec sa saison (comme le cockpit)
    // (notes de l'appli : att, ser, rec, con ; pre = temps de jeu, l'axe « Profil »)
    var sRadar = l && lv && !RC.aJoue(l) && !lv.avecSuivi && !lv.avecRecherche ? RC.saisonsLnv(l).filter(function (x) { return x.notes && x.notes.gen; })[0] : null;
    var lr = lv;
    if (sRadar) {
      var ns = sRadar.notes; lr = Object.create(lv);
      lr.notes = { gen: ns.gen, att: ns.att, ser: ns.ser, rec: ns.rec, con: ns.con, pro: ns.pre, def: null, pas: null, sur: null, charge: null, rel: null };
      lr.saisonRadar = { saison: String(sRadar.saison || sRadar.season).replace("/", "-"), ligue: sRadar.ligue || null };
    }
    var gen = lr && lr.notes ? lr.notes.gen : null;
    var club = d.equipe || (l ? RC.equipeLnv(l) : null);
    var faits = [
      ["Âge", age ? age + " ans" : null], ["Taille", (d.taille || (l && l.detail && l.detail.taille)) ? (d.taille || l.detail.taille) + " cm" : null],
      ["Main", d.main === "gaucher" ? "Gaucher" : d.main === "droitier" ? "Droitier" : null],
      ["Attaque", d.attaque ? d.attaque + " cm" : null], ["Contre", d.contre ? d.contre + " cm" : null],
      ["Ligue", l ? RC.ligueCourte(l.ligue) : d.division], ["Fin de contrat", d.fin_contrat]
    ].filter(function (x) { return x[1]; });
    var actions = el("div", { class: "fiche-actions" }, j ? [
      selectStatut(j), el("span", { class: "fiche-etoiles" }, [etoiles(j.note, true, function (n) { enregistrer(j, { note: n || null }); })]),
      el("button", { type: "button", class: "btn-principal", text: "Modifier la fiche", onclick: function () { ouvrirEdition(j); } }),
      boutonVB([nomP, nomN].join(" "), lienSur(d.volleybox) || lienSur(l && l.recherche && l.recherche.corrections && l.recherche.corrections.volleybox)),
      l ? el("a", { class: "btn-secondaire", href: "#/comparer/" + encodeURIComponent(l.id), text: "Comparer" }) : null
    ] : [
      el("button", { type: "button", class: "btn-principal", text: "+ Suivre ce joueur", onclick: function () { suivre(l); } }),
      el("button", { type: "button", class: "btn-secondaire", text: "Modifier la fiche", onclick: function () { ouvrirEditionLigue(l); } }),
      boutonVB([nomP, nomN].join(" "), lienSur(l.recherche && l.recherche.corrections && l.recherche.corrections.volleybox)),
      el("a", { class: "btn-secondaire", href: "#/comparer/" + encodeURIComponent(l.id), text: "Comparer" })
    ]);
    var hero = el("section", { class: "fiche-hero", style: "--p:" + (p ? p.c : "#6b6b75") }, [
      el("div", { class: "fiche-hero-fond" }, [photo ? el("img", { src: photo, alt: "", referrerpolicy: "no-referrer", onerror: function () { this.remove(); } }) : null]),
      el("a", { class: "retour", href: j ? "#/suivis" : "#/championnats", text: j ? "Joueurs suivis" : "Championnats" }),
      el("div", { class: "fiche-hero-grille" }, [
        el("div", { class: "fiche-portrait" }, [photo ? el("img", { src: photo, alt: "Photo de " + [nomP, nomN].join(" "), referrerpolicy: "no-referrer", onerror: function () { this.replaceWith(el("span", { class: "fiche-init", text: initiales(nomP, nomN) })); } }) : el("span", { class: "fiche-init", text: initiales(nomP, nomN) }),
          photo && l && l.numero != null ? el("span", { class: "fiche-numero", text: String(l.numero) }) : null]),
        el("div", { class: "fiche-identite" }, [
          el("div", { class: "fiche-puces" }, [pucePoste(p), j ? puceStatut(j) : null, drapeau(nat, true)]),
          el("h1", {}, [el("span", { text: nomP || "" }), el("b", { text: nomN || "" })]),
          el("p", { class: "fiche-club" }, [l ? logoClub(l) : null, el("span", { text: club || "Équipe inconnue" }), l && rangDe(l) ? el("em", { text: rangDe(l).r + "e sur " + rangDe(l).sur + " " + ((p || {}).nom || "").toLowerCase() + "s de sa ligue" }) : null]),
          faits.length ? el("dl", { class: "fiche-faits" }, faits.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", { text: x[1] })]); })) : null,
          actions
        ]),
        el("div", { class: "fiche-note" }, [noteAnneau(gen, false), el("span", { text: gen == null ? (l && RC.statsNonPubliees(l) ? "statistiques non publiées" : "pas assez de jeu") : lr.saisonRadar ? "en " + lr.saisonRadar.saison : lv.avecSuivi ? "avec les notes du club" : lv.avecRecherche ? "avec la recherche" : "note générale" })])
      ])
    ]);
    var sections = [];
    if (l) {
      // Même radar que le cockpit (choix d'Antonin, 7 décembre 2026) : les familles de son poste, avec la moyenne du poste dans sa ligue
      var srd = lr.saisonRadar;
      sections.push(blocSection(srd ? "Profil de jeu, saison " + srd.saison : "Profil de jeu", el("div", { class: "profil" }, [radar(lr, null, false), jauges(lr)]), srd ? "Saison " + srd.saison + (srd.ligue ? " (" + RC.nomLigue(srd.ligue) + ")" : "") + ", sa dernière saison connue : " + (RC.statsNonPubliees(l) ? "les statistiques de cette saison ne sont pas publiées" : "pas encore joué cette saison") + ". Notes de 50 à 95 comparées aux joueurs de sa ligue cette saison-là (calcul de l'appli du club) : 95 = le meilleur. Ne pas comparer deux ligues sur cette échelle." : "Notes de 50 à 95 comparées aux joueurs du même poste de sa ligue : 95 = le meilleur. Ne pas comparer deux ligues sur cette échelle."));
      sections.push(blocSection("Capacités", grilleCapacites(lv, j, null), "Sur 20. Les qualités observées (technique, mental…) se notent dans la fiche ; « ≈ » = estimé d'après ses statistiques."));
      sections.push(blocSection("Saison " + saisonCourante(), statsSaison(l), "Source : " + RC.SOURCES_STATS[RC.statsLnv(l).source] + (l.maj_le ? " · mise à jour " + quand(new Date(l.maj_le)) : "")));
      // Clubs tchèques (stats_cvf.clubs_cvf, 7 décembre 2026) : arrivée, départ, prêt (comme le cockpit)
      var cvf = Array.isArray((l.detail || {}).clubs_cvf) ? l.detail.clubs_cvf.filter(function (x) { return x && x.club; }) : [];
      if (cvf.length) {
        var dCvf = function (x) { var dt = x ? new Date(x) : null; return dt && !isNaN(dt) ? dt.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "—"; };
        sections.push(blocSection("Clubs en Tchéquie", el("div", { class: "table-defile" }, [el("table", { class: "table" }, [
          el("thead", {}, [el("tr", {}, ["Club", "Arrivée", "Départ", ""].map(function (x) { return el("th", { text: x }); }))]),
          el("tbody", {}, cvf.map(function (x) { return el("tr", {}, [x.club, dCvf(x.arrivee), x.depart ? dCvf(x.depart) : "en cours", x.pret ? "prêt" : ""].map(function (v) { return el("td", { text: v }); })); }))])]), "Selon la fédération tchèque."));
      }
      var sp = RC.saisonsLnv(l);
      if (sp.length) sections.push(blocSection("Saisons précédentes", tableSaisons(sp)));
      var rch = l.recherche || {};
      if (rch.saisons && rch.saisons.length) sections.push(blocSection("Saisons dans ses anciens clubs", tableRecherche(rch.saisons), "Relevées dans les sources publiques (ligues, fédérations). « Modifier la fiche » pour corriger ou compléter."));
      sections.push(blocSection("Parcours", blocParcours(l)));
      if (rch.faits) sections.push(blocSection("Faits, sélections et sources", blocFaits(rch.faits)));
    }
    if (j) {
      if (!l) {
        var capa = d.capacites || {}, cles = Object.keys(capa).filter(function (k) { return k in RC.CAPACITES; });
        sections.push(blocSection("Capacités", cles.length ? el("ul", { class: "capa-plate" }, cles.map(function (k) { return el("li", {}, [el("span", { text: RC.CAPACITES[k][0] }), el("b", { class: classeCapa(+capa[k]), text: capa[k] })]); }))
          : el("p", { class: "muet", text: "Ce joueur n'est relié à aucun championnat de la base : ajoute ses notes dans « Modifier la fiche »." })));
      }
      if (d.points_forts || d.points_faibles) sections.push(blocSection("Ce qu'il apporte", el("div", { class: "forts-faibles" }, [
        d.points_forts ? el("div", { class: "forts" }, [el("h4", { text: "Points forts" }), el("p", { text: d.points_forts })]) : null,
        d.points_faibles ? el("div", { class: "faibles" }, [el("h4", { text: "À travailler" }), el("p", { text: d.points_faibles })]) : null])));
      var videos = (d.videos || []).filter(function (v) { return lienSur(v.url); });
      if (videos.length) sections.push(blocSection("Vidéos", el("div", { class: "videos" }, videos.map(function (v, i) {
        return el("a", { href: lienSur(v.url), target: "_blank", rel: "noopener noreferrer", class: "video" }, [el("span", { class: "video-jouer", "aria-hidden": "true" }), el("b", { text: v.titre || "Vidéo " + (i + 1) })]);
      }))));
      sections.push(blocSection("Contrat et agent", blocContrat(j)));
      sections.push(blocSection("Échanges", blocEchanges(j)));
    }
    return el("div", { class: "fiche" }, [hero, el("div", { class: "fiche-corps" }, sections)]);
  }
  // Volleybox : vrai profil s'il est connu, sinon une recherche (comme le cockpit, 7 décembre 2026)
  function boutonVB(nom, url) {
    return el("a", { class: "btn-secondaire btn-vb", href: url || "https://volleybox.net/fr/search?q=" + encodeURIComponent(nom), target: "_blank", rel: "noopener noreferrer",
      title: url ? "Profil Volleybox" : "Chercher sur Volleybox", text: url ? "Voir sur Volleybox" : "Chercher sur Volleybox" });
  }
  function blocSection(titre, contenu, aide) { return el("section", { class: "bloc" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: titre }), aide ? el("p", { class: "bloc-aide", text: aide }) : null]), contenu]); }
  function selectStatut(j) {
    var s = el("select", { class: "select-statut st-" + j.statut, "aria-label": "Statut" }, RC.STATUTS.map(function (x) { return el("option", { value: x.id, selected: x.id === j.statut, text: x.nom }); }));
    s.addEventListener("change", function () { enregistrer(j, { statut: s.value }).then(function () { toast("Statut : " + statutDe(j).nom); }); });
    return s;
  }
  // Validation par Antonin (7 décembre 2026) : les changements d'un collaborateur sont retenus par la base et
  // attendent sa validation (liste « À valider » du cockpit) ; rien ne s'applique avant.
  var MSG_VALIDATION = "Envoyé à Antonin : ton changement s'appliquera quand il l'aura validé";
  function enregistrer(j, maj) {
    Object.assign(j, maj); router();
    return db.from("joueurs").update(maj).eq("id", j.id).then(verifier).then(function (r) { if (!S.proprio) toast(MSG_VALIDATION); return r; });
  }
  function insererJoueur(ligne, ouvrirFiche) {
    if (!S.proprio) return db.from("joueurs").insert(ligne).then(verifier).then(function () { toast("Ajout envoyé à Antonin : le joueur apparaîtra quand il l'aura validé"); });
    return db.from("joueurs").insert(ligne).select().single().then(verifier).then(ouvrirFiche);
  }
  function suivre(l) {
    var donnees = { lnv: { equipe: l.equipe, numero: l.numero }, equipe: RC.equipeLnv(l), division: RC.champLnv(l), source: "Championnats (application Recrutement)" };
    if (l.nationalite) donnees.nationalite = l.nationalite;
    if (RC.ageLnv(l)) donnees.age = RC.ageLnv(l);
    var mots = RC.nomLnv(l).split(" ");
    insererJoueur({ activite_id: ACTIVITE, prenom: l.prenom || null, nom: mots.slice(1).join(" ") || l.nom, poste: RC.posteIdLnv(l.poste), statut: "repere", donnees: donnees }, function (r) { S.joueurs.push(r.data); toast("Ajouté aux joueurs suivis"); aller("#/j/" + r.data.id); });
  }

  // Radar : les familles du poste ; moyenne de la ligue (pointillés) ou joueur comparé (cyan)
  function radar(l, autre, grand) {
    var AX = RC.axesLnv(l).map(function (x) { return [x.cle, x.nom, x.aide]; });
    // Radar d'une saison passée (l.saisonRadar) : pas de moyenne de la ligue actuelle (autre saison, parfois autre ligue)
    var pairs = l.saisonRadar ? [] : S.ligue.filter(function (x) { return RC.profilIdLnv(x) === RC.profilIdLnv(l) && x.ligue === l.ligue && x.notes && x.notes.gen; });
    var moy = {};
    AX.forEach(function (n) { var v = pairs.map(function (x) { return x.notes[n[0]]; }).filter(function (v) { return v != null; }); moy[n[0]] = v.length ? Math.round(v.reduce(function (a, b) { return a + b; }, 0) / v.length) : null; });
    var notes = l.notes || {}, T = 360, C = T / 2, R = 128, n = AX.length;
    var pt = function (i, v) { var a = -Math.PI / 2 + i * 2 * Math.PI / n, r = R * Math.max(0, Math.min(1, (v - 40) / 60)); return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
    var s = svg("svg", { viewBox: "0 0 " + T + " " + T, class: "radar", role: "img", "aria-label": "Profil de jeu" });
    var defs = svg("defs");
    var g1 = svg("radialGradient", { id: "rg-j" }); [["0%", "var(--accent)", ".15"], ["100%", "var(--accent)", ".55"]].forEach(function (x) { g1.appendChild(svg("stop", { offset: x[0], "stop-color": "#ff2d3d", "stop-opacity": x[2] })); });
    var g2 = svg("radialGradient", { id: "rg-a" }); [["0%", ".1"], ["100%", ".4"]].forEach(function (x) { g2.appendChild(svg("stop", { offset: x[0], "stop-color": "#3ad7ff", "stop-opacity": x[1] })); });
    defs.appendChild(g1); defs.appendChild(g2); s.appendChild(defs);
    [55, 70, 85, 100].forEach(function (v) { s.appendChild(svg("polygon", { class: "r-grille", points: AX.map(function (x, i) { return pt(i, v).join(","); }).join(" ") })); });
    AX.forEach(function (x, i) { var e = pt(i, 100); s.appendChild(svg("line", { class: "r-axe", x1: C, y1: C, x2: e[0], y2: e[1] })); });
    var forme = function (vals, cls) {
      var ok = AX.map(function (x, i) { return i; }).filter(function (i) { return vals[AX[i][0]] != null; });
      if (ok.length >= 2) s.appendChild(svg(ok.length >= 3 ? "polygon" : "polyline", { class: cls, points: ok.map(function (i) { return pt(i, vals[AX[i][0]]).join(","); }).join(" ") }));
    };
    if (autre) forme(autre.notes || {}, "r-autre"); else forme(moy, "r-moy");
    forme(notes, "r-joueur");
    AX.forEach(function (x, i) { if (notes[x[0]] != null) { var q = pt(i, notes[x[0]]); s.appendChild(svg("circle", { class: "r-point", cx: q[0], cy: q[1], r: 4 })); } });
    if (autre) AX.forEach(function (x, i) { var v = (autre.notes || {})[x[0]]; if (v != null) { var q = pt(i, v); s.appendChild(svg("circle", { class: "r-point autre", cx: q[0], cy: q[1], r: 3.5 })); } });
    var etiq = el("div", { class: "r-etiquettes" }, AX.map(function (x, i) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n, v = notes[x[0]], m = autre ? (autre.notes || {})[x[0]] : moy[x[0]];
      return el("span", { class: "r-lib", style: "left:" + (50 + 45 * Math.cos(a)) + "%;top:" + (50 + 45 * Math.sin(a)) + "%", title: x[2] }, [
        el("span", { class: "r-nom", text: x[1] }),
        el("span", { class: "r-vals" }, [el("b", { class: v != null && m != null && v >= m ? "mieux" : "", text: v == null ? "—" : String(v) }), el("i", { class: autre ? "autre" : "", text: m == null ? "—" : String(m) })])]);
    }));
    return el("div", { class: "radar-cadre" + (grand ? " grand" : "") }, [el("div", { class: "radar-zone" }, [s, etiq]),
      el("p", { class: "radar-legende" }, [el("span", { class: "lg-j", text: RC.nomLnv(l) }), autre ? el("span", { class: "lg-a", text: RC.nomLnv(autre) }) : l.saisonRadar ? null : el("span", { class: "lg-m", text: "Moyenne du poste dans sa ligue (" + pairs.length + ")" })])]);
  }
  function jauges(l) {
    return el("div", { class: "jauges" }, RC.axesLnv(l).map(function (ax) {
      var v = l.notes && l.notes[ax.cle];
      return el("div", { class: "jauge", title: ax.aide }, [el("span", { text: ax.nom }), el("i", {}, [el("i", { style: "--w:" + (v ? Math.max(4, (v - 45) / 50 * 100) : 0) + "%" })]), el("b", { class: "mono", text: v ? String(v) : "—" })]);
    }));
  }
  // ---------- Radar à 6 axes de l'appli du club, avec le détail de chaque axe (7 décembre 2026) ----------
  // Consigne de l'appli (§ 4 quater) : notes att, ser, rec, con, pts, pre (50 à 95, rang dans la ligue et la saison) ;
  // qualites = critères de chaque axe, valeur brute et note. Lues à part (colonnes qualites, saisons_detail) à l'ouverture.
  var AXES6 = [["att", "Attaque"], ["ser", "Service"], ["rec", "Réception"], ["con", "Contre"], ["pts", "Points"], ["pre", "Présence"]];
  var NOMS_AXES = { att: "Attaque", ser: "Service", rec: "Réception", con: "Contre", pts: "Points", pre: "Présence", def: "Défense", pas: "Passe" };
  var CRITERES = {
    att: [["efficacite", "Efficacité", "%", "(points − fautes − contrées) / attaques"], ["reussite", "Réussite", "%", "Attaques gagnantes"], ["fautes", "Fautes", "%", "Moins = mieux"],
      ["contres_subis", "Contres subis", "%", "Moins = mieux"], ["points_par_set", "Points d'attaque par set"], ["volume_par_set", "Attaques par set"]],
    ser: [["aces_par_set", "Aces par set"], ["efficacite", "Efficacité", "%", "(aces − fautes) / services"], ["fautes", "Fautes", "%", "Moins = mieux"], ["volume_par_set", "Services par set"]],
    rec: [["positive", "Réception positive", "%"], ["parfaite", "Réception parfaite", "%"], ["fautes", "Fautes", "%", "Moins = mieux"], ["volume_par_set", "Réceptions par set"]],
    con: [["contres_par_set", "Contres par set"], ["part_des_points", "Part de ses points", "%"]],
    pts: [["points_par_set", "Points par set"], ["points_par_match", "Points par match"]],
    pre: [["sets", "Sets joués"], ["matchs", "Matchs joués"], ["sets_par_match", "Sets par match"]],
    def: [["defenses_par_set", "Défenses par set"]], pas: [["passes_par_set", "Passes décisives par set"]]
  };
  var qualitesLues = {};
  function chargerQualites(l) {
    if (!l || !l.id || (l.id in qualitesLues)) return;
    qualitesLues[l.id] = null;
    db.from("ligue_joueurs").select("qualites, saisons_detail").eq("id", l.id).maybeSingle().then(function (r) {
      qualitesLues[l.id] = r.error || !r.data ? {} : { qualites: r.data.qualites || null, saisons: r.data.saisons_detail || null };
    }, function () { qualitesLues[l.id] = {}; }).then(function () { if (!enSaisie()) router(); });
  }
  // Saisons du joueur pour le radar : celle en cours (notes de l'appli), puis les passées (complètes si lues, sinon allégées)
  function saisonsRadar(l) {
    var q = qualitesLues[l.id] || {}, cours = saisonCourante();
    var liste = [{ saison: cours, ligue: l.ligue, club: RC.equipeLnv(l), notes: l.notesAppli || {}, qualites: q.qualites || null, stats: l.stats, cours: true }];
    var passees = (q.saisons && q.saisons.length ? q.saisons : RC.saisonsLnv(l)).filter(function (x) { return String(x.saison || "").replace("/", "-") !== cours; });
    passees.forEach(function (x) { liste.push({ saison: String(x.saison || x.season).replace("/", "-"), ligue: x.ligue || null, club: x.club || null, notes: x.notes || {}, qualites: x.qualites || null, stats: x.stats || x }); });
    return liste.sort(function (a, b) { return b.saison.localeCompare(a.saison); });
  }
  function valeurBrute(v, unite) {
    if (v == null || v === "") return "non publié";
    var n = Math.round(+v * 10) / 10;
    return n.toLocaleString("fr-FR") + (unite === "%" ? " %" : "");
  }
  function profil6(l) {
    var toutes = saisonsRadar(l), cles = S.radar6 && S.radar6.id === l.id ? S.radar6 : (S.radar6 = { id: l.id, saison: toutes[0].saison, axe: null });
    var e = toutes.filter(function (x) { return x.saison === cles.saison; })[0] || toutes[0];
    var notes = e.notes || {}, qual = e.qualites || {};
    var us = /^US/.test(e.ligue || l.ligue || "");
    // Moyenne du poste dans sa ligue (saison en cours seulement : les autres saisons ne sont pas lues pour tous)
    var pairs = e.cours ? S.ligue.filter(function (x) { return x.ligue === l.ligue && RC.profilIdLnv(x) === RC.profilIdLnv(l) && x.notesAppli && x.notesAppli.gen; }) : [];
    var moy = {};
    AXES6.forEach(function (a) { var v = pairs.map(function (x) { return x.notesAppli[a[0]]; }).filter(function (v) { return v != null; }); moy[a[0]] = v.length ? Math.round(v.reduce(function (s, b) { return s + b; }, 0) / v.length) : null; });
    var extra = ["def", "pas"].filter(function (k) { return qual[k] && Object.keys(qual[k]).some(function (c) { return qual[k][c] && qual[k][c].note != null; }); });
    var axe = cles.axe && (notes[cles.axe] != null || extra.indexOf(cles.axe) >= 0 || qual[cles.axe]) ? cles.axe : (AXES6.filter(function (a) { return notes[a[0]] != null; })[0] || AXES6[0])[0];
    var choisir = function (k) { S.radar6.axe = k; router(); };

    // Le radar
    var T = 360, C = T / 2, R = 128, n = AXES6.length;
    var pt = function (i, v) { var a = -Math.PI / 2 + i * 2 * Math.PI / n, r = R * Math.max(0, Math.min(1, (v - 40) / 60)); return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
    var s = svg("svg", { viewBox: "0 0 " + T + " " + T, class: "radar", role: "img", "aria-label": "Radar à 6 axes" });
    var defs = svg("defs"), g1 = svg("radialGradient", { id: "rg-j" });
    [["0%", ".15"], ["100%", ".55"]].forEach(function (x) { g1.appendChild(svg("stop", { offset: x[0], "stop-color": "#ff2d3d", "stop-opacity": x[1] })); });
    defs.appendChild(g1); s.appendChild(defs);
    [55, 70, 85, 100].forEach(function (v) { s.appendChild(svg("polygon", { class: "r-grille", points: AXES6.map(function (x, i) { return pt(i, v).join(","); }).join(" ") })); });
    AXES6.forEach(function (x, i) { var p = pt(i, 100); s.appendChild(svg("line", { class: "r-axe" + (notes[x[0]] == null ? " gris" : "") + (x[0] === axe ? " choisi" : ""), x1: C, y1: C, x2: p[0], y2: p[1] })); });
    var forme = function (vals, cls) {
      var ok = AXES6.map(function (x, i) { return i; }).filter(function (i) { return vals[AXES6[i][0]] != null; });
      if (ok.length >= 2) s.appendChild(svg(ok.length >= 3 ? "polygon" : "polyline", { class: cls, points: ok.map(function (i) { return pt(i, vals[AXES6[i][0]]).join(","); }).join(" ") }));
    };
    if (pairs.length) forme(moy, "r-moy");
    forme(notes, "r-joueur");
    AXES6.forEach(function (x, i) { if (notes[x[0]] != null) { var q = pt(i, notes[x[0]]); s.appendChild(svg("circle", { class: "r-point", cx: q[0], cy: q[1], r: 4 })); } });
    var etiq = el("div", { class: "r-etiquettes" }, AXES6.map(function (x, i) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n, v = notes[x[0]], m = moy[x[0]];
      return el("button", { type: "button", class: "r-lib r6-lib" + (v == null ? " gris" : "") + (x[0] === axe ? " choisi" : ""), style: "left:" + (50 + 45 * Math.cos(a)) + "%;top:" + (50 + 45 * Math.sin(a)) + "%",
        title: v == null ? "Sans objet ou non publié pour ce joueur" : "Voir le détail : " + x[1], onclick: function () { choisir(x[0]); } }, [
        el("span", { class: "r-nom", text: x[1] }),
        el("span", { class: "r-vals" }, [el("b", { class: v != null && m != null && v >= m ? "mieux" : "", text: v == null ? "—" : String(v) }), pairs.length ? el("i", { text: m == null ? "—" : String(m) }) : null])]);
    }));
    var centre = notes.gen != null ? el("div", { class: "r6-centre" }, [el("b", { class: "mono", text: String(notes.gen) }), el("span", { text: "note" })]) : null;

    // Le détail de l'axe choisi
    var crit = CRITERES[axe] || [], qa = qual[axe] || {};
    var lignes = crit.map(function (c) {
      var x = qa[c[0]] || {}, note = x.note;
      return el("li", { class: "r6-crit" + (note == null ? " vide" : ""), title: c[3] || null }, [
        el("span", { class: "r6-crit-nom", text: c[1] }),
        el("i", { class: "r6-barre" }, [el("i", { style: "--w:" + (note != null ? Math.max(4, (note - 45) / 50 * 100) : 0) + "%" })]),
        el("b", { class: "mono", text: note == null ? "—" : String(note) }),
        el("small", { class: "mono", text: valeurBrute(x.valeur, c[2]) })]);
    });
    var sansQualites = !e.qualites;
    var detail = el("div", { class: "r6-detail" }, [
      el("div", { class: "r6-detail-tete" }, [el("h4", { text: NOMS_AXES[axe] }), el("b", { class: "mono", text: notes[axe] != null ? String(notes[axe]) : "—" })]),
      axe === "rec" && us ? el("p", { class: "muet", text: "États-Unis : la réception n'est pas publiée par la NCAA, cet axe vient des défenses." }) : null,
      qualitesLues[l.id] === null ? chargementBloc("Chargement du détail…")
        : sansQualites ? el("p", { class: "muet", text: e.cours ? "Détail pas encore envoyé par l'appli du club pour ce joueur." : "Détail de cette saison reçu à la prochaine synchro complète (le lundi)." })
        : el("ul", { class: "r6-crits" }, lignes),
      el("div", { class: "r6-axes" }, AXES6.map(function (x) { return x[0]; }).concat(extra).map(function (k) {
        return el("button", { type: "button", class: "puce" + (k === axe ? " actif" : ""), text: NOMS_AXES[k] + (notes[k] != null ? " " + notes[k] : ""), onclick: function () { choisir(k); } });
      })),
      el("p", { class: "r6-aide", text: "Note de 50 (dernier) à 95 (premier) parmi les joueurs de sa ligue cette saison-là ; la valeur brute est en dessous. Pour les fautes et les contres subis, 95 = le moins." })
    ]);

    // Choix de la saison et courbe de la note générale
    var choixSaisons = toutes.length > 1 ? el("div", { class: "segments r6-saisons", role: "group", "aria-label": "Saison" }, toutes.map(function (x) {
      return el("a", { href: "javascript:void 0", class: x.saison === e.saison ? "actif" : "", onclick: function (ev) { ev.preventDefault(); S.radar6.saison = x.saison; router(); } },
        [x.saison.replace(/^20(\d\d)-20(\d\d)$/, "$1-$2"), x.notes && x.notes.gen != null ? el("em", { text: String(x.notes.gen) }) : null]);
    })) : null;
    var points = toutes.slice().reverse().filter(function (x) { return x.notes && x.notes.gen != null; });
    var courbe = null;
    if (points.length >= 2) {
      var W = 220, H = 56, px = function (i) { return 10 + i * (W - 20) / (points.length - 1); }, py = function (v) { return H - 8 - (v - 50) / 45 * (H - 18); };
      var cs = svg("svg", { viewBox: "0 0 " + W + " " + H, class: "r6-courbe", role: "img", "aria-label": "Note générale par saison" });
      cs.appendChild(svg("polyline", { class: "r6-ligne", points: points.map(function (x, i) { return px(i) + "," + py(x.notes.gen); }).join(" ") }));
      points.forEach(function (x, i) { var c = svg("circle", { class: "r6-pt" + (x.saison === e.saison ? " choisi" : ""), cx: px(i), cy: py(x.notes.gen), r: 3.5 }); var t = svg("title"); t.textContent = x.saison + " : " + x.notes.gen; c.appendChild(t); cs.appendChild(c); });
      courbe = el("div", { class: "r6-courbe-cadre" }, [el("span", { text: "Note générale, saison après saison" }), cs]);
    }
    var horsLigne = e.ligue && e.ligue !== l.ligue ? " (" + RC.ligueCourte(e.ligue) + (e.club ? ", " + e.club : "") + ")" : e.club && !e.cours ? " (" + e.club + ")" : "";
    return el("div", { class: "r6" }, [
      el("div", { class: "r6-haut" }, [choixSaisons, courbe]),
      el("div", { class: "profil" }, [
        el("div", { class: "radar-cadre" }, [el("div", { class: "radar-zone" }, [s, centre, etiq]),
          el("p", { class: "radar-legende" }, [el("span", { class: "lg-j", text: RC.nomLnv(l) + " · " + e.saison + horsLigne }), pairs.length ? el("span", { class: "lg-m", text: "Moyenne du poste dans sa ligue (" + pairs.length + ")" }) : null])]),
        detail])
    ]);
  }
  // Clubs, équipe nationale, sélections envoyés par l'appli du club (§ 4 ter)
  function infosAppli(l) {
    var d = l.detail || {};
    return { clubs: Array.isArray(d.clubs) ? d.clubs : [], equipe: d.equipe_nationale, selections: d.selections != null ? +d.selections : null, inter: d.international || null };
  }
  function classeCapa(v) { return v == null ? "vide" : v >= 16 ? "haut" : v >= 11 ? "bon" : v >= 6 ? "moyen" : "bas"; }
  function grilleCapacites(l, suivi, autre) {
    var familles = RC.axesLnv(l).map(function (f) { return [f.nom, f.m.map(function (x) { return x[0]; }).concat(f.cle === "pro" ? [] : f.main)]; }).concat([["Qualités observées", RC.MAIN_COMMUN]]);
    return el("div", { class: "capacites" }, familles.map(function (fam) {
      return el("div", { class: "capa-famille" }, [el("h4", { text: fam[0] }), el("ul", {}, fam[1].map(function (cle) {
        var c = RC.CAPACITES[cle], v = RC.noteCapacite(l, cle, suivi), w = autre ? RC.noteCapacite(autre, cle, null) : null;
        var perso = suivi && suivi.donnees && suivi.donnees.capacites && suivi.donnees.capacites[cle] != null;
        var est = v == null && c[2] ? RC.estimeCapacite(l, cle) : null;
        return el("li", { title: c[1] + (perso ? " (note du club)" : est ? " : estimé d'après " + est.de.join(", ") : "") }, [
          el("span", {}, [c[0], perso ? el("i", { class: "capa-club", text: "club" }) : null]),
          w != null ? el("small", { class: "capa-autre mono", text: String(w) }) : null,
          est ? el("b", { class: "capa-v estime " + classeCapa(est.v), text: "≈" + est.v }) : el("b", { class: "capa-v " + classeCapa(v), text: v == null ? "—" : String(v) })
        ]);
      }))]);
    }));
  }
  function statsSaison(l) {
    var c = RC.chiffres(l);
    if (!c.s && RC.statsNonPubliees(l)) return el("p", { class: "muet", text: "Statistiques non publiées : la fédération tchèque ne permet pas de les lire cette saison." });
    var tuile = function (lib, v, suff) { return el("div", { class: "tuile" }, [el("b", { class: "mono", text: v == null ? "—" : v + (suff || "") }), el("span", { text: lib })]); };
    return el("div", { class: "tuiles" }, [tuile("Matchs", c.m), tuile("Sets", c.s), tuile("Points", c.pts), tuile("Points / set", c.pps), tuile("Attaque", c.att, " %"),
      tuile("Réception +", c.rec, " %"), tuile("Aces", c.ace), tuile("Contres", c.blk == null ? null : Math.round(c.blk)), c.dig != null ? tuile("Défenses", c.dig) : null, c.ast != null ? tuile("Passes déc.", c.ast) : null].filter(Boolean));
  }
  function tableSaisons(liste) {
    var cols = [["Saison", function (x) { return x.saison || x.season; }], ["Club", function (x) { return x.club || x.equipe || ""; }]].concat(liste.some(function (x) { return x.ligue; }) ? [["Ligue", function (x) { return x.ligue ? RC.nomLigue(x.ligue) : ""; }]] : []).concat([ ["Sets", function (x) { var t = x.stats || x; return t.s != null ? t.s : t.sets; }],
      ["Points", function (x) { var t = x.stats || x; return t.pts != null ? t.pts : t.points; }], ["Aces", function (x) { var t = x.stats || x; return t.ace != null ? t.ace : t.aces; }], ["Contres", function (x) { var t = x.stats || x; return t.blk != null ? t.blk : t.contres; }]]);
    return el("div", { class: "table-defile" }, [el("table", { class: "table" }, [el("thead", {}, [el("tr", {}, cols.map(function (c) { return el("th", { text: c[0] }); }))]),
      el("tbody", {}, liste.map(function (x) { return el("tr", {}, cols.map(function (c) { var v = c[1](x); return el("td", { text: v == null || v === "" ? "—" : String(v) }); })); }))])]);
  }
  var JEUNES = /(moins de|under|\bu ?\d{2}\b|junior|jeunes|youth|espoir|universit)/i;
  function blocParcours(l) {
    var carr = parcours[l.id], rch = l.recherche || {};
    if (carr == null) return chargementBloc("Chargement du parcours…");
    var annees = function (c) { return c.debut && c.fin ? (c.debut === c.fin ? String(c.debut) : c.debut + " – " + c.fin) : c.debut ? "depuis " + c.debut : c.fin ? "jusqu'en " + c.fin : "—"; };
    var vus = {}, clubs = carr.filter(function (c) { return !c.selection; }).sort(function (x, y) { return (y.debut || 0) - (x.debut || 0); })
      .filter(function (c) { var k = RC.sansAccent(c.club) + "|" + (c.debut || ""); if (vus[k]) return false; vus[k] = 1; return true; });
    var actuel = RC.equipeLnv(l);
    var proche = function (x, y) { x = RC.sansAccent(x); y = RC.sansAccent(y); return !!x && !!y && (x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0); };
    if (actuel) { clubs = clubs.filter(function (c) { return !(proche(c.club, actuel) && (!c.fin || c.fin >= new Date().getFullYear() - 1)); }); clubs.unshift({ club: actuel, actuel: true }); }
    // L'appli du club envoie ses clubs (saisons connues, tournois FIVB / CEV), son équipe nationale et ses sélections :
    // en premier (7 décembre 2026) ; Wikidata complète avec les clubs plus anciens.
    var ap = infosAppli(l);
    var saisonsTexte = function (t) { t = (t || []).slice().sort(); if (!t.length) return "—"; var a = t[0].slice(0, 4), b = t[t.length - 1].slice(5); return t.length === 1 ? t[0] : a + " – " + b; };
    if (ap.clubs.length) {
      var deAppli = ap.clubs.map(function (c) { var t = (c.saisons || []).slice().sort(); return { club: c.club, ligue: c.ligue, saisons: t, fin: t.length ? +t[t.length - 1].slice(5) : null, appli: true }; });
      var plusAnciens = clubs.filter(function (c) { return !c.actuel && !deAppli.some(function (x) { return proche(x.club, c.club); }); });
      clubs = deAppli.concat(plusAnciens).sort(function (x, y) { return (y.fin || y.debut || 0) - (x.fin || x.debut || 0); });
      clubs[0].actuel = proche(clubs[0].club, actuel) || clubs[0].saisons && clubs[0].saisons.indexOf(saisonCourante()) >= 0;
    }
    var selA = carr.filter(function (c) { return c.selection && !JEUNES.test(c.club); });
    var mNb = /(\d+) sélections?\b/.exec(rch.faits || "");
    var nbWd = selA.reduce(function (t, c) { return t + (c.matchs || 0); }, 0);
    var nbFivb = ap.selections != null && ap.selections > 0 ? ap.selections : null;
    var nb = nbFivb || (rch.selection && rch.selection.nb ? rch.selection.nb : mNb ? +mNb[1] : nbWd || null);
    var inter = !!(ap.inter || ap.equipe || selA.length || (rch.selection && rch.selection.pays));
    var pays = ap.inter && ap.inter.pays ? (RC.paysDe(ap.inter.pays) || { nom: ap.inter.pays }).nom : rch.selection && rch.selection.pays ? rch.selection.pays : selA.length ? selA[0].club : null;
    var tournois = ap.inter && Array.isArray(ap.inter.tournois) ? ap.inter.tournois.slice().sort(function (x, y) { return (y.annee || 0) - (x.annee || 0); }) : [];
    var det = ap.inter && ap.inter.selections_detail;
    var texteNb = nb ? nb + " sélection" + (nb > 1 ? "s" : "") + (nbFivb ? " selon la FIVB" : "") : "nombre non publié";
    return el("div", { class: "parcours" }, [
      el("div", { class: "inter" + (inter ? " oui" : "") }, [el("b", { text: inter ? "International" : ap.equipe === false ? "Pas en équipe nationale récemment" : "Pas de sélection A connue" }),
        el("span", { text: inter ? (pays ? pays + " · " : "") + texteNb : ap.equipe === false ? "Aucun grand tournoi FIVB ou CEV depuis 2023 (pas forcément jamais international)" : "Aucune sélection A dans nos sources" })]),
      det && (det.jeux_olympiques || det.championnats_du_monde) ? el("p", { class: "muet", text: [det.jeux_olympiques ? det.jeux_olympiques + " aux Jeux olympiques" : null, det.championnats_du_monde ? det.championnats_du_monde + " aux championnats du monde" : null, det.autres ? det.autres + " autres" : null].filter(Boolean).join(", ") + " (selon la FIVB)." }) : null,
      tournois.length ? el("div", { class: "tournois" }, tournois.slice(0, 10).map(function (t) { return el("span", { class: "puce-tournoi", text: t.nom + (t.annee && String(t.nom).indexOf(String(t.annee)) < 0 ? " " + t.annee : "") }); })) : null,
      el("ol", { class: "frise" }, clubs.map(function (c) {
        return el("li", { class: c.actuel ? "actuel" : "" }, [el("span", { class: "mono", text: c.actuel ? "Aujourd'hui" : c.appli ? saisonsTexte(c.saisons) : annees(c) }),
          el("b", { text: c.club }), c.ligue ? el("em", { text: RC.ligueCourte(c.ligue) }) : c.appli && !c.saisons.length ? el("em", { text: "déclaré par la fédération" }) : null]);
      })),
      clubs.length <= 1 ? el("p", { class: "muet", text: "Anciens clubs inconnus de nos sources pour ce joueur." }) : null
    ]);
  }
  function blocContrat(j) {
    var d = j.donnees || {}, ag = d.agent || {};
    var ligne = function (lib, v, lien) { return v ? el("div", {}, [el("dt", { text: lib }), el("dd", {}, [lien ? el("a", { href: lien, text: v }) : v])]) : null; };
    var lignes = [ligne("Prix demandé", j.prix ? euros(j.prix) + " net / mois" + (d.mois ? " sur " + d.mois + " mois" : "") : null), ligne("Total saison", j.prix && d.mois ? euros(j.prix * d.mois) : null),
      ligne("Avantages", d.avantages), ligne("Fin de contrat", d.fin_contrat), ligne("Agent", [ag.nom, ag.agence].filter(Boolean).join(" · ")),
      ligne("Téléphone agent", ag.tel, lienTel(ag.tel)), ligne("E-mail agent", ag.email, ag.email ? "mailto:" + ag.email : null), ligne("Commission", ag.frais),
      ligne("Téléphone joueur", d.tel, lienTel(d.tel)), ligne("Repéré par", d.source), ligne("Volleybox", lienSur(d.volleybox) ? "Profil" : null, lienSur(d.volleybox))].filter(Boolean);
    return lignes.length ? el("dl", { class: "infos" }, lignes) : el("p", { class: "muet", text: "Rien de noté pour l'instant. « Modifier la fiche » pour ajouter le prix demandé, l'agent, la fin de contrat." });
  }
  var TYPES = { appel: "Appel", message: "Message", rdv: "Rencontre", match: "Vu en match", video: "Vidéo regardée", note: "Note" };
  function blocEchanges(j) {
    var d = j.donnees || {}, liste = Array.isArray(d.echanges) ? d.echanges : [];
    var type = el("select", { "aria-label": "Type" }, Object.keys(TYPES).map(function (t) { return el("option", { value: t, text: TYPES[t] }); }));
    var texte = el("textarea", { rows: "2", placeholder: "Ce qui s'est dit, ce que tu as vu…", "aria-label": "Échange" });
    var suite = el("input", { type: "text", value: j.prochaine_action || "", placeholder: "Prochaine action (ex. Rappeler son agent)", "aria-label": "Prochaine action" });
    var suiteLe = el("input", { type: "date", value: j.prochaine_action_le || "", "aria-label": "Pour le" });
    var form = el("form", { class: "echange-form" }, [el("div", { class: "rangee" }, [type, texte]), el("div", { class: "rangee" }, [suite, suiteLe, el("button", { type: "submit", class: "btn-principal petit", text: "Noter" })])]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var t = texte.value.trim(), maj = { prochaine_action: suite.value.trim() || null, prochaine_action_le: suiteLe.value || null };
      if (!t && maj.prochaine_action === (j.prochaine_action || null) && maj.prochaine_action_le === (j.prochaine_action_le || null)) { toast("Écris ce qui s'est dit, ou la prochaine action"); return; }
      if (t) maj.donnees = Object.assign({}, d, { echanges: [{ le: new Date().toISOString(), type: type.value, texte: t, par: S.moi }].concat(liste) });
      if (t && j.statut === "repere" && /appel|message|rdv/.test(type.value)) maj.statut = "contacte";
      document.activeElement && document.activeElement.blur();
      enregistrer(j, maj).then(function () { toast(t ? "Échange noté" : "Prochaine action mise à jour"); });
    });
    return el("div", { class: "echanges" }, [form, liste.length ? el("ol", { class: "fil" }, liste.map(function (e) {
      return el("li", {}, [el("span", { class: "fil-type", text: TYPES[e.type] || "Note" }), el("p", { text: e.texte }),
        el("small", { text: [e.par ? nomMembre(e.par) : null, e.le ? quand(new Date(e.le)) : null].filter(Boolean).join(" · ") })]);
    })) : el("p", { class: "muet", text: "Aucun échange noté." })]);
  }

  // ---------- Édition d'une fiche (panneau) ----------
  function ouvrirEdition(j) {
    var d = j.donnees || {}, ag = d.agent || {}, l = lnvDe(j);
    var champ = function (lib, input, large) { return el("label", { class: "champ" + (large ? " large" : "") }, [el("span", { text: lib }), input]); };
    var saisie = function (v, ph, type) { return el("input", { type: type || "text", value: v == null ? "" : v, placeholder: ph || "", step: type === "number" ? "any" : null, inputmode: type === "number" ? "decimal" : null }); };
    var choix = function (liste, v, vide) { return el("select", {}, [el("option", { value: "", text: vide })].concat(liste.map(function (x) { return el("option", { value: x[0], selected: x[0] === v, text: x[1] }); }))); };
    var zone = function (v, ph) { var t = el("textarea", { rows: "3", placeholder: ph }); t.value = v || ""; return t; };
    var f = {
      prenom: saisie(j.prenom, "Prénom"), nom: saisie(j.nom, "Nom"), poste: choix(RC.POSTES.map(function (p) { return [p.id, p.nom]; }), j.poste, "À préciser"),
      statut: choix(RC.STATUTS.map(function (s) { return [s.id, s.nom]; }), j.statut, "Statut"),
      naissance: saisie(d.naissance, "", "date"), age: saisie(d.age, "Ex. 24", "number"), nationalite: saisie(d.nationalite, "Ex. FRA ou Française"),
      taille: saisie(d.taille, "Ex. 198", "number"), main: choix([["droitier", "Droitier"], ["gaucher", "Gaucher"]], d.main, "—"),
      attaque: saisie(d.attaque, "Ex. 345", "number"), contre: saisie(d.contre, "Ex. 325", "number"),
      equipe: saisie(d.equipe, "Ex. VB Calais"), division: saisie(d.division, "Ex. Nationale 1"), fin_contrat: saisie(d.fin_contrat, "Ex. juin 2027"),
      volleybox: saisie(d.volleybox, "https://volleybox.net/…", "url"), source: saisie(d.source, "Ex. son agent, vu contre Tourcoing"),
      prix: saisie(j.prix, "Ex. 1 500", "number"), mois: saisie(d.mois, "Ex. 8", "number"), avantages: saisie(d.avantages, "Ex. logement, voiture"),
      tel: saisie(d.tel, "06 …", "tel"), ag_nom: saisie(ag.nom, "Prénom Nom"), ag_agence: saisie(ag.agence, "Agence"), ag_tel: saisie(ag.tel, "06 …", "tel"),
      ag_email: saisie(ag.email, "Adresse e-mail", "email"), frais: saisie(ag.frais, "Ex. 10 %"),
      forts: zone(d.points_forts, "Ex. service puissant, leader"), faibles: zone(d.points_faibles, "Ex. contre à travailler"), notes: zone(d.notes, "Caractère, situation, projet…")
    };
    var photo = d.photo || null, cadrePhoto = el("div", { class: "edit-photo" });
    var dessinerPhoto = function () {
      var src = photo || (l && l.photo) || null;
      cadrePhoto.replaceChildren(src ? el("img", { src: src, alt: "", referrerpolicy: "no-referrer" }) : el("span", { text: initiales(j.prenom, j.nom) }),
        el("div", {}, [el("button", { type: "button", class: "btn-secondaire petit", text: src ? "Changer la photo" : "Ajouter une photo", onclick: function () { choisirPhoto(function (x) { photo = x; dessinerPhoto(); }); } }),
          photo ? el("button", { type: "button", class: "btn-lien", text: "Retirer", onclick: function () { photo = null; dessinerPhoto(); } }) : null]));
    };
    dessinerPhoto();
    var capa = Object.assign({}, d.capacites || {}), champsCapa = {}, blocCapa = el("div", { class: "edit-capa" });
    var dessinerCapa = function () {
      Object.keys(champsCapa).forEach(function (k) { if (champsCapa[k].value !== "") capa[k] = champsCapa[k].value; else delete capa[k]; });
      champsCapa = {};
      var prof = RC.PROFILS[f.poste.value] || RC.PROFILS.attaquant;
      var groupes = prof.map(function (fam) { return [fam.nom, fam.m.map(function (x) { return x[0]; }).concat(fam.cle === "pro" ? [] : fam.main)]; }).concat([["Qualités observées", RC.MAIN_COMMUN]]);
      blocCapa.replaceChildren.apply(blocCapa, groupes.map(function (g) {
        return el("div", { class: "edit-capa-groupe" }, [el("p", { class: "edit-sous", text: g[0] }), el("div", { class: "grille" }, g[1].map(function (cle) {
          var c = RC.CAPACITES[cle], calc = !c[2] && l && l.capa ? l.capa[cle] : null;
          champsCapa[cle] = el("input", { type: "number", min: "1", max: "20", step: "1", inputmode: "numeric", value: capa[cle] == null ? "" : capa[cle], placeholder: calc != null ? calc + " calculé" : "/20", title: c[1] });
          return champ(c[0], champsCapa[cle]);
        }))]);
      }));
    };
    f.poste.addEventListener("change", dessinerCapa); dessinerCapa();
    var sourceCapa = saisie(capa.source, "Ex. vu en vidéo, avis de son ancien coach");
    var videos = (d.videos || []).slice(), blocVideos = el("div", { class: "edit-videos" });
    var dessinerVideos = function () {
      blocVideos.replaceChildren.apply(blocVideos, videos.map(function (v, i) {
        var t = el("input", { type: "text", value: v.titre || "", placeholder: "Titre" }), u = el("input", { type: "url", value: v.url || "", placeholder: "https://…" });
        t.addEventListener("input", function () { v.titre = t.value; }); u.addEventListener("input", function () { v.url = u.value; });
        return el("div", { class: "rangee" }, [t, u, el("button", { type: "button", class: "btn-lien", text: "Retirer", onclick: function () { videos.splice(i, 1); dessinerVideos(); } })]);
      }).concat([el("button", { type: "button", class: "btn-secondaire petit", text: "+ Ajouter une vidéo", onclick: function () { videos.push({}); dessinerVideos(); } })]));
    };
    dessinerVideos();
    var rchJ = (l && l.recherche) || {}, saisonsR = editeurSaisons(rchJ.saisons || []);
    var faitsR = el("textarea", { rows: "5", placeholder: "Sélections, titres, blessures publiées (avec le lien), sources…" }); faitsR.value = rchJ.faits || "";
    var section = function (t, enfants) { return el("fieldset", { class: "edit-section" }, [el("legend", { text: t })].concat(enfants)); };
    var grille = function (enfants) { return el("div", { class: "grille" }, enfants); };
    var form = el("form", { class: "edition" }, [
      el("header", { class: "edition-tete" }, [el("h2", { text: nomJoueur(j) }), el("button", { type: "button", class: "fermer", "aria-label": "Fermer", text: "×", onclick: fermer })]),
      el("div", { class: "edition-corps" }, [
        section("Joueur", [cadrePhoto, grille([champ("Prénom", f.prenom), champ("Nom", f.nom), champ("Poste", f.poste), champ("Statut", f.statut), champ("Date de naissance", f.naissance), champ("Âge (sans date)", f.age), champ("Nationalité", f.nationalite), champ("Téléphone", f.tel)])]),
        section("Profil sportif", [grille([champ("Taille (cm)", f.taille), champ("Main", f.main), champ("Hauteur d'attaque", f.attaque), champ("Hauteur au contre", f.contre), champ("Équipe actuelle", f.equipe), champ("Division", f.division), champ("Fin de contrat", f.fin_contrat), champ("Repéré par", f.source), champ("Profil Volleybox", f.volleybox, true)])]),
        section("Ce qu'il apporte", [champ("Points forts", f.forts, true), champ("À travailler", f.faibles, true)]),
        section("Capacités sur 20", [el("p", { class: "edit-aide", text: "20 = exceptionnel, 10 = dans la moyenne du niveau. Une case vide garde la note calculée sur ses statistiques." }), blocCapa, champ("D'où viennent ces notes", sourceCapa, true)]),
        l ? section("Saisons dans ses anciens clubs", [saisonsR.bloc]) : null,
        l ? section("Faits, sélections et sources", [faitsR]) : null,
        section("Vidéos", [blocVideos]),
        section("Conditions demandées", [grille([champ("Prix (€ net / mois)", f.prix), champ("Nombre de mois", f.mois), champ("Avantages", f.avantages, true)])]),
        section("Agent", [grille([champ("Nom", f.ag_nom), champ("Agence", f.ag_agence), champ("Téléphone", f.ag_tel), champ("E-mail", f.ag_email), champ("Commission", f.frais, true)])]),
        section("Notes", [champ("Notes libres", f.notes, true)])
      ]),
      el("footer", { class: "edition-pied" }, [
        el("button", { type: "button", class: "btn-lien danger", text: "Supprimer la fiche", onclick: function () {
          if (!S.proprio) {
            if (!confirm("Demander à Antonin de supprimer la fiche de « " + nomJoueur(j) + " » ?")) return;
            db.from("joueurs").delete().eq("id", j.id).then(verifier).then(function () { fermer(); toast("Suppression envoyée à Antonin pour validation"); });
            return;
          }
          if (!confirm("Supprimer la fiche de « " + nomJoueur(j) + " » ? Ses échanges et notes seront perdus.")) return;
          db.from("joueurs").delete().eq("id", j.id).then(verifier).then(function () { S.joueurs = S.joueurs.filter(function (x) { return x.id !== j.id; }); fermer(); toast("Fiche supprimée"); aller("#/suivis"); });
        } }),
        el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: fermer }),
        el("button", { type: "submit", class: "btn-principal", text: "Enregistrer" })
      ])
    ]);
    // Documents analysés par l'IA (même module que le cockpit : assets/documents-ia.js), en haut de la fiche
    var CLES_SAISON_IA = { saison: "saison", club: "club", ligue: "ligue", m: "matchs", s: "sets", pts: "points", att_pc: "attaque_pc", ace: "aces", blk: "contres", source: "source" };
    if (window.DocumentsIA) form.querySelector(".edition-corps").prepend(window.DocumentsIA({
      db: db, capacites: RC.CAPACITES, invite: !S.proprio, classeBouton: { plein: "btn-principal petit", texte: "btn-lien" },
      qualite: function (cle) { return champsCapa[cle] || null; }, sourceCapa: sourceCapa,
      champs: { prenom: f.prenom, nom: f.nom, poste: f.poste, nationalite: f.nationalite, date_naissance: f.naissance, age: f.age, taille: f.taille, main: f.main,
        hauteur_attaque: f.attaque, hauteur_contre: f.contre, club_actuel: f.equipe, division: f.division, fin_contrat: f.fin_contrat, volleybox: f.volleybox,
        telephone: f.tel, agent_nom: f.ag_nom, agent_agence: f.ag_agence, agent_telephone: f.ag_tel, agent_email: f.ag_email, agent_commission: f.frais,
        prix_mensuel: f.prix, nombre_mois: f.mois, avantages: f.avantages },
      saisons: l ? { editeur: saisonsR, cles: CLES_SAISON_IA } : null,
      textes: { points_forts: f.forts, points_faibles: f.faibles, faits: l ? faitsR : f.notes },
      joueur: function () { return { nom: [f.prenom.value, f.nom.value].filter(Boolean).join(" ") || nomJoueur(j), poste: f.poste.value || null, club: f.equipe.value || (l && l.club) || null, annee: l && l.annee || null }; }
    }));
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = function (i) { var x = i.value.trim(); return x === "" ? null : x; };
      var n = function (i) { var x = i.value.trim().replace(",", "."); return x === "" || isNaN(+x) ? null : +x; };
      var donnees = Object.assign({}, d, {
        naissance: v(f.naissance), age: n(f.age), nationalite: v(f.nationalite), tel: v(f.tel), taille: n(f.taille), main: v(f.main), attaque: n(f.attaque), contre: n(f.contre),
        equipe: v(f.equipe), division: v(f.division), fin_contrat: v(f.fin_contrat), source: v(f.source), volleybox: lienSur(v(f.volleybox)), mois: n(f.mois), avantages: v(f.avantages),
        agent: { nom: v(f.ag_nom), agence: v(f.ag_agence), tel: v(f.ag_tel), email: v(f.ag_email), frais: v(f.frais) },
        points_forts: v(f.forts), points_faibles: v(f.faibles), notes: v(f.notes), photo: photo,
        videos: videos.filter(function (x) { return lienSur(x.url); }).map(function (x) { return { titre: (x.titre || "").trim() || null, url: lienSur(x.url) }; })
      });
      var nc = {}; Object.keys(champsCapa).forEach(function (k) { var x = n(champsCapa[k]); if (x != null) nc[k] = Math.max(1, Math.min(20, Math.round(x))); });
      if (v(sourceCapa)) nc.source = v(sourceCapa);
      donnees.capacites = Object.keys(nc).length ? nc : null;
      Object.keys(donnees).forEach(function (k) { if (donnees[k] == null) delete donnees[k]; });
      fermer();
      if (l) { var ns = saisonsR.valeurs(), nf = v(faitsR); if (!memesSaisons(ns, rchJ.saisons) || (nf || null) !== (rchJ.faits || null)) enregistrerRecherche(l, { saisons: ns, faits: nf }); }
      enregistrer(j, { prenom: v(f.prenom), nom: v(f.nom) || j.nom, poste: v(f.poste), statut: f.statut.value || "repere", prix: n(f.prix), donnees: donnees }).then(function () { toast("Fiche enregistrée"); });
    });
    var couche = $("couche");
    function fermer() { couche.classList.remove("ouverte"); document.body.classList.remove("fige"); setTimeout(function () { couche.replaceChildren(); }, 250); document.removeEventListener("keydown", echap); }
    function echap(ev) { if (ev.key === "Escape") fermer(); }
    document.addEventListener("keydown", echap);
    couche.replaceChildren(el("div", { class: "voile", onclick: fermer }), form);
    document.body.classList.add("fige");
    requestAnimationFrame(function () { couche.classList.add("ouverte"); });
  }
  function choisirPhoto(ok) {
    var champ = el("input", { type: "file", accept: "image/*", style: "position:fixed;left:-9999px" });
    champ.addEventListener("change", function () {
      var fi = champ.files && champ.files[0]; champ.remove(); if (!fi) return;
      var url = URL.createObjectURL(fi), img = new Image();
      img.onload = function () {
        var r = Math.min(1, 480 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)), c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = function () { toast("Image illisible"); };
      img.src = url;
    });
    document.body.appendChild(champ); champ.click();
  }

  // ---------- Recherche sourcée : saisons dans les anciens clubs, faits (comme le cockpit, 7 décembre 2026) ----------
  var COLS_SAISON = [["saison", "Saison", "2024-2025"], ["club", "Club", "Club"], ["ligue", "Ligue", "Ex. PL2"], ["m", "Matchs", ""], ["s", "Sets", ""], ["pts", "Points", ""],
    ["att_pc", "Attaque %", ""], ["ace", "Aces", ""], ["blk", "Contres", ""], ["source", "Source", "https://…"]];
  function tableRecherche(liste) {
    return el("div", { class: "table-defile" }, [el("table", { class: "table" }, [el("thead", {}, [el("tr", {}, COLS_SAISON.map(function (c) { return el("th", { text: c[1] }); }))]),
      el("tbody", {}, liste.slice().sort(function (a, b) { return String(b.saison || "").localeCompare(String(a.saison || "")); }).map(function (x) {
        return el("tr", {}, COLS_SAISON.map(function (c) {
          var v = x[c[0]];
          if (c[0] === "source") { var u = lienSur(v); return el("td", {}, [u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer", text: "Voir" }) : v ? String(v) : "—"]); }
          if (c[0] === "ligue" && v) v = RC.ligueCourte(v) || v;
          if (c[0] === "att_pc" && v != null && v !== "" && Math.abs(+v) < 1) v = Math.round(+v * 1000) / 10;   // efficacité américaine notée .108
          if (typeof v === "number") v = v.toLocaleString("fr-FR");
          return el("td", { text: v == null || v === "" ? "—" : String(v) + (c[0] === "att_pc" ? " %" : "") });
        }));
      }))])]);
  }
  function blocFaits(t) { return el("div", { class: "faits-texte" }, String(t).split(/\n+/).filter(Boolean).map(function (p) { return el("p", { text: p }); })); }
  // Éditeur de lignes de saisons (ajouter, retirer, modifier chaque case)
  function editeurSaisons(depart) {
    var lignes = (depart || []).map(function (x) { return Object.assign({}, x); }), bloc = el("div", { class: "edit-saisons" });
    var dessiner = function () {
      bloc.replaceChildren.apply(bloc, lignes.map(function (x, i) {
        return el("div", { class: "saison-ligne" }, COLS_SAISON.map(function (c) {
          var num = /^(m|s|pts|att_pc|ace|blk)$/.test(c[0]);
          var inp = el("input", { type: num ? "number" : "text", step: num ? "any" : null, inputmode: num ? "decimal" : null, value: x[c[0]] == null ? "" : x[c[0]], placeholder: c[2] || c[1], "aria-label": c[1], title: c[1] });
          inp.addEventListener("input", function () { x[c[0]] = inp.value; });
          return el("label", { class: "champ c-" + c[0] }, [el("span", { text: c[1] }), inp]);
        }).concat([el("button", { type: "button", class: "btn-lien", text: "Retirer", onclick: function () { lignes.splice(i, 1); dessiner(); } })]));
      }).concat([el("button", { type: "button", class: "btn-secondaire petit", text: "+ Ajouter une saison", onclick: function () { lignes.push({}); dessiner(); } })]));
    };
    dessiner();
    return { bloc: bloc,
      // Saison proposée par l'analyse de documents : complète la ligne de la même saison (cases vides seulement), sinon en ajoute une
      fusionner: function (v) {
        var meme = lignes.filter(function (x) {
          return String(x.saison || "").trim() === String(v.saison || "").trim() && (!x.club || !v.club || RC.sansAccent(x.club) === RC.sansAccent(v.club));
        })[0];
        if (!meme) lignes.push(Object.assign({}, v));
        else Object.keys(v).forEach(function (k) { if (meme[k] == null || String(meme[k]).trim() === "") meme[k] = v[k]; });
        dessiner();
      },
      valeurs: function () {
      return lignes.map(function (x) {
        var o = {};
        COLS_SAISON.forEach(function (c) { var v = String(x[c[0]] == null ? "" : x[c[0]]).trim(); if (v === "") return; o[c[0]] = /^(m|s|pts|att_pc|ace|blk)$/.test(c[0]) && !isNaN(+v.replace(",", ".")) ? +v.replace(",", ".") : v; });
        return o;
      }).filter(function (o) { return o.saison || o.club; });
    } };
  }
  // Écrit la recherche d'un joueur de championnat (capacites_recherche) ; un collaborateur attend la validation d'Antonin
  function enregistrerRecherche(l, maj) {
    var r = l.recherche || {};
    var ligne = Object.assign({ joueur_id: l.id, nom: [l._orig ? l._orig.prenom : l.prenom, l._orig ? l._orig.nom : l.nom].filter(Boolean).join(" "),
      capacites: r.capacites || {}, sources: r.sources || [] }, maj);
    if (!ligne.capacites) ligne.capacites = {};
    return db.from("capacites_recherche").upsert(ligne, { onConflict: "joueur_id" }).then(verifier).then(function () {
      if (!S.proprio) { toast(MSG_VALIDATION); return; }
      l.recherche = Object.assign({}, r, ligne);
      if (S.rech) S.rech[l.id] = l.recherche;
      S.versionRech = (S.versionRech || 0) + 1;
      if (l.recherche.photo && l.recherche.photo_credit === "ajoutée à la main dans le cockpit") l.photo = l.recherche.photo;
      corriger(l); RC.profiler(S.ligue); router(); toast("Fiche enregistrée");
    });
  }
  function memesSaisons(a, b) {
    var norm = function (t) { return (t || []).map(function (x) { return COLS_SAISON.map(function (c) { return x[c[0]] == null ? "" : String(x[c[0]]).trim(); }).join("|"); }).join("\n"); };
    return norm(a) === norm(b);
  }

  // Modifier la fiche d'un joueur de championnat que l'on ne suit pas (7 décembre 2026) : identité, poste,
  // toutes les qualités une par une, saisons passées et faits. Les corrections passent par-dessus l'appli du club.
  function ouvrirEditionLigue(l) {
    var r = l.recherche || {}, o = l._orig || l, corr = r.corrections || {};
    var champ = function (lib, input, large) { return el("label", { class: "champ" + (large ? " large" : "") }, [el("span", { text: lib }), input]); };
    var saisie = function (v, ph, type) { return el("input", { type: type || "text", value: v == null ? "" : v, placeholder: ph || "", step: type === "number" ? "any" : null, inputmode: type === "number" ? "decimal" : null }); };
    var posteActuel = RC.posteIdLnv(l.poste);
    var f = {
      prenom: saisie(l.prenom, o.prenom || "Prénom"), nom: saisie(l.nom, o.nom || "Nom"),
      poste: el("select", {}, [el("option", { value: "", text: "À préciser" })].concat(RC.POSTES.map(function (p) { return el("option", { value: p.id, selected: p.id === posteActuel, text: p.nom }); }))),
      nationalite: saisie(l.nationalite, "Ex. FRA"), annee: saisie(l.annee, "Ex. 2001", "number"), taille: saisie((l.detail || {}).taille, "Ex. 198", "number"),
      club: saisie(RC.equipeLnv(l), "Club actuel")   // comme le cockpit : le club se corrige aussi
    };
    var clubSource = (function () { var cc = l.clubCorrige; l.clubCorrige = null; var b = RC.equipeLnv(l); l.clubCorrige = cc; return b; })();
    var photo = r.photo_credit === "ajoutée à la main dans le cockpit" ? r.photo : null, cadrePhoto = el("div", { class: "edit-photo" });
    var dessinerPhoto = function () {
      var src = photo || l.photoAppli || null;
      cadrePhoto.replaceChildren(src ? el("img", { src: src, alt: "", referrerpolicy: "no-referrer" }) : el("span", { text: initiales(l.prenom, l.nom) }),
        el("div", {}, [el("button", { type: "button", class: "btn-secondaire petit", text: src ? "Changer la photo" : "Ajouter une photo", onclick: function () { choisirPhoto(function (x) { photo = x; dessinerPhoto(); }); } }),
          photo ? el("button", { type: "button", class: "btn-lien", text: "Retirer", onclick: function () { photo = null; dessinerPhoto(); } }) : null]));
    };
    dessinerPhoto();
    var capa = Object.assign({}, r.capacites || {}), champsCapa = {}, blocCapa = el("div", { class: "edit-capa" });
    var dessinerCapa = function () {
      Object.keys(champsCapa).forEach(function (k) { if (champsCapa[k].value !== "") capa[k] = champsCapa[k].value; else delete capa[k]; });
      champsCapa = {};
      var prof = RC.PROFILS[f.poste.value] || RC.axesLnv(l);
      var groupes = prof.map(function (fam) { return [fam.nom, fam.m.map(function (x) { return x[0]; }).concat(fam.cle === "pro" ? [] : fam.main)]; }).concat([["Qualités observées", RC.MAIN_COMMUN]]);
      var vus = {};
      blocCapa.replaceChildren.apply(blocCapa, groupes.map(function (g) {
        var cles = g[1].filter(function (k) { if (vus[k] || !RC.CAPACITES[k]) return false; vus[k] = 1; return true; });
        return el("div", { class: "edit-capa-groupe" }, [el("p", { class: "edit-sous", text: g[0] }), el("div", { class: "grille" }, cles.map(function (cle) {
          var c = RC.CAPACITES[cle], calc = !c[2] && l.capa ? l.capa[cle] : null, est = calc == null && c[2] ? RC.estimeCapacite(l, cle) : null;
          champsCapa[cle] = el("input", { type: "number", min: "1", max: "20", step: "1", inputmode: "numeric", value: capa[cle] == null ? "" : capa[cle],
            placeholder: calc != null ? calc + " calculé" : est ? "≈" + est.v + " estimé" : "/20", title: c[1] });
          return champ(c[0], champsCapa[cle]);
        }))]);
      }));
    };
    f.poste.addEventListener("change", dessinerCapa); dessinerCapa();
    var saisons = editeurSaisons(r.saisons || []);
    var faits = el("textarea", { rows: "5", placeholder: "Sélections, titres, blessures publiées (avec le lien), d'où viennent ces informations…" }); faits.value = r.faits || "";
    var section = function (t, enfants) { return el("fieldset", { class: "edit-section" }, [el("legend", { text: t })].concat(enfants)); };
    var grille = function (enfants) { return el("div", { class: "grille" }, enfants); };
    var form = el("form", { class: "edition" }, [
      el("header", { class: "edition-tete" }, [el("h2", { text: RC.nomLnv(l) }), el("button", { type: "button", class: "fermer", "aria-label": "Fermer", text: "×", onclick: fermer })]),
      el("div", { class: "edition-corps" }, [
        S.proprio ? null : el("p", { class: "edit-aide", text: "Tes changements sont envoyés à Antonin : ils s'appliqueront quand il les aura validés." }),
        section("Joueur", [cadrePhoto, grille([champ("Prénom", f.prenom), champ("Nom", f.nom), champ("Poste", f.poste), champ("Nationalité", f.nationalite), champ("Année de naissance", f.annee), champ("Taille (cm)", f.taille), champ("Club actuel", f.club)])]),
        section("Capacités sur 20", [el("p", { class: "edit-aide", text: "Toutes les qualités, une par une. Une case vide garde la note calculée sur ses statistiques (ou estimée, « ≈ »)." }), blocCapa]),
        section("Saisons dans ses anciens clubs", [saisons.bloc]),
        section("Faits, sélections et sources", [faits])
      ].filter(Boolean)),
      el("footer", { class: "edition-pied" }, [el("span"), el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: fermer }), el("button", { type: "submit", class: "btn-principal", text: "Enregistrer" })])
    ]);
    // Documents analysés par l'IA (même module que le cockpit), en haut de la fiche (après l'avis aux collaborateurs)
    if (window.DocumentsIA) {
      var corpsL = form.querySelector(".edition-corps"), avis = corpsL.querySelector(":scope > p.edit-aide");
      corpsL.insertBefore(window.DocumentsIA({
        db: db, capacites: RC.CAPACITES, invite: !S.proprio, classeBouton: { plein: "btn-principal petit", texte: "btn-lien" },
        qualite: function (cle) { return champsCapa[cle] || null; }, sourceCapa: null,
        champs: { prenom: f.prenom, nom: f.nom, poste: f.poste, nationalite: f.nationalite, annee_naissance: f.annee, taille: f.taille },
        saisons: { editeur: saisons, cles: { saison: "saison", club: "club", ligue: "ligue", m: "matchs", s: "sets", pts: "points", att_pc: "attaque_pc", ace: "aces", blk: "contres", source: "source" } },
        textes: { faits: faits },
        joueur: function () { return { nom: RC.nomLnv(l), poste: f.poste.value || null, club: RC.equipeLnv(l) || null, annee: f.annee.value || null }; }
      }), avis ? avis.nextSibling : corpsL.firstChild);
    }
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = function (i) { var x = i.value.trim(); return x === "" ? null : x; };
      var nc = Object.assign({}, corr);
      var poser = function (k, val, orig) { if (val != null && String(val) !== String(orig == null ? "" : orig)) nc[k] = val; else delete nc[k]; };
      poser("prenom", v(f.prenom), o.prenom); poser("nom", v(f.nom), o.nom); poser("nationalite", v(f.nationalite), o.nationalite);
      poser("annee", v(f.annee) ? +v(f.annee) : null, o.annee); poser("taille", v(f.taille) ? +v(f.taille) : null, o.taille);
      poser("poste", v(f.poste), RC.posteIdLnv(o.poste));
      poser("club", v(f.club), clubSource);
      Object.keys(champsCapa).forEach(function (k) { if (champsCapa[k].value !== "") capa[k] = champsCapa[k].value; else delete capa[k]; });
      var ncapa = {}; Object.keys(capa).forEach(function (k) { var x = +String(capa[k]).replace(",", "."); if (k in RC.CAPACITES && !isNaN(x)) ncapa[k] = Math.max(1, Math.min(20, Math.round(x))); else if (!(k in RC.CAPACITES)) ncapa[k] = capa[k]; });
      var maj = { corrections: nc, capacites: ncapa, faits: v(faits) }, ns = saisons.valeurs();
      if (!memesSaisons(ns, r.saisons)) maj.saisons = ns;
      if (photo !== (r.photo_credit === "ajoutée à la main dans le cockpit" ? r.photo : null)) { maj.photo = photo; maj.photo_credit = photo ? "ajoutée à la main dans le cockpit" : null; }
      fermer();
      enregistrerRecherche(l, maj);
    });
    var couche = $("couche");
    function fermer() { couche.classList.remove("ouverte"); document.body.classList.remove("fige"); setTimeout(function () { couche.replaceChildren(); }, 250); document.removeEventListener("keydown", echap); }
    function echap(ev) { if (ev.key === "Escape") fermer(); }
    document.addEventListener("keydown", echap);
    couche.replaceChildren(el("div", { class: "voile", onclick: fermer }), form);
    document.body.classList.add("fige");
    requestAnimationFrame(function () { couche.classList.add("ouverte"); });
  }

  // ---------- Comparer ----------
  function vueComparer(a, b) {
    if (!S.ligue) return el("div", {}, [tetePage("Face à face", "Comparer"), chargementBloc()]);
    var la = a ? S.ligue.filter(function (x) { return x.id === a; })[0] : null, lb = b ? S.ligue.filter(function (x) { return x.id === b; })[0] : null;
    var choisir = function (cote, actuel, autre) {
      var champ = el("input", { type: "search", class: "champ-recherche", placeholder: actuel ? "Changer : nom ou club" : "Choisir un joueur : nom ou club", "aria-label": "Chercher un joueur" });
      var res = el("ul", { class: "suggestions" });
      var proposer = function () {
        var q = RC.sansAccent(champ.value), mots = q.split(" ").filter(Boolean), liste;
        if (!mots.length) {
          liste = autre ? S.ligue.filter(function (x) { return x !== autre && RC.profilIdLnv(x) === RC.profilIdLnv(autre) && x.ligue === autre.ligue && RC.aJoue(x); }).sort(function (x, y) { return noteFiche(y) - noteFiche(x); }).slice(0, 6)
            : S.joueurs.map(lnvDe).filter(Boolean).slice(0, 8);
        } else liste = S.ligue.filter(function (x) { var t = RC.sansAccent([x.prenom, x.nom, RC.equipeLnv(x)].join(" ")); return mots.every(function (m) { return t.indexOf(m) >= 0; }); })
          .sort(function (x, y) { return (noteFiche(y) || 0) - (noteFiche(x) || 0); }).slice(0, 8);
        res.replaceChildren.apply(res, liste.map(function (x) {
          return el("li", {}, [el("button", { type: "button", onclick: function () { aller("#/comparer/" + (cote === "a" ? encodeURIComponent(x.id) + (lb ? "/" + encodeURIComponent(lb.id) : "") : encodeURIComponent(la.id) + "/" + encodeURIComponent(x.id))); } }, [
            avatar(x.photo, initiales(x.prenom, x.nom), posteL(x), "petit"), el("span", {}, [el("b", { text: RC.nomLnv(x) }), el("small", { text: [(posteL(x) || {}).nom, RC.equipeLnv(x), RC.ligueCourte(x.ligue)].filter(Boolean).join(" · ") })]),
            noteAnneau(noteFiche(x), true)])]);
        }));
        res.hidden = !liste.length;
      };
      champ.addEventListener("input", proposer); champ.addEventListener("focus", proposer);
      res.hidden = true;
      return el("div", { class: "choisir" }, [champ, res]);
    };
    var cote = function (l, lettre, autre) {
      if (!l) return el("div", { class: "duel-cote vide" }, [el("p", { class: "muet", text: lettre === "a" ? "Premier joueur" : "Second joueur" }), choisir(lettre, null, autre)]);
      var j = suiviDe(l), lv = RC.notesAvecSuivi(l, j), p = posteL(l);
      return el("div", { class: "duel-cote " + lettre, style: "--p:" + (p ? p.c : "#6b6b75") }, [
        el("a", { href: j ? "#/j/" + j.id : "#/l/" + encodeURIComponent(l.id), class: "duel-tete" }, [avatar(l.photo, initiales(l.prenom, l.nom), p, "grand"),
          el("div", {}, [el("h3", {}, [RC.nomLnv(l), " ", drapeau(l.nationalite)]), el("p", { text: [(p || {}).nom, RC.ageLnv(l) ? RC.ageLnv(l) + " ans" : null].filter(Boolean).join(" · ") }),
            el("p", { class: "muet", text: RC.equipeLnv(l) + " · " + RC.ligueCourte(l.ligue) })]), noteAnneau(lv.notes.gen, false)]),
        choisir(lettre, l, lettre === "a" ? lb : la)
      ]);
    };
    var corps = [el("div", { class: "duel" }, [cote(la, "a", lb), el("div", { class: "duel-vs", text: "VS" }), cote(lb, "b", la)])];
    if (la && lb) {
      var ja = suiviDe(la), jb = suiviDe(lb), va = RC.notesAvecSuivi(la, ja), vb = RC.notesAvecSuivi(lb, jb);
      if (la.ligue !== lb.ligue) corps.push(el("p", { class: "avert", text: "Ligues différentes : chaque note classe le joueur dans sa propre ligue. Un 90 en Ligue B ne vaut pas un 90 en SuperLega." }));
      if (RC.profilIdLnv(la) !== RC.profilIdLnv(lb)) corps.push(el("p", { class: "avert", text: "Postes différents : seuls les axes communs se superposent." }));
      corps.push(blocSection("Profils superposés", radar(va, vb, true)));
      var ca = RC.chiffres(la), cb = RC.chiffres(lb);
      var lignes = [["Note générale", va.notes.gen, vb.notes.gen]].concat(RC.axesLnv(la).map(function (ax) { return [ax.nom, va.notes[ax.cle], vb.notes[ax.cle]]; }))
        .concat([["Points par set", ca.pps, cb.pps], ["Attaque %", ca.att, cb.att], ["Réception + %", ca.rec, cb.rec], ["Aces", ca.ace, cb.ace], ["Contres", ca.blk == null ? null : Math.round(ca.blk), cb.blk == null ? null : Math.round(cb.blk)], ["Sets joués", ca.s, cb.s]]);
      corps.push(blocSection("Ligne à ligne", el("div", { class: "duel-lignes" }, lignes.map(function (x) {
        var max = Math.max(+x[1] || 0, +x[2] || 0) || 1, gA = x[1] != null && x[2] != null && +x[1] > +x[2], gB = x[1] != null && x[2] != null && +x[2] > +x[1];
        return el("div", { class: "duel-ligne" }, [el("b", { class: "mono" + (gA ? " gagne" : ""), text: x[1] == null ? "—" : String(x[1]) }),
          el("i", { class: "barre-a" }, [el("i", { style: "--w:" + ((+x[1] || 0) / max * 100) + "%" })]), el("span", { text: x[0] }),
          el("i", { class: "barre-b" }, [el("i", { style: "--w:" + ((+x[2] || 0) / max * 100) + "%" })]), el("b", { class: "mono" + (gB ? " gagne" : ""), text: x[2] == null ? "—" : String(x[2]) })]);
      }))));
      corps.push(blocSection("Capacités", grilleCapacites(va, ja, vb), "La petite valeur grise est celle de " + RC.nomLnv(lb) + "."));
    }
    return el("div", { class: "comparer" }, [tetePage("Face à face", "Comparer", "Choisis deux joueurs, de n'importe quelle ligue : leurs profils se superposent."), el("div", {}, corps)]);
  }

  // ---------- Recherche globale (touche /) ----------
  function ouvrirRecherche() {
    var couche = $("couche");
    var champ = el("input", { type: "search", class: "palette-champ", placeholder: S.club ? "Chercher un joueur, un partenaire, un club…" : "Chercher un joueur, un club…", "aria-label": "Chercher" });
    var res = el("ul", { class: "palette-res" });
    var proposer = function () {
      var mots = RC.sansAccent(champ.value).split(" ").filter(Boolean);
      var suivis = S.joueurs.filter(function (j) { var t = RC.sansAccent([nomJoueur(j), (j.donnees || {}).equipe].join(" ")); return mots.length && mots.every(function (m) { return t.indexOf(m) >= 0; }); }).slice(0, 5);
      var ligue = (S.ligue || []).filter(function (l) { if (suiviDe(l) && suivis.indexOf(suiviDe(l)) >= 0) return false; var t = RC.sansAccent([l.prenom, l.nom, RC.equipeLnv(l)].join(" ")); return mots.length && mots.every(function (m) { return t.indexOf(m) >= 0; }); })
        .sort(function (x, y) { return ((y.notes || {}).gen || 0) - ((x.notes || {}).gen || 0); }).slice(0, 8);
      var club = S.club ? S.club.rechercher(mots, fermer) : [];
      res.replaceChildren.apply(res, club.concat(suivis.map(function (j) {
        return el("li", {}, [el("a", { href: "#/j/" + j.id, onclick: fermer }, [avatar(photoJ(j), initiales(j.prenom, j.nom), posteJ(j), "petit"), el("span", {}, [el("b", { text: nomJoueur(j) }), el("small", { text: "Suivi · " + statutDe(j).nom })])])]);
      }).concat(ligue.map(function (l) {
        return el("li", {}, [el("a", { href: "#/l/" + encodeURIComponent(l.id), onclick: fermer }, [avatar(l.photo, initiales(l.prenom, l.nom), posteL(l), "petit"),
          el("span", {}, [el("b", { text: RC.nomLnv(l) }), el("small", { text: [(posteL(l) || {}).nom, RC.equipeLnv(l), RC.ligueCourte(l.ligue)].join(" · ") })]), noteAnneau(noteFiche(l), true)])]);
      }))));
    };
    champ.addEventListener("input", proposer);
    champ.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { var a = res.querySelector("a"); if (a) { a.click(); location.hash = a.getAttribute("href"); } } });
    function fermer() { couche.classList.remove("ouverte"); setTimeout(function () { couche.replaceChildren(); }, 200); document.removeEventListener("keydown", echap); }
    function echap(ev) { if (ev.key === "Escape") fermer(); }
    document.addEventListener("keydown", echap);
    couche.replaceChildren(el("div", { class: "voile", onclick: fermer }), el("div", { class: "palette" }, [champ, res]));
    requestAnimationFrame(function () { couche.classList.add("ouverte"); champ.focus(); });
  }

  // ---------- Compte ----------
  function menuCompte() {
    var couche = $("couche");
    function fermer() { couche.classList.remove("ouverte"); setTimeout(function () { couche.replaceChildren(); }, 200); }
    couche.replaceChildren(el("div", { class: "voile", onclick: fermer }), el("div", { class: "menu-compte" }, [
      el("p", {}, [el("b", { text: nomMembre(S.moi) || "Mon compte" }), el("small", { text: S.club ? "Espace club · Harnes Volley-Ball" : "Recrutement · Harnes Volley-Ball" })]),
      el("button", { type: "button", text: "Installer sur l'écran d'accueil", onclick: function () { fermer(); toast(/iPhone|iPad/.test(navigator.userAgent) ? "Dans Safari : Partager, puis « Sur l'écran d'accueil »." : "Dans le menu du navigateur : « Installer l'application »."); } }),
      el("button", { type: "button", text: "Se déconnecter", onclick: function () { fermer(); db.auth.signOut(); } })
    ]));
    requestAnimationFrame(function () { couche.classList.add("ouverte"); });
  }

  // ---------- Espace club (propriétaire, Yannick, Arnaud) ----------
  function demarrerClub() {
    S.club = window.HVBClub({ db: db, el: el, svg: svg, toast: toast, verifier: verifier, S: S, lireJour: lireJour, isoJour: isoJour, quand: quand, sansAccent: RC.sansAccent,
      lienSur: lienSur, lienTel: lienTel, nomMembre: nomMembre, aller: aller, rafraichir: function () { router.derniere = location.hash; router(); }, enSaisie: enSaisie,
      tetePage: tetePage, blocSection: blocSection, chargementBloc: chargementBloc, chiffre: chiffre });
    document.body.classList.add("mode-club");
    document.title = "Harnes Volley-Ball";
    var marque = document.querySelector(".marque span"); if (marque) marque.replaceChildren(el("b", { text: "Harnes" }), el("small", { text: "Volley-Ball · espace club" }));
    var icones = {
      accueil: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
      partenaires: '<path d="M3 12.5 7.5 8l3 2 3-3L21 12.5"/><path d="M7.5 8 12 12.5l2.5-2.5M5.5 14l3.5 3.5M9 12.5l4 4M12 11l3.5 3.5"/>',
      finances: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
      taches: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 5-5"/>',
      agenda: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
      recrutement: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M17 7v6M14 10h6"/>'
    };
    var liens = [["#/", "accueil", "Accueil"], ["#/partenaires", "partenaires", "Partenaires"], ["#/finances", "finances", "Finances"], ["#/taches", "taches", "Tâches"], ["#/agenda", "agenda", "Agenda"], ["#/recrutement", "recrutement", "Recrutement"]];
    document.querySelector(".onglets").replaceChildren.apply(document.querySelector(".onglets"), liens.map(function (x) { return el("a", { href: x[0], "data-vue": x[1], text: x[2] }); }));
    document.querySelector(".tabbar").replaceChildren.apply(document.querySelector(".tabbar"), liens.map(function (x) {
      var ic = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }); ic.innerHTML = icones[x[1]];
      return el("a", { href: x[0], "data-vue": x[1] }, [ic, el("span", { text: x[1] === "recrutement" ? "Recrut." : x[2] })]);
    }));
    $("ouvrir-recherche").setAttribute("aria-label", "Chercher un joueur ou un partenaire");
    var lib = $("ouvrir-recherche").querySelector("span"); if (lib) lib.textContent = "Chercher";
    S.club.charger().then(function () { router(); });
    S.club.ecouter();
  }

  // ---------- Démarrage ----------
  var ouverte = false;
  function ouvrir(session) {
    if (ouverte) return; ouverte = true;
    S.moi = session.user.id;
    $("connexion").hidden = true; $("appli").hidden = false;
    Promise.all([db.rpc("voit_recrutement"), db.from("membres").select("*")]).then(function (r) {
      S.membres = r[1].data || [];
      var m = S.membres.filter(function (x) { return x.user_id === S.moi; })[0];
      S.proprio = !!(m && m.role === "proprietaire");
      // Espace club (club.js) mis de côté le 7 décembre 2026 : Antonin, Yannick et Arnaud gardent le cockpit ;
      // cette application ne sert plus qu'aux invités « recrutement » (Roman, Nicolas). Pour la rallumer : demarrerClub().
      $("moi").textContent = initiales.apply(null, ((m && m.nom) || "?").split(" "));
      // Avant la mise à jour de la base, la fonction n'existe pas : on essaie quand même de lire les joueurs
      if (r[0].data === false) throw new Error("Ton compte n'a pas accès au recrutement. Demande à Antonin de te l'ouvrir.");
      return chargerJoueurs();
    }).then(function () { router(); return chargerLigue(); }).then(function () { S.chargement = false; router(); })
      .catch(function (e) { S.erreur = e.message || String(e); router(); });
    db.channel("recrutement").on("postgres_changes", { event: "*", schema: "public", table: "joueurs" }, function () {
      clearTimeout(S.rt); S.rt = setTimeout(function () { chargerJoueurs().then(function () { if (!enSaisie() && !$("couche").children.length) router(); }); }, 600);
    }).subscribe();
  }
  window.addEventListener("hashchange", function () { if (ouverte) router(); });
  document.addEventListener("keydown", function (ev) {
    if (!ouverte || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var a = document.activeElement; if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    if (ev.key === "/") { ev.preventDefault(); ouvrirRecherche(); }
  });
  $("ouvrir-recherche").addEventListener("click", ouvrirRecherche);
  $("moi").addEventListener("click", menuCompte);

  var msg = $("message"), formC = $("form-connexion"), formM = $("form-mdp");
  var jeton = new URLSearchParams(location.search).get("bienvenue"), choixMdp = false;
  function montrerConnexion(t) { $("appli").hidden = true; $("connexion").hidden = false; msg.textContent = t || ""; }
  function demanderMdp() { choixMdp = true; montrerConnexion(""); formC.hidden = true; formM.hidden = false; }
  formC.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var b = formC.querySelector("button[type=submit]"); b.disabled = true; msg.textContent = "Connexion…";
    db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("mdp").value }).then(function (r) {
      b.disabled = false; msg.textContent = r.error ? "E-mail ou mot de passe incorrect." : "";
    });
  });
  formM.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var c1 = $("mdp-1"), c2 = $("mdp-2");
    if (c1.value.length < 8) { msg.textContent = "8 caractères minimum."; return; }
    if (c1.value !== c2.value) { msg.textContent = "Les deux mots de passe ne sont pas identiques."; return; }
    msg.textContent = "Enregistrement…";
    (jeton ? db.auth.verifyOtp({ token_hash: jeton, type: "recovery" }) : Promise.resolve({})).then(function (r) {
      if (r.error) throw new Error("Ce lien a expiré ou a déjà servi. Demande un nouveau lien à Antonin.");
      return db.auth.updateUser({ password: c1.value });
    }).then(function (r) {
      if (r.error) throw new Error(r.error.message);
      choixMdp = false; jeton = null; history.replaceState(null, "", location.pathname + location.hash);
      formM.hidden = true; formC.hidden = false;
      return db.auth.getSession().then(function (s) { if (s.data.session) ouvrir(s.data.session); });
    }).catch(function (e) { msg.textContent = e.message; });
  });
  $("oubli").addEventListener("click", function () {
    var e = $("email").value.trim(); if (!e) { msg.textContent = "Saisis d'abord ton e-mail."; return; }
    db.auth.resetPasswordForEmail(e, { redirectTo: location.origin + location.pathname }).then(function (r) { msg.textContent = r.error ? r.error.message : "Un e-mail vient de t'être envoyé."; });
  });

  if (!CFG.url || !window.supabase) { montrerConnexion("Configuration manquante."); return; }
  db = window.supabase.createClient(CFG.url, CFG.cle, { auth: { persistSession: true, autoRefreshToken: true } });
  if (jeton) demanderMdp();
  else db.auth.getSession().then(function (r) { if (!(r.data && r.data.session) && !ouverte && !choixMdp) montrerConnexion(""); });
  db.auth.onAuthStateChange(function (ev, session) {
    setTimeout(function () {
      if (ev === "PASSWORD_RECOVERY") { demanderMdp(); return; }
      if (choixMdp) return;
      if (session) ouvrir(session);
      else { ouverte = false; montrerConnexion(ev === "SIGNED_OUT" ? "À bientôt." : ""); }
    }, 0);
  });
})();
