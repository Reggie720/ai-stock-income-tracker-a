import {gunzipSync} from 'node:zlib';
import test from 'node:test';import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {canonical} from './engine-store.js';
import {RESEARCH_SYMBOLS,RESEARCH_BATCHES} from './company-research.js';
import {SYMBOLS,emptyLab,advanceLab,features,reviewModel,learnedRanking,createLearningLab,botResults,historicalSheetAudit,historicalSheetArchive,timingReadiness,compactStoredReport,expireResearchEvidence,RESEARCH_EVIDENCE_TTL_MS} from './learning-lab.js';
import {createResearchCollector,validateResearchNote,safeSourceUrl,marketAlertEvidence,buildOpportunitySignals,collectOpportunityOutcomeUpdates,summarizeOpportunityLearning,summarizeOpportunityLearningGlobal} from './learning-research.js';
import {createLearningStore} from './learning-store.js';
const time=Date.parse('2026-11-24T16:00:00Z');
function stock(symbol='O',end=time,base=50){const history=Array.from({length:13},(_,i)=>({at:new Date(end-(12-i)*5*60000).toISOString(),price:base+i*.01}));return {symbol,quote:history.at(-1).price,quoteAt:history.at(-1).at,history,pattern:{qualifies:true}};}
const feed=(at=time)=>({updatedAt:new Date(at).toISOString(),monitor:{enabled:true},stocks:[stock('O',at)]});
function store(){let row={version:0,data:emptyLab()};return {read:async()=>structuredClone(row),cas:async(v,data)=>{if(v!==row.version)return false;row={version:v+1,data:structuredClone(data)};return true;},peek:()=>structuredClone(row)};}
test('fresh historical features exclude future, stale, duplicate and missing data',()=>{
 assert.ok(features(stock(),time));assert.equal(features({...stock(),quoteAt:'2020-01-01'},time),null);assert.equal(features({...stock(),history:stock().history.slice(-3)},time),null);
 const s=stock();s.history.push({at:new Date(time+1000).toISOString(),price:999999});assert.ok(features(s,time).gain<1);
});
test('prospective forecasts deduplicate a time slot and only score real later quotes',()=>{
 let s=advanceLab(emptyLab(),feed(),time);assert.equal(s.observations.length,1);assert.equal(s.observations[0].status,'pending');s=advanceLab(s,feed(),time+60000);assert.equal(s.observations.length,1);
 const due=time+3600000,f=feed(due);f.stocks[0].history=[{at:new Date(due-1000).toISOString(),price:9999},{at:new Date(due).toISOString(),price:51}];
 s=advanceLab(s,f,due);assert.equal(s.observations[0].status,'observed');assert.equal(s.observations[0].outcome.price,51);assert.equal(s.lifetime.scored,1);s=advanceLab(s,f,due+1000);assert.equal(s.lifetime.scored,1);
});
test('missing, stale and next-session quotes are never counted as correct predictions',()=>{
 const s=advanceLab(emptyLab(),feed(),time),due=time+3600000;
 const missing=advanceLab(s,null,due+13*60000);assert.equal(missing.observations[0].status,'missing_data');assert.equal(missing.lifetime.scored,0);
 const next=feed(due);next.stocks[0].history=[{at:'2026-11-25T16:00:00Z',price:999}];assert.equal(advanceLab(s,next,due).observations[0].status,'pending');
 assert.equal(advanceLab(emptyLab(),feed(),Date.parse('2026-11-24T22:00Z')).observations.length,0);
});
function training(){const s=emptyLab(),days=['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-09','2026-11-10','2026-11-11'];for(const day of days)for(let i=0;i<20;i++)s.observations.push({id:day+':'+i,symbol:'O',day,status:'observed',features:{gain:i%2?.2:-.2,pullback:0,bin:i%2?'up:smooth':'down:smooth'},predictions:{baselineProbability:.5,activeVersion:null,activeProbability:.5},outcome:{up:i%2===1,quoteAt:day+'T18:00:00Z',changePercent:i%2?.2:-.2}});return s;}
test('chronological validation activates only a model that beats baseline on separate sessions',()=>{
 const now=Date.parse('2026-11-12T13:00Z'),s=reviewModel(training(),now);assert.equal(s.activeVersion,1);const m=s.models[0];assert.ok(m.validation.baseline.brier>m.validation.candidates[0].metrics.brier);assert.ok(m.validation.cutoff>m.trainedThrough);assert.equal(reviewModel(s,now).models.length,1);
 const sparse=training();sparse.observations=sparse.observations.slice(0,30);assert.equal(reviewModel(sparse,now).activeVersion,null);
});
test('current/future labels cannot affect earlier-session training or validation',()=>{
 const now=Date.parse('2026-11-12T13:00Z'),a=training(),b=training();b.observations.push(...Array.from({length:100},(_,i)=>({id:'future'+i,symbol:'O',day:'2026-11-20',status:'observed',features:{bin:'up:smooth'},outcome:{up:false,quoteAt:'2026-11-20T18:00Z'}})));
 assert.deepEqual(reviewModel(a,now).models,reviewModel(b,now).models);
});
test('poor genuinely forward performance rolls back a learned ranking',()=>{
 const s=reviewModel(training(),Date.parse('2026-11-12T13:00Z'));s.lastReview=null;
 for(const day of ['2026-11-13','2026-11-16','2026-11-17','2026-11-18','2026-11-19'])for(let i=0;i<4;i++)s.observations.push({id:day+i,symbol:'O',day,status:'observed',features:{bin:'up:smooth'},predictions:{activeVersion:1,activeProbability:.99,baselineProbability:.5},outcome:{up:false,quoteAt:day+'T18:00Z'}});
 const out=reviewModel(s,Date.parse('2026-11-20T13:00Z'));assert.equal(out.activeVersion,null);assert.equal(out.reviews.at(-1).action,'rollback');
});
test('stale memory or data does not reorder live stock candidates',()=>{
 const s=reviewModel(training(),Date.parse('2026-11-12T13:00Z'));s.lastTick=new Date(time).toISOString();assert.equal(learnedRanking(s,feed(),time).length,1);assert.equal(learnedRanking(s,feed(),time+25*60000).length,0);
});
test('competing research workers use a durable lease and publish only one snapshot',async()=>{
 const db=store();let researchCalls=0;const lab=createLearningLab({store:db,feed:async()=>feed(),now:()=>time,research:async()=>{researchCalls++;return {day:'2026-11-24',aiStatus:'ready'};},tradeStatus:async()=>({history:[]})});
 await Promise.all([lab.tick(),lab.tick()]);assert.equal(researchCalls,1);assert.equal(db.peek().data.observations.length,1);await lab.tick();assert.equal(researchCalls,1);assert.equal(db.peek().data.lease,null);
});
test('provider failure preserves evidence and marks research unavailable without inventing it',async()=>{
 const db=store(),lab=createLearningLab({store:db,feed:async()=>feed(),now:()=>time,research:async()=>{throw Error('secret');},tradeStatus:async()=>({history:[]})});await lab.tick();assert.equal(db.peek().data.observations.length,1);assert.equal(db.peek().data.reports[0].aiStatus,'unavailable');assert.doesNotMatch(JSON.stringify(await lab.read()),/secret/);
});
test('realized trade results use actual fill amounts and exclude paper/forecast returns',()=>{
 const data=botResults([{productId:'O-USD',side:'BUY',quantity:'0.02',costOrProceedsCents:'100',fees:'0'},{productId:'O-USD',side:'SELL',quantity:'0.01',costOrProceedsCents:'55',fees:'0'},{productId:'O-USD',side:'SELL',quantity:'0.01',costOrProceedsCents:'50',fees:'0'}]);assert.equal(data.realizedNetCents,'5');assert.equal(data.openBotPositions,0);
});
test('AI interpretation rejects invented source IDs and unsafe source URLs',()=>{
 assert.equal(safeSourceUrl('javascript:alert(1)'),null);assert.equal(safeSourceUrl('https://user:pass@example.com'),null);
 const note={summary:'Evidence is limited.',stocks:SYMBOLS.map(symbol=>({symbol,assessment:'Needs more observations.',evidenceIds:['memory'],risks:['Loss'],unknowns:['Future price']}))};assert.ok(validateResearchNote(note,[{id:'memory'}],SYMBOLS));const filtered=validateResearchNote(note,[],SYMBOLS);assert.ok(filtered.stocks.every(x=>x.priceBias==='not_enough_evidence'&&x.evidenceIds.length===0));assert.throws(()=>validateResearchNote({...note,summary:'https://invented.invalid'},[{id:'O-quote'}]));
});
test('research separates stale quotes, unavailable profiles, news facts and AI interpretation',async()=>{
 const calls=[];const collector=createResearchCollector({env:{FINNHUB_API_KEY:'fictional-key'},marketNewsDelayMs:0,request:async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>url.includes('company-news')?[]:{}};}});
 const now=time+600000,researchSymbols=[...RESEARCH_SYMBOLS],batchSize=24,batchCount=Math.max(1,Math.ceil(researchSymbols.length/batchSize)),batchStart=(Math.floor(now/(3*60*60*1000))%batchCount)*batchSize;if(!researchSymbols.slice(batchStart,batchStart+batchSize).includes('O')){const index=researchSymbols.indexOf('O'),[symbol]=researchSymbols.splice(index,1);researchSymbols.splice(batchStart,0,symbol);}const report=await collector({feed:feed(),memory:{},day:'2026-11-24',now,symbols:researchSymbols});assert.equal(report.aiStatus,'unavailable');assert.equal(report.evidence.find(x=>x.id==='O-quote').stale,true);const checked=report.sourceStatus.filter(s=>s.profileStatus!=='deferred to rotating research batch');assert.ok(checked.length>0&&checked.length<=24);assert.ok(checked.every(s=>s.profileStatus==='unavailable'));assert.ok(report.sourceStatus.some(s=>s.profileStatus==='deferred to rotating research batch'));assert.equal(calls.filter(x=>x.url.startsWith('https://finnhub.io/api/v1/')).length,checked.length*2);assert.equal(calls.filter(x=>x.url.includes('api.usaspending.gov')).length,24);assert.ok(calls.filter(x=>x.url.startsWith('https://finnhub.io/api/v1/')).every(x=>x.url.startsWith('https://finnhub.io/api/v1/')));
});
test('signed learning memory rejects tampering and version replay',async()=>{
 let row={version:0,data:emptyLab()};const request=async(url,o)=>{if(url.includes('/rpc/')){const b=JSON.parse(o.body);if(b.expected!==row.version)return {ok:true,json:async()=>false};row={version:row.version+1,data:b.next_data};return {ok:true,json:async()=>true};}return {ok:true,json:async()=>[structuredClone(row)]};};
 const db=createLearningStore(()=>({url:'https://example.test/rest/v1/stock_tracker_state',key:'test'}),{request,key:()=> 'fictional-signing-key-only-for-tests-12345'});const s=await db.read();assert.equal(await db.cas(s.version,s.data),true);await db.read();row.data.status='tampered';await assert.rejects(db.read(),/integrity/);
});


