const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const E=require('../web/adaptive.js');
assert.equal(E.keys.length,11);
assert.equal(E.benchmark('ETHIRT'),'BTCIRT');assert.equal(E.benchmark('ETHUSDT'),'BTCUSDT');
const p={symbol:'ETHUSDT',start:10000,cost:20,risk:1};
assert.match(E.riskGate(p,[{...p,symbol:'BTCUSDT',start:5000,end:Infinity}],1000),/همبستگی/);
assert.match(E.riskGate(p,[{...p,symbol:'ETHIRT',start:5000,end:Infinity}],1000),/هم‌پوشان/);
const src=fs.readFileSync('web/app.js','utf8');const c={TIMEFRAMES:{'5m':{seconds:300}},latestClosedCandleStart:()=>300000,compareMonitorQueueCandidates:()=>0};
for(const name of ['margins33','sample33','liquid40','focus40','planFocus40','matchesPublication40','freshTriggerPair40','coverage33','tier32','urgent36','rank32','catchup32','observe32']){
 const i=src.indexOf('function '+name+'(');assert.ok(i>=0);vm.runInNewContext(src.slice(i,src.indexOf('\n}',i)+2),c);
}
const a={lastMonitorAt:500000,op:{triggerCandidateReady:true}},b={lastMonitorAt:480000,op:{formingOnly:true,surveillanceEligible:true}};
assert.equal(c.rank32([b,a],600000)[0],a);b.lastMonitorAt=300000;assert.equal(c.rank32([a,b],600000)[0],b);
assert.equal(c.catchup32([{t:0}],'5m',700000,601000),true);assert.equal(c.catchup32([{t:0}],'5m',700000,698000),false);
c.recovery32={tracked:new Map(),outcomes:[]};const coin={nobitexSymbol:'BTCUSDT',quoteAt:5000,bestBid:10},op={state:'wait',strategyCandidate:true};
c.observe32(coin,op,5000);coin.quoteAt+=1800000;coin.bestBid=11;c.observe32(coin,op,coin.quoteAt);assert.ok(Math.abs(c.recovery32.outcomes[0].change-10)<1e-8);
c.prefs={feeRate:.001,slippageRate:.001,maxSpread:.01,minRR:2,minVolume:100,costAssumptionsConfirmed:true};
c.care33={watch:new Map(),done:[],history:[]};
const q={nobitexSymbol:'TESTUSDT',bestBid:100,bestAsk:100.1,volume:200,quoteAt:10000};
const wait={state:'wait',strategyCandidate:true,rrNet:2,stopLoss:95,target:105};
for(let i=0;i<=480;i++){
 q.quoteAt=10000+i*30000;q.bestBid=i===2?106:100;q.bestAsk=q.bestBid+.1;c.sample33(q,wait,q.quoteAt);
}
assert.deepEqual(c.care33.done.map(r=>r.minutes),[15,30,60,240]);
assert.ok(c.care33.done.every(r=>r.netPct<r.grossPct&&r.firstObserved==='target'&&!r.gap));
c.sample33(q,wait,q.quoteAt);q.quoteAt+=1800000;c.sample33(q,wait,q.quoteAt);
assert.equal(c.care33.done.at(-2).netPct,null);assert.equal(c.care33.done.at(-1).firstObserved,'unknown');
assert.equal(c.urgent36({pipelineStage:'near-entry'}),true);
assert.equal(c.urgent36({strategyCandidate:true}),false);
assert.equal(c.urgent36({technicalTriggerReady:true}),true);
assert.equal(c.urgent36({executionEligible:true,state:'wait'}),true);
assert.equal(c.catchup32([{t:0}],'5m',644999,601000),false);
assert.equal(c.catchup32([{t:0}],'5m',645000,601000),true);
c.opportunityState=new Map([[1,{surveillanceEligible:true,technicalTriggerReady:true}]]);
Object.assign(c,{marketHealthy:true,scannerActive:()=>true,navigator:{onLine:true},allCoins:[{id:1,quoteAt:600000}],analysisCache:new Map(),currentBaseFrames:()=>true,latestClosedCandleStart:(_,now)=>now<600000?100:200});
assert.equal(c.coverage33(570000).usable,0);
assert.equal(c.coverage33(570000).near,1);
assert.equal(c.coverage33(570000).nearFresh,0);
assert.equal(c.coverage33(570000).selected,1);
const f={ready:true,candles:[{t:100}]};c.analysisCache.set(1,{tfMap:{'5m':f,'15m':f}});
assert.equal(c.coverage33(600000).both,0);assert.equal(c.coverage33(600000).grace,1);assert.equal(c.coverage33(660000).grace,0);
const now=900000,liquid={id:1,bestAsk:101,bestBid:100,quoteAt:now,volume:100};
assert.ok(c.liquid40(liquid,now));
for(const change of [{volume:99},{quoteAt:now+1},{quoteAt:now-90001},{bestAsk:99},{bestAsk:102},{bestBid:0},{volume:NaN},{marketClosed:true}])assert.equal(c.liquid40({...liquid,...change},now),false);
const watch={surveillanceEligible:true},task=(id,op,volume=100)=>({coin:{...liquid,id,volume},op});
const due=[task('thin',watch,99),task('normal',watch),task('tech',{...watch,technicalTriggerReady:true}),task('wait',{...watch,executionEligible:true}),task('near',{...watch,executionEligible:true,pipelineStage:'near-entry'})];
assert.deepEqual(Array.from(c.planFocus40(due,now)),['near','wait','tech','normal']);
assert.equal(watch.executionEligible,undefined);
c.allCoins=[liquid,{...liquid,id:2}];
const op40={...watch,technicalTriggerReady:true,state:'wait',rrNet:2,snapshot40:{at:now,ask:101,bid:100,volume:100,frames:'0:0:200:200'}};
c.opportunityState.set(1,op40);f.candles=[{t:200}];
const counts=t=>{const x=c.coverage33(t);return [x.liquidTotal,x.liquidTotalFresh,x.liquid,x.liquidFresh,x.liquidRR,x.technical,x.publishedReady]};
assert.deepEqual(counts(now),[2,1,1,1,1,1,0]);
Object.assign(op40,{state:'ready',executionEligible:true,triggerReady:true});
liquid.quoteAt=op40.snapshot40.at=now+30000;
assert.deepEqual(counts(now+30000),[2,1,1,1,1,1,1]);
assert.deepEqual(counts(now+60000),[2,1,1,1,1,1,0]);
assert.equal(c.matchesPublication40(liquid,op40,{'5m':f,'15m':f}),true);
assert.equal(c.matchesPublication40(liquid,op40,{'5m':{candles:[{t:201}]},'15m':f}),false);
for(const bad of [{ready:false},{stale:true},{networkError:'timeout'},{validation:{invalid:1}},{validation:{duplicates:1}},{candles:[{t:201}]},{candles:[]}]){
  assert.equal(c.freshTriggerPair40({'5m':f,'15m':{...f,...bad}},now),false);
}
liquid.bestAsk=100.5;
assert.deepEqual(counts(now+90000),[2,1,1,1,0,0,0]);
f.stale=true;
assert.deepEqual(counts(now+120000),[1,0,1,0,0,0,0]);
console.log('7.9.40: focus, coverage, snapshot expiry, observation windows, gaps, fees, benchmark, risk, priority aging and catch-up passed');
