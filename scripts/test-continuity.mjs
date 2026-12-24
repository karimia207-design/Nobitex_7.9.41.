import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

// Exercise the shipped scheduler in its application scope, without starting the DOM or contacting the exchange.
const src=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const end=src.indexOf("if(document.readyState==='loading')");
assert.ok(end>0);
let now=1800000000000;
const events=new Map(),store=new Map();
const on=(event,fn)=>events.set(event,fn);
const win={addEventListener:on};
const document={hidden:false,getElementById:()=>({classList:{toggle(){}},setAttribute(){},addEventListener(){}}),addEventListener:on};
const ctx=vm.createContext({window:win,document,console,navigator:{},URL,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},Date:class extends Date {static now(){return now;}},clearTimeout,setTimeout});
vm.runInContext(src.slice(0,end)+`\nwindow.run=code=>eval(code);\n})();`,ctx,{filename:'app.js'});
const run=win.run;
await run('restoreBackgroundMonitor()');
assert.equal(run('backgroundMonitorEnabled'),true);
run("LS(BACKGROUND_MONITOR_PREF,'0')");
await run('restoreBackgroundMonitor()');
assert.equal(run('backgroundMonitorEnabled'),false);
run(`monitorInitialized=true;window.calls=[];scheduleRender=()=>{};
wsConnect=()=>window.calls.push('connect');wsStop=()=>window.calls.push('stop');
refreshData=()=>{lastMarketAttempt=Date.now();window.calls.push('stats')};
startAnalysis=()=>window.calls.push('scan');runOpportunityRefresh=async()=>window.calls.push('op');
installMonitorLifecycle()`);
const fire=(name,event={})=>{win.calls.length=0;events.get(name)(event);return Array.from(win.calls)};
document.hidden=true;
assert.deepEqual(fire('visibilitychange'),['stop']);
assert.deepEqual(fire('online'),[]);
document.hidden=false;
assert.deepEqual(fire('visibilitychange'),['connect','stats','scan','op']);
assert.ok(!fire('online').includes('stats'),'online events must not flood REST');
run('analysisPaused=true');now+=61000;
assert.deepEqual(fire('online'),[]);
run('analysisPaused=false; backgroundMonitorEnabled=true');document.hidden=true;
assert.ok(fire('online').includes('stats'));
assert.deepEqual(fire('pagehide'),['stop']);
assert.deepEqual(fire('online'),[]);
assert.ok(fire('pageshow',{persisted:true}).includes('scan'));
document.hidden=false;
run(`diagnosticRunInitialized=true;diagnosticRunPending=false;frameDue=()=>true;
window.rows=Array.from({length:121},(_,i)=>({id:'id'+i,nobitexSymbol:'T'+i+'USDT',volume:150-i}));`);
const seen=new Set();
for(let i=0;i<121;i++){
  const id=run('setUniverse(window.rows.map(c=>({...c})));pickNextStaleCoin().id');
  assert.ok(!seen.has(id),'market refresh restarted the scan');seen.add(id);
}
assert.equal(seen.size,121);
assert.equal(run('pickNextStaleCoin()'),null);
assert.equal(run('pickNextStaleCoin().id'),'id0');
run(`window.visits=[];marketHealthy=true;pendingMonitors=['id0','id1','id2'];
for(const id of pendingMonitors)analysisCache.set(id,{tfMap:{}});
window.originalPublish=publishOpportunity;
publishOpportunity=c=>({surveillanceEligible:c.id!=='id1',executionEligible:false});
ensureMonitorTriggerFrames=async c=>{window.visits.push(c.id);if(c.id==='id0')analysisPaused=true};
ensureOpportunityFrames=()=>{throw Error('watch-only candidate took entry route')};netCooldown=Date.now()+1000`);
await run('drainMonitorQueue()');assert.equal(win.visits.length,0);
now+=1001;await run('drainMonitorQueue()');assert.deepEqual(Array.from(win.visits),['id0']);
run('analysisPaused=false');await run('drainMonitorQueue()');
assert.deepEqual(Array.from(win.visits),['id0','id2']);
assert.equal(run('selectedSessionDuration()'),1800000);
// Simulate a queue refresh after every request. No fresh focus item can take the age slot.
run(`window.visits=[];ensureMonitorTriggerFrames=async c=>{window.visits.push(c.id);analysisPaused=true};
for(const id of ['id3','id4'])analysisCache.set(id,{tfMap:{}})`);
for(const ids of [['id0','id2','id3'],['id0','id2','id4'],['id2','id4'],['id2']]){
  win.ids=ids;
  await run(`pendingMonitors=window.ids.slice();focusOrder40=window.ids.filter(id=>id==='id3'||id==='id4');analysisPaused=false;drainMonitorQueue()`);
}
assert.deepEqual(Array.from(win.visits),['id3','id0','id4','id2']);
run('analysisPaused=false');
run(`window.loads=0;loadTimeframe=async()=>{window.loads++;return {ready:false}}`);
await run(`Promise.all([fetchTimeframe(allCoins[0],'5m'),fetchTimeframe(allCoins[0],'5m')])`);
assert.equal(win.loads,1);assert.equal(run('frameTasks.size'),0);
run(`window.base={tfMap:{}};window.fresh={candles:[{t:500}],source:'Nobitex WebSocket',fetchedAt:800};
analysisCache.set('id0',{tfMap:{'5m':window.fresh,'1h':{ready:true}}})`);
for(const old of ["{candles:[{t:100}],fetchedAt:900}","{candles:[{t:500}],fetchedAt:800}","{networkError:'offline'}"]){
  const merged=run(`mergeLiveFrames(allCoins[0],window.base,{'5m':${old}})`);
  assert.equal(merged.tfMap['5m'],win.fresh);assert.ok(merged.tfMap['1h'].ready);
}
run(`window.stats=new Map([['T0',{symbol:'T0USDT',lastPrice:3,quoteAt:100}],['T1',{symbol:'T1USDT'}]]);
Object.assign(allCoins[0],{quoteAt:150,bestAsk:8,bestBid:7});`);
assert.equal(run("mergeMarketRefresh(window.stats,100).get('T0').bestAsk"),8);
run(`live.lastDataAt=120;latestMarketStats=new Map([['T0',{symbol:'T0USDT',lastPrice:6,quoteAt:120}]])`);
const stats=run('mergeMarketRefresh(window.stats,100)');
assert.equal(stats.get('T0').lastPrice,6);assert.equal(stats.get('T0').bestBid,7);assert.equal(stats.has('T1'),false);
run(`publishOpportunity=window.originalPublish;scheduleWsSync=()=>{};notifyEntryOpportunity=()=>{};
computeEntryOpportunity=()=>({triggerReady:true,triggerCandleAt:10,strategyId:'test',triggerLevel:1})`);
const confirm=()=>run('publishOpportunity(allCoins[0],{},true).triggerReady');
run('allCoins[0].quoteAt=Date.now()');assert.equal(confirm(),false);
now+=30000;assert.equal(confirm(),false);
run('allCoins[0].quoteAt=Date.now()');assert.equal(confirm(),false);
now+=6000;assert.equal(confirm(),false);
run('allCoins[0].quoteAt=Date.now()');assert.equal(confirm(),true);
// A low-score liquid near-entry candidate must survive the 55-symbol WS cap.
run(`live.ok=true;live.sub=new Set();live.pending=new Map();wsSend=()=>{};
computeOpportunityDiscovery=c=>({candidate:true,rankingScore:c.volume});
for(const c of allCoins)analysisCache.set(c.id,{tfMap:{}});
{const c=allCoins.at(-1);Object.assign(c,{quoteAt:Date.now(),bestBid:100,bestAsk:100,volume:prefs.minVolume});
for(const other of allCoins.slice(0,-1))other.volume=prefs.minVolume+100;
opportunityState.set(c.id,{surveillanceEligible:true,executionEligible:true,pipelineStage:'near-entry'});}
wsSync()`);
assert.ok(run("live.wanted.has('public:candle-T120USDT-5')&&live.wanted.has('public:candle-T120USDT-15')&&live.wanted.size<=WS_CHANNEL_BUDGET"));
assert.ok(run("jobs33().includes('T120USDT|5m')&&jobs33().length===60"));
console.log('Continuity passed: focus fairness, WS priority, lifecycle, pause, cooldown, fair scan, queue resume, frame deduplication, late REST, fresh confirmation.');