test('research rejects headlines about unrelated funds and matches Realty Income by name',async()=>{
 const {relevantHeadline}=await import('./learning-research.js');
 assert.equal(relevantHeadline('JEPI','Lazard’s New ETF Targets Monthly Income With Junk Bonds'),false);
 assert.equal(relevantHeadline('JEPI','Forget JEPI: 4 Dividend Stocks'),true);
 assert.equal(relevantHeadline('O','Better Dividend Stock: Realty Income vs. Iron Mountain'),true);
 assert.equal(relevantHeadline('O','Stocks climb on outlook'),false);
});



test('corporate research supports requested companies without expanding live order scope',async()=>{
 const {PLAN,decideOrder,emptyEngine,PLAN_VERSION}=await import('./trading-engine.js');
 for(const symbol of ['SUNB','WMT','ACI','KR','QSR']){
  const f=feed();f.stocks=[stock(symbol)];const memory=advanceLab(emptyLab(),f,time);
  assert.equal(memory.observations[0].symbol,symbol);
  assert.equal(PLAN.products.includes(symbol+'-USD'),false);
  const engine=emptyEngine();engine.mode='active';engine.cashCents='200';engine.approval={version:PLAN_VERSION,products:[...PLAN.products]};
  assert.equal(decideOrder(engine,{...f,learnedRanking:[{symbol,probability:.99,version:1}]},time),null);
 }
});
test('company news matches verified brand names and rejects unrelated issuers',async()=>{
 const {relevantHeadline}=await import('./learning-research.js');
 assert.equal(relevantHeadline('SUNB','Sunbelt Rentals reports earnings'),true);
 assert.equal(relevantHeadline('WMT','Walmart holiday sales update'),true);
 assert.equal(relevantHeadline('ACI','Safeway supermarket outlook'),true);
 assert.equal(relevantHeadline('KR',"Fry's stores and Kroger announce update"),true);
 assert.equal(relevantHeadline('QSR','Burger King revenue increases'),true);
 assert.equal(relevantHeadline('WMT','Other retailers report earnings'),false);
});
test('daily research rotates bounded batches, preserves earlier reports and never changes the short-horizon model scope',async()=>{
 let at=time;const db=store(),seen=[];const lab=createLearningLab({store:db,feed:async()=>feed(at),now:()=>at,tradeStatus:async()=>({history:[]}),research:async({symbols,day})=>{seen.push(symbols);return {day,aiStatus:'ready',interpretation:{stocks:symbols.map(symbol=>({symbol}))}};}});
 for(let i=0;i<RESEARCH_BATCHES.length;i++){await lab.tick();at+=5*60000;}
 assert.deepEqual(seen.flat(),RESEARCH_SYMBOLS);assert.equal(db.peek().data.reports.length,RESEARCH_BATCHES.length);await lab.tick();assert.equal(seen.length,RESEARCH_BATCHES.length);assert.equal(SYMBOLS.includes('NVDA'),false);assert.ok((await lab.read()).researchSymbols.includes('NVDA'));
});


