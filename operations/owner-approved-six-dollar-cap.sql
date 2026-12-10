-- Spending ceiling only. Signed ledger and settlement records are never changed by this migration.
alter table public.stock_tracker_live_engine drop constraint stock_tracker_five_dollar_buying_cap;
alter table public.stock_tracker_live_engine add constraint stock_tracker_six_dollar_absolute_cap check ((data->>'spentCents')::numeric between 0 and 600);
alter table public.stock_tracker_live_engine drop constraint stock_tracker_owner_approved_buying_cap;
alter table public.stock_tracker_live_engine add constraint stock_tracker_owner_approved_buying_cap check (
 (data->>'spentCents')::numeric between 0 and case
 when coalesce((
  data#>>'{budgetIncrease,version}'='additional-two-v1'
  and data#>>'{budgetIncrease,additionalCents}'='200'
  and data#>>'{budgetIncrease,totalCapCents}'='400'
  and data#>>'{budgetIncrease,id}' ~ '^[a-z0-9-]{8,80}$'
  and data#>>'{budgetIncrease,portfolioBinding}' ~ '^[a-f0-9]{64}$'
  and data#>>'{budgetIncrease,portfolioBinding}'=data#>>'{approval,portfolioBinding}'
  and jsonb_typeof(data#>'{budgetIncrease,products}')='array'
  and jsonb_array_length(data#>'{budgetIncrease,products}')=4
  and data#>'{budgetIncrease,products}' @> '["WMT-USD","KR-USD","ACI-USD","QSR-USD"]'::jsonb) and (data#>>'{additionalAllowance,version}'='additional-two-dec8-v1'
 and data#>>'{additionalAllowance,id}'='owner-extra-two-20261208'
 and data#>>'{additionalAllowance,previousAuthorizationId}'=data#>>'{budgetIncrease,id}'
 and data#>>'{additionalAllowance,additionalCents}'='200'
 and data#>>'{additionalAllowance,totalCapCents}'='600'
 and data#>>'{additionalAllowance,portfolioBinding}'=data#>>'{approval,portfolioBinding}'),false) then 600
 when coalesce(
  data#>>'{budgetIncrease,version}'='additional-two-v1'
  and data#>>'{budgetIncrease,additionalCents}'='200'
  and data#>>'{budgetIncrease,totalCapCents}'='400'
  and data#>>'{budgetIncrease,id}' ~ '^[a-z0-9-]{8,80}$'
  and data#>>'{budgetIncrease,portfolioBinding}' ~ '^[a-f0-9]{64}$'
  and data#>>'{budgetIncrease,portfolioBinding}'=data#>>'{approval,portfolioBinding}'
  and jsonb_typeof(data#>'{budgetIncrease,products}')='array'
  and jsonb_array_length(data#>'{budgetIncrease,products}')=4
  and data#>'{budgetIncrease,products}' @> '["WMT-USD","KR-USD","ACI-USD","QSR-USD"]'::jsonb,false) then 400 else 200 end
);

create temporary table cap_dec8_test (like public.stock_tracker_live_engine including constraints including defaults) on commit drop;
do $$
declare b jsonb; a jsonb; bad jsonb;
begin
 select data into b from public.stock_tracker_live_engine where id='main';
 if b#>>'{budgetIncrease,totalCapCents}'<>'400' then raise exception 'Unexpected original plan';end if;
 insert into cap_dec8_test(id,version,data) values('main',0,b);
 a:=jsonb_set(b,'{spentCents}','"600"')||jsonb_build_object('additionalAllowance',jsonb_build_object('version','additional-two-dec8-v1','id','owner-extra-two-20261208','previousAuthorizationId',b#>>'{budgetIncrease,id}','additionalCents','200','totalCapCents','600','portfolioBinding',b#>>'{approval,portfolioBinding}'));
 insert into cap_dec8_test(id,version,data) values('main',0,a);
 for bad in select v from (values (jsonb_set(a,'{spentCents}','"601"')),(a-'budgetIncrease'),(jsonb_set(a,'{additionalAllowance,id}','"different"')),(jsonb_set(a,'{additionalAllowance,portfolioBinding}','"different"')),(jsonb_set(a,'{additionalAllowance,totalCapCents}','"800"')),(a-'additionalAllowance')) x(v) loop
  begin
   insert into cap_dec8_test(id,version,data) values('main',0,bad);
   raise exception 'Invalid allowance accepted';
  exception when check_violation then null;end;
 end loop;
end $$;
