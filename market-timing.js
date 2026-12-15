import {session} from './trading-engine.js';

const MINUTE=60000;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const pct=(a,b)=>b>0?100*(a/b-1):null;
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
function ema(values,period){if(values.length<period)return null;let v=mean(values.slice(0,period));const k=2/(period+1);for(const x of values.slice(period))v=x*k+v*(1-k);return v;}
function rsi(values,period=14){if(values.length<period+1)return null;let up=0,down=0;for(let i=values.length-period;i<values.length;i++){const d=values[i]-values[i-1];if(d>0)up+=d;else down-=d;}if(down===0)return up>0?100:50;const rs=(up/period)/(down/period);return 100-100/(1+rs);}
function cleanDaily(rows,symbol,stock,now){
 const byDay=new Map();
 for(const x of Array.isArray(rows)?rows:[]){
  if(x?.symbol!==symbol||!finite(x.price)||x.price<=0)continue;
  const at=Date.parse(x.quote_at||x.quoteAt);const day=String(x.session_date||x.day||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(at)||at>now)continue;
  const prior=byDay.get(day);if(!prior||at>prior.at)byDay.set(day,{day,at,price:x.price});
 }
 const quoteAt=Date.parse(stock?.quoteAt);
 if(finite(stock?.quote)&&stock.quote>0&&Number.isFinite(quoteAt)&&quoteAt<=now&&now-quoteAt<=3*MINUTE){
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(quoteAt));
  const prior=byDay.get(day);if(!prior||quoteAt>prior.at)byDay.set(day,{day,at:quoteAt,price:stock.quote});
 }
 return [...byDay.values()].sort((a,b)=>a.at-b.at);
}
function intraday(stock,now){
 const rows=(Array.isArray(stock?.history)?stock.history:[]).filter(x=>finite(x?.price)&&x.price>0&&Number.isFinite(Date.parse(x.at))&&Date.parse(x.at)<=now&&now-Date.parse(x.at)<=65*MINUTE).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
 const unique=[...new Map(rows.map(x=>[x.at,x])).values()];
 if(unique.length<6)return {ready:false,samples:unique.length,reason:'Need at least 6 recent samples'};
 const span=(Date.parse(unique.at(-1).at)-Date.parse(unique[0].at))/MINUTE;
 if(span<30)return {ready:false,samples:unique.length,spanMinutes:span,reason:'Need at least 30 minutes of samples'};
 if(unique.slice(1).some((x,i)=>Date.parse(x.at)-Date.parse(unique[i].at)>10*MINUTE))return {ready:false,samples:unique.length,spanMinutes:span,reason:'Intraday data has gaps'};
 if(!finite(stock.quote)||!Number.isFinite(Date.parse(stock.quoteAt))||(Date.parse(stock.quoteAt)>now||now-Date.parse(stock.quoteAt)>3*MINUTE))return {ready:false,samples:unique.length,spanMinutes:span,reason:'Current quote is stale'};
 const prices=unique.map(x=>x.price),low=Math.min(...prices),high=Math.max(...prices),last=prices.at(-1),last3=prices.slice(-3);
 return {ready:true,samples:unique.length,spanMinutes:span,returnPct:pct(last,prices[0]),drawdownPct:pct(last,high),reboundPct:pct(last,low),lastThreeRising:last3[0]<last3[1]&&last3[1]<last3[2],lastThreeFalling:last3[0]>last3[1]&&last3[1]>last3[2],quoteAt:stock.quoteAt};
}
function evaluate(symbol,stock,dailyHistory,now,positions={}){
 const daily=cleanDaily(dailyHistory,symbol,stock,now),prices=daily.map(x=>x.price),current=finite(stock?.quote)&&stock.quote>0&&Number.isFinite(Date.parse(stock.quoteAt))&&Date.parse(stock.quoteAt)<=now&&now-Date.parse(stock.quoteAt)<=3*MINUTE?stock.quote:prices.at(-1)??null;
 const ready=!!current&&daily.length>0,quoteFresh=!!stock?.quoteAt&&Number.isFinite(Date.parse(stock.quoteAt))&&Date.parse(stock.quoteAt)<=now&&now-Date.parse(stock.quoteAt)<=3*MINUTE,fast=intraday(stock,now),rsi7=rsi(prices,7),rsi14=rsi(prices,14),ema5=ema(prices,5),ema10=ema(prices,10),ema20=ema(prices,20);
 const high5=prices.length>=5?Math.max(...prices.slice(-5)):null,high20=prices.length>=20?Math.max(...prices.slice(-20)):null;
 const weeklyDrawdown=high5&&current?pct(current,high5):null,monthlyDrawdown=high20&&current?pct(current,high20):null;
 const oneDay=prices.length>=2?pct(current,prices.at(-2)):null, fiveDay=prices.length>=6?pct(current,prices.at(-6)):null, twentyDay=prices.length>=21?pct(current,prices.at(-21)):null;
 const last3=prices.slice(-3),dailyReversal=last3.length===3&&last3[0]<last3[1]&&last3[1]<last3[2];
 const reasons={fast:[],weekly:[],monthly:[]};
 const fastReady=fast.ready&&fast.returnPct!==null&&fast.returnPct<=-.2&&fast.drawdownPct<=-.25&&fast.reboundPct>=.15&&fast.lastThreeRising;
 if(!fast.ready)reasons.fast.push(fast.reason);else if(!fastReady)reasons.fast.push('No confirmed intraday dip-and-rebound pattern');
 const weeklyReady=quoteFresh&&daily.length>=8&&weeklyDrawdown!==null&&weeklyDrawdown<=-1&&oneDay!==null&&oneDay>0&&dailyReversal&&rsi7!==null&&rsi7<=60;
 if(!quoteFresh)reasons.weekly.push('Current quote is stale');else if(daily.length<8)reasons.weekly.push('Need at least 8 daily sessions');else if(!weeklyReady)reasons.weekly.push('No confirmed weekly dip and daily reversal');
 const monthlyReady=quoteFresh&&daily.length>=21&&monthlyDrawdown!==null&&monthlyDrawdown<=-2&&oneDay!==null&&oneDay>0&&dailyReversal&&rsi14!==null&&rsi14<=55;
 if(!quoteFresh)reasons.monthly.push('Current quote is stale');else if(daily.length<21)reasons.monthly.push('Need at least 21 daily sessions');else if(!monthlyReady)reasons.monthly.push('No confirmed monthly pullback and reversal');
 const trend=ema5!==null&&ema20!==null?(ema5>ema20?'up':ema5<ema20?'down':'flat'):'insufficient_history';
 const position=positions?.[symbol+'-USD'],quantity=Number(position?.quantity),cost=Number(position?.costCents)/100,marketValue=finite(quantity)&&quantity>0&&current?quantity*current:null,positionReturnPct=finite(cost)&&cost>0&&marketValue!==null?100*(marketValue/cost-1):null;
 const dailyFalling=last3.length===3&&last3[0]>last3[1]&&last3[1]>last3[2],turningDown=fast.ready?fast.lastThreeFalling:dailyFalling;
 let exitStatus='NO_POSITION',exitReasons=['No open bot position'];
 if(position){if(!quoteFresh){exitStatus='WAIT_STALE';exitReasons=['Wait for a fresh quote before evaluating an exit'];}else if(positionReturnPct===null){exitStatus='UNAVAILABLE';exitReasons=['Position cost or quantity is unavailable'];}else if(positionReturnPct<=-5){exitStatus='RISK_REVIEW';exitReasons=['Loss threshold reached; review risk rather than forcing a profitable exit'];}else if(positionReturnPct>=5||(positionReturnPct>=2&&turningDown)){exitStatus='WATCH_SELL';exitReasons=[positionReturnPct>=5?'Position is up at least 5%':'Position is up at least 2% and short-term momentum is turning down'];}else{exitStatus='HOLD';exitReasons=['No confirmed profitable exit condition'];}}
 return {symbol,asOf:stock?.quoteAt|| (daily.at(-1)?new Date(daily.at(-1).at).toISOString():null),price:current,dailySessions:daily.length,indicators:{oneDayReturnPct:oneDay,fiveDayReturnPct:fiveDay,twentyDayReturnPct:twentyDay,rsi7,rsi14,weeklyDrawdownPct:weeklyDrawdown,monthlyDrawdownPct:monthlyDrawdown,rsi14,ema5,ema10,ema20,trend},fast:{status:fastReady?'WATCH_BUY':'WAIT',horizon:'intraday',samples:fast.samples,spanMinutes:fast.spanMinutes??null,returnPct:fast.returnPct??null,drawdownPct:fast.drawdownPct??null,reboundPct:fast.reboundPct??null,reasons:reasons.fast},weekly:{status:weeklyReady?'WATCH_BUY':'WAIT',horizon:'weekly',reasons:reasons.weekly},monthly:{status:monthlyReady?'WATCH_BUY':'WAIT',horizon:'monthly',reasons:reasons.monthly},exit:{status:exitStatus,returnPct:positionReturnPct,marketValue,quantity:finite(quantity)?quantity:null,cost:finite(cost)?cost:null,reasons:exitReasons},dataQuality:{dailyHistoryReady:daily.length>=21,intradayReady:fast.ready,quoteFresh},label:'Research watch only. Not an order instruction; no trade is placed.'};
}
export function buildMarketTimingBoard({dailyHistory=[],stocks=[],now=Date.now(),positions={}}={}){
 const board=(Array.isArray(stocks)?stocks:[]).map(stock=>evaluate(stock.symbol,stock,dailyHistory,now,positions));
 return {asOf:new Date(now).toISOString(),marketOpen:session(now).open,stocks:board,counts:{fast:board.filter(x=>x.fast.status==='WATCH_BUY').length,weekly:board.filter(x=>x.weekly.status==='WATCH_BUY').length,monthly:board.filter(x=>x.monthly.status==='WATCH_BUY').length,sell:board.filter(x=>x.exit.status==='WATCH_SELL').length,riskReview:board.filter(x=>x.exit.status==='RISK_REVIEW').length},requirements:{fast:'Fresh quote plus at least 30 minutes of clean intraday samples, a measured dip, and a confirmed rebound.',weekly:'At least 8 daily sessions, a 1% pullback from the recent 5-session high, and a daily reversal.',monthly:'At least 21 daily sessions, a 2% pullback from the recent 20-session high, and a daily reversal.'},limits:'Only observed prices are used. No volume, order-book spread, full news article, or guaranteed turning point is available. Insufficient history means WAIT, not a guessed signal.'};
}
export function advanceTimingLearning(input,feed,now,positions={}){
 const observations=structuredClone(Array.isArray(input?.timingObservations)?input.timingObservations:[]);
 const rows=Array.isArray(feed?.dailyHistory)?feed.dailyHistory:[];
 for(const o of observations){
  if(o.status!=='observing')continue;
  if(o.timeframe==='fast'&&!o.outcomes['60m']){
   const stock=(feed?.stocks||[]).find(x=>x.symbol===o.symbol),target=Date.parse(o.createdAt)+60*MINUTE;
   const later=(stock?.history||[]).filter(x=>finite(x.price)&&x.price>0&&Number.isFinite(Date.parse(x.at))&&Date.parse(x.at)>=target&&Date.parse(x.at)<=now).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0];
   if(later){const change=pct(later.price,o.entryPrice);o.outcomes['60m']={quoteAt:later.at,price:later.price,returnPct:change,directionCorrect:change>0};}
  }
  const future=rows.filter(x=>x.symbol===o.symbol&&String(x.session_date)>o.day&&finite(x.price)&&x.price>0&&Number.isFinite(Date.parse(x.quote_at))&&Date.parse(x.quote_at)<=now).sort((a,b)=>String(a.session_date).localeCompare(String(b.session_date)));
  for(const horizon of [1,5,20]){
   const key=String(horizon)+'d';if(o.outcomes[key]||future.length<horizon)continue;
   const x=future[horizon-1],change=pct(x.price,o.entryPrice),correct=o.signal==='WATCH_SELL'?change<0:change>0;
   o.outcomes[key]={sessionDate:x.session_date,quoteAt:x.quote_at,price:x.price,returnPct:change,directionCorrect:correct};
  }
  if(o.outcomes['1d']&&o.outcomes['5d']&&o.outcomes['20d'])o.status='scored';
 }
 const board=buildMarketTimingBoard({dailyHistory:rows,stocks:feed?.stocks||[],now,positions});
 const marketOpen=feed?.marketHours?.open===true||session(now).open;
 if(marketOpen&&feed?.monitor?.enabled===true){
  for(const item of board.stocks){
   const stock=(feed.stocks||[]).find(x=>x.symbol===item.symbol);
   if(!stock||!finite(stock.quote)||!stock.quoteAt||Date.parse(stock.quoteAt)>now||now-Date.parse(stock.quoteAt)>3*MINUTE)continue;
   for(const timeframe of ['fast','weekly','monthly']){
    if(item[timeframe].status!=='WATCH_BUY')continue;
    const id=[session(now).day,item.symbol,timeframe].join(':');
    if(observations.some(x=>x.id===id))continue;
    observations.push({id,symbol:item.symbol,timeframe,day:session(now).day,createdAt:new Date(now).toISOString(),quoteAt:stock.quoteAt,entryPrice:stock.quote,features:item.indicators,signal:'WATCH_BUY',status:'observing',outcomes:{},basis:'Paper observation only; no order submitted.'});
   }
   if(item.exit.status==='WATCH_SELL'){
    const id=[session(now).day,item.symbol,'exit'].join(':');
    if(!observations.some(x=>x.id===id))observations.push({id,symbol:item.symbol,timeframe:'exit',day:session(now).day,createdAt:new Date(now).toISOString(),quoteAt:stock.quoteAt,entryPrice:stock.quote,positionReturnPct:item.exit.returnPct,features:item.indicators,signal:'WATCH_SELL',status:'observing',outcomes:{},basis:'Paper exit-timing observation only; no order submitted.'});
   }
  }
 }
 const stats={};for(const timeframe of ['fast','weekly','monthly','exit']){const selected=observations.filter(x=>x.timeframe===timeframe);stats[timeframe]={signals:selected.length,scored:selected.filter(x=>x.status==='scored').length,horizons:{}};const horizons=timeframe==='fast'?['60m','1d','5d','20d']:['1d','5d','20d'];for(const h of horizons){const done=selected.filter(x=>x.outcomes[h]),wins=done.filter(x=>x.outcomes[h].directionCorrect===true);stats[timeframe].horizons[h]={scored:done.length,winRate:done.length?wins.length/done.length:null,averageReturnPct:done.length?mean(done.map(x=>x.outcomes[h].returnPct)):null};}}
 return {board,observations:observations.slice(-1800),stats};
}
