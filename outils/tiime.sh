#!/bin/bash
# Prépare la connexion durable du cockpit à Tiime (compte avec double authentification) : Terminal du Mac.
# 1. Coffre chiffré pour le jeton Tiime (Vault, migration 20261202120000_tiime_jeton.sql).
# 2. Fonctions facturer et sync-tiime mises à jour.
# Ensuite, la liaison se fait depuis apps.tiime.fr (où la double authentification est déjà passée) :
# action « relier » de facturer, avec un code d'autorisation obtenu par la session Tiime du navigateur.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ~/.cockpit/supabase.env; set +a
API="https://api.supabase.com/v1/projects/$SUPABASE_PROJECT_REF"
M=supabase/migrations/20261202120000_tiime_jeton.sql

echo "1. Coffre pour la connexion Tiime"
python3 -I -c 'import json,sys; print(json.dumps({"query": open(sys.argv[1]).read()}))' "$M" |
  curl -sf -o /dev/null -X POST "$API/database/query" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" --data-binary @- \
  || { echo "   Erreur Supabase : rien d'autre n'est fait."; exit 1; }
grep -qx "$(basename "$M")" ~/.cockpit/migrations-appliquees 2>/dev/null || basename "$M" >> ~/.cockpit/migrations-appliquees
echo "2. Fonctions facturer et sync-tiime"
for f in facturer sync-tiime; do
  npx --yes supabase@2.122.0 functions deploy "$f" --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt --use-api >/dev/null
done
echo "Terminé. Dis « c'est fait » à Claude pour relier Tiime."
