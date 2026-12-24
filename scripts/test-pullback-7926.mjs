// Synthetic, offline. Exercise real snapshots, costs, triggers, quote gates and publication.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=f=>readFileSync(new URL('../web/'+f,import.meta.url),'utf8');
const src=read('app.js'),labSource=read('pullback.js');
const base=Date.UTC(2026,10,10,12,1);let now=base;
const window={addEventListener(){}},document={hidden:false,addEventListener(){},getElementById(){return {dataset:{},style:{},addEventListener(){},classList:{toggle(){}}}}};
const ctx=vm.createContext({window,document,console,navigator:{onLine:true},URL,Headers,TextEncoder,AbortController,setTimeout,clearTimeout,
 Date:class extends Date{static now(){return now}},localStorage:{getItem:()=>null,setItem(){}}});
vm.runInContext(read('signal39.js'),ctx);
vm.runInContext(labSource,ctx);
vm.runInContext(src.slice(0,src.indexOf("if(document.readyState==='loading')"))+`\nwindow.run=code=>eval(code);})();`,ctx);
const run=window.run;
run(`marketHealthy=true; scheduleWsSync=scheduleRender=()=>{};
 Object.assign(prefs,{capital:1000,riskPct:.005,minRR:2,minQuality:80,minVolume:10000,costAssumptionsConfirmed:true,feeRate:.001,slippageRate:.0005,maxSpread:.0036});
 window.sent=[];notifyEntryOpportunity=o=>window.sent.push(o.coin.nobitexSymbol);
 window.p=prefs;window.risk=computeRisk;
 window.fixture=(ask,bid,cap)=>{
  const coin={id:'b',symbol:'BTC',nobitexSymbol:'BTCUSDT',volume:50000,bestAsk:ask,bestBid:bid,price:ask,quoteAt:Date.now(),priceAt:Date.now()};
  const tfMap={};
  for(const k of ['5m','15m','1h','4h']){
   const ms=TIMEFRAMES[k].seconds*1000, end=Math.floor(Date.now()/ms)*ms;
   const candles=Array.from({length:120},(_,i)=>({t:end+(i-120)*ms,o:99.7,h:k==='4h'?cap:100,l:99.5,c:99.9,v:100}));
   if(k==='5m')Object.assign(candles.at(-1),{h:100.6,c:100.5,v:200});
   tfMap[k]={candles,source:'Nobitex',lastTime:candles.at(-1).t,fetchedAt:Date.now(),ready:true,trendScore:82,reversalScore:64,metrics:{atr:.5,ema9:99.7,ema20:99.6,rsi:58,adx:28,plusDI:30,minusDI:10,lastClose:candles.at(-1).c,cloudTop:99}};
  }
  return [coin,{tfMap,updatedAt:Date.now()}];
 };
 window.get=(a,b,c)=>computeEntryOpportunity(...window.fixture(a,b,c));
 window.publish=(a,b,c)=>publishOpportunity(...window.fixture(a,b,c),true);`);
