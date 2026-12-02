#!/bin/bash
# Relie le cockpit à Tiime une fois pour toutes, double authentification comprise (à lancer dans le Terminal du Mac).
# E-mail, mot de passe et code reçu sont tapés ici ; seul le jeton de renouvellement obtenu est gardé, chiffré dans Vault
# (Supabase). Rien n'est écrit dans un fichier. Ensuite : fonctions facturer et sync-tiime déployées, puis relecture de Tiime.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ~/.cockpit/supabase.env; set +a
API="https://api.supabase.com/v1/projects/$SUPABASE_PROJECT_REF"

read -r -p "E-mail de connexion Tiime : " TIIME_EMAIL
read -r -s -p "Mot de passe Tiime (il ne s'affiche pas) : " TIIME_MDP; echo
[ -n "$TIIME_EMAIL" ] && [ -n "$TIIME_MDP" ] || { echo "E-mail ou mot de passe vide : rien n'est fait."; exit 1; }
export TIIME_EMAIL TIIME_MDP API SUPABASE_ACCESS_TOKEN

LIER=$(cat <<'PY'
import json, os, re, sys, time, urllib.request, urllib.error
AUTH = "https://auth0.tiime.fr"; CLIENT = "iEbsbe3o66gcTBfGRa012kj1Rb6vjAND"
def appel(url, corps=None, jeton=None, methode=None):
    h = {"Content-Type": "application/json", "User-Agent": "cockpit"}
    if jeton: h["Authorization"] = "Bearer " + jeton
    req = urllib.request.Request(url, data=None if corps is None else json.dumps(corps).encode(), headers=h, method=methode)
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b"{}")
        except Exception: return e.code, {}
def jeton(corps): return appel(AUTH + "/oauth/token", dict(corps, client_id=CLIENT))

code, j = jeton({"grant_type": "password", "username": os.environ["TIIME_EMAIL"], "password": os.environ["TIIME_MDP"],
                 "audience": "https://chronos/", "scope": "openid email offline_access"})
if code != 200 and j.get("error") == "mfa_required":
    mfa = j["mfa_token"]
    c, auth = appel(AUTH + "/mfa/authenticators", jeton=mfa)
    auth = [a for a in (auth if isinstance(auth, list) else []) if a.get("active")]
    if not auth: sys.exit("   Tiime ne donne pas de moyen de double authentification utilisable ici (%s)." % c)
    a = next((x for x in auth if x.get("authenticator_type") == "otp"), auth[0])
    print("   Double authentification :", a.get("authenticator_type"), a.get("oob_channel") or "", a.get("name") or "")
    if a.get("authenticator_type") == "otp":
        code, j = jeton({"grant_type": "http://auth0.com/oauth/grant-type/mfa-otp", "mfa_token": mfa,
                         "otp": input("Code affiché dans ton application d'authentification : ").strip()})
    else:
        c, ch = appel(AUTH + "/mfa/challenge", {"client_id": CLIENT, "mfa_token": mfa, "challenge_type": "oob", "authenticator_id": a["id"]})
        if c != 200: sys.exit("   Envoi du code refusé par Tiime : %s" % (ch.get("error_description") or ch.get("error") or c))
        corps = {"grant_type": "http://auth0.com/oauth/grant-type/mfa-oob", "mfa_token": mfa, "oob_code": ch["oob_code"]}
        if ch.get("binding_method") == "prompt":
            corps["binding_code"] = input("Code reçu de Tiime (SMS ou e-mail) : ").strip()
            code, j = jeton(corps)
        else:
            print("   Valide la connexion sur ton téléphone (2 minutes)…")
            for _ in range(40):
                time.sleep(3); code, j = jeton(corps)
                if j.get("error") not in ("authorization_pending", "slow_down"): break
if code != 200: sys.exit("   Connexion Tiime refusée : %s" % (j.get("error_description") or j.get("error") or code))
rt = j.get("refresh_token")
if not rt: sys.exit("   Tiime n'a pas donné de connexion durable (pas de jeton de renouvellement). Rien n'est enregistré.")
if not re.fullmatch(r"[A-Za-z0-9._~+/=-]+", rt): sys.exit("   Jeton inattendu : rien n'est enregistré.")

def sql(requete):
    c, r = appel(os.environ["API"] + "/database/query", {"query": requete}, jeton=os.environ["SUPABASE_ACCESS_TOKEN"], methode="POST")
    if c // 100 != 2: sys.exit("   Erreur Supabase %s : %s" % (c, str(r)[:300]))
sql(open(sys.argv[1]).read())
sql("select public.tiime_jeton_poser($jeton$%s$jeton$)" % rt)
print("   Connexion à Tiime enregistrée (chiffrée dans Supabase).")
PY
)
python3 -I -c "$LIER" "supabase/migrations/20261202120000_tiime_jeton.sql"
unset TIIME_MDP
grep -qx "20261202120000_tiime_jeton.sql" ~/.cockpit/migrations-appliquees 2>/dev/null || echo "20261202120000_tiime_jeton.sql" >> ~/.cockpit/migrations-appliquees

echo "Mise en ligne des fonctions facturer et sync-tiime…"
for f in facturer sync-tiime; do
  npx --yes supabase@2.122.0 functions deploy "$f" --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt --use-api >/dev/null
done
echo "Relecture de Tiime (quelques secondes)…"
sleep 5
curl -s -X POST "https://$SUPABASE_PROJECT_REF.supabase.co/functions/v1/sync-tiime" -H "x-cle-synchro: $(cat ~/.cockpit/cle-synchro)" -d '{}' |
  python3 -c "import json,sys; d=json.load(sys.stdin); print('  ', ('Erreur : ' + d['erreur']) if d.get('erreur') else 'Réussi : ' + json.dumps(d, ensure_ascii=False))"