test('off-hours refresh re-studies published batches while respecting the three-attempt daily cap',async()=>{
 let at=time;const db=store(),seen=[];const lab=createLearningLab({store:db,feed:async()=>feed(at),now:()=>at,tradeStatus:async()=>({history:[]}),research:async({symbols,day})=>{seen.push(symbols.join(','));return {day,aiStatus:'ready',interpretation:{stocks:symbols.map(symbol=>({symbol}))}};}});
 for(let i=0;i<RESEARCH_BATCHES.length;i++){await lab.tick();at+=5*60000;}
 const initial=seen.slice();
 for(let i=0;i<RESEARCH_BATCHES.length;i++){at+=3*60*60000;await lab.tick({refreshResearch:true});}
 const refreshed=seen.slice(initial.length);
 assert.ok(refreshed.length>0,'off-hours refresh must revisit at least one earlier batch');
 assert.ok(refreshed.every(key=>initial.includes(key)),'off-hours research must revisit a previously published batch');
 for(const batch of new Set(db.peek().data.researchAttempts.map(x=>x.batchKey)))assert.ok(db.peek().data.researchAttempts.filter(x=>x.batchKey===batch).length<=3,'daily research retry cap exceeded');
});
test('prior research sheets are returned as bounded, symbol-matched evidence',async()=>{
 const {priorResearchEvidence}=await import('./learning-research.js');
 const rows=priorResearchEvidence([{day:'2026-11-24',at:'2026-11-24T16:00:00Z',aiStatus:'ready',evidence:[{id:'O-quote',type:'price',price:50,asOf:'2026-11-24T15:00:00Z'}],interpretation:{stocks:[{symbol:'O',assessment:'Prior sourced view.',risks:['Risk'],unknowns:['Unknown']},{symbol:'WMT',assessment:'Walmart view.',risks:[],unknowns:[]}]}}],['O']);
 assert.equal(rows.length,1);assert.equal(rows[0].symbol,'O');assert.equal(rows[0].priorQuote.price,50);assert.equal(rows[0].previousAssessment,'Prior sourced view.');
});

test('historical archive includes all saved sheets and audit scores only explicit direction against later quotes',()=>{
 const reports=[{day:'2026-11-23',at:'2026-11-23T21:00:00Z',interpretation:{stocks:[{symbol:'O',assessment:'Price likely to rise.',priceBias:'bullish',horizon:'1w'},{symbol:'JEPI',assessment:'Dividend profile is unclear.'}] }},{day:'2026-11-24',at:'2026-11-24T21:00:00Z',interpretation:{stocks:[{symbol:'O',assessment:'Price likely to fall.',priceBias:'bearish',horizon:'1d'}]}}];
 const archive=historicalSheetArchive(reports);assert.equal(archive.find(x=>x.symbol==='O').sheets,2);
 const daily=[{symbol:'O',session_date:'2026-11-23',quote_at:'2026-11-23T20:00:00Z',price:50},{symbol:'O',session_date:'2026-11-24',quote_at:'2026-11-24T20:00:00Z',price:51},{symbol:'O',session_date:'2026-11-25',quote_at:'2026-11-25T20:00:00Z',price:49},{symbol:'O',session_date:'2026-11-26',quote_at:'2026-11-26T20:00:00Z',price:48}];
 const audit=historicalSheetAudit(reports,daily,Date.parse('2026-11-26T23:00:00Z'));
 assert.equal(audit.sheetsInArchive,2);assert.equal(audit.directionalCalls,2);assert.equal(audit.scored['1d'].directionalCalls,2);assert.equal(audit.scored['1d'].accuracy,1);
 const future=historicalSheetAudit(reports,daily,Date.parse('2026-11-24T19:00:00Z'));assert.equal(future.scored['1d'].directionalCalls,0);
});

