import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createRequire} from 'node:module';
// Use the real publication, persistence, diagnostics, presentation and alert code.
// Only upstream analyses, DOM, clock, storage and external effects are simulated.
const src=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const end=src.indexOf("if(document.readyState==='loading')");assert.ok(end>0);
let now=1800000000000,csv;
const store=new Map(),signals=[];
const win={addEventListener(){},NobitexTradingSessionCore:createRequire(import.meta.url)('../web/trading-session-core.js')};
const elements=new Map();
const document={hidden:false,body:{append(){}},getElementById(id){if(!elements.has(id))elements.set(id,{classList:{toggle(){}},setAttribute(){},addEventListener(){}});return elements.get(id)},addEventListener(){},createElement:()=>({click(){},remove(){}})};
const ctx=vm.createContext({window:win,document,console,navigator:{},Blob,signals,URL:{createObjectURL(blob){csv=blob;return 'test'},revokeObjectURL(){}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},Date:class extends Date {static now(){return now;}},clearTimeout,setTimeout:(fn,ms)=>{if(ms!==30000)return setTimeout(fn,ms);}});
vm.runInContext(src.slice(0,end)+`\nwindow.run=code=>eval(code);\n})();`,ctx,{filename:'app.js'});
vm.runInContext(readFileSync(new URL('../web/signal39.js',import.meta.url),'utf8'),ctx);
win.Signal39={...win.Signal39,claim:async()=>true,append:async()=>{}};
const run=win.run;
const missing=run('sessionLevels({analysis:{risk:{entry:null,takeProfit:null,stopLoss:null,rrNet:null}}})');
assert.ok(Object.values(missing).every(Number.isNaN));
assert.equal(run('sessionLevels({rrNet:0}).rr'),0);
assert.equal(run('sessionLevels({analysis:{risk:{takeProfit:105}}}).target'),105);
const sessionTest=run(`(()=>{
  const before=tradingSession, getRow=currentTradingSessionRow;
  try{
    tradingSession={status:'completed',symbols:[{symbol:'AAAUSDT',base:'AAA'}],events:[]};
    currentTradingSessionRow=item=>({item,state:'wait',op:{analysis:{risk:{entry:100,takeProfit:null,stopLoss:97,rrNet:null}}}});
    tradingSession.results=snapshotTradingSessionResults();renderTradingSessionReport();return tradingSession.results[0];
  }finally{currentTradingSessionRow=getRow;tradingSession=before;}
})()`);
assert.equal(sessionTest.target,null);assert.equal(sessionTest.rrNet,null);
const report=document.getElementById('tradeSessionReport').innerHTML;
assert.equal((report.match(/<td dir="ltr">—<\/td>/g)||[]).length,2);
assert.ok(src.includes("row.preview?'پیش‌نمایش؛ بدون مجوز خرید'"));
console.log('Session report passed: null target and RR remain missing, real zero remains numeric, preview disclaims authorization.');
// Synthetic pivots, not a replay. Only the quote changes between the two calls.
const [below,above]=run(`(()=>{
 const candles=Array.from({length:30},(_,i)=>({t:i*14400000,h:i===5?.521:i===13||i===22?.4185:.414,l:.407,o:.411,c:.412,v:10}));
 const tfMap={'1h':{ready:true,metrics:{atr:.004},candles},'4h':{ready:true,metrics:{atr:.01051},candles}};
 const valid=isTimeframeValid;
 try{isTimeframeValid=()=>true;
   return [.417,.419].map(bestAsk=>computeRisk({bestAsk,bestBid:bestAsk-.001},{tfMap}));
 }finally{isTimeframeValid=valid;}
})()`);
assert.equal(below.ceiling,.4185);assert.equal(below.resistanceTouches,2);
assert.equal(below.takeProfit,null);assert.equal(below.rrNet,null);assert.match(below.rrUnavailableReason,/حاشیه احتیاط/);
assert.equal(above.ceiling,.521);assert.ok(above.takeProfit>above.entry&&above.takeProfit<above.ceiling);
const structureReview=risk=>run(`(()=>{
 const valid=isTimeframeValid;
 try{isTimeframeValid=()=>true;
  return buildSixPointReview({bestAsk:100},{tfMap:{'1h':{metrics:{ema9:102,ema20:101,ema50:100,rsi:55},candles:Array(50).fill({c:100})}},risk:${JSON.stringify(risk)}});
 }finally{isTimeframeValid=valid;}
})()`).match(/<tr class="review-row (\w+)">\s*<td class="review-factor" data-label="شاخص">حمایت و مقاومت<\/td>[\s\S]*?<\/tr>/)?.[0];
const goodRisk={entry:100,support:98,ceiling:110,takeProfit:106};
assert.match(structureReview(goodRisk),/review-row good/);
assert.match(structureReview({...goodRisk,ceiling:null}),/مقاومت معتبر مشخص نیست/);
assert.match(structureReview({...goodRisk,takeProfit:110}),/هدف معتبر باید بالاتر از قیمت مرجع/);
assert.match(structureReview({...goodRisk,ceiling:101,takeProfit:100.5}),/شرط بیش از ۱٪/);
assert.match(structureReview({...goodRisk,support:95}),/معیار برای همهٔ استراتژی‌ها یکسان نیست/);
assert.match(structureReview({...below,support:.41}),/حاشیه احتیاط/);
assert.doesNotMatch(structureReview({...goodRisk,takeProfit:null}),/هدف پیش از مقاومت قرار می‌گیرد/);
console.log('Six-indicator review passed: missing and invalid targets cannot be shown as valid.');
console.log('Synthetic overhead resistance switch passed: .417 -> .4185 (no net target); .419 -> .521.');
run(`marketHealthy=true;prefs.costAssumptionsConfirmed=true;scheduleWsSync=()=>{};diagnosticRunId='test';
 window.redraws=0;scheduleRender=()=>{window.redraws++};
 eventLog=()=>{};notif.notify=(...args)=>signals.push(args);recordOpportunityHistory=()=>{};
 window.c={id:'a',symbol:'AAA',nobitexSymbol:'AAAUSDT',quoteAt:Date.now(),bestAsk:100,bestBid:99.9,volume:20000};
 window.r={snapshotId:'sample',mtf:{signalKey:'ready',eligible:true},tfMap:{'1h':{lastTime:123}},snapshotMeta:{dataCoherent:true},risk:{rrNet:2.5,entry:100,stopLoss:98,takeProfit:106,spread:.001,notional:50,positionSize:.5,integrity:{valid:true}}};
 allCoins=[window.c];coinById.set('a',window.c);analysisCache.set('a',window.r);watchlist=[{symbol:'AAAUSDT',addedAt:Date.now()}];
 finalizeRecord=(_,a)=>a;timeframeQualitySnapshot=()=>({valid:true,status:'valid'});
 window.risks=[{name:'اسپرد',val:'.45%',need:'.36%',ok:false,hard:true}];computeDecision=()=>({rows:[{name:'روند ۱ساعته',ok:true,hard:true}],risks:window.risks});
 computeOpportunityDiscovery=()=>({candidate:true,modes:[{id:'breakout',label:'test',score:70}]});
 computeSurveillanceEligibility=()=>({eligible:true});closedFrame=()=>true;
 assessStrategyTrigger=()=>({ready:true,technicalReady:true,triggerCandleAt:500,triggerLevel:100,entryReference:100,triggerPattern:'breakout',setup:'test'});`);
