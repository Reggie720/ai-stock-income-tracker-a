import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMarketTimingBoard,advanceTimingLearning} from './market-timing.js';
const now=Date.parse('2026-12-14T18:00:00Z');
function days(symbol='JEPI',n=25,base=50){return Array.from({length:n},(_,i)=>{const d=new Date(Date.UTC(2026,10,10+i));return {symbol,session_date:d.toISOString().slice(0,10),quote_at:d.toISOString(),price:base+i*.1};});}
function stock(symbol='JEPI',quote=52,history=[]){return {symbol,quote,quoteAt:new Date(now).toISOString(),history};}
test('timing board refuses weekly and monthly guesses when historical samples are insufficient',()=>{
 const b=buildMarketTimingBoard({dailyHistory:days('JEPI',12),stocks:[stock()],now});
 const s=b.stocks[0];assert.equal(s.weekly.status,'WAIT');assert.equal(s.monthly.status,'WAIT');assert.ok(s.monthly.reasons.some(x=>x.includes('21 daily sessions')));
});
test('weekly and monthly entries require measured pullback and a confirmed daily reversal',()=>{
 const rows=days('JEPI',25,60);rows.forEach((x,i)=>{if(i>=20)x.price=[58,50,51,52,53][i-20];});rows[24].session_date='2026-12-14';rows[24].quote_at='2026-12-14T17:00:00Z';
 const b=buildMarketTimingBoard({dailyHistory:rows,stocks:[stock('JEPI',52.2)],now});
 assert.equal(b.stocks[0].weekly.status,'WATCH_BUY',JSON.stringify(b.stocks[0]));
 assert.equal(b.stocks[0].monthly.status,'WATCH_BUY',JSON.stringify(b.stocks[0]));
});
test('fast timing requires clean recent samples, a dip and three rising quotes',()=>{
 const history=Array.from({length:8},(_,i)=>({at:new Date(now-(7-i)*5*60000).toISOString(),price:[52,51.8,51.6,51.5,51.55,51.62,51.7,51.8][i]}));
 const b=buildMarketTimingBoard({dailyHistory:days(),stocks:[stock('JEPI',51.8,history)],now});
 assert.equal(b.stocks[0].fast.status,'WATCH_BUY');
 const stale=stock('JEPI',51.8,history);stale.quoteAt=new Date(now-10*60000).toISOString();
 const blocked=buildMarketTimingBoard({dailyHistory:days(),stocks:[stale],now});assert.equal(blocked.stocks[0].fast.status,'WAIT');
});
test('paper observations score only later recorded sessions and never submit orders',()=>{
 const futureNow=Date.parse('2027-02-01T18:00:00Z');
 const f={marketHours:true,monitor:{enabled:true},stocks:[{...stock('JEPI',52),quoteAt:new Date(futureNow).toISOString()}],dailyHistory:days('JEPI',75,60).map(x=>({...x,quote_at:new Date(Date.parse(x.quote_at)+3600000).toISOString()}))};
 const prior={timingObservations:[{id:'2026-12-10:JEPI:weekly',symbol:'JEPI',timeframe:'weekly',day:'2026-12-10',entryPrice:50,status:'observing',outcomes:{}}]};
 const result=advanceTimingLearning(prior,f,futureNow);
 assert.equal(result.observations[0].outcomes['1d'].returnPct>0,true);
 assert.equal(result.observations[0].outcomes['5d'].returnPct>0,true);
 assert.equal(result.observations[0].outcomes['20d'].returnPct>0,true);
 assert.equal(result.observations[0].status,'scored');
 assert.equal(result.stats.weekly.horizons['20d'].scored,1);
});
test('paper observations are not duplicated for the same symbol, timeframe and session',()=>{
 const rows=days('JEPI',25,60);rows.forEach((x,i)=>{if(i>=20)x.price=54-(i-20)*.5;});rows[23].price=51.9;rows[24].price=52.2;
 const history=Array.from({length:8},(_,i)=>({at:new Date(now-(7-i)*5*60000).toISOString(),price:[52,51.8,51.6,51.5,51.55,51.62,51.7,51.8][i]}));
 const f={monitor:{enabled:true},stocks:[stock('JEPI',52.2,history)],dailyHistory:rows};
 const prior={timingObservations:[{id:'2026-12-14:JEPI:monthly',symbol:'JEPI',timeframe:'monthly',day:'2026-12-14',entryPrice:52.2,status:'observing',outcomes:{}}]};
 const result=advanceTimingLearning(prior,f,now);
 assert.equal(result.observations.filter(x=>x.id==='2026-12-14:JEPI:monthly').length,1);
});