test('research collector compresses the full saved sheet archive without changing the archive',async()=>{
 const calls=[];const collector=createResearchCollector({env:{FINNHUB_API_KEY:'test-only'},marketNewsDelayMs:0,request:async(url)=>{calls.push(String(url));if(String(url).includes('api.usaspending.gov'))return {ok:true,json:async()=>({results:[]})};if(String(url).includes('stock/profile2'))return {ok:true,json:async()=>({ticker:'O',name:'Realty Income',finnhubIndustry:'REIT',weburl:'https://www.realtyincome.com'})};return {ok:true,json:async()=>[]};}});
 const archive=[{symbol:'O',sheets:82,history:Array.from({length:82},(_,i)=>['2026-11-'+String(1+(i%28)).padStart(2,'0'),i%2?'bullish':'not_enough_evidence','1w','Historical sheet '+i])}];
 const report=await collector({feed:{stocks:[]},memory:{historicalSheetArchive:archive,reports:[],stockMemory:{},prospectiveForecasts:0,completedForecasts:0,trainingWindow:{},activeVersion:null,tradeResults:null},day:'2026-12-14',now:time,symbols:['O']});
 const item=report.evidence.find(x=>x.id==='O-archive');assert.equal(item.sheetCount,82);assert.equal(item.recentHistory.length,1);assert.equal(item.biasCounts.bullish,41);assert.equal(item.biasCounts.not_enough_evidence,41);assert.equal(archive[0].history.length,82);assert.equal(report.aiStatus,'unavailable');assert.equal(report.aiError,'AI provider key unavailable');assert.equal(calls.filter(url=>url.includes('finnhub.io')).length,2);assert.equal(calls.filter(url=>url.includes('api.usaspending.gov')).length,24);assert.equal(calls.filter(url=>url.includes('gdeltproject.org')).length,6);
});

test('AI research validates only the active rotation batch, not the full watch universe',async()=>{
 const symbols=Array.from({length:30},(_,i)=>'T'+i),now=time,slot=Math.floor(now/(3*60*60*1000)),start=(slot%2)*24,expected=symbols.slice(start,start+24);let allowed=[],aiPayload;
 const collector=createResearchCollector({env:{FINNHUB_API_KEY:'test-only',GROQ_API_KEY:'test-only'},marketNewsDelayMs:0,request:async(url,options={})=>{
  const u=String(url);
  if(u.includes('api.usaspending.gov'))return {ok:true,json:async()=>({results:[]})};
  if(u.includes('gdeltproject.org'))return {ok:true,json:async()=>({articles:[]})};
  if(u.includes('stock/profile2')){const symbol=new URL(u).searchParams.get('symbol');return {ok:true,json:async()=>({ticker:symbol,name:'Company '+symbol,finnhubIndustry:'Industrials',weburl:'https://example.com'})};}
  if(u.includes('company-news'))return {ok:true,json:async()=>[]};
  if(u.includes('api.groq.com')){const body=JSON.parse(options.body),payload=JSON.parse(body.messages[1].content);allowed=payload.allowedSymbols;aiPayload=payload;return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({summary:'Research covers the currently active rotation batch.',stocks:allowed.map(symbol=>({symbol,assessment:'Insufficient sourced evidence for a directional call.',priceBias:'not_enough_evidence',horizon:'unspecified',evidenceIds:[symbol+'-profile'],risks:[],unknowns:['Current price evidence was not supplied.']}))})},finish_reason:'stop'}]})};}
  throw new Error('Unexpected test URL');
 }});
 const report=await collector({feed:{stocks:[]},memory:{historicalSheetArchive:[],reports:[],stockMemory:{},prospectiveForecasts:0,completedForecasts:0,trainingWindow:{},activeVersion:null,tradeResults:null},day:'2026-11-24',now,symbols});
 assert.deepEqual(allowed,expected);assert.ok(JSON.stringify(aiPayload).length<10000);assert.ok(aiPayload.evidence.every(item=>!Object.hasOwn(item,'url')));assert.equal(report.aiStatus,'ready');assert.equal(report.interpretation.stocks.length,expected.length);assert.equal(report.researchCoverage.symbolCount,30);
});

test('AI research marks omitted instruments insufficient instead of discarding the full report',()=>{
 const evidence=[{id:'memory',type:'learning_memory'}];
 const report=validateResearchNote({summary:'Partial analysis.',stocks:[{symbol:'AAA',assessment:'No directional signal.',priceBias:'not_enough_evidence',horizon:'unspecified',evidenceIds:['memory'],risks:[],unknowns:[]}]},evidence,['AAA','BBB']);
 assert.equal(report.stocks.length,2);
 assert.equal(report.stocks[1].symbol,'BBB');
 assert.equal(report.stocks[1].priceBias,'not_enough_evidence');
 assert.match(report.stocks[1].assessment,/did not return a complete assessment/);
 assert.match(report.summary,/1 instrument/);
});

test('learning store verifies the original signature before adding defaults to older memory rows',async()=>{
 const secret='test-learning-ledger-secret-at-least-32-bytes';const data=emptyLab();delete data.timingObservations;delete data.timingStats;delete data.marketTiming;
 const version=1,integrity=createHmac('sha256',secret).update('learning-lab\n'+version+'\n'+canonical(data)).digest('hex');
 const store=createLearningStore(()=>({url:'https://example.supabase.co/rest/v1/stock_tracker_state',key:'test'}),{key:()=>secret,request:async()=>({ok:true,json:async()=>[{version,data:{...data,integrity}}]})});
 const row=await store.read();assert.deepEqual(row.data.timingObservations,[]);assert.equal(row.version,1);
});

