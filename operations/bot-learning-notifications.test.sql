
do $$
declare msg text; e jsonb; l jsonb; before_e text; before_l text; after_e text; after_l text; n bigint; rid bigint;
begin
 e='{"mode":"active","spentCents":"400","cashCents":"0","budgetIncrease":{"totalCapCents":"400"},"positions":{"O-USD":{}},"pending":null,"lastTick":"2026-12-08T17:00:00Z"}';
 l='{"lifetime":{"scored":1196},"status":"Kept baseline","activeVersion":null}';
 msg=tracker_monitor.bot_learning_message(e,l,'2026-12-08T17:01:00Z');
 if position('New buys BLOCKED: approved total buying cap used' in msg)=0 or position('1196 forecasts scored' in msg)=0 or position('baseline retained' in msg)=0 or position('Managed positions: O.' in msg)=0 then raise exception 'Cap/learning/positions report failed'; end if;
 msg=tracker_monitor.bot_learning_message(e||'{"spentCents":"100","cashCents":"50"}',l,'2026-12-08T17:01:00Z');
 if position('bot cash below $1' in msg)=0 then raise exception 'Funding block missing'; end if;
 msg=tracker_monitor.bot_learning_message(e||'{"spentCents":"100","cashCents":"100","pending":{"orderId":"test"}}',l||'{"activeVersion":2}','2026-12-08T17:20:00Z');
 if position('fresh approved signal' in msg)=0 or position('Pending order: yes; no replacement order' in msg)=0 or position('version 2' in msg)=0 or position('timestamp is stale' in msg)=0 then raise exception 'Readiness/pending/version/stale report failed'; end if;
 select md5(data::text) into before_e from public.stock_tracker_live_engine where id='main';
 select md5(data::text) into before_l from public.stock_tracker_learning_lab where id='main';
 select count(*) into n from tracker_monitor.bot_notice_outbox;
 rid=tracker_monitor.queue_bot_notice('fill:33354f42-1d31-4959-a8be-57658fc14e42','fill','Must not send duplicate');
 if rid is not null or (select count(*) from tracker_monitor.bot_notice_outbox)<>n then raise exception 'Historical fill dedupe failed'; end if;
 select md5(data::text) into after_e from public.stock_tracker_live_engine where id='main';
 select md5(data::text) into after_l from public.stock_tracker_learning_lab where id='main';
 if before_e<>after_e or before_l<>after_l then raise exception 'Financial or learning memory mutated'; end if;
 if has_function_privilege('anon','tracker_monitor.bot_notice_tick()','execute') or has_function_privilege('authenticated','tracker_monitor.queue_bot_notice(text,text,text)','execute') then raise exception 'Notification execution exposed'; end if;
end $$;
select 'Passed: cap, funds, pending-order, model-version, stale-worker, historical-fill deduplication, financial/learning non-mutation and private execution checks' as validation;