test('future-dated price rows are never used to score an observation',()=>{
 const futureNow=now;const f={monitor:{enabled:false},stocks:[],dailyHistory:[{symbol:'JEPI',session_date:'2026-12-15',quote_at:'2026-12-15T18:00:00Z',price:55}]};
 const prior={timingObservations:[{id:'2026-12-14:JEPI:weekly',symbol:'JEPI',timeframe:'weekly',day:'2026-12-14',entryPrice:50,status:'observing',outcomes:{}}]};
 const result=advanceTimingLearning(prior,f,futureNow);assert.equal(result.observations[0].outcomes['1d'],undefined);
});

test('open bot positions get a profitable exit watch or a separate risk review, never an order',()=>{
 const gain=buildMarketTimingBoard({dailyHistory:days('JEPI',25,50),stocks:[stock('JEPI',60)],positions:{'JEPI-USD':{quantity:'0.02',costCents:'100'}},now});
 assert.equal(gain.stocks[0].exit.status,'WATCH_SELL');assert.ok(gain.stocks[0].exit.returnPct>0);
 const loss=buildMarketTimingBoard({dailyHistory:days('JEPI',25,50),stocks:[stock('JEPI',40)],positions:{'JEPI-USD':{quantity:'0.02',costCents:'100'}},now});
 assert.equal(loss.stocks[0].exit.status,'RISK_REVIEW');assert.equal(loss.counts.sell,0);
});

test('fast paper signals are scored at 60 minutes only after a later intraday quote arrives',()=>{
 const created=now-70*60000;const prior={timingObservations:[{id:'2026-12-14:JEPI:fast',symbol:'JEPI',timeframe:'fast',day:'2026-12-14',createdAt:new Date(created).toISOString(),entryPrice:50,signal:'WATCH_BUY',status:'observing',outcomes:{}}]};
 const f={monitor:{enabled:false},stocks:[{...stock('JEPI',51),history:[{at:new Date(now-5*60000).toISOString(),price:51}]}],dailyHistory:[]};
 const result=advanceTimingLearning(prior,f,now);assert.ok(Math.abs(result.observations[0].outcomes['60m']?.returnPct-2)<1e-9,JSON.stringify(result.observations[0]));assert.equal(result.stats.fast.horizons['60m'].winRate,1);
});
test('profitable exit watches learn whether price fell after the paper exit point',()=>{
 const rows=days('JEPI',75,60);rows.forEach((x,i)=>{if(i>=35)x.price=55-(i-35)*.1;});
 const futureNow=Date.parse('2027-02-01T18:00:00Z');const prior={timingObservations:[{id:'2026-12-14:JEPI:exit',symbol:'JEPI',timeframe:'exit',day:'2026-12-14',createdAt:'2026-12-14T18:00:00Z',entryPrice:60,signal:'WATCH_SELL',status:'observing',outcomes:{}}]};
 const f={monitor:{enabled:false},stocks:[{...stock('JEPI',52),quoteAt:new Date(futureNow).toISOString()}],dailyHistory:rows.map(x=>({...x,quote_at:new Date(Date.parse(x.quote_at)+3600000).toISOString()}))};
 const result=advanceTimingLearning(prior,f,futureNow);assert.equal(result.observations[0].outcomes['1d'].directionCorrect,true);assert.equal(result.stats.exit.horizons['5d'].winRate,1);
});
