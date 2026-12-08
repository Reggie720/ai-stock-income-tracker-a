
-- Notifications only: never updates financial or learning memory or submits an order.
create table tracker_monitor.bot_notice_outbox(
 notice_key text primary key,
 kind text not null check(kind in ('fill','digest')),
 message text not null,
 request_id bigint,
 status text not null default 'queued',
 created_at timestamptz not null default now(),
 checked_at timestamptz
);
alter table tracker_monitor.bot_notice_outbox enable row level security;
revoke all on tracker_monitor.bot_notice_outbox from public,anon,authenticated;

create function tracker_monitor.bot_learning_message(e jsonb,l jsonb,p_time timestamptz)
returns text language plpgsql immutable set search_path='' as $$
declare cap numeric; spent numeric; msg text; tick timestamptz;
begin
 cap=coalesce((e->'budgetIncrease'->>'totalCapCents')::numeric,200);
 spent=coalesce((e->>'spentCents')::numeric,0);
 tick=(e->>'lastTick')::timestamptz;
 msg=format('Bot status: %s. Buying allowance: $%s of $%s used. ',
 coalesce(e->>'mode','unavailable'),to_char(spent/100,'FM999999990.00'),to_char(cap/100,'FM999999990.00'));
 if spent>=cap then msg=msg||'New buys BLOCKED: approved total buying cap used; sales do not reset it. ';
 elsif coalesce((e->>'cashCents')::numeric,0)<100 then msg=msg||'New buys BLOCKED: bot cash below $1. ';
 else msg=msg||'A fresh approved signal, eligible session and broker checks are required before a buy. '; end if;
 msg=msg||format('Managed positions: %s. Pending order: %s. ',
 coalesce((select string_agg(replace(key,'-USD',''),', ' order by key) from jsonb_object_keys(coalesce(e->'positions','{}')) key),'none'),
 case when e->'pending' is null or e->'pending'='null'::jsonb then 'none' else 'yes; no replacement order' end);
 msg=msg||format('Learning: %s forecasts scored. %s. Learned ranking: %s. ',
 coalesce(l->'lifetime'->>'scored','unknown'),coalesce(l->>'status','unavailable'),
 case when l->>'activeVersion' is null then 'baseline retained' else 'version '||(l->>'activeVersion') end);
 if tick is null or tick>p_time or p_time-tick>interval '10 minutes' then
 msg=msg||'Worker timestamp is stale or unavailable; check Trading setup before assuming live execution. ';
 end if;
 msg=msg||'Existing sampled 5% exits apply only to managed positions in the approved session. Other Coinbase holdings are outside this report. Forecast accuracy is not profit. ntfy is an output notification, not a buy/sell command.';
 return msg;
end $$;
revoke all on function tracker_monitor.bot_learning_message(jsonb,jsonb,timestamptz) from public,anon,authenticated;

create function tracker_monitor.queue_bot_notice(p_key text,p_kind text,p_message text)
returns bigint language plpgsql security definer set search_path='' as $$
declare cfg tracker_monitor.settings%rowtype; rid bigint; claimed text;
begin
 select * into cfg from tracker_monitor.settings where id;
 if cfg.enabled is not true then return null; end if;
 if cfg.ntfy_server is distinct from 'https://ntfy.envs.net' or cfg.topic !~ '^stockalerts_[a-f0-9]{32}$' then
 raise exception 'Invalid notification configuration'; end if;
 insert into tracker_monitor.bot_notice_outbox(notice_key,kind,message)
 values(p_key,p_kind,p_message) on conflict do nothing returning notice_key into claimed;
 if claimed is null then return null; end if;
 rid=net.http_post(url:=cfg.ntfy_server,body:=jsonb_build_object(
 'topic',cfg.topic,'title',case when p_kind='fill' then 'Stock bot: verified fill record' else 'Stock bot: learning and trading status' end,
 'message',p_message,'priority',3,'tags',jsonb_build_array('chart_with_upwards_trend'),
 'click','https://ai-stock-income-tracker-a.onrender.com/',
 'actions',jsonb_build_array(jsonb_build_object('action','view','label','Open tracker','url','https://ai-stock-income-tracker-a.onrender.com/'))
 ),timeout_milliseconds:=10000);
 update tracker_monitor.bot_notice_outbox set request_id=rid where notice_key=p_key;
 return rid;
end $$;
revoke all on function tracker_monitor.queue_bot_notice(text,text,text) from public,anon,authenticated;

-- Seed historical fills so deployment does not replay old trades.
insert into tracker_monitor.bot_notice_outbox(notice_key,kind,message,status)
select 'fill:'||(h->>'orderId'),'fill','Historical fill already recorded before notification activation.','historical'
from public.stock_tracker_live_engine e cross join lateral jsonb_array_elements(e.data->'history') h
where e.id='main' and h->>'status'='FILLED' on conflict do nothing;

create function tracker_monitor.bot_notice_tick()
returns void language plpgsql security definer set search_path='' as $$
declare e jsonb; l jsonb; h jsonb; local_time timestamp; msg text;
begin
 if not pg_try_advisory_xact_lock(hashtext('tracker_bot_notice_v1')) then return; end if;
 update tracker_monitor.bot_notice_outbox o set
 status=case when r.status_code between 200 and 299 then 'accepted_by_push_service' else 'delivery_error_no_retry' end,
 checked_at=now()
 from net._http_response r where o.request_id=r.id and o.status='queued';
 update tracker_monitor.bot_notice_outbox set status='unknown_no_retry',checked_at=now()
 where status='queued' and created_at<now()-interval '5 minutes';
 select data into e from public.stock_tracker_live_engine where id='main';
 select data into l from public.stock_tracker_learning_lab where id='main';
 if e is null or l is null then return; end if;
 for h in select value from jsonb_array_elements(e->'history') where value->>'status'='FILLED' loop
 msg=format('%s %s FILLED: %s shares; reconciled amount $%s; recorded fees $%s. This is an actual broker fill record, not a research alert. Sale proceeds require verified settlement before bot reuse. Open Trading setup for details.',
 h->>'side',replace(h->>'productId','-USD',''),h->>'quantity',
 to_char((h->>'costOrProceedsCents')::numeric/100,'FM999999990.00'),h->>'fees');
 perform tracker_monitor.queue_bot_notice('fill:'||(h->>'orderId'),'fill',msg);
 end loop;
 local_time=now() at time zone 'America/New_York';
 if extract(isodow from local_time) between 1 and 5 and local_time::time between time '10:05' and time '16:15' then
 perform tracker_monitor.queue_bot_notice('digest:'||local_time::date,'digest',tracker_monitor.bot_learning_message(e,l,now()));
 end if;
end $$;
revoke all on function tracker_monitor.bot_notice_tick() from public,anon,authenticated;
select cron.schedule('stock-tracker-bot-learning-notices','* * * * *','select tracker_monitor.bot_notice_tick();');
