import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const src=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const start=src.indexOf('async function downloadBlob(');
const end=src.indexOf('function installJournalButton(',start);
const chunks=[];
for(const [a,b] of [['function wsChannelPlan(', 'function wsSync('],['function saveTradeJournal(', 'function captureTradeSnapshot(']])chunks.push(src.slice(src.indexOf(a),src.indexOf(b)));
const alerts=[],saved=[],toasts=[];
const state={Blob,TextDecoder,WS_CHANNEL_BUDGET:440,WS_BASE_CANDLE_SYMBOLS:130,WS_CANDIDATE_SYMBOLS:55,
  window:{NobitexNativeBridge:{async saveReport(name,text){saved.push({name,text});return {saved:true}}}},
  isNativeAndroid:()=>true,uiAlert:x=>alerts.push(x),uiToast:x=>toasts.push(x),uiConfirm:async()=>true,
  document:{getElementById:()=>null},journalDialog(){},tradeJournal:[],JOURNAL_KEY:'journal',opportunityState:new Map(),prefs:{feeRate:.01},LS(){}};
const ctx=vm.createContext(state);
vm.runInContext(src.slice(start,end)+chunks.join('\n'),ctx);
const all=Array.from({length:237},(_,i)=>({nobitexSymbol:`C${i}USDT`}));
const candidates=all.slice(0,55).map((coin,i)=>({coin,near:i<10}));
for(const [mode,books] of [['full',56],['balanced',9],['economy',3]]){
  const ch=ctx.wsChannelPlan(all,candidates,'BTCUSDT',mode);
  assert.equal(ch.has('public:market-stats-all'),mode==='full');
  assert.equal(ch.has('public:market-stats-C0USDT'),mode!=='full');
  assert.ok(ch.has('public:trades-BTCUSDT')&&ch.has('public:candle-BTCUSDT-240'));
  assert.equal([...ch].filter(x=>x.startsWith('public:orderbook-')).length,books);
  assert.ok(ch.size<=440);
}
const frame={source:'Nobitex',ready:true,metrics:{adx:25},candles:[{t:1700000000000,c:2}]};
const context=ctx.tradeContext({id:'test',price:2},{tfMap:{'1h':frame}},{rows:[{name:'RSI',ok:true}],risks:[]});
frame.metrics.adx=90;
assert.equal(context.frames['1h'].metrics.adx,25);
const item={id:'test',symbol:'XUSDT',at:1700000000000,manualPurchase:true,actualEntry:2,notes:'=1+1',context};
assert.equal(JSON.stringify(ctx.normalizeImportedTrade(item).context),JSON.stringify(context));
const csv=ctx.tradeJournalCSV([item]);
assert.equal(csv.charCodeAt(0),0xfeff);
assert.match(csv,/"'\=1\+1"/);
assert.match(csv,/""adx"":25/);
await ctx.downloadBlob('nobitex-trade-journal-v7.csv',new Blob([csv]));
assert.equal(saved[0].text,csv);
assert.equal(toasts.length,1);
state.window.NobitexNativeBridge.saveReport=async()=>({saved:false});
await ctx.downloadBlob('nobitex-trade-journal-v7.csv',new Blob([csv]));
assert.equal(toasts.length,1);assert.equal(alerts.length,0);
state.window.NobitexNativeBridge.saveReport=async()=>{throw new Error('mock failure')};
await ctx.downloadBlob('nobitex-trade-journal-v7.csv',new Blob([csv]));
assert.match(alerts.at(-1),/mock failure/);
await ctx.restoreTradeJournal(new Blob([JSON.stringify({format:'nobitex-trade-journal',version:1,records:[item]})]));
assert.equal(state.tradeJournal[0].context.frames['1h'].metrics.adx,25);
state.LS=()=>null;
assert.equal(ctx.saveTradeJournal([]),false);
assert.equal(state.tradeJournal.length,1);
console.log('Release 7.9.30 (regression 7921): mode plans, export mock (UTF-8/BOM, cancellation, failure), and snapshot backup round-trip passed.');
