
do $$
declare n bigint; after_n bigint; snapshot text; actual text; j jsonb;
begin
 select md5(data::text) into snapshot from public.stock_tracker_live_engine where id='main';
 perform tracker_monitor.capture_holding_samples();
 select count(*) into n from tracker_monitor.bot_holding_samples;
 perform tracker_monitor.capture_holding_samples();
 select count(*) into after_n from tracker_monitor.bot_holding_samples;
 if n<>after_n then raise exception 'Duplicate sampled prices'; end if;
 j=tracker_monitor.position_journal();
 if jsonb_array_length(j)<>4 then raise exception 'Expected existing four bot entries'; end if;
 if exists(select 1 from jsonb_array_elements(j) x where (x->>'availableSamples')::int>0 and x->>'firstSaleRecordedAt' is not null and (x->>'latestSampleAt')::timestamptz>(x->>'firstSaleRecordedAt')::timestamptz) then raise exception 'Post-sale quote mislabeled'; end if;
 if exists(select 1 from jsonb_array_elements(j) x where (x->>'availableSamples')::int=0 and x->>'sampledChangeFromCostPercent' is not null) then raise exception 'Missing sample fabricated'; end if;
 select md5(data::text) into actual from public.stock_tracker_live_engine where id='main';
 if snapshot<>actual then raise exception 'Live engine changed'; end if;
 if has_function_privilege('anon','tracker_monitor.capture_holding_samples()','execute') or has_function_privilege('authenticated','tracker_monitor.position_journal()','execute') then raise exception 'Private journal exposed'; end if;
end $$;
select 'Passed: idempotent retention, entry coverage, no post-sale quotes, no fabricated missing values, no financial state mutation, private access' as result;
