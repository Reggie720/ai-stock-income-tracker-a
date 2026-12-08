
-- Reporting only. Existing samples already record the observed price path.
create function tracker_monitor.position_journal()
returns jsonb language sql stable security definer set search_path='' as $$
with entries as (
 select h->>'orderId' as entry_order_id,h->>'productId' as product,
 (h->>'at')::timestamptz as entry_recorded_at,
 (h->>'quantity')::numeric as quantity,
 (h->>'costOrProceedsCents')::numeric/100 as cost
 from public.stock_tracker_live_engine e cross join lateral jsonb_array_elements(e.data->'history') h
 where e.id='main' and h->>'side'='BUY' and h->>'status'='FILLED'
), journeys as (
 select e.*,q.first_quote_at,q.last_quote_at,q.observed_low,q.observed_high,q.samples,
 (select s.price from tracker_monitor.samples s where s.symbol=replace(e.product,'-USD','') and s.quote_at>=e.entry_recorded_at and s.quote_at<=now() order by s.quote_at desc limit 1) as last_sampled_price,
 (select h->>'at' from public.stock_tracker_live_engine b cross join lateral jsonb_array_elements(b.data->'history') h
 where b.id='main' and h->>'side'='SELL' and h->>'status'='FILLED' and h->>'productId'=e.product and (h->>'at')::timestamptz>=e.entry_recorded_at order by (h->>'at')::timestamptz limit 1) as first_sale_recorded_at
 from entries e left join lateral (
 select min(s.quote_at) first_quote_at,max(s.quote_at) last_quote_at,min(s.price) observed_low,max(s.price) observed_high,count(*) samples
 from tracker_monitor.samples s where s.symbol=replace(e.product,'-USD','') and s.quote_at>=e.entry_recorded_at and s.quote_at<=now()
 ) q on true
)
select coalesce(jsonb_agg(jsonb_build_object(
 'entryOrderId',entry_order_id,'symbol',replace(product,'-USD',''),'entryRecordedAt',entry_recorded_at,
 'quantity',quantity,'purchaseCostUsd',cost,'firstSaleRecordedAt',first_sale_recorded_at,
 'hoursUntilFirstSaleOrNow',round(extract(epoch from(coalesce(first_sale_recorded_at::timestamptz,now())-entry_recorded_at))/3600,2),
 'firstAvailableSampleAt',first_quote_at,'latestSampleAt',last_quote_at,'availableSamples',samples,
 'observedLowSharePrice',observed_low,'observedHighSharePrice',observed_high,
 'latestSampledSharePrice',last_sampled_price,
 'sampledValueOfOriginalQuantityUsd',round(last_sampled_price*quantity,6),
 'sampledChangeFromCostPercent',round(100*(last_sampled_price*quantity-cost)/nullif(cost,0),3),
 'limits','Sampled quote history may be delayed or incomplete. High/low span available retained samples, including after a sale; they are not guaranteed executable prices. Original quantity valuation after a sale is hypothetical, not current holdings or realized profit. Calendar holding hours include closed-market periods. Separate external holdings such as VTI are excluded.'
) order by entry_recorded_at),'[]'::jsonb) from journeys;
$$;
revoke all on function tracker_monitor.position_journal() from public,anon,authenticated;

create table tracker_monitor.bot_holding_samples(
 entry_order_id text not null, product text not null, quote_at timestamptz not null,
 price numeric not null check(price>0), quantity numeric not null check(quantity>0),
 cost_usd numeric not null check(cost_usd>0), recorded_at timestamptz not null default now(),
 primary key(entry_order_id,quote_at)
);
alter table tracker_monitor.bot_holding_samples enable row level security;
revoke all on tracker_monitor.bot_holding_samples from public,anon,authenticated;
create function tracker_monitor.capture_holding_samples()
returns void language sql security definer set search_path='' as $$
insert into tracker_monitor.bot_holding_samples(entry_order_id,product,quote_at,price,quantity,cost_usd)
select h->>'orderId',p.key,s.quote_at,s.price,(p.value->>'quantity')::numeric,(p.value->>'costCents')::numeric/100
from public.stock_tracker_live_engine e
cross join lateral jsonb_each(e.data->'positions') p
cross join lateral(select value h from jsonb_array_elements(e.data->'history')
 where value->>'productId'=p.key and value->>'side'='BUY' and value->>'status'='FILLED'
 order by (value->>'at')::timestamptz desc limit 1) b
