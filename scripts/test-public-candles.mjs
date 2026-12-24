import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const window={addEventListener(){}};
const ctx=vm.createContext({window,document:{getElementById:()=>({addEventListener(){}}),addEventListener(){},hidden:false},navigator:{},localStorage:{getItem:()=>null},location:new URL('http://127.0.0.1:8765/'),console,URL,AbortController,setTimeout,clearTimeout});
vm.runInContext(app.slice(0,app.indexOf("if(document.readyState==='loading')"))+`\nwindow.run=code=>eval(code);})();`,ctx);
const run=window.run;
function series(seconds,count,step=seconds){
 const start=Math.floor(Date.now()/1000/seconds)*seconds-count*seconds;
 const a={s:'ok',t:[],o:[],h:[],l:[],c:[],v:[]};
 for(let i=0;i<=count*seconds/step;i++){
  a.t.push(start+i*step);a.o.push('10');a.h.push('13');a.l.push('9');a.c.push('12');a.v.push('2');
 }return a;
}
for(const [key,seconds,step] of [['5m',300,60],['15m',900,60],['1h',3600,3600],['4h',14400,3600],['1d',86400,86400]]){
 ctx.data=series(seconds,110,step);
 const bars=run(`referenceBars(data,'BTCUSDT','${key}')`);
 assert.equal(bars.length,110);assert.equal(bars.at(-1).v,2*seconds/step);assert.ok(bars.at(-1).t+seconds*1000<=Date.now());
}
ctx.data=series(14400,100,3600);for(const k of 'tohlcv')ctx.data[k].splice(9,1);
assert.equal(run(`referenceBars(data,'BTCUSDT','4h').length`),99);
for(const mutate of [a=>a.t.pop(),a=>a.t[3]=a.t[2],a=>a.c[7]=null,a=>a.h[5]='4',a=>a.symbol='ETHUSDT',a=>a.v.fill(0),a=>a.t=a.t.map(t=>t-360000),a=>a.t[6]++]){
 ctx.data=series(3600,120);mutate(ctx.data);assert.throws(()=>run(`referenceBars(data,'BTCUSDT','1h')`));
}
ctx.data=series(3600,53);assert.throws(()=>run(`referenceBars(data,'SKLUSDT','1h')`),/53.*80/);
for(const [body,pattern] of [[' ',/خالی/],['<!DOCTYPE HTML>',/HTML/],['{"t":',/ناقص/],['bad',/معتبر نیست/]]){
 ctx.fetch=async()=>new Response(body);await assert.rejects(run(`fetchJSON('/a')`),pattern);
}
ctx.fetch=async()=>new Response('not json',{status:429,headers:{'Retry-After':'123'}});
await assert.rejects(run(`fetchJSON('/a')`),e=>e.status===429&&e.retryAfter===123);
const paths=[];
ctx.fetch=async(url,opts)=>{assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');paths.push(decodeURIComponent(url));return new Response(JSON.stringify(url.includes('wallex')?{s:'error'}:series(3600,110)))};
await assert.rejects(run(`requestReference('BTC?xUSDT','1h')`));
const jobs=await Promise.all([run(`requestReference('BTCUSDT','1h')`),run(`requestReference('BTCUSDT','1h')`)]);
assert.equal(jobs[0],jobs[1]);assert.equal(jobs[0].candles.length,110);assert.equal(paths.length,2);
assert.match(paths[0],/wallex.*v1\/udf\/history/);assert.match(paths[1],/ompfinex.*real\/history/);
ctx.fetch=async()=>new Response('');assert.match((await run(`requestReference('ADAUSDT','1h')`)).error,/والکس.*خالی.*فینکس.*خالی/);
ctx.location=new URL('https://example.org/');ctx.fetch=async url=>{assert.match(url,/^https:\/\/api.wallex.ir\//);return new Response(JSON.stringify(series(3600,100)))};
assert.equal((await run(`requestReference('DOTUSDT','1h')`)).name,'والکس');
window.NobitexNativeBridge={isAndroid:true,publicCandles:async(id,path)=>{assert.equal(id,'wallex');assert.match(path,/ETHUSDT/);return series(3600,101)}};
assert.equal((await run(`requestReference('ETHUSDT','1h')`)).candles.length,101);window.NobitexNativeBridge.isAndroid=false;
const db=new Map();ctx.db=db;ctx.coin={symbol:'SKL',id:'skl',nobitexSymbol:'SKLUSDT'};let finish;
ctx.fetch=()=>new Promise(resolve=>finish=resolve);
run(`dbGet=async(_,key)=>db.get(key);dbPut=async(_,r)=>db.set(r.key,r);scannerActive=()=>true;fetchNobitexOHLCV=async()=>{throw Error('bad history')}`);
const load=()=>run(`loadTimeframe(coin,'1h')`);
const failed=await load();assert.equal(failed.ready,false);assert.equal(failed.networkError,'bad history');assert.equal(run('referenceActive'),1);
const record=db.get('SKLUSDT|1h');assert.equal(record.candles.length,0);assert.equal(record.retryAt-record.failedAt,30000);
await load();assert.equal(run('frameIncidents.length'),1);
finish(new Response(JSON.stringify(series(3600,100))));await run(`requestReference('SKLUSDT','1h')`);
assert.equal(run('analysisCache.size'),0);assert.equal(run('frameErrors.size'),1);assert.equal(record.candles.length,0);
record.retryAt=0;run('frameMeta.clear()');await load();const second=db.get('SKLUSDT|1h');assert.equal(second.retryAt-second.failedAt,60000);assert.equal(run('frameIncidents.at(-1).retries'),1);
run(`recordFrameError({...coin,symbol:'BTC',nobitexSymbol:'BTCUSDT'},'1h',{},'error')`);assert.match(run('frameErrorScope()'),/2 نماد/);
second.retryAt=0;ctx.fresh=series(3600,100);run(`frameMeta.clear();fetchNobitexOHLCV=async()=>normalizeNobitex(fresh,'1h')`);
const ok=await load();assert.equal(ok.ready,true);assert.equal(ok.source,'Nobitex');assert.equal(run('frameErrors.size'),1);assert.match(run('lastAnalysisError'),/BTC/);
assert.ok(run(`!referenceCache.has('SKLUSDT|1h')&&frameIncidents.at(-1).resolved`));
run(`recordFrameError({...coin,symbol:'BTC',nobitexSymbol:'BTCUSDT'},'1h',{},null)`);assert.equal(run('lastAnalysisError'),'');
ctx.fresh=series(14400,100);run(`fetchNobitexOHLCV=async()=>normalizeNobitex(fresh,'4h')`);assert.equal((await run(`loadTimeframe(coin,'4h')`)).networkError,null);
let active=0,peak=0;const starts=[];
ctx.fetch=async url=>{
 starts.push(new URL(url).searchParams.get('symbol'));peak=Math.max(peak,++active);
 await new Promise(resolve=>setTimeout(resolve,15));active--;return new Response(JSON.stringify(series(3600,110)));
};
const pending=['ONE','TWO','THREE','FOUR'].map(s=>run(`requestReference('${s}USDT','1h')`));
assert.equal(run('referenceWaiting.length'),2);assert.equal(run('referenceActive'),2);
const results=await Promise.all(pending);assert.equal(peak,2);assert.equal(run('referenceActive'),0);
assert.deepEqual(starts,['ONEUSDT','TWOUSDT','FOURUSDT','THREEUSDT']);assert.ok(results.every(x=>x.name==='والکس'));
console.log('Chart queue: two concurrent jobs max, most recent waiting chart first, all slots released.');
console.log('Public candles passed: 5 intervals, malformed/short/stale history, JSON classes, 429, local/web/mock native, order, deduplication, isolated queues, cooldown, symbol-specific recovery and diagnostics.');
