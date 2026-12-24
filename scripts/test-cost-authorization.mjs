import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const read=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
const src=read('app.js');
for(const file of ['index.html','mobile-index.html']){
  const html=read(file);
  for(const id of ['costStatus','tradeSessionAuthorizationStatus','tradeSessionOpenSettingsBtn']){
    const key=`id="${id}"`;
    assert.equal(html.split(key).length,2,file+' '+id);
    assert.ok(html.indexOf(key)>html.indexOf('</header>')&&html.indexOf(key)<html.indexOf('id="tradingSessionPanel"'));
  }
  assert.ok(html.includes('.trade-session-authorization.confirmed'));
}
assert.ok(!src.includes('ورود و انتظار مجاز غیرفعال‌اند'));
const fn=name=>{const i=src.indexOf('function '+name+'(');assert.ok(i>=0,name);return src.slice(i,src.indexOf('\n}',i)+2)};
let saved={},now=1800000000000,alerts=0;
const risks=[];
const env=vm.createContext({LS:()=>JSON.stringify(saved),Date:{now:()=>now},marketHealthy:true,opportunityState:new Map(),ENTRY_CONFIRMATION_MS:6000,
  finalizeRecord:(_,r)=>r,computeDecision:()=>({rows:[{hard:false,name:'optional',ok:false,val:0,need:1}],risks}),
  computeOpportunityDiscovery:()=>({candidate:true,modes:[{id:'demo',label:'Demo'}]}),computeSurveillanceEligibility:()=>({eligible:true}),
  closedFrame:()=>true,assessStrategyTrigger:()=>({ready:true,technicalReady:true,triggerCandleAt:500,triggerLevel:100}),
  scheduleWsSync(){},notifyEntryOpportunity(){alerts++},escapeHTML:s=>s});
vm.runInContext(src.slice(src.indexOf('const DEFAULT_PREFS='),src.indexOf('function loadPrefs()'))+['loadPrefs','universalExecutionRiskFailures','strategyContextDiagnostics','computeEntryOpportunity','publishOpportunity','entryPresentation','entryStatusHTML','renderAllOpportunityReasons'].map(fn).join('\n'),env);
assert.equal(env.loadPrefs().maxSpread,.0036);assert.equal(env.loadPrefs().costAssumptionsConfirmed,false);
saved={capital:1000,feeRate:.0013,sellFeeRate:.0012,slippageRate:.0015,minVolume:10000,maxSpread:.004,costAssumptionsConfirmed:true};
for(const [k,v] of Object.entries(saved))assert.equal(env.loadPrefs()[k],v,k);
for(const k of ['feeRate','sellFeeRate','slippageRate','minVolume']){const original=saved[k];delete saved[k];assert.equal(env.loadPrefs().costAssumptionsConfirmed,false);saved[k]=-1;assert.equal(env.loadPrefs().costAssumptionsConfirmed,false);saved[k]=original;}
const coin={id:'demo',quoteAt:now,volume:20000},record={tfMap:{},risk:{rrNet:2.1,entry:100,stopLoss:98,notional:50,positionSize:.5,integrity:{valid:true}},snapshotMeta:{dataCoherent:true}};
const check=()=>env.entryPresentation(env.publishOpportunity(coin,record,true));
let result=check();assert.equal(result.allowed,false);assert.equal(result.reasons.length,1);assert.match(result.reasons[0],/بالای صفحه/);assert.match(result.technical,/ماشه تشکیل شده/);assert.equal(result.warnings.length,1);
risks.push({name:'اسپرد',ok:false,val:'0.42%',need:'0.36%'},{name:'حجم ۲۴ساعته',ok:false,val:'9000',need:'10000'});
result=check();assert.equal(result.reasons.length,3);assert.match(result.reasons[0],/0.42%.*0.36%/);assert.match(result.reasons[1],/9000.*10000/);
vm.runInContext('prefs.costAssumptionsConfirmed=true',env);now+=7000;assert.equal(check().allowed,false);assert.equal(alerts,0);
risks.length=0;coin.quoteAt=now;result=check();assert.equal(result.allowed,false);assert.match(result.reasons[0],/۶ ثانیه/);
now+=5999;assert.equal(check().allowed,false);now++;assert.equal(check().allowed,false);assert.equal(alerts,0);
coin.quoteAt=now;result=check();assert.equal(result.allowed,true);assert.equal(result.reasons.length,0);assert.equal(alerts,1);
vm.runInContext('prefs.costAssumptionsConfirmed=false',env);assert.equal(check().allowed,false);assert.equal(alerts,1);
console.log('Cost status, saved values, explicit confirmation, independent technical status, per-symbol risk reasons, persistence and alert gating passed.');
// Test real settings persistence helpers with simulated storage failures and stale tabs.
vm.runInContext(['samePrefs','saveCheckedPrefs'].map(fn).join('\n'),env);
saved={...saved,costAssumptionsConfirmed:false,capital:222,maxSpread:.00355,minVolume:12500};
const original=env.loadPrefs();const approved={...original,costAssumptionsConfirmed:true};
let mode='denied';
env.LS=(key,value)=>{
  assert.equal(key,'nb4:prefs');
  if(value===undefined)return JSON.stringify(saved);
  if(mode==='denied')return null;
  if(mode==='dropped')return;
  saved=JSON.parse(value);
};
assert.throws(()=>env.saveCheckedPrefs(approved,original),/ذخیره نشد/);
mode='dropped';assert.throws(()=>env.saveCheckedPrefs(approved,original),/قابل تأیید نیست/);
assert.equal(env.loadPrefs().costAssumptionsConfirmed,false);
mode='ok';saved.minVolume=13000;
assert.throws(()=>env.saveCheckedPrefs(approved,original),/تغییر کرده/);
assert.equal(saved.minVolume,13000);assert.equal(saved.costAssumptionsConfirmed,false);
saved.minVolume=12500;env.saveCheckedPrefs(approved,original);
assert.deepEqual({...env.loadPrefs()},approved);
assert.equal(saved.maxSpread,.00355);assert.equal(saved.capital,222);
console.log('Verified cost persistence: write denial, silent drop, stale review, readback and non-cost settings preservation passed.');
