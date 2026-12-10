import test from 'node:test';
import assert from 'node:assert/strict';
import {tradingDiagnostics} from './trading-diagnostics.js';
import {emptyEngine} from './trading-engine.js';
const now=Date.parse('2026-12-10T16:30:00Z');
const state=()=>({...emptyEngine(),mode:'active',spentCents:'200',cashCents:'0',lastTick:new Date(now).toISOString(),unsettled:[{orderId:'fiction',cents:'198'}],positions:{'O-USD':{quantity:'0.01692',costCents:'100'}}});
test('exhausted cap and unverified settlement are separate blockers; report never mutates the ledger',()=>{
 const s=state(),before=structuredClone(s),d=tradingDiagnostics(s,now);
 assert.equal(d.buyingBlocked,true);assert.equal(d.remainingBuyingCents,'0');assert.equal(d.buyBlockers.length,3);assert.match(d.buyBlockers.join(' '),/Sales do not reset/);assert.match(d.exitMessage,/5%/);assert.deepEqual(s,before);
});
test('verified cash alone cannot unlock an exhausted cap',()=>{
 const s=state();s.cashCents='200';s.unsettled=[];assert.equal(tradingDiagnostics(s,now).buyingBlocked,true);
});
test('an available allowance is not an execution promise; pause, uncertain orders and stale workers are visible',()=>{
 const s=state();s.spentCents='0';s.cashCents='200';s.unsettled=[];assert.equal(tradingDiagnostics(s,now).buyingBlocked,false);
 for(const change of [{mode:'paused'},{pending:{phase:'unknown'}},{buyPaused:true},{lastTick:'invalid'}])assert.equal(tradingDiagnostics({...s,...change},now).buyingBlocked,true);
 assert.match(tradingDiagnostics({...s,mode:'paused'},now).exitMessage,/exits are not active/);
});
test('session closure and held positions are reported without importing external holdings',()=>{
 const s=state();const d=tradingDiagnostics(s,Date.parse('2026-12-12T16:30:00Z'));assert.match(d.buyBlockers.join(' '),/window is closed/);assert.deepEqual(d.managedProducts,['O-USD']);
});
