/* Espace club de Harnes Volley-Ball (7 décembre 2026), dans l'application Recrutement.
   Pour le propriétaire et les membres du projet Harnes (Yannick, Arnaud) : Accueil du club, Partenaires, Finances
   (budget global, financements publics, comptabilité), Tâches, Agenda, en plus du Recrutement.
   Mêmes données et mêmes règles de calcul que le cockpit (assets/app.js : tableauDeBordPartenaires, sectionBudget,
   sectionPublics, sectionCompta, panneauPartenaire) : si une règle change là-bas, la reporter ici.
   Les invités « recrutement seulement » ne chargent jamais ce module (et la base leur refuse ces tables). */
(function () {
  "use strict";
  window.HVBClub = function (api) {
    var db = api.db, el = api.el, toast = api.toast, verifier = api.verifier, S = api.S;
    var ACT = "harnes-volley", JOUR = 864e5;
    var fmt = new Intl.NumberFormat("fr-FR");
    var D = { activite: null, clients: [], suivis: [], taches: [], agendas: [], evenements: [], plage: null, pret: false, erreur: null };
    var V = { saison: null, filtre: "tous", suivi: "", q: "", filtrePour: "", agendaDebut: null };

    // ---------- Règles (copiées du cockpit) ----------
    var COULEURS_PACK = { "Basic": "#7a838e", "Club": "#3d7cc9", "Business": "#d7d7de", "Premium": "#ff2d3d", "Mécénat": "#9b7bd8" };
    var PRIX_PACK = { "Basic": 3000, "Club": 8000, "Business": 15000, "Premium": 25000 };
    var NATURES = { financier: "Financier", services: "Services", mixte: "Mixte" };
    var AVANTAGES = ["Visibilité terrain", "Communication digitale", "Places VIP", "Animation de match"];
    var TYPES_SUIVI = { appel: "Appel", mail: "E-mail", rdv: "Rendez-vous", note: "Note", relance: "Relance", devis: "Devis", signature: "Signature" };
    var ETAPES_PUBLIC = ["À préparer", "Déposé", "Accordé", "Versé", "Refusé"];
    var SAISONS = ["2025-2026", "2026-2027", "2027-2028"];
    var SAISON_COURANTE = (function () { var d = new Date(), y = d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); return y + "-" + (y + 1); })();
    if (SAISONS.indexOf(SAISON_COURANTE) < 0) SAISONS.push(SAISON_COURANTE);
    var CATEGORIES = ["Salaires joueurs", "Salaires staff", "Charges sociales", "Déplacements", "Hébergement et repas", "Salle et matériel",
      "Licences et arbitrage", "Réceptions VIP", "Communication", "Contreparties partenaires", "Assurances", "Autres"];
    var COLONNES = [["a-faire", "À faire"], ["en-cours", "En cours"], ["en-revision", "En révision"], ["fait", "Terminé"]];
    var PRIORITES = { haute: "Haute", moyenne: "Normale", basse: "Basse" };
    var COULEURS_MEMBRES = ["#2f6fde", "#e0752d", "#1f9d6b", "#b5359b", "#c9a227", "#0f8fa8"];
    var COULEURS_AGENDA = ["#ff2d3d", "#3ad7ff", "#ffc93d", "#2fd49a", "#b98bff", "#ff8a3d", "#7fa7ff"];

    function estPublic(c) { return !!(c && c.donnees && c.donnees.public); }
    function estDepense(c) { return !!(c && c.donnees && c.donnees.public && c.donnees.depense); }
    function estAbandonne(c) { return /abandon|perdu/i.test(c.etape || ""); }
    function estSigne(c) { return !estPublic(c) && /sign|factur|encaiss/i.test(c.etape || ""); }
    function natureDe(c) { var n = (c.donnees || {}).nature; return n === "services" || n === "mixte" ? n : n === "financier" || estSigne(c) ? "financier" : ""; }
    function presence(c) { var p = (c.donnees || {}).appli; return p && typeof p === "object" ? p : null; }
    function dernierEchange(c) { return D.suivis.filter(function (s) { return s.client_id === c.id; })[0] || null; }
    function jamaisContacte(c) { return !estAbandonne(c) && !dernierEchange(c) && !c.prochaine_action_le; }
    function estARelancer(c) { return !estAbandonne(c) && ((c.prochaine_action_le && c.prochaine_action_le <= api.isoJour(new Date())) || jamaisContacte(c)); }
    function aRenouveler(c) { var d = c.donnees || {}, fin = d.cloture, lim = api.isoJour(new Date(Date.now() + 120 * JOUR)); return estSigne(c) && (d.saison_suivante == null || d.saison_suivante === "") && (!fin || fin <= lim); }
    function cpRestantes(c) { var cp = (c.donnees || {}).contreparties; return Array.isArray(cp) ? cp.filter(function (x) { return !x.fait; }).length : 0; }
    function statutPublic(c) { return estAbandonne(c) || /refus/i.test(c.etape || "") ? "refuse" : /vers/i.test(c.etape || "") ? "verse" : /accord/i.test(c.etape || "") ? "accorde" : /d[ée]pos/i.test(c.etape || "") ? "depose" : "prepa"; }
    function anneeCivile(c) { var d = c.donnees || {}, m = /ann[ée]e\s+civile\s*(\d{4})/i.exec((d.dispositif || "") + " " + c.nom); return +d.annee_civile || (m ? +m[1] : 0); }
    function partPublic(c, saison) { var an = anneeCivile(c), y = +String(saison).slice(0, 4); if (an) return an === y || an === y + 1 ? 0.5 : 0; return ((c.donnees || {}).saison || "2026-2027") === saison ? 1 : 0; }
    function versePublic(c) { var d = c.donnees || {}; return d.verse != null && d.verse !== "" ? +d.verse || 0 : statutPublic(c) === "verse" ? +c.montant || 0 : 0; }
    function accordePublic(c) { var s = statutPublic(c); return s === "refuse" ? 0 : s === "accorde" || s === "verse" ? Math.max(+c.montant || +(c.donnees || {}).demande || 0, versePublic(c)) : versePublic(c); }
    function attenduPublic(c) { var s = statutPublic(c); return s === "refuse" ? 0 : s === "accorde" || s === "verse" ? accordePublic(c) : Math.max(+(c.donnees || {}).demande || 0, accordePublic(c)); }
    function publicsSaison(publics, saison) {
      var l = publics.filter(function (c) { return partPublic(c, saison) > 0 && statutPublic(c) !== "refuse"; });
      var t = function (f) { return l.reduce(function (s, c) { return s + f(c) * partPublic(c, saison); }, 0); };
      var att = l.filter(function (c) { var s = statutPublic(c); return s === "depose" || s === "prepa"; });
      return { liste: l, accorde: t(accordePublic), attendu: t(attenduPublic), verse: t(versePublic), demande: t(function (c) { return +(c.donnees || {}).demande || 0; }), enAttente: att, attente: t(attenduPublic) - t(accordePublic) };
    }
    function montantSaison(c, saison) { var d = c.donnees || {}; return +(saison === "2025-2026" ? d.saison_precedente : saison === "2027-2028" ? d.saison_suivante : c.montant) || 0; }
    function depensesSaison(deps, saison) {
      var ds = deps.filter(function (c) { return ((c.donnees || {}).saison || "2026-2027") === saison; });
      return { liste: ds, prevu: ds.reduce(function (t, c) { return t + (+c.montant || 0); }, 0), paye: ds.reduce(function (t, c) { return t + (+(c.donnees || {}).paye || 0); }, 0) };
    }
    function prives() { return D.clients.filter(function (c) { return !estPublic(c); }); }
    function publics() { return D.clients.filter(function (c) { return estPublic(c) && !estDepense(c); }); }
    function depenses() { return D.clients.filter(estDepense); }
    function somme(l, f) { return l.reduce(function (s, x) { return s + (+(f ? f(x) : x.montant) || 0); }, 0); }

    // ---------- Membres ----------
    function membresTries() { return (S.membres || []).slice().sort(function (x, y) { return (x.role === "proprietaire" ? 0 : 1) - (y.role === "proprietaire" ? 0 : 1) || String(x.cree_le || x.nom).localeCompare(String(y.cree_le || y.nom)); }); }
    function couleurMembre(id) { var i = membresTries().findIndex(function (m) { return m.user_id === id; }); return i < 0 ? "#7c7c86" : COULEURS_MEMBRES[i % COULEURS_MEMBRES.length]; }
    function equipe() { return membresTries().filter(function (m) { return m.role === "proprietaire" || (m.activites || []).indexOf(ACT) >= 0; }); }
    function prenom(id) { var n = api.nomMembre(id); return n ? n.split(" ")[0] : null; }
    function suiviPar(c) { var id = (c.donnees || {}).suivi_par; return id && api.nomMembre(id) ? id : null; }
    function pastilleMembre(id, court) {
      if (!id || !api.nomMembre(id)) return null;
      return el("span", { class: "membre", style: "--m:" + couleurMembre(id), title: api.nomMembre(id) }, [el("i", { text: prenom(id).charAt(0).toUpperCase() }), court ? null : el("span", { text: prenom(id) })]);
    }

    // ---------- Outils d'affichage ----------
    function euros(v) { return (v < 0 ? "- " : "") + fmt.format(Math.abs(Math.round(v || 0))) + " €"; }
    function eurosOuTiret(v) { return v ? euros(v) : "—"; }
    function compact(v) { v = +v || 0; return Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(1).replace(".", ",") + " M€" : Math.abs(v) >= 1e4 ? fmt.format(Math.round(v / 1000)) + " k€" : euros(v); }
    function pct(v, t) { return t ? Math.round(v / t * 100) + " %" : "—"; }
    function jourCourt(s) { return api.lireJour(s).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }); }
    function initialesNom(n) { return String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(function (m) { return m.charAt(0); }).join("").toUpperCase(); }
    function joursAvant(s) { var a = new Date(); a.setHours(0, 0, 0, 0); return Math.round((api.lireJour(s) - a) / JOUR); }
    function echeance(s) { if (!s) return null; var j = joursAvant(s); return { texte: api.quand(api.lireJour(s)), cls: j < 0 ? "retard" : j === 0 ? "auj" : "" }; }
    function puceEtape(c) { var st = estAbandonne(c) ? "perdu" : estSigne(c) ? "signe" : "prospect"; return el("span", { class: "etape et-" + st, text: c.etape || "Prospect" }); }
    function pucePack(p) { return p ? el("span", { class: "pack", style: "--k:" + (COULEURS_PACK[p] || "#9a968f"), text: p === "Mécénat" ? p : "Pack " + p }) : null; }
    function tuile(lib, val, sous, cls, href) {
      return el(href ? "a" : "div", { class: "kpi" + (cls ? " " + cls : ""), href: href || null }, [el("span", { class: "kpi-lib", text: lib }), el("b", { class: "mono", text: val }), sous ? el("small", { text: sous }) : null]);
    }
    function segments(liste, actif, clic) {
      return el("div", { class: "segments" }, liste.map(function (x) {
        return el("a", { href: x.href || "#", class: x.id === actif ? "actif" : "", onclick: x.href ? null : function (ev) { ev.preventDefault(); clic(x.id); } }, [x.nom, x.n != null ? el("em", { text: String(x.n) }) : null]);
      }));
    }
    function choixSaison() {
      var s = V.saison || SAISON_COURANTE;
      return segments(SAISONS.map(function (x) { return { id: x, nom: x }; }), s, function (x) { V.saison = x; api.rafraichir(); });
    }
    function barreRepartition(parts) {
      var total = parts.reduce(function (t, p) { return t + Math.max(0, p.v); }, 0);
      return total ? el("div", { class: "repart" }, parts.filter(function (p) { return p.v > 0; }).map(function (p) { return el("i", { style: "flex:" + p.v + ";--k:" + p.c, title: p.nom + " : " + euros(p.v) }); })) : null;
    }
    function legende(parts, total) {
      return el("ul", { class: "legende" }, parts.filter(function (p) { return p.v > 0 || p.toujours; }).map(function (p) {
        return el("li", { style: "--k:" + p.c }, [el("i"), el("span", { text: p.nom }), el("b", { class: "mono", text: euros(p.v) }), total ? el("small", { text: pct(p.v, total) }) : null]);
      }));
    }
    function barres(lignes) {
      var max = Math.max.apply(null, lignes.map(function (l) { return l.v; }).concat([1]));
      return el("ul", { class: "barres-h" }, lignes.map(function (l) {
        return el("li", { style: "--k:" + l.c }, [el("span", { class: "bh-nom" }, [el("i"), el("span", {}, [l.nom, l.sous ? el("small", { text: l.sous }) : null])]),
          el("span", { class: "bh-barre" }, [el("i", { style: "--w:" + Math.max(2, l.v / max * 100) + "%" })]), el("span", { class: "bh-n mono", text: l.n || "" }), el("b", { class: "mono", text: euros(l.v) })]);
      }));
    }
    function sousOnglets(liste, actif) {
      return el("nav", { class: "sous-onglets", "aria-label": "Sections" }, liste.map(function (x) { return el("a", { href: x[0], class: x[1] === actif ? "actif" : "", text: x[2] }); }));
    }
    function videBloc(t) { return el("p", { class: "muet", text: t }); }
    function ecrire(table, id, maj, message) {
      return db.from(table).update(maj).eq("id", id).then(verifier).then(function () { if (message) toast(message); });
    }

    // ---------- Panneau latéral (même style que l'édition d'un joueur) ----------
    function panneau(titre, sur, corps, pied) {
      var couche = document.getElementById("couche");
      var boite = el("div", { class: "edition", role: "dialog", "aria-label": titre }, [
        el("div", { class: "edition-tete" }, [el("div", {}, [sur ? el("p", { class: "surtitre", text: sur }) : null, el("h2", { text: titre })]),
          el("button", { type: "button", class: "fermer", "aria-label": "Fermer", text: "×", onclick: function () { fermer(); } })]),
        el("div", { class: "edition-corps" }, corps),
        pied ? el("div", { class: "edition-pied" }, pied) : null
      ]);
      function fermer() { couche.classList.remove("ouverte"); document.body.classList.remove("fige"); setTimeout(function () { if (couche.contains(boite)) couche.replaceChildren(); }, 250); document.removeEventListener("keydown", echap); }
      function echap(ev) { if (ev.key === "Escape") fermer(); }
      document.addEventListener("keydown", echap);
      couche.replaceChildren(el("div", { class: "voile", onclick: fermer }), boite);
      document.body.classList.add("fige");
      requestAnimationFrame(function () { couche.classList.add("ouverte"); });
      return fermer;
    }
    function champ(lib, input, large) { return el("label", { class: "champ" + (large ? " large" : "") }, [el("span", { text: lib }), input]); }
    function saisie(v, ph, type) { return el("input", { type: type || "text", value: v == null ? "" : v, placeholder: ph || "", step: type === "number" ? "any" : null, inputmode: type === "number" ? "decimal" : null }); }
    function zone(v, ph, rows) { var t = el("textarea", { rows: String(rows || 3), placeholder: ph || "" }); t.value = v || ""; return t; }
    function choix(liste, v, vide) {
      return el("select", {}, (vide != null ? [el("option", { value: "", text: vide })] : []).concat(liste.map(function (x) { return el("option", { value: x[0], selected: x[0] === v, text: x[1] }); })));
    }
    function nombre(i) { return i.value === "" ? null : +i.value; }
    function choixMembre(actuel) {
      var val = actuel || "", box = el("div", { class: "puces" });
      var dessiner = function () {
        box.replaceChildren.apply(box, equipe().map(function (m) { return [m.user_id, prenom(m.user_id), couleurMembre(m.user_id)]; }).concat([["", "Personne", "#7c7c86"]]).map(function (x) {
          return el("button", { type: "button", class: "puce" + (x[0] === val ? " actif" : ""), style: "--p:" + x[2], onclick: function () { val = x[0]; dessiner(); } }, [x[1]]);
        }));
      };
      dessiner();
      return { bloc: box, valeur: function () { return val || null; } };
    }

    // ---------- Chargement ----------
    function chargerEvenements(debut) {
      var d0 = new Date(debut.getTime() - 7 * JOUR), d1 = new Date(debut.getTime() + 49 * JOUR);
      return db.from("evenements").select("*").gte("fin", d0.toISOString()).lte("debut", d1.toISOString())
        .or("activite_forcee.eq." + ACT + ",and(activite_forcee.is.null,activite_id.eq." + ACT + ")").order("debut").then(function (r) {
          if (r.error) throw r.error;
          D.evenements = (r.data || []).filter(function (e) { return !e.masque && !e.annule && !/^\s*Cr[ée]neau\b/i.test(e.titre || ""); });
          D.plage = [d0, d1];
        });
    }
    function charger() {
      var depuis = new Date(Date.now() - 14 * JOUR).toISOString();
      var debutAg = debutCharge();
      return Promise.all([
        db.from("activites").select("id, nom, couleur, etapes, reglages").eq("id", ACT).maybeSingle(),
        db.from("clients").select("*").eq("activite_id", ACT).order("nom"),
        db.from("suivis").select("*").eq("activite_id", ACT).order("le", { ascending: false }).limit(1500),
        db.from("taches").select("*").eq("activite_id", ACT).or("statut.neq.fait,fait_le.gte." + depuis),
        db.from("agendas").select("id, nom, activite_id, compte_id, membre_id, ecriture, actif").eq("activite_id", ACT).order("nom"),
        chargerEvenements(debutAg).catch(function () { D.evenements = []; })
      ]).then(function (r) {
        for (var i = 0; i < 5; i++) if (r[i].error) throw r[i].error;
        D.activite = r[0].data; D.clients = r[1].data || []; D.suivis = r[2].data || []; D.taches = r[3].data || []; D.agendas = r[4].data || [];
        D.pret = true; D.erreur = null;
      }).catch(function (e) { D.erreur = e.message || String(e); D.pret = true; });
    }
    function ecouter() {
      var minuterie = null;
      var relire = function () { clearTimeout(minuterie); minuterie = setTimeout(function () { charger().then(function () { if (!api.enSaisie()) api.rafraichir(); }); }, 700); };
      var ch = db.channel("club-harnes");
      ["clients", "suivis", "taches", "evenements"].forEach(function (t) { ch.on("postgres_changes", { event: "*", schema: "public", table: t }, relire); });
      ch.subscribe();
      document.addEventListener("visibilitychange", function () { if (!document.hidden && Date.now() - (ecouter.vu || 0) > 60000) { ecouter.vu = Date.now(); relire(); } });
    }
    function debutCharge() { var r = V.agendaDebut || aujourdhui(), p = periode(vueAg(), r); return p[0] < r ? p[0] : r; }
    function aujourdhui() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
    function attendre(titre) {
      if (!D.pret) return el("div", {}, [api.tetePage("Harnes Volley-Ball", titre), api.chargementBloc("Chargement du club…")]);
      if (D.erreur) return el("section", { class: "vide-page" }, [el("h2", { text: "Lecture impossible" }), el("p", { text: D.erreur })]);
      return null;
    }

    // ================= Accueil du club =================
    function vueAccueil() {
      var w = attendre("Le club"); if (w) return w;
      var moi = S.moi, nom = prenom(moi) || "";
      var pv = prives(), signes = pv.filter(function (c) { return !estAbandonne(c) && estSigne(c); });
      var ps = publicsSaison(publics(), SAISON_COURANTE);
      var totalPrive = somme(signes), budget = totalPrive + ps.attendu;
      var ouvertes = D.taches.filter(function (t) { return t.statut !== "fait"; });
      var h = new Date().getHours();
      var hero = el("section", { class: "hero hero-club" }, [
        el("div", { class: "hero-texte" }, [
          el("p", { class: "surtitre", text: "Harnes Volley-Ball · Saison " + SAISON_COURANTE }),
          el("h1", {}, [h < 18 ? "Bonjour" : "Bonsoir", el("br"), el("em", { text: (nom || "à toi") + "." })]),
          el("p", { class: "hero-sous", text: new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) + ". Partenaires, finances, tâches, agenda et recrutement du club, au même endroit." })
        ]),
        el("div", { class: "hero-chiffres" }, [
          api.chiffre(compact(budget), "budget " + SAISON_COURANTE, "#/finances"),
          api.chiffre(signes.length, signes.length > 1 ? "partenaires signés" : "partenaire signé", "#/partenaires/signes"),
          api.chiffre(ouvertes.length, ouvertes.length > 1 ? "tâches ouvertes" : "tâche ouverte", "#/taches")
        ])
      ]);
      // Prochain match (inscriptions venues de l'appli du club)
      var match = blocMatch(signes);
      // Agenda : prochains rendez-vous
      var maintenant = Date.now();
      var prochains = D.evenements.filter(function (e) { return new Date(e.fin) > maintenant; }).sort(function (a, b) { return new Date(a.debut) - new Date(b.debut); }).slice(0, 6);
      var blocAgenda = el("section", { class: "bloc demi" }, [
        el("div", { class: "bloc-tete" }, [el("h2", { text: "À venir" }), el("a", { href: "#/agenda", class: "lien-fleche", text: "Agenda" })]),
        prochains.length ? el("ul", { class: "liste-rdv" }, prochains.map(ligneRdvCourte)) : videBloc("Aucun rendez-vous prévu dans les agendas du club.")
      ]);
      // Mes tâches
      var miennes = ouvertes.filter(function (t) { return t.pour === moi || !t.pour; }).sort(triTaches).slice(0, 6);
      var blocTaches = el("section", { class: "bloc demi" }, [
        el("div", { class: "bloc-tete" }, [el("h2", { text: "Mes tâches" }), el("a", { href: "#/taches", class: "lien-fleche", text: "Toutes les tâches" })]),
        miennes.length ? el("ul", { class: "liste-taches" }, miennes.map(ligneTacheCourte)) : videBloc("Rien pour toi en ce moment.")
      ]);
      // Relances partenaires
      var relances = pv.filter(estARelancer).sort(function (x, y) { return String(x.prochaine_action_le || "0").localeCompare(String(y.prochaine_action_le || "0")); });
      var blocRel = el("section", { class: "bloc demi" }, [
        el("div", { class: "bloc-tete" }, [el("h2", { text: "Partenaires à relancer" }), el("a", { href: "#/partenaires/relance", class: "lien-fleche", text: relances.length + " au total" })]),
        relances.length ? el("ul", { class: "actions" }, relances.slice(0, 6).map(function (c) {
          var e = echeance(c.prochaine_action_le);
          return el("li", {}, [el("a", { href: "#/p/" + c.id }, [avatarPart(c, "petit"), el("span", { class: "actions-txt" }, [el("b", { text: c.nom }), el("small", { text: jamaisContacte(c) ? "Premier contact à faire" : c.prochaine_action || "Relancer" })]),
            e ? el("em", { class: e.cls, text: e.texte }) : null])]);
        })) : videBloc("Personne à relancer aujourd'hui.")
      ]);
      // Recrutement en bref
      var js = S.joueurs || [];
      var rec = el("section", { class: "bloc demi" }, [
        el("div", { class: "bloc-tete" }, [el("h2", { text: "Recrutement" }), el("a", { href: "#/recrutement", class: "lien-fleche", text: "Ouvrir" })]),
        el("div", { class: "kpis trois" }, [
          tuile("Joueurs suivis", String(js.filter(function (j) { return j.statut !== "signe" && j.statut !== "ecarte"; }).length), null, "", "#/suivis"),
          tuile("En négociation", String(js.filter(function (j) { return j.statut === "negociation" || j.statut === "offre"; }).length), null, "", "#/suivis/chauds"),
          tuile("Signés", String(js.filter(function (j) { return j.statut === "signe"; }).length), null, "ok", "#/suivis/signe")])
      ]);
      return el("div", { class: "accueil" }, [hero, el("div", { class: "deux-colonnes" }, [match, blocAgenda]), el("div", { class: "deux-colonnes" }, [blocTaches, blocRel]),
        el("div", { class: "deux-colonnes" }, [blocFinances(), rec])]);
    }
    function blocFinances() {
      var s = SAISON_COURANTE, pv = prives(), signes = pv.filter(function (c) { return !estAbandonne(c) && estSigne(c); });
      var ps = publicsSaison(publics(), s), prive = somme(signes), services = somme(signes.filter(function (c) { return natureDe(c) === "services"; }));
      var encaisse = somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); })), total = prive + ps.attendu, percu = encaisse + ps.verse;
      var dep = depensesSaison(depenses(), s), res = total - services - dep.prevu;
      return el("section", { class: "bloc demi" }, [
        el("div", { class: "bloc-tete" }, [el("h2", { text: "Finances " + s }), el("a", { href: "#/finances", class: "lien-fleche", text: "Budget global" })]),
        el("div", { class: "jauge-budget" }, [el("div", {}, [el("b", { class: "mono", text: euros(percu) }), el("span", { text: " perçus sur " + euros(total - services) })]),
          el("i", {}, [el("i", { style: "--w:" + (total - services ? Math.min(100, percu / (total - services) * 100) : 0) + "%" })])]),
        el("div", { class: "kpis trois" }, [
          tuile("Privés", compact(prive - services), signes.length + " signés", "", "#/partenaires/signes"),
          tuile("Publics", compact(ps.attendu), ps.liste.length + " dossiers", "", "#/finances/publics"),
          tuile(dep.liste.length ? (res < 0 ? "Déficit prévu" : "Excédent prévu") : "Dépenses", dep.liste.length ? compact(Math.abs(res)) : "—", dep.liste.length ? "face aux dépenses" : "à noter", dep.liste.length ? (res < 0 ? "alerte" : "ok") : "", "#/finances/compta")])
      ]);
    }
    function blocMatch(signes) {
      var avec = signes.filter(function (c) { var p = presence(c); return p && p.match; }), ref = avec.map(presence)[0];
      var bloc = el("section", { class: "bloc demi bloc-match" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Prochain match à domicile" })])]);
      if (!ref) { bloc.appendChild(videBloc("Les inscriptions des partenaires arrivent de l'appli du club au prochain passage de la synchro.")); return bloc; }
      var inscrits = avec.filter(function (c) { return presence(c).places_prochain > 0; });
      var aInviter = avec.filter(function (c) { var p = presence(c); return p.dans_appli && !p.places_prochain; });
      var hors = avec.filter(function (c) { return presence(c).dans_appli === false; });
      var places = somme(inscrits, function (c) { return presence(c).places_prochain; });
      var naif = ref.debut && !/(Z|[+-]\d\d:?\d\d)$/.test(ref.debut), tz = naif ? "UTC" : "Europe/Paris";
      var debut = ref.debut ? new Date(Date.parse(naif ? ref.debut.replace(" ", "T") + "Z" : ref.debut)) : null;
      var jj = debut ? Math.round((new Date(debut.toLocaleDateString("en-CA", { timeZone: tz })) - new Date(aujourdhui().toLocaleDateString("en-CA"))) / JOUR) : null;
      var part = avec.length ? inscrits.length / avec.length : 0;
      bloc.appendChild(el("div", { class: "match" }, [
        el("div", { class: "match-tete" }, [el("h3", { text: String(ref.match || "").replace(/^.*?\bHVB\s*vs\s*/i, "HVB – ").trim() }),
          jj != null ? el("span", { class: "match-j" + (jj <= 3 ? " proche" : ""), text: jj <= 0 ? "Aujourd'hui" : "J-" + jj }) : null]),
        debut ? el("p", { class: "muet", text: debut.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: tz }) + " · " + debut.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: tz }).replace(":", " h ") }) : null,
        el("p", { class: "match-gros" }, [el("b", { class: "mono", text: String(inscrits.length) }), el("span", { text: " / " + avec.length + " partenaires inscrits" + (places ? " · " + places + " places VIP" : "") })]),
        el("div", { class: "jauge-budget" }, [el("i", {}, [el("i", { style: "--w:" + part * 100 + "%" })])]),
        el("div", { class: "kpis trois" }, [tuile("Inscrits", String(inscrits.length), null, "ok"), tuile("À inviter", String(aInviter.length), "compte, pas de place", aInviter.length ? "alerte" : ""), tuile("Hors appli", String(hors.length), "sans compte")])
      ]));
      return bloc;
    }

    // ================= Partenaires =================
    function avatarPart(c, cls) {
      var id = suiviPar(c);
      return el("span", { class: "avatar vide part " + (cls || ""), style: "--p:" + (id ? couleurMembre(id) : "#55555e"), text: initialesNom(c.nom) });
    }
    function vuePartenaires(filtre) {
      var w = attendre("Partenaires"); if (w) return w;
      filtre = filtre || "tous";
      var tous = prives(), actifs = tous.filter(function (c) { return !estAbandonne(c); });
      var signes = actifs.filter(estSigne), prospects = actifs.filter(function (c) { return !estSigne(c); });
      var nbs = { tous: actifs.length, signes: signes.length, prospects: prospects.length, relance: actifs.filter(estARelancer).length,
        renouv: signes.filter(aRenouveler).length, contreparties: signes.filter(function (c) { return cpRestantes(c) > 0; }).length, perdus: tous.length - actifs.length };
      var q = api.sansAccent(V.q || "");
      var liste = (filtre === "perdus" ? tous.filter(estAbandonne) : filtre === "signes" ? signes : filtre === "prospects" ? prospects : filtre === "relance" ? actifs.filter(estARelancer)
        : filtre === "renouv" ? signes.filter(aRenouveler) : filtre === "contreparties" ? signes.filter(function (c) { return cpRestantes(c) > 0; }) : actifs)
        .filter(function (c) { return !V.suivi || (V.suivi === "personne" ? !suiviPar(c) : suiviPar(c) === V.suivi); })
        .filter(function (c) { if (!q) return true; var d = c.donnees || {}, e = d.entreprise || {}; return api.sansAccent([c.nom, e.activite, e.ville, (d.contacts || []).map(function (k) { return k.nom; }).join(" ")].join(" ")).indexOf(q) >= 0; })
        .sort(function (x, y) {
          if (filtre === "relance") return String(x.prochaine_action_le || "0").localeCompare(String(y.prochaine_action_le || "0"));
          return (estSigne(y) - estSigne(x)) || ((+y.montant || 0) - (+x.montant || 0)) || x.nom.localeCompare(y.nom);
        });
      // Chiffres de la saison
      var total = somme(signes), srv = somme(signes.filter(function (c) { return natureDe(c) === "services"; })), mixte = somme(signes.filter(function (c) { return natureDe(c) === "mixte"; }));
      var facture = somme(signes.filter(function (c) { return /factur|encaiss/i.test(c.etape || ""); })), encaisse = somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }));
      var avant = somme(signes, function (c) { return (c.donnees || {}).saison_precedente; }), apres = somme(signes, function (c) { return (c.donnees || {}).saison_suivante; });
      var evol = avant ? Math.round((total - avant) / avant * 100) : null;
      var nouveau = el("input", { type: "text", placeholder: "+ Nouveau prospect (nom de l'entreprise)", "aria-label": "Nouveau prospect" });
      var ajout = el("form", { class: "ajout-rapide" }, [nouveau, el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
      ajout.addEventListener("submit", function (ev) {
        ev.preventDefault(); var n = nouveau.value.trim(); if (!n) return;
        var etapes = (D.activite && D.activite.etapes) || [];
        db.from("clients").insert({ activite_id: ACT, nom: n, etape: etapes[0] || null, type: "prospect", donnees: { suivi_par: S.moi } }).select().single().then(verifier).then(function (r) {
          D.clients.push(r.data); toast("Prospect ajouté"); api.aller("#/p/" + r.data.id);
        });
      });
      var tete = el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: "Harnes Volley-Ball · " + SAISON_COURANTE }), el("h1", { text: "Partenaires" }),
        el("p", { class: "page-texte", text: "Sponsors, mécènes et prospects. Les fiches signées partent seules dans l'appli du club (sans aucun montant)." })]), ajout]);
      var kpis = el("section", { class: "bloc bloc-kpis" }, [
        el("div", { class: "saison-ligne" }, [el("div", {}, [el("p", { class: "kpi-lib", text: "Signé pour " + SAISON_COURANTE }), el("p", { class: "gros-montant" }, [el("b", { class: "mono", text: euros(total) }),
          evol != null ? el("span", { class: "evol " + (evol >= 0 ? "hausse" : "baisse"), text: (evol >= 0 ? "+" : "") + evol + " % sur 2025-2026" }) : null])]),
          el("div", { class: "repart-cadre" }, [barreRepartition([{ nom: "Financier", v: total - srv - mixte, c: "#ff2d3d" }, { nom: "Mixte", v: mixte, c: "#ff8a3d" }, { nom: "Services", v: srv, c: "#3ad7ff" }]),
            legende([{ nom: "Financier", v: total - srv - mixte, c: "#ff2d3d", toujours: true }, { nom: "Mixte", v: mixte, c: "#ff8a3d" }, { nom: "Services", v: srv, c: "#3ad7ff", toujours: true }])])]),
        el("div", { class: "kpis" }, [
          tuile("Facturé", euros(facture), pct(facture, total) + " du signé"),
          tuile("Encaissé", euros(encaisse), pct(encaisse, total) + " du signé", "ok"),
          tuile("Reste à encaisser", euros(total - encaisse), null, total - encaisse > 0 ? "alerte" : "ok"),
          tuile("En discussion", euros(somme(prospects)), prospects.length + " prospects", "", "#/partenaires/prospects"),
          tuile("2027-2028 prévu", euros(apres), pct(apres, total) + " déjà engagé", "", "#/partenaires/renouv")])
      ]);
      var filtres = el("div", { class: "filtres" }, [
        segments([{ id: "tous", nom: "Tous", n: nbs.tous, href: "#/partenaires" }, { id: "signes", nom: "Signés", n: nbs.signes, href: "#/partenaires/signes" }, { id: "prospects", nom: "Prospects", n: nbs.prospects, href: "#/partenaires/prospects" },
          { id: "relance", nom: "À relancer", n: nbs.relance, href: "#/partenaires/relance" }, { id: "renouv", nom: "À renouveler", n: nbs.renouv, href: "#/partenaires/renouv" },
          { id: "contreparties", nom: "Contreparties", n: nbs.contreparties, href: "#/partenaires/contreparties" }, { id: "perdus", nom: "Perdus", n: nbs.perdus, href: "#/partenaires/perdus" }], filtre),
        el("div", { class: "filtres-droite" }, [filtreSuivi(), champRecherche(V.q, "Chercher un partenaire", function (v) { V.q = v; })])
      ]);
      var lignes = liste.map(function (c) {
        var d = c.donnees || {}, e = echeance(c.prochaine_action_le), p = presence(c), k = (d.contacts || [])[0], ent = d.entreprise || {};
        return el("li", {}, [el("a", { href: "#/p/" + c.id, class: estAbandonne(c) ? "perdu" : "" }, [
          avatarPart(c, "moyen"),
          el("span", { class: "t-nom" }, [el("b", { text: c.nom }), el("small", { text: [ent.activite, ent.ville].filter(Boolean).join(" · ") || (k ? [k.nom, k.fonction].filter(Boolean).join(", ") : "Activité à renseigner") })]),
          el("span", { class: "p-pack" }, [pucePack(d.pack), natureDe(c) === "services" || natureDe(c) === "mixte" ? el("span", { class: "nature", text: NATURES[natureDe(c)] }) : null]),
          el("span", { class: "p-montant mono", text: eurosOuTiret(+c.montant) }),
          el("span", { class: "p-presence" }, [p && p.match && estSigne(c) ? el("span", { class: "presence " + (p.places_prochain ? "oui" : p.dans_appli === false ? "hors" : "non"), text: p.places_prochain ? p.places_prochain + (p.places_prochain > 1 ? " places" : " place") : p.dans_appli === false ? "Hors appli" : "Pas inscrit" }) : null]),
          el("span", { class: "t-action" + (e ? " " + e.cls : "") }, jamaisContacte(c) ? [el("span", { text: "Premier contact à faire" })] : [el("span", { text: c.prochaine_action || (e ? "Relancer" : "") }), e ? el("em", { text: e.texte }) : null]),
          puceEtape(c)
        ])]);
      });
      var tableau = el("div", { class: "tableau tableau-part" }, [
        el("div", { class: "tableau-tete" }, [el("span"), el("span", { text: "Partenaire" }), el("span", { text: "Pack" }), el("span", { class: "nb", text: SAISON_COURANTE }), el("span", { text: "Prochain match" }), el("span", { text: "Prochaine action" }), el("span", { text: "Étape" })]),
        el("ul", {}, lignes.length ? lignes : [el("li", { class: "vide-ligne", text: "Aucune fiche pour ce filtre." })])
      ]);
      // Par pack
      var packs = {};
      signes.forEach(function (c) { var k = (c.donnees || {}).pack || "Sans pack"; packs[k] = packs[k] || { n: 0, v: 0 }; packs[k].n++; packs[k].v += +c.montant || 0; });
      var ordre = Object.keys(COULEURS_PACK).concat(Object.keys(packs).filter(function (k) { return !COULEURS_PACK[k]; })).filter(function (k) { return packs[k]; });
      var blocPacks = ordre.length ? el("section", { class: "bloc demi" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Par pack" })]),
        barres(ordre.map(function (k) { return { nom: k === "Mécénat" || k === "Sans pack" ? k : "Pack " + k, v: packs[k].v, c: COULEURS_PACK[k] || "#7c7c86", n: packs[k].n + (packs[k].n > 1 ? " part." : " part.") }; }))]) : null;
      var cps = signes.filter(function (c) { return cpRestantes(c) > 0; }).sort(function (x, y) { return cpRestantes(y) - cpRestantes(x); });
      var nbCp = signes.reduce(function (s, c) { var cp = (c.donnees || {}).contreparties; return s + (Array.isArray(cp) ? cp.length : 0); }, 0);
      var blocCp = el("section", { class: "bloc demi" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Contreparties à livrer" }), el("p", { class: "bloc-aide", text: nbCp ? (nbCp - signes.reduce(function (s, c) { return s + cpRestantes(c); }, 0)) + " livrées sur " + nbCp + " promises" : "Note les contreparties promises dans chaque fiche" })]),
        cps.length ? el("ul", { class: "actions" }, cps.slice(0, 6).map(function (c) {
          return el("li", {}, [el("a", { href: "#/p/" + c.id + "/contreparties" }, [avatarPart(c, "petit"), el("span", { class: "actions-txt" }, [el("b", { text: c.nom }), el("small", { text: cpRestantes(c) + (cpRestantes(c) > 1 ? " restent à livrer" : " reste à livrer") })])])]);
        })) : videBloc(nbCp ? "Tout est livré." : "Rien de noté pour l'instant.")]);
      return el("div", { class: "partenaires" }, [tete, kpis, el("div", { class: "bloc" }, [filtres, tableau,
        el("p", { class: "pied-tableau" }, [el("b", { class: "mono", text: euros(somme(liste.filter(function (c) { return !estAbandonne(c); }))) }), " pour " + liste.length + (liste.length > 1 ? " fiches affichées" : " fiche affichée")])]),
        el("div", { class: "deux-colonnes" }, [blocPacks, blocCp])]);
    }
    function filtreSuivi() {
      var ms = equipe(); if (ms.length < 2) return null;
      return el("div", { class: "puces", role: "group", "aria-label": "Suivi par" }, ms.map(function (m) { return [m.user_id, prenom(m.user_id), couleurMembre(m.user_id)]; }).concat([["personne", "Personne", "#7c7c86"]]).map(function (x) {
        return el("button", { type: "button", class: "puce puce-membre" + (V.suivi === x[0] ? " actif" : ""), style: "--p:" + x[2], onclick: function () { V.suivi = V.suivi === x[0] ? "" : x[0]; api.rafraichir(); } }, [el("i"), x[1]]);
      }));
    }
    function champRecherche(v, ph, maj) {
      var c = el("input", { type: "search", class: "champ-recherche", value: v || "", placeholder: ph, "aria-label": ph });
      c.addEventListener("input", function () { maj(c.value); clearTimeout(champRecherche.m); champRecherche.m = setTimeout(function () { api.rafraichir(); var x = document.querySelector(".champ-recherche"); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 250); });
      return c;
    }

    // ---------- Fiche partenaire ----------
    function vueFichePartenaire(id, onglet) {
      var w = attendre("Partenaire"); if (w) return w;
      var c = D.clients.filter(function (x) { return x.id === id; })[0];
      if (!c) return el("section", { class: "vide-page" }, [el("h2", { text: "Fiche introuvable" }), el("a", { href: "#/partenaires", class: "btn-secondaire", text: "Retour aux partenaires" })]);
      if (estPublic(c)) { setTimeout(function () { history.replaceState(null, "", "#/finances/publics"); api.rafraichir(); ouvrirDossier(c); }, 0); return el("div"); }
      onglet = onglet || "fiche";
      var d = c.donnees || {}, p = presence(c), id2 = suiviPar(c), coul = id2 ? couleurMembre(id2) : "#ff2d3d";
      var etapes = ((D.activite && D.activite.etapes) || []).slice();
      if (c.etape && etapes.indexOf(c.etape) < 0) etapes.push(c.etape);
      var selEtape = el("select", { class: "select-statut et-" + (estAbandonne(c) ? "perdu" : estSigne(c) ? "signe" : "prospect"), "aria-label": "Étape" }, etapes.map(function (e) { return el("option", { value: e, selected: e === c.etape, text: e }); }));
      selEtape.addEventListener("change", function () {
        var maj = { etape: selEtape.value }; maj.type = estSigne(maj) ? "partenaire" : estAbandonne(maj) ? c.type : "prospect";
        Object.assign(c, maj); ecrire("clients", c.id, maj, "Passé en « " + maj.etape + " »"); api.rafraichir();
      });
      var hist = D.suivis.filter(function (s) { return s.client_id === c.id; });
      var cps = Array.isArray(d.contreparties) ? d.contreparties : [];
      var faits = [
        ["Pack", d.pack ? (d.pack === "Mécénat" ? "Mécénat" : "Pack " + d.pack) : null], ["Nature", NATURES[natureDe(c)] || null],
        ["Fin du contrat", d.cloture ? api.lireJour(d.cloture).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : null],
        ["Dernier échange", hist[0] ? api.quand(new Date(hist[0].le)) : "aucun"]
      ].filter(function (x) { return x[1]; });
      var hero = el("section", { class: "fiche-hero hero-part", style: "--p:" + coul }, [
        el("div", { class: "fiche-hero-fond" }),
        el("a", { class: "retour", href: "#/partenaires", text: "Partenaires" }),
        el("div", { class: "part-hero-grille" }, [
          el("div", { class: "part-ecusson" }, [el("span", { text: initialesNom(c.nom) })]),
          el("div", { class: "fiche-identite" }, [
            el("div", { class: "fiche-puces" }, [puceEtape(c), pucePack(d.pack), id2 ? pastilleMembre(id2) : el("span", { class: "muet", text: "Suivi par personne" }),
              p && p.dans_appli ? el("span", { class: "puce-info", text: p.comptes + (p.comptes > 1 ? " comptes" : " compte") + " dans l'appli" }) : null]),
            el("h1", { class: "part-nom", text: c.nom }),
            (d.entreprise || {}).activite ? el("p", { class: "fiche-club", text: d.entreprise.activite }) : null,
            faits.length ? el("dl", { class: "fiche-faits" }, faits.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", { text: x[1] })]); })) : null,
            el("div", { class: "fiche-actions" }, [selEtape,
              el("button", { type: "button", class: "btn-principal", text: "Modifier la fiche", onclick: function () { editerPartenaire(c); } }),
              el("button", { type: "button", class: "btn-secondaire", text: "En faire une tâche", onclick: function () { nouvelleTache({ titre: (c.prochaine_action || "Suivre") + " – " + c.nom, client_id: c.id, echeance: c.prochaine_action_le || api.isoJour(new Date()) }); } })])
          ]),
          el("div", { class: "part-montants" }, [
            el("div", { class: "pm-courant" }, [el("span", { text: SAISON_COURANTE }), el("b", { class: "mono", text: eurosOuTiret(+c.montant) })]),
            el("div", {}, [el("span", { text: "2025-2026" }), el("b", { class: "mono", text: eurosOuTiret(+d.saison_precedente) })]),
            el("div", {}, [el("span", { text: "2027-2028 prévu" }), el("b", { class: "mono", text: eurosOuTiret(+d.saison_suivante) })])])
        ])
      ]);
      var tabs = sousOnglets([["#/p/" + c.id, "fiche", "Fiche"], ["#/p/" + c.id + "/historique", "historique", "Historique" + (hist.length ? " · " + hist.length : "")],
        ["#/p/" + c.id + "/contreparties", "contreparties", "Contreparties" + (cps.length ? " · " + cps.filter(function (x) { return x.fait; }).length + "/" + cps.length : "")]], onglet);
      var corps = onglet === "historique" ? [api.blocSection("Noter un échange", formEchange(c)), api.blocSection("Historique", filEchanges(hist))]
        : onglet === "contreparties" ? [api.blocSection("Contreparties", blocContreparties(c), "Ce qui a été promis dans le contrat, coché quand c'est livré. La liste suit celle de l'appli du club.")]
        : ficheLecture(c);
      return el("div", { class: "fiche" }, [hero, el("div", { class: "fiche-corps" }, [tabs].concat(corps))]);
    }
    function ficheLecture(c) {
      var d = c.donnees || {}, ent = d.entreprise || {}, p = presence(c), e = echeance(c.prochaine_action_le);
      var infos = function (lignes) {
        lignes = lignes.filter(function (x) { return x[1]; });
        return lignes.length ? el("dl", { class: "infos" }, lignes.map(function (x) { return el("div", {}, [el("dt", { text: x[0] }), el("dd", {}, [x[1]])]); })) : null;
      };
      var site = api.lienSur(ent.site);
      var blocs = [];
      blocs.push(api.blocSection("Suivi", el("div", { class: "suivi-prochain" + (e ? " " + e.cls : "") }, [
        el("div", {}, [el("p", { class: "kpi-lib", text: "Prochaine action" }), el("p", { class: "suivi-texte", text: jamaisContacte(c) ? "Premier contact à faire" : c.prochaine_action || "Rien de prévu" })]),
        e ? el("span", { class: "suivi-date", text: e.texte }) : null,
        el("a", { class: "btn-secondaire petit", href: "#/p/" + c.id + "/historique", text: "Noter un échange" })])));
      var contacts = (d.contacts || []).filter(function (k) { return k.nom || k.tel || k.email; });
      blocs.push(api.blocSection("Contacts", contacts.length ? el("div", { class: "contacts" }, contacts.map(function (k) {
        return el("div", { class: "contact" }, [el("span", { class: "avatar vide petit", style: "--p:#55555e", text: initialesNom(k.nom || k.email) }),
          el("div", {}, [el("b", { text: k.nom || "Contact" }), k.fonction ? el("small", { text: k.fonction }) : null,
            el("div", { class: "contact-liens" }, [k.tel && api.lienTel(k.tel) ? el("a", { href: api.lienTel(k.tel), text: k.tel }) : null, k.email ? el("a", { href: "mailto:" + k.email, text: k.email }) : null])])]);
      })) : videBloc("Aucun contact noté.")));
      blocs.push(api.blocSection("Entreprise", infos([["Raison sociale", ent.nom], ["Métier", ent.activite], ["Ville", ent.ville], ["Téléphone", ent.tel && api.lienTel(ent.tel) ? el("a", { href: api.lienTel(ent.tel), text: ent.tel }) : ent.tel],
        ["Site internet", site ? el("a", { href: site, target: "_blank", rel: "noopener noreferrer", text: ent.site }) : ent.site]]) || videBloc("Rien de noté sur l'entreprise.")));
      var av = String(d.avantages || "").split(", ").filter(Boolean);
      blocs.push(api.blocSection("Partenariat", el("div", { class: "pile" }, [
        av.length ? el("div", { class: "puces" }, av.map(function (x) { return el("span", { class: "puce actif", style: "--p:#ff2d3d", text: x }); })) : null,
        d.description ? el("p", { class: "texte-libre", text: d.description }) : videBloc("Contrat et contreparties non décrits."),
        p && p.match ? el("p", { class: "muet", text: "Prochain match : " + (p.places_prochain ? p.places_prochain + (p.places_prochain > 1 ? " places réservées" : " place réservée") : p.dans_appli === false ? "pas de compte dans l'appli du club" : "pas encore inscrit") + (p.places_vip ? " · " + p.places_vip + " places VIP par match" : "") }) : null])));
      if (c.notes) blocs.push(api.blocSection("Notes", el("p", { class: "texte-libre", text: c.notes })));
      return [el("div", { class: "deux-colonnes" }, blocs.slice(0, 2)), el("div", { class: "deux-colonnes" }, blocs.slice(2, 4))].concat(blocs.slice(4));
    }
    function formEchange(c) {
      var type = choix(["appel", "mail", "rdv", "note"].map(function (t) { return [t, TYPES_SUIVI[t]]; }), "appel");
      var texte = zone("", "Ce qui s'est dit (ex. intéressé par le pack Business, rappeler après son conseil)", 3);
      var suite = saisie(c.prochaine_action, "Prochaine action (ex. Envoyer la proposition)"), le = saisie(c.prochaine_action_le, "", "date");
      var raccourcis = el("div", { class: "puces" }, [["Demain", 1], ["Dans 1 semaine", 7], ["Dans 1 mois", 30]].map(function (x) {
        return el("button", { type: "button", class: "puce", onclick: function () { le.value = api.isoJour(new Date(Date.now() + x[1] * JOUR)); } }, [x[0]]);
      }));
      var f = el("form", { class: "echange-form" }, [el("div", { class: "rangee" }, [type]), texte, el("p", { class: "edit-sous", text: "Et ensuite" }), el("div", { class: "rangee" }, [suite, le]), raccourcis,
        el("div", {}, [el("button", { type: "submit", class: "btn-principal petit", text: "Noter l'échange" })])]);
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var t = texte.value.trim(), maj = { prochaine_action: suite.value.trim() || null, prochaine_action_le: le.value || null };
        var change = maj.prochaine_action !== (c.prochaine_action || null) || maj.prochaine_action_le !== (c.prochaine_action_le || null);
        if (!t && !change) { toast("Écris ce qui s'est dit, ou la prochaine action"); return; }
        var envois = [];
        if (t) envois.push(db.from("suivis").insert({ activite_id: ACT, client_id: c.id, type: type.value, contenu: t }).select().single().then(verifier).then(function (r) { D.suivis.unshift(r.data); }));
        if (change) { Object.assign(c, maj); envois.push(ecrire("clients", c.id, maj)); }
        Promise.all(envois).then(function () { toast(t ? "Échange noté" : "Prochaine action mise à jour"); document.activeElement && document.activeElement.blur && document.activeElement.blur(); api.rafraichir(); });
      });
      return f;
    }
    function filEchanges(hist) {
      return hist.length ? el("ul", { class: "fil" }, hist.map(function (s) {
        var le = new Date(s.le);
        return el("li", {}, [el("span", { class: "fil-type", text: TYPES_SUIVI[s.type] || s.type }), el("p", { text: s.contenu }),
          el("small", { text: le.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long", year: le.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }) })]);
      })) : videBloc("Pas encore d'échange noté.");
    }
    function blocContreparties(c) {
      var liste = Array.isArray((c.donnees || {}).contreparties) ? c.donnees.contreparties.slice() : [];
      var enregistrer = function () { c.donnees = Object.assign({}, c.donnees || {}, { contreparties: liste }); ecrire("clients", c.id, { donnees: c.donnees }); api.rafraichir(); };
      var nouvelle = el("input", { type: "text", placeholder: "Ajouter une contrepartie (ex. Logo sur le maillot, 4 places VIP par match)", "aria-label": "Nouvelle contrepartie" });
      var f = el("form", { class: "ajout-rapide large" }, [nouvelle, el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
      f.addEventListener("submit", function (ev) { ev.preventDefault(); if (!nouvelle.value.trim()) return; liste.push({ texte: nouvelle.value.trim(), fait: false }); enregistrer(); });
      var faites = liste.filter(function (x) { return x.fait; }).length;
      return el("div", { class: "pile" }, [
        liste.length ? el("div", { class: "jauge-budget" }, [el("div", {}, [el("b", { class: "mono", text: faites + " / " + liste.length }), el("span", { text: " livrées" })]), el("i", {}, [el("i", { style: "--w:" + faites / liste.length * 100 + "%" })])]) : null,
        el("ul", { class: "cases" }, liste.length ? liste.map(function (x, i) {
          return el("li", { class: x.fait ? "faite" : "" }, [el("label", {}, [el("input", { type: "checkbox", checked: x.fait ? true : null, onchange: function (ev) { liste[i] = Object.assign({}, x, { fait: ev.target.checked, le: ev.target.checked ? api.isoJour(new Date()) : null }); enregistrer(); } }),
            el("span", { text: x.texte })]), x.fait && x.le ? el("small", { text: "livrée le " + jourCourt(x.le) }) : null,
            el("button", { type: "button", class: "btn-lien danger", text: "Retirer", onclick: function () { liste.splice(i, 1); enregistrer(); } })]);
        }) : [el("li", { class: "muet", text: "Aucune contrepartie notée." })]),
        f]);
    }
    function editerPartenaire(c) {
      var d = c.donnees || {}, ent = d.entreprise || {};
      var etapes = ((D.activite && D.activite.etapes) || []).slice(); if (c.etape && etapes.indexOf(c.etape) < 0) etapes.push(c.etape);
      var packs = Object.keys(COULEURS_PACK); if (d.pack && packs.indexOf(d.pack) < 0) packs.push(d.pack);
      var f = {
        nom: saisie(c.nom, "Nom affiché"), etape: choix(etapes.map(function (e) { return [e, e]; }), c.etape, null),
        pack: choix(packs.map(function (x) { return [x, x === "Mécénat" ? "Mécénat (sur mesure)" : "Pack " + x + (PRIX_PACK[x] ? " · " + fmt.format(PRIX_PACK[x]) + " €" : "")]; }), d.pack, "Pack à choisir"),
        nature: choix(Object.keys(NATURES).map(function (k) { return [k, NATURES[k] + (k === "services" ? " (prestations, produits)" : k === "mixte" ? " (argent et services)" : " (argent versé)")]; }), d.nature, "Nature à choisir"),
        cloture: saisie(d.cloture, "", "date"),
        avant: saisie(d.saison_precedente, "—", "number"), montant: saisie(c.montant, "—", "number"), apres: saisie(d.saison_suivante, "—", "number"),
        nouveau: el("input", { type: "checkbox", checked: d.nouveau ? true : null }),
        entNom: saisie(ent.nom, "Ex. Garage Dupont SAS"), entActivite: zone(ent.activite, "Ce que fait l'entreprise", 2), entVille: saisie(ent.ville, "Ex. Lens"), entTel: saisie(ent.tel, "03 …", "tel"), entSite: saisie(ent.site, "www…"),
        description: zone(d.description, "Ce qui a été promis dans le contrat"), action: saisie(c.prochaine_action, "Ex. Envoyer la proposition"), actionLe: saisie(c.prochaine_action_le, "", "date"),
        notes: zone(c.notes, "Notes")
      };
      f.pack.addEventListener("change", function () { if (PRIX_PACK[f.pack.value] && f.montant.value === "") f.montant.value = PRIX_PACK[f.pack.value]; });
      var suivi = choixMembre(suiviPar(c));
      var choisis = String(d.avantages || "").split(", ").filter(Boolean);
      var avantages = el("div", { class: "puces" }, AVANTAGES.concat(choisis.filter(function (x) { return AVANTAGES.indexOf(x) < 0; })).map(function (x) {
        var b = el("button", { type: "button", class: "puce" + (choisis.indexOf(x) >= 0 ? " actif" : ""), style: "--p:#ff2d3d", text: x });
        b.addEventListener("click", function () { b.classList.toggle("actif"); }); return b;
      }));
      var contacts = editeurContacts(d.contacts);
      var form = el("form", { class: "edition-form", id: "form-part" }, [
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Partenariat" }), el("div", { class: "grille" }, [champ("Nom affiché", f.nom, true), champ("Étape", f.etape), champ("Pack", f.pack), champ("Nature", f.nature), champ("Fin du contrat", f.cloture)]),
          equipe().length > 1 ? el("div", { class: "champ large" }, [el("span", { text: "Suivi par" }), suivi.bloc]) : null,
          el("p", { class: "edit-sous", text: "Montants par saison" }),
          el("div", { class: "grille trois" }, [champ("2025-2026", f.avant), champ(SAISON_COURANTE, f.montant), champ("2027-2028 prévu", f.apres)]),
          el("label", { class: "case" }, [f.nouveau, el("span", { text: "Nouveau partenaire cette saison" })])]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Entreprise" }), el("div", { class: "grille" }, [champ("Raison sociale", f.entNom, true), champ("Métier, activité", f.entActivite, true), champ("Ville", f.entVille), champ("Téléphone", f.entTel), champ("Site internet", f.entSite, true)])]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Contacts" }), contacts.bloc]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Avantages et contrat" }), avantages, champ("Contrat et contreparties", f.description, true)]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Suivi" }), el("div", { class: "grille" }, [champ("Prochaine action", f.action, true), champ("Pour le", f.actionLe)]), champ("Notes", f.notes, true)])
      ]);
      var fermer = panneau(c.nom, "Modifier la fiche", [form], [
        el("button", { type: "button", class: "btn-lien danger", text: "Supprimer la fiche", onclick: function () {
          if (!confirm("Supprimer la fiche « " + c.nom + " » et son historique ?")) return;
          db.from("clients").delete().eq("id", c.id).then(verifier).then(function () { D.clients = D.clients.filter(function (x) { return x.id !== c.id; }); fermer(); toast("Fiche supprimée"); api.aller("#/partenaires"); });
        } }),
        el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: function () { fermer(); } }),
        el("button", { type: "submit", class: "btn-principal", form: "form-part", text: "Enregistrer" })]);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var donnees = Object.assign({}, d, {
          pack: f.pack.value || null, nature: f.nature.value || null, cloture: f.cloture.value || null, saison_precedente: nombre(f.avant), saison_suivante: nombre(f.apres), nouveau: f.nouveau.checked || null,
          avantages: Array.prototype.filter.call(avantages.children, function (b) { return b.classList.contains("actif"); }).map(function (b) { return b.textContent; }).join(", ") || null,
          contacts: contacts.valeur(), description: f.description.value.trim() || null, suivi_par: suivi.valeur()
        });
        var e = { nom: f.entNom.value.trim() || null, activite: f.entActivite.value.trim() || null, ville: f.entVille.value.trim() || null, site: f.entSite.value.trim() || null, tel: f.entTel.value.trim() || null };
        donnees.entreprise = e.nom || e.activite || e.ville || e.site || e.tel ? e : null;
        delete donnees.couleur;
        var k = donnees.contacts[0], etape = f.etape.value || null;
        var maj = { nom: f.nom.value.trim() || c.nom, etape: etape, type: estSigne({ etape: etape }) ? "partenaire" : estAbandonne({ etape: etape }) ? c.type : "prospect", montant: nombre(f.montant),
          contact: k ? [k.nom, k.tel, k.email].filter(Boolean).join(" · ") : null, donnees: donnees, prochaine_action: f.action.value.trim() || null, prochaine_action_le: f.actionLe.value || null, notes: f.notes.value.trim() || null };
        Object.assign(c, maj); fermer(); api.rafraichir();
        ecrire("clients", c.id, maj, "Fiche enregistrée");
      });
    }
    function editeurContacts(liste) {
      var corps = el("div", { class: "contacts-edit" });
      var ajouter = function (k) {
        var s = function (cle, ph, type) { var i = saisie(k[cle], ph, type); i.dataset.cle = cle; return i; };
        var carte = el("div", { class: "contact-edit" }, [el("div", { class: "grille" }, [champ("Nom", s("nom", "Prénom Nom")), champ("Fonction", s("fonction", "Ex. Directeur commercial")), champ("Téléphone", s("tel", "06 …", "tel")), champ("E-mail", s("email", "nom@entreprise.fr", "email"))]),
          el("button", { type: "button", class: "btn-lien danger", text: "Retirer ce contact", onclick: function () { carte.remove(); } })]);
        corps.appendChild(carte);
      };
      (liste || []).forEach(ajouter); if (!(liste || []).length) ajouter({});
      return { bloc: el("div", {}, [corps, el("button", { type: "button", class: "btn-secondaire petit", text: "+ Ajouter un contact", onclick: function () { ajouter({}); } })]),
        valeur: function () { return Array.prototype.map.call(corps.children, function (x) { var k = {}; x.querySelectorAll("input").forEach(function (i) { k[i.dataset.cle] = i.value.trim() || null; }); return k; }).filter(function (k) { return k.nom || k.email || k.tel; }); } };
    }

    // ================= Finances =================
    function vueFinances(section) {
      var w = attendre("Finances"); if (w) return w;
      section = section === "publics" || section === "compta" ? section : "budget";
      var tete = el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: "Harnes Volley-Ball" }), el("h1", { text: section === "publics" ? "Financements publics" : section === "compta" ? "Comptabilité" : "Budget global" }),
        el("p", { class: "page-texte", text: section === "publics" ? "Subventions de la Région, du Département, de la Ville, de l'ANS… Une subvention d'année civile compte pour moitié sur chaque saison." : section === "compta" ? "Dépenses du club face aux recettes. Visible de toute l'équipe : note des totaux par poste plutôt que le salaire de chaque personne." : "Partenaires privés et financements publics, saison par saison (1er juillet - 30 juin)." })]), choixSaison()]);
      var nav = sousOnglets([["#/finances", "budget", "Budget global"], ["#/finances/publics", "publics", "Financements publics"], ["#/finances/compta", "compta", "Comptabilité"]], section);
      return el("div", { class: "finances" }, [tete, nav].concat(section === "publics" ? vuePublics() : section === "compta" ? vueCompta() : vueBudget()));
    }
    function vueBudget() {
      var saison = V.saison || SAISON_COURANTE, courante = saison === SAISON_COURANTE;
      var pv = prives(), pubs = publics();
      var signes = pv.filter(function (c) { return !estAbandonne(c) && estSigne(c) && montantSaison(c, saison) > 0; });
      var prospects = pv.filter(function (c) { return !estAbandonne(c) && !estSigne(c); });
      var mS = function (c) { return montantSaison(c, saison); };
      var prive = somme(signes, mS), services = somme(signes.filter(function (c) { return natureDe(c) === "services"; }), mS);
      var encaissePrive = courante ? somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }), mS) : 0;
      var ps = publicsSaison(pubs, saison), total = prive + ps.attendu, percu = encaissePrive + ps.verse;
      var avant = SAISONS[SAISONS.indexOf(saison) - 1], evol = null;
      if (avant) {
        var pA = somme(pv.filter(function (c) { return !estAbandonne(c) && estSigne(c); }), function (c) { return montantSaison(c, avant); }), gA = publicsSaison(pubs, avant).attendu;
        if (pA + gA && (gA || !ps.attendu)) evol = Math.round((total - pA - gA) / (pA + gA) * 100);
      }
      var parts = [{ nom: "Privés en argent", v: prive - services, c: "#ff2d3d", toujours: true }, { nom: "Privés en services", v: services, c: "#ff8a3d" },
        { nom: "Publics accordés", v: ps.accorde, c: "#3ad7ff", toujours: true }, { nom: "Publics en attente", v: ps.attente, c: "#2b6f86" }];
      var hero = el("section", { class: "bloc bloc-hero-fin" }, [
        el("p", { class: "kpi-lib", text: "Budget partenariats " + saison }),
        el("p", { class: "gros-montant" }, [el("b", { class: "mono", text: euros(total) }), evol != null ? el("span", { class: "evol " + (evol >= 0 ? "hausse" : "baisse"), text: (evol >= 0 ? "+" : "") + evol + " % sur " + avant }) : null]),
        el("p", { class: "muet", text: ps.attente ? "dont " + euros(ps.attente) + " de subventions en attente de décision" : courante ? "signés ou accordés" : "prévus sur la saison" }),
        barreRepartition(parts), legende(parts, total),
        el("div", { class: "kpis" }, [
          tuile("Perçu", courante ? euros(percu) : saison < SAISON_COURANTE ? euros(ps.verse) : "—", courante && total ? pct(percu, total) + " du budget" : saison < SAISON_COURANTE ? "subventions versées" : "saison à venir", "ok"),
          tuile("Reste à percevoir", euros(total - services - percu), "hors services", total - services - percu > 0 ? "alerte" : ""),
          tuile("Sûr", euros(prive - services + ps.accorde), "signé ou accordé, hors services", "ok"),
          tuile("Prospects privés", courante ? euros(somme(prospects)) : "—", prospects.length + " en discussion, non comptés")])
      ]);
      var carte = function (titre, montant, sous, lignes, lien, txt) {
        return el("section", { class: "bloc demi" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: titre }), el("span", { class: "part-pct mono", text: pct(montant, total) })]),
          el("p", { class: "gros-montant compact" }, [el("b", { class: "mono", text: euros(montant) }), el("span", { class: "muet", text: " " + sous })]),
          el("dl", { class: "lignes" }, lignes.filter(Boolean).reduce(function (t, l) { return t.concat([el("dt", { text: l[0] }), el("dd", { class: "mono " + (l[2] || ""), text: l[1] })]); }, [])),
          el("a", { class: "lien-fleche", href: lien, text: txt })]);
      };
      var cPrive = carte("Partenaires privés", prive, signes.length + (signes.length > 1 ? " partenaires" : " partenaire"), [
        courante ? ["Encaissé", euros(encaissePrive), "ok"] : null, courante ? ["Reste à encaisser", euros(prive - services - encaissePrive), prive - services - encaissePrive > 0 ? "alerte" : ""] : null,
        services ? ["En services", euros(services)] : null, courante ? ["Prospects en discussion", prospects.length + " · " + euros(somme(prospects))] : null], "#/partenaires", "Voir les partenaires");
      var cPublic = carte("Financements publics", ps.attendu, ps.liste.length + (ps.liste.length > 1 ? " dossiers" : " dossier"), [
        ["Accordé", euros(ps.accorde), "ok"], ["En attente de décision", ps.enAttente.length + " · " + euros(ps.attente), ps.attente ? "alerte" : ""], ["Versé", euros(ps.verse), "ok"],
        ["Reste à percevoir", euros(ps.attendu - ps.verse), ps.attendu - ps.verse > 0 ? "alerte" : ""]], "#/finances/publics", "Voir les dossiers");
      var dep = depensesSaison(depenses(), saison), res = total - services - dep.prevu;
      var cDep = el("section", { class: "bloc demi" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Face aux dépenses" })]),
        dep.liste.length ? el("p", { class: "gros-montant compact" }, [el("b", { class: "mono " + (res < 0 ? "negatif" : "positif"), text: (res > 0 ? "+ " : "") + euros(res) }), el("span", { class: "muet", text: res < 0 ? " de déficit prévu" : " d'excédent prévu" })])
          : videBloc("Aucune dépense notée pour " + saison + ". Note les salaires, déplacements, salle… dans Comptabilité pour voir l'équilibre."),
        dep.liste.length ? el("dl", { class: "lignes" }, [el("dt", { text: "Recettes (hors services)" }), el("dd", { class: "mono", text: euros(total - services) }), el("dt", { text: "Dépenses prévues" }), el("dd", { class: "mono", text: euros(dep.prevu) }),
          el("dt", { text: "Déjà payé" }), el("dd", { class: "mono", text: euros(dep.paye) })]) : null,
        el("a", { class: "lien-fleche", href: "#/finances/compta", text: dep.liste.length ? "Voir la comptabilité" : "Ouvrir la comptabilité" })]);
      // D'où vient l'argent
      var sources = [], packs = {};
      signes.forEach(function (c) { var k = (c.donnees || {}).pack || "Sans pack"; packs[k] = packs[k] || { n: 0, v: 0 }; packs[k].n++; packs[k].v += mS(c); });
      Object.keys(COULEURS_PACK).concat(Object.keys(packs).filter(function (k) { return !COULEURS_PACK[k]; })).forEach(function (k) {
        if (packs[k]) sources.push({ nom: k === "Mécénat" || k === "Sans pack" ? k : "Pack " + k, sous: "Privé · " + packs[k].n + (packs[k].n > 1 ? " partenaires" : " partenaire"), v: packs[k].v, c: COULEURS_PACK[k] || "#7c7c86", n: pct(packs[k].v, total) });
      });
      ps.liste.map(function (c) { var s = statutPublic(c); return { c: c, v: attenduPublic(c) * partPublic(c, saison), att: s === "depose" || s === "prepa" }; }).filter(function (x) { return x.v > 0; })
        .sort(function (x, y) { return y.v - x.v; }).forEach(function (x) {
          sources.push({ nom: x.c.nom, sous: (x.att ? "Public, en attente" : "Public, accordé") + " · " + ((x.c.donnees || {}).dispositif || "Subvention") + (partPublic(x.c, saison) < 1 ? " · moitié sur la saison" : ""), v: x.v, c: x.att ? "#2b6f86" : "#3ad7ff", n: pct(x.v, total) });
        });
      var detail = sources.length ? api.blocSection("D'où vient l'argent", barres(sources)) : null;
      return [hero, el("div", { class: "trois-colonnes" }, [cPrive, cPublic, cDep]), detail];
    }
    function vuePublics() {
      var saison = V.saison || SAISON_COURANTE, pubs = publics();
      var deLaSaison = pubs.filter(function (c) { return partPublic(c, saison) > 0; }), vivants = deLaSaison.filter(function (c) { return statutPublic(c) !== "refuse"; });
      var demande = somme(vivants, function (c) { return (c.donnees || {}).demande; }), accorde = somme(vivants, accordePublic), verse = somme(vivants, versePublic);
      var enAttente = vivants.filter(function (c) { return statutPublic(c) === "depose"; }), aDeposer = vivants.filter(function (c) { return statutPublic(c) === "prepa"; });
      var kpis = el("section", { class: "bloc" }, [el("div", { class: "kpis cinq" }, [
        tuile("Demandé", euros(demande), vivants.length + (vivants.length > 1 ? " dossiers" : " dossier")),
        tuile("Accordé", euros(accorde), demande ? pct(accorde, demande) + " du demandé" : null, accorde ? "ok" : ""),
        tuile("Versé", euros(verse), accorde ? pct(verse, accorde) + " de l'accordé" : null),
        tuile("Reste à percevoir", euros(accorde - verse), null, accorde - verse > 0 ? "alerte" : ""),
        tuile("En attente de réponse", String(enAttente.length), aDeposer.length ? aDeposer.length + " à déposer" : "aucun à déposer")])]);
      var nom = el("input", { type: "text", placeholder: "+ Nouveau dossier (Région, Département, Ville, ANS…)", "aria-label": "Organisme" });
      var ajout = el("form", { class: "ajout-rapide" }, [nom, el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
      ajout.addEventListener("submit", function (ev) {
        ev.preventDefault(); if (!nom.value.trim()) return;
        db.from("clients").insert({ activite_id: ACT, nom: nom.value.trim(), etape: ETAPES_PUBLIC[0], type: "autre", donnees: { public: true, saison: saison } }).select().single().then(verifier).then(function (r) {
          D.clients.push(r.data); api.rafraichir(); ouvrirDossier(r.data);
        });
      });
      var tri = deLaSaison.slice().sort(function (x, y) {
        var ix = statutPublic(x) === "refuse" ? 99 : ETAPES_PUBLIC.indexOf(x.etape), iy = statutPublic(y) === "refuse" ? 99 : ETAPES_PUBLIC.indexOf(y.etape);
        return ix !== iy ? ix - iy : (+y.montant || +(y.donnees || {}).demande || 0) - (+x.montant || +(x.donnees || {}).demande || 0);
      });
      var lignes = tri.map(function (c) {
        var d = c.donnees || {}, st = statutPublic(c), e = c.prochaine_action_le ? echeance(c.prochaine_action_le) : null;
        var ech = e ? [c.prochaine_action || "À faire", e.texte, e.cls] : d.versement_le && st !== "verse" ? ["Versement prévu", jourCourt(d.versement_le), ""] : null;
        return el("li", {}, [el("a", { href: "#", class: st === "refuse" ? "perdu" : "", onclick: function (ev) { ev.preventDefault(); ouvrirDossier(c); } }, [
          el("span", { class: "avatar vide moyen pub", style: "--p:#3ad7ff", text: initialesNom(c.nom) }),
          el("span", { class: "t-nom" }, [el("b", { text: c.nom }), el("small", { text: (d.dispositif || "Dispositif à préciser") + (partPublic(c, saison) < 1 ? " · moitié sur " + saison : "") })]),
          el("span", { class: "p-montant mono", text: eurosOuTiret(+d.demande) }),
          el("span", { class: "p-montant mono fort", text: st === "accorde" || st === "verse" ? eurosOuTiret(+c.montant) : "—" }),
          el("span", { class: "p-montant mono", text: eurosOuTiret(versePublic(c)) }),
          el("span", { class: "t-action " + (ech ? ech[2] : "") }, ech ? [el("span", { text: ech[0] }), el("em", { text: ech[1] })] : []),
          el("span", { class: "etape pub-" + st, text: c.etape || "À préparer" })])]);
      });
      return [kpis, el("div", { class: "bloc" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Dossiers " + saison }), ajout]),
        el("div", { class: "tableau tableau-pub" }, [el("div", { class: "tableau-tete" }, [el("span"), el("span", { text: "Organisme" }), el("span", { class: "nb", text: "Demandé" }), el("span", { class: "nb", text: "Accordé" }), el("span", { class: "nb", text: "Versé" }), el("span", { text: "Prochaine échéance" }), el("span", { text: "Statut" })]),
          el("ul", {}, lignes.length ? lignes : [el("li", { class: "vide-ligne", text: "Aucun dossier pour " + saison + "." })])])])];
    }
    function ouvrirDossier(c) {
      var d = c.donnees || {};
      var f = {
        nom: saisie(c.nom, "Ex. Région Hauts-de-France"), dispositif: saisie(d.dispositif, "Ex. Aide aux clubs de haut niveau"),
        saison: choix(SAISONS.map(function (x) { return [x, x]; }), d.saison || "2026-2027", null),
        etape: choix(ETAPES_PUBLIC.concat(c.etape && ETAPES_PUBLIC.indexOf(c.etape) < 0 ? [c.etape] : []).map(function (x) { return [x, x]; }), c.etape || ETAPES_PUBLIC[0], null),
        demande: saisie(d.demande, "—", "number"), accorde: saisie(c.montant, "—", "number"), verse: saisie(d.verse, "—", "number"),
        depot: saisie(d.depot_le, "", "date"), decision: saisie(d.decision_le, "", "date"), versement: saisie(d.versement_le, "", "date"),
        conditions: zone(d.description, "Objet du dossier, pièces à fournir, conditions, bilan à rendre…"), action: saisie(c.prochaine_action, "Ex. Envoyer le bilan d'utilisation"),
        actionLe: saisie(c.prochaine_action_le, "", "date"), notes: zone(c.notes, "Notes")
      };
      var contacts = editeurContacts(d.contacts);
      var hist = D.suivis.filter(function (s) { return s.client_id === c.id; });
      var form = el("form", { class: "edition-form", id: "form-dossier" }, [
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Dossier" }), el("div", { class: "grille" }, [champ("Organisme", f.nom, true), champ("Dispositif", f.dispositif, true), champ("Saison", f.saison), champ("Statut", f.etape)])]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Montants" }), el("div", { class: "grille trois" }, [champ("Demandé", f.demande), champ("Accordé", f.accorde), champ("Versé", f.verse)])]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Calendrier" }), el("div", { class: "grille trois" }, [champ("Déposé le", f.depot), champ("Décision le", f.decision), champ("Versement prévu le", f.versement)])]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Interlocuteurs" }), contacts.bloc]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Objet et conditions" }), f.conditions]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Suivi" }), el("div", { class: "grille" }, [champ("Prochaine action", f.action, true), champ("Pour le", f.actionLe)]), champ("Notes", f.notes, true)]),
        el("fieldset", { class: "edit-section" }, [el("legend", { text: "Historique" }), filEchanges(hist)])
      ]);
      var fermer = panneau(c.nom, "Financement public", [form], [
        el("button", { type: "button", class: "btn-lien danger", text: "Supprimer le dossier", onclick: function () {
          if (!confirm("Supprimer le dossier « " + c.nom + " » ?")) return;
          db.from("clients").delete().eq("id", c.id).then(verifier).then(function () { D.clients = D.clients.filter(function (x) { return x.id !== c.id; }); fermer(); toast("Dossier supprimé"); api.rafraichir(); });
        } }),
        el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: function () { fermer(); } }),
        el("button", { type: "submit", class: "btn-principal", form: "form-dossier", text: "Enregistrer" })]);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var donnees = Object.assign({}, d, { public: true, dispositif: f.dispositif.value.trim() || null, saison: f.saison.value, demande: nombre(f.demande), verse: nombre(f.verse),
          depot_le: f.depot.value || null, decision_le: f.decision.value || null, versement_le: f.versement.value || null, contacts: contacts.valeur(), description: f.conditions.value.trim() || null });
        var k = donnees.contacts[0];
        var maj = { nom: f.nom.value.trim() || c.nom, etape: f.etape.value, type: "autre", montant: nombre(f.accorde), contact: k ? [k.nom, k.tel, k.email].filter(Boolean).join(" · ") : null,
          donnees: donnees, prochaine_action: f.action.value.trim() || null, prochaine_action_le: f.actionLe.value || null, notes: f.notes.value.trim() || null };
        Object.assign(c, maj); V.saison = donnees.saison; fermer(); api.rafraichir();
        ecrire("clients", c.id, maj, "Dossier enregistré");
      });
    }
    function vueCompta() {
      var saison = V.saison || SAISON_COURANTE, courante = saison === SAISON_COURANTE;
      var pv = prives(), pubs = publics();
      var signes = pv.filter(function (c) { return !estAbandonne(c) && estSigne(c) && montantSaison(c, saison) > 0; });
      var mS = function (c) { return montantSaison(c, saison); };
      var ps = publicsSaison(pubs, saison);
      var recPrive = somme(signes, mS), services = somme(signes.filter(function (c) { return natureDe(c) === "services"; }), mS);
      var encaisse = (courante ? somme(signes.filter(function (c) { return /encaiss/i.test(c.etape || ""); }), mS) : 0) + ps.verse;
      var dep = depensesSaison(depenses(), saison), recettes = recPrive - services + ps.attendu, res = recettes - dep.prevu, max = Math.max(recettes, dep.prevu, 1);
      var hero = el("section", { class: "bloc bloc-hero-fin" }, [
        el("p", { class: "kpi-lib", text: "Équilibre " + saison }),
        el("p", { class: "gros-montant" }, [el("b", { class: "mono " + (res < 0 ? "negatif" : "positif"), text: (res > 0 ? "+ " : "") + euros(res) }), el("span", { class: "muet", text: res < 0 ? " de déficit prévu" : " d'excédent prévu" })]),
        el("div", { class: "balance" }, [
          el("div", {}, [el("span", { text: "Recettes" }), el("span", { class: "bal-barre" }, [el("i", { class: "rec", style: "--w:" + recettes / max * 100 + "%" })]), el("b", { class: "mono", text: euros(recettes) })]),
          el("div", {}, [el("span", { text: "Dépenses" }), el("span", { class: "bal-barre" }, [el("i", { class: "dep", style: "--w:" + dep.prevu / max * 100 + "%" })]), el("b", { class: "mono", text: euros(dep.prevu) })])]),
        el("div", { class: "kpis" }, [
          tuile("Recettes prévues", euros(recettes), "privés " + euros(recPrive - services) + " · publics " + euros(ps.attendu)),
          tuile("Dépenses prévues", euros(dep.prevu), dep.liste.length + (dep.liste.length > 1 ? " lignes" : " ligne")),
          tuile("Déjà payé", euros(dep.paye), dep.prevu ? pct(dep.paye, dep.prevu) + " des dépenses" : null),
          tuile("Trésorerie partenaires", euros(encaisse - dep.paye), "encaissé moins payé", encaisse - dep.paye < 0 ? "alerte" : "ok")])
      ]);
      var parCat = {};
      dep.liste.forEach(function (c) { var k = (c.donnees || {}).categorie || "Autres"; parCat[k] = (parCat[k] || 0) + (+c.montant || 0); });
      var cats = CATEGORIES.concat(Object.keys(parCat).filter(function (k) { return CATEGORIES.indexOf(k) < 0; })).filter(function (k) { return parCat[k]; });
      var blocCats = cats.length ? api.blocSection("Dépenses par catégorie", barres(cats.map(function (k) { return { nom: k, v: parCat[k], c: "#ff6a3d", n: pct(parCat[k], dep.prevu) }; }))) : null;
      // Lignes de dépense, modifiables sur place
      var choixCat = function (v) { return choix(CATEGORIES.concat(v && CATEGORIES.indexOf(v) < 0 ? [v] : []).map(function (k) { return [k, k]; }), v, null); };
      var maj = function (c, m) { Object.assign(c, m); ecrire("clients", c.id, m).then(function () { api.rafraichir(); }); };
      var tri = dep.liste.slice().sort(function (x, y) { var a = CATEGORIES.indexOf((x.donnees || {}).categorie), b = CATEGORIES.indexOf((y.donnees || {}).categorie); return a !== b ? a - b : (+y.montant || 0) - (+x.montant || 0); });
      var lignes = tri.map(function (c) {
        var d = c.donnees || {}, nom = saisie(c.nom, "Libellé"), cat = choixCat(d.categorie || "Autres"), prevu = saisie(c.montant, "—", "number"), paye = saisie(d.paye, "—", "number");
        nom.addEventListener("change", function () { if (nom.value.trim()) maj(c, { nom: nom.value.trim() }); });
        cat.addEventListener("change", function () { maj(c, { donnees: Object.assign({}, c.donnees, { categorie: cat.value }) }); });
        prevu.addEventListener("change", function () { maj(c, { montant: nombre(prevu) }); });
        paye.addEventListener("change", function () { maj(c, { donnees: Object.assign({}, c.donnees, { paye: nombre(paye) }) }); });
        var solde = (+c.montant || 0) - (+d.paye || 0);
        var champ = function (t, i) { return el("label", { class: "dep-champ" }, [el("span", { text: t }), i]); };
        return el("li", { class: "dep-ligne" }, [nom, cat, champ("Prévu", prevu), champ("Payé", paye), el("span", { class: "mono dep-reste" + (solde > 0 ? " alerte" : " ok"), text: c.montant ? (solde > 0 ? euros(solde) : "Payé") : "" }),
          el("button", { type: "button", class: "btn-lien danger", text: "Retirer", onclick: function () {
            if (!confirm("Supprimer « " + c.nom + " » ?")) return;
            db.from("clients").delete().eq("id", c.id).then(verifier).then(function () { D.clients = D.clients.filter(function (x) { return x.id !== c.id; }); api.rafraichir(); });
          } })]);
      });
      var nNom = el("input", { type: "text", placeholder: "Nouvelle dépense (ex. Salaires joueurs, Bus pour Tourcoing)", "aria-label": "Libellé" }), nCat = choixCat("Salaires joueurs"), nMontant = saisie("", "Montant prévu €", "number");
      var ajout = el("form", { class: "dep-ajout" }, [nNom, nCat, nMontant, el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
      ajout.addEventListener("submit", function (ev) {
        ev.preventDefault(); if (!nNom.value.trim()) return;
        db.from("clients").insert({ activite_id: ACT, nom: nNom.value.trim(), type: "autre", montant: nombre(nMontant), donnees: { public: true, depense: true, saison: saison, categorie: nCat.value } })
          .select().single().then(verifier).then(function (r) { D.clients.push(r.data); toast("Dépense ajoutée"); api.rafraichir(); });
      });
      var blocDep = el("section", { class: "bloc" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Dépenses " + saison })]), ajout,
        el("div", { class: "dep-tete", "aria-hidden": "true" }, [el("span", { text: "Libellé" }), el("span", { text: "Catégorie" }), el("span", { class: "nb", text: "Prévu" }), el("span", { class: "nb", text: "Payé" }), el("span", { class: "nb", text: "Reste" }), el("span")]),
        el("ul", { class: "dep-liste" }, lignes.length ? lignes : [el("li", { class: "muet", text: "Aucune dépense notée pour " + saison + ". Ajoute les grandes lignes : salaires, déplacements, salle…" })])]);
      // Recettes ligne par ligne (lecture seule)
      var lr = signes.filter(function (c) { return natureDe(c) !== "services"; }).map(function (c) { var enc = courante && /encaiss/i.test(c.etape || ""); return { nom: c.nom, href: "#/p/" + c.id, src: "Partenaire" + ((c.donnees || {}).pack ? " · " + c.donnees.pack : ""), v: mS(c), recu: enc ? mS(c) : 0 }; })
        .concat(ps.liste.map(function (c) { var p = partPublic(c, saison), s = statutPublic(c), att = s === "depose" || s === "prepa";
          return { nom: c.nom, dossier: c, src: (att ? "Subvention en attente" : "Subvention accordée") + ((c.donnees || {}).dispositif ? " · " + c.donnees.dispositif : "") + (p < 1 ? " · moitié" : ""), v: attenduPublic(c) * p, recu: versePublic(c) * p, att: att }; }))
        .sort(function (x, y) { return y.v - x.v; });
      var blocRec = el("section", { class: "bloc" }, [el("div", { class: "bloc-tete" }, [el("h2", { text: "Recettes " + saison }), el("p", { class: "bloc-aide", text: "Elles viennent des fiches partenaires et des dossiers publics. Les partenariats en services ne sont pas comptés." })]),
        el("div", { class: "rec-tete", "aria-hidden": "true" }, [el("span", { text: "Origine" }), el("span", { text: "Type" }), el("span", { class: "nb", text: "Montant" }), el("span", { class: "nb", text: "Reçu" }), el("span", { class: "nb", text: "Reste" })]),
        el("ul", { class: "rec-liste" }, lr.length ? lr.map(function (l) {
          var reste = l.v - l.recu;
          return el("li", { class: l.att ? "attente" : "" }, [l.href ? el("a", { href: l.href }, [el("b", { text: l.nom })]) : el("a", { href: "#", onclick: function (ev) { ev.preventDefault(); ouvrirDossier(l.dossier); } }, [el("b", { text: l.nom })]),
            el("span", { class: "muet", text: l.src }), el("span", { class: "mono nb", text: euros(l.v) }), el("span", { class: "mono nb", text: l.recu ? euros(l.recu) : "—" }),
            el("span", { class: "mono nb " + (reste > 0 ? "alerte" : "ok"), text: reste > 0 ? euros(reste) : "Reçu" })]);
        }) : [el("li", { class: "muet", text: "Aucune recette signée ou accordée pour " + saison + "." })])]);
      return [hero, blocCats, blocDep, blocRec];
    }

    // ================= Tâches =================
    function triTaches(x, y) {
      if ((x.statut === "fait") !== (y.statut === "fait")) return x.statut === "fait" ? 1 : -1;
      if (x.echeance && y.echeance && x.echeance !== y.echeance) return x.echeance < y.echeance ? -1 : 1;
      if (!x.echeance !== !y.echeance) return x.echeance ? -1 : 1;
      var P = { haute: 0, moyenne: 1, basse: 2 }; return (P[x.priorite] || 1) - (P[y.priorite] || 1);
    }
    function ligneTacheCourte(t) {
      var e = echeance(t.echeance);
      return el("li", {}, [el("button", { type: "button", class: "coche-tache", "aria-label": "Terminer", onclick: function () { changerStatut(t, "fait"); } }),
        el("a", { href: "#", onclick: function (ev) { ev.preventDefault(); editerTache(t); } }, [el("span", { text: t.titre }), e ? el("em", { class: e.cls, text: e.texte }) : null]),
        pastilleMembre(t.pour, true)]);
    }
    function changerStatut(t, statut) {
      if (t.statut === statut) return;
      t.statut = statut; t.fait_le = statut === "fait" ? new Date().toISOString() : null;
      ecrire("taches", t.id, { statut: statut }, statut === "fait" ? "Bien joué : « " + t.titre + " »" : null);
      api.rafraichir();
    }
    function nouvelleTache(t) {
      var ligne = Object.assign({ activite_id: ACT, priorite: "moyenne", statut: "a-faire" }, t);
      if (ligne.pour === undefined && V.filtrePour && V.filtrePour !== "personne") ligne.pour = V.filtrePour;
      return db.from("taches").insert(ligne).select().single().then(verifier).then(function (r) { D.taches.push(r.data); toast("Tâche ajoutée : " + ligne.titre); api.rafraichir(); });
    }
    function vueTaches() {
      var w = attendre("Tâches"); if (w) return w;
      var ms = equipe(), filtre = V.filtrePour || "";
      var ts = D.taches.filter(function (t) { return !filtre || (filtre === "personne" ? !t.pour : t.pour === filtre); });
      var champT = el("input", { type: "text", placeholder: "+ Nouvelle tâche (Entrée)", "aria-label": "Nouvelle tâche" });
      var ajout = el("form", { class: "ajout-rapide" }, [champT, el("button", { type: "submit", class: "btn-principal petit", text: "Ajouter" })]);
      ajout.addEventListener("submit", function (ev) { ev.preventDefault(); if (!champT.value.trim()) return; nouvelleTache({ titre: champT.value.trim() }); });
      var tete = el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: "Harnes Volley-Ball" }), el("h1", { text: "Tâches" }),
        el("p", { class: "page-texte", text: "Les tâches du club, partagées avec toute l'équipe. Glisse une carte d'une colonne à l'autre, ou ouvre-la pour la confier à quelqu'un." })]), ajout]);
      var filtres = ms.length > 1 ? el("div", { class: "filtres" }, [el("div", { class: "puces" }, [["", "Tout le monde", "#f5f5f6"]].concat(ms.map(function (m) { return [m.user_id, prenom(m.user_id), couleurMembre(m.user_id)]; }), [["personne", "Sans personne", "#7c7c86"]]).map(function (x) {
        var n = D.taches.filter(function (t) { return t.statut !== "fait" && (!x[0] || (x[0] === "personne" ? !t.pour : t.pour === x[0])); }).length;
        return el("button", { type: "button", class: "puce puce-membre" + (filtre === x[0] ? " actif" : ""), style: "--p:" + x[2], onclick: function () { V.filtrePour = x[0]; api.rafraichir(); } }, [x[0] ? el("i") : null, x[1], el("em", { class: "mono", text: " " + n })]);
      }))]) : null;
      var kanban = el("div", { class: "kanban" }, COLONNES.map(function (col) {
        var cs = ts.filter(function (t) { return (t.statut === "bloque" ? "en-cours" : t.statut) === col[0]; }).sort(triTaches);
        var zoneCol = el("ul", { class: "kanban-cartes" }, cs.length ? cs.map(carteTache) : [el("li", { class: "kanban-vide", text: col[0] === "fait" ? "Les tâches terminées restent 14 jours." : "Rien ici." })]);
        var section = el("section", { class: "kanban-col col-" + col[0], "data-statut": col[0] }, [el("header", {}, [el("span", { text: col[1] }), el("b", { class: "mono", text: String(cs.length) })]), zoneCol]);
        section.addEventListener("dragover", function (ev) { ev.preventDefault(); section.classList.add("survol"); });
        section.addEventListener("dragleave", function (ev) { if (!section.contains(ev.relatedTarget)) section.classList.remove("survol"); });
        section.addEventListener("drop", function (ev) {
          ev.preventDefault(); section.classList.remove("survol");
          var t = D.taches.filter(function (x) { return x.id === ev.dataTransfer.getData("text/plain"); })[0]; if (t) changerStatut(t, col[0]);
        });
        return section;
      }));
      return el("div", { class: "taches" }, [tete, filtres, kanban]);
    }
    function carteTache(t) {
      var e = t.statut !== "fait" ? echeance(t.echeance) : null, c = t.client_id ? D.clients.filter(function (x) { return x.id === t.client_id; })[0] : null;
      var li = el("li", { class: "carte-tache prio-" + t.priorite + (t.statut === "fait" ? " faite" : ""), draggable: "true", style: t.pour ? "--m:" + couleurMembre(t.pour) : null }, [
        el("button", { type: "button", class: "coche-tache" + (t.statut === "fait" ? " cochee" : ""), "aria-label": t.statut === "fait" ? "Rouvrir" : "Terminer", onclick: function (ev) { ev.stopPropagation(); changerStatut(t, t.statut === "fait" ? "a-faire" : "fait"); } }),
        el("div", { class: "ct-corps" }, [el("p", { class: "ct-titre", text: t.titre }), t.notes ? el("p", { class: "ct-notes", text: t.notes }) : null,
          el("div", { class: "ct-meta" }, [e ? el("span", { class: "ct-date " + e.cls, text: e.texte }) : null, t.priorite === "haute" ? el("span", { class: "ct-prio", text: "Prioritaire" }) : null,
            c ? el("span", { class: "ct-lien", text: c.nom }) : null, pastilleMembre(t.pour)])])
      ]);
      li.addEventListener("dragstart", function (ev) { ev.dataTransfer.setData("text/plain", t.id); ev.dataTransfer.effectAllowed = "move"; li.classList.add("glisse"); });
      li.addEventListener("dragend", function () { li.classList.remove("glisse"); });
      li.addEventListener("click", function () { editerTache(t); });
      return li;
    }
    function editerTache(t) {
      var f = { titre: saisie(t.titre, "Titre"), notes: zone(t.notes, "Détails", 4), echeance: saisie(t.echeance, "", "date"),
        priorite: choix(Object.keys(PRIORITES).map(function (k) { return [k, PRIORITES[k]]; }), t.priorite || "moyenne", null),
        statut: choix(COLONNES.map(function (c) { return [c[0], c[1]]; }), t.statut === "bloque" ? "en-cours" : t.statut, null) };
      var pour = choixMembre(t.pour);
      var c = t.client_id ? D.clients.filter(function (x) { return x.id === t.client_id; })[0] : null;
      var form = el("form", { class: "edition-form", id: "form-tache" }, [
        el("fieldset", { class: "edit-section" }, [el("div", { class: "grille" }, [champ("Titre", f.titre, true), champ("Pour le", f.echeance), champ("Priorité", f.priorite), champ("Colonne", f.statut)]),
          equipe().length > 1 ? el("div", { class: "champ large" }, [el("span", { text: "Confiée à" }), pour.bloc]) : null,
          champ("Détails", f.notes, true),
          c ? el("p", { class: "edit-aide" }, ["Liée à ", el("a", { href: estPublic(c) ? "#/finances/publics" : "#/p/" + c.id, text: c.nom, onclick: function () { fermer(); } })]) : null])]);
      var fermer = panneau(t.titre, "Tâche", [form], [
        el("button", { type: "button", class: "btn-lien danger", text: "Supprimer", onclick: function () {
          if (!confirm("Supprimer la tâche « " + t.titre + " » ?")) return;
          db.from("taches").delete().eq("id", t.id).then(verifier).then(function () { D.taches = D.taches.filter(function (x) { return x.id !== t.id; }); fermer(); api.rafraichir(); });
        } }),
        el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: function () { fermer(); } }),
        el("button", { type: "submit", class: "btn-principal", form: "form-tache", text: "Enregistrer" })]);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var maj = { titre: f.titre.value.trim() || t.titre, notes: f.notes.value.trim() || null, echeance: f.echeance.value || null, priorite: f.priorite.value, statut: f.statut.value, pour: pour.valeur() };
        if (maj.statut !== t.statut) maj.fait_le = maj.statut === "fait" ? new Date().toISOString() : null;
        var envoi = Object.assign({}, maj); delete envoi.fait_le;
        Object.assign(t, maj); fermer(); api.rafraichir(); ecrire("taches", t.id, envoi, "Tâche enregistrée");
      });
    }

    // ================= Agenda =================
    function couleurAgenda(id) { var i = D.agendas.findIndex(function (a) { return a.id === id; }); return COULEURS_AGENDA[(i < 0 ? 0 : i) % COULEURS_AGENDA.length]; }
    function agendaDe(e) { return D.agendas.filter(function (a) { return a.id === e.agenda_id; })[0] || null; }
    function ecrivable(e) { var g = agendaDe(e); return !!(e.modifiable && g && g.ecriture && g.compte_id && (!g.membre_id || g.membre_id === S.moi)); }
    function agendasEcriture() { return D.agendas.filter(function (g) { return g.ecriture && g.compte_id && g.actif !== false && (!g.membre_id || g.membre_id === S.moi); }); }
    function heure(d) { return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h "); }
    function plageRdv(e) { var d = new Date(e.debut), f = new Date(e.fin); return e.journee ? "Toute la journée" : heure(d) + " – " + heure(f); }
    function lienVisio(e) { var v = e.visio || ""; return /^https?:\/\//i.test(v) ? v : null; }
    function ligneRdvCourte(e) {
      var d = new Date(e.debut);
      return el("li", { style: "--k:" + couleurAgenda(e.agenda_id) }, [el("a", { href: "#", onclick: function (ev) { ev.preventDefault(); ouvrirRdv(e); } }, [
        el("span", { class: "rdv-jour" }, [el("b", { text: String(d.getDate()) }), el("small", { text: d.toLocaleDateString("fr-FR", { month: "short" }).replace(".", "") })]),
        el("span", { class: "rdv-txt" }, [el("b", { text: e.titre || "Sans titre" }), el("small", { text: api.quand(d) + " · " + plageRdv(e) + (e.lieu ? " · " + e.lieu : "") })])])]);
    }
    // Vues : jour, semaine, mois (grilles) et liste (planning sur 4 semaines)
    var AG_H = 52, AG_DEB = 7, AG_FIN = 23;
    var VUES_AG = [["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"], ["planning", "Liste"]];
    function lireLocal(k, def) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } }
    function ecrireLocal(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* rien */ } }
    function vueAg() {
      var v = V.vueAg || lireLocal("hvb.vue-agenda", null);
      if (!VUES_AG.some(function (x) { return x[0] === v; })) v = window.matchMedia("(max-width: 760px)").matches ? "jour" : "semaine";
      return v;
    }
    function masques() { if (!V.agMasques) V.agMasques = lireLocal("hvb.agendas-masques", []); return V.agMasques; }
    function ajoutJours(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
    function lundi(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
    function periode(vue, ref) {
      if (vue === "jour") return [ref, ajoutJours(ref, 1)];
      if (vue === "semaine") { var l = lundi(ref); return [l, ajoutJours(l, 7)]; }
      if (vue === "mois") { var m = lundi(new Date(ref.getFullYear(), ref.getMonth(), 1)); return [m, ajoutJours(m, 42)]; }
      return [ref, ajoutJours(ref, 28)];
    }
    function decaler(vue, ref, s) {
      if (vue === "jour") return ajoutJours(ref, s);
      if (vue === "semaine") return ajoutJours(ref, 7 * s);
      if (vue === "mois") return new Date(ref.getFullYear(), ref.getMonth() + s, 1);
      return ajoutJours(ref, 28 * s);
    }
    function titrePeriode(vue, ref, p) {
      if (vue === "jour") return ref.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      if (vue === "mois") return ref.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
      var f = ajoutJours(p[1], -1), meme = p[0].getMonth() === f.getMonth();
      return p[0].toLocaleDateString("fr-FR", meme ? { day: "numeric" } : { day: "numeric", month: "long" }) + " – " + f.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    }
    function estJournee(e) { return !!e.journee || (new Date(e.fin) - new Date(e.debut)) >= 20 * 3600e3; }
    function visibles(a, b) {
      var m = masques();
      return D.evenements.filter(function (e) { return m.indexOf(e.agenda_id) < 0 && new Date(e.fin) > a && new Date(e.debut) < b; })
        .sort(function (x, y) { return (estJournee(y) - estJournee(x)) || (new Date(x.debut) - new Date(y.debut)); });
    }
    function allerJour(d) { V.agendaDebut = d; V.vueAg = "jour"; api.rafraichir(); }
    function peutCreer() { return agendasEcriture().length > 0; }
    function hhmm(d) { return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }

    function vueAgenda() {
      var w = attendre("Agenda"); if (w) return w;
      var vue = vueAg(), ref = V.agendaDebut || aujourdhui(), p = periode(vue, ref);
      if (!D.plage || p[0] < D.plage[0] || p[1] > D.plage[1]) { chargerEvenements(p[0]).then(api.rafraichir); return el("div", {}, [api.tetePage("Harnes Volley-Ball", "Agenda"), api.chargementBloc("Lecture des agendas…")]); }
      var nouveau = peutCreer() ? el("button", { type: "button", class: "btn-principal", text: "+ Nouveau rendez-vous", onclick: function () { ouvrirRdv(null); } }) : null;
      var tete = el("header", { class: "page-tete" }, [el("div", {}, [el("p", { class: "surtitre", text: "Harnes Volley-Ball" }), el("h1", { text: "Agenda" }),
        el("p", { class: "page-texte", text: "L'agenda commun du club : les agendas du club et ceux qu'Antonin, Arnaud et Yannick partagent depuis « Mes comptes » du cockpit." })]), nouveau]);
      var aller = function (d) { V.agendaDebut = d; api.rafraichir(); };
      var nav = el("div", { class: "agenda-nav" }, [
        el("div", { class: "agenda-fleches" }, [
          el("button", { type: "button", class: "btn-secondaire petit", text: "←", "aria-label": "Avant", onclick: function () { aller(decaler(vue, ref, -1)); } }),
          el("button", { type: "button", class: "btn-secondaire petit", text: "Aujourd'hui", onclick: function () { aller(null); } }),
          el("button", { type: "button", class: "btn-secondaire petit", text: "→", "aria-label": "Après", onclick: function () { aller(decaler(vue, ref, 1)); } })]),
        el("h2", { class: "agenda-plage", text: titrePeriode(vue, ref, p) }),
        el("div", { class: "vue-bascule", role: "tablist" }, VUES_AG.map(function (x) {
          return el("button", { type: "button", role: "tab", class: x[0] === vue ? "actif" : "", "aria-selected": x[0] === vue ? "true" : "false", text: x[1], onclick: function () { V.vueAg = x[0]; ecrireLocal("hvb.vue-agenda", x[0]); api.rafraichir(); } });
        }))]);
      var corps;
      if (vue === "jour") corps = grilleHeures([ref]);
      else if (vue === "semaine") corps = grilleHeures([0, 1, 2, 3, 4, 5, 6].map(function (i) { return ajoutJours(p[0], i); }));
      else if (vue === "mois") corps = grilleMois(ref, p);
      else corps = listeAgenda(p);
      var parJour = {};
      visibles(p[0], p[1]).forEach(function (e) { parJour[api.isoJour(new Date(e.debut))] = 1; });
      return el("div", { class: "agenda vue-" + vue }, [tete, nav, el("div", { class: "agenda-grille" }, [el("aside", {}, [miniCalendrier(ref, parJour, vue), legendeAgendas()]), corps])]);
    }

    // ---------- Jour et semaine : grille horaire ----------
    function disposer(liste) {
      liste.sort(function (a, b) { return a.s - b.s || b.f - a.f; });
      var grappe = [], fin = -1;
      var clore = function () { var cols = []; grappe.forEach(function (x) { var c = 0; while (cols[c] > x.s) c++; cols[c] = x.f; x.c = c; }); grappe.forEach(function (x) { x.n = cols.length; }); grappe = []; };
      liste.forEach(function (x) { if (x.s >= fin) { clore(); fin = x.f; } else fin = Math.max(fin, x.f); grappe.push(x); });
      clore();
      return liste;
    }
    function grilleHeures(jours) {
      var auj = api.isoJour(aujourdhui()), n = jours.length, maintenant = new Date();
      var style = "--n:" + n + ";--hh:" + AG_H + "px";
      var tete = el("div", { class: "ag-tete", style: style }, [el("span")].concat(jours.map(function (d) {
        return el("button", { type: "button", class: "ag-tete-jour" + (api.isoJour(d) === auj ? " auj" : ""), onclick: function () { allerJour(d); } }, [
          el("small", { text: d.toLocaleDateString("fr-FR", { weekday: n > 1 ? "short" : "long" }).replace(".", "") }), el("b", { text: String(d.getDate()) })]);
      })));
      var journees = jours.map(function (d) { return visibles(d, ajoutJours(d, 1)).filter(estJournee); });
      var ligneJournee = journees.some(function (l) { return l.length; }) ? el("div", { class: "ag-journee", style: style }, [el("span", { class: "ag-h", text: "Journée" })].concat(journees.map(function (l) {
        return el("div", {}, l.map(function (e) { return el("button", { type: "button", class: "ag-puce", style: "--k:" + couleurAgenda(e.agenda_id), title: e.titre || "", text: e.titre || "Sans titre", onclick: function () { ouvrirRdv(e); } }); }));
      }))) : null;
      var heures = [];
      for (var h = AG_DEB; h < AG_FIN; h++) heures.push(el("span", { text: String(h).padStart(2, "0") + " h" }));
      var cols = jours.map(function (d) {
        var k = api.isoJour(d), d1 = ajoutJours(d, 1), min0 = AG_DEB * 60, min1 = AG_FIN * 60;
        var liste = visibles(d, d1).filter(function (e) { return !estJournee(e); }).map(function (e) {
          var a = new Date(e.debut), b = new Date(e.fin);
          var s = a < d ? 0 : a.getHours() * 60 + a.getMinutes(), f = b >= d1 ? 1440 : b.getHours() * 60 + b.getMinutes();
          s = Math.min(Math.max(s, min0), min1 - 20); f = Math.max(Math.min(f, min1), s + 20);
          return { e: e, s: s, f: f };
        });
        var col = el("div", { class: "ag-col" + (k === auj ? " auj" : "") + (d.getDay() % 6 === 0 ? " we" : ""), title: peutCreer() ? "Cliquer pour ajouter un rendez-vous" : "" });
        disposer(liste).forEach(function (x) {
          var e = x.e, haut = (x.f - x.s) / 60 * AG_H - 3, enCours = new Date(e.debut) <= maintenant && new Date(e.fin) > maintenant;
          col.appendChild(el("button", { type: "button", class: "ag-rdv" + (haut < 42 ? " court" : haut < 75 ? " bref" : "") + (enCours ? " en-cours" : "") + (new Date(e.fin) < maintenant ? " passe" : ""),
            style: "top:" + ((x.s - min0) / 60 * AG_H + 1) + "px;height:" + haut + "px;left:calc(" + x.c + " * 100% / " + x.n + " + 2px);width:calc(100% / " + x.n + " - 5px);--k:" + couleurAgenda(e.agenda_id),
            title: (e.titre || "") + " · " + plageRdv(e) + (e.lieu ? " · " + e.lieu : ""),
            onclick: function (ev) { ev.stopPropagation(); ouvrirRdv(e); } }, [
            el("b", { text: e.titre || "Sans titre" }), el("small", { text: heure(new Date(e.debut)) + (e.lieu && haut >= 60 ? " · " + e.lieu : "") })]));
        });
        if (k === auj) {
          var m = maintenant.getHours() * 60 + maintenant.getMinutes();
          if (m >= min0 && m <= min1) col.appendChild(el("i", { class: "ag-maintenant", style: "top:" + ((m - min0) / 60 * AG_H) + "px" }));
        }
        col.addEventListener("click", function (ev) {
          if (ev.target !== col || !peutCreer()) return;
          var r = col.getBoundingClientRect(), mn = Math.floor(((ev.clientY - r.top) / AG_H * 60) / 30) * 30 + min0;
          var q = new Date(d); q.setHours(0, mn, 0, 0); ouvrirRdv(null, q);
        });
        return col;
      });
      var corps = el("div", { class: "ag-corps", style: style }, [el("div", { class: "ag-heures" }, heures)].concat(cols));
      return el("div", { class: "ag-grille bloc" + (n === 1 ? " un-jour" : "") }, [tete, ligneJournee, corps]);
    }

    // ---------- Mois ----------
    function grilleMois(ref, p) {
      var auj = api.isoJour(aujourdhui()), mois = ref.getMonth(), cases = [];
      for (var i = 0; i < 42; i++) (function (d) {
        var k = api.isoJour(d), liste = visibles(d, ajoutJours(d, 1)), max = 3;
        var c = el("div", { class: "ag-mois-case" + (d.getMonth() !== mois ? " hors" : "") + (k === auj ? " auj" : "") + (d.getDay() % 6 === 0 ? " we" : "") }, [
          el("button", { type: "button", class: "ag-mois-num", text: String(d.getDate()), "aria-label": d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }), onclick: function () { allerJour(d); } })]
          .concat(liste.slice(0, max).map(function (e) {
            var j = estJournee(e);
            return el("button", { type: "button", class: "ag-mois-rdv" + (j ? " plein" : ""), style: "--k:" + couleurAgenda(e.agenda_id), title: (e.titre || "") + " · " + plageRdv(e),
              onclick: function (ev) { ev.stopPropagation(); ouvrirRdv(e); } }, [j ? null : el("span", { class: "mono", text: hhmm(new Date(e.debut)) }), el("b", { text: e.titre || "Sans titre" })]);
          }))
          .concat(liste.length > max ? [el("button", { type: "button", class: "ag-mois-plus", text: "+ " + (liste.length - max) + " autre" + (liste.length - max > 1 ? "s" : ""), onclick: function (ev) { ev.stopPropagation(); allerJour(d); } })] : []));
        c.addEventListener("click", function (ev) {
          if (ev.target !== c) return;
          if (window.matchMedia("(max-width: 560px)").matches || !peutCreer()) { allerJour(d); return; }
          var q = new Date(d); q.setHours(9, 0, 0, 0); ouvrirRdv(null, q);
        });
        cases.push(c);
      })(ajoutJours(p[0], i));
      return el("div", { class: "ag-mois bloc" }, [el("div", { class: "ag-mois-tete" }, ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map(function (x) { return el("span", { text: x }); })),
        el("div", { class: "ag-mois-grille" }, cases)]);
    }

    // ---------- Liste (4 semaines) ----------
    function listeAgenda(p) {
      var parJour = {}, auj = api.isoJour(aujourdhui());
      visibles(p[0], p[1]).forEach(function (e) {
        var d = new Date(e.debut); if (d < p[0]) d = new Date(p[0]);
        var k = api.isoJour(d); (parJour[k] = parJour[k] || []).push(e);
      });
      var jours = [];
      for (var i = 0; i < 28; i++) { var k = api.isoJour(ajoutJours(p[0], i)); if (parJour[k] || k === auj) jours.push(k); }
      return el("div", { class: "planning" }, jours.map(function (k) {
        var d = api.lireJour(k), liste = parJour[k] || [];
        return el("section", { class: "plan-jour" + (k === auj ? " auj" : ""), id: "j-" + k }, [
          el("header", {}, [el("b", { class: "plan-num", text: String(d.getDate()) }), el("span", {}, [el("span", { text: d.toLocaleDateString("fr-FR", { weekday: "long" }) }), el("small", { text: d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) })]),
            k === auj ? el("em", { text: "Aujourd'hui" }) : null]),
          el("ul", {}, liste.length ? liste.map(function (e) {
            var g = agendaDe(e), v = lienVisio(e), enCours = new Date(e.debut) <= Date.now() && new Date(e.fin) > Date.now();
            return el("li", { class: "plan-rdv" + (enCours ? " en-cours" : ""), style: "--k:" + couleurAgenda(e.agenda_id) }, [
              el("button", { type: "button", onclick: function () { ouvrirRdv(e); } }, [el("span", { class: "plan-heure mono", text: e.journee ? "Journée" : heure(new Date(e.debut)) }),
                el("span", { class: "plan-txt" }, [el("b", { text: e.titre || "Sans titre" }), el("small", { text: [e.journee ? null : plageRdv(e), e.lieu, g ? g.nom : null].filter(Boolean).join(" · ") })])]),
              v && (enCours || (new Date(e.debut) - Date.now() < 30 * 60000 && new Date(e.debut) > Date.now())) ? el("a", { class: "btn-principal petit", href: v, target: "_blank", rel: "noopener noreferrer", text: "Rejoindre" }) : null]);
          }) : [el("li", { class: "muet plan-vide", text: "Rien de prévu." })])]);
      }));
    }
    function miniCalendrier(ref, parJour, vue) {
      var m = new Date(ref.getFullYear(), ref.getMonth(), 1), dep = (m.getDay() + 6) % 7, nb = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate(), auj = api.isoJour(aujourdhui());
      var choisi = api.isoJour(ref), cases = [];
      for (var i = 0; i < dep; i++) cases.push(el("span"));
      for (var j = 1; j <= nb; j++) (function (j) {
        var d = new Date(m.getFullYear(), m.getMonth(), j), k = api.isoJour(d);
        cases.push(el("button", { type: "button", class: (k === auj ? "auj " : "") + (k === choisi && vue !== "mois" ? "choisi " : "") + (parJour[k] ? "plein" : ""), text: String(j), onclick: function () {
          if (vue === "planning") { var c = document.getElementById("j-" + k); if (c) { c.scrollIntoView({ behavior: "smooth", block: "start" }); return; } }
          if (vue === "mois") allerJour(d); else { V.agendaDebut = d; api.rafraichir(); }
        } }));
      })(j);
      var nav = function (s) { return el("button", { type: "button", class: "mini-cal-fl", text: s < 0 ? "‹" : "›", "aria-label": s < 0 ? "Mois précédent" : "Mois suivant", onclick: function () { V.agendaDebut = new Date(ref.getFullYear(), ref.getMonth() + s, 1); api.rafraichir(); } }); };
      return el("div", { class: "mini-cal bloc" }, [el("div", { class: "mini-cal-tete" }, [el("p", { class: "mini-cal-mois", text: m.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) }), nav(-1), nav(1)]),
        el("div", { class: "mini-cal-jours" }, ["L", "M", "M", "J", "V", "S", "D"].map(function (x) { return el("span", { text: x }); }).concat(cases))]);
    }
    function legendeAgendas() {
      if (!D.agendas.length) return null;
      var proprio = (equipe().filter(function (m) { return m.role === "proprietaire"; })[0] || {}).user_id, m = masques();
      return el("div", { class: "legende-agendas bloc" }, [el("p", { class: "legende-titre", text: "Agendas affichés" }), el("ul", {}, D.agendas.map(function (g) {
        var box = el("input", { type: "checkbox", checked: m.indexOf(g.id) < 0 ? true : null });
        box.addEventListener("change", function () {
          var l = masques().filter(function (x) { return x !== g.id; }); if (!box.checked) l.push(g.id);
          V.agMasques = l; ecrireLocal("hvb.agendas-masques", l); api.rafraichir();
        });
        return el("li", { style: "--k:" + couleurAgenda(g.id) }, [el("label", {}, [box, el("i"), el("span", { text: g.nom }), el("small", { text: prenom(g.membre_id || proprio) || "" })])]);
      }))]);
    }
    function ouvrirRdv(e, quand) {
      var mod = !e || ecrivable(e);
      if (e && !mod) {
        var g = agendaDe(e), v = lienVisio(e);
        panneau(e.titre || "Rendez-vous", g ? g.nom : "Rendez-vous", [el("dl", { class: "infos" }, [
          el("div", {}, [el("dt", { text: "Quand" }), el("dd", { text: new Date(e.debut).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) + " · " + plageRdv(e) })]),
          e.lieu ? el("div", {}, [el("dt", { text: "Lieu" }), el("dd", { text: e.lieu })]) : null,
          v ? el("div", {}, [el("dt", { text: "Visio" }), el("dd", {}, [el("a", { href: v, target: "_blank", rel: "noopener noreferrer", text: "Rejoindre la réunion" })])]) : null,
          e.description ? el("div", { class: "large" }, [el("dt", { text: "Détails" }), el("dd", { class: "texte-libre", text: String(e.description).slice(0, 1500) })]) : null]),
          el("p", { class: "edit-aide", text: "Cet agenda est en lecture seule ici : on le modifie là où il a été créé." })]);
        return;
      }
      var d0 = e ? new Date(e.debut) : (quand ? new Date(quand) : new Date(Math.ceil(Date.now() / 1800000) * 1800000)), d1 = e ? new Date(e.fin) : new Date(d0.getTime() + 3600000);
      var f = { titre: saisie(e ? e.titre : "", "Ex. Rendez-vous Crédit Agricole"), jour: saisie(api.isoJour(d0), "", "date"), debut: saisie(hhmm(d0), "", "time"), fin: saisie(hhmm(d1), "", "time"),
        journee: el("input", { type: "checkbox", checked: e && e.journee ? true : null }), lieu: saisie(e ? e.lieu : "", "Adresse, salle ou lien de visio"),
        agenda: choix(agendasEcriture().map(function (g) { return [g.id, g.nom + (g.membre_id ? " (" + (prenom(g.membre_id) || "") + ")" : "")]; }), e ? e.agenda_id : (agendasEcriture()[0] || {}).id, null) };
      if (e) f.agenda.disabled = true;
      var heures = el("div", { class: "grille trois" }, [champ("Jour", f.jour), champ("Début", f.debut), champ("Fin", f.fin)]);
      var maj = function () { f.debut.parentNode.hidden = f.fin.parentNode.hidden = f.journee.checked; }; f.journee.addEventListener("change", maj);
      var info = el("p", { class: "edit-aide" });
      var form = el("form", { class: "edition-form", id: "form-rdv" }, [el("fieldset", { class: "edit-section" }, [el("div", { class: "grille" }, [champ("Titre", f.titre, true)]), heures,
        el("label", { class: "case" }, [f.journee, el("span", { text: "Toute la journée" })]), el("div", { class: "grille" }, [champ("Lieu", f.lieu, true), champ("Agenda", f.agenda, true)]), info])]);
      maj();
      var fermer = panneau(e ? "Modifier" : "Nouveau rendez-vous", "Agenda du club", [form], [
        e ? el("button", { type: "button", class: "btn-lien danger", text: "Supprimer", onclick: function () {
          if (!confirm("Supprimer « " + (e.titre || "ce rendez-vous") + " » de l'agenda ?")) return;
          D.evenements = D.evenements.filter(function (x) { return x.id !== e.id; }); fermer(); api.rafraichir();
          agendaEcrire({ action: "supprimer", evenement_id: e.id }).then(function () { toast("Rendez-vous supprimé"); });
        } }) : null,
        el("button", { type: "button", class: "btn-secondaire", text: "Annuler", onclick: function () { fermer(); } }),
        el("button", { type: "submit", class: "btn-principal", form: "form-rdv", text: "Enregistrer" })]);
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var titre = f.titre.value.trim(); if (!titre) { info.textContent = "Donne un titre au rendez-vous."; return; }
        var jour = api.lireJour(f.jour.value || api.isoJour(new Date())), debut, fin;
        if (f.journee.checked) { debut = jour; fin = new Date(jour.getTime() + JOUR); }
        else {
          var h = function (v) { var p = (v || "00:00").split(":"), x = new Date(jour); x.setHours(+p[0], +p[1], 0, 0); return x; };
          debut = h(f.debut.value); fin = h(f.fin.value);
          if (fin <= debut) { info.textContent = "La fin doit être après le début."; return; }
        }
        var corps = { action: e ? "modifier" : "creer", agenda_id: e ? e.agenda_id : f.agenda.value, evenement_id: e ? e.id : undefined, titre: titre, debut: debut.toISOString(), fin: fin.toISOString(),
          journee: f.journee.checked, lieu: f.lieu.value.trim() || null, activite_forcee: ACT, invites: [] };
        if (e) Object.assign(e, { titre: titre, debut: corps.debut, fin: corps.fin, journee: corps.journee, lieu: corps.lieu });
        else D.evenements.push({ id: "temp-" + Date.now(), agenda_id: corps.agenda_id, titre: titre, debut: corps.debut, fin: corps.fin, journee: corps.journee, lieu: corps.lieu, modifiable: true });
        D.evenements.sort(function (a, b) { return new Date(a.debut) - new Date(b.debut); });
        fermer(); api.rafraichir();
        agendaEcrire(corps).then(function () { toast(e ? "Rendez-vous modifié" : "Rendez-vous ajouté"); return chargerEvenements(debutCharge()); }).then(api.rafraichir);
      });
    }
    function agendaEcrire(corps) {
      return db.functions.invoke("agenda-ecrire", { body: corps }).then(function (r) {
        if (r.error && r.error.context && typeof r.error.context.json === "function") return r.error.context.json().then(function (j) { throw new Error(j.erreur || r.error.message); });
        if (r.error) throw r.error; if (r.data && r.data.erreur) throw new Error(r.data.erreur);
        return r.data;
      }).catch(function (err) { toast("Agenda non modifié : " + err.message); return chargerEvenements(debutCharge()).then(api.rafraichir).then(function () { throw err; }); });
    }

    // ---------- Recherche (palette) ----------
    function rechercher(mots, fermer) {
      if (!mots.length || !D.pret) return [];
      var trouve = D.clients.filter(function (c) { if (estDepense(c)) return false; var t = api.sansAccent([c.nom, ((c.donnees || {}).entreprise || {}).activite].join(" ")); return mots.every(function (m) { return t.indexOf(m) >= 0; }); }).slice(0, 5);
      return trouve.map(function (c) {
        var pub = estPublic(c);
        return el("li", {}, [el("a", { href: pub ? "#/finances/publics" : "#/p/" + c.id, onclick: function () { fermer(); if (pub) setTimeout(function () { ouvrirDossier(c); }, 320); } }, [
          el("span", { class: "avatar vide petit", style: "--p:" + (pub ? "#3ad7ff" : "#55555e"), text: initialesNom(c.nom) }),
          el("span", {}, [el("b", { text: c.nom }), el("small", { text: pub ? "Financement public · " + (c.etape || "") : (estSigne(c) ? "Partenaire" : estAbandonne(c) ? "Perdu" : "Prospect") + ((c.donnees || {}).pack ? " · " + c.donnees.pack : "") })])])]);
      });
    }

    return {
      charger: charger, ecouter: ecouter, rechercher: rechercher,
      vue: function (h) {
        if (!h[0] || h[0] === "accueil") return vueAccueil();
        if (h[0] === "partenaires") return vuePartenaires(h[1]);
        if (h[0] === "p") return vueFichePartenaire(h[1], h[2]);
        if (h[0] === "finances") return vueFinances(h[1]);
        if (h[0] === "taches") return vueTaches();
        if (h[0] === "agenda") return vueAgenda();
        return null;
      }
    };
  };
})();