test('timing evidence gates require enough scored samples and sessions but never unlock live orders alone',()=>{
 const observations=[];for(const frame of ['fast','weekly','monthly','exit']){const count=frame==='fast'?100:frame==='monthly'?60:50,sessions=frame==='fast'?20:frame==='weekly'?30:frame==='monthly'?60:20,horizon=frame==='fast'?'60m':frame==='weekly'?'5d':frame==='monthly'?'20d':'1d';for(let i=0;i<count;i++)observations.push({timeframe:frame,day:frame+'-'+(i%sessions),outcomes:{[horizon]:{}}});}
 const stats={fast:{horizons:{'60m':{winRate:.6,averageReturnPct:.4}}},weekly:{horizons:{'5d':{winRate:.6,averageReturnPct:1}}},monthly:{horizons:{'20d':{winRate:.58,averageReturnPct:2}}},exit:{horizons:{'1d':{winRate:.6,averageReturnPct:-.5}}}};
 const ready=timingReadiness(observations,stats);for(const frame of ['fast','weekly','monthly','exit']){assert.equal(ready[frame].evidenceReady,true);assert.equal(ready[frame].liveEligible,false);}
 const insufficient=timingReadiness(observations.slice(0,10),stats);assert.equal(insufficient.fast.evidenceReady,false);
});


test('government awards, prison and police projects, and auctions create direct or clearly labeled proxy price studies',()=>{
 const now=Date.parse('2026-12-15T18:00:00Z');
 const rows=buildOpportunitySignals([
  {id:'market-award-1',type:'government_award_signal',awardId:'AWARD-1',recipient:'CoreCivic, Inc.',description:'Correctional facility operations',obligationDate:'2026-12-10',agency:'Bureau of Prisons',url:'https://www.usaspending.gov/'},
  {id:'market-award-2',type:'government_award_signal',awardId:'AWARD-2',recipient:'Desert Build LLC',theme:'police station sheriff office law enforcement facility construction',description:'New public safety dispatch center',obligationDate:'2026-12-11',url:'https://www.usaspending.gov/'},
  {id:'market-auction-1',type:'government_auction_signal',saleNo:'SALE-1',lotNo:'3',itemName:'Government surplus heavy equipment tractor',description:'Public fleet equipment auction',startDate:'2026-12-12',url:'https://www.gsaauctions.gov/'}
 ],now);
 const direct=rows.find(x=>x.sourceId==='AWARD-1');assert.equal(direct.category,'corrections');assert.deepEqual(direct.links.map(x=>x.symbol),['CXW']);assert.equal(direct.links[0].linkType,'direct_recipient');
 const police=rows.find(x=>x.sourceId==='AWARD-2');assert.equal(police.category,'public_safety');assert.ok(police.links.length>=3);assert.ok(police.links.every(x=>x.linkType==='sector_proxy'));
 const auction=rows.find(x=>x.sourceId==='SALE-1-3');assert.equal(auction.category,'government_auction');assert.ok(auction.links.some(x=>x.symbol==='RBA'&&x.linkType==='sector_proxy'));
 assert.equal(new Set(rows.map(x=>x.id)).size,3);
});

test('recently modified government awards use their published update date and legal company recipient match',()=>{
 const now=Date.parse('2026-12-15T18:00:00Z');
 const rows=buildOpportunitySignals([{type:'government_award_signal',awardId:'47PM0525F0042',recipient:'HONEYWELL INTERNATIONAL INC.',description:'Battery energy storage system installation',obligationDate:'2025-01-17',asOf:'2026-08-18 17:07:10',url:'https://www.usaspending.gov/'}],now);
 assert.equal(rows.length,1);assert.equal(rows[0].sourceAt,'2026-08-18T17:07:10.000Z');assert.equal(rows[0].links[0].symbol,'HON');assert.equal(rows[0].links[0].linkType,'direct_recipient');
});
test('opportunity outcomes score later 1, 5 and 20 session closes without calling them profits',async()=>{
 const start=Date.parse('2026-12-15T00:00:00Z'),times=Array.from({length:22},(_,i)=>Math.floor((start+i*86400000)/1000));
 const event={id:'opportunity-test',sourceAt:new Date(start).toISOString(),links:[{symbol:'AXON',linkType:'sector_proxy',baseline:null,outcomes:{}}]};
 const result=await collectOpportunityOutcomeUpdates([event],async(path,params)=>{
  assert.equal(path,'stock/candle');assert.equal(params.symbol,'AXON');assert.equal(params.resolution,'D');
  return {s:'ok',t:times,c:times.map((_,i)=>100+i)};
 },Date.parse('2027-01-15T00:00:00Z'));
 assert.equal(result.checkedSymbols,1);assert.equal(result.updates.length,1);
 const outcomes=result.updates[0].outcomes;
 assert.ok(Math.abs(outcomes['1d'].returnPct-1)<1e-9);
 assert.ok(Math.abs(outcomes['5d'].returnPct-5)<1e-9);
 assert.ok(Math.abs(outcomes['20d'].returnPct-20)<1e-9);
 const summary=summarizeOpportunityLearning([{category:'public_safety',links:[{symbol:'AXON',linkType:'sector_proxy',outcomes}]}]);
 assert.equal(summary[0].horizons['20d'].observed,1);assert.equal(summary[0].horizons['20d'].positive,1);
});



