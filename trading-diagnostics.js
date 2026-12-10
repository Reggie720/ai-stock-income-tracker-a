import {buyingCapCents,session} from './trading-engine.js';
// Reporting only. Never authorize, reserve, settle, reset or submit an order.
export function tradingDiagnostics(state,now=Date.now()) {
 const cap=buyingCapCents(state),remaining=cap-BigInt(state.spentCents),blockers=[];
 if(state.mode!=='active')blockers.push('Trading is off or paused.');
 if(state.pending)blockers.push('An order is unresolved; no replacement order is allowed.');
 if(state.buyPaused)blockers.push('The loss limit has stopped new buys.');
 if(remaining<100n)blockers.push('The cumulative buying allowance is exhausted. Sales do not reset it; another pattern alert cannot unlock a buy.');
 if(BigInt(state.cashCents)<100n)blockers.push('The bot ledger has less than $1 of verified cash. Brokerage cash and bot cash are separate records.');
 if(state.unsettled?.length)blockers.push('Earlier sale proceeds still await settlement verification. Verify the listed sales in Coinbase before confirming them in this tracker. Settlement alone does not increase the buying cap.');
 if(!session(now).open)blockers.push('The approved trading window is closed.');
 const tick=Date.parse(state.lastTick),age=now-tick;
 if(!Number.isFinite(tick)||age<0||age>600000)blockers.push('No recent worker check is verified.');
 return {buyingBlocked:blockers.length>0,buyBlockers:blockers,remainingBuyingCents:String(remaining),managedProducts:Object.keys(state.positions||{}),exitMessage:state.mode==='active'?'Existing sampled 5% exit rules remain configured for bot-owned positions, subject to fresh quotes, the approved session and broker acceptance. Other holdings are outside this bot ledger.':'Trading is paused; automatic exits are not active.',limits:'No trade or budget change was made by this status check. An unblocked status does not guarantee an eligible signal or an order.'};
}
