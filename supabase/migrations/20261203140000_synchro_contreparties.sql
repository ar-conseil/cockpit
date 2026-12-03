-- Contreparties des partenaires Harnes synchronisées avec l'appli du club (3 décembre 2026).
-- Le déclencheur de la synchro réagit aussi aux contreparties de la fiche (donnees.contreparties) ; il dit alors à la
-- fonction synchro-appli-harnes d'envoyer la liste. Un autre changement n'envoie pas la liste : un écho ne doit pas
-- écraser une contrepartie cochée entre-temps dans l'appli.
create or replace function public.synchro_appli_harnes() returns trigger
  language plpgsql security definer set search_path = public, extensions as
$$
declare corps jsonb;
begin
  if tg_op = 'DELETE' then
    if old.activite_id <> 'harnes-volley' or old.donnees->>'appli_id' is null then return null; end if;
    corps := jsonb_build_object('supprime', true, 'id', old.id, 'appli_id', old.donnees->'appli_id',
      'nom', coalesce(old.donnees->>'appli_nom', old.nom));
  else
    if new.activite_id <> 'harnes-volley' then return null; end if;
    if tg_op = 'UPDATE' and (old.nom, old.etape, old.donnees->'pack', old.donnees->'entreprise', old.donnees->'appli_nom', old.donnees->'public', old.donnees->'contreparties')
      is not distinct from (new.nom, new.etape, new.donnees->'pack', new.donnees->'entreprise', new.donnees->'appli_nom', new.donnees->'public', new.donnees->'contreparties') then
      return null;
    end if;
    corps := jsonb_build_object('id', new.id, 'contreparties',
      tg_op = 'INSERT' or (old.donnees->'contreparties') is distinct from (new.donnees->'contreparties'));
  end if;
  perform net.http_post(url := 'https://piuqaqjdegkwwhlwputf.supabase.co/functions/v1/synchro-appli-harnes',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cle-synchro', (select decrypted_secret from vault.decrypted_secrets where name = 'cle_synchro')),
    body := corps, timeout_milliseconds := 30000);
  return null;
end
$$;