test('Yahoo daily-price fallback records its source and later 1-day and 5-day event outcomes',async()=>{
 const now=Date.parse('2026-12-15T22:00:00Z'),start=Date.parse('2026-12-01T00:00:00Z');
 const t=Array.from({length:15},(_,i)=>Math.floor((start+i*86400000)/1000)),c=t.map((_,i)=>100+i);
 const events=[{id:'opportunity-HON',sourceAt:'2026-12-01T00:00:00.000Z',links:[{symbol:'HON',outcomes:{}}]}];
 const result=await collectOpportunityOutcomeUpdates(events,async()=>{throw Error('Finnhub HTTP 403');},now,{},async(symbol,from,to)=>({source:'Yahoo Finance',candle:{s:'ok',t,c}}));
 assert.equal(result.status[0].status,'available');assert.equal(result.status[0].source,'Yahoo Finance');assert.equal(result.updates[0].priceSource,'Yahoo Finance');assert.equal(result.updates[0].baseline.priceSource,'Yahoo Finance');assert.equal(result.updates[0].outcomes['1d'].priceSource,'Yahoo Finance');assert.equal(result.updates[0].outcomes['5d'].priceSource,'Yahoo Finance');assert.equal(result.updates[0].outcomes['20d'],undefined);
});
test('unavailable opportunity quote checks retry after five minutes and preserve the failure reason',async()=>{
 const now=Date.parse('2026-12-15T22:00:00Z');
 const events=[{id:'opportunity-AXON',sourceAt:'2026-12-10T00:00:00.000Z',links:[{symbol:'AXON',outcomes:{}}]},{id:'opportunity-CXW',sourceAt:'2026-12-10T00:00:00.000Z',links:[{symbol:'CXW',outcomes:{}}]}];
 const recent={AXON:{at:new Date(now-4*60000).toISOString(),status:'unavailable'},CXW:{at:new Date(now-5*60000).toISOString(),status:'available'}};
 let calls=0;
 const skipped=await collectOpportunityOutcomeUpdates(events,async()=>{calls++;throw Error('Finnhub HTTP 429');},now,recent);
 assert.equal(skipped.checkedSymbols,0);assert.equal(calls,0);
 const retried=await collectOpportunityOutcomeUpdates(events,async()=>{calls++;throw Error('Finnhub HTTP 429');},now+2*60000,recent);
 assert.equal(retried.checkedSymbols,1);assert.equal(calls,1);assert.equal(retried.status[0].symbol,'AXON');assert.equal(retried.status[0].errorMessage,'Finnhub HTTP 429');
});
test('AI receives compact ticker-specific opportunity outcome evidence without unrelated symbols',async()=>{
 const now=Date.parse('2026-12-15T22:00:00Z');let userPayload='';
 const outcomes={'1d':{status:'observed',returnPct:0.8,sessionDate:'2026-12-11'},'5d':{status:'observed',returnPct:1.4,sessionDate:'2026-12-15'},'20d':{status:'observed',returnPct:-2.1,sessionDate:'2026-12-15'}};
 const ledger=[
  {id:'opportunity-O',sourceType:'government_award_signal',category:'public_project',sourceAt:'2026-12-10T00:00:00.000Z',title:'Public contract award to Realty Income',links:[{symbol:'O',linkType:'direct_recipient',baseline:{sessionDate:'2026-12-10',price:55},outcomes}]},
  {id:'opportunity-CXW',sourceType:'government_award_signal',category:'corrections',sourceAt:'2026-12-10T00:00:00.000Z',title:'Correctional project sector context',links:[{symbol:'CXW',linkType:'sector_proxy',baseline:{sessionDate:'2026-12-10',price:25},outcomes}]}
 ];
 const collector=createResearchCollector({env:{FINNHUB_API_KEY:'test-only',GROQ_API_KEY:'test-only'},marketNewsDelayMs:0,request:async(url,opts)=>{
  const u=new URL(String(url));
  if(u.hostname==='api.groq.com'){
   userPayload=JSON.parse(opts.body).messages[1].content;
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({summary:'The system has completed 0 validated directional forecasts and has no validated predictive model.',stocks:[{symbol:'O',assessment:'Opportunity price history is mixed and not predictive.',priceBias:'not_enough_evidence',horizon:'unspecified',evidenceIds:['O-quote','memory','opportunity-outcome-summary-0'],risks:[],unknowns:['Event-price observations do not establish causation.']}]})}}]})};
  }
  if(u.hostname==='api.usaspending.gov')return {ok:true,json:async()=>({results:[]})};
  if(u.hostname==='api.gdeltproject.org')return {ok:true,json:async()=>({articles:[]})};
  if(u.hostname==='finnhub.io'&&u.pathname.endsWith('/stock/profile2'))return {ok:true,json:async()=>({ticker:'O',name:'Realty Income',finnhubIndustry:'REIT',exchange:'NYSE'})};
  if(u.hostname==='finnhub.io'&&u.pathname.endsWith('/company-news'))return {ok:true,json:async()=>[]};
  return {ok:true,json:async()=>({})};
 }});
 const report=await collector({feed:{stocks:[{symbol:'O',quote:55,quoteAt:new Date(now-60000).toISOString()}],alertLearning:[]},memory:{prospectiveForecasts:0,completedForecasts:0,trainingWindow:{},activeVersion:null,stockMemory:{},tradeResults:null,reports:[],historicalSheetArchive:[],opportunityLearningLedger:ledger},day:'2026-12-15',now,symbols:['O']});
 assert.equal(report.aiStatus,'ready');assert.ok(userPayload.length<12000);
 const payload=JSON.parse(userPayload);assert.ok(payload.evidence.some(x=>x.type==='opportunity_outcome_summary'&&x.symbol==='O'));assert.ok(payload.evidence.some(x=>x.type==='opportunity_outcome_example'&&x.links.some(link=>link.symbol==='O')));assert.ok(!payload.evidence.some(x=>x.symbol==='CXW'));assert.ok(!payload.evidence.some(x=>(x.links||[]).some(link=>link.symbol==='CXW')));
});


