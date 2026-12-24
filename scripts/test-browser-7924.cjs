// Optional integration test. Run from project root with playwright-core on NODE_PATH and CHROMIUM_PATH set.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),assert=require('node:assert/strict');
const setup=`
window.clock=Date.UTC(2026,10,10,12,1);Date.now=()=>window.clock;
wsConnect=wsSync=scheduleWsSync=startAnalysis=monitorTick=runOpportunityRefresh=()=>{};
window.initialized=()=>monitorInitialized;
window.inspectLab=()=>{ $('pullbackPanel').open=true; $('pullbackPanel').dispatchEvent(new Event('toggle'));return [pullbackLab.report().simulation,$('pullbackResults').textContent.includes('مجوز موتور اصلی'),$('pullbackCount').textContent]; };
const calls=[];
function fixtureBars(k){
  const ms=TIMEFRAMES[k].seconds*1000, end=Math.floor(Date.now()/ms)*ms;
  const list=Array.from({length:124},(_,i)=>{const p=97+i*.024+.3*Math.sin(i*.15);return {t:end+(i-124)*ms,o:p,h:p+.28,l:p-.22,c:p+.04,v:1300+i,tf:k}});
  list.validation={invalid:0,duplicates:0};return list;
}
fetchNobitexOHLCV=async(sym,tf,from,priority)=>{calls.push([sym,tf,priority]);return fixtureBars(tf)};
window.seed=async()=>{
  prefs.costAssumptionsConfirmed=true;
  const list=Array.from({length:211},(_,i)=>coinFromMarketStat({symbol:'TKN'+i+'USDT',base:'TKN'+i,lastPrice:100,volumeQuote:500000-i,dayOpen:99,high:103,low:95,bestAsk:100,bestBid:99.9,quoteAt:Date.now(),priceAt:Date.now(),change24h:1},i+1));
  setUniverse(list);marketHealthy=true;lastMarketAt=Date.now();
  const pending=[];
  for(const c of list.slice(0,55))for(const k of MANDATORY_TFS){
    const bars=fixtureBars(k);if(c.rank===55&&k==='1h')bars.pop();
    pending.push(dbPut('candles',{key:c.nobitexSymbol+'|'+k,tf:k,sym:c.nobitexSymbol,fetchedAt:Date.now()-1,candles:bars,validation:bars.validation}));
  }
  await Promise.all(pending);await restoreCurrentFrames();
  searchInput.value='NOT-IN-TABLE';renderTable(allCoins);
  return {restored:warmCount,valid:filterSnapshot.valid,stale:analysisCache.has(list[54].id),calls:calls.length,lookup:analysisCache.has(list.at(-1).id)};
};
window.lookupState=()=>({calls,search:searchInput.value,ok:currentBaseFrames(analysisCache.get(allCoins.at(-1).id)),status:$('lookupStatus').textContent});
window.compareEngine=async()=>{
  const seen=new Set();let c;
  while((c=pickNextStaleCoin())){
    if(seen.has(c.id))throw Error('duplicate scan '+c.id);
    seen.add(c.id);await analyzeCoin(c,false,false,30-c.__scanTier*10);
  }
  searchInput.value='';signalFilter.value='all';renderTable(allCoins);
  const rows=filterSnapshot.rows;
  return {valid:filterSnapshot.valid,scanned:filterSnapshot.scanned,additional:seen.size,counts:window.NobitexReview.count(rows),
    states:rows.map(r=>[r.symbol,r.valid,r.state,r.stage,r.surveillance,r.await,r.technical,r.ready])};
};
window.checkLiveRows=()=>{
  const cells=()=>[...tableBody.querySelectorAll('[data-p]')].slice(0,2);
  const list=cells().map(p=>coinById.get(p.dataset.p)),before=list.map(c=>[c.price,c.priceAt]);
  if(list.length!==2)throw Error('missing live rows');
  for(const [i,c] of list.entries()){c.price+=i?1:-1;c.priceAt=window.clock-2000;dirty.add(c.id);}
  flushLive();
  const live=cells().every((p,i)=>p.classList.contains(i?'fu':'fd')&&+p.dataset.v===list[i].price&&p.title===new Date(list[i].priceAt).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}));
  for(const [i,c] of list.entries())[c.price,c.priceAt]=before[i];
  renderTable(allCoins);
  return live&&cells().every((p,i)=>+p.dataset.v===before[i][0]);
};
window.stage=()=>{
  // Test display semantics independently of strategy selection. Preserve publishOpportunity's actual quote gates.
  opportunityState.clear();searchInput.value='';signalFilter.value='all';hideStable.checked=false;onlyConfirmed.checked=false;ichiFilter.checked=false;minScoreInput.value=0;minRRInput.value=0;trendFilter.value='all';
  computeEntryOpportunity=(coin,analysis)=>{const i=coin.rank-1,ready=i===209;return {coin,analysis,state:ready?'ready':i>=205&&i<209?'wait':'blocked',executionEligible:i>=205&&i<=209,surveillanceEligible:i<205,technicalTriggerReady:[0,206,209].includes(i),triggerReady:ready,triggerCandleAt:window.clock-window.clock%300000-300000,entryReference:100,stopLoss:95,target:105,spread:.001,rrNet:1.8,opportunityScore:90,strategy:'fixture',strategyId:'fixture',reasons:[]}};
  // Confirm four seconds before a 5m close, with current trigger bars for all three technical fixtures.
  window.clock=Date.UTC(2026,10,10,12,4,50);
  for(const c of allCoins){
    c.quoteAt=window.clock;
    if([0,206,209].includes(c.rank-1))for(const k of ['5m','15m']){
      analysisCache.get(c.id).tfMap[k]={tf:k,ready:true,trendScore:50,candles:fixtureBars(k),fetchedAt:window.clock};
    }
  }
  renderTable(allCoins);const first=permitReview.report().summary.total;
  window.clock+=6000;for(const c of allCoins)c.quoteAt=window.clock;renderTable(allCoins);
  const row=tableBody.firstElementChild;renderTable(allCoins);
  const stable=row===tableBody.firstElementChild;
  const out={};for(const k of ['surveillance','await','technical','ready']){signalFilter.value=k;renderTable(allCoins);out[k]=[Number(document.querySelector('[data-quick-signal='+k+'] b').textContent),tableBody.querySelectorAll('tr[data-id]').length]}
  searchInput.value='TKN209';renderTable(allCoins);showDiagnostics();
  const diag={};for(const k of Object.keys(out))diag[k]=[Number($('live-'+k).textContent),Number($('visible-'+k).textContent)];$('diagClose').click();
  $('permitPanel').open=true;renderReview();return {first,stable,out,diag,ledger:permitReview.report().summary.total,display:$('permitResults').textContent.includes('TKN209USDT')};
};
window.checkClose40=()=>{
  const read=at=>{
    const r=currentFilterSnapshot(at).rows.find(x=>x.symbol==='TKN209USDT');
    return [r.ready,r.technical,r.state,r.dataIssue33];
  };
  return [read(window.clock+3999),read(window.clock+4000),read(window.clock)];
};
window.exportReports=async()=>{
  const captured={},save=downloadBlob;
  try{
    downloadBlob=async(name,blob)=>{captured[name]=JSON.parse(await blob.text())};
    const before=JSON.stringify(pullbackLab.report()), at=window.clock, oldCalls=calls.length;
    showDiagnostics();window.clock+=1000;
    try{const button=$('diagExport');await button.onclick({currentTarget:button});}finally{window.clock=at;$('diagClose').click();}
    const diag=captured['nobitex-v7.9.40-diagnostics.json'];
    const readOnly=before===JSON.stringify(pullbackLab.report())&&calls.length===oldCalls;
    await $('permitExport').onclick();
    const review=captured['nobitex-permissions-v40.json'];
    const records=diag.items.map(x=>x.row), samples=records.filter(r=>r.symbol&&['executionEligible','surveillanceEligible','technicalEntryTriggerDetected'].every(k=>typeof r[k]==='boolean'));
    const timeline=rows=>rows.map(r=>r.at);
    return {readOnly,fresh:Date.parse(diag.exportedAt)===at+1000&&diag.filters.at===at+1000,periods:diag.filters.periods,history:timeline(records),samples:timeline(samples),permits:timeline(diag.filters.permissions.rows),version:diag.appVersion,permissions:diag.filters.permissions.rows.length,lab:diag.pullback,same:JSON.stringify(diag.pullback)===JSON.stringify(review.pullback)};
  }finally{downloadBlob=save;}
};
window.finish=async()=>{window.clock+=600000;const get=fetchTimeframe;fetchTimeframe=async(c,k,p)=>{const result=await get(c,k,p);result.candles.at(-1).h=106;return result;};await refreshReview();await refreshReview();return {target:permitReview.report().summary.counts.target,calls:calls.filter(x=>x[0]==='TKN209USDT'&&x[1]==='5m').length}};
`;
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});try{
 let webResult;
 for(const root of ['web','www']){
  const mobile=root==='www',p=await b.newPage({serviceWorkers:'block',viewport:{width:mobile?390:1366,height:850}}),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  if(mobile)await p.addInitScript(()=>{window.androidBridge={};window.Capacitor={PluginHeaders:[],nativeCallback:()=>1,nativePromise:async()=>({})}});
  await p.route('**/*',r=>{const url=new URL(r.request().url());const path=root+url.pathname;if(url.origin!=='https://localhost'||!fs.existsSync(path))return r.abort();if(path.endsWith('/app.js'))return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(path,'utf8').replace("if(document.readyState==='loading')",setup+"\nif(document.readyState==='loading')")});return r.fulfill({path});});
  await p.goto('https://localhost/index.html');await p.waitForFunction(()=>window.initialized?.(),null,{timeout:7000});
  assert.equal(await p.locator('#tradeSessionMinutes').inputValue(),'30');
  assert.deepEqual(await p.evaluate(()=>inspectLab()),[true,true,'(0)']);
  assert.deepEqual(await p.evaluate(()=>seed()),{restored:54,valid:54,stale:false,calls:0,lookup:false});
  await p.evaluate(()=>{document.querySelector('#lookupSymbol').value='tkn210 / usdt';document.querySelector('#lookupForm').requestSubmit()});
  await p.waitForFunction(()=>!document.querySelector('#lookupButton').disabled,null,{timeout:10000});
  const found=await p.evaluate(()=>lookupState());assert.ok(found.ok,JSON.stringify(found));assert.equal(found.search,'NOT-IN-TABLE');assert.deepEqual(found.calls.map(x=>x[1]).sort(),['15m','1d','1h','4h','5m']);assert.ok(found.calls.every(x=>x[0]==='TKN210USDT'&&x[2]===35));
  const {states,...engine}=await p.evaluate(()=>compareEngine());
  console.log(root+' actual analysis of identical synthetic candles:',JSON.stringify(engine));
  assert.equal(engine.scanned,211);assert.equal(engine.valid,210);assert.equal(engine.additional,156);
  // Rank 55 lacks its last 1h bar despite a post-close fetch. It was scanned, not validated.
  assert.deepEqual(states.filter(([,valid])=>!valid).map(([symbol])=>symbol),['TKN54USDT']);
  if(!mobile)webResult=states;else assert.deepEqual(states,webResult);
  assert.equal(await p.evaluate(()=>checkLiveRows()),true,'live price, timestamp and reversal');
  const data=await p.evaluate(()=>stage());assert.deepEqual(data,{first:0,stable:true,out:{surveillance:[205,205],await:[4,4],technical:[3,3],ready:[1,1]},diag:{surveillance:[204,0],await:[4,0],technical:[3,1],ready:[1,1]},ledger:1,display:true});
  const live=[true,true,'ready',null];
  assert.deepEqual(await p.evaluate(()=>checkClose40()),[live,[false,false,null,'trigger'],live]);
  const reports=await p.evaluate(()=>exportReports());
  assert.equal(reports.version,'7.9.40');assert.equal(reports.permissions,1);assert.equal(reports.same,true);assert.equal(reports.readOnly,true);assert.equal(reports.fresh,true);
  assert.equal(reports.lab.simulation,true);assert.equal(reports.lab.source,'Nobitex');assert.equal(Object.keys(reports.lab.byPattern).length,6);
  assert.ok(reports.lab.byCause&&reports.lab.byStrategy&&reports.lab.performance&&reports.lab.profiles);
  assert.equal(reports.periods.timeZone,'Asia/Tehran');
  for(const [key,records] of Object.entries({history:reports.history,samples:reports.samples,permissions:reports.permits})){
    const sorted=records.filter(v=>Number.isFinite(v)&&v>0).sort((x,y)=>x-y);
    assert.deepEqual(reports.periods[key],{count:records.length,undated:records.length-sorted.length,startAt:sorted[0]??null,endAt:sorted.at(-1)??null});
  }
  assert.ok(reports.periods.permissions.startAt>0);
  console.log(root+': diagnostic JSON periods checked against exported records; pullback data match in both reports.');
  assert.deepEqual(await p.evaluate(()=>finish()),{target:1,calls:1});assert.deepEqual(errors,[]);
  console.log(root+'/index.html: PASS. Pullback observer & panel loaded, 54 fresh pairs restored without HTTP, stale pair excluded, out-of-filter search via five priority frames, stable DOM, quote timestamps and price reversals, synthetic 205/4/3/1 counts and rows, ancillary filter, single published permission after two quotes, single review observation.');await p.close();
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
