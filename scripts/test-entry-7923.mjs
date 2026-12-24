import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const src=read('web/app.js'), elements=new Map(), storage=new Map(), sent=[], scheduled=[], calls=[];
let now=Date.parse('2026-12-19T20:25:00Z'), status='posted', http=200;
const window={addEventListener(){},NobitexNativeBridge:{isAndroid:true,
  async nobitexMarket(path){calls.push(path);return {status:http,headers:{'retry-after':'17'},data:{status:'ok',stats:{'btc-usdt':{latest:'100',bestBuy:'99.9',bestSell:'100',volumeDst:'80000'}}}}},
  async notifyEntry(data){sent.push(data);if(status==='throw')throw Error('lost reply');if(status==='stall')return new Promise(()=>{});return {status}}
},Capacitor:{Plugins:{LocalNotifications:{async checkPermissions(){return {display:'granted'}},async schedule(data){scheduled.push(data)}}}}};
const document={hidden:false,addEventListener(){},getElementById(id){if(!elements.has(id))elements.set(id,{dataset:{},addEventListener(){},style:{},classList:{toggle(){}}});return elements.get(id)}};
const navigator={onLine:true};
const ctx=vm.createContext({window,document,navigator,console,URL,Headers,TextEncoder,AbortController,setTimeout,clearTimeout,
 Date:class extends Date{static now(){return now}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}});
vm.runInContext(src.slice(0,src.indexOf("if(document.readyState==='loading')"))+`\nwindow.run=code=>eval(code);})();`,ctx);
vm.runInContext(read('web/signal39.js'),ctx);
const claims=new Set(),events=[];
window.Signal39={...window.Signal39,async claim(s){if(claims.has(s.id))return false;claims.add(s.id);return true},async append(id,type){events.push({id,type})}};
const run=window.run;
run(`marketHealthy=true;prefs.costAssumptionsConfirmed=true;notif.enabled=true;isLocalMode=()=>false;
 scheduleRender=eventLog=renderDiag=scheduleWsSync=()=>{};
 window.coin={id:'b',symbol:'BTC',nobitexSymbol:'BTCUSDT',quoteAt:Date.now()};window.rec={updatedAt:Date.now()};
 coinById.set('b',window.coin);analysisCache.set('b',window.rec);
 computeEntryOpportunity=(coin,analysis)=>({coin,analysis,state:'ready',executionEligible:true,triggerReady:true,triggerCandleAt:101,triggerLevel:100,entryReference:100,target:108,spread:.001,stopLoss:98,rrNet:2.3});
 window.publish=()=>publishOpportunity(window.coin,window.rec,true);`);