join tracker_monitor.samples s on s.symbol=replace(p.key,'-USD','') and s.quote_at>=(h->>'at')::timestamptz and s.quote_at<=now()
where e.id='main' and s.price>0
on conflict do nothing;
$$;
revoke all on function tracker_monitor.capture_holding_samples() from public,anon,authenticated;
create or replace function tracker_monitor.position_journal()
returns jsonb language sql stable security definer set search_path='' as $$
with entries as (
 select h->>'orderId' as entry_order_id,h->>'productId' as product,
 (h->>'at')::timestamptz as entry_recorded_at,(h->>'quantity')::numeric as quantity,
 (h->>'costOrProceedsCents')::numeric/100 as cost
 from public.stock_tracker_live_engine e cross join lateral jsonb_array_elements(e.data->'history') h
 where e.id='main' and h->>'side'='BUY' and h->>'status'='FILLED'
), journeys as (
 select e.*,sale.sale_at,q.first_quote_at,q.last_quote_at,q.observed_low,q.observed_high,q.samples,
 (select s.price from tracker_monitor.bot_holding_samples s where s.entry_order_id=e.entry_order_id and s.quote_at<=coalesce(sale.sale_at,now()) order by s.quote_at desc limit 1) last_sampled_price
 from entries e
 left join lateral(select min((h->>'at')::timestamptz) sale_at from public.stock_tracker_live_engine b cross join lateral jsonb_array_elements(b.data->'history') h
 where b.id='main' and h->>'side'='SELL' and h->>'status'='FILLED' and h->>'productId'=e.product and (h->>'at')::timestamptz>=e.entry_recorded_at) sale on true
 left join lateral(select min(s.quote_at) first_quote_at,max(s.quote_at) last_quote_at,min(s.price) observed_low,max(s.price) observed_high,count(*) samples
 from tracker_monitor.bot_holding_samples s where s.entry_order_id=e.entry_order_id and s.quote_at<=coalesce(sale.sale_at,now())) q on true
)
select coalesce(jsonb_agg(jsonb_build_object(
 'entryOrderId',entry_order_id,'symbol',replace(product,'-USD',''),'entryRecordedAt',entry_recorded_at,
 'quantity',quantity,'purchaseCostUsd',cost,'firstSaleRecordedAt',sale_at,
 'hoursUntilFirstSaleOrNow',round(extract(epoch from(coalesce(sale_at,now())-entry_recorded_at))/3600,2),
 'firstAvailableSampleAt',first_quote_at,'latestSampleAt',last_quote_at,'availableSamples',samples,
 'observedLowSharePrice',observed_low,'observedHighSharePrice',observed_high,
 'latestSampledSharePrice',last_sampled_price,
 'sampledValueOfOriginalQuantityUsd',round(last_sampled_price*quantity,6),
 'sampledChangeFromCostPercent',round(100*(last_sampled_price*quantity-cost)/nullif(cost,0),3),
 'limits','Retained sampled quotes may be delayed and incomplete, not executable prices. No missing history is fabricated. Values cover original quantity until first sale, not realized P&L. Calendar hours include closed sessions. Separate external holdings such as VTI are excluded.'
) order by entry_recorded_at),'[]'::jsonb) from journeys;
$$;
select tracker_monitor.capture_holding_samples();
select cron.schedule('stock-tracker-holding-journal','*/5 * * * *','select tracker_monitor.capture_holding_samples();');

create function tracker_monitor.holding_journal_notice()
returns void language plpgsql security definer set search_path='' as $$
declare t timestamp; j jsonb; msg text='Holding journal (sampled prices, not realized profit): ';
begin
 t=now() at time zone 'America/New_York';
 if extract(isodow from t) not between 1 and 5 or t::time not between time '10:10' and time '16:15' then return; end if;
 for j in select value from jsonb_array_elements(tracker_monitor.position_journal()) where value->>'firstSaleRecordedAt' is null loop
 msg=msg||format('%s: $%s purchase; held %s calendar hours; sampled change %s%%; %s retained observations. ',
 j->>'symbol',j->>'purchaseCostUsd',j->>'hoursUntilFirstSaleOrNow',coalesce(j->>'sampledChangeFromCostPercent','unavailable'),j->>'availableSamples');
 end loop;
 msg=msg||'History is incomplete where earlier samples were not retained. Open Trading setup for actual fills. VTI remains outside automatic management. This report does not place a trade.';
 perform tracker_monitor.queue_bot_notice('holding-journal:'||t::date,'digest',msg);
end $$;
revoke all on function tracker_monitor.holding_journal_notice() from public,anon,authenticated;
select cron.schedule('stock-tracker-holding-journal-notice','*/5 * * * *','select tracker_monitor.holding_journal_notice();');