async function check(status,allowed,quotes){
 run(`diagnosticMemory.clear(); recordDiagnosticSnapshot(window.c,window.r); renderWatchlist(); exportWatchlist()`);
 const row=run('[...diagnosticMemory.values()][0]?.row');assert.ok(row,'missing diagnostic snapshot');
 assert.equal(row.finalStatus,status);assert.equal(row.signalFilterBucket,status);assert.equal(row.entryAuthorized,allowed);
 assert.equal(row.legacyMtfStatus,'ready');assert.equal(row.entryTriggerStableConfirmed,allowed);
 assert.equal(row.technicalEntryTriggerDetected,true);assert.equal(row.confirmationQuotes,quotes);
 assert.equal(row.triggerPattern,'breakout');
 const data=(await csv.text()).split('\r\n')[1].slice(1,-1).split('","');
 assert.equal(data[2],status);assert.equal(data[10],String(allowed));assert.equal(data[13],'ready');assert.equal(data[14],'breakout');
 assert.ok(document.getElementById('watchlistBody').innerHTML.includes(allowed?'مجوز ورود: صادر شد':'مجوز ورود: صادر نشده'));
 await run('emitSignal(window.c,window.r)');
}
await check('surveillance-only',false,0);assert.equal(signals.length,0);
const sessionRow=()=>run(`currentTradingSessionRow({symbol:'AAAUSDT',base:'AAA'})`);
assert.equal(sessionRow().state,'blocked');assert.notEqual(sessionRow().op.pipelineStage,'near-entry');
run(`window.savedTrigger=assessStrategyTrigger;window.risks.length=0;
 assessStrategyTrigger=()=>({ready:false,technicalReady:false,context15:true,trigger5:false,entryZoneOk:true,fresh15:true,fresh5:true,triggerLevel:100,entryReference:100,entryLow:99.7,entryHigh:100.8});
 opportunityState.clear();`);