const publish=()=>run('window.publish()'),due=()=>run('needsConfirmationQuote(Date.now())');
assert.equal(publish().state,'wait');now+=5999;assert.equal(due(),false);now++;
assert.equal(publish().state,'wait');assert.equal(due(),true);assert.equal(sent.length,0);
for(const gate of ['prefs.costAssumptionsConfirmed=false','analysisPaused=true','navigator.onLine=false','window.coin.marketClosed=true','netCooldown=Date.now()+1','marketHealthy=false']){
 run(gate);assert.equal(due(),false,gate);run('prefs.costAssumptionsConfirmed=true;analysisPaused=false;navigator.onLine=true;window.coin.marketClosed=false;netCooldown=0;marketHealthy=true');
}
const fetchQuote=()=>run(`fetchNobitexMarketStats(()=>needsConfirmationQuote(Date.now()),t=>{lastConfirmationRefresh=t})`);
navigator.locks={async request(_,options,f){assert.ok(options.signal);now+=9001;return f()}};
assert.equal(await fetchQuote(),null);assert.equal(calls.length,0);assert.equal(storage.has('nb4:lastRequest'),false);assert.equal(run('netTimes.length'),0);
assert.equal(await fetchQuote(),null);assert.equal(calls.length,0);delete navigator.locks;
run('window.coin.quoteAt=Date.now()');assert.equal(publish().state,'wait');now+=6000;
const stats=await fetchQuote();assert.equal(stats.stats.get('BTC').quoteAt,now);assert.equal(due(),false);
assert.deepEqual(calls,['/market/stats?dstCurrency=usdt']);run('window.coin.quoteAt=Date.now()');assert.equal(publish().triggerReady,true);
await new Promise(setImmediate);assert.ok(claims.has('BTCUSDT:101'));assert.deepEqual(events.slice(0,2).map(x=>x.type),['requested','result']);
assert.equal(sent.length,1);assert.equal(sent[0].confirmed,true);assert.equal(sent[0].symbol,'BTCUSDT');
assert.equal(sent[0].title,'تأیید موقعیت ورود دریافت شد');assert.equal(sent[0].body,'');
assert.equal(await run(`notif.notify('secret','secret','wait','info','BTCUSDT')`),'unconfirmed');
assert.equal(await run(`notif.notify('secret','secret','test','buy','')`),'unconfirmed');
assert.equal(sent.length,1);assert.equal(run('readEntryLedger().BTCUSDT'),101);assert.equal(run('opportunityHistorySummary().today'),1);
run(`window.op=opportunityState.get('b');renderEntryHistory();notifyEntryOpportunity(window.op)`);
assert.match(elements.get('opTodayList').textContent,/BTCUSDT/);assert.match(elements.get('entryDelivery').textContent,/تحویل/);assert.equal(sent.length,1);
const alert=at=>run(`(()=>{const op={...window.op,triggerCandleAt:${at}};opportunityState.set('b',op);return notifyEntryOpportunity(op)})()`);
let at=102;
for(const state of ['permission','channel','unconfirmed','unexpected','throw','stall']){
 status=state;const task=alert(at);if(state==='stall')await new Promise(setImmediate);if(state==='stall')run('for(const wait of monitorWaits)wait.finish()');
 const result=await task;assert.equal(result,['unexpected','throw','stall'].includes(state)?'unknown':state);
 if(result==='unknown'){const n=sent.length;await alert(at);assert.equal(sent.length,n)}
 assert.equal(scheduled.length,0);assert.equal(run('readEntryLedger().BTCUSDT'),101);at++;
}
status='unavailable';assert.equal(await alert(at),'scheduled');assert.equal(scheduled.length,1);assert.equal(scheduled[0].notifications[0].title,sent[0].title);assert.equal(scheduled[0].notifications[0].body,'');assert.equal(run('readEntryLedger().BTCUSDT'),at);
assert.equal(run('opportunityHistorySummary().today'),1);now+=310000;run('renderEntryHistory()');assert.equal(elements.get('opTodayList').textContent,'');
run('window.coin.quoteAt=Date.now()');assert.equal(publish().state,'wait');now+=6000;http=429;
await assert.rejects(fetchQuote(),e=>e.status===429&&e.retryAfter===17);assert.equal(calls.length,2);assert.equal(run('netCooldown'),now+17000);assert.equal(due(),false);
const bridge=read('src/native-bridge.js');const native=[];
const api=vm.runInNewContext(`({${bridge.slice(bridge.indexOf('async nobitexMarket('),bridge.indexOf('async publicCandles('))}})`,{CapacitorHttp:{get:x=>native.push(x)}});
for(const r of ['5','15','60','240','D'])await api.nobitexMarket(`/market/udf/history?symbol=BTCUSDT&resolution=${r}&countback=500&to=1800000000`,12000);
await api.nobitexMarket('/market/stats?dstCurrency=usdt',12000);
for(const p of ['/users/profile','/market/stats?dstCurrency=usdt&token=x','https://example.org/','/market/udf/history?symbol=BTCUSDT&resolution=1&countback=500&to=1800000000'])await assert.rejects(api.nobitexMarket(p));
assert.equal(native.length,6);assert.ok(native.every(o=>o.url.startsWith('https://apiv2.nobitex.ir/market/')&&o.disableRedirects));
console.log('7.9.30 (regression 7923): simulated native stats, quote gates, expiry in lock, 429 cooldown, notification results, deduplication, Tehran rollover and bridge routes passed.');