test('global project outcome evidence is stratified by category and link type and cannot predict one ticker alone',()=>{
 const global=summarizeOpportunityLearningGlobal([{id:'a',category:'corrections',links:[{symbol:'CXW',linkType:'direct_recipient',outcomes:{'1d':{status:'observed',returnPct:2}}},{symbol:'GEO',linkType:'sector_proxy',outcomes:{'1d':{status:'observed',returnPct:-1}}}]}],time);
 assert.equal(global.type,'opportunity_outcome_global_summary');assert.equal(global.summary.eventCount,1);assert.equal(global.summary.linkCount,2);assert.equal(global.summary.observations,2);assert.equal(global.summary.categories.length,2);
 const note={summary:'A broad public-project pattern was observed.',stocks:[{symbol:'AAA',assessment:'The global sample suggests a positive pattern.',priceBias:'bullish',horizon:'1w',evidenceIds:[global.id]}]};
 const checked=validateResearchNote(note,[global],['AAA']);assert.equal(checked.stocks[0].priceBias,'not_enough_evidence');assert.equal(checked.stocks[0].evidenceIds[0],global.id);assert.deepEqual(checked.stocks[0].risks,[]);assert.deepEqual(checked.stocks[0].unknowns,[]);
});
test('stored research reports preserve full evidence in a compressed archive while keeping price and opportunity rows readable',()=>{
 const evidence=[
  {id:'O-quote',symbol:'O',type:'price',price:55.25,asOf:'2026-12-15T22:00:00Z'},
  {id:'opportunity-link',type:'opportunity_event_link',category:'public_safety',links:[{symbol:'AXON',linkType:'sector_proxy'}]},
  {id:'opportunity-summary',type:'opportunity_outcome_summary',symbol:'AXON',horizons:{'1d':{observed:4}}},
  ...Array.from({length:50},(_,i)=>({id:'raw-'+i,type:'market_news_article',headline:'Long public project news evidence '.repeat(8),summary:'Evidence '.repeat(20)})),
  ...Array.from({length:20},(_,i)=>({id:'profile-'+i,symbol:'O',type:'company_profile',name:'Company profile '.repeat(10)}))
 ];
 const compact=compactStoredReport({day:'2026-12-15',evidence,opportunitySignals:[{id:'opportunity-link'}],opportunityOutcomeUpdates:[{eventId:'x'}]});
 assert.equal(compact.evidenceCompacted,true);assert.ok(compact.evidence.length<evidence.length);assert.ok(compact.evidence.some(x=>x.id==='O-quote'));assert.ok(compact.evidence.some(x=>x.id==='opportunity-link'));assert.equal(compact.opportunitySignals,undefined);assert.equal(compact.opportunityOutcomeUpdates,undefined);
 const restored=JSON.parse(gunzipSync(Buffer.from(compact.evidenceArchive.data,'base64')).toString('utf8'));
 assert.deepEqual(restored,evidence);
});
test('learning tick persists new opportunity events and later price outcomes in its existing signed state',async()=>{
 let clock=time;const db=store();
 const event={id:'opportunity-persist',sourceType:'government_award_signal',category:'corrections',sourceAt:new Date(time).toISOString(),title:'Prison project',links:[{symbol:'CXW',linkType:'sector_proxy',baseline:null,outcomes:{}}]};
 const lab=createLearningLab({store:db,feed:async()=>feed(clock),tradeStatus:async()=>({history:[],positions:{}}),now:()=>clock,id:()=> 'test-lease',research:async({memory})=>{
  assert.ok(Array.isArray(memory.opportunityLearningLedger));
  return {day:'2026-11-24',aiStatus:'ready',opportunitySignals:[event],opportunityOutcomeUpdates:[{eventId:event.id,symbol:'CXW',priceSource:'Yahoo Finance',baseline:{sessionDate:'2026-11-24',price:100,priceSource:'Yahoo Finance'},outcomes:{'1d':{status:'observed',sessionDate:'2026-11-25',price:101,returnPct:1,priceSource:'Yahoo Finance'}}}],evidence:[],interpretation:{stocks:[]}};
 }});
 const result=await lab.tick({refreshResearch:true});assert.equal(result.status,'learning_updated');assert.equal(result.reportStatus,'ready');
 const saved=db.peek().data.opportunityLearning[0];assert.equal(saved.id,event.id);assert.equal(saved.links[0].baseline.price,100);assert.equal(saved.links[0].outcomes['1d'].returnPct,1);assert.equal(saved.links[0].priceSource,'Yahoo Finance');
 const view=await lab.read();assert.equal(view.opportunityLearning.eventsTracked,1);assert.equal(view.opportunityLearning.observedOutcomes['1d'],1);
});
test('pushed hourly research alerts and their later outcomes become sourced AI learning evidence',()=>{
 const now=Date.parse('2026-12-15T18:00:00Z');
 const rows=marketAlertEvidence({alertLearning:[
  {id:826,symbol:'URI',createdAt:'2026-12-15T16:36:00Z',rule_version:1,metrics:{gain_percent:.997,max_pullback_percent:.364,up_fraction:.667,samples:13,quote_at:'2026-12-15T16:34:45Z',last_price:1030.51},outcomes:[
   {horizonMinutes:15,status:'observed',quoteAt:'2026-12-15T16:54:06Z',price:1038.09,returnPercent:.735558},
   {horizonMinutes:30,status:'observed',quoteAt:'2026-12-15T17:09:34Z',price:1036.81,returnPercent:.611348},
   {horizonMinutes:60,status:'observed',quoteAt:'2026-12-15T17:39:42Z',price:1032.37,returnPercent:.180493}
  ],feedback:'useful'},
  {id:827,symbol:'URI',createdAt:'2026-12-15T19:00:00Z',metrics:{},outcomes:[]},
  {id:828,symbol:'AAPL',createdAt:'2026-12-15T16:36:00Z',metrics:{},outcomes:[]}
 ],alertLearningSummary:{mode:'Bounded automatic rule learning',real_alerts:271,outcomes:[{horizon_minutes:60,observed:197}]}},['URI'],now);
 const uriSummary=rows.find(x=>x.id==='market-alert-summary-URI');
 assert.ok(uriSummary);assert.equal(uriSummary.alertCount,1);assert.equal(uriSummary.latestAlert.id,'826');assert.equal(uriSummary.latestAlert.signal.entryPrice,1030.51);assert.equal(uriSummary.latestAlert.outcomes.length,3);assert.equal(uriSummary.latestAlert.outcomes[2].returnPercent,.180493);assert.equal(uriSummary.latestAlert.feedback,'useful');assert.equal(uriSummary.horizons.find(x=>x.horizonMinutes===60).positive,1);
 assert.equal(rows.some(x=>x.id==='market-alert-summary-AAPL'),false);
 const note={summary:'URI alert outcomes were positive at all three measured horizons.',stocks:[{symbol:'URI',assessment:'The saved alert had positive observed quote changes at 15, 30 and 60 minutes.',priceBias:'not_enough_evidence',horizon:'unspecified',evidenceIds:['market-alert-summary-URI'],risks:[],unknowns:[]}]};
 assert.ok(validateResearchNote(note,rows,['URI']));
 const filtered=validateResearchNote({...note,stocks:[{...note.stocks[0],evidenceIds:['market-alert-summary-UNKNOWN']}]},rows,['URI']);assert.equal(filtered.stocks[0].priceBias,'not_enough_evidence');assert.equal(filtered.stocks[0].evidenceIds.length,0);
});

