-- Bridge actual pushed hourly-pattern alert pages and their measured outcomes into AI research.
-- Existing alerts/outcomes remain the source of truth; this adds a read-only snapshot field only.
do $$
declare
 definition text;
 marker text := ' insert into public.stock_tracker_monitor_feed(id,data,updated_at) values(''main'',snapshot,p_time)';
 replacement text;
begin
 definition := pg_get_functiondef('tracker_monitor.refresh_monitor_feed(timestamp with time zone)'::regprocedure);
 if strpos(definition,marker)=0 then
  raise exception 'Expected refresh_monitor_feed snapshot insert was not found; no change applied';
 end if;
 if strpos(definition,'''alertLearning''')=0 then
 replacement := $patch$
 snapshot=snapshot||jsonb_build_object(
  'alertLearning',(select coalesce(jsonb_agg(x order by x."createdAt" desc),'[]'::jsonb) from (
   select a.id,a.symbol,a.session_date,a.created_at as "createdAt",a.rule_version,a.metrics,
    (select coalesce(jsonb_agg(jsonb_build_object(
      'horizonMinutes',o.horizon_minutes,'dueAt',o.due_at,'status',o.status,
      'entryPrice',o.entry_price,'quoteAt',o.quote_at,'price',o.price,'returnPercent',o.return_percent
     ) order by o.horizon_minutes),'[]'::jsonb)
     from tracker_monitor.outcomes o where o.alert_id=a.id) as outcomes,
    (select f.label from tracker_monitor.feedback f where f.alert_id=a.id) as feedback
   from tracker_monitor.alerts a
   where a.kind='trend' and a.status='accepted_by_push_service'
    and a.created_at>=p_time-interval '90 days'
   order by a.created_at desc limit 300
  ) x),
  'alertLearningSummary',tracker_monitor.learning_status()
 );
 $patch$ || E'\n' || marker;
 definition := replace(definition,marker,replacement);
 execute definition;
 else
  if strpos(definition,'order by a.created_at desc limit 60')>0 then
   definition:=replace(definition,'order by a.created_at desc limit 60','order by a.created_at desc limit 300');
   execute definition;
  end if;
 end if;
end $$;
-- Refresh the existing monitor snapshot; this does not create alerts or submit orders.
select tracker_monitor.refresh_monitor_feed(now());
-- Verification: latest monitor snapshot must contain alert history and learning summary.
select jsonb_array_length(data->'alertLearning') as bridged_alerts,
       data->'alertLearningSummary'->'adaptive'->>'status' as rule_learning_status,
       exists(select 1 from jsonb_array_elements(data->'alertLearning') a where a->>'symbol'='URI') as contains_uri_alert
from public.stock_tracker_monitor_feed where id='main';
