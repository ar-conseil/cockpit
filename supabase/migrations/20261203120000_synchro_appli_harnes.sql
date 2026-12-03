-- Partenaires Harnes synchronisés en temps réel avec l'appli du club (3 décembre 2026).
-- Dès qu'une fiche du projet Harnes Volley est créée, modifiée (nom, étape, pack, entreprise, nom dans l'appli)
-- ou supprimée, la fonction synchro-appli-harnes l'envoie à l'appli. Les mises à jour de présence écrites par
-- sync-harnes (donnees.appli) ne déclenchent rien. Jamais de montant envoyé.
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
    if tg_op = 'UPDATE' and (old.nom, old.etape, old.donnees->'pack', old.donnees->'entreprise', old.donnees->'appli_nom', old.donnees->'public')
      is not distinct from (new.nom, new.etape, new.donnees->'pack', new.donnees->'entreprise', new.donnees->'appli_nom', new.donnees->'public') then
      return null;
    end if;
    corps := jsonb_build_object('id', new.id);
  end if;
  perform net.http_post(url := 'https://piuqaqjdegkwwhlwputf.supabase.co/functions/v1/synchro-appli-harnes',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cle-synchro', (select decrypted_secret from vault.decrypted_secrets where name = 'cle_synchro')),
    body := corps, timeout_milliseconds := 30000);
  return null;
end
$$;

drop trigger if exists synchro_appli_harnes on public.clients;
create trigger synchro_appli_harnes after insert or update or delete on public.clients
  for each row execute function public.synchro_appli_harnes();
