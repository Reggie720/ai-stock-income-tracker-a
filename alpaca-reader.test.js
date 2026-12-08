import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';
import {createAlpacaReader} from './alpaca-reader.js';
const env={ALPACA_PAPER_KEY_ID:'paper-key-fiction',ALPACA_PAPER_SECRET_KEY:'paper-secret-fiction',ALPACA_LIVE_KEY_ID:'live-key-fiction',ALPACA_LIVE_SECRET_KEY:'live-secret-fiction'};
const account={id:'fictional-account',status:'ACTIVE',cash:'0',equity:'0.00',buying_power:'0',currency:'USD',trading_blocked:false,account_blocked:false,account_number:'PRIVATE',name:'PRIVATE',secret:'PRIVATE'};
test('missing credentials cause no request; invalid mode cannot select another host',async()=>{
 let called=false;const read=createAlpacaReader({env:{},fetcher:async()=>{called=true;}});
 assert.equal((await read()).status,'credentials_missing');
 await assert.rejects(read('https://attacker.invalid'),/Choose paper or live/);
 assert.equal(called,false);
});
test('paper/live keys are isolated with fixed hosts and GET only; identity is stripped',async()=>{
 for(const mode of ['paper','live']){
  let calls=0;
  const read=createAlpacaReader({env,fetcher:async(url,opts)=>{
   calls++;assert.equal(url,(mode==='paper'?'https://paper-api.alpaca.markets':'https://api.alpaca.markets')+'/v2/account');
   assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.body,undefined);
   assert.equal(opts.headers['APCA-API-KEY-ID'],env['ALPACA_'+mode.toUpperCase()+'_KEY_ID']);
   return {ok:true,json:async()=>account};
  }});
  const result=await read(mode);assert.equal(calls,1);assert.equal(result.connected,true);assert.equal(result.ordersEnabled,false);assert.equal(result.automaticTrading,false);assert.equal(result.account.cash,'0');
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));assert.ok(!JSON.stringify(result).includes('fiction'));
 }
});
test('expected account mismatch remains unverified',async()=>{
 const read=createAlpacaReader({env:{...env,ALPACA_LIVE_ACCOUNT_ID:'different'},fetcher:async()=>({ok:true,json:async()=>account})});
 assert.equal((await read('live')).status,'account_mismatch');
});
test('partial credentials never fall back across environments',async()=>{
 const read=createAlpacaReader({env:{ALPACA_LIVE_KEY_ID:'present',ALPACA_PAPER_SECRET_KEY:'present'},fetcher:async()=>{throw Error('must not fetch');}});
 assert.equal((await read('live')).status,'credentials_missing');
});
test('provider failures and exceptions cannot leak secrets or trigger a retry',async()=>{
 for(const response of [401,403,429,500,'throw','json']){
  let calls=0;const read=createAlpacaReader({env,fetcher:async()=>{calls++;if(response==='throw')throw Error(env.ALPACA_LIVE_SECRET_KEY);return {ok:response==='json',status:response,json:async()=>{throw Error(env.ALPACA_LIVE_SECRET_KEY);}};}});
  const result=await read('live');assert.equal(result.connected,false);assert.equal(calls,1);assert.ok(!JSON.stringify(result).includes('fiction'));assert.equal(result.ordersEnabled,false);
 }
});
test('incomplete or malformed account payloads cannot claim verification',async()=>{
 for(const bad of [{},null,[],{...account,cash:'NaN'},{...account,buying_power:null},{...account,trading_blocked:undefined}]){
  const result=await createAlpacaReader({env,fetcher:async()=>({ok:true,json:async()=>bad})})();assert.equal(result.connected,false);
 }
});
test('broker restrictions are visible and never enable automatic trading',async()=>{
 const result=await createAlpacaReader({env,fetcher:async()=>({ok:true,json:async()=>({...account,trading_blocked:true,account_blocked:true})})})();
 assert.equal(result.account.tradingBlocked,true);assert.equal(result.account.accountBlocked,true);assert.equal(result.ordersEnabled,false);
});
test('status endpoint requires tracker login and no order endpoint is introduced',async t=>{
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,HOST:'127.0.0.1',PORT:String(port),TRACKER_PASSWORD:'fictional-password-123',TRACKER_SESSION_SECRET:'fictional-session-secret-at-least-32-chars'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(child.exitCode===null){child.kill();await once(child,'exit');}});
 // Inspect route placement too, without needing a real broker or credentials.
 const source=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
 assert.ok(source.indexOf("url.pathname==='/api/alpaca/status'")>source.indexOf('if(!active)'));
 assert.ok(!source.includes("url.pathname==='/api/alpaca/orders'"));
 // Wait until startup; no remote calls are used for these requests.
 const output=await new Promise((resolve,reject)=>{child.stdout.once('data',b=>resolve(String(b)));child.once('exit',code=>reject(Error('Server exited '+code)));child.once('error',reject);});
 assert.match(output,/AI Stock Income running/);
 const base='http://127.0.0.1:'+port;
 assert.equal((await fetch(base+'/api/alpaca/status?mode=live')).status,401);
 const login=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'fictional-password-123'})});
 assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const result=await fetch(base+'/api/alpaca/status?mode=live',{headers:{cookie}});assert.equal(result.status,200);assert.equal((await result.json()).status,'credentials_missing');
 assert.equal((await fetch(base+'/api/alpaca/status?mode=invalid',{headers:{cookie}})).status,400);
 assert.equal((await fetch(base+'/api/alpaca/orders',{method:'POST',headers:{cookie}})).status,404);
});
