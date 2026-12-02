-- Connexion durable à Tiime malgré la double authentification : le jeton de renouvellement (obtenu une fois par
-- outils/tiime.sh avec le code reçu) est gardé chiffré dans Vault. Lisible et modifiable par les fonctions serveur seulement.
create or replace function public.tiime_jeton_poser(jeton text) returns void language plpgsql security definer
set search_path = public, vault as $$
declare s uuid;
begin
  select id into s from vault.secrets where name = 'tiime-renouvellement';
  if s is null then perform vault.create_secret(jeton, 'tiime-renouvellement', 'Jeton de renouvellement Tiime du cockpit');
  else perform vault.update_secret(s, jeton); end if;
end $$;
create or replace function public.tiime_jeton_lire() returns text language sql stable security definer
set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'tiime-renouvellement'
$$;
revoke all on function public.tiime_jeton_poser(text), public.tiime_jeton_lire() from public, anon, authenticated;
grant execute on function public.tiime_jeton_poser(text), public.tiime_jeton_lire() to service_role;
