// Account verification only. No order, transfer, configuration or cancellation API.
const HOSTS = Object.freeze({paper:'https://paper-api.alpaca.markets',live:'https://api.alpaca.markets'});
const decimal = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? value : null;
export function createAlpacaReader({env=process.env,fetcher=fetch,now=()=>new Date()}={}) {
 return async function read(mode='paper') {
  if(!Object.hasOwn(HOSTS,mode))throw Object.assign(Error('Choose paper or live'),{status:400});
  const prefix='ALPACA_'+mode.toUpperCase();
  const key=env[prefix+'_KEY_ID']?.trim(),secret=env[prefix+'_SECRET_KEY']?.trim();
  const base={broker:'Alpaca',mode,checkedAt:now().toISOString(),connected:false,automaticTrading:false,ordersEnabled:false,transfersEnabled:false};
  if(!key||!secret)return {...base,status:'credentials_missing',message:'Save both '+prefix+'_KEY_ID and '+prefix+'_SECRET_KEY privately in Render Environment. This account checker cannot trade.'};
  try {
   const response=await fetcher(HOSTS[mode]+'/v2/account',{method:'GET',headers:{'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret},redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok)return {...base,status:response.status===401||response.status===403?'credentials_rejected':'broker_unavailable',message:'Alpaca account verification failed. Check the matching '+mode+' credentials. No order was submitted.'};
   const account=await response.json();
   if(!account||typeof account!=='object'||Array.isArray(account)||typeof account.id!=='string'||!account.id||typeof account.status!=='string'||!['cash','buying_power','equity'].every(k=>decimal(account[k])!==null)||typeof account.trading_blocked!=='boolean'||typeof account.account_blocked!=='boolean')throw Error('Invalid account response');
   const expected=env[prefix+'_ACCOUNT_ID']?.trim();
   if(expected&&account.id!==expected)return {...base,status:'account_mismatch',message:'The credential account does not match the configured account. Connection remains unverified.'};
   return {...base,connected:true,status:'account_verified',account:{status:account.status,currency:typeof account.currency==='string'?account.currency:null,cash:account.cash,buyingPower:account.buying_power,equity:account.equity,tradingBlocked:account.trading_blocked,accountBlocked:account.account_blocked},message:(mode==='paper'?'SIMULATED account. No real money. ':'LIVE brokerage account. ')+(Number(account.cash)<=0?'No positive cash balance. ':'')+'Account read verified only. Alpaca automatic trading is not implemented or enabled; Coinbase trading controls are separate.'};
  } catch {
   // Never return provider bodies, thrown errors, headers, keys or account identity.
   return {...base,status:'verification_unavailable',message:'Alpaca account could not be verified. No order was submitted. Check credentials and try again.'};
  }
 };
}
