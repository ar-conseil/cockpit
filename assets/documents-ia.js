/* Documents analysés par l'IA pour compléter une fiche de joueur (Recrutement Harnes, 7 décembre 2026, demande d'Antonin).
   Un seul fichier pour le cockpit (assets/app.js) et l'application Recrutement des invités (recrutement/app.js) : un changement
   ici vaut pour les deux.
   Dans « Modifier la fiche » : on dépose PDF, images, Word, Excel, texte ou vidéo ; la fonction serveur analyser-joueur (Claude)
   PROPOSE des valeurs ; on coche celles à garder, elles remplissent le formulaire, puis « Enregistrer » fait le reste (et, pour
   un collaborateur, la validation d'Antonin). Une vidéo ne part pas : le navigateur en tire quelques images. Rien n'est gardé.

   window.DocumentsIA(o) -> élément à placer dans le formulaire.
   o.db (client Supabase), o.capacites (CAPACITES : clé -> [nom, aide]), o.invite (true = collaborateur, envoi à Antonin),
   o.champs { clé de l'analyse: input | select | textarea }, o.form (qualités : inputs name="capa_<clé>", ou o.qualite(clé) -> input),
   o.saisons { editeur (fusionner(v)), cles: { clé de l'éditeur: clé de l'analyse } }, o.textes { points_forts | points_faibles | faits },
   o.sourceCapa (input : d'où viennent les notes), o.joueur() -> { nom, poste, club, annee }, o.classeBouton (classes des boutons). */
