create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;

-- Vault의 project_url, secret_key는 배포할 때 따로 넣는다. 이름이 같은 예약은 덮어쓴다.
select cron.schedule('collect-daily', '30 20 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/collect',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'secret_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$job$);
