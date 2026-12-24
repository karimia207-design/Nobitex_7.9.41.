import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../web/review.js';
const R=globalThis.NobitexReview,step=300000,day=288*step,t=Date.UTC(2026,10,1);
const coin={nobitexSymbol:'BTCUSDT',symbol:'BTC',id:'btc',quoteAt:t};
const op={coin,state:'ready',executionEligible:true,triggerReady:true,technicalTriggerReady:true,triggerCandleAt:t-step,entryReference:100,stopLoss:95,target:110,spread:.002,opportunityScore:91,strategy:'trend',entryReason:'why',candidateCount:2};
const costs={feeRate:.001,slippageRate:.002,costAssumptionsConfirmed:true};
const bar=(i,patch={})=>({t:t+i*step,o:100,c:101,h:102,l:98,v:1,...patch});
const win=bar(1,{h:120}),stop=bar(1,{l:93}),both=bar(1,{l:90,h:120});
const rec=R.create(op,costs,t),run=(bars,now=t+day,r=rec)=>R.evaluate(r,bars,now),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
for(const invalid of [{state:'wait'},{triggerReady:false},{executionEligible:false},{target:90},{spread:NaN},{triggerCandleAt:0}])assert.equal(R.create({...op,...invalid},costs,t),null);
for(const bad of [null,{}, {...costs,feeRate:null},{...costs,costAssumptionsConfirmed:false}])assert.equal(R.create(op,bad,t),null);
assert.equal(rec.score,91);assert.equal(rec.reasonAtEntry,'why');assert.equal(rec.confirmations,2);
const w=run([win,bar(0)]),s=run([bar(0),stop]);assert.equal(w.status,'target');assert.equal(w.elapsedToCloseMs,2*step);near(w.mfe,10);near(w.mae,-2);near(w.net,100*(110*.999*.998*.999/(100*1.002/.999)-1));
assert.equal(s.status,'stop');near(s.mae,-5);near(s.mfe,2);assert.ok(s.net < -5);assert.equal(run([bar(0),{...stop,o:94}]).exit,94);
const amb=run([bar(0),both]);assert.equal(amb.status,'ambiguous');assert.equal(amb.net,null);
assert.equal(run([bar(0,{h:110})],t+day,R.create(op,costs,t+1)).status,'ambiguous');
const open=run([bar(0),win],t+2*step-1);assert.equal(open.status,'open');assert.equal(open.checked,1);
for(const bars of [[win],[bar(0),win,win],[bar(0),{...win,c:121}],[bar(0),{...win,h:null}]])assert.equal(run(bars).status,'gap');
const partial=run([bar(0),bar(2,{h:115})]);assert.equal(partial.status,'gap');assert.equal(run([stop],t+2*step,partial).status,'stop');
const series=Array.from({length:288},(_,i)=>bar(i));const timeout=run([...series,bar(288,{h:130})]);assert.equal(timeout.status,'timeout');assert.equal(timeout.exit,101);assert.equal(timeout.checked,288);
const mid=R.create(op,costs,t+1);assert.equal(run(series,t+day,mid).status,'open');assert.equal(run([...series,bar(288)],t+day+step,mid).status,'timeout');
const f=run(Array.from({length:12},(_,i)=>bar(i+2,{h:i===11?112:103})),t+day,s);assert.equal(f.status,'stop');assert.equal(f.net,s.net);assert.equal(f.follow.checked,12);assert.equal(f.follow.status,'complete');assert.equal(f.follow.reachedTarget,true);assert.equal(f.follow.returnedToEntry,true);assert.equal(rec.checked,0);
const totals=R.summarize([w,s,amb,partial,open]);assert.equal(totals.closed,2);assert.equal(totals.winRate,50);assert.equal(totals.losses,1);near(totals.maxDrawdown,-s.net);near(totals.profitFactor,-w.net/s.net);assert.equal(R.summarize([amb,open]).winRate,null);
let saved,now=t;const store={read:()=>saved,write:(_,v)=>{saved=v},now:()=>now};let L=R.ledger(store);assert.ok(L.add(op,costs));assert.equal(L.add(op,costs),false);L=R.ledger(store);assert.equal(L.add(op,costs),false);
now+=2*step;assert.deepEqual(L.pending(),['BTCUSDT']);assert.equal(L.report().summary.counts.gap,1);assert.ok(L.observe('BTCUSDT',[bar(0),stop]));assert.equal(L.pending().length,0);now+=12*step;assert.deepEqual(L.pending(),['BTCUSDT']);assert.ok(L.observe('BTCUSDT',Array.from({length:12},(_,i)=>bar(i+2))));assert.equal(L.pending().length,0);
for(const d of [0,2,8,31]){now=t+d*day+15*step;assert.ok(L.add({...op,triggerCandleAt:now-step,strategy:'range'},costs));}
const report=R.ledger(store).report();assert.deepEqual(report.periods.map(p=>p.summary.total),[1,1,3]);assert.equal(report.summary.total,5);assert.equal(report.byStrategy.length,2);assert.equal(report.summary.closed,1);assert.match(R.performanceHTML(report,String,String),/پس از حد ضرر/);
const corrupt=R.ledger({...store,read:()=>'bad'});assert.ok(corrupt.report().warning);assert.equal(corrupt.add(op,costs),false);
const full=R.ledger({...store,read:()=>null,write:()=>{throw Error('quota')}});assert.ok(full.add(op,costs));assert.ok(full.report().warning);
const wait={...op,state:'wait',triggerReady:false},surv={state:'blocked',surveillanceEligible:true,executionEligible:false};assert.equal(R.signals(wait,false).await,false);assert.equal(R.signals(op,false).ready,false);
const rows=[surv,wait,op].map((x,i)=>({...R.signals(x,true),visible:i!==1}));const sample={row:{symbol:'BTCUSDT',surveillanceEligible:true,executionEligible:true,opportunityState:'wait',signalFilterBucket:'await-trigger',technicalEntryTriggerDetected:true}};const diag=R.diagnostics({rows},[sample,sample,{}]);assert.deepEqual(diag.global,{surveillance:1,await:1,technical:2,ready:1});assert.equal(diag.visible.await,0);assert.equal(diag.unique.await,1);assert.equal(diag.samples.await,2);
console.log('7.9.30 review passed: strict admission, deduplication, storage, elapsed time, costs, MFE/MAE, boundaries, gaps, ambiguity, timeout, post-stop, periods, strategies and filter counts.');
// Exercise the production read-only path. Any network request or DB mutation fails the test.
const app=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const window={addEventListener(){},NobitexReview:R};const ctx=vm.createContext({window,document:{getElementById:()=>({addEventListener(){}}),addEventListener(){},hidden:false},navigator:{},localStorage:{getItem:()=>null},location:new URL('http://127.0.0.1:8765/'),console,URL,AbortController,setTimeout,clearTimeout,coin});
vm.runInContext(app.slice(0,app.indexOf("if(document.readyState==='loading')"))+`\nwindow.run=code=>eval(code);})();`,ctx);
const exec=window.run;exec(`window.effects=0;dbGet=async()=>window.rec;dbPut=fetchNobitexOHLCV=async()=>{window.effects++;throw Error('no writes')}`);
for(const [key,ms] of [['1h',3600000],['4h',14400000]]){
 const end=Math.floor(Date.now()/ms)*ms;const candles=Array.from({length:120},(_,i)=>({...bar(0),t:end+(i-120)*ms}));
 const good={candles,fetchedAt:Date.now()-1,tf:key,sym:coin.nobitexSymbol};const load=patch=>{window.rec={...good,...patch};return exec(`loadTimeframe(coin,'${key}',0,false,true)`)};
 assert.ok((await load({}))?.ready,key);
 for(const bad of [{candles:candles.slice(0,-1)},{candles:[...candles,{...bar(0),t:end}]},{fetchedAt:Date.now()-2*ms},{retryAt:Date.now()+60000},{networkError:'timeout'},{validation:{duplicates:1}},{candles:[]},{source:'WebSocket'}])assert.equal(await load(bad),null);
}
assert.equal(window.effects,0);assert.equal(exec('frameMeta.size'),0);
console.log('7.9.30 cache passed: fresh 1h/4h accepted; stale, missing, duplicate, open, retry, WebSocket-only and failed frames excluded without network or writes.');