test('cross-ticker alert history is visible for pattern learning but cannot be cited as another stock prediction',()=>{
 const now=Date.parse('2026-12-15T18:00:00Z');
 const rows=marketAlertEvidence({alertLearning:[
  {id:826,symbol:'URI',createdAt:'2026-12-15T16:36:00Z',metrics:{last_price:1030.51},outcomes:[{horizonMinutes:60,status:'observed',returnPercent:.180493}]},
  {id:829,symbol:'CLBT',createdAt:'2026-12-15T16:36:00Z',metrics:{last_price:17.25},outcomes:[{horizonMinutes:60,status:'observed',returnPercent:-.4}]}
 ]},null,now);
 assert.equal(rows.filter(x=>x.type==='market_alert_symbol_summary').length,2);
 const note={summary:'URI alert was positive.',stocks:[{symbol:'URI',assessment:'URI had a positive measured one-hour outcome.',priceBias:'not_enough_evidence',horizon:'unspecified',evidenceIds:['market-alert-summary-URI'],risks:[],unknowns:[]}]};
 assert.ok(validateResearchNote(note,rows,['URI']));
 const filtered=validateResearchNote({...note,stocks:[{...note.stocks[0],evidenceIds:['market-alert-summary-CLBT']}]},rows,['URI']);assert.equal(filtered.stocks[0].priceBias,'not_enough_evidence');assert.equal(filtered.stocks[0].evidenceIds.length,0);assert.ok(filtered.stocks[0].sourceWarnings.includes('market-alert-summary-CLBT'));
});

test('all retained alert pages compact into complete per-symbol outcome summaries',()=>{
 const now=Date.parse('2026-12-15T18:00:00Z');
 const alertLearning=Array.from({length:218},(_,i)=>({id:1000+i,symbol:'T'+(i%20),createdAt:new Date(now-i*60000).toISOString(),metrics:{gain_percent:.2,max_pullback_percent:.1,up_fraction:.7,last_price:10+i/100},outcomes:[15,30,60].map(horizonMinutes=>({horizonMinutes,status:'observed',returnPercent:i%2?.1:-.1}))}));
 const rows=marketAlertEvidence({alertLearning},null,now);
 assert.equal(rows.filter(x=>x.type==='market_alert_outcome').length,0);
 assert.equal(rows.filter(x=>x.type==='market_alert_symbol_summary').length,6);
 assert.equal(rows.find(x=>x.id==='market-alert-summary-T0').alertCount,11);
 assert.ok(JSON.stringify(rows).length<8000);
});


test('research evidence expires after three hours while distilled learning remains',()=>{
 const state=emptyLab(),now=Date.parse('2026-12-18T12:00:00Z');
 state.reports=[{day:'2026-12-18',batchKey:'WMT,KR',symbols:['WMT','KR'],at:new Date(now-3*60*60*1000-1).toISOString(),aiStatus:'ready',
  summary:'Useful broad conclusion',interpretation:{summary:'Market lesson retained',stocks:[{symbol:'WMT',priceBias:'bullish',horizon:'5d',assessment:'Demand and margins improved.'},{symbol:'KR',priceBias:'neutral',assessment:'Stable outlook.'}]},
  evidence:[{type:'news_headline',headline:'temporary source'}],evidenceArchive:{encoding:'gzip-base64',data:'large-temporary-payload'},opportunitySignals:[{id:'temporary'}]}];
 state.researchAttempts=[{day:'2026-12-18',batchKey:'WMT,KR',at:new Date(now-1000).toISOString()}];
 state.models=[{version:1,kind:'symbol_momentum',introducedDay:'2026-12-01'}];state.activeVersion=1;
 const result=expireResearchEvidence(state,now);
 assert.equal(result.expiredReports,1);
 assert.equal(state.reports[0].evidence,undefined);
 assert.equal(state.reports[0].evidenceArchive,undefined);
 assert.equal(state.reports[0].opportunitySignals,undefined);
 assert.equal(state.reports[0].interpretation.stocks[0].assessment,'Demand and margins improved.');
 assert.equal(state.reports[0].interpretation.stocks.length,2);
 assert.equal(state.researchAttempts.length,1);
 assert.equal(state.models.length,1);
 assert.equal(state.activeVersion,1);
});
test('research evidence is retained until the full three-hour window expires',()=>{
 const state=emptyLab(),now=Date.now();
 state.reports=[{at:new Date(now-3*60*60*1000+1).toISOString(),aiStatus:'ready',evidence:[{type:'news_headline'}],evidenceArchive:{encoding:'gzip-base64',data:'keep'}}];
 const result=expireResearchEvidence(state,now);
 assert.equal(result.expiredReports,0);
 assert.equal(state.reports[0].evidence.length,1);
 assert.equal(state.reports[0].evidenceArchive.data,'keep');
});