const pending=sessionRow();assert.equal(pending.state,'wait');assert.match(pending.label,/در انتظار ماشه/);
assert.notEqual(pending.op.pipelineStage,'near-entry','incomplete risk checks must not count as near');
run(`window.risks=['اسپرد','اعتبار داده اجباری','نسبت سود به زیان خالص','حجم ۲۴ساعته','حمایت ساختاری','فضای سود تا مقاومت'].map(name=>({name,ok:true}));
 Object.assign(window.r.risk,{support:98,ceiling:108}); opportunityState.clear()`);
const near=sessionRow();assert.equal(near.op.pipelineStage,'near-entry');
assert.match(run(`renderOpportunityProximityCard(currentTradingSessionRow({symbol:'AAAUSDT'}).op,'near-entry')`),/مجوز ورود هنوز صادر نشده/);
run('assessStrategyTrigger=window.savedTrigger;window.r.updatedAt=Date.now()');
await check('await-trigger',false,1);assert.equal(signals.length,0);
const waiting=sessionRow();assert.equal(waiting.state,'wait');assert.equal(waiting.op.pipelineStage,'await-quote');
assert.match(waiting.label,/ماشه تشکیل شده؛ منتظر مظنهٔ تازه/);assert.equal(waiting.op.triggerReady,false);
now+=6000;await check('await-trigger',false,1);assert.equal(signals.length,0);
const beforeConfirm=win.redraws;
run('window.c.quoteAt=Date.now()');await check('ready',true,2);await check('ready',true,2);
assert.ok(win.redraws>beforeConfirm,'confirmed quote must schedule a redraw');
assert.equal(signals.length,1);assert.equal(signals[0][3],'buy');assert.equal(signals[0][0],'تأیید موقعیت ورود دریافت شد');
for(const signal of signals)assert.equal(signal[4],'AAAUSDT','Each notice must carry its canonical market symbol');
run('prefs.costAssumptionsConfirmed=false');await check('surveillance-only',false,0);assert.equal(signals.length,1);
run(`prefs.costAssumptionsConfirmed=true;analysisCache.set('a',{...window.r});localStorage.setItem('nb4:alerts','{}')`);
await run('emitSignal(window.c,window.r)');assert.equal(signals.length,1,'superseded analysis must not notify');
console.log('Published status: blocked technical trigger, silent waiting, duplicate quote, confirmed entry, revoked costs and superseded record agree across diagnostics, watchlist, CSV and alerts.');
