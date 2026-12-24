import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=await readFile(path.join(root,'web/app.js'),'utf8');
function extract(name){const start=source.indexOf(`function ${name}(`);if(start<0)throw new Error(`Missing ${name}`);const tail=source.slice(start),next=tail.slice(1).search(/\nfunction\s+[A-Za-z_$][\w$]*\s*\(/);return tail.slice(0,next<0?tail.length:next+1);}
const context=vm.createContext({
  OPPORTUNITY_STRATEGIES:{trend:{id:'trend',label:'ادامه روند'},pullback:{id:'pullback',label:'اصلاح و بازگشت'},range:{id:'range',label:'برگشت از کف محدوده'},breakout:{id:'breakout',label:'شکست و بازآزمایی'},legacy:{id:'legacy',label:'الگوی اولیه؛ بازسازی موتور قدیمی'}},
  prefs:{minVolume:10000,maxSpread:.004,minRR:2},
  isTimeframeValid:(f)=>!!f?.ready,
  findStructuralLevels:()=>({support:{price:98,tf:'4h',touches:2,strength:2},resistance:{price:106,tf:'4h',touches:2,strength:2}}),
  Number,Math,Array,Object,String,Map,Set,console
});
vm.runInContext(extract('clampScore')+'\n'+extract('computeTradeabilityScore')+'\n'+extract('computeOpportunityDiscovery'),context);
const coin={bestAsk:100,price:100,volume:200000};
const risk={support:96.5,ceiling:106,spread:.001,entry:100,stopLoss:97,takeProfit:105,rrNet:2.1};
const frame=(trendScore,reversalScore,metrics,bearishReversalScore=20)=>({ready:true,trendScore,reversalScore,bearishReversalScore,metrics});
// v4-compatible primary opportunity: h4 >=55, h1 >=60, weighted trend >=58, weighted reversal >=55.
// This setup deliberately fails all four stricter v7 discovery modes, but must be kept as a legacy candidate.
const oldMain={tfMap:{
  '1h':frame(61,40,{ema9:101,ema20:100,ema50:98,rsi:65,adx:25,plusDI:20,minusDI:22,atr:1.2,volRatio:.8,lastClose:100,structure:'mixed'}),
  '4h':frame(56,65,{adx:26,plusDI:18,minusDI:22,structure:'mixed',volRatio:.8})
},risk};
const discovered=context.computeOpportunityDiscovery(coin,oldMain);
if(!discovered.candidate||!discovered.modes.some(x=>x.id==='legacy'&&x.legacyKind==='trend'))throw new Error('Legacy v4 primary discovery pattern was not recovered');
if(discovered.discoveryProfile!=='legacy-v4-compatible'||discovered.legacyTrendScore!==58||discovered.legacyReversalScore!==55)throw new Error('Legacy 40/60 scoring profile was not recorded accurately');
// v4-style reversal: weighted trend >=50 and weighted reversal >=60, with a non-bearish 4h regime.
const oldReversal={tfMap:{
  '1h':frame(54,58,{ema9:100.5,ema20:100,ema50:98,rsi:58,adx:24,plusDI:20,minusDI:22,atr:1.2,volRatio:.8,lastClose:100,structure:'mixed'}),
  '4h':frame(56,62,{adx:26,plusDI:18,minusDI:22,structure:'mixed',volRatio:.8})
},risk:{...risk,support:98.5,ceiling:106}};
const reversal=context.computeOpportunityDiscovery(coin,oldReversal);
if(!reversal.candidate||!reversal.modes.some(x=>x.id==='legacy'&&x.legacyKind==='reversal'))throw new Error('Legacy v4 reversal discovery pattern was not recovered');
// Invalid mandatory data must still be rejected.
const invalid=context.computeOpportunityDiscovery(coin,{tfMap:{'1h':{ready:false},'4h':{ready:false}},risk});
if(invalid.candidate)throw new Error('Legacy compatibility must not admit invalid 1h/4h data');
// Candidates lacking the old regime must not be added by this compatibility layer.
const weakRegime=context.computeOpportunityDiscovery(coin,{tfMap:{'1h':frame(61,58,{ema9:101,ema20:100,ema50:98,rsi:65,adx:25,plusDI:20,minusDI:22,atr:1.2,volRatio:.8,lastClose:100,structure:'mixed'}),'4h':frame(54,65,{adx:26,plusDI:18,minusDI:22,structure:'mixed',volRatio:.8})},risk});
if(weakRegime.modes.some(x=>x.id==='legacy'))throw new Error('Legacy compatibility admitted a market below the old 4h regime threshold');
console.log('Legacy discovery compatibility checks passed: v4 40/60 primary and reversal discovery recovered; invalid data and weak 4h regime remain excluded.');