const p=window.p,api=window.NobitexPullback,store=new Map();
const storage={read:k=>store.get(k),write:(k,v)=>store.set(k,v),now:()=>now};
const fresh=()=>api.create({...storage,read:()=>null},window.risk);
const quote=(ask=100.65,bid=ask*.999,cap=103.2)=>window.get(ask,bid,cap);
const feed=(lab,op)=>lab.observe(op,p,now,true);
const row=lab=>lab.report().rows.at(-1);
const initial=quote();
assert.ok(initial.triggerContextReady&&initial.trigger5Ready&&initial.technicalTriggerReady,JSON.stringify(initial.reasons));
assert.equal(initial.executionEligible,false);assert.ok(initial.rrNet<2);
const lab=fresh(),before=JSON.stringify(initial);feed(lab,initial);feed(lab,initial);
assert.equal(JSON.stringify(initial),before);assert.equal(lab.report().total,1);assert.equal(row(lab).checks,1);
const plan=row(lab).plan;assert.ok(plan&&plan.price>=initial.entryLow&&plan.price<initial.coin.bestAsk&&plan.rr>=2,JSON.stringify(row(lab)));
const repriced=quote(plan.price);assert.ok(Math.abs(repriced.rrNet-plan.rr)<1e-8);assert.ok(quote(plan.price+.001).rrNet<2);
for(const change of [o=>o.triggerFresh5=false,o=>o.triggerFresh15=false,o=>o.coin.volume=1,o=>o.coin.quoteAt--,o=>o.analysis.snapshotMeta.lagBars1h=1,
 o=>o.analysis.snapshotMeta.settings.minRR=1,o=>o.analysis.risk.snapshotId='other',o=>o.analysis.risk.netRisk=0,o=>o.analysis.risk.spread=0,
 o=>o.analysis.risk.integrity.valid=false,o=>o.analysis.tfMap['5m'].source='Wallex',o=>o.analysis.tfMap['4h'].source='OMPFinex',o=>o.analysis.tfMap['1h'].validation={duplicates:1},
 o=>o.analysis.tfMap['5m'].candles.at(-1).t=now,o=>o.analysis.tfMap['15m'].networkError='offline',o=>o.analysis.backtestMode=true]){
 const x=fresh(),op=quote();change(op);feed(x,op);assert.equal(x.report().total,0,String(change));
}
const missing=fresh();feed(missing,quote(100.65,100.55,100.6));assert.equal(row(missing).state,'noTarget');assert.equal(missing.report().active,0);
const consumed=quote(100.65,100.55,101),net=fresh();
assert.ok(consumed.analysis.risk.takeProfit>100.65&&consumed.analysis.risk.netReward<=0);
feed(net,consumed);assert.equal(row(net).state,'noTarget');assert.equal(row(net).plan,null);assert.ok(row(net).targetReason);assert.equal(net.report().active,0);
const bad=fresh();consumed.analysis.risk.spread=0;feed(bad,consumed);assert.equal(bad.report().total,0);
const outside=fresh();feed(outside,quote(100.65,100.55,101.25));assert.equal(row(outside).state,'outside');assert.equal(row(outside).plan,null);
const wide=fresh();feed(wide,quote(100.65,100.15));assert.equal(row(wide).state,'spread');assert.equal(row(wide).plan,null);
now+=1000;feed(wide,quote());assert.equal(row(wide).state,'watch');assert.ok(row(wide).plan);
const touch=fresh();feed(touch,quote());now+=1000;feed(touch,quote(100,99.55));assert.equal(touch.report().touched,1);assert.equal(touch.report().economicallyReady,0);assert.equal(touch.report().confirmedByScanner,0);
const repeat=fresh();feed(repeat,quote());feed(repeat,quote(99));
assert.equal(row(repeat).checks,1);assert.equal(row(repeat).state,'watch');assert.equal(row(repeat).outcome,'watching');
now+=1000;feed(repeat,quote(99));assert.equal(row(repeat).state,'stopped');assert.equal(row(repeat).outcome,'stop');
assert.equal(repeat.report().performance.stop,1);assert.ok(repeat.report().performance.meanNetPct<0);
const win=fresh();feed(win,quote());const start=row(win);now+=1000;
const later=quote(104);feed(win,later);const won=row(win);
assert.equal(won.outcome,'target');assert.equal(won.initialTarget,start.initialTarget);assert.equal(won.exitBid,later.coin.bestBid);
const expectedNet=100*(later.coin.bestBid*(1-start.sellFee)*(1-start.slip)/(start.initialAsk/(1-start.fee)*(1+start.slip))-1);
assert.ok(Math.abs(win.report().performance.meanNetPct-expectedNet)<1e-9);
const json=JSON.parse(JSON.stringify(win.report()));assert.equal(json.byStrategy[start.strategy].target,1);assert.equal(json.byCause[start.cause].target,1);
assert.equal(json.byPattern.breakout.target,1);assert.equal(Object.keys(json.byPattern).length,6);
assert.ok(start.readiness.percent<100&&start.readiness.wait.some(x=>x.includes('R/R')));assert.equal(start.readiness.parts.rr,0);
for(const corrupt of [o=>o.analysis.tfMap['5m'].candles.splice(-3,1),o=>o.analysis.tfMap['1h'].validation={duplicates:1},o=>o.analysis.tfMap['15m'].source='Wallex',()=>now+=16000]){
 const gap=fresh();feed(gap,quote());now+=1000;const end=quote(104);corrupt(end);feed(gap,end);
 assert.equal(row(gap).outcome,'gap');assert.equal(gap.report().performance.closed,0);assert.equal(gap.report().performance.meanNetPct,null);
}
assert.equal(missing.report().performance.closed,0);assert.equal(net.report().performance.meanNetPct,null);
for(const [state,act] of [['expired',x=>x.sweep(now+900000,true,p)],['stale',x=>x.sweep(now+15001,true,p)],['policy',x=>x.sweep(now,true,{...p,minRR:1.9})],['invalid',x=>feed(x,quote(99.65))],['changed',x=>feed(x,{...quote(),setup:'different'})]]){
 const x=fresh();feed(x,quote());now+=1000;act(x);assert.equal(row(x).state,state);assert.equal(x.report().active,0);
}
const rr=fresh();feed(rr,quote());feed(rr,quote(100));
assert.deepEqual(Array.from(rr.report().rrComparisons,m=>m.entered),[0,0,0,0]);
now+=1000;const entry=quote(100);feed(rr,entry);
assert.deepEqual(Array.from(rr.report().rrComparisons,m=>m.entered),[2.5,2,1.75,1.5].map(k=>Number(entry.rrNet>=k)));
assert.ok(rr.report().rrComparisons.at(-1).entered);
const frozen=JSON.stringify(rr.report());now+=1000;
assert.equal(JSON.stringify(rr.report()),frozen,'reading does not advance quotes or finish models');
feed(rr,quote(104));
for(const m of rr.report().rrComparisons)if(m.entered){assert.equal(m.target,1);assert.equal(m.closed,1);assert.ok(m.meanNetPct>0);}
assert.equal(window.sent.length,0);
lab.flush();const restored=api.create(storage,window.risk);assert.equal(row(restored).state,'interrupted');assert.equal(restored.report().active,0);
// Hook the observer to the actual publication function, without a notification backend.
window.lab=fresh();run('pullbackLab=window.lab');const publish=a=>window.publish(a,a*.999,103.2);
assert.equal(publish(100.65).triggerReady,false);assert.equal(window.lab.report().active,1);
now+=1000;assert.equal(publish(100).triggerReady,false);assert.equal(row(window.lab).state,'review');
now+=5999;assert.equal(publish(100).triggerReady,false);assert.equal(window.sent.length,0);assert.equal(window.lab.report().confirmedByScanner,0);
now++;assert.equal(publish(100).triggerReady,true);publish(100);assert.equal(window.sent.length,1);assert.equal(window.lab.report().confirmedByScanner,1);assert.equal(window.lab.report().active,0);
assert.doesNotMatch(labSource,/\b(?:fetch|publishOpportunity|notifyEntryOpportunity|placeOrder|Notification)\s*\(/);
console.log('7.9.30: offline scanner -> observer passed: structural repricing, source/freshness, rejected/invalidated setups, spread recovery, touch without permit, restart, duplicate suppression and two-quote authorization.');