(function () {
  "use strict";
  function el(tag, at, enfants) {
    var e = document.createElement(tag);
    Object.keys(at || {}).forEach(function (k) {
      var v = at[k]; if (v == null || v === false) return;
      if (k === "text") e.textContent = v;
      else if (k === "class") e.className = v;
      else if (k.indexOf("on") === 0 && typeof v === "function") e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    });
    (enfants || []).forEach(function (c) { if (c == null || c === false) return; e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }
  function sansAccent(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  // Word et Excel lus dans le navigateur (mêmes bibliothèques et empreintes que l'aperçu des pièces jointes du cockpit)
  var BIBLIOS = {
    jszip: { url: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js", sri: "sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG", ok: function () { return window.JSZip; } },
    xlsx: { url: "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", sri: "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw", ok: function () { return window.XLSX; } }
  };
  function biblio(nom) {
    var b = BIBLIOS[nom];
    if (b.ok()) return Promise.resolve();
    if (!b.promesse) b.promesse = new Promise(function (ok, ko) {
      var s = el("script", { src: b.url, integrity: b.sri, crossorigin: "anonymous" });
      s.onload = ok; s.onerror = function () { b.promesse = null; ko(new Error("lecteur de fichier indisponible (connexion ?)")); };
      document.head.appendChild(s);
    });
    return b.promesse;
  }

  var CHAMPS = {
    prenom: "Prénom", nom: "Nom", poste: "Poste", nationalite: "Nationalité", date_naissance: "Date de naissance", annee_naissance: "Année de naissance",
    taille: "Taille (cm)", main: "Main", hauteur_attaque: "Hauteur d'attaque (cm)", hauteur_contre: "Hauteur au contre (cm)", club_actuel: "Club actuel",
    division: "Division", fin_contrat: "Fin de contrat", volleybox: "Profil Volleybox", telephone: "Téléphone", email: "Adresse mail",
    agent_nom: "Agent", agent_agence: "Agence de l'agent", agent_telephone: "Téléphone de l'agent", agent_email: "Adresse mail de l'agent",
    agent_commission: "Commission de l'agent", prix_mensuel: "Prix demandé (€ net / mois)", nombre_mois: "Nombre de mois", avantages: "Avantages demandés"
  };
  var CERTITUDE = { sur: "Écrit dans le document", probable: "Déduit", estimation: "Estimation" };
  var MAX_PDF = 12 * 1024 * 1024;

  function base64De(blob) {
    return new Promise(function (ok, ko) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(",")[1] || ""); };
      r.onerror = function () { ko(new Error("fichier illisible")); };
      r.readAsDataURL(blob);
    });
  }
  function canvasJpeg(source, l, h, max, qualite) {
    var k = Math.min(1, max / Math.max(l, h)), c = document.createElement("canvas");
    c.width = Math.round(l * k); c.height = Math.round(h * k);
    c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", qualite).split(",")[1];
  }
  // Vidéo : une image toutes les 10 s environ, entre 6 et 16, réparties sur toute la durée ; le film reste sur l'appareil
  function imagesDeVideo(fichier) {
    return new Promise(function (ok, ko) {
      var url = URL.createObjectURL(fichier), v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      var fin = function (e, r) { URL.revokeObjectURL(url); if (e) ko(e); else ok(r); };
      v.onerror = function () { fin(new Error(fichier.name + " : vidéo illisible par le navigateur (essaie en MP4)")); };
      v.onloadedmetadata = function () {
        var d = v.duration;
        if (!isFinite(d) || d <= 0) { fin(new Error(fichier.name + " : durée de la vidéo inconnue")); return; }
        var n = Math.max(6, Math.min(16, Math.round(d / 10))), moments = [], images = [];
        for (var i = 0; i < n; i++) moments.push(d * (i + 0.5) / n);
        var suivante = function () { if (!moments.length) { fin(null, { duree: d, images: images }); return; } v.currentTime = moments.shift(); };
        v.onseeked = function () {
          try { images.push({ t: v.currentTime, data: canvasJpeg(v, v.videoWidth, v.videoHeight, 1024, 0.72) }); } catch (e) { fin(e); return; }
          suivante();
        };
        suivante();
      };
    });
  }
  function preparerFichier(f) {
    var nom = f.name || "fichier", ext = (nom.split(".").pop() || "").toLowerCase(), type = f.type || "";
    if (type === "application/pdf" || ext === "pdf") {
      if (f.size > MAX_PDF) return Promise.reject(new Error(nom + " : PDF trop lourd (12 Mo au plus)"));
      return base64De(f).then(function (data) { return { nom: nom, type: "pdf", data: data }; });
    }
    if (/^image\//.test(type) || /^(jpe?g|png|webp|gif|heic|heif)$/.test(ext)) {
      return createImageBitmap(f).then(function (b) { return { nom: nom, type: "image", media: "image/jpeg", data: canvasJpeg(b, b.width, b.height, 1600, 0.85) }; },
        function () { throw new Error(nom + " : image illisible par le navigateur (essaie en JPEG ou PNG)"); });
    }
    if (/^video\//.test(type) || /^(mp4|mov|m4v|webm)$/.test(ext)) return imagesDeVideo(f).then(function (r) { return { nom: nom, type: "video", duree: r.duree, images: r.images }; });
    if (ext === "docx") {
      return biblio("jszip").then(function () { return window.JSZip.loadAsync(f); }).then(function (zip) {
        var x = zip.file("word/document.xml");
        if (!x) throw new Error(nom + " : document Word illisible");
        return x.async("string");
      }).then(function (xml) {
        var t = xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
        return { nom: nom, type: "texte", texte: t };
      });
    }
    if (/^(xlsx|xls|ods|csv)$/.test(ext)) {
      return biblio("xlsx").then(function () { return f.arrayBuffer(); }).then(function (buf) {
        var wb = window.XLSX.read(buf, { type: "array" });
        return { nom: nom, type: "texte", texte: wb.SheetNames.map(function (n) { return "Feuille « " + n + " » :\n" + window.XLSX.utils.sheet_to_csv(wb.Sheets[n]); }).join("\n\n") };
      });
    }
    if (/^text\//.test(type) || /^(txt|md|html?|json|rtf)$/.test(ext)) return f.text().then(function (t) { return { nom: nom, type: "texte", texte: t }; });
    return Promise.reject(new Error(nom + " : format non pris en charge (PDF, image, vidéo, Word, Excel ou texte)"));
  }

  window.DocumentsIA = function (o) {
    var btn = o.classeBouton || { plein: "btn-plein petit", texte: "btn-texte" };
    var fichiers = [], resultat = null, coches = {};
    var entree = el("input", { type: "file", multiple: true, hidden: true, accept: ".pdf,image/*,video/*,.docx,.xlsx,.xls,.ods,.csv,.txt,.md,.html,.rtf" });
    var liste = el("ul", { class: "ia-fichiers" }), etat = el("p", { class: "ia-etat", role: "status" }), propositions = el("div", { class: "ia-propositions" });
    var analyser = el("button", { type: "button", class: btn.plein, text: "Analyser avec l'IA", disabled: true });
    var taille = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " Mo" : Math.max(1, Math.round(n / 1024)) + " Ko"; };
    var dessinerFichiers = function () {
      liste.replaceChildren.apply(liste, fichiers.map(function (f, i) {
        return el("li", {}, [el("span", { text: f.name }), el("small", { text: taille(f.size) }),
          el("button", { type: "button", class: "ia-retirer", "aria-label": "Retirer " + f.name, text: "×", onclick: function () { fichiers.splice(i, 1); dessinerFichiers(); } })]);
      }));
      analyser.disabled = !fichiers.length;
    };
    var ajouter = function (lst) { Array.prototype.forEach.call(lst || [], function (f) { if (fichiers.length < 10) fichiers.push(f); }); dessinerFichiers(); };
    entree.addEventListener("change", function () { ajouter(entree.files); entree.value = ""; });
    var depot = el("div", { class: "ia-depot", tabindex: "0", role: "button", "aria-label": "Ajouter des documents",
      onclick: function () { entree.click(); },
      onkeydown: function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); entree.click(); } },
      ondragover: function (e) { e.preventDefault(); depot.classList.add("survol"); },
      ondragleave: function () { depot.classList.remove("survol"); },
      ondrop: function (e) { e.preventDefault(); depot.classList.remove("survol"); ajouter(e.dataTransfer.files); } }, [
      el("b", { text: "Dépose ici ses documents ou une vidéo" }),
      el("span", { text: "PDF, photos et captures, Word, Excel, vidéo de match. Ou clique pour choisir." })
    ]);
    var qualite = o.qualite || function (cle) { return o.form ? o.form.querySelector('[name="capa_' + cle + '"]') : null; };
    var actuel = function (i) { if (!i) return ""; if (i.tagName === "SELECT") return i.value ? i.options[i.selectedIndex].text : ""; return i.value.trim(); };
    var poser = function (i, val) {
      if (!i) return;
      val = String(val).trim();
      if (i.tagName === "SELECT") {
        var s = sansAccent(val), op = Array.prototype.filter.call(i.options, function (x) { return x.value && (x.value === val || sansAccent(x.text) === s || sansAccent(x.value) === s); })[0];
        if (op) { i.value = op.value; i.dispatchEvent(new Event("change", { bubbles: true })); }
        return;
      }
      if (i.type === "number") { var n = parseFloat(val.replace(",", ".").replace(/[^\d.\-]/g, "")); if (!isNaN(n)) i.value = n; return; }
      if (i.type === "date") { if (/^\d{4}-\d{2}-\d{2}$/.test(val)) i.value = val; return; }
      i.value = val;
    };
    var lignesProposees = function () {
      var a = resultat, out = [];
      (a.champs || []).forEach(function (c, i) {
        var cible = o.champs[c.champ], val = c.valeur, nomC = CHAMPS[c.champ] || c.champ;
        // Date de naissance sur une fiche qui ne garde que l'année ; année sur une fiche qui ne garde que l'âge
        if (!cible && c.champ === "date_naissance" && o.champs.annee_naissance && /^\d{4}/.test(val)) { cible = o.champs.annee_naissance; val = val.slice(0, 4); nomC = CHAMPS.annee_naissance; }
        if (!cible && c.champ === "annee_naissance" && o.champs.age && /^\d{4}$/.test(String(val).trim())) { cible = o.champs.age; val = String(new Date().getFullYear() - +String(val).trim()); nomC = "Âge (né en " + String(c.valeur).trim() + ")"; }
        var vu = val;
        if (cible && cible.tagName === "SELECT") { var so = Array.prototype.filter.call(cible.options, function (x) { return x.value && (x.value === val || sansAccent(x.text) === sansAccent(val)); })[0]; if (so) vu = so.text; }
        out.push({ id: "c" + i, groupe: "Informations", nom: nomC, poste: c.champ === "poste", avant: actuel(cible), apres: vu, certitude: c.certitude, source: c.source,
          absente: !cible, appliquer: function () { poser(cible, val); } });
      });
      (a.capacites || []).forEach(function (c, i) {
        out.push({ id: "q" + i, groupe: "Qualités (sur 20)", nom: o.capacites[c.cle] ? o.capacites[c.cle][0] : c.cle, avant: actuel(qualite(c.cle)), apres: String(c.note),
          certitude: c.certitude, source: c.raison, absente: !qualite(c.cle), aideAbsente: "pas dans le radar de ce poste",
          appliquer: function () { var x = qualite(c.cle); if (x) x.value = c.note; } });
      });
      if (o.saisons) (a.saisons || []).forEach(function (s, i) {
        var bout = [s.club, s.ligue, s.matchs != null ? s.matchs + " matchs" : null, s.points != null ? s.points + " points" : null, s.attaque_pc != null ? "attaque " + s.attaque_pc + " %" : null].filter(Boolean).join(", ");
        out.push({ id: "s" + i, groupe: "Saisons", nom: s.saison, avant: "", apres: bout || "—", certitude: "sur", source: s.source || "", appliquer: function () {
          var v = {}; Object.keys(o.saisons.cles).forEach(function (k) { var x = s[o.saisons.cles[k]]; if (x != null && x !== "") v[k] = x; });
          o.saisons.editeur.fusionner(v);
        } });
      });
      [["points_forts", "Points forts"], ["points_faibles", "Points à travailler"], ["faits", "Faits, sélections, palmarès"]].forEach(function (t) {
        if (!a[t[0]]) return;
        var textes = o.textes || {}, cible = textes[t[0]] || textes.faits;
        out.push({ id: "t" + t[0], groupe: "Textes", nom: t[1], avant: "", apres: a[t[0]], certitude: "sur", source: "", absente: !cible, appliquer: function () {
          var texte = cible === textes[t[0]] ? a[t[0]] : t[1] + " : " + a[t[0]];
          if (cible.value.indexOf(texte) < 0) cible.value = cible.value.trim() ? cible.value.trim() + "\n" + texte : texte;
        } });
      });
      return out;
    };
    var dessinerPropositions = function () {
      if (!resultat) { propositions.replaceChildren(); return; }
      var lignes = lignesProposees(), groupes = {};
      // Coché d'office : ce qui est écrit ou déduit et change la fiche ; une estimation (images) reste à cocher soi-même
      lignes.forEach(function (l) { if (!(l.id in coches)) coches[l.id] = !l.absente && l.certitude !== "estimation" && l.avant !== l.apres; });
      lignes.forEach(function (l) { (groupes[l.groupe] = groupes[l.groupe] || []).push(l); });
      var nb = lignes.filter(function (l) { return coches[l.id] && !l.absente; }).length;
      var mettre = el("button", { type: "button", class: btn.plein, text: nb ? "Mettre dans la fiche (" + nb + ")" : "Rien de coché", disabled: !nb, onclick: function () {
        var faits = lignes.filter(function (l) { return coches[l.id] && !l.absente; });
        // Le poste d'abord : il redessine la liste des qualités
        faits.sort(function (x, y) { return (y.poste ? 1 : 0) - (x.poste ? 1 : 0); }).forEach(function (l) { l.appliquer(); });
        if (o.sourceCapa && faits.some(function (l) { return l.groupe === "Qualités (sur 20)"; }) && !o.sourceCapa.value.trim())
          o.sourceCapa.value = "Documents analysés par l'IA : " + fichiers.map(function (f) { return f.name; }).join(", ");
        resultat = null; coches = {}; dessinerPropositions();
        etat.textContent = faits.length + (faits.length > 1 ? " valeurs mises" : " valeur mise") + " dans le formulaire. Vérifie, puis " + (o.invite ? "enregistre : Antonin validera." : "« Enregistrer ».");
      } });
      propositions.replaceChildren.apply(propositions, [
        resultat.alerte ? el("p", { class: "ia-alerte", text: resultat.alerte }) : null,
        resultat.resume ? el("p", { class: "ia-resume", text: resultat.resume }) : null,
        lignes.length ? null : el("p", { class: "ia-resume", text: "L'IA n'a rien trouvé à mettre dans la fiche." })
      ].concat(Object.keys(groupes).map(function (g) {
        return el("fieldset", { class: "ia-groupe" }, [el("legend", { text: g })].concat(groupes[g].map(function (l) {
          var c = el("input", { type: "checkbox", checked: coches[l.id] && !l.absente, disabled: l.absente, onchange: function () { coches[l.id] = c.checked; dessinerPropositions(); } });
          return el("label", { class: "ia-ligne" + (l.absente ? " absente" : "") }, [c,
            el("span", { class: "ia-nom", text: l.nom }),
            el("span", { class: "ia-valeurs" }, [l.avant && l.avant !== l.apres ? el("s", { text: l.avant }) : null, el("b", { text: l.apres })]),
            el("span", { class: "ia-certitude " + l.certitude, text: l.absente ? (l.aideAbsente || "pas de case pour cela sur cette fiche") : CERTITUDE[l.certitude] || "" }),
            l.source ? el("small", { class: "ia-source", text: l.source }) : null]);
        })));
      })).concat([lignes.length ? el("div", { class: "ia-actions" }, [mettre,
        el("button", { type: "button", class: btn.texte, text: "Tout décocher", onclick: function () { Object.keys(coches).forEach(function (k) { coches[k] = false; }); dessinerPropositions(); } }),
        el("button", { type: "button", class: btn.texte, text: "Laisser tomber", onclick: function () { resultat = null; coches = {}; etat.textContent = ""; dessinerPropositions(); } })]) : null]).filter(Boolean));
    };
    analyser.addEventListener("click", function () {
      if (!fichiers.length) return;
      analyser.disabled = true; resultat = null; coches = {}; dessinerPropositions();
      etat.textContent = "Lecture des fichiers…";
      Promise.all(fichiers.map(preparerFichier)).then(function (prets) {
        etat.textContent = "Analyse en cours (30 s à 2 min selon les documents)…";
        return o.db.functions.invoke("analyser-joueur", { body: { joueur: o.joueur(), fichiers: prets } });
      }).then(function (r) {
        analyser.disabled = false;
        var d = r.data || {};
        if (r.error || d.erreur) {
          var ctx = r.error && r.error.context;
          if (ctx && ctx.json) return ctx.json().then(function (j) { etat.textContent = "Analyse impossible : " + (j.erreur || r.error.message); }, function () { etat.textContent = "Analyse impossible : " + r.error.message; });
          etat.textContent = "Analyse impossible : " + (d.erreur || r.error.message); return;
        }
        resultat = d; etat.textContent = "Voici ce que l'IA propose. Coche ce que tu veux garder ; rien n'est enregistré tant que tu n'as pas validé la fiche.";
        dessinerPropositions();
      }).catch(function (e) { analyser.disabled = false; etat.textContent = e.message || String(e); });
    });
    return el("section", { class: "ia-zone" }, [
      el("h3", { class: "ia-titre", text: "Compléter avec des documents" }),
      el("p", { class: "ia-aide", text: "L'IA lit les documents et propose des valeurs pour la fiche : tu choisis ce qui est gardé. Pour une vidéo, seules quelques images sont envoyées (pas le film entier) ; aucun fichier n'est conservé." }),
      depot, entree, liste, el("div", { class: "ia-actions" }, [analyser]), etat, propositions
    ]);
  };
})();
