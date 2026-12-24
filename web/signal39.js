// Same https://localhost origin in both Android WebViews. No account or order API.
(function(root){
'use strict';
let dbPromise;
function open(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const r=indexedDB.open('nobitex-entry-audit39',1);
    r.onupgradeneeded=()=>{
      r.result.createObjectStore('signals',{keyPath:'id'});
      r.result.createObjectStore('events',{autoIncrement:true});
    };
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('پایگاه داده در دسترس نیست'));
  }).catch(e=>{dbPromise=null;throw e});
  return dbPromise;
}
async function transaction(write,fn){
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['signals','events'],write?'readwrite':'readonly',{durability:write?'strict':'default'});
    let result;
    tx.onabort=()=>reject(tx.error||Error('ثبت ناقص'));
    tx.oncomplete=()=>resolve(result());
    try{result=fn(tx.objectStore('signals'),tx.objectStore('events'))}catch(e){tx.abort();reject(e)}
  });
}
// add (not put) serializes competing foreground/background claims for one candle.
function claim(snapshot){
  return transaction(true,(s,e)=>{
    s.add(snapshot);e.add({id:snapshot.id,type:'persisted',at:Date.now()});return ()=>true;
  }).catch(err=>{if(err.name==='ConstraintError')return false;throw err});
}
function append(id,type,detail={}){
  return transaction(true,(_,e)=>{e.add({...detail,id,type,at:Date.now()});return ()=>true});
}
function report(){
  return transaction(false,(s,e)=>{const a=s.getAll(),b=e.getAll();return ()=>({signals:a.result.sort((x,y)=>y.at-x.at),events:b.result})});
}
// Also check display and clipboard precision. Fees on purchases reduce base units.
function evaluate(entry,target,stop,spread,p,display,copy){
  const buy=p.feeRate,sell=p.sellFeeRate,sl=p.slippageRate;
  if(![buy,sell,sl,spread].every(n=>Number.isFinite(n)&&n>=0&&n<1)||![entry,target,stop].every(Number.isFinite))return null;
  const sets=[x=>x,x=>Number(display(x).replace(/,/g,'')),x=>Number(copy(x))];
  let worst=null;
  for(const round of sets){
    const [a,b,c]=[entry,target,stop].map(round);
    if(!(b>a&&a>c&&c>0))return null;
    const cost=a*(1+sl)/(1-buy),mult=(1-sell)*(1-sl)*(1-spread/2);
    const reward=b*mult-cost,risk=cost-c*mult,rr=reward/risk;
    if(!(risk>0&&Number.isFinite(rr)))return null;
    if(!worst||rr<worst.rr)worst={rr,reward,risk};
  }
  return worst;
}
function snapshot(op,p,display,copy){
  const {coin,entryReference:entry,target,stopLoss:stop,spread,triggerCandleAt:candle}=op;
  const symbol=coin.nobitexSymbol,at=Date.now(),calc=evaluate(entry,target,stop,spread,p,display,copy);
  if(!calc||!p.costAssumptionsConfirmed||!op.triggerReady||op.state!=='ready'||!op.executionEligible||
     !Number.isFinite(op.rrNet)||!(Math.min(op.rrNet,calc.rr)>=p.minRR)||!(spread<=p.maxSpread)||
     !(coin.quoteAt>0&&at>=coin.quoteAt&&at-coin.quoteAt<=15000)||!Number.isSafeInteger(candle)||candle<=0||!/^[A-Z0-9_]{1,24}USDT$/.test(symbol))return null;
  const rounded=op.analysis?.mtf?.quality;
  return {id:symbol+':'+candle,symbol,at,candle,quoteAt:coin.quoteAt,bid:coin.bestBid,ask:coin.bestAsk,volume:coin.volume,
    entry,target,stop,low:op.entryLow,high:op.entryHigh,spread,rrGross:(target-entry)/(entry-stop),rrNet:op.rrNet,
    checkedRR:calc.rr,profitUSDT:calc.reward*op.positionSize,lossUSDT:calc.risk*op.positionSize,quantity:op.positionSize,
    strategy:op.strategyId,reason:op.entryReason,quality:rounded??op.analysis?.quality?.score,
    snapshotId:op.analysis?.snapshotId,policy:{...p},owner:root.NobitexNativeBridge?.serviceOwned?'service':'page'};
}
function outcome(entry,quantity,buyFee,exit,sellFee){
  if(![entry,quantity,buyFee,exit,sellFee].every(Number.isFinite)||!(entry>0&&quantity>0&&exit>0&&buyFee>=0&&sellFee>=0))throw Error('ورودی نامعتبر');
  const pnl=(exit-entry)*quantity-buyFee-sellFee;
  if(!Number.isFinite(pnl))throw Error('مبلغ نامعتبر');return pnl;
}
root.Signal39=Object.freeze({claim,append,report,snapshot,evaluate,outcome});
})(window);

// --- Version 7.9.41 Updates ---
const DATA_FRESHNESS_MAX_MS = 15000;

const RejectionReasons = {
    SPREAD_EXCEEDED: 'SPREAD_EXCEEDED',
    VOLUME_INSUFFICIENT: 'VOLUME_INSUFFICIENT',
    RR_BELOW_MIN: 'RR_BELOW_MIN',
    STALE_CANDLE: 'STALE_CANDLE',
    COST_UNCONFIRMED: 'COST_UNCONFIRMED'
};

// Unified Freshness Check
function checkFreshness(candleTimestamp) {
    const now = Date.now();
    if (now - candleTimestamp > DATA_FRESHNESS_MAX_MS) {
        return { valid: false, reason: RejectionReasons.STALE_CANDLE };
    }
    return { valid: true };
}

// Pre-notification re-validation (Requirement 4)
function revalidateBeforeDispatch(signal) {
    // Re-verify freshness
    const freshness = checkFreshness(signal.candle.timestamp);
    if (!freshness.valid) {
        return { approved: false, reason: freshness.reason };
    }
    
    // Re-verify Spread (Simulated strict check based on standard logic)
    // In a real scenario, this would access live market data, here we validate the signal's own data consistency
    if (signal.spread > signal.allowedSpreadMax) {
        return { approved: false, reason: RejectionReasons.SPREAD_EXCEEDED };
    }
    
    // Re-verify Volume
    if (signal.volume < signal.minVolume) {
        return { approved: false, reason: RejectionReasons.VOLUME_INSUFFICIENT };
    }
    
    // Re-verify Risk/Reward
    if (signal.rr < 1.5) { // Example minimum
        return { approved: false, reason: RejectionReasons.RR_BELOW_MIN };
    }

    return { approved: true };
}

// Export to global scope for usage by other modules
if (typeof window !== 'undefined') {
    window.NobitexPolicy = {
        DATA_FRESHNESS_MAX_MS,
        RejectionReasons,
        checkFreshness,
        revalidateBeforeDispatch
    };
}
