-- Off-hours research refresh: no quote forecasts or financial actions are enabled by this job.
-- Runs every three hours outside the regular weekday US equity session and on weekends.
select cron.schedule('stock-tracker-learning-offhours-v1','0 */3 * * *',$job$
 select net.http_post(
  url:='https://ai-stock-income-tracker-a.onrender.com/api/learning/tick?refresh=research',
  headers:=jsonb_build_object('Content-Type','application/json',
   'X-Stock-Worker-Time',floor(extract(epoch from now()))::bigint::text,
   'X-Stock-Worker-Signature',encode(extensions.hmac(
    convert_to(floor(extract(epoch from now()))::bigint::text||chr(10)||'learning-lab-v1','UTF8'),
    convert_to((select decrypted_secret from vault.decrypted_secrets where name='stock_tracker_coinbase_worker'),'UTF8'),
    'sha256'),'hex')),
  body:='{}'::jsonb,timeout_milliseconds:=120000)
 where not (
  extract(isodow from now() at time zone 'America/New_York') between 1 and 5
  and (now() at time zone 'America/New_York')::time >= time '09:30'
  and (now() at time zone 'America/New_York')::time < time '16:20'
 );
$job$);
