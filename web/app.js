

(function(){
'use strict';
function uiToast(message){let host=document.getElementById('appToastHost');if(!host){host=document.createElement('div');host.id='appToastHost';host.setAttribute('aria-live','polite');host.style.cssText='position:fixed;z-index:30000;bottom:74px;left:12px;right:12px;display:flex;justify-content:center;pointer-events:none';document.body.append(host);}const item=document.createElement('div');item.textContent=String(message||'');item.style.cssText='pointer-events:auto;max-width:560px;background:#182638;color:#f1f5f9;border:1px solid #49617a;border-radius:12px;padding:11px 15px;box-shadow:0 8px 24px #0008;font-size:.85rem;line-height:1.7';host.append(item);setTimeout(()=>item.remove(),4200);}
function uiAlert(message){const d=document.createElement('dialog');d.className='v4-dialog';d.innerHTML='<p class="app-dialog-message"></p><div class="v4-actions"><button type="button">متوجه شدم</button></div>';d.querySelector('.app-dialog-message').textContent=String(message||'');document.body.append(d);d.querySelector('button').onclick=()=>d.close();d.addEventListener('close',()=>d.remove());d.showModal();}
function uiConfirm(message){return new Promise(resolve=>{const d=document.createElement('dialog');d.className='v4-dialog';d.innerHTML='<p class="app-dialog-message"></p><div class="v4-actions"><button type="button" data-result="yes">تأیید</button><button type="button" data-result="no">انصراف</button></div>';d.querySelector('.app-dialog-message').textContent=String(message||'');document.body.append(d);d.querySelectorAll('[data-result]').forEach(b=>b.onclick=()=>{const answer=b.dataset.result==='yes';d.close();resolve(answer)});d.addEventListener('cancel',()=>resolve(false));d.addEventListener('close',()=>d.remove());d.showModal();});}
function uiPrompt(label,defaultValue=''){return new Promise(resolve=>{const d=document.createElement('dialog');d.className='v4-dialog';d.innerHTML='<form method="dialog" class="app-prompt-form"><label class="app-dialog-message"></label><input type="text" class="app-prompt-input" autocomplete="off"><div class="v4-actions"><button value="ok">ثبت</button><button value="cancel">انصراف</button></div></form>';const form=d.querySelector('form'),input=d.querySelector('input');d.querySelector('label').textContent=String(label||'');input.value=String(defaultValue??'');document.body.append(d);form.addEventListener('submit',e=>{if(e.submitter?.value==='cancel'){resolve(null);return;}resolve(input.value)});d.addEventListener('close',()=>{if(!d.returnValue)resolve(null);d.remove()},{once:true});d.showModal();input.focus();input.select();});}
window.NobitexDialogs=Object.freeze({alert:uiAlert,confirm:uiConfirm,prompt:uiPrompt,toast:uiToast});


// =========================================================
// CONFIG
// =========================================================
const NOBITEX_API = 'https://apiv2.nobitex.ir';
const COINGECKO_API = 'https://api.coingecko.com';
const WS_URL = 'wss://ws.nobitex.ir/connection/websocket';
const CG_TTL_MS = 6*3600*1000;
const TOP_LIMIT = 150;
const TICKER_REFRESH_MS = 60000; // REST recovery + market-universe refresh; live prices arrive by WebSocket
const RENDER_THROTTLE_MS = 800;
const DIRECT_TIMEOUT_MS = 12000;
const candlePace={timeoutMs:DIRECT_TIMEOUT_MS,pauseMs:0,fast:0};
const sourceSamples=new Map();
let nextPriorityRetry=0;
function failureKind(error){
  if(error?.status===429)return 'rate_limit';
  if(error?.status>=500)return 'upstream';
  if(error?.status>=400)return 'http';
  if(error?.kind)return error.kind;
  return 'data';
}
function sourceSample(id,market,started,error=null,limitMs=null){
  const at=Date.now(),elapsedMs=Math.max(0,at-started);
  const kind=error?failureKind(error):'ok';
  const sample={market,at,elapsedMs,limitMs,kind,status:error?.status||null};
  sourceSamples.set(id,sample);
  if(id!=='nobitex')return;
  // Adjust only candle transport. Never change quote freshness, risk, or the 429 circuit.
  if(kind==='timeout'||kind==='upstream'||(kind==='ok'&&elapsedMs>=6000)){
    if(kind!=='upstream')candlePace.timeoutMs=Math.min(30000,candlePace.timeoutMs+6000);
    candlePace.pauseMs=Math.min(4000,candlePace.pauseMs+1000);candlePace.fast=0;
  }else if(kind==='ok'&&elapsedMs<3000){
    if(++candlePace.fast>=6){
      candlePace.timeoutMs=Math.max(DIRECT_TIMEOUT_MS,candlePace.timeoutMs-6000);
      candlePace.pauseMs=Math.max(0,candlePace.pauseMs-1000);candlePace.fast=0;
    }
  }else candlePace.fast=0;
  if(candlePace.pauseMs)networkNext=Math.max(networkNext,at+candlePace.pauseMs);
}
// OHLC endpoint: cautious initial cadence; dynamic 429/backOff handling can widen it.
const NOBITEX_DEFAULT_INTERVAL_MS = 3200;
const NOBITEX_OHLC_INTERVAL_MS = 1600;
const NOBITEX_MAX_INTERVAL_MS = 10000;

const TIMEFRAMES = {
  '5m':  { label:'5m',  nobitex:'5',   seconds:300,   candles:500, weight:0.00 },
  '15m': { label:'15m', nobitex:'15',  seconds:900,   candles:500, weight:0.00 },
  '1h':  { label:'1H',  nobitex:'60',  seconds:3600,  candles:500, weight:0.40 },
  '4h':  { label:'4H',  nobitex:'240', seconds:14400, candles:500, weight:0.60 },
  '1d':  { label:'1D',  nobitex:'D',   seconds:86400, candles:500, weight:0.00 }
};
const MANDATORY_TFS = ['1h','4h'];
// آستانه‌های مشترک بین جدول اصلی، گزارش تصمیم و بک‌تست
const RULES = { trend:60, rsiMin:50, rsiMax:68, adxMin:20, adxPreferredMax:35 };

const STABLES = new Set([
  'USDT','USDC','DAI','FDUSD','PYUSD','TUSD','USDE','USDD','RLUSD','GHO','BFUSD','BUSD','USTC',
  'FRAX','USDP','GUSD','SUSD','LUSD','MIM','ALUSD','USDS','USD1','XAUT','PAXG','EURT','EURS'
]);

// =========================================================
// DOM
// =========================================================
const $ = id => document.getElementById(id);
const tableBody=$('tableBody'), loadingState=$('loadingState'), tableContainer=$('tableContainer');
const statusDot=$('statusDot'), statusText=$('statusText'), lastUpdateEl=$('lastUpdate');
const countBadge=$('countBadge'), analysisBadge=$('analysisBadge');
const trendFilter=$('trendFilter'), minScoreInput=$('minScore'), minRRInput=$('minRR');
const searchInput=$('searchInput'), hideStable=$('hideStable'), onlyConfirmed=$('onlyConfirmed');
const ichiFilter=$('ichiFilter');
const visibleCount=$('visibleCount'), refreshBtn=$('refreshBtn'), analysisStatus=$('analysisStatus');
const modalOverlay=$('detailModal'), modalClose=$('modalClose'), modalTitle=$('modalTitle');
const modalSub=$('modalSub'), modalGrid=$('modalGrid'), analysisText=$('analysisText');
const signalBadge=$('signalBadge'), tfDetailHost=$('tfDetailHost'), gateInfo=$('gateInfo');
const modalChart=$('modalChart'), chartTfLabel=$('chartTfLabel'), tfSelectors=$('tfSelectors');
const riskCard=$('riskCard'), riskGrid=$('riskGrid');
const fibCard=$('fibCard'), fibGrid=$('fibGrid');
const signalFilter=$('signalFilter'), diagBar=$('diagBar'), proxyBtn=$('proxyBtn');
const notifBtn=$('notifBtn'), testSoundBtn=$('testSoundBtn'), errorBar=$('errorBar');

// =========================================================
// STATE
// =========================================================
let allCoins = [];
let refreshInFlight = false;
let tickerTimer = null;
let analysisLoopRunning = false;
let analysisLoopShouldRun = false;
const analysisCache = new Map();
const opportunityState = new Map();
const opportunityInflight = new Map();
let opportunityRefreshBusy = false;
let opportunityRefreshTimer = null;
// Monitor snapshots use fresh market quotes plus cached 1h/4h candles; they do not generate OHLC requests.
const monitorPulseMap = new Map();
const monitorDiagnosticAt = new Map();
const triggerMonitorLastAt = new Map();
let triggerMonitorBusy = false;
let dailyMonitorBusy = false;
let nextDailyMonitorAt = 0;
const MONITOR_REFRESH_MS = 30000; // quote-only snapshots and dashboard refresh
const TRIGGER_MONITOR_REFRESH_MS = 4000; // rebuild rankings; the worker advances independently
let pendingMonitors=[],monitorWorkerBusy=false,lastOpportunityPass=0,lastMarketAttempt=0,lastSocketEvent=0;
let pageSuspended=false,monitorInitialized=false,nativeSyncBusy=false,nextNativeStart=0,lastPulseAck=0;
const monitorWaits=new Set();
let monitorGeneration=0;
const monitorHealth={lastPulseAt:0,lastSyncAt:0,bridgeTimeouts:0,lateDeadlines:0};
const scanHealth={lastAttemptAt:0,lastValidScanAt:0,lastValidSymbol:null,lastCandleReceived:{}};
const stages39={markets:{},owner:window.NobitexNativeBridge?.serviceOwned?'service':'page',savedAt:0};
function stage39(symbol,phase,at=Date.now()){
  if(!symbol)return;
  const item=stages39.markets[symbol]??={};item[phase]=at;
  if(at-stages39.savedAt<15000)return;
  stages39.savedAt=at;
  try{localStorage.setItem('nb39:'+stages39.owner,JSON.stringify(stages39))}catch{}
}
async function audit39(){
  let other=null;
  try{other=JSON.parse(LS('nb39:'+(stages39.owner==='page'?'service':'page'))||'null')}catch{}
  try{return {...await window.Signal39.report(),stages:[stages39,other]}}catch{return {error:'signal_store_unavailable',stages:[stages39,other]}}
}
// Native ticks also check these deadlines when Chromium throttles hidden timers.
function monitorDeadline(ms,expire){
  let active=true;
  const wait={due:Date.now()+ms,finish(){if(active){cancel();expire();}}};
  const timer=setTimeout(wait.finish,ms);
  function cancel(){active=false;clearTimeout(timer);monitorWaits.delete(wait);}
  if(isNativeAndroid())monitorWaits.add(wait);
  return cancel;
}
function nativeReply(request,ms=12000){
  let cancel;
  const timeout=new Promise((_,reject)=>{
    cancel=monitorDeadline(ms,()=>{monitorHealth.bridgeTimeouts++;reject(Error('مهلت پاسخ سرویس اندروید تمام شد'));});
  });
  return Promise.race([request,timeout]).finally(cancel);
}
function invalidateMonitorSync(){monitorGeneration++;nativeSyncBusy=false;lastPulseAck=0;}
const TRIGGER_MONITOR_SYMBOL_COOLDOWN_MS = 30000; // per-symbol guard; timeframe freshness remains authoritative
const STRICT_TRIGGER_FETCH_PRIORITY = 16; // after primary 1H/4H tiers, before low-priority universe tail
const TRIGGER_MONITOR_FETCH_PRIORITY = 12; // after strict triggers, before low-priority universe tail
const MONITOR_DIAGNOSTIC_MS = 5 * 60 * 1000;
const MAX_BACKGROUND_TRIGGER_JOBS = 1;
const DAILY_MONITOR_COOLDOWN_MS = 5 * 60 * 1000;
let sortState = { key:'rank', dir:'asc' };
let renderScheduled = false;
let modalChartInstance = null, modalChartResizeObserver = null;
let modalCurrentCoin = null, modalCurrentTf = null;
let lastAnalysisError = '', lastErrorKey = null;
const frameErrors=new Map(),frameIncidents=[];
function frameFailure(error,previous){
  const failures=Math.max(0,Number(previous?.failures)||0)+1,failedAt=Date.now();
  const kind=failureKind(error),fast=failures===1&&kind==='timeout';
  const delay=Math.max(fast?10:30*2**Math.min(4,failures-1),Number(error.retryAfter)||0);
  return {failedAt,failures,kind,httpStatus:error.status||null,limitMs:error.limitMs||null,retryAt:failedAt+delay*1000,networkError:String(error.message||'خطای دریافت').slice(0,240)};
}
function recordFrameError(coin,tfKey,rec,problem){
  const key=coin.nobitexSymbol+'|'+tfKey,prior=frameErrors.get(key);
  if(!problem&&!prior)return;
  if(problem){
    const at=rec?.failedAt||rec?.fetchedAt||Date.now(),retries=Math.max(0,(rec?.failures||1)-1);
    if(prior?.at===at&&prior.problem===problem)return;
    const time=new Date(at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'});
    const message=`${coin.symbol} ${tfKey}: ${problem} • ${time} تهران • تکرار ناموفق: ${retries}`;
    const incident={key,at,retries,problem,message,retryAt:rec?.retryAt||0,kind:rec?.kind||'unknown',httpStatus:rec?.httpStatus||null,limitMs:rec?.limitMs||null,severity:retries>=2?'persistent':'temporary'};
    frameErrors.delete(key);frameErrors.set(key,incident);frameIncidents.push(incident);
    eventLog(message);lastErrorKey=key;
  }else{
    frameErrors.delete(key);referenceCache.delete(key);
    const message=`دریافت نوبیتکس برای ${coin.symbol} ${tfKey} برقرار شد`;
    frameIncidents.push({key,at:Date.now(),resolved:true,message});eventLog(message,'info');
    if(lastErrorKey===key){
      lastErrorKey=Array.from(frameErrors.keys()).pop()||null;
      lastAnalysisError=frameErrors.get(lastErrorKey)?.message||'';
    }
  }
  if(frameIncidents.length>200)frameIncidents.shift();
}
function frameErrorScope(){
  const recent=new Set([...frameErrors.values()].filter(x=>Date.now()-x.at<=120000).map(x=>x.key.split('|')[0]));
  return recent.size>1?`خطای دریافت در ${recent.size} نماد طی دو دقیقه`:recent.size?'خطای دریافت در یک نماد طی دو دقیقه':'هشدار بررسی‌نشده';
}

// =========================================================
// HELPERS
// =========================================================
function num(v,fb=0){if(v===null||v===undefined||v==='')return fb;const n=Number(v);return Number.isFinite(n)?n:fb;}
function sleep(ms){
  if(!isNativeAndroid())return new Promise(resolve=>setTimeout(resolve,ms));
  return new Promise(resolve=>monitorDeadline(ms,resolve));
}
function escapeHTML(v){
  return String(v??'').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function formatPrice(p){
  if(!Number.isFinite(p)) return '—';
  if(p===0) return '0';
  if(p>=1000) return p.toLocaleString('en-US',{maximumFractionDigits:2});
  if(p>=1) return p.toFixed(4);
  if(p>=0.01) return p.toFixed(6);
  if(p>=0.0001) return p.toFixed(8);
  const exp=Math.floor(Math.log10(p));
  return (p/Math.pow(10,exp)).toFixed(3)+'e'+exp;
}
function formatChange(v){
  if(!Number.isFinite(v)) return '—';
  return (v>=0?'+':'')+v.toFixed(2)+'%';
}
function changeClass(v){
  if(!Number.isFinite(v)) return 'unknown';
  if(v>0.01) return 'positive';
  if(v<-0.01) return 'negative';
  return 'neutral';
}
function trendLabel(score){
  if(!Number.isFinite(score)) return { label:'در دسترس نیست', css:'pending' };
  if(score>=78) return { label:'صعودی قوی', css:'strong-bull' };
  if(score>=62) return { label:'صعودی', css:'bull' };
  if(score>=38) return { label:'خنثی', css:'neutral' };
  if(score>=22) return { label:'نزولی', css:'bear' };
  return { label:'نزولی قوی', css:'strong-bear' };
}
function scoreTone(s){
  if(!Number.isFinite(s)) return 'neutral';
  if(s>=62) return 'bull';
  if(s<=38) return 'bear';
  return 'neutral';
}
function ichiTone(s){
  if(!Number.isFinite(s)) return 'neutral';
  if(s>=62) return 'bull';
  if(s<=38) return 'bear';
  return 'neutral';
}
function tfBadge(data,key){if(!data)return `<span class="tf-badge pending" title="۵ دقیقه و روزانه هنگام بازکردن جزئیات دریافت می‌شوند">${key} · در صف/عندالطلب</span>`;const problem=data.networkError||data.error;const label=data.ready?Math.round(data.trendScore):data.candles?.length?'داده ناقص':'خطای داده';const cls=data.ready&&isTimeframeValid(data,data.tf)?trendLabel(data.trendScore).css:'pending';return `<span class="tf-badge ${cls}" title="${escapeHTML(problem||(()=>{const q=computeDataQuality(data.candles||[],data.tf||key);return `${q.bars} کندل؛ پوشش ${q.coveragePercent}٪؛ بیشترین شکاف ${q.maxGap}`})())}">${key} · ${label}${problem?' ⚠':''}</span>`;}
function ageBadge(updatedAt){
  if(!updatedAt) return `<span class="age-badge">—</span>`;
  const sec=Math.floor((Date.now()-updatedAt)/1000);
  let cls='fresh', label;
  if(sec<60) label=`${sec}s`; else if(sec<3600) label=`${Math.floor(sec/60)}m`; else label=`${Math.floor(sec/3600)}h`;
  if(sec>900) cls='old'; else if(sec>400) cls='stale';
  return `<span class="age-badge ${cls}">${label}</span>`;
}
async function nativeMarketResponse(path,timeoutMs,signal){
  // Keep the same deadline and response parser as fetch. A stalled bridge is not proof of disconnection.
  const started36=Date.now();
  const deadline=new Promise((_,reject)=>signal.addEventListener('abort',()=>{
    monitorHealth.lastMarketAbort={at:Date.now(),elapsedMs:Date.now()-started36,limitMs:timeoutMs};
    monitorHealth.bridgeTimeouts++;
    reject(Object.assign(new ApiError('مهلت پاسخ پل اندروید تمام شد',0,0),{kind:'bridge',limitMs:timeoutMs}));
  },{once:true}));
  const request=window.NobitexNativeBridge.nobitexMarket(path,timeoutMs).catch(error=>{
    const message=String(error?.message||error);
    const kind=navigator.onLine===false?'offline':/timed? ?out|timeout/i.test(message)?'timeout':
      /unknownhost|resolve host|connectexception|failed to connect|connection (?:reset|refused)|network is unreachable|no route to host|socketexception/i.test(message)?'network':'bridge';
    throw Object.assign(new ApiError('دریافت بومی نوبیتکس: '+message.slice(0,150),0,0),{kind,limitMs:timeoutMs});
  });
  const result=await Promise.race([request,deadline]);
  const status=Number(result?.status);
  if(!Number.isInteger(status)||status<100||status>599)throw Object.assign(new ApiError('پاسخ نامعتبر پل اندروید'),{kind:'bridge'});
  const headers=new Headers(result.headers||{});
  return {status,ok:status>=200&&status<300,headers,text:async()=>typeof result.data==='string'?result.data:JSON.stringify(result.data??null)};
}
async function fetchJSON(url,options={},timeoutMs=DIRECT_TIMEOUT_MS){const controller=new AbortController(),cancel=monitorDeadline(timeoutMs,()=>controller.abort());try{
  if(options.signal)options.signal.addEventListener('abort',()=>controller.abort(),{once:true});
  const response=options.nativeMarketPath?await nativeMarketResponse(options.nativeMarketPath,timeoutMs,controller.signal):await fetch(url,{...options,signal:controller.signal,cache:'no-store',credentials:'omit'});let data=null;
  if(options.nativeMarketPath||/^https:\/\/apiv2?\.nobitex\.ir\//.test(url)){
    const server=Date.parse(response.headers?.get?.('date')||'');
    if(Number.isFinite(server)&&typeof recovery32!=='undefined')recovery32.clockOffset=server-Date.now();
  }
  const rawText=await response.text();
  countTraffic(trafficSource(url),rawText);
  if(options.body&&typeof options.body==='string')countTraffic(trafficSource(url),options.body,true);
  const text=rawText.trim();
  try{data=JSON.parse(text)}catch(parseError){
    if(response.ok){
      const issue=!text?'پاسخ منبع خالی است':/^<(?:!doctype\s+html|html|head|body|title|div|script|!--)/i.test(text)?'به‌جای JSON صفحهٔ HTML دریافت شد':
        (/^[\[{]/.test(text)&&!/[\]}]$/.test(text))||/unexpected end|unterminated/i.test(parseError.message)?'پاسخ JSON احتمالاً ناقص است':'پاسخ منبع JSON معتبر نیست';
      throw new ApiError(issue,response.status||0,30);
    }
  }
  const bodyCode=String(data?.code||data?.errorCode||'');const bodyMessage=String(data?.message||data?.error||'');const bodyRateLimit=/TooManyRequests/i.test(bodyCode)||(/too many requests|تعداد درخواست.*بیش از/i.test(bodyMessage));if(!response.ok||response.status===429||bodyRateLimit){let retry=Number(data?.backOff);if(!Number.isFinite(retry)||retry<=0)retry=Number(response.headers.get('Retry-After'));if(!Number.isFinite(retry)||retry<=0){const t=Date.parse(response.headers.get('Retry-After')||'');retry=Number.isFinite(t)?Math.ceil((t-Date.now())/1000):30}retry=Math.max(1,Math.min(3600,retry));const status=(response.status===429||bodyRateLimit)?429:response.status;const detail=bodyMessage?': '+bodyMessage.slice(0,240):'';throw new ApiError(`${bodyCode||'HTTP '+status}${detail}`,status,retry,bodyCode||null)}return data}catch(e){
    if(e instanceof ApiError)throw e;
    if(controller.signal.aborted)throw Object.assign(new ApiError(`مهلت پاسخ منبع تمام شد (${timeoutMs/1000} ثانیه)`,0,0),{kind:'timeout',limitMs:timeoutMs});
    const offline=navigator.onLine===false;
    throw Object.assign(new ApiError(offline?'دستگاه وضعیت آفلاین گزارش می‌کند':'ارتباط شبکه یا دسترسی مرورگر به منبع برقرار نشد',0,30),{kind:offline?'offline':'network'});
  }finally{cancel()}}
function debounce(fn, ms){ let t; return (...a)=>{clearTimeout(t);t=setTimeout(()=>fn(...a),ms);}; }

function isNativeAndroid(){return window.NobitexNativeBridge?.isAndroid===true;}
function mayRunWhenHidden(){return !pageSuspended&&backgroundMonitorEnabled===true;}
let exitingMonitor=false, alertRevision=0, nativeServiceReady=false;
const webSession={startedAt:null,endedAt:null,previousStart:null,previousEnd:null};
function setWebSession(running){
  if(isNativeAndroid())return;
  if(running){
    if(webSession.startedAt&&!webSession.endedAt)return;
    if(webSession.endedAt){webSession.previousStart=webSession.startedAt;webSession.previousEnd=webSession.endedAt;}
    webSession.startedAt=Date.now();webSession.endedAt=null;
  }else if(webSession.startedAt&&!webSession.endedAt)webSession.endedAt=Date.now();
}
function scannerActive(){return !exitingMonitor&&!pageSuspended&&!analysisPaused&&(!document.hidden||mayRunWhenHidden());}
function updateNotificationButton(){
  notifBtn.classList.toggle('active',notif.enabled);
  notifBtn.textContent=notif.enabled?'🔔 اعلان فعال':'🔔 اعلان خاموش';
  notifBtn.setAttribute('aria-pressed',String(notif.enabled));
}
function updateBackgroundMonitorButton(){
  updateNotificationButton();
  const b=$('backgroundMonitorBtn');if(!b)return;
  if(isNativeAndroid()){
    b.disabled=true;
    b.textContent=exitingMonitor?'در حال خروج…':nativeServiceReady?'پایش پس‌زمینه فعال':'در انتظار اتصال به سرویس پایش';
    b.classList.toggle('active',nativeServiceReady&&!exitingMonitor);
    b.removeAttribute?.('aria-pressed');b.title='برای پایان پایش از «خروج و توقف پایش» استفاده کنید.';
    return;
  }
  b.textContent=backgroundMonitorEnabled?'⏱ پایش پس‌زمینه فعال':'⏱ پایش پس‌زمینه خاموش';
  b.classList.toggle('active',backgroundMonitorEnabled);
  b.setAttribute('aria-pressed',backgroundMonitorEnabled?'true':'false');
  b.title='پایش وب تا وقتی همین صفحه باز و مرورگر فعال باشد ادامه می‌یابد؛ پس از بستن تب یا توقف مرورگر متوقف می‌شود.';
}
function backgroundStatusText(){
  const processed=typeof scanProgress!=='undefined'?scanProgress.size:0;
  const total=typeof allCoins!=='undefined'?allCoins.length:0;
  const rate=typeof scanCompletedAt!=='undefined'?scanCompletedAt.filter(t=>Date.now()-t<60000).length:0;
  if(analysisPaused)return 'اسکن به انتخاب کاربر متوقف است';
  if(Date.now()<netCooldown)return 'وقفهٔ شبکه؛ ادامهٔ خودکار پس از پایان محدودیت';
  if(!marketHealthy||!total||Date.now()-Math.max(lastMarketAt,live.lastDataAt||0)>90000)return 'منتظر دادهٔ تازهٔ بازار؛ تلاش خودکار برای اتصال';
  return `بررسی ${processed}/${total} بازار؛ ${rate} نماد در دقیقه؛ صف ماشه: ${pendingMonitors.length}`;
}
async function restoreEntryAlerts(){
  const revision=++alertRevision,ln=window.Capacitor?.Plugins?.LocalNotifications;
  const current=()=>revision===alertRevision&&!exitingMonitor;
  if(LS('nb5:entryAlerts')==='0'){notif.disable();updateNotificationButton();return;}
  try{
    let permission=(await nativeReply(ln?.checkPermissions()))?.display;
    if(!current())return;
    if(permission?.startsWith('prompt')&&!LS('nb5:askedMonitorPermission')&&!document.hidden&&!window.NobitexNativeBridge.serviceOwned){
      LS('nb5:askedMonitorPermission','1');permission=(await nativeReply(ln.requestPermissions(),60000)).display;
    }
    if(!current())return;
    notif.enabled=permission==='granted';
    if(notif.enabled)LS('nb5:entryAlerts','1');
    updateNotificationButton();
  }catch(error){if(current())eventLog('بررسی مجوز اعلان ناموفق بود. پایش ادامه دارد.','info');}
}
async function exitAndroidMonitor(){
  if(exitingMonitor||!isNativeAndroid()||window.NobitexNativeBridge.serviceOwned)return;
  exitingMonitor=true;alertRevision++;invalidateMonitorSync();
  analysisLoopShouldRun=false;pendingMonitors=[];wsStop();
  const button=$('pauseBtn');button.disabled=true;updateBackgroundMonitorButton();
  try{await nativeReply(window.NobitexNativeBridge.exitMonitor());}
  catch(error){
    exitingMonitor=false;button.disabled=false;nextNativeStart=0;
    restoreBackgroundMonitor();monitorTick(true);uiAlert('خروج تأیید نشد؛ دوباره تلاش کنید.');
  }
}
async function restoreBackgroundMonitor(){
  const saved=LS(BACKGROUND_MONITOR_PREF);
  if(!isNativeAndroid()){
    backgroundMonitorEnabled=saved!=='0';
    if((LS('nb5:entryAlerts')??saved)==='1'&&window.Notification?.permission==='granted')notif.enabled=true;
    updateBackgroundMonitorButton();return;
  }
  if(nativeSyncBusy||exitingMonitor||pageSuspended||analysisPaused)return;
  // Session intent is independent of both notification permission and legacy pause preferences.
  backgroundMonitorEnabled=true;
  updateBackgroundMonitorButton();
  restoreEntryAlerts();
  const generation=++monitorGeneration;
  nativeSyncBusy=true;
  try{
    const bridge=window.NobitexNativeBridge,state=await nativeReply(bridge.getBackgroundMonitorStatus());
    if(generation!==monitorGeneration)return;
    nativeServiceReady=!!state.active;
    if(!state.active&&!document.hidden&&!bridge.serviceOwned){
      nextNativeStart=Date.now()+30000;
      await nativeReply(bridge.startBackgroundMonitor());
    }
  }catch(error){if(generation===monitorGeneration){nextNativeStart=Date.now()+30000;eventLog('بازیابی پایش اندروید ناموفق بود؛ '+(error?.message||error),'info');}}
  finally{if(generation===monitorGeneration){nativeSyncBusy=false;updateBackgroundMonitorButton();}}
}
async function setBackgroundMonitorEnabled(enabled){
  if(isNativeAndroid())return;
  enabled=!!enabled;
  if(enabled===backgroundMonitorEnabled)return;
  invalidateMonitorSync();
  if(enabled){
      backgroundMonitorEnabled=true;LS(BACKGROUND_MONITOR_PREF,'1');
      if(analysisPaused){analysisPaused=false;setWebSession(true);$('pauseBtn').textContent='⏸ توقف اسکن';}
      updateBackgroundMonitorButton();
      if(!document.hidden){refreshData();wsConnect();}
      eventLog('پایش پس‌زمینه وب فعال شد؛ برای ادامه پایش باید تب باز بماند و مرورگر آن را متوقف نکند.','info');
      uiAlert('پایش وب فعال شد. تا وقتی این تب باز است و مرورگر اجرای آن را متوقف نکرده، پایش ادامه می‌یابد؛ با بستن تب یا خروج از مرورگر، پایش و آلارم متوقف می‌شود.');
  }else{
    backgroundMonitorEnabled=false;LS(BACKGROUND_MONITOR_PREF,'0');updateBackgroundMonitorButton();
    if(document.hidden)wsStop();
    eventLog('پایش پس‌زمینه متوقف شد.','info');
  }
}
async function syncBackgroundMonitor(){
  if(!isNativeAndroid()||exitingMonitor||nativeSyncBusy||pageSuspended||!backgroundMonitorEnabled)return;
  const generation=++monitorGeneration;
  nativeSyncBusy=true;
  lastPulseAck=Date.now(); // throttle attempts even during a bridge outage
  try{
    const nativeState=await nativeReply(window.NobitexNativeBridge.getBackgroundMonitorStatus());
    if(generation!==monitorGeneration||!backgroundMonitorEnabled||analysisPaused||pageSuspended)return;
    if(nativeServiceReady!==!!nativeState.active){nativeServiceReady=!!nativeState.active;updateBackgroundMonitorButton();}
    if(!nativeState.active){
      if(!document.hidden&&!window.NobitexNativeBridge.serviceOwned&&Date.now()>=nextNativeStart){
        nextNativeStart=Date.now()+30000;
        await nativeReply(window.NobitexNativeBridge.startBackgroundMonitor());
      }
      return;
    }
    if(Date.now()-monitorHealth.lastPulseAt>=15000)await nativeReply(window.NobitexNativeBridge.updateBackgroundMonitorStatus(backgroundStatusText()));
    if(generation===monitorGeneration)monitorHealth.lastSyncAt=Date.now();
  }catch(error){if(generation===monitorGeneration)eventLog('ارتباط با سرویس پس‌زمینه قطع شد: '+(error?.message||error),'info');}
  finally{if(generation===monitorGeneration)nativeSyncBusy=false;}
}

// =========================================================
// NOTIFICATION + SOUND
// =========================================================
function webAlertProblem(){
 if(!['http:','https:'].includes(location.protocol)||!window.isSecureContext)return 'برای اعلان گوشی، فایل دانلودی را مستقیم باز نکنید. نشانی HTTPS برنامه را در مرورگر اصلی باز کنید.';
 if(!window.Notification||!navigator.serviceWorker)return 'اعلان در این مرورگر در دسترس نیست. در اندروید از Chrome و در آیفون از نسخه افزوده‌شده به صفحه اصلی با Safari در iOS 16.4 یا جدیدتر استفاده کنید.';
 if(Notification.permission==='denied')return 'اعلان مسدود است. در تنظیمات سایت، اعلان‌ها را مجاز کنید و در تنظیمات گوشی هم اجازه اعلان مرورگر را بررسی کنید.';
 return '';
}
async function webAlertRegistration(){
 const sw=navigator.serviceWorker;
 const registration=await sw.register('./sw.js');
 let timer;
 try{
 const reg=registration.active?registration:await Promise.race([sw.ready,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('sw timeout')),12000)})]);
 if(!reg.showNotification)throw Error('unsupported');
 return reg;
 }finally{clearTimeout(timer)}
}
const notif={enabled:false,soundEnabled:false,audioCtx:null,
 async enable(){const LN=isNativeAndroid()&&window.Capacitor?.Plugins?.LocalNotifications;if(LN){try{const p=await LN.requestPermissions();this.enabled=p.display==='granted'}catch(e){this.enabled=false;eventLog('مجوز اعلان بومی داده نشد','info')}return this.enabled}this.problem=webAlertProblem();if(this.problem)return false;
 try{if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted'){this.problem=webAlertProblem()||'مجوز صادر نشد. در تنظیمات سایت، اعلان‌ها را مجاز کنید.';return false;}
 await webAlertRegistration();this.enabled=true;
 }catch{this.enabled=false;this.problem='سرویس اعلان آماده نشد. اتصال اینترنت و انتشار کامل فایل‌های سایت از جمله sw.js را بررسی کنید.'}return this.enabled;},
 disable(){this.enabled=false;},
 async enableSound(){try{this.audioCtx??=new(window.AudioContext||window.webkitAudioContext)();await this.audioCtx.resume();this.soundEnabled=true;return true}catch(e){eventLog('فعال‌سازی صدا ناموفق بود: '+e.message);return false}},
 beep(type='buy',test=false){if(!this.audioCtx||(!this.soundEnabled&&!test))return;try{const ctx=this.audioCtx,now=ctx.currentTime,osc=ctx.createOscillator(),gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.type='sine';osc.frequency.setValueAtTime(type==='buy'?660:440,now);osc.frequency.setValueAtTime(type==='buy'?880:330,now+.12);gain.gain.setValueAtTime(.001,now);gain.gain.exponentialRampToValueAtTime(.06,now+.02);gain.gain.exponentialRampToValueAtTime(.001,now+.4);osc.start(now);osc.stop(now+.45)}catch(e){eventLog('پخش صدا مسدود شد','info')}},
 async notify(title,body,tag,type,symbol=''){
   if(type!=='buy'||!symbol)return 'unconfirmed';
   title='تأیید موقعیت ورود دریافت شد';body='';
   try{
     if(!this.enabled)return 'disabled';
     if(isNativeAndroid()){
       try{
         const response=await nativeReply(window.NobitexNativeBridge.notifyEntry({title,body,tag,symbol,confirmed:true}));
         if(response?.status!=='unavailable')return ['posted','permission','channel','unconfirmed'].includes(response?.status)?response.status:'unknown';
       }catch{
         // A rejected call can lose its reply after Android accepted the alert.
         return 'unknown';
       }
       eventLog('ارسال مستقیم اعلان ناموفق بود؛ تلاش با اعلان محلی','info');
       const local=window.Capacitor?.Plugins?.LocalNotifications;
       if(!local?.schedule)return 'unavailable';
       if(local.checkPermissions&&(await nativeReply(local.checkPermissions())).display!=='granted')return 'permission';
       try{
         await nativeReply(local.schedule({notifications:[{id:nextAlertId(),channelId:'nobitex_entry_alerts',title,body,extra:{symbol,signalId:tag}}]}));
         return 'scheduled';
       }catch{return 'unknown';}
     }else if(window.Notification?.permission==='granted'){
       const options={body,tag,icon:'./icon.svg',badge:'./icon.svg',requireInteraction:true,renotify:false,
         silent:this.soundEnabled,data:{symbol,tag,mobile:location.pathname.endsWith('/mobile-index.html')}};
       const reg=await webAlertRegistration();
       try{
         if(reg?.active&&reg.showNotification)await reg.showNotification(title,options);
         else{
           const n=new Notification(title,options);
           n.onclick=()=>{window.focus();n.close();requestAlertDetail(symbol,tag)};
         }
       }catch{eventLog('نتیجهٔ نمایش اعلان وب مشخص نیست؛ برای این مجوز دوباره ارسال نمی‌شود.','info');return 'unknown';}
       if(this.soundEnabled)this.beep('buy');
       return 'posted';
     }
     return 'permission';
   }catch{eventLog('اعلان ارسال نشد','info');return 'unavailable';}
 }
};

// Observe real Nobitex transport results, never scan progress or elapsed WebView heartbeats.
const linkWatch={offlineAt:null,failedAt:null,failures:0,posted:null,retryAt:0};
function displayConnectionLoss(lost){
  if(linkWatch.posted===lost)return;
  linkWatch.posted=lost;
  if(lost)eventLog('ارتباط نوبیتکس قطع است؛ دادهٔ تازه دریافت نمی‌شود.','info');
}
function resetLinkEvidence(){
  linkWatch.offlineAt=linkWatch.failedAt=null;
  linkWatch.failures=0;
}
function noteNobitexTransport(error=null){
  if(!isNativeAndroid())return;
  if(!error||error.status>0){
    // An HTTP response (including 429) proves connectivity, not fresh market data.
    resetLinkEvidence();
    if(linkWatch.posted!==false)displayConnectionLoss(false);
  }else if(scannerActive()&&notif.enabled&&['offline','network','timeout'].includes(error.kind)){
    linkWatch.failedAt??=Date.now();linkWatch.failures++;
  }
}
function checkAndroidLink(now){
  if(!isNativeAndroid())return;
  if(!notif.enabled||!scannerActive()){
    resetLinkEvidence();
    if(linkWatch.posted===true)displayConnectionLoss(false);
    return;
  }
  if(navigator.onLine===false)linkWatch.offlineAt??=now;
  else linkWatch.offlineAt=null;
  const offline=linkWatch.offlineAt!==null&&now-linkWatch.offlineAt>=30000;
  const failed=linkWatch.failures>=2&&now-linkWatch.failedAt>=30000&&
    (!live.ok||now-lastSocketEvent>90000);
  if(offline||failed)displayConnectionLoss(true);
}
// A permission dialog can resume Android before its promise resolves. Preserve an
// implicit OFF before prompting, so restoreEntryAlerts cannot infer an opt-in.
function preserveAlertChoiceForTest(){
  if(notif.enabled||LS('nb5:entryAlerts')!=null)return;
  alertRevision++;
  if(LS('nb5:entryAlerts','0')===null)throw Error('Cannot preserve alert preference');
}
// Manual only. No symbol, entry ledger or opportunity publishing.
async function sendTestNotification(){
  const title='اعلان آزمایشی نوبیتکس',body='این پیام فقط برای تست اعلان است و سیگنال ورود نیست.';
  const bridge=window.NobitexNativeBridge;
  if(exitingMonitor||bridge?.serviceOwned)return 'unavailable';
  if(isNativeAndroid()){
    const local=window.Capacitor?.Plugins?.LocalNotifications;
    if(!local?.schedule||!local.checkPermissions)return 'unavailable';
    let permission=(await nativeReply(local.checkPermissions()))?.display;
    if(permission?.startsWith('prompt')){
      preserveAlertChoiceForTest();
      permission=(await nativeReply(local.requestPermissions(),60000))?.display;
    }
    if(permission!=='granted')return 'permission';
    const {entryChannel}=await nativeReply(bridge.getBackgroundMonitorStatus());
    if(entryChannel==='channel'||entryChannel==='permission')return entryChannel;
    if(exitingMonitor||!['enabled','quiet'].includes(entryChannel))return 'unavailable';
    // Reserved ID outside nextAlertId's range. A new test replaces only a previous test.
    const id=2147483501;
    const result=await nativeReply(local.schedule({notifications:[{id,channelId:'nobitex_entry_alerts',title,body,extra:{test:true}}]}));
    if(!result?.notifications?.some(n=>n.id===id))throw Error('Missing test notification receipt');
    return entryChannel==='quiet'?'quiet':'sent';
  }
  if(window.isSecureContext===false)return 'insecure';
  const N=window.Notification;
  if(!N)return 'unsupported';
  let permission=N.permission;
  if(permission==='default'){
    preserveAlertChoiceForTest();
    permission=await N.requestPermission();
  }
  if(permission!=='granted')return 'permission';
  const options={body,tag:'nobitex-manual-test',icon:'./icon.svg',data:{test:true,mobile:location.pathname.endsWith('/mobile-index.html')}};
  const reg=await webAlertRegistration();
  if(reg?.active&&reg.showNotification)await reg.showNotification(title,options);
  else{
    const n=new N(title,options);
    n.onclick=()=>{window.focus();n.close();};
    n.onerror=()=>uiAlert('مرورگر نتوانست اعلان آزمایشی را نمایش دهد. مجوز سایت و تنظیمات سیستم را بررسی کنید.');
  }
  return 'sent';
}
async function testNotificationClick(event){
  if(!isNativeAndroid()&&webAlertProblem())return uiAlert(webAlertProblem());
  const button=event.currentTarget;
  if(button.disabled)return;
  const caption=button.textContent;button.disabled=true;button.textContent='در حال ارسال…';
  try{
    const result=await sendTestNotification();
    const messages={permission:isNativeAndroid()?'مجوز اعلان برنامه را از تنظیمات اندروید فعال کنید.':'مجوز اعلان سایت داده نشد. تنظیمات مرورگر را بررسی کنید.',
      channel:'کانال «هشدار موقعیت ورود» بسته است. در آمار فیلترها، «تنظیمات هشدار ورود» را باز کنید.',
      insecure:'تست اعلان وب به HTTPS یا نشانی محلی 127.0.0.1 نیاز دارد.',unsupported:'این مرورگر از اعلان وب پشتیبانی نمی‌کند.'};
    if(result==='sent')uiToast('درخواست تست ارسال شد. اعلان‌های دستگاه را بررسی کنید.');
    else if(result==='quiet')uiAlert('درخواست تست ارسال شد، اما کانال هشدار ورود بی‌صدا یا کم‌اهمیت است. فهرست اعلان‌ها را بررسی کنید.');
    else uiAlert(messages[result]||'سرویس اعلان در دسترس نیست.');
  }catch{uiAlert('ارسال اعلان آزمایشی تأیید نشد. مجوز اعلان و تنظیمات دستگاه را بررسی کنید.');}
  finally{button.disabled=false;button.textContent=caption;}
}
function installNotificationControl(){
  const test=$('testNotificationBtn');
  if(test){test.hidden=!!window.NobitexNativeBridge?.serviceOwned;if(!test.hidden)test.addEventListener('click',testNotificationClick);}
  notifBtn.title='فقط تأیید نهایی موقعیت ورود';
  if(!isNativeAndroid())return;
  if(testSoundBtn)testSoundBtn.title='فعال‌سازی و آزمایش صدا / قطع صدا';
  const button=document.createElement('button');button.type='button';button.className='refresh-btn';
  notifBtn.after(button);
    button.id='monitorChannelSettings';button.textContent='مخفی‌کردن اعلان پایش';
    button.onclick=async()=>{
      if(!await uiConfirm('در صفحهٔ بعد فقط دستهٔ «پایش پس‌زمینه نوبیتکس» را خاموش کنید. مجوز کلی اعلان و «هشدار موقعیت ورود» را روشن نگه دارید. پایش ادامه خواهد داشت.'))return;
      try{await window.NobitexNativeBridge.openMonitorChannelSettings();}
      catch(e){uiAlert(e?.message||'تنظیمات دسته‌های اعلان برنامه را در اندروید باز کنید.');}
    };
}
let lastAlertId=Date.now()%2147483000;
function nextAlertId(){lastAlertId=(lastAlertId+1)%2147483000;return lastAlertId;}
let pendingAlertSymbol='',alertWaitTimer;
function clearAlertRequest(){pendingAlertSymbol='';clearTimeout(alertWaitTimer);}
function resolveAlertDetail(){
  if(!pendingAlertSymbol)return;
  const mapped=coinBySym.get(pendingAlertSymbol)||allCoins.find(c=>c.nobitexSymbol===pendingAlertSymbol);
  if(!mapped)return;
  const coin=coinById.get(mapped.id)||mapped;
  if(coin.nobitexSymbol!==pendingAlertSymbol)return;
  clearAlertRequest();
  // A tap selects a market, never a saved decision or a price from the alert.
  openCoinDetail(coin).catch(()=>uiToast('باز کردن جزئیات ارز ناموفق بود.'));
  const box=$('detailModal')?.querySelector('.modal-box');if(box)box.scrollTop=0;
  uiToast('وضعیت فعلی «مجوز ورود» را بررسی کنید؛ ممکن است شرایط از زمان اعلان تغییر کرده باشد.');
}
function requestAlertDetail(symbol,signalId){
  if(typeof symbol!=='string'||!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol))return;
  if(typeof signalId==='string'&&signalId.startsWith(symbol+':')&&/^\d{1,15}$/.test(signalId.slice(symbol.length+1))){
    clearAlertRequest();return openSignals39(signalId,true);
  }
  clearAlertRequest();pendingAlertSymbol=symbol;
  resolveAlertDetail();
  if(!pendingAlertSymbol)return;
  uiToast(`در انتظار فهرست بازار برای ${symbol}…`);
  alertWaitTimer=setTimeout(()=>{
    clearAlertRequest();uiToast(`نماد ${symbol} در دسترس نیست. اتصال و فهرست بازار را بررسی کنید.`);
  },30000);
}
function inspectSignal39(s){
  const coin=allCoins.find(c=>c.nobitexSymbol===s.symbol),op=coin&&opportunityState.get(coin.id);
  const original=window.Signal39.evaluate(s.entry,s.target,s.stop,s.spread,s.policy,formatPrice,levelPrice);
  const reasons=[],age=Date.now()-coin?.quoteAt;
  if(!original||!(original.rr>=s.policy.minRR))reasons.push('نسبت ثبت‌شده زیر حد مجاز است');
  if(!prefs.costAssumptionsConfirmed)reasons.push('هزینه‌های فعلی تأیید نشده‌اند');
  if(!marketHealthy||!scannerActive()||navigator.onLine===false)reasons.push('پایش یا اتصال بازار تأیید نشده است');
  const fresh=age>=0&&age<=15000&&coin.bestAsk>=coin.bestBid&&coin.bestBid>0;
  const spread=fresh?(coin.bestAsk-coin.bestBid)/coin.bestBid:null;
  const current=fresh?window.Signal39.evaluate(coin.bestAsk,s.target,s.stop,spread,prefs,formatPrice,levelPrice):null;
  if(!fresh)reasons.push('مظنه تازه در دسترس نیست');
  else{
    if(spread>prefs.maxSpread)reasons.push('اسپرد بالاتر از سقف');
    if(!current||current.rr<prefs.minRR)reasons.push('قیمت یا نسبت خالص فعلی نامعتبر است');
    if(coin.bestAsk<s.low||coin.bestAsk>s.high)reasons.push('قیمت خارج از محدوده ورود');
  }
  if(!entryPresentation(op).allowed)reasons.push('مجوز زنده تأیید نشده',...(op?.reasons||[]));
  else if(op.triggerCandleAt!==s.candle||op.strategyId!==s.strategy||op.target!==s.target||op.stopLoss!==s.stop)reasons.push('کندل، راهبرد یا سطوح تحلیل تغییر کرده‌اند');
  return {original:original?.rr,current:current?.rr,ask:fresh?coin.bestAsk:null,bid:fresh?coin.bestBid:null,reasons};
}
async function openSignals39(id='',tap=false){
  const journal=window.Signal39;
  try{
    const {signals,events}=await journal.report(),s=signals.find(x=>x.id===id);
    if(id&&!s){uiAlert('سابقه اصلی این اعلان پیدا نشد؛ قیمت زنده جایگزین آن نمی‌شود.');return}
    const d=document.createElement('dialog');d.className='v4-dialog';d.style.maxHeight='85vh';d.style.overflowY='auto';
    const line=(text,tag='p')=>{const el=document.createElement(tag);el.textContent=text;d.append(el);return el};
    const button=(text,fn)=>{const b=line(text,'button');b.className='refresh-btn';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){uiAlert('خطا: '+e.message)}finally{b.disabled=false}}};
    const fmt=n=>Number.isFinite(n)?Number(n.toPrecision(8)):'—',time=t=>new Date(t).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'});
    button('بستن',()=>d.close());
    if(!s){
      line('دفتر محلی سیگنال و معامله','h3');if(!signals.length)line('هنوز سیگنالی ثبت نشده است.');
      for(const row of signals){button(row.symbol+' • '+time(row.at),()=>{d.close();return openSignals39(row.id)});line(row.id)}
    }else{
      const view=inspectSignal39(s),log=events.filter(e=>e.id===id);
      await journal.append(id,tap?'opened':'reviewed',view);
      button('همه سوابق',()=>{d.close();return openSignals39()});
      line('سند اولیه • مجوز فعال نیست','h3');line(id+' • '+time(s.at));
      line(`ورود ${levelPrice(s.entry)} | هدف ${levelPrice(s.target)} | توقف ${levelPrice(s.stop)}`);
      line(`نسبت ناخالص ${fmt(s.rrGross)} • خالص موتور ${fmt(s.rrNet)} • پس از کنترل دقت ${fmt(view.original)} • حداقل ${s.policy.minRR}`);
      line(`کارمزد خرید ${fmt(s.policy.feeRate*100)}٪ و فروش ${fmt(s.policy.sellFeeRate*100)}٪ • لغزش ${fmt(s.policy.slippageRate*100)}٪ • اسپرد ${fmt(s.spread*100)}٪`);
      line(`مقدار پیشنهادی ${fmt(s.quantity)} • سود احتمالی ${fmt(s.profitUSDT)} و زیان احتمالی ${fmt(s.lossUSDT)} تتر`);
      line('بررسی هنگام باز شدن • با هدف و توقف اولیه','h3');
      line(`قیمت خرید ${fmt(view.ask)} • نسبت خالص ${fmt(view.current)} • ${view.reasons.join('؛ ')||'برای تصمیم، تحلیل زنده را جداگانه بررسی کنید.'}`);
      button('بررسی مجدد',()=>{d.close();return openSignals39(id)});
      button('تحلیل زنده جداگانه',()=>{d.close();requestAlertDetail(s.symbol)});
      const trade=log.filter(e=>e.type==='trade').at(-1);
      line('معامله دستی • بدون ارسال سفارش','h3');
      if(trade){
        line(`ورود ${trade.entry} • مقدار خالص ${trade.quantity} • کارمزد خرید ${trade.buyFee} تتر`);
        if(trade.exit)line(`بسته • خروج ${trade.exit} • کارمزد فروش ${trade.sellFee} • نتیجه خالص ${fmt(trade.pnl)} تتر`);
        else line(view.bid?`باز • برآورد خالص در بهترین خریدار با کارمزد تنظیمی، بدون لغزش: ${fmt(journal.outcome(trade.entry,trade.quantity,trade.buyFee,view.bid,trade.quantity*view.bid*prefs.sellFeeRate))} تتر`:'باز • قیمت تازه موجود نیست');
      }
      async function record(close){
        const data=close?{entry:trade.entry,quantity:trade.quantity,buyFee:trade.buyFee}:{};
        const fields=close?[['exit','میانگین فروش کل مقدار (تتر)'],['sellFee','کل کارمزد فروش (تتر)']]:[['entry','میانگین خرید (تتر)'],['quantity','تعداد خالص دریافتی پس از کسر کارمزد ارزی'],['buyFee','کل کارمزد خرید به تتر (کارمزد ارزی × قیمت خرید)']];
        for(const [key,label] of fields){const raw=await uiPrompt(label);if(raw==null)return;
          const n=Number(raw);if(!raw.trim()||!Number.isFinite(n)||n<0||(!key.endsWith('Fee')&&!n))throw Error('عدد نامعتبر');data[key]=n}
        if(close)data.pnl=journal.outcome(data.entry,data.quantity,data.buyFee,data.exit,data.sellFee);
        if(!await uiConfirm(fields.map(([key,label])=>label+': '+data[key]).join(' • ')+' — فقط ثبت در دفتر؟'))return;
        await journal.append(id,'trade',data);d.close();await openSignals39(id);
      }
      if(!trade?.exit)button(trade?'ثبت فروش کامل':'ثبت خرید واقعی',()=>record(!!trade));
      line('رویدادها • زمان تهران','h3');
      const labels={persisted:'ثبت',requested:'درخواست اعلان',result:'پاسخ اعلان',opened:'باز شدن اعلان',reviewed:'بازبینی',cancelled:'لغو',trade:'ثبت معامله',invalidated:'ابطال'};
      for(const e of log)line([time(e.at),labels[e.type]||e.type,e.status,e.reason,e.reasons?.join('؛ ')].filter(Boolean).join(' • '));
    }
    d.onclose=()=>d.remove();document.body.append(d);d.showModal();
  }catch(e){uiAlert('خطا در خواندن یا ثبت دفتر: '+e.message)}
}
function installAlertNavigation(){
  const onError=()=>eventLog('ثبت دریافت لمس اعلان ناموفق بود','info');
  if(isNativeAndroid()){
    window.NobitexNativeBridge.onEntryTap(requestAlertDetail).catch(onError);
    window.Capacitor?.Plugins?.LocalNotifications?.addListener?.('localNotificationActionPerformed',
      e=>{if(e.notification?.extra?.test!==true)requestAlertDetail(e.notification?.extra?.symbol,e.notification?.extra?.signalId);}).catch(onError);
  }
  navigator.serviceWorker?.addEventListener('message',e=>{
    if(e.data?.type==='nobitex:entry')requestAlertDetail(e.data.symbol,e.data.signalId);
  });
  const url=new URL(location.href);
  if(url.searchParams.has('entrySymbol')){
    const symbol=url.searchParams.get('entrySymbol');url.searchParams.delete('entrySymbol');
    const signalId=url.searchParams.get('signalId');url.searchParams.delete('signalId');
    history.replaceState(history.state,'',url.href);requestAlertDetail(symbol,signalId);
  }
}

// =========================================================
// DATA LAYER — دریافت مستقیم و واسط اختصاصی
// =========================================================
const LS=(k,v)=>{try{ if(v===undefined) return localStorage.getItem(k); localStorage.setItem(k,v); }catch(e){ return null; }};
// The isolated service page accepts only fixed-host public Nobitex market requests.
// Do not change the user's proxy setting for the visible app.
let PROXY=window.NobitexNativeBridge?.serviceOwned?'':(LS('proxyUrl')||'').trim().replace(/\/+$/,'');
const BASES={nobitex:NOBITEX_API,coingecko:COINGECKO_API};
const diag={nobitex:'—',coingecko:'—',ws:'—',idb:'—'};
let coinById=new Map(), coinBySym=new Map();
let latestMarketStats=new Map();
function renderDiag(){netTimes=netTimes.filter(t=>Date.now()-t<60000);diagBar.textContent=`نوبیتکس REST: ${diag.nobitex} • رتبه: ${prefs.useCoinGecko?diag.coingecko:'حجم تتری'} • WS: ${diag.ws} • کندل زنده: ${live?.lastCandleAt?new Date(live.lastCandleAt).toLocaleTimeString('fa-IR'):'—'} • معاملات زنده: ${live?.lastTradeAt?new Date(live.lastTradeAt).toLocaleTimeString('fa-IR'):'—'} • کش: ${diag.idb} • درخواست ۶۰ثانیه: ${netTimes.length} • حداقل فاصله OHLC: ${Math.round(Math.max(NOBITEX_OHLC_INTERVAL_MS,circuits.nobitex.intervalMs||0))}ms • صف شبکه: ${networkQueue.length} • منتظر بررسی ماشه: ${pendingMonitors.length} • آخرین ارزیابی: ${lastOpportunityPass?new Date(lastOpportunityPass).toLocaleTimeString('fa-IR'):'—'}${netCooldown>Date.now()?' • وقفه: '+Math.ceil((netCooldown-Date.now())/1000)+'s':''}`;}
function setUniverse(list){
  allCoins=list;
  // Scanner priority follows 24h quote volume; the visible table order is unchanged.
  scanOrder=list.slice().sort((a,b)=>(num(b.volume,0)-num(a.volume,0)));
  const liveIds=new Set(list.map(c=>c.id));
  // A market stats refresh is not a new analysis round.
  for(const id of scanAttempted)if(!liveIds.has(id))scanAttempted.delete(id);
  if(!scanOrder.length){scanTier=0;scanRoundStartedAt=Date.now();lastScanRoundDurationMs=null;}
  for(const id of scanProgress.keys())if(!liveIds.has(id))scanProgress.delete(id);
  for(const id of scanRetryAt.keys())if(!liveIds.has(id))scanRetryAt.delete(id);
  for(const id of scanFailureCount.keys())if(!liveIds.has(id))scanFailureCount.delete(id);
  coinById=new Map(list.map(c=>[c.id,c]));
  coinBySym=new Map(list.map(c=>[c.nobitexSymbol,c]));
  if(pendingAlertSymbol)queueMicrotask(resolveAlertDetail);
}
async function apiReq(svc,path,opt={}){if(!BASES[svc])throw new ApiError('منبع داده نامعتبر است',400);const nativeMarket=svc==='nobitex'&&!PROXY&&isNativeAndroid()&&typeof window.NobitexNativeBridge.nobitexMarket==='function';
  const via=PROXY?'واسط اختصاصی':nativeMarket?'بومی اندروید':isLocalMode()?'محلی':'مستقیم';const url=PROXY?`${PROXY}/${svc}${path}`:nativeMarket?BASES[svc]+path:isLocalMode()?`/api/exchange?source=${svc}&path=${encodeURIComponent(path)}`:BASES[svc]+path;const key=opt.key||svc+':'+path;const intervalMs=Number.isFinite(opt.intervalMs)?opt.intervalMs:(svc==='nobitex'&&path.startsWith('/market/udf/history')?NOBITEX_OHLC_INTERVAL_MS:(svc==='nobitex'?NOBITEX_DEFAULT_INTERVAL_MS:1000));return requestJob(key,async signal=>{
    const history=svc==='nobitex'&&path.startsWith('/market/udf/history');
    const started=Date.now(),limit=history?candlePace.timeoutMs:DIRECT_TIMEOUT_MS;
    try{
      opt.onStart?.(started);
      const d=await fetchJSON(url,nativeMarket?{nativeMarketPath:path}:{signal},limit);
      if(svc==='nobitex')noteNobitexTransport();
      if(history)sourceSample('nobitex',key.slice(2),started,d?.s==='ok'&&d?.t?.length?null:Error('UDF'),limit);
      diag[svc]='✓ '+via;renderDiag();return d;
    }catch(error){
      if(svc==='nobitex')noteNobitexTransport(error);
      if(history)sourceSample('nobitex',key.slice(2),started,error,limit);
      diag[svc]='✗ '+via;eventLog(`${svc}: ${error?.message||error}`,history?'info':'error');renderDiag();throw error;
    }
  },opt.priority||0,svc,intervalMs,opt.shouldRun);}

// ---------- IndexedDB ----------
let idb=null; // Database key names remain on the legacy v4 namespace to preserve existing local data.
const memStore={candles:new Map(),meta:new Map(),scan_runs:new Map(),symbol_scans:new Map(),gate_events:new Map(),alert_events:new Map()};
function idbOpen(){return new Promise(resolve=>{let settled=false;const finish=(db)=>{if(settled){db?.close();return}settled=true;clearTimeout(timer);idb=db||null;diag.idb=db?'✓':'حافظه موقت';resolve()};const timer=setTimeout(()=>finish(null),2500);try{const request=indexedDB.open('nobitex-scalp-v4',3);request.onupgradeneeded=()=>{for(const s of ['candles','meta','scan_runs','symbol_scans','gate_events','alert_events'])if(!request.result.objectStoreNames.contains(s))request.result.createObjectStore(s,{keyPath:'key'})};request.onsuccess=()=>finish(request.result);request.onerror=request.onblocked=()=>finish(null)}catch{finish(null)}})}
function idbReq(store,mode,fn){
  return new Promise(res=>{
    try{
      const tx=idb.transaction(store,mode); const rq=fn(tx.objectStore(store));
      tx.oncomplete=()=>res(rq?rq.result:true); tx.onerror=tx.onabort=()=>res(undefined);
    }catch(e){ res(undefined); }
  });
}
async function dbGet(store,key){if(idb){const value=await idbReq(store,'readonly',o=>o.get(key));if(value!==undefined)return value}return memStore[store].get(key);}
async function dbPut(store,value){memStore[store].set(value.key,value);if(idb)return idbReq(store,'readwrite',o=>o.put(value));}
async function dbAll(store){if(idb){const values=await idbReq(store,'readonly',o=>o.getAll());if(Array.isArray(values))return values}return [...(memStore[store]?.values()||[])];}
async function dbPrune(){
  if(!idb) return;
  const limit=Date.now()-14*86400000;
  idbReq('candles','readwrite',o=>{ const c=o.openCursor(); c.onsuccess=()=>{ const cur=c.result; if(cur){ if((cur.value.fetchedAt||0)<limit) cur.delete(); cur.continue(); } }; return c; });
}

// ---------- Nobitex stats ----------
async function fetchNobitexMarketStats(shouldRun,onSend){
  let startedAt=Date.now();
  const data=await apiReq('nobitex','/market/stats?dstCurrency=usdt',{key:'nobitex:stats',priority:40,shouldRun,onStart:t=>{startedAt=t;onSend?.(t);}});
  if(data===SKIPPED_REQUEST)return null;
  if(data?.status!=='ok'||!data.stats)throw new ApiError('قالب آمار نوبیتکس نامعتبر است');
  return {stats:statsMap(data.stats,startedAt),startedAt};
}
function mergeMarketRefresh(stats,startedAt){
  // A newer full-market push also supersedes removals in an older REST reply.
  const result=new Map(live.lastDataAt>=startedAt?latestMarketStats:stats);
  for(const [base,st] of result){
    const c=coinBySym.get(st.symbol);
    if(!c)continue;
    if(c.marketClosed&&live.lastDataAt>=startedAt){result.delete(base);continue;}
    if(c.quoteAt>=startedAt&&c.quoteAt>=st.quoteAt){
      result.set(base,{...st,bestBid:c.bestBid,bestAsk:c.bestAsk,quoteAt:c.quoteAt});
    }
  }
  return result;
}

async function fetchTopCoins(){if(!prefs.useCoinGecko){diag.coingecko='غیرفعال؛ فهرست با حجم تتری';return null}const cached=await dbGet('meta','cgList');if(cached?.list&&Date.now()-cached.ts<CG_TTL_MS){diag.coingecko='✓ کش';return cached.list}try{const data=await apiReq('coingecko',`/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${TOP_LIMIT}&page=1&sparkline=false`,{priority:-1,key:'cg:rank'});if(!Array.isArray(data))throw new Error('رتبه‌بندی نامعتبر است');const list=data.map((c,i)=>({id:String(c.id),rank:c.market_cap_rank||i+1,symbol:String(c.symbol||'').toUpperCase(),name:String(c.name||c.symbol),marketCap:num(c.market_cap)}));await dbPut('meta',{key:'cgList',list,ts:Date.now()});return list}catch(e){diag.coingecko=cached?'کش قدیمی':'ناموفق؛ فهرست با حجم';return cached?.list||null}}

function coinFromMarketStat(s,rank=1,name=null){return{id:'nobitex:'+s.symbol,rank,symbol:s.base,name:name||s.base,marketRank:null,rankSource:'افزوده‌شده از بازار فعال نوبیتکس',price:s.lastPrice,dayOpen:s.dayOpen,change24h:s.change24h,volume:s.volumeQuote,high24h:s.high,low24h:s.low,bestBid:s.bestBid,bestAsk:s.bestAsk,nobitexSymbol:s.symbol,quoteAt:s.quoteAt||0,priceAt:s.priceAt||0}}
function buildUniverse(globalCoins,stats){const bySymbol=new Map(),duplicates=new Set();for(const c of globalCoins||[]){if(bySymbol.has(c.symbol))duplicates.add(c.symbol);else bySymbol.set(c.symbol,c)}const ranked=[...stats.values()].filter(s=>!s.isClosed&&s.lastPrice>0&&s.volumeQuote>0).sort((a,b)=>{const sa=(Number.isFinite(a.bestAsk)&&Number.isFinite(a.bestBid)&&a.bestAsk>=a.bestBid)?(a.bestAsk-a.bestBid)/((a.bestAsk+a.bestBid)/2):1;const sb=(Number.isFinite(b.bestAsk)&&Number.isFinite(b.bestBid)&&b.bestAsk>=b.bestBid)?(b.bestAsk-b.bestBid)/((b.bestAsk+b.bestBid)/2):1;const qa=Math.log1p(a.volumeQuote)*1.0-Math.min(sa,0.05)*180;const qb=Math.log1p(b.volumeQuote)*1.0-Math.min(sb,0.05)*180;return qb-qa||b.volumeQuote-a.volumeQuote});return ranked.map((s,i)=>{const g=duplicates.has(s.base)?null:bySymbol.get(s.base);return{...coinFromMarketStat(s,i+1,g?.name||null),marketRank:g?.rank||null,rankSource:'اولویت نقدشوندگی بازار نوبیتکس؛ رتبه جهانی تکمیلی'}})}
function augmentUniverseWithWatchlist(baseList,stats){const out=baseList.slice(),seen=new Set(out.map(c=>c.nobitexSymbol));for(const item of watchlist){const symbol=String(item.symbol||'').toUpperCase();if(seen.has(symbol))continue;const stat=stats.get(symbol.replace(/USDT$/,''));if(!stat||stat.isClosed||!(stat.lastPrice>0&&stat.volumeQuote>0))continue;out.push(coinFromMarketStat(stat,out.length+1,item.name||item.base));seen.add(symbol);}return out;}

// =========================================================
// OHLCV
// =========================================================
async function fetchNobitexOHLCV(symbol,tfKey,fromSec,priority=0){if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol)||!TIMEFRAMES[tfKey])throw new ApiError('نماد یا تایم‌فریم نامعتبر است',400);const now=Math.floor(Date.now()/1000),range=fromSec?`from=${fromSec}&to=${now}`:`countback=500&to=${now}`;const data=await apiReq('nobitex',`/market/udf/history?symbol=${symbol}&resolution=${TIMEFRAMES[tfKey].nobitex}&${range}`,{key:`N:${symbol}:${tfKey}`,priority});return normalizeNobitex(data,tfKey);}
async function receiveNobitexCandles(symbol,k,from,priority){
  const job=symbol+'|'+k,stored=care33.native.get(job);
  let bars;
  if(stored&&Date.now()-stored.at<90000&&stored.at<=Date.now()){
    care33.native.delete(job);
    try{const b=normalizeNobitex(stored.data,k),t=latestClosedCandleStart(k,Date.now(),b);
      if(!b.validation.invalid&&!b.validation.duplicates&&b.length>=80&&b.some(x=>x.t===t))bars=b;
    }catch{}
  }
  if(!bars)try{bars=await fetchNobitexOHLCV(symbol,k,from,priority);}
  catch(error){const text=String(error.message),kind=/resolve host|dns/i.test(text)?'DNS':/timeout|مهلت/i.test(text)?'timeout':/429|محدودیت/.test(text)?'rate':/داده ندارد/.test(text)?'no_data':'transport_or_response';
    care33.errors[kind]=(care33.errors[kind]||0)+1;care33.lastError={at:Date.now(),kind,job};throw error;}
  const at=Date.now();
  const last=bars.findLast(b=>b.t+TIMEFRAMES[k].seconds*1000<=at);
  if(last&&!bars.validation?.invalid&&!bars.validation?.duplicates){scanHealth.lastCandleReceived[k]={at,symbol,lastClosedStart:last.t};stage39(symbol,'candle_'+k,at);recovery32.lastGood=at;
    if(['5m','15m'].includes(k)&&last.t===latestClosedCandleStart(k,at,bars)&&last.t>(care33.seen.get(job)||0)){
      care33.seen.set(job,last.t);care33.progress=at;
    }
  }
  return bars;
}

function normalizeNobitex(data,tfKey){if(!data||data.s!=='ok')throw new Error(data?.s==='no_data'?'منبع برای این بازه داده ندارد':data?.errmsg||'پاسخ UDF نامعتبر است');if(!['t','o','h','l','c','v'].every(k=>Array.isArray(data[k])&&data[k].length===data.t.length))throw new Error('طول آرایه‌های OHLCV برابر نیست');const now=Date.now(),map=new Map();let invalid=0,duplicates=0;for(let i=0;i<data.t.length;i++){const b={t:num(data.t[i],NaN)*1000,o:num(data.o[i],NaN),h:num(data.h[i],NaN),l:num(data.l[i],NaN),c:num(data.c[i],NaN),v:num(data.v[i],NaN),tf:tfKey};if(![b.t,b.o,b.h,b.l,b.c,b.v].every(Number.isFinite)||!Number.isInteger(b.t)||b.t<=0||b.t>now+5000||b.l<=0||b.v<0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c)){invalid++;continue}if(map.has(b.t))duplicates++;map.set(b.t,b)}const out=[...map.values()].sort((a,b)=>a.t-b.t);Object.defineProperty(out,'validation',{value:{invalid,duplicates},enumerable:false});return out;}

function dropOpenCandleStrict(candles, tfKey, now=Date.now()){
  if(!candles.length) return [];
  const interval=TIMEFRAMES[tfKey].seconds*1000;
  return candles.filter(c => c.t + interval <= now);
}

function aggregate4hFrom1h(hourly,anchor4h=null){
  const bars=dropOpenCandleStrict(hourly,'1h'),groups=new Map(),H=3600000,Q=4*H;
  // Prefer the established 4H candle grid when a direct Nobitex series exists.
  // Otherwise use the sub-hour phase of the 1H feed (Nobitex UDF can emit :30 bars),
  // not the arbitrary first row of a countback response.
  const anchor=Array.isArray(anchor4h)&&anchor4h.length?anchor4h:[];
  const first4=Number(anchor[0]?.t),first1=Number(bars[0]?.t);
  const phase=Number.isFinite(first4)?((first4%Q)+Q)%Q:Number.isFinite(first1)?((first1%H)+H)%H:0;
  for(const b of bars){const start=phase+Math.floor((b.t-phase)/Q)*Q;if(!groups.has(start))groups.set(start,[]);groups.get(start).push(b)}
  const out=[];
  for(const [start,items] of [...groups.entries()].sort((a,b)=>a[0]-b[0])){
    items.sort((a,b)=>a.t-b.t);
    if(items.length!==4||items.some((b,i)=>b.t!==start+i*H)||start+Q>Date.now())continue;
    out.push({t:start,o:items[0].o,h:Math.max(...items.map(x=>x.h)),l:Math.min(...items.map(x=>x.l)),c:items[3].c,v:items.reduce((n,x)=>n+x.v,0),tf:'4h'});
  }
  return out.slice(-600);
}
const frameTasks=new Map();
async function fetchTimeframe(coin,tfKey,priority=0,force=false){
  const key=coin.nobitexSymbol+'|'+tfKey;
  if(frameTasks.has(key))return frameTasks.get(key);
  const task=loadTimeframe(coin,tfKey,priority,force);frameTasks.set(key,task);
  try{return await task;}finally{frameTasks.delete(key);}
}
async function loadTimeframe(coin,tfKey,priority=0,force=false,cacheOnly=false){
  const symbol=coin.nobitexSymbol,key=symbol+'|'+tfKey,ms=TIMEFRAMES[tfKey].seconds*1000,now=Date.now();
  let rec=await dbGet('candles',key),raw=[],validation={invalid:0,duplicates:0},networkError=rec?.networkError||null;
  try{raw=validateCachedCandles(rec?.candles||[],tfKey);validation=rec?.validation||raw.validation||validation}catch(e){eventLog(`${symbol} ${tfKey}: کش نامعتبر پاک‌سازی شد`)}
  let meta=frameMeta.get(key)||{},dq=computeDataQuality(raw,tfKey);
  if(cacheOnly&&(!rec?.fetchedAt||rec.source==='WebSocket'||networkError||rec.retryAt>now||meta.retryAt>now||validation.invalid||validation.duplicates||raw.validation?.invalid||raw.validation?.duplicates||raw.at(-1)?.t+ms>now))return null;
  // Compare the 1h-derived series with the cached direct 4h series.
  // Cache-only restoration never writes derived candles or resets retry metadata.
  if(!cacheOnly&&tfKey==='4h'){
    const oneHour=await dbGet('candles',symbol+'|1h');
    const hourly=validateCachedCandles(oneHour?.candles||[],'1h');
    const derived=aggregate4hFrom1h(hourly,!rec?.derivedFrom?raw:null),derivedQuality=computeDataQuality(derived,'4h');
    const directCandles=!rec?.derivedFrom?raw:[];
    const directQuality=computeDataQuality(directCandles,'4h');
    const useDerived=derivedQuality.usable&&(!directCandles.length||!directQuality.usable||derivedQuality.quality>directQuality.quality||
      (derivedQuality.quality===directQuality.quality&&derivedQuality.bars>directQuality.bars));
    if(useDerived){raw=derived;dq=derivedQuality;validation={invalid:0,duplicates:0};networkError=null;rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:oneHour?.fetchedAt||Date.now(),validation,networkError:null,derivedFrom:'1h',retryAt:0};await dbPut('candles',rec);meta={...meta,fetchedAt:rec.fetchedAt,retryAt:0,derivedFrom:'1h'};}
    else if(directCandles.length){raw=directCandles;dq=directQuality;}
    else if(derived.length){raw=derived;dq=derivedQuality;rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:oneHour?.fetchedAt||0,validation,networkError:null,derivedFrom:'1h'};}
  }
  // Request cadence is based on last successful fetch, not on candle timestamp alone.
  // Illiquid markets may legitimately omit no-trade intervals; do not refetch them on every scan cycle.
  const lastFetchAt=Math.max(Number(meta.fetchedAt)||0,Number(rec?.fetchedAt)||0);
  const retryAt=Math.max(Number(meta.retryAt)||0,Number(rec?.retryAt)||0);
  const needDirect4h=tfKey==='4h'&&!dq.usable&&(!rec?.candles?.length||!!rec?.derivedFrom);
  // A fetch made just before a candle closes must not postpone the next fetch
  // for a full timeframe. Fetch once after the newly closed interval is due.
  const newlyClosedBarPending=candleSeriesNeedsRefresh(raw,tfKey,now,lastFetchAt)||catchup32(raw,tfKey,now,lastFetchAt);
  // A legacy WebSocket-only cache is not a successful history fetch.
  const missingHistory=rec?.source==='WebSocket'&&raw.length<80;
  const due=force||missingHistory||!rec||!raw.length||needDirect4h||newlyClosedBarPending||((!!networkError)&&retryAt<=now)||(!networkError&&candleRefreshDue(raw,tfKey,now,lastFetchAt));
  if(cacheOnly&&(due||retryAt>now||networkError||validation.invalid||!dq.usable||dq.quality<prefs.minQuality||lastFetchAt!==rec.fetchedAt||lastFetchAt>now||raw.at(-1)?.t<latestClosedCandleStart(tfKey,now,raw)))return null;
  if(due&&retryAt<=now){
    try{
      if(tfKey==='4h'){
        const oneHour=await dbGet('candles',symbol+'|1h');const derived=aggregate4hFrom1h(validateCachedCandles(oneHour?.candles||[],'1h'),!rec?.derivedFrom?raw:null);const q=computeDataQuality(derived,'4h');
        const currentQ=computeDataQuality(raw,'4h');
        if(q.usable&&(!currentQ.usable||q.quality>currentQ.quality||(!rec?.derivedFrom&&q.quality===currentQ.quality&&q.bars>currentQ.bars))){raw=derived;dq=q;validation={invalid:0,duplicates:0};networkError=null;rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:oneHour?.fetchedAt||Date.now(),validation,networkError:null,derivedFrom:'1h',retryAt:0};await dbPut('candles',rec);meta={fetchedAt:rec.fetchedAt,retryAt:0,derivedFrom:'1h'};}
        else throw new ApiError('داده ۱ساعته برای به‌روزرسانی ۴ساعته کافی یا بهتر نیست؛ دریافت مستقیم ۴ساعته انجام می‌شود');
      } else {
        const full=force||raw.length<80||dq.coveragePercent<dq.minCoverage||dq.maxGap>dq.maxGapAllowed||dq.misaligned>0||validation.invalid>0;
        const fresh=await receiveNobitexCandles(symbol,tfKey,full?null:Math.floor((raw.at(-1).t-2*ms)/1000),priority);
        if(!fresh.length)throw new ApiError('منبع کندلی در این بازه برنگرداند');
        validation=fresh.validation||validation;const merged=new Map((full?[]:raw).map(c=>[c.t,c]));
        for(const c of fresh)if(c.t+ms<=Date.now())merged.set(c.t,c);
        raw=[...merged.values()].sort((a,b)=>a.t-b.t).slice(-600);networkError=null;
        if(['5m','15m'].includes(tfKey)&&raw.length){
          const at=Date.now(),expected=latestClosedCandleStart(tfKey,at,raw),close=expected+TIMEFRAMES[tfKey].seconds*1000;
          const log=queue35.candles;
          log.push({symbol,tfKey,close,receivedAfterCloseMs:at-close,current:raw.at(-1).t===expected});
          if(log.length>500)log.shift();
        }
        rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:Date.now(),validation,networkError:null,retryAt:0};await dbPut('candles',rec);meta={fetchedAt:rec.fetchedAt,retryAt:0};
      }
    }catch(e){
      // Fallback to direct 4h only when 1h aggregation cannot provide enough continuous history.
      let failureSource=e;
      if(tfKey==='4h'&&String(e.message).includes('دریافت مستقیم ۴ساعته')){
        try{
          const incremental=!force&&raw.length>=80&&!rec?.derivedFrom&&dq.usable&&!validation.invalid&&!validation.duplicates;
          const fresh=await receiveNobitexCandles(symbol,'4h',incremental?Math.floor((raw.at(-1).t-2*ms)/1000):null,priority);
          if(!fresh.length)throw new ApiError('داده مستقیم ۴ساعته موجود نیست');
          const merged=new Map((incremental?raw:[]).map(c=>[c.t,c]));
          for(const c of fresh)if(c.t+ms<=Date.now())merged.set(c.t,c);
          raw=[...merged.values()].sort((a,b)=>a.t-b.t).slice(-600);validation=fresh.validation||validation;networkError=null;
          rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:Date.now(),validation,networkError:null,retryAt:0};
          await dbPut('candles',rec);meta={fetchedAt:rec.fetchedAt,retryAt:0};failureSource=null;
        }catch(fallbackError){failureSource=fallbackError;}
      }
      if(failureSource){
        const failure=frameFailure(failureSource,rec);networkError=failure.networkError;
        rec={key,sym:symbol,tf:tfKey,candles:raw,fetchedAt:rec?.fetchedAt||Date.now(),validation,...failure};
        await dbPut('candles',rec);meta={...meta,retryAt:rec.retryAt,fetchedAt:rec.fetchedAt};
      }
    }
  }
  if(!cacheOnly)frameMeta.set(key,meta);raw=dropOpenCandleStrict(raw,tfKey);dq=computeDataQuality(raw,tfKey);const ready=dq.usable&&validation.invalid===0;
  if(!cacheOnly)recordFrameError(coin,tfKey,rec,networkError);
  // Warm only on an actual failure. Never wait for a third party in the scanner.
  if(networkError&&due&&retryAt<=now&&scannerActive()&&!document.hidden&&Date.now()>=nextReferenceWarmup&&referenceActive===0){
    nextReferenceWarmup=Date.now()+15000;
    requestReference(symbol,tfKey).catch(()=>{});
  }
  const problems=[networkError,...(validation.invalid?[`${validation.invalid} کندل نامعتبر حذف شد`]:[]),...(!dq.usable?[dataQualityMessage(dq)]:[])].filter(Boolean);
  return{candles:raw,source:networkError?'Nobitex / کش با خطا':tfKey==='4h'&&rec?.derivedFrom?'Nobitex / تجمیع ۱ساعته':'Nobitex',pair:symbol,ready,stale:!!networkError,networkError,validation,fetchedAt:rec?.fetchedAt||0,error:problems.join('؛ '),quality:dq};
}

// =========================================================
// INDICATORS
// =========================================================
function sma(values, period){
  if(!Array.isArray(values) || values.length<period) return null;
  let s=0; for(let i=values.length-period;i<values.length;i++) s+=values[i];
  return s/period;
}
function smaSeries(values, period){
  const out=Array(values.length).fill(null);
  if(values.length<period) return out;
  let s=0;
  for(let i=0;i<values.length;i++){ s+=values[i]; if(i>=period) s-=values[i-period]; if(i>=period-1) out[i]=s/period; }
  return out;
}
function emaSeries(values, period){
  const out=Array(values.length).fill(null);
  if(values.length<period) return out;
  let seed=0; for(let i=0;i<period;i++) seed+=values[i];
  let ema=seed/period; out[period-1]=ema;
  const k=2/(period+1);
  for(let i=period;i<values.length;i++){ ema=values[i]*k+ema*(1-k); out[i]=ema; }
  return out;
}
function rsiSeries(values,period=14){const out=Array(values.length).fill(null);if(values.length<=period)return out;let gain=0,loss=0;for(let i=1;i<=period;i++){const d=values[i]-values[i-1];gain+=Math.max(0,d);loss+=Math.max(0,-d)}gain/=period;loss/=period;const value=()=>gain===0&&loss===0?50:loss===0?100:100-100/(1+gain/loss);out[period]=value();for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];gain=(gain*(period-1)+Math.max(0,d))/period;loss=(loss*(period-1)+Math.max(0,-d))/period;out[i]=value()}return out;}
function trueRangeSeries(candles){
  const tr=Array(candles.length).fill(null);
  for(let i=0;i<candles.length;i++){
    if(i===0) tr[i]=candles[i].h-candles[i].l;
    else tr[i]=Math.max(candles[i].h-candles[i].l, Math.abs(candles[i].h-candles[i-1].c), Math.abs(candles[i].l-candles[i-1].c));
  }
  return tr;
}
function atrSeries(candles, period=14){
  const tr=trueRangeSeries(candles);
  const out=Array(candles.length).fill(null);
  if(candles.length<period) return out;
  let atr=0; for(let i=0;i<period;i++) atr+=tr[i]; atr/=period;
  out[period-1]=atr;
  for(let i=period;i<candles.length;i++){ atr=((atr*(period-1))+tr[i])/period; out[i]=atr; }
  return out;
}
function macdSeries(values){
  const e12=emaSeries(values,12), e26=emaSeries(values,26);
  const macd=Array(values.length).fill(null);
  let first=-1;
  for(let i=0;i<values.length;i++) if(e12[i]!==null&&e26[i]!==null){macd[i]=e12[i]-e26[i]; if(first===-1)first=i;}
  const signal=Array(values.length).fill(null);
  if(first>=0){
    const trimmed=macd.slice(first).map(v=>v??0);
    const sig=emaSeries(trimmed,9);
    for(let i=0;i<sig.length;i++) signal[first+i]=sig[i];
  }
  const hist=Array(values.length).fill(null);
  for(let i=0;i<values.length;i++) if(macd[i]!==null&&signal[i]!==null) hist[i]=macd[i]-signal[i];
  return {macd,signal,hist};
}
function adxSeries(candles,period=14){const n=candles.length,out=Array(n).fill(null);out.plusDI=Array(n).fill(null);out.minusDI=Array(n).fill(null);if(n<period*2)return out;let trs=0,ps=0,ms=0;const dx=[];for(let i=1;i<n;i++){const up=candles[i].h-candles[i-1].h,dn=candles[i-1].l-candles[i].l,tr=Math.max(candles[i].h-candles[i].l,Math.abs(candles[i].h-candles[i-1].c),Math.abs(candles[i].l-candles[i-1].c)),p=up>dn&&up>0?up:0,m=dn>up&&dn>0?dn:0;if(i<=period){trs+=tr;ps+=p;ms+=m}else{trs=trs-trs/period+tr;ps=ps-ps/period+p;ms=ms-ms/period+m}if(i>=period){const a=trs?ps/trs*100:0,b=trs?ms/trs*100:0;out.plusDI[i]=a;out.minusDI[i]=b;dx.push({i,v:a+b?100*Math.abs(a-b)/(a+b):0})}}if(dx.length<period)return out;let a=dx.slice(0,period).reduce((s,x)=>s+x.v,0)/period;out[dx[period-1].i]=a;for(let j=period;j<dx.length;j++){a=(a*(period-1)+dx[j].v)/period;out[dx[j].i]=a}return out;}
function bollinger(values, period=20, mult=2){
  const mid=smaSeries(values,period);
  const upper=Array(values.length).fill(null), lower=Array(values.length).fill(null);
  for(let i=period-1;i<values.length;i++){
    const m=mid[i]; let v=0;
    for(let j=i-period+1;j<=i;j++) v+=(values[j]-m)**2;
    const sd=Math.sqrt(v/period);
    upper[i]=m+mult*sd; lower[i]=m-mult*sd;
  }
  return {mid,upper,lower};
}

// =========================================================
// ✅ ICHIMOKU (ادغام‌شده و اصلاح‌شده)
// =========================================================
function ichimokuCalc(candles, tenkanP=9, kijunP=26, senkouBP=52){
  const n = candles.length;
  const H = candles.map(c=>c.h), L = candles.map(c=>c.l);
  const midLine = (period) => {
    const out = Array(n).fill(null);
    for(let i=period-1; i<n; i++){
      let hi=-Infinity, lo=Infinity;
      for(let j=i-period+1; j<=i; j++){
        if(H[j]>hi) hi=H[j];
        if(L[j]<lo) lo=L[j];
      }
      out[i] = (hi+lo)/2;
    }
    return out;
  };
  const tenkan = midLine(tenkanP);
  const kijun = midLine(kijunP);
  const senkouB = midLine(senkouBP);
  const senkouA = Array(n).fill(null);
  for(let i=0; i<n; i++){
    if(tenkan[i]!=null && kijun[i]!=null) senkouA[i] = (tenkan[i]+kijun[i])/2;
  }
  return { tenkan, kijun, senkouA, senkouB };
}

function ichimokuSignal(candles,ichi){const n=candles.length,i=n-1,j=i-26;if(n<78||ichi.senkouA[j]==null||ichi.senkouB[j]==null)return{score:50,labels:['برای ابر فعلی حداقل ۷۸ کندل لازم است'],cloudTop:null,cloudBot:null};const tk=ichi.tenkan[i],kj=ichi.kijun[i],pt=ichi.tenkan[i-1],pk=ichi.kijun[i-1],sa=ichi.senkouA[j],sb=ichi.senkouB[j],price=candles[i].c;const cloudTop=Math.max(sa,sb),cloudBot=Math.min(sa,sb);let score=50;const labels=[];if(pt<=pk&&tk>kj){score+=22;labels.push('تقاطع صعودی TK')}else if(pt>=pk&&tk<kj){score-=22;labels.push('تقاطع نزولی TK')}if(price>cloudTop){score+=15;labels.push('قیمت بالای ابر فعلی')}else if(price<cloudBot){score-=15;labels.push('قیمت زیر ابر فعلی')}else labels.push('قیمت داخل ابر فعلی');if(tk>kj)score+=8;else if(tk<kj)score-=8;if(sa>sb){score+=7;labels.push('ابر فعلی صعودی')}else if(sa<sb){score-=7;labels.push('ابر فعلی نزولی')}return{score:Math.max(0,Math.min(100,score)),labels,cloudTop,cloudBot,tenkan:tk,kijun:kj,senkouA:sa,senkouB:sb,futureA:ichi.senkouA[i],futureB:ichi.senkouB[i]};}

// =========================================================
// ✅ ZIGZAG + FIBONACCI (ادغام‌شده)
// =========================================================
function zigzagFib(candles,strength=3){if(candles.length<strength*2+4)return null;const pivots=[];for(let i=strength;i<candles.length-strength;i++){let high=true,low=true;for(let j=1;j<=strength;j++){if(candles[i].h<=candles[i-j].h||candles[i].h<=candles[i+j].h)high=false;if(candles[i].l>=candles[i-j].l||candles[i].l>=candles[i+j].l)low=false}if(high===low)continue;const p={i,price:high?candles[i].h:candles[i].l,type:high?'H':'L',confirmedAt:i+strength},last=pivots.at(-1);if(!last||last.type!==p.type)pivots.push(p);else if(p.type==='H'?p.price>last.price:p.price<last.price)pivots[pivots.length-1]=p;}if(pivots.length<2)return null;const a=pivots.at(-2),b=pivots.at(-1),hi=Math.max(a.price,b.price),lo=Math.min(a.price,b.price),range=hi-lo;if(range<=0)return null;const levels=[0,.236,.382,.5,.618,.786,1].map(p=>({p,label:(p*100).toFixed(p===0||p===1?0:1)+'%',price:b.price+(a.price-b.price)*p}));const last=candles.at(-1).c;let nearest=levels[0],dist=Infinity;for(const lv of levels){const d=Math.abs(last-lv.price)/last;if(d<dist){dist=d;nearest=lv}}return{pivots:pivots.slice(-12),hi,lo,range,levels,nearest,distToNearest:dist,dirUp:b.price>a.price,anchorStart:a,anchorEnd:b,nearestLabel:`${nearest.label} (${(dist*100).toFixed(2)}٪)`};}

// =========================================================
// PIVOTS & STRUCTURE (existing)
// =========================================================
function pivotIndices(candles, left=2, right=2){
  const highs=[],lows=[];
  for(let i=left;i<candles.length-right;i++){
    let hi=true,lo=true;
    for(let j=1;j<=left;j++){if(candles[i].h<=candles[i-j].h)hi=false;if(candles[i].l>=candles[i-j].l)lo=false;}
    for(let j=1;j<=right;j++){if(candles[i].h<=candles[i+j].h)hi=false;if(candles[i].l>=candles[i+j].l)lo=false;}
    if(hi)highs.push(i); if(lo)lows.push(i);
  }
  return {highs,lows};
}
function structureState(candles){
  const {highs,lows}=pivotIndices(candles,2,2);
  const h=highs.slice(-2), l=lows.slice(-2);
  if(h.length<2||l.length<2) return {state:'mixed',score:50,highs:h,lows:l};
  const hh=candles[h[1]].h>candles[h[0]].h;
  const hl=candles[l[1]].l>candles[l[0]].l;
  const lh=candles[h[1]].h<candles[h[0]].h;
  const ll=candles[l[1]].l<candles[l[0]].l;
  if(hh&&hl)return{state:'bullish',score:100,highs:h,lows:l};
  if(lh&&ll)return{state:'bearish',score:0,highs:h,lows:l};
  return{state:'mixed',score:50,highs:h,lows:l};
}
const DIVERGENCE_MAX_AGE_BARS={ '5m':144, '15m':96, '1h':48, '4h':42, '1d':60 };
function detectDivergence(candles, osc, tfKey='1h'){
  const {lows,highs}=pivotIndices(candles,2,2);
  const maxAge=DIVERGENCE_MAX_AGE_BARS[tfKey]||60;
  const freshPivot=i=>i>=Math.max(0,candles.length-1-maxAge);
  const vL=lows.filter(i=>osc[i]!==null&&freshPivot(i)).slice(-3);
  const vH=highs.filter(i=>osc[i]!==null&&freshPivot(i)).slice(-3);
  let bull=false,bear=false;
  if(vL.length>=2){const a=vL[vL.length-2],b=vL[vL.length-1];if(b-a>=5&&candles[b].l<candles[a].l&&osc[b]>osc[a])bull=true;}
  if(vH.length>=2){const a=vH[vH.length-2],b=vH[vH.length-1];if(b-a>=5&&candles[b].h>candles[a].h&&osc[b]<osc[a])bear=true;}
  return {bull,bear};
}
function candleReversal(candles){
  if(candles.length<3)return{score:0,labels:[]};
  const a=candles[candles.length-2],b=candles[candles.length-1];
  const body=Math.abs(b.c-b.o),range=Math.max(1e-12,b.h-b.l);
  const lower=Math.min(b.o,b.c)-b.l, upper=b.h-Math.max(b.o,b.c);
  const labels=[];let score=0;
  const hammer=b.c>b.o&&lower>=body*2&&upper<=body*0.8&&(body/range)<0.45;
  const engulf=b.c>b.o&&a.c<a.o&&b.o<=a.c&&b.c>=a.o;
  if(hammer){score=Math.max(score,65);labels.push('چکش');}
  if(engulf){score=Math.max(score,90);labels.push('پوشای صعودی');}
  return {score,labels};
}

// =========================================================
// DATA QUALITY
// =========================================================
function computeDataQuality(candles,tfKey,asOf=Date.now()){
  const interval=TIMEFRAMES[tfKey].seconds*1000,now=Number.isFinite(asOf)?asOf:Date.now();
  const bars=Array.isArray(candles)?candles:[];
  let gaps=0,maxGap=0,tail=bars.length?1:0,misaligned=0;
  for(let i=1;i<bars.length;i++){
    const delta=bars[i].t-bars[i-1].t;
    const steps=Math.max(1,Math.round(delta/interval));
    const deviation=Math.abs(delta-steps*interval);
    if(deviation>Math.max(60000,interval*.10))misaligned++;
    const missing=Math.max(0,steps-1);
    gaps+=missing;maxGap=Math.max(maxGap,missing);
    tail=missing===0&&deviation<=Math.max(60000,interval*.10)?tail+1:1;
  }
  const expected=bars.length>1?Math.max(bars.length,Math.round((bars.at(-1).t-bars[0].t)/interval)+1):bars.length;
  const coverage=expected?Math.min(1,bars.length/expected):0;
  const coveragePercent=Math.round(coverage*100);
  const ageSec=bars.length?Math.max(0,(now-(bars.at(-1).t+interval))/1000):Infinity;
  const freshnessLimitSec=TIMEFRAMES[tfKey].seconds*1.75;
  const freshness=ageSec<=freshnessLimitSec?100:0;
  const adequacy=Math.min(100,Math.round(bars.length/80*100));
  const structScore=coveragePercent;
  const quality=Math.round(adequacy*.40+structScore*.35+freshness*.25);
  const minCoverage=70,minBars=80,maxGapAllowed=4;
  const usable=bars.length>=minBars&&coveragePercent>=minCoverage&&maxGap<=maxGapAllowed&&misaligned===0&&freshness===100;
  let reason='';
  if(bars.length<minBars)reason=`فقط ${bars.length} از ${minBars} کندل معتبر دریافت شده است`;
  else if(coveragePercent<minCoverage)reason=`پوشش زمانی کندل‌ها ${coveragePercent}٪ است و حداقل ${minCoverage}٪ لازم است`;
  else if(maxGap>maxGapAllowed)reason=`بزرگ‌ترین فاصله تاریخچه ${maxGap} کندل است؛ حداکثر ${maxGapAllowed} کندل مجاز است`;
  else if(misaligned>0)reason=`${misaligned} فاصله زمانی نامنظم در تاریخچه وجود دارد`;
  else if(freshness===0)reason=`آخرین کندل بسته‌شده ${Math.round(ageSec/60)} دقیقه از زمان مورد انتظار عقب است`;
  return{quality,adequacy,structScore,freshness,gaps,maxGap,tail,bars:bars.length,expected,coverage,coveragePercent,misaligned,ageSec:Math.round(ageSec),freshnessLimitSec,minBars,minCoverage,maxGapAllowed,usable,reason};
}
function dataQualityMessage(dq){
  if(!dq)return 'کیفیت تاریخچه قابل محاسبه نیست';
  const bits=[`${dq.bars??0}/${dq.minBars||80} کندل معتبر`,`پوشش ${dq.coveragePercent??0}٪`,`بزرگ‌ترین شکاف ${dq.maxGap??0} کندل`];
  if(dq.freshness===0)bits.push('آخرین کندل قدیمی است');
  if(dq.misaligned)bits.push(`${dq.misaligned} فاصله نامنظم`);
  return (dq.reason||'تاریخچه برای محاسبه کافی نیست')+'؛ '+bits.join('؛ ');
}

// =========================================================
// TIMEFRAME ANALYSIS (با Ichimoku و Fibonacci)
// =========================================================
function analyzeTimeframe(candles, tfKey, source, asOf=Date.now()){
  const allCandles=dropOpenCandleStrict(candles,tfKey,asOf);candles=allCandles;const initialDQ=computeDataQuality(allCandles,tfKey,asOf);if(!initialDQ.usable)return{ready:false,tf:tfKey,candles:allCandles,candlesCount:allCandles.length,error:dataQualityMessage(initialDQ),dataQuality:initialDQ.quality,dataQualityDetail:initialDQ,analysisAsOf:asOf};
  const closes=candles.map(x=>x.c), volumes=candles.map(x=>x.v);
  const ema9=emaSeries(closes,9), ema20=emaSeries(closes,20), ema50=emaSeries(closes,50);
  const rsi=rsiSeries(closes,14), macd=macdSeries(closes), atr=atrSeries(candles,14);
  const adx=adxSeries(candles,14), bb=bollinger(closes,20,2);
  const struct=structureState(candles);
  const last=candles[candles.length-1], prev=candles[candles.length-2];
  const lastRsi=rsi.at(-1)??50, lastMacd=macd.macd.at(-1)??0;
  const lastSignal=macd.signal.at(-1)??0, lastHist=macd.hist.at(-1)??0;
  const lastADX=adx.at(-1)??0;
  const volumeSma=sma(volumes.slice(0,-1),20)||0;
  const volRatio=volumeSma>0?last.v/volumeSma:1;

  // ✅ Ichimoku
  const ichi = ichimokuCalc(candles);
  const ichiSig = ichimokuSignal(candles, ichi);

  // ✅ ZigZag + Fibonacci
  const fib = zigzagFib(candles, 3);

  const emaAlignment=(ema9.at(-1)>ema20.at(-1)&&ema20.at(-1)>ema50.at(-1))?100:
    (ema9.at(-1)<ema20.at(-1)&&ema20.at(-1)<ema50.at(-1))?0:50;
  const adxDirection=lastADX<20?50:(adx.plusDI?.at(-1)>adx.minusDI?.at(-1)?100:adx.plusDI?.at(-1)<adx.minusDI?.at(-1)?0:50);
  const rsiTrend=lastRsi>=60?100:(lastRsi<=40?0:50);
  const macdTrend=lastMacd>lastSignal?100:lastMacd<lastSignal?0:50;

  // ✅ وزن‌دهی جدید با ایچیموکو (۲۰٪)
  const trendScore=Math.round(
    emaAlignment*0.25 + struct.score*0.25 + adxDirection*0.10 +
    rsiTrend*0.10 + macdTrend*0.10 + ichiSig.score*0.20
  );

  const rsiDiv=detectDivergence(candles,rsi,tfKey);
  const macdDiv=detectDivergence(candles,macd.hist.map(v=>v??0),tfKey);
  const candle=candleReversal(candles);
  const recentLows=candles.slice(-40).map(x=>x.l);
  const pvLows=pivotIndices(candles,2,2).lows.slice(-8).map(i=>candles[i].l).filter(p=>p<=last.c);
  const support=pvLows.length?Math.max(...pvLows):Math.min(...recentLows);
  const supportDist=support>0?(last.c-support)/support:999;
  const supportSignal=supportDist<=0.015?100:(supportDist<=0.03?60:0);
  const ema20Last=ema20.at(-1), ema20Prev=ema20.at(-2);
  const reclaim=ema20Last&&ema20Prev&&prev&&prev.c<=ema20Prev&&last.c>ema20Last;
  const structureShift=struct.highs.length?last.c>candles[struct.highs.at(-1)].h:false;
  const volumeSignal=volRatio>=2?100:(volRatio>=1.5?70:(volRatio>=1.2?40:0));
  const bbLower=bb.lower.at(-1), bbMid=bb.mid.at(-1);
  const bandSignal=(bbLower&&last.c<=bbLower*1.015)?70:(bbMid&&last.c<bbMid?25:0);

  // سیگنال فیبوناچی: نزدیکی به 61.8٪ یا 78.6٪ حمایت
  let fibSignal = 0;
  if(fib && fib.nearest){
    if((fib.nearest.p === 0.618 || fib.nearest.p === 0.786) && fib.dirUp){
      fibSignal = fib.distToNearest <= 0.02 ? 70 : (fib.distToNearest <= 0.04 ? 40 : 0);
    } else if(fib.nearest.p === 0.5 && fib.distToNearest <= 0.02){
      fibSignal = 30;
    }
  }

  const reversalScore=Math.round(
    (rsiDiv.bull?100:0)*0.20 + (macdDiv.bull?100:0)*0.16 + candle.score*0.16 +
    volumeSignal*0.10 + supportSignal*0.10 + (structureShift?100:0)*0.10 +
    (reclaim?100:0)*0.05 + bandSignal*0.03 +
    fibSignal*0.05 + (ichiSig.score>=60?100:0)*0.05
  );
  const bearishReversalScore=Math.round(
    (rsiDiv.bear?100:0)*0.22 + (macdDiv.bear?100:0)*0.18 + (last.c<last.o?65:0)*0.18 +
    volumeSignal*0.12 + (supportDist>0.06?60:0)*0.12 + (struct.state==='bearish'?100:0)*0.10 +
    (last.c<ema20Last?60:0)*0.05 + (bb.upper.at(-1)&&last.c>=bb.upper.at(-1)*0.985?70:0)*0.03
  );

  const dq = computeDataQuality(allCandles, tfKey, asOf);
  const labels=[];
  // Ichimoku labels
  if(ichiSig.labels) labels.push(...ichiSig.labels);
  // Fib labels
  if(fib && fib.distToNearest <= 0.02 && fib.dirUp){
    if(fib.nearest.p === 0.618) labels.push('حمایت ۶۱.۸٪');
    if(fib.nearest.p === 0.786) labels.push('حمایت ۷۸.۶٪');
  }
  // سایر
  if(rsiDiv.bull)labels.push('واگرایی مثبت RSI');
  if(macdDiv.bull)labels.push('واگرایی مثبت MACD');
  if(candle.labels.length)labels.push(...candle.labels);
  if(volRatio>=1.5)labels.push('افزایش حجم');
  if(supportSignal>=60)labels.push('نزدیکی به حمایت');
  if(reclaim)labels.push('بازپس‌گیری EMA20');
  if(structureShift)labels.push('شکست ساختار');
  if(lastHist>0&&prev&&(macd.hist.at(-2)??0)<=0)labels.push('چرخش MACD');

  return {
    ready:true, tf:tfKey, candlesCount:candles.length, analysisAsOf:asOf,
    dataQuality:dq.quality, dataQualityDetail:dq,
    trendScore, trend:trendLabel(trendScore), reversalScore, bearishReversalScore,
    source, metrics:{
      rsi:lastRsi, adx:lastADX, plusDI:adx.plusDI?.at(-1)??null, minusDI:adx.minusDI?.at(-1)??null, atr:atr.at(-1)??0, volRatio,
      ema9:ema9.at(-1)??0, ema20:ema20Last??0, ema50:ema50.at(-1)??0,
      macd:lastMacd, signal:lastSignal, histogram:lastHist,
      structure:struct.state, structureScore:struct.score,
      bbUpper:bb.upper.at(-1)??0, bbMid:bbMid??0, bbLower:bb.lower.at(-1)??0,
      lastClose:last.c, lastHigh:last.h, lastLow:last.l,
      support, resistance: Math.max(...candles.slice(-40).map(x=>x.h)),
      // Ichimoku metrics
      ichimokuScore: ichiSig.score,
      ichimokuLabels: ichiSig.labels,
      tenkan: ichiSig.tenkan ?? 0,
      kijun: ichiSig.kijun ?? 0,
      cloudTop: ichiSig.cloudTop,
      cloudBot: ichiSig.cloudBot,
      // Ichimoku series (for chart)
      ichimokuSeries: ichi,
      // Fibonacci
      fib: fib
    },
    labels:labels.slice(0,10), lastTime:last.t, lastCandleTime:last.t, candles
  };
}

// =========================================================
// V7.0 DIAGNOSTICS: observer-only, does not alter strategy gates
// =========================================================
let diagnosticRunId='';
let diagnosticRunInitialized=false;
let diagnosticRunPending=false;
const diagnosticMemory=new Map();
const DIAGNOSTIC_LIMIT=1200;
function beginDiagnosticRun(){
  diagnosticRunId='scan-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);
  const row={key:diagnosticRunId,runId:diagnosticRunId,at:Date.now(),appVersion:'7.9.40',universeSize:allCoins.length,source:'local'};
  dbPut('scan_runs',row).catch(error=>eventLog('ثبت تاریخچه اجرای اسکن ناموفق بود: '+String(error?.message||error).slice(0,120),'info'));
  return diagnosticRunId;
}
function timeframeQualitySnapshot(tfMap,key,required=false){
  const frame=tfMap?.[key];
  if(!frame)return {tf:key,required,status:required?'not_loaded':'not_requested',valid:false,bars:0,minBars:80,coveragePercent:0,maxGap:null,misaligned:null,ageSec:null,freshnessLimitSec:TIMEFRAMES[key].seconds*1.75,quality:null,source:null,error:required?'تایم‌فریم اجباری هنوز دریافت نشده است':'این تایم‌فریم در این مرحله درخواست نشده است'};
  const candles=dropOpenCandleStrict(Array.isArray(frame.candles)?frame.candles:[],key);
  const q=computeDataQuality(candles,key,Number.isFinite(frame.analysisAsOf)?frame.analysisAsOf:Date.now());
  const valid=isTimeframeValid(frame,key);
  const status=valid?'valid':frame.networkError?'network_error':frame.stale?'stale':frame.validation?.invalid?'invalid_candles':!frame.ready?'quality_rejected':'invalid';
  return {tf:key,required,status,valid,bars:q.bars,minBars:q.minBars,expected:q.expected,coveragePercent:q.coveragePercent,gaps:q.gaps,maxGap:q.maxGap,misaligned:q.misaligned,ageSec:q.ageSec,freshnessLimitSec:q.freshnessLimitSec,quality:q.quality,usable:q.usable,source:frame.source||null,fetchedAt:frame.fetchedAt||0,lastCandleAt:candles.at(-1)?.t||null,error:frame.networkError||frame.error||q.reason||null};
}
function diagnosticGateRows(decision){
  return [...(decision?.rows||[]),...(decision?.risks||[])].map((g,i)=>({
    gateId:String(g.name||('gate-'+i)),orderIndex:i,value:g.val??null,threshold:g.need??'',
    passed:g.ok===true,known:g.ok===true||g.ok===false,hard:g.hard!==false
  }));
}
function blockerCategory(name){
  const s=String(name||'');
  if(/اعتبار داده|کیفیت داده|تایم.?فریم|کندل|دریافت داده/.test(s))return 'data';
  if(/نسبت سود|فضای سود|مقاومت|حمایت|هدف سود|محاسبه ریسک/.test(s))return 'risk_reward';
  if(/اسپرد|حجم|نقدشوندگی|بازار بسته|آمار خرید/.test(s))return 'liquidity';
  if(/روند|EMA|RSI|ADX|DI|MACD|ایچیموکو|ابر/.test(s))return 'trend_momentum';
  return 'other';
}
function recordDiagnosticSnapshot(coin,record){
  try{
    const runId=diagnosticRunId||beginDiagnosticRun();
    const decision=computeDecision(coin,record);
    const gates=diagnosticGateRows(decision);
    let hardChain=true;
    const events=gates.map(g=>{
      const independentPassed=g.known&&g.passed;
      // Soft gates remain visible as independent evidence but never break the hard-gate chain.
      let cumulativePassed=null;
      if(g.hard){hardChain=hardChain&&g.known&&g.passed;cumulativePassed=hardChain;}
      return {...g,runId,symbol:coin.nobitexSymbol,snapshotId:record?.snapshotId||null,at:Date.now(),independentPassed,cumulativePassed,reasonCode:g.known?(g.passed?'PASS':'FAIL'):'DATA_MISSING'};
    });
    const tfMap=record?.tfMap||{};
    const q1=timeframeQualitySnapshot(tfMap,'1h',true),q4=timeframeQualitySnapshot(tfMap,'4h',true),q1d=timeframeQualitySnapshot(tfMap,'1d',false);
    const triggerAssessment=publishOpportunity(coin,record),triggerStage=triggerAssessment.baseReady===true;
    const proximity=window.NobitexTradingSessionCore?.classifyOpportunityBuckets([triggerAssessment],prefs.minRR,{maxSpread:prefs.maxSpread,minVolume:prefs.minVolume})||{forming:[],nearEntry:[]};
    const publishedView=entryPresentation(triggerAssessment);
    const signalFilterBucket=publishedView.status==='surveillance-only'&&proximity.forming?.length?'near-watch-only':publishedView.status;
    const signalFilterReason=proximity.forming?.[0]?.proximityReason||(triggerAssessment.executionBlockers||[])[0]||(triggerAssessment.reasons||[])[0]||null;
    const q15=tfMap['15m']?timeframeQualitySnapshot(tfMap,'15m',true):null,q5=tfMap['5m']?timeframeQualitySnapshot(tfMap,'5m',true):null;
    const triggerProbeSample=record?.triggerProbe?.sampled===true;
    const triggerMonitorQueueState=record?.triggerMonitoring?.queueState||(triggerAssessment.surveillanceEligible?'queued':'ineligible');
    const triggerMonitorActive=record?.triggerMonitoring?.active===true&&triggerAssessment.surveillanceEligible===true;
    const triggerDataStatus=triggerStage?(q15?.valid&&q5?.valid?'valid':([q15,q5].some(x=>x&&(x.status==='network_error'||x.status==='stale'))?'fetch_or_stale_error':(!tfMap['15m']||!tfMap['5m']||q15?.status==='not_loaded'||q5?.status==='not_loaded'?'pending':'quality_rejected'))):triggerMonitorActive?(q15?.valid&&q5?.valid?'monitoring_valid':([q15,q5].some(x=>x&&(x.status==='network_error'||x.status==='stale'))?'monitoring_fetch_error':triggerMonitorQueueState==='fetching'?'monitoring_fetching':'monitoring_quality_rejected')):triggerMonitorQueueState==='ineligible'?'ineligible':triggerMonitorQueueState==='retry_wait'?'monitoring_retry_wait':triggerMonitorQueueState==='fetching'?'monitoring_fetching':triggerAssessment.surveillanceEligible?'queued':triggerProbeSample?(q15?.valid&&q5?.valid?'diagnostic_sample_valid':([q15,q5].some(x=>x&&(x.status==='network_error'||x.status==='stale'))?'diagnostic_sample_error':'diagnostic_sample_quality_rejected')):'not_eligible';
    const valid1h=q1.valid,valid4h=q4.valid,valid1d=q1d.valid;
    const firstHardBlock=events.find(x=>x.hard&&(!x.known||!x.passed));
    const firstSoftFailure=events.find(x=>!x.hard&&x.known&&!x.passed);
    const firstBlocker=(!valid1h||!valid4h)?'اعتبار داده اجباری ۱ساعته/۴ساعته':(firstHardBlock?.gateId||record?.mtf?.blockReasons?.[0]||null);
    const r=record?.risk;
    const hardBlockers=events.filter(x=>x.hard&&(!x.known||!x.passed)).map(x=>x.gateId);
    const dataStatus=valid1h&&valid4h?'valid':(!tfMap['1h']||!tfMap['4h'])?'not_loaded':([q1,q4].some(x=>x.status==='network_error'||x.status==='stale')?'fetch_or_stale_error':'quality_rejected');
    const rrStatus=!r?'risk_calculation_unavailable':Number.isFinite(r.rrNet)?(r.rrNet>=prefs.minRR?'valid':'below_minimum'):'no_valid_target';
    const row={key:runId+'|'+coin.nobitexSymbol+'|'+(record?.snapshotId||'legacy'),runId,symbol:coin.nobitexSymbol,base:coin.symbol,at:Date.now(),appVersion:'7.9.40',snapshotId:record?.snapshotId||null,snapshotMeta:record?.snapshotMeta||null,
      quoteAt:coin.quoteAt||0,quoteAgeMs:coin.quoteAt?Math.max(0,Date.now()-coin.quoteAt):null,
      monitorPrice:coin.bestAsk>0?coin.bestAsk:coin.price,monitorBid:coin.bestBid||null,monitorAsk:coin.bestAsk||null,
      monitorSpread:r?.spread??null,monitorVolume24h:coin.volume??null,monitorSupportDistancePct:monitorPulseMap.get(coin.id)?.snap?.supportDistancePct??null,monitorResistanceRoomPct:monitorPulseMap.get(coin.id)?.snap?.resistanceRoomPct??null,monitorObservedAt:monitorPulseMap.get(coin.id)?.snap?.at??null,marketQuoteObservedAt:Date.now(),
      candle1h:tfMap['1h']?.lastTime||null,candle4h:tfMap['4h']?.lastTime||null,
      valid1h,valid4h,dataStatus,quality1h:q1,quality4h:q4,quality1d:q1d,
      triggerStage,triggerMonitorActive,triggerMonitorQueueState,triggerMonitorAt:record?.triggerMonitoring?.at??null,triggerMonitorQueuedAt:record?.triggerMonitoring?.queuedAt??null,triggerMonitorEndedAt:record?.triggerMonitoring?.endedAt??null,triggerMonitorEndReason:record?.triggerMonitoring?.endReason??null,triggerMonitorAttemptCount:record?.triggerMonitoring?.attemptCount??0,triggerMonitorRetryAt:record?.triggerMonitoring?.retryAt??null,triggerMonitorStatus:record?.triggerMonitoring?.status??null,triggerProbeSample,triggerProbeAt:record?.triggerProbe?.at??null,triggerProbeStatus:record?.triggerProbe?.status??null,
      triggerDataStatus,valid15m:q15?.valid??null,valid5m:q5?.valid??null,quality15m:q15,quality5m:q5,
      opportunityState:triggerAssessment.state||'pending',signalFilterBucket,signalFilterReason,strategyCandidate:triggerAssessment.strategyCandidate===true,surveillanceEligible:triggerAssessment.surveillanceEligible===true,executionEligible:triggerAssessment.executionEligible===true,baseReady:triggerAssessment.baseReady===true,technicalEntryTriggerDetected:triggerAssessment.technicalTriggerReady===true,entryTriggerConditionsMet:triggerAssessment.triggerReady===true,entryTriggerStableConfirmed:publishedView.allowed,
      entryAuthorized:publishedView.allowed,triggerSetup:triggerAssessment.setup||null,triggerPattern:triggerAssessment.triggerPattern||null,triggerVolumeRatio:triggerAssessment.volumeRatio??null,triggerExplanation:triggerAssessment.entryReason||null,confirmationQuotes:triggerAssessment.candidateCount||0,firstConfirmationQuoteAt:triggerAssessment.firstCandidateQuoteAt||null,lastConfirmationQuoteAt:triggerAssessment.lastCandidateQuoteAt||null,
      opportunityScore:triggerAssessment.opportunityScore??null,tradeabilityScore:triggerAssessment.tradeabilityScore??null,rankingScore:triggerAssessment.rankingScore??null,tradeabilityReasons:triggerAssessment.tradeability?.reasons||[],surveillanceReasons:triggerAssessment.surveillanceReasons||[],executionBlockers:triggerAssessment.executionBlockers||[],strategyId:triggerAssessment.strategyId||null,strategy:triggerAssessment.strategy||null,
      candidateStrategies:(triggerAssessment.discovery?.modes||[]).map(x=>({id:x.id,label:x.label,score:x.score,legacyKind:x.legacyKind||null})),
      discoveryProfile:triggerAssessment.discovery?.discoveryProfile||null,legacyKind:triggerAssessment.discovery?.legacyKind||null,legacyTrendScore:triggerAssessment.discovery?.legacyTrendScore??null,legacyReversalScore:triggerAssessment.discovery?.legacyReversalScore??null,legacyBearishScore:triggerAssessment.discovery?.legacyBearishScore??null,
      opportunityReasons:triggerAssessment.reasons||[],pipelineStage:triggerAssessment.pipelineStage||null,pipelineStageLabel:triggerAssessment.pipelineStageLabel||null,formingOnly:triggerAssessment.formingOnly===true,formingStrategies:(triggerAssessment.discovery?.formingModes||[]).map(x=>({id:x.id,label:x.label,score:x.score,reason:x.reason})),discoveryScoreComponents:triggerAssessment.discovery?.scoreComponents||null,triggerLevel:triggerAssessment.triggerLevel??null,entryLow:triggerAssessment.entryLow??null,entryHigh:triggerAssessment.entryHigh??null,
      dailyStatus:q1d.status,dailyRequired:false,
      trend1h:tfMap['1h']?.trendScore??null,trend4h:tfMap['4h']?.trendScore??null,
      finalStatus:signalFilterBucket,legacyMtfStatus:record?.mtf?.signalKey||'unknown',monitorKey:record?.mtf?.monitorKey||null,
      monitorTier:record?.mtf?.monitorTier||null,monitorQualified:record?.mtf?.monitorQualified===true,
      monitorReasons:record?.mtf?.monitorReasons||[],decisionStatus:decision.cls,decisionTitle:decision.title,decisionCategory:decision.category||null,entryQuality:decision.entryQuality,
      rrNet:r?.rrNet??null,rrGross:r?.rrGross??null,rrStatus,rrUnavailableReason:r?.rrUnavailableReason||(r?null:riskCalculationUnavailableReason(coin,record)),
      entry:r?.entry??null,stopLoss:r?.stopLoss??null,target:r?.takeProfit??null,ceiling:r?.ceiling??null,spread:r?.spread??null,riskSnapshot:r?{entry:r.entry,stopLoss:r.stopLoss,target:r.takeProfit,ceiling:r.ceiling,spread:r.spread,rrNet:r.rrNet,tfKey:r.tfKey,snapshotId:record?.snapshotId||null}:null,
      support:r?.support??null,resistance:r?.ceiling??null,resistanceRoomPct:r?.resistanceRoomPct??null,
      valid1d,dailyState:q1d.status,
      supportSource:r?.supportSource??null,supportTouches:r?.supportTouches??0,supportStrength:r?.supportStrength??0,supportConfluence:r?.supportConfluence===true,
      resistanceSource:r?.resistanceSource??null,resistanceTouches:r?.resistanceTouches??0,resistanceStrength:r?.resistanceStrength??0,resistanceConfluence:r?.resistanceConfluence===true,
      adx4h:tfMap['4h']?.metrics?.adx??null,plusDI4h:tfMap['4h']?.metrics?.plusDI??null,minusDI4h:tfMap['4h']?.metrics?.minusDI??null,
      reversal1h:tfMap['1h']?.reversalScore??null,bearishReversal1h:tfMap['1h']?.bearishReversalScore??null,
      reversal4h:tfMap['4h']?.reversalScore??null,bearishReversal4h:tfMap['4h']?.bearishReversalScore??null,
      firstBlocker,firstBlockerCategory:blockerCategory(firstBlocker),allHardBlockers:hardBlockers,firstSoftBlocker:firstSoftFailure?.gateId||null,
      hardFailCount:events.filter(x=>x.hard&&x.known&&!x.passed).length,hardUnknownCount:events.filter(x=>x.hard&&!x.known).length,hardBlockerCount:hardBlockers.length,
      softFailCount:events.filter(x=>!x.hard&&x.known&&!x.passed).length,gateCount:events.length};
    diagnosticMemory.set(row.key,{row,events});
    while(diagnosticMemory.size>DIAGNOSTIC_LIMIT)diagnosticMemory.delete(diagnosticMemory.keys().next().value);
    // Store each evaluation and its gates as one unit. Legacy gate_events remain readable.
    dbPut('symbol_scans',{...row,gateRows:events}).catch(e=>eventLog('ثبت Snapshot نماد ناموفق: '+String(e?.message||e).slice(0,120),'info'));
    const buffer=memStore.symbol_scans;
    if(buffer.size>DIAGNOSTIC_LIMIT)buffer.delete(buffer.keys().next().value);
  }catch(e){eventLog('ثبت آمار تشخیصی ناموفق: '+e.message)}
}
let diagnosticLoad=null;
async function hydrateDiagnosticHistory(){
  try{
    if(!idb||diagnosticMemory.size>=DIAGNOSTIC_LIMIT)return;
    // Read bounded pages. Do not load the entire legacy gate store on mobile.
    let latest=[],after;
    for(;;){
      const batch=await idbReq('symbol_scans','readonly',o=>o.getAll(after?IDBKeyRange.lowerBound(after,true):undefined,100));
      if(!batch?.length)break;
      latest=latest.concat(batch).sort((a,b)=>b.at-a.at).slice(0,DIAGNOSTIC_LIMIT);
      after=batch.at(-1).key;if(batch.length<100)break;
    }
    const restored=[];
    for(let i=0;i<latest.length;i+=32){
      const part=await Promise.all(latest.slice(i,i+32).map(async ({gateRows,...row})=>{
        const prefix=row.key+'|';
        const events=gateRows||await idbReq('gate_events','readonly',o=>o.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')))||[];
        return {row,events:events.sort((a,b)=>a.orderIndex-b.orderIndex)};
      }));restored.push(...part);
    }
    const merged=new Map(restored.map(x=>[x.row.key,x]));
    for(const [k,x] of diagnosticMemory)merged.set(k,x);
    const recent=[...merged.values()].sort((a,b)=>a.row.at-b.row.at).slice(-DIAGNOSTIC_LIMIT);
    diagnosticMemory.clear();for(const x of recent)diagnosticMemory.set(x.row.key,x);
  }catch(e){diagnosticLoad=null;eventLog('بازیابی آمار تشخیصی ناموفق: '+e.message)}
}
function showDiagnostics(){
  const storedItems=[...diagnosticMemory.values()];
  // Keep diagnostics from the current v7 family; older schemas remain excluded.
  const items=storedItems.filter(x=>String(x.row?.appVersion||'').startsWith('7.'));
  const legacyCount=storedItems.length-items.length;
  const earlyCount=items.filter(x=>x.row?.monitorKey==='early'&&x.row?.monitorTier==='raw').length;
  const qualifiedCount=items.filter(x=>x.row?.monitorQualified===true).length;
  const symbols=new Set(items.map(x=>x.row?.symbol).filter(Boolean)).size;
  const runs=new Set(items.map(x=>x.row?.runId).filter(Boolean)).size;
  const authorizedRow=r=>r?.signalFilterBucket==='ready'&&r.opportunityState==='ready'&&r.executionEligible===true&&r.entryTriggerStableConfirmed===true&&r.entryAuthorized!==false;
  const authorizedItems=items.filter(x=>authorizedRow(x.row));
  const readyCount=authorizedItems.length;
  const triggeredSymbols=new Set(items.filter(x=>x.row?.technicalEntryTriggerDetected===true).map(x=>x.row.symbol)).size;
  const authorizedSymbols=new Set(authorizedItems.map(x=>x.row.symbol)).size;
  // Aggregate the compatible v7.9 snapshots with per-frame quality fields. Older records may not
  // contain per-timeframe quality fields and must not be treated as invalid data.
  const currentItems=items.filter(x=>String(x.row?.appVersion||'').startsWith('7.9.')&&typeof x.row?.valid1h==='boolean'&&typeof x.row?.valid4h==='boolean');
  const latestBySymbol=new Map();
  for(const item of currentItems){const r=item.row||{},s=r.symbol;if(!s)continue;const old=latestBySymbol.get(s);if(!old||(r.at||0)>(old.row?.at||0))latestBySymbol.set(s,item);}
  const latestRows=[...latestBySymbol.values()].map(x=>x.row);
  const latestValid=latestRows.filter(r=>r.valid1h===true&&r.valid4h===true).length;
  const latestDataInvalid=latestRows.length-latestValid;
  const latestSnapshotCoherent=latestRows.filter(r=>r.snapshotMeta?.dataCoherent===true).length;
  const latestSnapshotIncoherent=latestRows.filter(r=>r.snapshotMeta?.dataCoherent===false).length;
  const latestTrendBlocked=latestRows.filter(r=>r.firstBlockerCategory==='trend_momentum').length;
  const latestTargetBlocked=latestRows.filter(r=>r.rrStatus==='no_valid_target'||r.rrStatus==='below_minimum').length;
  const latestRiskCalcUnavailable=latestRows.filter(r=>r.rrStatus==='risk_calculation_unavailable').length;
  const latestDailyNotRequested=latestRows.filter(r=>r.dailyStatus==='not_requested').length;
  const latestTriggerRows=latestRows.filter(r=>r.triggerStage===true);
  const latestTrigger15Valid=latestTriggerRows.filter(r=>r.valid15m===true).length,latestTrigger5Valid=latestTriggerRows.filter(r=>r.valid5m===true).length;
  const latestTriggerBothValid=latestTriggerRows.filter(r=>r.valid15m===true&&r.valid5m===true).length;
  const latestProbeRows=latestRows.filter(r=>r.triggerProbeSample===true);
  const latestProbe15Valid=latestProbeRows.filter(r=>r.valid15m===true).length,latestProbe5Valid=latestProbeRows.filter(r=>r.valid5m===true).length;
  const latestProbeBothValid=latestProbeRows.filter(r=>r.valid15m===true&&r.valid5m===true).length;
  const latestScheduledMonitorRows=latestRows.filter(r=>r.triggerMonitorActive===true);
  const latestScheduledMonitorValid=latestScheduledMonitorRows.filter(r=>r.valid15m===true&&r.valid5m===true).length;
  const latestMonitorQueueCounts=latestRows.reduce((acc,r)=>{const k=r.triggerMonitorQueueState||'untracked';acc[k]=(acc[k]||0)+1;return acc;},{});
  const latestStrategyCounts=latestRows.filter(r=>r.strategyCandidate===true).reduce((acc,r)=>{const k=r.strategyId||'unknown';acc[k]=(acc[k]||0)+1;return acc;},{});
  const latestStaleMonitorCount=latestRows.filter(r=>r.triggerMonitorActive===true&&r.surveillanceEligible!==true).length;
  const latestSurveillanceRows=latestRows.filter(r=>r.surveillanceEligible===true);
  const latestExecutionEligible=latestRows.filter(r=>r.executionEligible===true);
  const latestTechnical=latestRows.filter(r=>r.technicalEntryTriggerDetected===true).length;
  const latestReadyCount=latestRows.filter(authorizedRow).length;
  const latestAuthorizedWaitCount=latestRows.filter(r=>r.signalFilterBucket==='await-trigger'&&r.opportunityState==='wait'&&r.executionEligible===true).length;
  const latestNearWatchCount=latestRows.filter(r=>r.signalFilterBucket==='near-watch-only').length;
  const latestSurveillanceOnlyCount=latestRows.filter(r=>r.signalFilterBucket==='surveillance-only').length;
  const latestMonitorRows=latestRows.filter(r=>Number.isFinite(r.monitorObservedAt));
  const latestProbeErrors=latestProbeRows.filter(r=>String(r.triggerProbeStatus||'').includes('error')).length;
  const gates=new Map();
  for(const item of items)for(const e of item.events){
    const g=gates.get(e.gateId)||{name:e.gateId,independent:0,known:0,cumulative:0,cumulativeKnown:0,seen:0,hard:e.hard!==false};
    g.seen++;if(e.known){g.known++;if(e.independentPassed)g.independent++;}
    if(e.hard){g.cumulativeKnown++;if(e.cumulativePassed===true)g.cumulative++;}
    gates.set(e.gateId,g);
  }
  const rows=[...gates.values()].map(g=>`<tr><td>${escapeHTML(g.name)}</td><td>${g.independent}/${g.known}</td><td>${g.hard?`${g.cumulative}/${g.cumulativeKnown}`:'— (فیلتر نرم)'}</td><td>${g.seen}</td></tr>`).join('');
  const countBy=field=>{const m=new Map();for(const x of items){const k=x.row?.[field]||'ثبت‌نشده';m.set(k,(m.get(k)||0)+1);}return [...m.entries()].sort((a,b)=>b[1]-a[1]).map(([k,n])=>`<tr><td>${escapeHTML(k)}</td><td>${n}</td><td>${items.length?((n/items.length)*100).toFixed(1):'0.0'}٪</td></tr>`).join('');};
  const blockerRows=countBy('firstBlocker'),softRows=countBy('firstSoftBlocker');
  const d=document.createElement('dialog');d.className='v4-dialog diagnostics-report';
  const filters=window.NobitexReview.diagnostics(currentFilterSnapshot(),items);
  filters.permissions=permitEvents?.report();
  filters.periods.latestBySymbol=window.NobitexReview.timeRange(latestRows);
  filters.periods.permissions=window.NobitexReview.timeRange(filters.permissions?.rows||[]);
  filters.periods.session=isNativeAndroid()?{state:'unknown'}:{...webSession,state:analysisPaused?'stopped':'running'};
  filters.alertsEnabled=notif.enabled;
  d.innerHTML=`<div class="v4-actions report-tools"><h3 tabindex="-1" autofocus>آمار فیلترها</h3><button type="button" id="diagExport">خروجی JSON</button><button type="button" id="diagClose">بستن</button></div>
  ${window.NobitexReview.diagnosticsHTML(filters,escapeHTML)}${permitEventsHTML(filters.permissions)}<details class="scan-detail"><summary>جزئیات اسکن و آخرین ارزیابی نمادها</summary>
  <div class="dr-note">${healthText32()}</div>
  <details><summary>عقب‌ماندگی هر بازار به تعداد کندل و مانع فعلی</summary>${healthRows32()}</details>
  <div class="dr-note"><b>وضعیت هنگام باز کردن گزارش:</b> ${escapeHTML(backgroundStatusText())} · آخرین تلاش اسکن: ${scanHealth.lastAttemptAt?quoteTimeLabel(scanHealth.lastAttemptAt)+' تهران':'—'} · آخرین اسکن با کندل‌های پایهٔ معتبر: ${scanHealth.lastValidScanAt?quoteTimeLabel(scanHealth.lastValidScanAt)+' تهران':'—'} · نماد با کندل پایهٔ عقب‌مانده یا دریافت‌نشده: ${filters.engine.missingOrLaggedBase} · درخواست در صف: ${filters.engine.requestsQueued}</div><div class="dr-note">${window.NobitexReview.rangeHTML('بازهٔ آخرین ارزیابی هر نماد',filters.periods.latestBySymbol)}<br><b>آخرین ارزیابی ذخیره‌شده برای ${latestRows.length} نماد</b><br>ماشه فنی ۵ و ۱۵ دقیقه: <strong id="diagTechnical">${latestTechnical}</strong> · منتظر تأیید نهایی با مجوز پایه: ${latestAuthorizedWaitCount} · مناسب ورود با تأیید نهایی: <strong id="diagReady">${latestReadyCount}</strong><br>در کل تاریخچه موجود: ${triggeredSymbols} نماد با ماشه فنی، ${authorizedSymbols} نماد با ورود تأییدشده (بدون تکرار).<br>ماشه فنی به‌تنهایی مجوز خرید نیست. برای وضعیت جاری، فیلترهای زنده را ببینید.</div><p>آمار تاریخی: ${items.length} Snapshot، ${runs} اجرای اسکن و ${symbols} نماد منحصربه‌فرد. نامزد خام پایش اولیه: ${earlyCount} Snapshot؛ نامزد واجد شرایط: ${qualifiedCount} Snapshot؛ سیگنال خرید تأییدشده: ${readyCount} Snapshot.</p><div class="dr-note"><b>وضعیت آخرین ارزیابی هر نماد (بدون شمارش تکراری):</b> داده معتبر ۱H و ۴H: ${latestValid}/${latestRows.length}؛ Snapshot هم‌تراز: ${latestSnapshotCoherent}؛ Snapshot ناهم‌تراز: ${latestSnapshotIncoherent}؛ داده اجباری نامعتبر/دریافت‌نشده: ${latestDataInvalid}؛ مانع روند/مومنتوم: ${latestTrendBlocked}؛ هدف یا فضای سود نامعتبر/ناکافی: ${latestTargetBlocked}؛ محاسبه ریسک انجام نشده: ${latestRiskCalcUnavailable}؛ داده روزانه در این مرحله درخواست نشده: ${latestDailyNotRequested}. تایم‌فریم روزانه شرط اجباری اسکن پایه نیست. نمادهای رسیده به مرحله ماشه واقعی: ${latestTriggerRows.length}؛ داده معتبر ۱۵m: ${latestTrigger15Valid}؛ داده معتبر ۵m: ${latestTrigger5Valid}؛ هر دو معتبر: ${latestTriggerBothValid}. نمادهای دارای پایش قیمت/اسپرد/حجم/فاصله سطوح: ${latestMonitorRows.length}؛ نمادهای صف پایش زمان‌بندی‌شده ۵m/۱۵m: ${latestScheduledMonitorRows.length}؛ هر دو تایم‌فریم معتبر: ${latestScheduledMonitorValid}؛ وضعیت صف: ${escapeHTML(JSON.stringify(latestMonitorQueueCounts))}؛ پایش فعالِ فاقد صلاحیت: ${latestStaleMonitorCount}؛ آخرین وضعیت فیلترها: ورود با تأیید نهایی ${latestReadyCount}، منتظر تأیید نهایی با مجوز پایه ${latestAuthorizedWaitCount}، فرصت نزدیک صرفاً برای پایش ${latestNearWatchCount}، پایش بدون نزدیکی به تأیید ${latestSurveillanceOnlyCount}؛ توزیع استراتژی: ${escapeHTML(JSON.stringify(latestStrategyCounts))}؛ نمونه تشخیصی قدیمی: ${latestProbeRows.length}؛ خطای نمونه قدیمی: ${latestProbeErrors}. پایش زمان‌بندی‌شده یا فرصت نزدیک به تأیید به‌تنهایی مجوز ورود نیست.</div></details>
  <details><summary>روش محاسبهٔ عبور از فیلترها</summary><p>عبور مستقل برای همه فیلترها محاسبه می‌شود. عبور تجمعی فقط زنجیره فیلترهای سخت را دنبال می‌کند؛ MACD فیلتر نرم است. ${legacyCount} Snapshot قدیمی کنار گذاشته شده است.</p></details>
  <h4>عملکرد تک‌تک فیلترها</h4><div style="max-height:38vh;overflow:auto"><table><thead><tr><th>فیلتر</th><th>عبور مستقل</th><th>عبور تجمعی سخت</th><th>تعداد ارزیابی</th></tr></thead><tbody>${rows||'<tr><td colspan="4">هنوز Snapshot کافی ثبت نشده است.</td></tr>'}</tbody></table></div><h4>اولین مانع سخت هر نماد (Snapshot تاریخی)</h4><div style="max-height:24vh;overflow:auto"><table><thead><tr><th>مانع</th><th>تعداد</th><th>سهم</th></tr></thead><tbody>${blockerRows}</tbody></table></div><h4>اولین مانع نرم</h4><div style="max-height:20vh;overflow:auto"><table><thead><tr><th>فیلتر نرم</th><th>تعداد</th><th>سهم</th></tr></thead><tbody>${softRows}</tbody></table></div><p>برای هر نماد در خروجی JSON، وضعیت اجباری ۱H/۴H، جزئیات پوشش، تعداد کندل، شکاف، تازگی، وضعیت اختیاری ۱D، علت نامعتبر بودن هدف سود و دسته مانع ثبت می‌شود. تاریخچه محلی فقط روی همین دستگاه نگهداری می‌شود.</p>`;
  document.body.append(d);d.querySelector('#diagClose').onclick=()=>d.close();
  const channelReady=installEntrySettings(d,filters);
  d.querySelector('#diagExport').onclick=async e=>{
    const button=e.currentTarget,caption=button.textContent;button.disabled=true;button.textContent='آماده‌سازی گزارش…';
    try{
      const entryChannel=await channelReady, at=Date.now();
      const exportItems=[...diagnosticMemory.values()].filter(x=>String(x.row?.appVersion||'').startsWith('7.'));
      const exportFilters=window.NobitexReview.diagnostics(currentFilterSnapshot(at),exportItems);
      exportFilters.permissions=permitEvents?.report();
      const latest=new Map();
      for(const {row} of exportItems)if(row.symbol&&String(row.appVersion).startsWith('7.9.')&&typeof row.valid1h==='boolean'&&typeof row.valid4h==='boolean'&&(!latest.has(row.symbol)||row.at>latest.get(row.symbol).at))latest.set(row.symbol,row);
      exportFilters.periods.latestBySymbol=window.NobitexReview.timeRange([...latest.values()]);
      exportFilters.periods.permissions=window.NobitexReview.timeRange(exportFilters.permissions?.rows||[]);
      exportFilters.periods.session=isNativeAndroid()?filters.periods.session:{...webSession,state:analysisPaused?'stopped':'running'};
      exportFilters.alertsEnabled=notif.enabled;
      const nativeHistory38=window.monitorHistory38?await Promise.race([window.monitorHistory38().catch(()=>null),new Promise(resolve=>setTimeout(()=>resolve(null),4000))]):null;
      const payload={audit39:await audit39(),nativeHistory38,backgroundProof37:window.backgroundProof37||null,health32:health32(at),format:'nobitex-v7-diagnostics',version:40,queue35:{...queue35,ageMs:Date.now()-queue35.since},appVersion:'7.9.40',audit33:{history:care33.history,progress:care33.progress,errors:care33.errors,lastError:care33.lastError,native:care33.nativeInfo,observations:care33.done,wsBytes:care33.bytes},pullback:pullbackLab?.report(),filters:exportFilters,androidMonitor:isNativeAndroid()?{...monitorHealth,entryChannel,enabled:backgroundMonitorEnabled,paused:analysisPaused,hidden:document.hidden}:null,exportedAt:new Date(at).toISOString(),frameAlerts:[...frameErrors.values()],frameIncidents:frameIncidents.slice(),sourceSamples:Object.fromEntries(sourceSamples),candlePace:{...candlePace},traffic:trafficSummary(),cooldownUntil:netCooldown,items:exportItems};
      await downloadBlob('nobitex-v7.9.40-diagnostics.json',new Blob([JSON.stringify(payload)],{type:'application/json'}));
    }catch{await uiAlert('ساخت گزارش ناموفق بود.');}finally{button.disabled=false;button.textContent=caption;}
  };
  d.addEventListener('close',()=>d.remove());d.showModal();
}
function installDiagnosticsButton(){
  if(document.getElementById('diagnosticsBtn'))return;
  const b=document.createElement('button');b.id='diagnosticsBtn';b.type='button';b.textContent='آمار فیلترها';
  const dock=document.getElementById('mobileActions');
  if(!dock)b.style.cssText='position:fixed;bottom:18px;right:18px;z-index:900;background:#1f5c87;color:white;border:1px solid #5598c4;border-radius:10px;padding:12px 16px;min-height:48px;font-weight:700;cursor:pointer;touch-action:manipulation;box-shadow:0 5px 20px #0008';
  b.onclick=async()=>{const text=b.textContent;b.disabled=true;b.textContent='بازیابی آمار…';try{await (diagnosticLoad??=hydrateDiagnosticHistory());showDiagnostics();}finally{b.textContent=text;b.disabled=false;}};
  (dock||document.body).prepend(b);
}

// =========================================================
// MTF AGGREGATION
// =========================================================
function aggregateMTF(tfMap,coin=null,risk=null){
  const ready=Object.keys(TIMEFRAMES).filter(k=>tfMap[k]?.ready);
  const valid=ready.filter(k=>TIMEFRAMES[k].weight>0&&isTimeframeValid(tfMap[k],k));
  const mandatoryReady=MANDATORY_TFS.every(k=>valid.includes(k));
  const h1Frame=tfMap?.['1h'],h4Frame=tfMap?.['4h'];
  const h1Last=Number(h1Frame?.lastTime)||0,h4Last=Number(h4Frame?.lastTime)||0;
  const f1=Number(h1Frame?.fetchedAt)||0,f4=Number(h4Frame?.fetchedAt)||0;
  const h1Close=h1Last+3600000,h4Close=h4Last+14400000;
  const frameCoherent=!!(h1Last&&h4Last&&h4Close<=h1Close&&h1Close-h4Close<=14400000);
  let trend=0,rev=0,bear=0,quality=0,w=0;
  for(const k of valid){const d=tfMap[k],weight=TIMEFRAMES[k].weight;trend+=d.trendScore*weight;rev+=d.reversalScore*weight;bear+=d.bearishReversalScore*weight;quality+=computeDataQuality(d.candles,k,Number.isFinite(d.analysisAsOf)?d.analysisAsOf:Date.now()).quality*weight;w+=weight;}
  const t=w?Math.round(trend/w):null,r=w?Math.round(rev/w):null,br=w?Math.round(bear/w):null;
  const h4=tfMap['4h'],h1=tfMap['1h'],m1=h1?.metrics,m4=h4?.metrics;
  const regimeOK=!!h4&&valid.includes('4h')&&h4.trendScore>=RULES.trend;
  const blocks=[];
  if(!mandatoryReady)blocks.push('۱ ساعت و ۴ ساعت باید تازه، معتبر و پیوسته باشند');
  if(!frameCoherent)blocks.push('زمان دریافت یا مرز بسته‌شدن تایم‌فریم‌های اصلی هم‌خوان نیست');
  if(!regimeOK)blocks.push('رژیم ۴ساعته برای خرید مناسب نیست');
  // نامزد خام برای رصد زودهنگام؛ این برچسب هرگز دروازه خرید را دور نمی‌زند.
  const earlyCandidate=mandatoryReady&&h4&&h1&&h4.trendScore>=25&&h1.trendScore>=45&&h4.bearishReversalScore<75&&h1.bearishReversalScore<75;
  const earlyChecks=[
    {id:'ema',label:'EMA9 بالاتر از EMA20 نیست',ok:!!m1&&m1.ema9>m1.ema20},
    {id:'rsi',label:'RSI خارج از محدوده ۴۵ تا ۷۰ است',ok:!!m1&&m1.rsi>=45&&m1.rsi<=70},
    {id:'di',label:'جهت DI چهارساعته صعودی نیست',ok:!!m4&&m4.adx>=RULES.adxMin&&m4.plusDI>m4.minusDI},
    {id:'cloud',label:'قیمت زیر کف ابر ایچیموکو است',ok:!!m1&&Number.isFinite(m1.cloudBot)&&m1.lastClose>=m1.cloudBot},
    {id:'volume',label:'حجم ۲۴ساعته کمتر از حداقل است',ok:Number.isFinite(coin?.volume)&&coin.volume>=prefs.minVolume},
    {id:'spread',label:'اسپرد بیشتر از حد مجاز یا نامشخص است',ok:Number.isFinite(risk?.spread)&&risk.spread<=prefs.maxSpread}
  ];
  const earlyQualified=!!earlyCandidate&&earlyChecks.every(x=>x.ok);
  const monitorReasons=earlyCandidate?earlyChecks.filter(x=>!x.ok).map(x=>x.label):[];
  let signal='در انتظار تأیید ورود',signalClass='hold',signalKey='await';
  if(!mandatoryReady){signal='داده اجباری ۱ساعته یا ۴ساعته ناقص/نامعتبر';signalClass='blocked';signalKey='insufficient';}
  else if(!regimeOK){signal='رد موقعیت خرید؛ روند ۴ساعته ضعیف است';signalClass='blocked';signalKey='blocked';}
  else if(h1.trendScore>=RULES.trend){signal='نامزد بررسی ورود در ۱ساعته';signalClass='strong-buy';signalKey='ready';}
  else if(t<=38&&br>=55){signal='رد موقعیت خرید؛ شواهد نزولی';signalClass='sell';signalKey='reject';}
  else if(h1.trendScore<50){signal='روند ۱ساعته برای ورود مناسب نیست';signalClass='sell';signalKey='unconfirmed';}
  else if(r>=60&&t>=50){signal='پولبک/برگشت در حال بررسی؛ تأیید لازم';signalClass='buy';signalKey='reversal';}
  else{signal='روند قابل قبول؛ تأیید روند کامل نیست';signalClass='hold';signalKey='await';}
  const allBull=valid.length>=2&&valid.every(k=>tfMap[k].trendScore>=62);
  const allBear=valid.length>=2&&valid.every(k=>tfMap[k].trendScore<=38);
  return{ready:mandatoryReady&&frameCoherent,tfCount:ready.length,validCount:valid.length,decisionValidCount:valid.filter(k=>MANDATORY_TFS.includes(k)).length,optionalReadyCount:ready.filter(k=>!MANDATORY_TFS.includes(k)).length,frameCoherent,trendScore:t,reversalScore:r,bearishReversalScore:br,label:trendLabel(t),quality:w?Math.round(quality/w):0,alignment:allBull?'صعودی همگرا':allBear?'نزولی همگرا':'مختلط',signal,signalClass,signalKey,monitorKey:earlyCandidate?'early':null,monitorTier:earlyCandidate?(earlyQualified?'qualified':'raw'):null,monitorQualified:earlyQualified,monitorReasons,monitorLabel:earlyCandidate?(earlyQualified?'نامزد واجد شرایط پایش اولیه':'نامزد خام پایش اولیه؛ هنوز شروط کیفیت را کامل نکرده') :null,gates:{dataValid:mandatoryReady,mandatoryReady,regimeOK},gateBlocked:blocks.length>0,gateReason:blocks.join('؛ '),source:ready.map(k=>`${k}:N`).join(' '),eligible:false};}



// =========================================================
// RISK ENGINE
// =========================================================
function levelsFor(entry,atr,low5,spreadRate=0){
  const stopLoss=Math.min(entry-atr*1.5,low5-atr*.15);
  if(!(stopLoss>0&&stopLoss<entry))return null;
  const sl=prefs.slippageRate,fee=prefs.feeRate,halfSpread=Math.max(0,Number.isFinite(spreadRate)?spreadRate/2:0);
  const buyCost=entry*(1+sl)/(1-fee),stopProceeds=stopLoss*(1-halfSpread)*(1-sl)*(1-(prefs.sellFeeRate??fee)),netRisk=buyCost-stopProceeds;
  if(!(netRisk>0))return null;
  return{stopLoss,buyCost,stopProceeds,netRisk,rawRisk:entry-stopLoss,halfSpread};
}
function clusterStructuralLevels(levels,entry,side){
  if(!levels.length)return null;
  const sorted=levels.slice().sort((a,b)=>a.price-b.price),clusters=[];
  for(const level of sorted){
    const tolerance=Math.max(entry*.004,(level.atr||0)*.35);
    let cluster=clusters.find(c=>Math.abs(c.weightedPrice/c.weight-level.price)<=Math.max(tolerance,c.tolerance));
    if(!cluster){cluster={items:[],weight:0,weightedPrice:0,tolerance};clusters.push(cluster);}
    const tfWeight=level.tf==='1d'?1.6:1;
    cluster.items.push(level);cluster.weight+=tfWeight;cluster.weightedPrice+=level.price*tfWeight;
    cluster.tolerance=Math.max(cluster.tolerance,tolerance);
  }
  const scored=clusters.map(c=>{
    const price=c.weightedPrice/c.weight,tfSet=[...new Set(c.items.map(x=>x.tf.replace('-range','')))];
    const recency=Math.max(...c.items.map(x=>x.at||0));
    const strength=c.items.length+(tfSet.length>1?2:0)+(c.items.some(x=>x.tf==='1d')?1:0);
    return{price,tf:tfSet.join('+'),at:recency,atr:Math.max(...c.items.map(x=>x.atr||0)),touches:c.items.length,timeframes:tfSet,strength,confluence:tfSet.length>1};
  });
  // Nearest overhead supply / nearest underlying demand remains the conservative selection.
  return side==='support'?scored.filter(x=>x.price<entry).sort((a,b)=>b.price-a.price||b.strength-a.strength)[0]||null:
    scored.filter(x=>x.price>entry).sort((a,b)=>a.price-b.price||b.strength-a.strength)[0]||null;
}
function findStructuralLevels(tfMap,entry){
  const supports=[],resistances=[];
  for(const tfKey of ['4h','1d']){
    const d=tfMap?.[tfKey];if(!d?.ready||!isTimeframeValid(d,tfKey)||!Array.isArray(d.candles)||d.candles.length<10)continue;
    const candles=d.candles.slice(-(tfKey==='1d'?120:160));
    const pivots=pivotIndices(candles,2,2),atr=Number.isFinite(d.metrics?.atr)?d.metrics.atr:0;
    for(const i of pivots.lows){const p=candles[i].l;if(Number.isFinite(p)&&p>0&&p<entry)supports.push({price:p,tf:tfKey,at:candles[i].t,atr});}
    for(const i of pivots.highs){const p=candles[i].h;if(Number.isFinite(p)&&p>entry)resistances.push({price:p,tf:tfKey,at:candles[i].t,atr});}
    // Range fallback is used only if that timeframe has no confirmed pivot on the relevant side.
    if(!pivots.lows.some(i=>candles[i].l<entry)){const p=Math.min(...candles.slice(-40).map(c=>c.l));if(Number.isFinite(p)&&p>0&&p<entry)supports.push({price:p,tf:tfKey+'-range',at:candles.at(-1).t,atr});}
    if(!pivots.highs.some(i=>candles[i].h>entry)){const p=Math.max(...candles.slice(-40).map(c=>c.h));if(Number.isFinite(p)&&p>entry)resistances.push({price:p,tf:tfKey+'-range',at:candles.at(-1).t,atr});}
  }
  return{support:clusterStructuralLevels(supports,entry,'support'),resistance:clusterStructuralLevels(resistances,entry,'resistance')};
}
function riskCalculationUnavailableReason(coin,analysis){
  const tf=analysis?.tfMap?.['1h'];
  if(!tf)return 'تایم‌فریم ۱ساعته هنوز دریافت نشده است؛ محاسبه ریسک تا دریافت داده پایه انجام نمی‌شود.';
  if(!isTimeframeValid(tf,'1h')){
    const dq=computeDataQuality(tf.candles||[],'1h',Number.isFinite(tf.analysisAsOf)?tf.analysisAsOf:Date.now());
    return 'داده ۱ساعته معیار اعتبار را نگذرانده است: '+dataQualityMessage(dq);
  }
  const entry=Number(coin?.bestAsk),bid=Number(coin?.bestBid);
  const atr=tf.metrics?.atr;
  if(!(entry>0&&bid>0&&entry>=bid))return 'مظنه معتبر Ask/Bid برای محاسبه قیمت ورود و اسپرد در دسترس نیست.';
  if(!(Number.isFinite(atr)&&atr>0))return 'داده ۱ساعته معتبر است، اما ATR مثبت و معتبر برای تعیین حد ضرر محاسبه نشده است.';
  const candles=tf.candles||[];
  const low5=candles.length?Math.min(...candles.slice(-5).map(c=>c.l)):NaN;
  const spread=(entry-bid)/((entry+bid)/2);
  if(!Number.isFinite(low5)||!levelsFor(entry,atr,low5,spread))return 'داده ۱ساعته معتبر است، اما حد ضرر قابل استفاده از ترکیب ATR، کف پنج کندل اخیر و هزینه خروج به دست نیامده است.';
  return 'داده ۱ساعته معتبر است؛ با این حال یکی از ورودی‌های محاسبه اندازه موقعیت یا ریسک در دسترس نیست.';
}
function computeRisk(coin,analysis,stopTf='1h'){
  const tfKey=stopTf==='4h'?'4h':'1h',tf=analysis?.tfMap?.[tfKey];
  if(!tf?.ready||!isTimeframeValid(tf,tfKey)||!tf.candles?.length)return null;
  const candles=tf.candles,atr=tf.metrics?.atr;
  const entry=Number(coin?.bestAsk),bid=Number(coin?.bestBid);
  if(!(entry>0&&bid>0&&entry>=bid&&atr>0&&Number.isFinite(atr)))return null;
  const spread=(entry-bid)/((entry+bid)/2);
  const low5=Math.min(...candles.slice(-5).map(c=>c.l));
  const lv=levelsFor(entry,atr,low5,spread);if(!lv)return null;
  const {stopLoss,buyCost,netRisk,rawRisk}=lv;
  const structural=findStructuralLevels(analysis.tfMap,entry);
  const resistance=structural.resistance,support=structural.support;
  let takeProfit=null,netReward=null,rrNet=null,rrGross=null,rrUnavailableReason=null;
  if(!resistance)rrUnavailableReason='مقاومت ساختاری معتبر بالای قیمت ورود پیدا نشد؛ هدف سود قابل اتکا وجود ندارد.';
  else if(!(resistance.price>entry))rrUnavailableReason='مقاومت ساختاری بالاسر در قیمت فعلی وجود ندارد؛ فضای سود قابل محاسبه نیست.';
  else{
    const buffer=Math.max((resistance.atr||0)*.15,resistance.price*.0015),candidate=resistance.price-buffer;
    if(!(candidate>entry))rrUnavailableReason='پس از کسر حاشیه احتیاط از مقاومت، هدف سود بالاتر از قیمت ورود قرار نمی‌گیرد.';
    else{takeProfit=candidate;const targetProceeds=takeProfit*(1-lv.halfSpread)*(1-prefs.slippageRate)*(1-(prefs.sellFeeRate??prefs.feeRate));netReward=targetProceeds-buyCost;if(netReward>0){rrNet=netReward/netRisk;rrGross=(takeProfit-entry)/rawRisk;}else rrUnavailableReason='پس از کسر اسپرد خروج، کارمزد و لغزش، بازده خالص تا هدف مثبت نیست.';}
  }
  const ceiling=resistance?.price??null,resistanceRoomPct=Number.isFinite(ceiling)?(ceiling-entry)/entry*100:null;
  const riskBudget=prefs.capital*prefs.riskPct,positionSize=Math.max(0,Math.min(riskBudget/netRisk,prefs.capital/buyCost));
  const structLow=support?.price??Math.min(...candles.slice(-20).map(c=>c.l));
  const structCandles=(analysis.tfMap?.['4h']?.candles?.length?analysis.tfMap['4h'].candles:candles).slice(-40);
  const structHigh=ceiling??Math.max(...structCandles.map(c=>c.h));
  return{entry,stopLoss,takeProfit,atr,structLow,structHigh,support:support?.price??null,supportSource:support?.tf??null,supportTouches:support?.touches??0,supportStrength:support?.strength??0,supportConfluence:support?.confluence??false,ceiling,resistanceRoomPct,rrUnavailableReason,resistanceSource:resistance?.tf??null,resistanceTouches:resistance?.touches??0,resistanceStrength:resistance?.strength??0,resistanceConfluence:resistance?.confluence??false,structuralTarget:takeProfit,structuralRRNet:rrNet,entryCost:buyCost-entry,netRisk,netReward,rrNet,rrGross,spread,positionSize,capital:prefs.capital,riskPct:prefs.riskPct,feeRate:prefs.feeRate,sellFeeRate:prefs.sellFeeRate,slippageRate:prefs.slippageRate,notional:positionSize*buyCost,riskAmount:positionSize*netRisk,tfKey};
}

// =========================================================
// COIN ANALYSIS — موازی
// =========================================================
function monitorCandidateScore(record){
  const m=record?.mtf,h1=record?.tfMap?.['1h']?.trendScore,h4=record?.tfMap?.['4h']?.trendScore;
  if(!Number.isFinite(h1)||!Number.isFinite(h4))return -Infinity;
  return Math.round(h1*.45+h4*.55);
}
function updateMonitorPulse(coin,op){
  const a=op?.analysis||analysisCache.get(coin.id),risk=a?.risk,mtf=a?.mtf;
  const price=coin.bestAsk>0?coin.bestAsk:coin.price;
  const support=Number.isFinite(risk?.support)?risk.support:Number.isFinite(op?.discovery?.support)?op.discovery.support:null,resistance=Number.isFinite(risk?.ceiling)?risk.ceiling:Number.isFinite(op?.discovery?.resistance)?op.discovery.resistance:null;
  const snap={at:Date.now(),price:Number.isFinite(price)?price:null,spread:Number.isFinite(risk?.spread)?risk.spread:null,
    volume:Number.isFinite(coin.volume)?coin.volume:null,support,resistance,
    supportDistancePct:Number.isFinite(price)&&price>0&&Number.isFinite(support)?(price-support)/price*100:null,
    resistanceRoomPct:Number.isFinite(price)&&price>0&&Number.isFinite(resistance)?(resistance-price)/price*100:null,
    trend1h:a?.tfMap?.['1h']?.trendScore??null,trend4h:a?.tfMap?.['4h']?.trendScore??null,blockers:(op?.reasons||[]).join('|')};
  const prev=monitorPulseMap.get(coin.id),changes=[];
  if(prev){
    const pct=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&y!==0?Math.abs(x-y)/Math.abs(y):0;
    if(pct(snap.price,prev.snap.price)>=.002)changes.push(`قیمت ${snap.price>prev.snap.price?'افزایش':'کاهش'} ${((snap.price/prev.snap.price-1)*100).toFixed(2)}٪`);
    if(Number.isFinite(snap.spread)&&Number.isFinite(prev.snap.spread)&&Math.abs(snap.spread-prev.snap.spread)>=.00025)changes.push(`اسپرد به ${(snap.spread*100).toFixed(3)}٪ رسید`);
    if(Number.isFinite(snap.volume)&&Number.isFinite(prev.snap.volume)&&pct(snap.volume,prev.snap.volume)>=.03)changes.push('حجم ۲۴ساعته به‌روزرسانی شد');
    if(snap.trend1h!==prev.snap.trend1h||snap.trend4h!==prev.snap.trend4h)changes.push(`امتیاز روند تغییر کرد: ۴H ${snap.trend4h??'—'} / ۱H ${snap.trend1h??'—'}`);
    if(Number.isFinite(snap.supportDistancePct)&&Number.isFinite(prev.snap.supportDistancePct)&&Math.abs(snap.supportDistancePct-prev.snap.supportDistancePct)>=.2)changes.push(`فاصله تا حمایت ${snap.supportDistancePct.toFixed(2)}٪ شد`);
    if(Number.isFinite(snap.resistanceRoomPct)&&Number.isFinite(prev.snap.resistanceRoomPct)&&Math.abs(snap.resistanceRoomPct-prev.snap.resistanceRoomPct)>=.2)changes.push(`فضای تا مقاومت ${snap.resistanceRoomPct.toFixed(2)}٪ شد`);
    if(snap.blockers!==prev.snap.blockers)changes.push('فهرست شروط و موانع تغییر کرد');
  }
  const history=[...(prev?.changes||[]),...changes.map(label=>({at:snap.at,label}))].slice(-4);
  const value={snap,changes:history,lastChangeAt:changes.length?snap.at:(prev?.lastChangeAt||null)};
  monitorPulseMap.set(coin.id,value);
  return value;
}
function reconcileTriggerMonitoring(record,assessment,q15,q5,now=Date.now()){
  const previous=record?.triggerMonitoring||{};
  const eligible=assessment?.surveillanceEligible===true;
  const bothValid=q15?.valid===true&&q5?.valid===true;
  let next;
  if(!eligible){
    const reason=(assessment?.surveillanceReasons||assessment?.reasons||[]).filter(Boolean).join('؛ ')||'شرایط پایه پایش دیگر برقرار نیست';
    next={...previous,active:false,queueState:'ineligible',status:'ineligible',endedAt:previous.active?now:(previous.endedAt||now),endReason:reason,updatedAt:now};
  }else if(bothValid){
    next={...previous,active:true,queueState:'active',status:'valid',at:previous.at||now,endedAt:null,endReason:null,retryAt:null,updatedAt:now};
  }else{
    const failed=[q15,q5].some(q=>q&&['network_error','stale','fetch_error'].includes(q.status));
    next={...previous,active:false,queueState:failed?'retry_wait':'queued',status:failed?'fetch_error':'queued',queuedAt:previous.queueState==='queued'||previous.queueState==='fetching'||previous.queueState==='retry_wait'?(previous.queuedAt||now):now,endReason:null,updatedAt:now};
  }
  const comparable=value=>{const copy={...value};delete copy.updatedAt;return copy;};
  const same=JSON.stringify(comparable(previous))===JSON.stringify(comparable(next));
  return same?record:{...record,triggerMonitoring:{...next,updatedAt:now}};
}
function monitorQueueScore(candidate){
  const op=candidate?.op||{},coin=candidate?.coin||{};
  const trade=clampScore(Number(op.tradeabilityScore)||0),discovery=clampScore(Number(op.opportunityScore)||0);
  const supportDistance=Number(op.discovery?.supportDistance),room=Number(op.discovery?.resistanceRoom);
  const proximity=Number.isFinite(supportDistance)?clampScore(100-Math.abs(supportDistance-1.5)*18):Number.isFinite(room)?clampScore(100-Math.abs(room-3)*12):50;
  const urgency=op.technicalTriggerReady===true?100:(op.baseReady===true?85:proximity);
  return Math.round(clampScore(trade*.50+discovery*.30+urgency*.20));
}
const care33={native:new Map(),seen:new Map(),nativeInfo:null,progress:0,errors:{},lastError:null,history:[],watch:new Map(),done:[],bytes:{},lastResume:0};
function margins33(c,op){
  const rr=op?.rrNet??op?.analysis?.risk?.rrNet,spread=c.bestBid>0&&c.bestAsk>=c.bestBid?2*(c.bestAsk-c.bestBid)/(c.bestAsk+c.bestBid):null;
  const m={rr:Number.isFinite(rr)?rr-prefs.minRR:null,spread:spread===null?null:prefs.maxSpread-spread,volume:Number.isFinite(c.volume)?c.volume-prefs.minVolume:null};
  const known=Object.values(m).every(Number.isFinite);
  return {...m,firstBlock:op?.executionBlockers?.[0]||op?.surveillanceReasons?.[0]||op?.reasons?.[0]||null,shadowOnly:known?[-.25,0,.25].map(delta=>m.rr>=delta&&m.spread>=0&&m.volume>=0):null};
}
function sample33(c,op,now){
  const s=c.nobitexSymbol,t=c.quoteAt,b=c.bestBid,a=c.bestAsk;
  let w=care33.watch.get(s);
  if(w&&now-w.at>14700000){care33.watch.delete(s);w=null;}
  if(!Number.isFinite(a)||!Number.isFinite(b))return;
  if(!(Number.isFinite(t)&&t<=now&&now-t<30000&&b>0&&a>=b))return;
  if(!w){
    if(op.state!=='wait'||!op.strategyCandidate)return;
    const fee=prefs.feeRate,slip=prefs.slippageRate;
    care33.watch.set(s,{symbol:s,at:t,last:t,entry:a,cost:a/(1-fee)*(1+slip),sell:(1-(prefs.sellFeeRate??fee))*(1-slip),confirmedCosts:prefs.costAssumptionsConfirmed,levels:op.stopLoss<b&&op.stopLoss>0&&op.target>a?[op.stopLoss,op.target]:null,first:null,max:b,min:b,gap:false,next:0,margins:margins33(c,op),strategy:op.strategyId});return;
  }
  if(t<=w.last)return;
  w.gap ||= t-w.last>60000;w.last=t;w.max=Math.max(w.max,b);w.min=Math.min(w.min,b);
  if(w.levels&&!w.first)w.first=b<=w.levels[0]?'stop':b>=w.levels[1]?'target':null;
  const horizons=[15,30,60,240];
  while(w.next<4&&t-w.at>=horizons[w.next]*60000){
    const minutes=horizons[w.next++],late=t-w.at-minutes*60000>120000;
    care33.done.push({symbol:s,start:w.at,end:t,minutes,strategy:w.strategy,entryAsk:w.entry,exitBid:b,margins:w.margins,confirmedCosts:w.confirmedCosts,gap:w.gap,netPct:late?null:100*(b*w.sell/w.cost-1),grossPct:late?null:100*(b/w.entry-1),sampleMFE:100*(w.max/w.entry-1),sampleMAE:100*(w.min/w.entry-1),firstObserved:w.gap||!w.levels?'unknown':w.first||'none'});
    if(care33.done.length>2000)care33.done.shift();
  }
  if(w.next===4)care33.watch.delete(s);
}
function liquid40(c,now){
  if(!c||c.marketClosed||!(c.quoteAt>0&&c.quoteAt<=now&&now-c.quoteAt<=90000))return false;
  const {bestAsk:a,bestBid:b,volume:v}=c;
  return [a,b,v].every(Number.isFinite)&&b>0&&a>=b&&v>=prefs.minVolume&&2*(a-b)/(a+b)<=prefs.maxSpread;
}
// This priority is for retrieving data, never for granting permission.
function focus40(coin,op,selected,now){
  if(!op?.surveillanceEligible)return 0;
  const liquid=liquid40(coin,now);
  if(liquid&&(op.triggerReady||op.triggerCandidateReady||op.pipelineStage==='near-entry'||op.pipelineStage==='await-quote'))return 6;
  if(liquid&&op.executionEligible)return 5;
  if(liquid&&(op.technicalTriggerReady||selected))return 4;
  if(liquid)return 3;
  return urgent36(op)?2:selected?1:0;
}
// Alternate actual dispatches, not timer passes: a slow network must not reset fairness.
let focusTurn40=true,focusOrder40=[];
function takeMonitor40(){
  if(focusTurn40){
    while(focusOrder40.length){
      const index=pendingMonitors.indexOf(focusOrder40.shift());
      if(index>=0)return pendingMonitors.splice(index,1)[0];
    }
  }
  return pendingMonitors.shift();
}
function planFocus40(due,now){
  for(const job of due)job.focus=focus40(job.coin,job.op,job.sessionSelected,now);
  // Stable within each class: preserve the existing age/urgency ordering.
  return due.filter(job=>job.focus>0).sort((a,b)=>b.focus-a.focus).map(job=>job.coin.id);
}
// Market objects are updated in place. Compare with the inputs at publication,
// not op.coin, before counting an unexpired decision in either diagnostic view.
function matchesPublication40(c,op,f){
  const snap=op?.snapshot40;
  return !!snap&&snap.at===c.quoteAt&&snap.ask===c.bestAsk&&snap.bid===c.bestBid&&snap.volume===c.volume&&
    snap.frames===['1h','4h','15m','5m'].map(k=>f?.[k]?.candles?.at(-1)?.t||0).join(':');
}
function freshTriggerPair40(frames,now,delay=0){
  return ['5m','15m'].every(k=>{
    const f=frames?.[k],bars=f?.candles,t=bars?.at(-1)?.t;
    return Number.isFinite(t)&&t>0&&f.ready&&!f.stale&&!f.networkError&&!f.validation?.invalid&&!f.validation?.duplicates&&
      t>=latestClosedCandleStart(k,now-delay,bars)&&t<=latestClosedCandleStart(k,now,bars);
  });
}
function coverage33(now){
  const h=care33.history,prev=h.at(-1);
  if(prev&&now-prev.at<30000)return prev;
  let liquidTotal=0,liquidTotalFresh=0,liquid=0,liquidFresh=0,liquidRR=0,technical=0,publishedReady=0;
  let both=0,grace=0,usable=0,base=0,selected=0,selectedFresh=0,near=0,nearFresh=0;
  for(const c of allCoins){const f=analysisCache.get(c.id)?.tfMap;
    const op=opportunityState.get(c.id),fresh=freshTriggerPair40(f,now);
    const baseOK=currentBaseFrames(analysisCache.get(c.id),now);
    if(baseOK)base++;
    const passes=liquid40(c,now);
    if(passes){liquidTotal++;if(fresh)liquidTotalFresh++;}
    if(op?.surveillanceEligible){
      selected++;if(fresh)selectedFresh++;
      const current=baseOK&&marketHealthy&&!c.marketClosed&&c.quoteAt>0&&c.quoteAt<=now&&now-c.quoteAt<=90000&&matchesPublication40(c,op,f);
      if(passes){
        liquid++;if(fresh)liquidFresh++;
        const rr=op.rrNet??op.analysis?.risk?.rrNet;
        if(current&&Number.isFinite(rr)&&rr>=prefs.minRR)liquidRR++;
      }
      if(current&&fresh&&op.technicalTriggerReady)technical++;
      if(current&&fresh&&now-c.quoteAt<=15000&&prefs.costAssumptionsConfirmed&&op.state==='ready'&&op.triggerReady&&op.executionEligible)publishedReady++;
    }
    if(urgent36(op)||op?.pipelineStage==='near-entry'){near++;if(fresh)nearFresh++;}
    if(fresh)both++;if(fresh||freshTriggerPair40(f,now,45000)){grace++;if(baseOK&&!c.marketClosed&&c.quoteAt>0&&c.quoteAt<=now&&now-c.quoteAt<=90000)usable++;}
  }
  const total=allCoins.length,state=!scannerActive()?'متوقف':!navigator.onLine?'قطع شبکه':!marketHealthy?'بازیابی':!usable?'مختل':usable<total*.9?'ضعیف':'سالم';
  const item={at:now,both,grace,usable,total,state,base,selected,selectedFresh,near,nearFresh,liquidTotal,liquidTotalFresh,liquid,liquidFresh,liquidRR,technical,publishedReady};h.push(item);if(h.length>1440)h.shift();return item;
}
function jobs33(){
  const jobs=[],now=Date.now();
  for(const c of allCoins){const f=analysisCache.get(c.id)?.tfMap,op=opportunityState.get(c.id);
    const priority=focus40(c,op,false,now)*3+(urgent36(op)?2:op?.strategyCandidate?1:0);
    for(const k of ['5m','15m'])jobs.push({id:c.nobitexSymbol+'|'+k,age:f?.[k]?.candles?.at(-1)?.t||0,priority});}
  return jobs.sort((a,b)=>b.priority-a.priority||a.age-b.age).slice(0,60).map(x=>x.id);
}
const recovery32={tick:0,gaps:[],lastGood:0,tiers:[],tracked:new Map(),outcomes:[],clockOffset:null};
function tier32(op){
  if(op?.triggerCandidateReady||op?.pipelineStage==='await-quote')return 0;
  if(op?.executionEligible||op?.pipelineStage==='near-entry')return 1;
  if(op?.strategyCandidate&&!op.formingOnly)return 2;
  return op?.surveillanceEligible?3:4;
}
function urgent36(op){return !!(op?.pipelineStage==='near-entry'||op?.technicalTriggerReady||op?.triggerCandidateReady||op?.pipelineStage==='await-quote'||(op?.executionEligible&&op.state==='wait'));}
function rank32(list,now){
  // Bounded priority credit: after 2 minutes an older waiting job wins even against P0.
  for(const x of list){
    x.tier=urgent36(x.op)?0:tier32(x.op);
    const oldest=Math.min(...['5m','15m'].map(k=>x.op.analysis?.tfMap?.[k]?.candles?.at(-1)?.t||0));
    x.order=(x.lastMonitorAt||x.waitSince||now-180000)-(4-x.tier)*25000-Math.min(20000,Math.max(0,now-oldest)/120);
  }
  return list.sort((a,b)=>a.order-b.order||compareMonitorQueueCandidates(a,b));
}
function observe32(coin,op,now){
  const s=coin.nobitexSymbol,p=Number(coin.bestBid);
  const stamp=Number(coin.quoteAt);
  if(!(p>0&&stamp<=now&&now-stamp<30000))return;
  const old=recovery32.tracked.get(s);
  if(old){
    if(op.state==='ready'){recovery32.tracked.delete(s);return;}
    if(stamp-old.at<1800000)return;
    recovery32.outcomes.push({...old,end:stamp,change:stamp-old.at>2100000?null:100*(p/old.price-1)});
    if(recovery32.outcomes.length>500)recovery32.outcomes.shift();
    recovery32.tracked.delete(s);
  }
  if(op.state==='wait'&&op.strategyCandidate)recovery32.tracked.set(s,{symbol:s,at:stamp,price:p,reason:String(op.reasons?.[0]||'').slice(0,180)});
}
function health32(at=Date.now()){
  const counts={},r=recovery32;
  for(const k of ['5m','15m','1h','4h']){
    let fresh=0,missing=0;
    for(const c of allCoins){const bars=analysisCache.get(c.id)?.tfMap?.[k]?.candles;
      if(!bars?.length)missing++;else if(bars.at(-1).t===latestClosedCandleStart(k,at,bars))fresh++;
    }
    counts[k]={fresh,missing,behind:allCoins.length-fresh-missing};
  }
  return {at,counts,tiers:r.tiers,gaps:r.gaps,lastGood:r.lastGood,clockOffset:r.clockOffset,outcomes:r.outcomes};
}
function healthRows32(){
  const {rows}=currentFilterSnapshot(),groups={data:0,other:0,ready:0};
  const lines=rows.map(x=>{
    const keys=['5m','15m','1h','4h'],lag=keys.map(k=>x.frames[k]?.lagBars);
    const incomplete=!x.valid||!x.fresh||keys.some((k,i)=>(i>1||x.await||x.queueState==='active')&&(lag[i]!==0||x.frames[k]?.error));
    groups[x.ready?'ready':incomplete?'data':'other']++;
    return `<p><b dir="ltr">${escapeHTML(x.symbol)}</b> • <span dir="ltr">${keys.map((k,i)=>k+': '+(lag[i]??'—')).join(' | ')}</span> • ${escapeHTML(x.reason||'—')}</p>`;
  });
  return `<p>بدون تأیید با داده ناقص یا عقب: ${groups.data} • سایر موارد بدون تأیید: ${groups.other} • تأیید: ${groups.ready} (هم‌زمانی، نه علت قطعی رد)</p>`+lines.join('');
}
function healthText32(){
  const h=health32(),g=h.gaps.reduce((a,b)=>a+b.ms,0),scored=h.outcomes.filter(o=>o.change!==null);
  const x=coverage33(Date.now());
  return `صف شبکه: ${queue35.phase} (${Math.floor((Date.now()-queue35.since)/1000)} ثانیه) • بازیابی: ${queue35.timeouts} • سلامت پایش • پایه معتبر: ${x.base}/${x.total} • جفت ۵ و ۱۵ تازه در بازارهای دارای حجم و اسپرد مناسب: ${x.liquidTotal?x.liquidTotalFresh+'/'+x.liquidTotal:'—'} • از همین گروه واجد شرایط پایش: ${x.liquid?x.liquidFresh+'/'+x.liquid:'—'} • ماشه فنی: ${x.technical} • مجوز فعال در نمونه: ${x.publishedReady} • جفت ۵ و ۱۵ تازه در منتخب‌ها: ${x.selected?x.selectedFresh+'/'+x.selected:'—'} • نزدیک ورود و ماشه: ${x.near?x.nearFresh+'/'+x.near:'—'} • پوشش کل: ${x.state} • هم‌زمان ۵ و ۱۵ دقیقه: ${x.both}/${x.total}؛ با مهلت انتشار ۴۵ ثانیه: ${x.grace} • همراه پایه و مظنه معتبر: ${x.usable} • نمونه‌های ارزیابی آزمایشی: ${care33.done.length} • آخرین دریافت کندل معتبر: ${h.lastGood?new Date(h.lastGood).toLocaleTimeString('fa-IR'):'—'} • تازه / عقب / ناموجود: ${Object.entries(h.counts).map(([k,c])=>`${k}: ${c.fresh}/${c.behind}/${c.missing} (${allCoins.length?Math.round(100*c.fresh/allCoins.length)+'٪ تازه':'—'})`).join(' • ')} • صف P0 تا P4: ${h.tiers.join(' / ')} • فاصله‌های بیش از یک دقیقه بین تیک‌ها: ${h.gaps.length} (${Math.round(g/60000)} دقیقه، شامل تعلیق) • رشد مظنه پس از ۳۰ دقیقه انتظار: ${scored.filter(o=>o.change>0).length} از ${scored.length} نمونه معتبر این اجرا (نه سود معامله) • اختلاف ساعت تقریبی سرور (ثانیه): ${h.clockOffset==null?'نامشخص':Math.round(h.clockOffset/1000)}`;
}
function compareMonitorQueueCandidates(a,b){
  const age=(Number(a?.lastMonitorAt)||0)-(Number(b?.lastMonitorAt)||0);
  if(age!==0)return age;
  const sessionPriority=Number(b?.sessionSelected===true)-Number(a?.sessionSelected===true);
  if(sessionPriority!==0)return sessionPriority;
  return monitorQueueScore(b)-monitorQueueScore(a);
}
// Network jobs can finish after newer quotes, other timeframes or a stream update.
function mergeLiveFrames(coin,base,patch){
  const latest=analysisCache.get(coin.id)||base||{},tfMap={...latest.tfMap};
  for(const [key,item] of Object.entries(patch)){
    const prior=tfMap[key];
    if(prior&&prior!==base?.tfMap?.[key]){
      const a=prior.candles?.at(-1)?.t||0,b=item.candles?.at(-1)?.t||0;
      if(a>b||(a===b&&(prior.fetchedAt||0)>(item.fetchedAt||0))||
         (a===b&&prior.source==='Nobitex WebSocket'&&(prior.fetchedAt||0)===(item.fetchedAt||0)))continue;
    }
    tfMap[key]=item;
  }
  return {...latest,tfMap,updatedAt:Date.now()};
}
async function ensureMonitorTriggerFrames(coin){
  if(triggerMonitorBusy||!coin||!marketHealthy||!scannerActive())return null;
  const current=analysisCache.get(coin.id);if(!current)return null;
  const pre=computeEntryOpportunity(coin,current);
  if(!pre.surveillanceEligible){
    const q15=current.tfMap?.['15m']?timeframeQualitySnapshot(current.tfMap,'15m',true):null,q5=current.tfMap?.['5m']?timeframeQualitySnapshot(current.tfMap,'5m',true):null;
    const reconciled=reconcileTriggerMonitoring(current,pre,q15,q5,Date.now());
    if(reconciled!==current){analysisCache.set(coin.id,reconciled);recordDiagnosticSnapshot(coin,reconciled);scheduleRender();}
    return null;
  }
  const now=Date.now(),lastAttempt=triggerMonitorLastAt.get(coin.id)||0;
  if(now-lastAttempt<TRIGGER_MONITOR_SYMBOL_COOLDOWN_MS)return null;
  const dueKeys=['15m','5m'].filter(key=>frameDue(coin,key));
  if(!dueKeys.length){
    const q15=current.tfMap?.['15m']?timeframeQualitySnapshot(current.tfMap,'15m',true):null,q5=current.tfMap?.['5m']?timeframeQualitySnapshot(current.tfMap,'5m',true):null;
    const reconciled=reconcileTriggerMonitoring(current,pre,q15,q5,now);
    if(reconciled!==current){analysisCache.set(coin.id,reconciled);recordDiagnosticSnapshot(coin,reconciled);}
    return null;
  }
  triggerMonitorLastAt.set(coin.id,now);
  triggerMonitorBusy=true;
  let fetching={...current,triggerMonitoring:{...(current.triggerMonitoring||{}),active:false,queueState:'fetching',status:'fetching',source:'scheduled-multi-symbol-monitor',at:now,requested:dueKeys,attemptCount:(current.triggerMonitoring?.attemptCount||0)+1,updatedAt:now}};
  analysisCache.set(coin.id,fetching);
  try{
    let tfMap={...(current.tfMap||{})};
    const requested=[];
    for(const key of ['15m','5m']){
      if(!dueKeys.includes(key)||!scannerActive())continue;
      const res=await fetchTimeframe(coin,key,urgent36(opportunityState.get(coin.id))?21:TRIGGER_MONITOR_FETCH_PRIORITY,false);
      const item=res.ready?analyzeTimeframe(res.candles,key,res.source):{ready:false,tf:key,trendScore:null,reversalScore:null,bearishReversalScore:null,dataQuality:res.quality?.quality??0,labels:[],candles:res.candles||[],candlesCount:(res.candles||[]).length};
      Object.assign(item,{source:res.source,pair:res.pair,stale:res.stale,networkError:res.networkError,error:res.error,validation:res.validation,fetchedAt:res.fetchedAt,dataQualityDetail:item.dataQualityDetail||res.quality||null});
      tfMap[key]=item;requested.push(key);
    }
    coin=coinById.get(coin.id);if(!coin)return null;
    let updated=finalizeRecord(coin,{...mergeLiveFrames(coin,current,Object.fromEntries(requested.map(k=>[k,tfMap[k]]))),triggerMonitoring:{...(fetching.triggerMonitoring||{}),requested,lastRequestedAt:Date.now()}});
    const post=computeEntryOpportunity(coin,updated),q15=timeframeQualitySnapshot(updated.tfMap,'15m',true),q5=timeframeQualitySnapshot(updated.tfMap,'5m',true);
    updated=reconcileTriggerMonitoring(updated,post,q15,q5,Date.now());
    if(updated.triggerMonitoring?.queueState==='retry_wait')updated.triggerMonitoring={...updated.triggerMonitoring,retryAt:Math.max(q15.retryAt||0,q5.retryAt||0)||null};
    analysisCache.set(coin.id,updated);publishOpportunity(coin,updated,true);recordDiagnosticSnapshot(coin,updated);
    eventLog(`${coin.symbol}: پایش زمان‌بندی‌شده ۱۵m/۵m انجام شد (${requested.join(' و ')||'بدون درخواست جدید'}؛ ${updated.triggerMonitoring?.status||'نامشخص'}). مجوز ورود مستقل بررسی می‌شود.`,'info');
    scheduleRender();
    return {status:updated.triggerMonitoring?.status||'unknown',q15,q5,requested};
  }catch(e){
    const fallback=analysisCache.get(coin.id)||current,assessment=computeEntryOpportunity(coin,fallback);
    const previous=fallback.triggerMonitoring||{};
    const next={...previous,active:false,queueState:assessment.surveillanceEligible?'retry_wait':'ineligible',status:assessment.surveillanceEligible?'fetch_error':'ineligible',error:String(e.message||e),retryAt:Date.now()+TRIGGER_MONITOR_SYMBOL_COOLDOWN_MS,updatedAt:Date.now(),endReason:assessment.surveillanceEligible?null:(assessment.surveillanceReasons||[]).join('؛ ')};
    fallback.triggerMonitoring=next;analysisCache.set(coin.id,fallback);publishOpportunity(coin,fallback,true);recordDiagnosticSnapshot(coin,fallback);
    eventLog(`${coin.symbol}: پایش ۱۵m/۵m ناموفق بود؛ ${e.message}`,'info');
    return {status:next.status,error:e.message};
  }finally{triggerMonitorBusy=false;}
}
async function ensureMonitorDailyFrame(coin){
  if(dailyMonitorBusy||!coin||!marketHealthy||!scannerActive())return null;
  const current=analysisCache.get(coin.id);if(!current||current.mtf?.monitorKey!=='early'&&current.mtf?.eligible!==true)return null;
  if(!frameDue(coin,'1d'))return null;
  dailyMonitorBusy=true;
  try{
    const res=await fetchTimeframe(coin,'1d',1,false);
    const item=res.ready?analyzeTimeframe(res.candles,'1d',res.source):{ready:false,tf:'1d',trendScore:null,reversalScore:null,bearishReversalScore:null,dataQuality:res.quality?.quality??0,labels:[],candles:res.candles||[],candlesCount:(res.candles||[]).length};
    Object.assign(item,{source:res.source,pair:res.pair,stale:res.stale,networkError:res.networkError,error:res.error,validation:res.validation,fetchedAt:res.fetchedAt,dataQualityDetail:item.dataQualityDetail||res.quality||null});
    coin=coinById.get(coin.id);if(!coin)return null;
    const updated=finalizeRecord(coin,mergeLiveFrames(coin,current,{'1d':item}));
    analysisCache.set(coin.id,updated);recordDiagnosticSnapshot(coin,updated);scheduleRender();
    return updated;
  }catch(e){eventLog(`${coin.symbol}: دریافت اختیاری ۱D ناموفق بود؛ ${e.message}`,'info');return null;}
  finally{dailyMonitorBusy=false;}
}
// A blocked network job must not prevent restoring other symbols with complete, current frames.
let warmStarted=false,warmCount=0;
async function restoreCurrentFrames(){
  if(warmStarted||!marketHealthy||!scanOrder.length||!scannerActive())return;
  warmStarted=true;
  const list=scanOrder.slice();
  for(let i=0;i<list.length;i++){
    if(!scannerActive()||!marketHealthy){warmStarted=false;return;}
    const coin=coinById.get(list[i].id);
    if(!coin||analysisCache.has(coin.id)||analysisInflight.has(coin.id))continue;
    try{
      const patch={};
      for(const k of MANDATORY_TFS){
        if(frameTasks.has(coin.nobitexSymbol+'|'+k))break;
        const res=await loadTimeframe(coin,k,0,false,true);
        if(!res?.ready||res.stale||res.validation?.invalid)break;
        const frame=analyzeTimeframe(res.candles,k,res.source);
        Object.assign(frame,{source:res.source,pair:res.pair,stale:false,networkError:null,error:res.error,validation:res.validation,fetchedAt:res.fetchedAt,dataQualityDetail:frame.dataQualityDetail||res.quality});
        patch[k]=frame;
      }
      const current=coinById.get(coin.id),now=Date.now();
      if(!current||!scannerActive()||!marketHealthy||analysisCache.has(coin.id)||analysisInflight.has(coin.id))continue;
      if(!MANDATORY_TFS.every(k=>{const f=patch[k];return f&&isTimeframeValid(f,k)&&!candleSeriesNeedsRefresh(f.candles,k,now,f.fetchedAt)&&!candleRefreshDue(f.candles,k,now,f.fetchedAt)}))continue;
      const record=finalizeRecord(current,mergeLiveFrames(current,null,patch));
      analysisCache.set(current.id,record);warmCount++;
      scanProgress.set(current.id,{status:'ok',at:now,source:'cache'});
      recordDiagnosticSnapshot(current,record);publishOpportunity(current,record);scheduleRender();
    }catch(e){eventLog(coin.symbol+' · کش: '+e.message,'info');}
    finally{if(i%4===3)await sleep(12);}
  }
  if(warmCount)updateAnalysisStatus();
}
async function analyzeCoin(coin,force=false,full=false,scanPriority=0){if(analysisInflight.has(coin.id))return analysisInflight.get(coin.id);const job=(async()=>{const previous=analysisCache.get(coin.id);const keys=full?['15m','1h','4h','5m','1d']:MANDATORY_TFS;for(const key of keys){if(!full&&!scannerActive())break;if(!force&&analysisCache.get(coin.id)?.tfMap?.[key]&&!frameDue(coin,key))continue;const res=await fetchTimeframe(coin,key,full?Math.max(3,scanPriority):scanPriority,force);let a;if(res.ready){a=analyzeTimeframe(res.candles,key,res.source)}else a={ready:false,tf:key,trendScore:null,reversalScore:null,bearishReversalScore:null,dataQuality:res.quality.quality,labels:[],candles:res.candles,candlesCount:res.candles.length};Object.assign(a,{source:res.source,pair:res.pair,stale:res.stale,networkError:res.networkError,error:res.error,validation:res.validation,fetchedAt:res.fetchedAt,dataQualityDetail:a.dataQualityDetail||res.quality||null});coin=coinById.get(coin.id)||coin;const partial=mergeLiveFrames(coin,previous,{[key]:a});finalizeRecord(coin,partial);analysisCache.set(coin.id,partial);scheduleRender();
if(modalCurrentCoin?.id===coin.id&&modalCurrentTf===key&&!!previous?.tfMap?.[key]?.networkError!==!!partial.tfMap[key]?.networkError)refreshOpenModal(true);
}const record=finalizeRecord(coin,mergeLiveFrames(coin,previous,{}));analysisCache.set(coin.id,record);recordDiagnosticSnapshot(coin,record);if(!analysisPaused&&!document.hidden&&!backgroundMonitorEnabled&&entryPresentation(publishOpportunity(coin,record)).awaiting)await emitSignal(coin,record);return record;})();analysisInflight.set(coin.id,job);try{return await job}finally{analysisInflight.delete(coin.id)}}

// Three priority tiers (50/50/50). Each symbol is attempted once per round;
// failures remain eligible in the next round. All symbols retain mandatory 1h/4h analysis.
let scanTier=0,scanOrder=allCoins.slice(),scanAttempted=new Set(),scanCompletedAt=[],scanRoundStartedAt=Date.now(),lastScanRoundDurationMs=null;
// Per-symbol outcomes prevent one malformed/erroring market from monopolising the scan loop.
const scanProgress=new Map(),scanRetryAt=new Map(),scanFailureCount=new Map();
const SCAN_TIER_SIZE=50;
function scannedSymbolCount(){return allCoins.reduce((n,c)=>n+(scanProgress.has(c.id)||analysisCache.has(c.id)?1:0),0)}
function scanEtaLabel(remaining,rate){if(remaining<=0)return 'تکمیل شد';if(!(rate>0))return 'در حال برآورد';const seconds=Math.ceil(remaining/rate*60);if(seconds<60)return `${seconds} ثانیه`;const minutes=Math.ceil(seconds/60);return `${minutes} دقیقه`}

function pickTimeoutRetry(){
  const now=Date.now();
  if(now<nextPriorityRetry||now<netCooldown||navigator.onLine===false||!scannerActive())return null;
  for(const alarm of frameErrors.values()){
    if(!['timeout','bridge'].includes(alarm.kind)||alarm.retries!==0||alarm.retryAt>now||alarm.priorityUsed)continue;
    const [symbol,k]=alarm.key.split('|');
    if(!MANDATORY_TFS.includes(k)||frameTasks.has(alarm.key))continue;
    const coin=coinBySym.get(symbol);
    if(!coin||analysisInflight.has(coin.id)||(scanRetryAt.get(coin.id)||0)>now||!frameDue(coin,k))continue;
    alarm.priorityUsed=true;nextPriorityRetry=now+30000;
    return coin;
  }
  return null;
}
function pickNextStaleCoin(){
  const n=scanOrder.length;if(!n)return null;
  for(let pass=0;pass<Math.max(1,Math.ceil(n/SCAN_TIER_SIZE));pass++){
    const tier=(scanTier+pass)%Math.max(1,Math.ceil(n/SCAN_TIER_SIZE)),start=tier*SCAN_TIER_SIZE,end=Math.min(n,start+SCAN_TIER_SIZE);
    let picked=null,best=-1;
    const now=Date.now();
    for(let i=start;i<end;i++){
      const c=scanOrder[i];
      if(scanAttempted.has(c.id)||analysisInflight.has(c.id)||(scanRetryAt.get(c.id)||0)>now)continue;
      let score=-1;
      for(const k of MANDATORY_TFS){
        if(!frameDue(c,k))continue;
        const f=analysisCache.get(c.id)?.tfMap?.[k],last=f?.candles?.at(-1)?.t;
        const lag=last?Math.max(0,Math.round((latestClosedCandleStart(k,now,f.candles)-last)/(TIMEFRAMES[k].seconds*1000))):12;
        score=Math.max(score,Math.min(12,lag));
      }
      if(score>best){best=score;picked=c;}
    }
    if(picked){
      if(diagnosticRunPending){beginDiagnosticRun();diagnosticRunPending=false;}
      else if(!diagnosticRunInitialized){beginDiagnosticRun();diagnosticRunInitialized=true;}
      scanTier=tier;scanAttempted.add(picked.id);picked.__scanTier=tier;return picked;
    }
  }
  const retryWaiting=scanOrder.some(c=>!scanAttempted.has(c.id)&&(scanRetryAt.get(c.id)||0)>Date.now()&&MANDATORY_TFS.some(k=>frameDue(c,k)));
  if(scanAttempted.size&&!retryWaiting){lastScanRoundDurationMs=scanRoundStartedAt?Date.now()-scanRoundStartedAt:null;scanRoundStartedAt=Date.now();scanAttempted.clear();scanTier=0;diagnosticRunPending=true;}
  return null;
}
async function analysisLoop(){if(analysisLoopRunning)return;analysisLoopRunning=true;try{while(analysisLoopShouldRun){if(!scannerActive()){await sleep(1000);continue}if(Date.now()<netCooldown){updateAnalysisStatus();await sleep(1000);continue}const coin=pickTimeoutRetry()||pickNextStaleCoin();if(!coin){updateAnalysisStatus();await sleep(2500);continue}const tier=Number.isInteger(coin.__scanTier)?coin.__scanTier:0;try{stage39(coin.nobitexSymbol,'attempt');const result=await analyzeCoin(coin,false,false,30-tier*10);const oneReady=!!result?.tfMap?.['1h']?.ready,fourReady=!!result?.tfMap?.['4h']?.ready;const at=Date.now(),outcome=currentBaseFrames(result,at)?'ok':(oneReady||fourReady?'partial':'error');stage39(coin.nobitexSymbol,'scan_'+outcome,at);if(outcome==='ok'){scanHealth.lastValidScanAt=at;scanHealth.lastValidSymbol=coin.nobitexSymbol;}const reason=Object.values(result?.tfMap||{}).map(x=>x?.error||x?.networkError).filter(Boolean).join('؛ ');scanProgress.set(coin.id,{status:outcome,at:Date.now(),reason:reason.slice(0,300)});scanRetryAt.delete(coin.id);scanFailureCount.delete(coin.id);scanCompletedAt.push(scanHealth.lastAttemptAt=Date.now());scanCompletedAt=scanCompletedAt.filter(t=>Date.now()-t<60000);const op=publishOpportunity(coinById.get(coin.id)||coin,result);if(scannerActive()&&op.baseReady&&!triggerMonitorBusy&&opportunityInflight.size<MAX_BACKGROUND_TRIGGER_JOBS&&isTradingSessionSelectedSymbol(coin.nobitexSymbol))ensureOpportunityFrames(coin).catch(e=>eventLog(coin.symbol+': '+e.message,'info'));updateAnalysisStatus();scheduleRender();if(modalCurrentCoin?.id===coin.id)refreshOpenModal()}catch(e){const failures=(scanFailureCount.get(coin.id)||0)+1;scanFailureCount.set(coin.id,failures);const delay=Math.min(180000,15000*Math.pow(2,Math.min(4,failures-1)));scanRetryAt.set(coin.id,Date.now()+delay);scanProgress.set(coin.id,{status:'error',at:Date.now(),reason:String(e?.message||e).slice(0,300),retryAt:Date.now()+delay});scanCompletedAt.push(scanHealth.lastAttemptAt=Date.now());scanCompletedAt=scanCompletedAt.filter(t=>Date.now()-t<60000);eventLog(`${coin.symbol}: خطای تحلیل؛ نماد از صف کنار گذاشته شد و پس از ${Math.ceil(delay/1000)} ثانیه دوباره بررسی می‌شود: ${e.message}`);updateAnalysisStatus();scheduleRender()}await sleep(50)}}finally{analysisLoopRunning=false;if(analysisLoopShouldRun&&(!document.hidden||mayRunWhenHidden()))setTimeout(()=>{if(analysisLoopShouldRun&&!analysisLoopRunning)analysisLoop()},1200)}}

// =========================================================
// RENDER
// =========================================================
function scheduleRender(){
  if(renderScheduled||document.hidden) return;
  renderScheduled=true;
  setTimeout(()=>{ renderScheduled=false; if(allCoins.length) renderTable(allCoins); }, RENDER_THROTTLE_MS);
}

function updateAnalysisStatus(){
  const n=allCoins.length;let fresh=0,full=0,valid=0,noData=0,errors=0,discovered=0,forming=0,near=0,confirmed=0,spreadBlocks=0,volumeBlocks=0,rrBlocks=0,invalidRisk=0,valid15=0,valid5=0,bothTrigger=0,monitorActive=0,monitorQueued=0,monitorRetry=0,monitorErrors=0;
  for(const c of allCoins){
    const a=analysisCache.get(c.id);if(!a){noData++;continue;}finalizeRecord(c,a);
    if(a.mtf.gates.dataValid)fresh++;if(a.mtf.validCount===2)full++;if(a.mtf.validCount>=1)valid++;
    if(Object.values(a.tfMap).some(t=>t.networkError||(!t.ready&&t.error)))errors++;
    const q15=a.tfMap?.['15m']?timeframeQualitySnapshot(a.tfMap,'15m',true):null,q5=a.tfMap?.['5m']?timeframeQualitySnapshot(a.tfMap,'5m',true):null;
    if(q15?.valid)valid15++;if(q5?.valid)valid5++;if(q15?.valid&&q5?.valid)bothTrigger++;
    const qm=a.triggerMonitoring||{};if(qm.active===true)monitorActive++;if(['queued','fetching'].includes(qm.queueState))monitorQueued++;if(qm.queueState==='retry_wait')monitorRetry++;if(qm.status==='fetch_error')monitorErrors++;
    const op=publishOpportunity(c,a);
    if(op.strategyCandidate){discovered++;if(op.pipelineStage==='forming'||op.pipelineStage==='discovered')forming++;if(op.pipelineStage==='near-entry')near++;if(entryPresentation(op).allowed)confirmed++;}
    const blockers=[...(op.executionBlockers||[]),...(op.reasons||[])].join(' | ');
    if(/اسپرد/.test(blockers))spreadBlocks++;if(/حجم ۲۴ساعته/.test(blockers))volumeBlocks++;if(/R\/R|نسبت سود به زیان/.test(blockers))rrBlocks++;
    if(/ریسک|Snapshot|حد ضرر/.test(blockers)&&op.executionEligible!==true)invalidRisk++;
  }
  const processed=scannedSymbolCount(),failed=[...scanProgress.values()].filter(x=>x.status==='error').length,partial=[...scanProgress.values()].filter(x=>x.status==='partial').length;
  const marketUp=allCoins.filter(c=>Number(c.change24h)>0).length,marketDown=allCoins.filter(c=>Number(c.change24h)<0).length,marketBreadth=marketUp+marketDown?Math.round(marketUp/(marketUp+marketDown)*100):null;
  const btc=coinBySym.get('BTCUSDT'),eth=coinBySym.get('ETHUSDT');
  analysisBadge.textContent=`بررسی: ${processed}/${n}`;
  const tierCount=Math.max(1,Math.ceil(n/SCAN_TIER_SIZE)),tierStart=scanTier*SCAN_TIER_SIZE+1,tierEnd=Math.min(n,(scanTier+1)*SCAN_TIER_SIZE);
  const tierLabel=`اولویت ${Math.min(scanTier+1,tierCount)} از ${tierCount} (${tierStart} تا ${tierEnd})`;
  const scanRate=scanCompletedAt.filter(t=>Date.now()-t<60000).length,scanPct=n?Math.min(100,Math.round(processed/n*100)):0,eta=scanEtaLabel(Math.max(0,n-processed),scanRate);
  const btcTrend=btc&&analysisCache.get(btc.id)?.tfMap?.['4h']?.trendScore,ethTrend=eth&&analysisCache.get(eth.id)?.tfMap?.['4h']?.trendScore;
  const breadthLabel=marketBreadth==null?'ناموجود':`${marketBreadth}٪ صعودی (${marketUp} صعودی / ${marketDown} نزولی)`;
  const fullScanDuration=Number.isFinite(lastScanRoundDurationMs)?(lastScanRoundDurationMs<60000?`${Math.round(lastScanRoundDurationMs/1000)} ثانیه`:`${(lastScanRoundDurationMs/60000).toFixed(1)} دقیقه`):'هنوز کامل نشده';
  const benchmarkLabel=`BTC ۴H ${Number.isFinite(btcTrend)?btcTrend:'—'} / ETH ۴H ${Number.isFinite(ethTrend)?ethTrend:'—'}`;
  analysisStatus.innerHTML=`<span style="grid-column:1/-1">${healthText32()}</span><span>جهان اسکن: <b>${n}</b> بازار فعال تتری؛ بدون سقف ثابت ۱۵۰ نماد</span><span>بررسی‌شده: <b>${processed}</b>/${n}</span><span>داده اجباری معتبر: <b>${fresh}</b>/${n}</span><span>دو تایم‌فریم اصلی معتبر: <b>${full}</b></span><span>حداقل یک تایم‌فریم معتبر: <b>${valid}</b></span><span>۱۵m معتبر: <b>${valid15}</b> | ۵m معتبر: <b>${valid5}</b> | هر دو: <b>${bothTrigger}</b></span><span>صف ماشه: فعال <b>${monitorActive}</b> | در صف <b>${monitorQueued}</b> | تلاش مجدد <b>${monitorRetry}</b> | خطا <b>${monitorErrors}</b></span><span>بدون رکورد تحلیل: <b>${noData}</b></span><span>نامزدهای کشف‌شده: <b>${discovered}</b></span><span>در حال شکل‌گیری/کشف اولیه: <b>${forming}</b></span><span>نزدیک به ورود: <b>${near}</b></span><span>ورود تأییدشده: <b>${confirmed}</b></span><span>بازار ۲۴H: <b>${breadthLabel}</b></span><span>روند مرجع: <b>${benchmarkLabel}</b></span><span>موانع: اسپرد <b>${spreadBlocks}</b> | حجم <b>${volumeBlocks}</b> | R/R <b>${rrBlocks}</b> | ریسک/Snapshot <b>${invalidRisk}</b></span><span>نمادهای دارای خطای تحلیل: <b>${failed}</b></span><span>تحلیل ناقص/داده ناکافی: <b>${partial}</b></span><span>خطاهای داده‌ای: <b>${errors}</b></span><span>مرحله اسکن: <b>${tierLabel}</b></span><span>پیشرفت بررسی: <b>${scanPct}٪</b></span><span>سرعت ۶۰ ثانیه: <b>${scanRate}</b> نماد</span><span>زمان تخمینی باقی‌مانده: <b>${eta}</b></span><span>مدت آخرین دور کامل اسکن: <b>${fullScanDuration}</b></span><span>صف درخواست: <b>${networkQueue.length}</b> | وقفه API: <b>${netCooldown>Date.now()?Math.ceil((netCooldown-Date.now())/1000)+' ثانیه':'ندارد'}</b></span><span>اسکن ${analysisPaused?'متوقف':(document.hidden&&!mayRunWhenHidden())?'در تب پنهان مکث':backgroundMonitorEnabled?'پایش پس‌زمینه فعال':'تدریجی'}</span>`;
  if(lastAnalysisError){errorBar.classList.toggle('transient',!!lastErrorKey&&frameErrors.get(lastErrorKey)?.severity==='temporary');errorBar.textContent=(lastErrorKey?frameErrorScope():'آخرین خطا')+': '+lastAnalysisError;errorBar.title=errorBar.textContent;errorBar.classList.add('show')}else{errorBar.textContent='';errorBar.title='';errorBar.classList.remove('show')}renderDiag();renderTradingSession();
}

function sortCoins(enriched){
  const {key,dir}=sortState, mul=dir==='asc'?1:-1;
  return enriched.slice().sort((A,B)=>{
    let va,vb;
    switch(key){
      case 'rank': va=A.coin.rank; vb=B.coin.rank; break;
      case 'symbol': va=A.coin.symbol; vb=B.coin.symbol; return va.localeCompare(vb)*mul;
      case 'price': va=A.coin.price; vb=B.coin.price; break;
      case 'change24h': va=A.coin.change24h; vb=B.coin.change24h; break;
      case 'qualityScore': va=A.analysis?.mtf?.quality??-Infinity; vb=B.analysis?.mtf?.quality??-Infinity; break;
      case 'updatedAt': va=A.analysis?.updatedAt??0; vb=B.analysis?.updatedAt??0; break;
      default: va=A.coin.rank; vb=B.coin.rank;
    }
    if(va<vb)return -1*mul; if(va>vb)return 1*mul; return 0;
  });
}

const WATCH_KEY='nb4:watchlist:v1';
function loadWatchlist(){try{const x=JSON.parse(LS(WATCH_KEY)||'[]');return Array.isArray(x)?x:[]}catch(error){eventLog('خواندن واچ‌لیست ناموفق بود: '+String(error?.message||error).slice(0,120),'info');return []}}
let watchlist=loadWatchlist();
function saveWatchlist(){LS(WATCH_KEY,JSON.stringify(watchlist));renderWatchlist()}
function addAwaitCandidates(items){let added=0;for(const {coin,analysis} of items){const op=publishOpportunity(coin,analysis);if(op?.state!=='wait'||op.executionEligible!==true)continue;const old=watchlist.find(x=>x.symbol===coin.nobitexSymbol);if(old){old.lastSeen=Date.now();old.source='authorized-await-trigger';continue;}watchlist.push({symbol:coin.nobitexSymbol,base:coin.symbol,name:coin.name,addedAt:Date.now(),lastSeen:Date.now(),source:'authorized-await-trigger'});added++;}saveWatchlist();eventLog(`${added} نامزد دارای مجوز پایه و منتظر تأیید نهایی به واچ‌لیست اضافه شد`,'info')}
function collectAwaitFilterCandidates(){const q=(searchInput.value||'').trim().toLowerCase(),trend=trendFilter.value,minQuality=num(minScoreInput.value,0),minRRValue=num(minRRInput.value,0);const target={strong_bull:'صعودی قوی',bull:'صعودی',neutral:'خنثی',bear:'نزولی',strong_bear:'نزولی قوی'}[trend];return allCoins.map(coin=>({coin,analysis:finalizeRecord(coin,analysisCache.get(coin.id)||null)})).filter(({coin,analysis})=>{const op=publishOpportunity(coin,analysis),m=analysis?.mtf;if(op?.state!=='wait'||op.executionEligible!==true)return false;if(hideStable.checked&&STABLES.has(String(coin.symbol).toUpperCase()))return false;if(q&&!String(coin.symbol||'').toLowerCase().includes(q)&&!String(coin.name||'').toLowerCase().includes(q))return false;if(minQuality>0&&(m?.quality??0)<minQuality)return false;if(minRRValue>0&&(analysis?.risk?.rrNet??0)<minRRValue)return false;return trend==='all'||(m?.label?.label||'نامشخص')===target;});}
function addEarlyMonitorCandidates(qualifiedOnly){const expected=qualifiedOnly?'earlyQualified':'early';if(signalFilter.value!==expected){uiAlert(`ابتدا فیلتر سیگنال را روی «${qualifiedOnly?'نامزد واجد شرایط پایش':'نامزد خام پایش اولیه'}» قرار دهید.`);return;}const q=(searchInput.value||'').trim().toLowerCase(),trend=trendFilter.value;const candidates=allCoins.map(coin=>({coin,analysis:finalizeRecord(coin,analysisCache.get(coin.id)||null)})).filter(x=>{const m=x.analysis?.mtf;if(m?.monitorKey!=='early'||(qualifiedOnly&&!m.monitorQualified)||(!qualifiedOnly&&m.monitorQualified)||(hideStable.checked&&STABLES.has(String(x.coin.symbol).toUpperCase()))||(q&&!x.coin.symbol.toLowerCase().includes(q)&&!(x.coin.name||'').toLowerCase().includes(q))||(num(minScoreInput.value,0)>0&&(m.quality??0)<num(minScoreInput.value,0))||(num(minRRInput.value,0)>0&&(x.analysis?.risk?.rrNet??0)<num(minRRInput.value,0)))return false;const target={strong_bull:'صعودی قوی',bull:'صعودی',neutral:'خنثی',bear:'نزولی',strong_bear:'نزولی قوی'}[trend];return trend==='all'||(m.label?.label||'نامشخص')===target});if(!candidates.length){uiAlert('با فیلترهای فعلی، نامزدی در این سطح پایش یافت نشد.');return;}let added=0;for(const {coin} of candidates){const old=watchlist.find(x=>x.symbol===coin.nobitexSymbol);if(old){old.lastSeen=Date.now();old.monitorTier=qualifiedOnly?'qualified':'raw';continue;}watchlist.push({symbol:coin.nobitexSymbol,base:coin.symbol,name:coin.name,addedAt:Date.now(),lastSeen:Date.now(),source:qualifiedOnly?'early-qualified':'early-raw',monitorTier:qualifiedOnly?'qualified':'raw'});added++;}saveWatchlist();eventLog(`${added} ${qualifiedOnly?'نامزد واجد شرایط':'نامزد خام'} به واچ‌لیست اضافه شد`,'info')}
let lastRenderedFiltered=[];
function addCoinToWatchlist(coin,source='manual'){
  if(!coin?.nobitexSymbol)return false;
  const symbol=String(coin.nobitexSymbol).toUpperCase();if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol))return false;
  const old=watchlist.find(x=>x.symbol===symbol);
  if(old){old.lastSeen=Date.now();old.source=old.source||source;}else watchlist.push({symbol,base:coin.symbol||symbol.replace(/USDT$/,''),name:coin.name||coin.symbol||symbol,addedAt:Date.now(),lastSeen:Date.now(),source,snapshotId:analysisCache.get(coin.id)?.snapshotId||null});
  saveWatchlist();return true;
}
function addManualWatchSymbol(raw){
  const key=String(raw||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');if(!key)return uiAlert('نماد را وارد کنید.');
  const symbol=key.endsWith('USDT')?key:key+'USDT';
  if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol))return uiAlert('نماد واردشده معتبر نیست. فقط بازارهای تتری فعال پشتیبانی می‌شوند.');
  let coin=coinBySym.get(symbol)||allCoins.find(c=>c.nobitexSymbol===symbol||c.symbol===symbol.replace(/USDT$/,''));
  if(!coin){const stat=latestMarketStats.get(symbol.replace(/USDT$/,''));if(stat&&!stat.isClosed&&stat.lastPrice>0&&stat.volumeQuote>0){coin=coinFromMarketStat(stat,allCoins.length+1);setUniverse([...allCoins,coin]);renderTable(allCoins);countBadge.textContent=`${allCoins.length} بازار تتری؛ شامل واچ‌لیست دستی`;startAnalysis();}}
  if(!coin)return uiAlert('این نماد در آمار آخرین دریافت نوبیتکس وجود ندارد یا بازار آن غیرفعال/فاقد قیمت و حجم معتبر است. ابتدا بازار را تازه‌سازی کنید.');
  addCoinToWatchlist(coin,'manual');const input=$('watchManualSymbol');if(input)input.value='';uiToast(`${coin.symbol} به واچ‌لیست اضافه شد و به صف تحلیل افزوده شد.`);
}
function addFilteredResultsToWatchlist(){
  if(!lastRenderedFiltered.length)return uiAlert('در حال حاضر نتیجه‌ای از فیلترهای جاری برای افزودن وجود ندارد.');
  let added=0;for(const item of lastRenderedFiltered){const before=watchlist.some(x=>x.symbol===item.coin.nobitexSymbol);addCoinToWatchlist(item.coin,'filtered-result');if(!before)added++;}
  uiToast(`${added} نماد از نتایج فیلتر به واچ‌لیست اضافه شد.`);
}
function renderWatchlist(){const body=$('watchlistBody'),count=$('watchlistCount');if(!body||!count)return;count.textContent=`${watchlist.length} ارز`;if(!watchlist.length){body.innerHTML='<tr><td colspan="10">واچ‌لیست خالی است.</td></tr>';return;}body.innerHTML=watchlist.map(w=>{const coin=allCoins.find(c=>c.nobitexSymbol===w.symbol),a=coin&&analysisCache.get(coin.id);const op=a&&publishOpportunity(coin,a),status=entryStatusHTML(entryPresentation(op)),m=a?.mtf,r=a?.risk;const stamp=op?.updatedAt||w.lastSeen?new Date(op?.updatedAt||w.lastSeen).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}):'—';const snap=a?.snapshotId||w.snapshotId||'—';return `<tr><td data-label="ارز"><b>${escapeHTML(w.base||w.symbol)}</b></td><td data-label="Snapshot" title="${escapeHTML(snap)}" style="font-family:monospace;font-size:.62rem;direction:ltr">${escapeHTML(String(snap).slice(0,10))}</td><td data-label="وضعیت فعلی">${status}</td><td data-label="روند / کیفیت">${m?`${m.trendScore??'—'} / ${m.quality??'—'}%`:'—'}</td><td data-label="ورود">${r?formatPrice(r.entry):'—'}</td><td data-label="هدف" style="color:var(--green)">${r?formatPrice(r.takeProfit):'—'}</td><td data-label="حد ضرر" style="color:var(--red2)">${r?formatPrice(r.stopLoss):'—'}</td><td data-label="R/R خالص">${Number.isFinite(r?.rrNet)?r.rrNet.toFixed(2):'—'}</td><td data-label="آخرین بررسی">${stamp}</td><td data-label="عملیات"><button type="button" class="refresh-btn" data-watch-remove="${escapeHTML(w.symbol)}">حذف</button>${coin?' <button type="button" class="refresh-btn" data-watch-open="'+escapeHTML(coin.id)+'">جزئیات</button>':''}</td></tr>`}).join('')}
function exportWatchlist(){
  const rows=[['Symbol','SnapshotID','Status','TrendScore','Quality','Entry','Target','StopLoss','NetRR','Updated','EntryAuthorized','Technical','Reason','LegacyMTF','Pattern']];
  for(const w of watchlist){
    const c=allCoins.find(x=>x.nobitexSymbol===w.symbol),a=c&&analysisCache.get(c.id);
    const op=a&&publishOpportunity(c,a),view=entryPresentation(op),m=a?.mtf,r=a?.risk;
    const near=view.status==='surveillance-only'&&window.NobitexTradingSessionCore?.classifyOpportunityBuckets([op],prefs.minRR,{maxSpread:prefs.maxSpread,minVolume:prefs.minVolume})?.forming?.length;
    rows.push([w.symbol,a?.snapshotId||w.snapshotId||'',near?'near-watch-only':view.status,m?.trendScore??'',m?.quality??'',r?.entry??'',r?.takeProfit??'',r?.stopLoss??'',r?.rrNet??'',new Date(op?.updatedAt||w.lastSeen||w.addedAt).toISOString(),view.allowed,view.technical,view.reasons.join('؛ '),m?.signalKey||'',op?.triggerPattern||'']);
  }
  return downloadBlob('nobitex-watchlist.csv',new Blob([csvRows(rows)],{type:'text/csv;charset=utf-8'}));
}

// =========================================================
// MULTI-STRATEGY OPPORTUNITY ENGINE (v7.9.12)
// Scans the complete market universe, independent of UI filters/watchlist.
// 1H/4H define regime; 15m confirms context; a closed 5m candle activates trigger.
// =========================================================
// =========================================================
// MULTI-STRATEGY OPPORTUNITY ENGINE (v7.9.12)
// Discovery is broader than entry permission. Global risk gates are unchanged.
// All trigger checks use closed candles only.
// =========================================================
const OPPORTUNITY_STRATEGIES={
  trend:{id:'trend',label:'ادامه روند',short:'Trend Continuation'},
  pullback:{id:'pullback',label:'اصلاح و بازگشت',short:'Pullback'},
  range:{id:'range',label:'برگشت از کف محدوده',short:'Range Reversal'},
  recovery:{id:'recovery',label:'بهبود ۱ساعته؛ فقط پایش',short:'Recovery watch'},
  breakout:{id:'breakout',label:'شکست یا بازآزمایی',short:'Breakout or Retest'},
  legacy:{id:'legacy',label:'الگوی اولیه؛ بازسازی موتور قدیمی',short:'Legacy Discovery'}
};
function clampScore(value,min=0,max=100){return Math.max(min,Math.min(max,Number.isFinite(value)?value:min));}
function computeTradeabilityScore(coin,risk,discovery){
  const volume=Number(coin?.volume),minVolume=Math.max(1,Number(prefs.minVolume)||10000);
  const spread=Number(risk?.spread??NaN),maxSpread=Math.max(.0001,Number(prefs.maxSpread)||DEFAULT_PREFS.maxSpread);
  const rr=Number(risk?.rrNet),minRR=Math.max(1,Number(prefs.minRR)||2);
  const room=Number.isFinite(discovery?.resistanceRoom)?discovery.resistanceRoom:Number(risk?.resistanceRoomPct);
  const entry=Number(risk?.entry),stop=Number(risk?.stopLoss);
  const stopPct=entry>0&&stop>0&&stop<entry?(entry-stop)/entry*100:null;
  const volumeScore=!Number.isFinite(volume)?0:volume>=minVolume*5?20:volume>=minVolume*2?16:volume>=minVolume?12:volume>=minVolume*.5?6:0;
  const spreadScore=!Number.isFinite(spread)?0:spread<=maxSpread*.25?20:spread<=maxSpread*.5?16:spread<=maxSpread?12:spread<=maxSpread*1.5?4:0;
  const rrScore=!Number.isFinite(rr)?0:rr>=minRR+.5?25:rr>=minRR?22:rr>=1.5?14:rr>=1?7:0;
  const roomScore=!Number.isFinite(room)?0:room>=3?15:room>=2?12:room>=1?8:room>.25?3:0;
  const stopScore=!Number.isFinite(stopPct)?0:stopPct<=2?20:stopPct<=4?15:stopPct<=6?10:stopPct<=8?5:0;
  const score=Math.round(clampScore(volumeScore+spreadScore+rrScore+roomScore+stopScore));
  const reasons=[];
  if(!Number.isFinite(volume)||volume<minVolume)reasons.push('حجم ۲۴ساعته به حداقل مجاز معامله نرسیده است');
  if(!Number.isFinite(spread)||spread>maxSpread)reasons.push('اسپرد از سقف مجاز بیشتر است یا قابل محاسبه نیست');
  if(!Number.isFinite(rr)||rr<minRR)reasons.push(`R/R خالص ${Number.isFinite(rr)?rr.toFixed(2):'نامعتبر'}؛ حداقل لازم ${minRR}`);
  if(!Number.isFinite(room)||room<=1)reasons.push('فضای کافی تا مقاومت بعدی احراز نشده است');
  if(Number.isFinite(stopPct)&&stopPct>8)reasons.push('فاصله حد ضرر بیش از ۸٪ است');
  return {score,components:{volume:volumeScore,spread:spreadScore,netRR:rrScore,resistanceRoom:roomScore,stopDistance:stopScore},reasons,volume,spread,rrNet:rr,resistanceRoom:room,stopDistancePct:stopPct};
}
function computeSurveillanceEligibility(coin,analysis,discovery,context={}){
  const now=Number.isFinite(context.now)?context.now:Date.now(),healthy=context.marketHealthy===true;
  const reasons=[];
  if(!discovery?.candidate)reasons.push(discovery?.reason||'الگوی معاملاتی بالقوه شناسایی نشده است');
  if(!healthy&&!analysis?.backtestMode)reasons.push('دریافت تازه بازار تأیید نشده است');
  if(coin?.marketClosed)reasons.push('بازار نماد بسته است');
  if(!Number.isFinite(coin?.quoteAt)||coin.quoteAt<=0||coin.quoteAt>now)reasons.push('زمان مظنه نامعتبر است');
  else if(now-coin.quoteAt>90000)reasons.push('مظنه خرید/فروش بیش از ۹۰ ثانیه قدیمی است');
  // Discovery/observation requires coherent 1H/4H context, not a completed risk model.
  // Invalid risk, stop distance and net R/R remain hard execution gates below.
  if(analysis?.snapshotMeta?.dataCoherent!==true)reasons.push('Snapshot تایم‌فریم‌های ۱H و ۴H هم‌تراز نیست');
  return {eligible:reasons.length===0,reasons};
}
function computeOpportunityDiscovery(coin,record){
  const h1=record?.tfMap?.['1h'],h4=record?.tfMap?.['4h'],risk=record?.risk;
  if(!h1||!h4||!isTimeframeValid(h1,'1h')||!isTimeframeValid(h4,'4h'))return {candidate:false,score:0,modes:[],formingModes:[],reason:'داده معتبر ۱H و ۴H لازم است'};
  const m1=h1.metrics||{},m4=h4.metrics||{},entry=Number(coin?.bestAsk||coin?.price);
  if(!(entry>0))return {candidate:false,score:0,modes:[],formingModes:[],reason:'قیمت معتبر در دسترس نیست'};
  // Structural context is derived from price pivots independently of the risk/entry model.
  const structural=findStructuralLevels(record.tfMap,entry);
  const support=Number.isFinite(risk?.support)?risk.support:structural.support?.price;
  const resistance=Number.isFinite(risk?.ceiling)?risk.ceiling:structural.resistance?.price;
  const supportDistance=Number.isFinite(support)?(entry-support)/entry*100:null;
  const resistanceRoom=Number.isFinite(resistance)?(resistance-entry)/entry*100:null;
  const emaDistance=Number.isFinite(m1.ema20)&&m1.ema20>0?Math.abs(entry-m1.ema20)/entry*100:null;
  const relVol=Math.max(Number(m1.volRatio)||0,Number(m4.volRatio)||0);
  const atrPct=Number.isFinite(m1.atr)&&m1.atr>0?m1.atr/entry*100:null;
  const spreadPct=Number.isFinite(risk?.spread)?risk.spread*100:(Number.isFinite(coin?.bestAsk)&&Number.isFinite(coin?.bestBid)&&coin.bestAsk>=coin.bestBid&&coin.bestAsk>0?((coin.bestAsk-coin.bestBid)/((coin.bestAsk+coin.bestBid)/2))*100:null);
  const volume=Number(coin?.volume)||0;
  const trend=Number(h1.trendScore)||0,macro=Number(h4.trendScore)||0;
  const modes=[],formingModes=[];
  const add=(target,id,ok,score,reason)=>{if(ok)target.push({id,label:OPPORTUNITY_STRATEGIES[id].label,score:clampScore(score),reason});};
  const bullStructure=m4.structure==='bullish'||(Number.isFinite(m4.plusDI)&&Number.isFinite(m4.minusDI)&&m4.plusDI>=m4.minusDI)||macro>=62;
  add(modes,'trend',macro>=60&&trend>=52&&m1.ema9>m1.ema20&&m1.rsi>=48&&m1.rsi<=74,
      66+(macro-60)*.35+(trend-52)*.25+(relVol>=1.2?5:0),
      'روند ۴H/۱H و هم‌جهتی EMA برای ادامه حرکت بررسی می‌شود');
  add(modes,'pullback',macro>=52&&trend>=42&&bullStructure&&((supportDistance!=null&&supportDistance<=2.6)||(emaDistance!=null&&emaDistance<=1.8))&&m1.lastClose>=m1.ema50*.97,
      62+(macro-52)*.25+(supportDistance!=null&&supportDistance<=1.5?8:0)+(emaDistance!=null&&emaDistance<=1?5:0),
      'روند میان‌مدت حفظ شده و قیمت به EMA20 یا حمایت نزدیک است');
  add(modes,'range',m4.adx<=23&&macro>=30&&macro<=68&&supportDistance!=null&&supportDistance<=2.8&&resistanceRoom!=null&&resistanceRoom>1,
      58+(23-m4.adx)*.55+(supportDistance<=1.5?9:0)+(macro>=40&&macro<=60?5:0),
      'قدرت روند پایین‌تر است و قیمت در محدوده حمایت/مقاومت قرار دارد');
  add(modes,'breakout',macro>=48&&trend>=43&&m1.rsi<78&&(relVol>=.9||m1.structure==='bullish'||h1.reversalScore>=45),
      59+(macro-48)*.25+(trend-43)*.2+(relVol>=1.5?8:relVol>=1.2?5:0),
      'زمینه روند و حجم برای بررسی شکست یا بازآزمایی مناسب است');

  // Forming signals are deliberately observation-only and are never passed to the trigger engine.
  if(!modes.some(x=>x.id==='trend'))add(formingModes,'trend',macro>=48&&trend>=40&&m1.ema9>=m1.ema20*.995&&m1.rsi>=42&&m1.rsi<=78,
      48+(macro-48)*.25+(trend-40)*.2+(relVol>=1?4:0),'زمینه روند در حال تقویت است؛ هم‌جهتی کامل و تأیید روند هنوز باقی مانده است');
  if(!modes.some(x=>x.id==='pullback'))add(formingModes,'pullback',macro>=45&&trend>=35&&((supportDistance!=null&&supportDistance<=3.8)||(emaDistance!=null&&emaDistance<=2.8))&&m1.lastClose>=m1.ema50*.94,
      46+(macro-45)*.2+(supportDistance!=null&&supportDistance<=2.5?5:0)+(emaDistance!=null&&emaDistance<=1.8?4:0),'قیمت به ناحیه اصلاح نزدیک شده؛ پایان اصلاح و تأیید بازگشت هنوز لازم است');
  if(!modes.some(x=>x.id==='range'))add(formingModes,'range',m4.adx<=28&&macro>=25&&macro<=72&&supportDistance!=null&&supportDistance<=4.2&&resistanceRoom!=null&&resistanceRoom>.5,
      44+(28-m4.adx)*.45+(supportDistance<=2.2?6:0),'قیمت در حال نزدیک‌شدن به بخش پایینی محدوده است؛ واکنش حمایتی هنوز تأیید نشده است');
  if(!modes.some(x=>x.id==='breakout'))add(formingModes,'breakout',macro>=40&&trend>=35&&m1.rsi<82&&(relVol>=.7||m1.structure==='bullish'||h1.reversalScore>=35),
      45+(macro-40)*.2+(trend-35)*.2+(relVol>=1?4:0),'زمینه شکست در حال شکل‌گیری است؛ بسته‌شدن بالای سطح یا بازآزمایی معتبر لازم است');

  // Backward-compatible discovery profile. It is not an entry authorization.
  const legacyTrend=Math.round((Number(h1.trendScore)||0)*.40+(Number(h4.trendScore)||0)*.60);
  const legacyReversal=Math.round((Number(h1.reversalScore)||0)*.40+(Number(h4.reversalScore)||0)*.60);
  const legacyBearish=Math.round((Number(h1.bearishReversalScore)||0)*.40+(Number(h4.bearishReversalScore)||0)*.60);
  const legacyRegime=macro>=55;
  const legacyMain=legacyRegime&&trend>=60&&legacyTrend>=58&&legacyReversal>=55;
  const legacyReversalSetup=legacyRegime&&trend>=50&&legacyTrend>=50&&legacyReversal>=60&&!(legacyTrend<=38&&legacyBearish>=55);
  const legacyWatch=legacyRegime&&trend>=50&&legacyTrend>=50&&legacyBearish<55;
  let legacyKind=null,legacyReason='';
  if(legacyMain){legacyKind='trend';legacyReason='شرایط کشف ادامه روند مطابق معیارهای موتور قدیمی برقرار است.';}
  else if(legacyReversalSetup){legacyKind='reversal';legacyReason='امتیاز برگشت و روند تجمیعی به آستانه کشف موتور قدیمی رسیده‌اند؛ تأیید ۱۵m/۵m هنوز الزامی است.';}
  else if(legacyWatch){legacyKind='watch';legacyReason='روند پایه قابل بررسی است؛ این فقط نامزد اولیه پایش است و سیگنال ورود محسوب نمی‌شود.';}
  if(legacyKind){
    const legacyScore=legacyMain?68+(macro-55)*.28+(trend-60)*.18+(legacyTrend-58)*.18+(legacyReversal-55)*.12:legacyReversalSetup?62+(macro-55)*.22+(legacyTrend-50)*.18+(legacyReversal-60)*.14:54+(macro-55)*.18+(trend-50)*.16+(legacyTrend-50)*.12;
    if(!modes.some(x=>x.id==='legacy')&&!formingModes.some(x=>x.id==='legacy'))modes.push({id:'legacy',label:OPPORTUNITY_STRATEGIES.legacy.label,score:clampScore(legacyScore),reason:legacyReason,legacyKind});
  }
  // Watch only. This mode is never sent to the trigger engine.
  if(!modes.length&&!formingModes.length&&macro<40&&trend>=60&&m1.ema9>m1.ema20&&m1.lastClose>m1.ema20&&
    m1.rsi>=50&&m1.rsi<=70&&m1.volRatio>=.7&&volume>=prefs.minVolume&&spreadPct!=null&&spreadPct>=0&&spreadPct<=prefs.maxSpread*100)
    add(formingModes,'recovery',true,40+(trend-60)*.15,'بهبود ۱ساعته در روند ضعیف ۴ساعته؛ فقط پایش تا تشکیل یک الگوی مستقل');
  if(!modes.length&&!formingModes.length)return {candidate:false,score:0,modes:[],formingModes:[],supportDistance,resistanceRoom,emaDistance,relVol,atrPct,spreadPct,legacyTrend,legacyReversal,legacyBearish,reason:'هیچ معیار سخت یا در حال شکل‌گیری برای الگوهای فعلی در این Snapshot پیدا نشد'};
  const structureScore=supportDistance==null?0:supportDistance<=1?20:supportDistance<=1.8?16:supportDistance<=2.8?11:supportDistance<=4.2?6:2;
  const volumeScore=relVol>=2?20:relVol>=1.5?16:relVol>=1.2?13:relVol>=1?9:relVol>=.8?5:relVol>=.6?2:0;
  const liquidityScore=(volume>=prefs.minVolume*20?8:volume>=prefs.minVolume*5?6:volume>=prefs.minVolume?4:0)+(spreadPct==null?0:spreadPct<=.10?7:spreadPct<=.20?5:spreadPct<=prefs.maxSpread*100?3:0);
  const volatilityScore=atrPct==null?0:atrPct>=.5&&atrPct<=4?10:atrPct>.2&&atrPct<=6?7:3;
  const momentumScore=clampScore((Number(h1.reversalScore)||0)*.06+(Number(h1.trendScore)||0)*.04,0,10);
  const allModes=[...modes,...formingModes],modeScore=Math.max(...allModes.map(x=>x.score));
  const score=Math.round(clampScore(modeScore*.25+structureScore+volumeScore+liquidityScore+volatilityScore+momentumScore));
  const tradeability=computeTradeabilityScore(coin,risk,{resistanceRoom});
  // Discovery rank is primarily technical; execution capacity stays a separate score.
  const rankingScore=Math.round(clampScore(score*.80+tradeability.score*.20));
  modes.sort((x,y)=>y.score-x.score);formingModes.sort((x,y)=>y.score-x.score);
  return {candidate:true,formingOnly:modes.length===0,stage:modes.length?'discovered':'forming',score,opportunityScore:score,tradeabilityScore:tradeability.score,tradeability,rankingScore,
    scoreComponents:{pattern:Math.round(modeScore*.25),structure:structureScore,relativeVolume:volumeScore,liquidity:liquidityScore,volatility:volatilityScore,momentum:momentumScore},
    modes,formingModes,primary:modes[0]||formingModes[0],supportDistance,resistanceRoom,emaDistance,relVol,atrPct,spreadPct,volume,support,resistance,
    discoveryProfile:legacyKind?'legacy-v4-compatible':'multi-strategy-v7',legacyKind,legacyTrendScore:legacyTrend,legacyReversalScore:legacyReversal,legacyBearishScore:legacyBearish};
}
function closedFrame(frame,key){
  if(!frame?.ready||!isTimeframeValid(frame,key)||!Array.isArray(frame.candles))return false;
  const closed=dropOpenCandleStrict(frame.candles,key);
  return closed.length>=30;
}
function assessStrategyTrigger(mode,coin,analysis,risk){
  const f15=analysis?.tfMap?.['15m'],f5=analysis?.tfMap?.['5m'];
  if(!closedFrame(f15,'15m')||!closedFrame(f5,'5m'))return {ready:false,missing:true,reasons:['داده معتبر و بسته‌شده ۱۵m و ۵m هنوز در دسترس نیست']};
  const c15=dropOpenCandleStrict(f15.candles,'15m'),c5=dropOpenCandleStrict(f5.candles,'5m');
  const m15=f15.metrics||{},m5=f5.metrics||{},last15=c15.at(-1),last5=c5.at(-1),prev5=c5.at(-2);
  if(!last15||!last5||!prev5)return {ready:false,missing:true,reasons:['کندل بسته‌شده کافی برای ماشه ورود وجود ندارد']};
  const now=Date.now(),fresh15=now-(last15.t+TIMEFRAMES['15m'].seconds*1000)<=2*TIMEFRAMES['15m'].seconds*1000,
    fresh5=now-(last5.t+TIMEFRAMES['5m'].seconds*1000)<=2*TIMEFRAMES['5m'].seconds*1000;
  const currentAsk=Number(coin.bestAsk>0?coin.bestAsk:coin.price);
  const avgVol=c5.slice(-21,-1).reduce((sum,c)=>sum+(Number(c.v)||0),0)/Math.max(1,Math.min(20,c5.length-1));
  const volumeRatio=avgVol>0?last5.v/avgVol:null;
  const prevHigh3=Math.max(...c5.slice(-4,-1).map(c=>c.h));
  const prevHigh20=Math.max(...c5.slice(-21,-1).map(c=>c.h));
  const green5=last5.c>last5.o;
  const rsiSeries5=rsiSeries(c5.map(c=>c.c),14),rsi5Prev=rsiSeries5.at(-2)??null;
  const rsi5Rising=Number.isFinite(m5.rsi)&&Number.isFinite(rsi5Prev)&&m5.rsi>rsi5Prev;
  const candle5=candleReversal(c5);
  const breakout=c5.length>=21&&Number.isFinite(prevHigh20)&&prev5.c<=prevHigh20&&last5.c>prevHigh20&&green5&&Number.isFinite(volumeRatio)&&volumeRatio>=1.15;
  const retestHigh=c5.length>=22?Math.max(...c5.slice(-22,-2).map(c=>c.h)):NaN;
  const retest=!breakout&&Number.isFinite(retestHigh)&&prev5.c>retestHigh&&last5.l<=retestHigh*1.003&&last5.c>retestHigh&&green5&&Number.isFinite(volumeRatio)&&volumeRatio>=.85;
  const confirmedLevel=retest?retestHigh:prevHigh20;
  const reasons=[];let context15=false,trigger5=false,triggerLevel=prevHigh3,setup='',entryReason='';
  if(!fresh15)reasons.push('آخرین کندل بسته‌شده ۱۵ دقیقه‌ای تازه نیست');
  if(!fresh5)reasons.push('آخرین کندل بسته‌شده ۵ دقیقه‌ای تازه نیست');
  if(mode.id==='trend'){
    context15=!!m15&&f15.trendScore>=50&&m15.ema9>m15.ema20&&m15.rsi>=50&&m15.rsi<=70&&last15.c>m15.ema20;
    trigger5=!!m5&&m5.ema9>m5.ema20&&m5.rsi>=48&&m5.rsi<=75&&last5.c>m5.ema9&&(breakout||retest);
    triggerLevel=confirmedLevel;setup=breakout?'ادامه روند؛ شکست سقف ۲۰ کندل ۵m':retest?'ادامه روند؛ بازآزمایی سقف ۵m':'ادامه روند؛ در انتظار ماشه';
    entryReason='تداوم روند ۴H/۱H، هم‌جهتی ۱۵m و شکست/بازآزمایی ۵m';
    if(!context15)reasons.push('زمینه ۱۵ دقیقه‌ای صعودی نیست؛ EMA9/20، RSI و بسته‌شدن بالای EMA20 باید هم‌جهت شوند');
    if(!trigger5)reasons.push('مومنتوم ۵ دقیقه‌ای یا شکست/بازآزمایی با حجم کافی تأیید نشده است');
  }else if(mode.id==='pullback'){
    context15=!!m15&&f15.trendScore>=45&&m15.rsi>=42&&m15.rsi<=68&&last15.c>=m15.ema20*.985&&(f15.reversalScore>=45||m15.ema9>=m15.ema20||rsi5Rising);
    trigger5=!!m5&&m5.rsi>=42&&m5.rsi<=72&&green5&&(candle5.score>=55||last5.c>prevHigh3)&&Number.isFinite(volumeRatio)&&volumeRatio>=1.0;
    triggerLevel=prevHigh3;setup='اصلاح و بازگشت؛ عبور از سقف کوتاه‌مدت ۵m';entryReason='حفظ زمینه ۴H/۱H، برگشت از EMA20/حمایت و تأیید کندل ۵m';
    if(!context15)reasons.push('اصلاح هنوز در ۱۵ دقیقه نشانه بازگشت معتبر ندارد');
    if(!trigger5)reasons.push('کندل بازگشتی ۵ دقیقه یا حجم نسبی لازم برای پایان اصلاح تأیید نشده است');
  }else if(mode.id==='range'){
    const rsi15Series=rsiSeries(c15.map(c=>c.c),14),rsi15Prev=rsi15Series.at(-2)??null;
    const rsi15Rising=Number.isFinite(m15.rsi)&&Number.isFinite(rsi15Prev)&&m15.rsi>rsi15Prev;
    context15=!!m15&&m15.rsi>=35&&m15.rsi<=62&&last15.c>=m15.ema20*.985&&(f15.reversalScore>=45||rsi15Rising);
    trigger5=!!m5&&m5.rsi>=38&&m5.rsi<=66&&green5&&(candle5.score>=55||last5.c>prevHigh3)&&Number.isFinite(volumeRatio)&&volumeRatio>=.85;
    triggerLevel=prevHigh3;setup='بازگشت از کف محدوده؛ تأیید کندل ۵m';entryReason='رژیم کم‌روند، نزدیکی به حمایت و نشانه بازگشت در ۱۵m/۵m';
    if(!context15)reasons.push('نشانه برگشت از حمایت در تایم‌فریم ۱۵ دقیقه کافی نیست');
    if(!trigger5)reasons.push('کندل یا مومنتوم صعودی ۵ دقیقه برای خروج از کف محدوده تأیید نشده است');
  }else if(mode.id==='legacy'){
    // Legacy discovery is intentionally followed by a fresh, closed-candle trigger.
    // Its discovery threshold is broader; its entry validation is not.
    const kind=mode.legacyKind||'watch';
    if(kind==='trend'){
      context15=!!m15&&f15.trendScore>=45&&m15.ema9>m15.ema20&&m15.rsi>=45&&m15.rsi<=72&&last15.c>=m15.ema20;
      trigger5=!!m5&&m5.ema9>=m5.ema20&&m5.rsi>=45&&m5.rsi<=75&&green5&&(last5.c>prevHigh3||candle5.score>=55)&&Number.isFinite(volumeRatio)&&volumeRatio>=.85;
      triggerLevel=prevHigh3;setup='الگوی روند قدیمی؛ تأیید مجدد در ۱۵m و ماشه ۵m';entryReason='نامزد موتور قدیمی، سپس هم‌جهتی ۱۵m و کندل بسته‌شده ۵m با حجم نسبی';
    }else if(kind==='reversal'){
      const rsi15Series=rsiSeries(c15.map(c=>c.c),14),rsi15Prev=rsi15Series.at(-2)??null;
      const rsi15Rising=Number.isFinite(m15.rsi)&&Number.isFinite(rsi15Prev)&&m15.rsi>rsi15Prev;
      context15=!!m15&&f15.reversalScore>=40&&m15.rsi>=40&&m15.rsi<=70&&last15.c>=m15.ema20*.985&&(rsi15Rising||m15.ema9>=m15.ema20);
      trigger5=!!m5&&m5.rsi>=40&&m5.rsi<=72&&green5&&(candle5.score>=50||last5.c>prevHigh3)&&Number.isFinite(volumeRatio)&&volumeRatio>=.85;
      triggerLevel=prevHigh3;setup='الگوی برگشت قدیمی؛ تأیید ساختار در ۱۵m/۵m';entryReason='امتیاز برگشت موتور قدیمی، سپس بازگشت ۱۵ دقیقه‌ای و کندل صعودی بسته‌شده ۵ دقیقه';
    }else{
      context15=!!m15&&f15.trendScore>=43&&m15.rsi>=45&&m15.rsi<=72&&last15.c>=m15.ema20*.99&&(f15.reversalScore>=40||m15.ema9>=m15.ema20);
      trigger5=!!m5&&m5.rsi>=43&&m5.rsi<=74&&green5&&(breakout||retest||candle5.score>=55)&&Number.isFinite(volumeRatio)&&volumeRatio>=.9;
      triggerLevel=breakout||retest?confirmedLevel:prevHigh3;setup='نامزد اولیه قدیمی؛ در انتظار تأیید مستقل ماشه';entryReason='الگوی پایه موتور قدیمی، با الزام تأیید تازه و بسته‌شده در ۱۵m/۵m';
    }
    if(!context15)reasons.push('زمینه ۱۵ دقیقه‌ای نامزد قدیمی هنوز تأیید نشده است');
    if(!trigger5)reasons.push('ماشه کندل بسته‌شده ۵ دقیقه‌ای برای نامزد قدیمی هنوز تأیید نشده است');
  }else{
    context15=!!m15&&f15.trendScore>=45&&m15.rsi>=45&&m15.rsi<=75&&last15.c>=m15.ema20*.995;
    trigger5=breakout||retest;triggerLevel=confirmedLevel;setup=breakout?'شکست سقف ۲۰ کندل ۵m با حجم':retest?'شکست و بازآزمایی سطح ۵m':'شکست/بازآزمایی تأیید نشده';entryReason=breakout?'بسته‌شدن بالای سقف ۲۰ کندل با حجم نسبی حداقل ۱٫۱۵ برابر':retest?'بازگشت به سطح شکسته‌شده و بسته‌شدن بالای آن با حجم نسبی حداقل ۰٫۸۵ برابر':'شکست یا بازآزمایی هنوز تأیید نشده است';
    if(!context15)reasons.push('زمینه ۱۵ دقیقه‌ای شکست را تأیید نمی‌کند');
    if(!trigger5)reasons.push('شکست یا بازآزمایی ۵ دقیقه با حجم نسبی کافی مشاهده نشده است');
  }
  if(!(Number.isFinite(triggerLevel)&&triggerLevel>0))reasons.push('سطح ماشه قابل محاسبه نیست');
  const entryLow=Number.isFinite(triggerLevel)?triggerLevel*.997:null,entryHigh=Number.isFinite(triggerLevel)?triggerLevel*1.008:null;
  const priceInZone=Number.isFinite(currentAsk)&&Number.isFinite(entryLow)&&Number.isFinite(entryHigh)&&currentAsk>=entryLow&&currentAsk<=entryHigh;
  const spreadOk=Number.isFinite(risk?.spread)&&risk.spread<=prefs.maxSpread;
  const rounded39=window.Signal39?.evaluate(currentAsk,risk?.takeProfit,risk?.stopLoss,risk?.spread,prefs,formatPrice,levelPrice);
  const rrOk=Number.isFinite(risk?.rrNet)&&risk.rrNet>=prefs.minRR&&rounded39?.rr>=prefs.minRR;
  if(!rrOk&&risk?.rrNet>=prefs.minRR)reasons.push('پس از گرد کردن قیمت یا احتساب هزینه‌ها، نسبت معتبر نیست');
  if(!priceInZone)reasons.push('قیمت از محدوده ورود مجاز خارج است؛ از تعقیب قیمت خودداری کنید');
  if(!spreadOk)reasons.push('اسپرد فعلی از سقف مجاز عبور کرده است');
  if(!rrOk)reasons.push(Number.isFinite(risk?.rrNet)?`R/R خالص کمتر از حداقل ${prefs.minRR} است`:risk?.rrUnavailableReason||'نسبت سود به زیان خالص قابل محاسبه نیست');
  const technicalReady=fresh15&&fresh5&&context15&&trigger5&&Number.isFinite(triggerLevel)&&triggerLevel>0&&priceInZone;
  const ready=technicalReady&&spreadOk&&rrOk;
  const triggerPattern=['trend','breakout'].includes(mode.id)?(breakout?'breakout':retest?'retest':null):null;
  return {ready,technicalReady,missing:false,reasons,setup,triggerPattern,triggerLevel,entryLow,entryHigh,entryReference:currentAsk,entryZoneOk:priceInZone,fresh15,fresh5,volumeRatio,trend15:f15.trendScore,rsi15:m15.rsi,rsi5:m5.rsi,ema9_15:m15.ema9,ema20_15:m15.ema20,ema9_5:m5.ema9,ema20_5:m5.ema20,triggerCandleAt:last5.t,invalidationCandle:triggerLevel,invalidationHard:risk?.stopLoss,entryReason,context15,trigger5};
}
function universalExecutionRiskFailures(risks){
  const universal=new Set(['اسپرد','اعتبار داده اجباری','نسبت سود به زیان خالص','حجم ۲۴ساعته','فضای سود تا مقاومت']);
  return (risks||[]).filter(x=>universal.has(String(x?.name||''))&&x.ok!==true);
}
function strategyContextDiagnostics(decision){
  const rows=[...(decision?.rows||[]).filter(x=>x.ok!==true),...(decision?.risks||[]).filter(x=>x.name==='حمایت ساختاری'&&x.ok!==true)];
  return rows.map(x=>({name:x.name,value:x.val??null,threshold:x.need??null,passed:x.ok===true,hardForAllStrategies:false}));
}
function computeEntryOpportunity(coin,record){
  if(!coin||!record?.tfMap)return {state:'pending',coin,reason:['داده تحلیلی هنوز دریافت نشده است'],updatedAt:Date.now(),strategyCandidate:false,surveillanceEligible:false,executionEligible:false};
  const a=finalizeRecord(coin,record),dec=computeDecision(coin,a),risk=a.risk,discovery=computeOpportunityDiscovery(coin,a);
  if(!discovery.candidate)return {state:'blocked',baseReady:false,surveillanceEligible:false,executionEligible:false,strategyCandidate:false,coin,analysis:a,decision:dec,reasons:[discovery.reason||'الگوی معاملاتی بالقوه شناسایی نشد'],updatedAt:Date.now(),priority:0,opportunityScore:0,tradeabilityScore:0};
  const surveillance=computeSurveillanceEligibility(coin,a,discovery,{marketHealthy,now:Date.now()});
  const selected=discovery.modes[0]||discovery.formingModes?.[0];
  const strategyDiagnostics=strategyContextDiagnostics(dec);
  const surveillanceBase={coin,analysis:a,decision:dec,discovery,strategyCandidate:true,strategyId:selected.id,strategy:selected.label,strategyDiagnostics,opportunityScore:discovery.score,tradeabilityScore:discovery.tradeabilityScore,tradeability:discovery.tradeability,rankingScore:discovery.rankingScore,priority:discovery.rankingScore,updatedAt:Date.now()};
  if(!surveillance.eligible){
    return {...surveillanceBase,state:'wait',pipelineStage:'discovered',pipelineStageLabel:'کشف اولیه؛ داده یا هم‌ترازی برای پایش کافی نیست',baseReady:false,surveillanceEligible:false,executionEligible:false,surveillanceReasons:surveillance.reasons,executionBlockers:['پایش فعال تا تازه‌شدن مظنه و معتبرشدن Snapshot آغاز نمی‌شود'],reasons:[...surveillance.reasons],softWarnings:[]};
  }
  const globalFailures=universalExecutionRiskFailures(dec.risks);
  const globalMissing=globalFailures.map(x=>`${x.name}: ${x.ok===null?'داده یا محاسبه در دسترس نیست':`مقدار ${x.val}؛ شرط لازم ${x.need}`}`);
  if(!marketHealthy)globalMissing.push('داده تازه بازار تأیید نشده است');
  if(coin.marketClosed)globalMissing.push('بازار نماد بسته است');
  if(Date.now()-(coin.quoteAt||0)>90000)globalMissing.push('قیمت خرید/فروش بیش از ۹۰ ثانیه قدیمی است');
  if(a.snapshotMeta?.dataCoherent!==true)globalMissing.push('Snapshot تایم‌فریم‌های ۱H و ۴H هم‌تراز نیست');
  if(!risk||risk.integrity?.valid!==true)globalMissing.push('محاسبه ریسک یا صحت Snapshot معتبر نیست');
  if(!prefs.costAssumptionsConfirmed)globalMissing.push('کارمزد، لغزش و حداقل حجم باید در تنظیمات تأیید شوند');
  const softWarnings=(dec.rows||[]).filter(x=>x.hard===false&&x.ok!==true).map(x=>`${x.name}: عامل تأییدی هنوز برقرار نیست (${x.val??'نامشخص'}؛ معیار ${x.need}).`);
  const riskDistance=risk?.entry>0&&Number.isFinite(risk.stopLoss)?(risk.entry-risk.stopLoss)/risk.entry:Infinity;
  if(riskDistance>.08)globalMissing.push('فاصله حد ضرر از ورود بیش از ۸٪ است؛ اندازه ریسک برای این فرصت مناسب نیست');
  if(risk&&(!(Number.isFinite(risk.positionSize)&&risk.positionSize>0)||!(Number.isFinite(risk.notional)&&risk.notional>0)||risk.notional>prefs.capital+1e-8))globalMissing.push('اندازه موقعیت یا ارزش اسمی معامله با سرمایه و بودجه ریسک سازگار نیست');
  // Surveillance is independent of execution permission. Economic gates remain mandatory
  // for entry, but closed 15m/5m candles are still evaluated to explain a blocked setup.
  if(discovery.formingOnly)globalMissing.push('الگوی کامل ورود تشکیل نشده است؛ فقط پایش');
  const executionEligible=globalMissing.length===0;
  const executionBlockers=[...new Set(globalMissing)];
  const base={...surveillanceBase,baseReady:executionEligible,surveillanceEligible:true,executionEligible,executionBlockers,softWarnings};
  if(discovery.formingOnly){
    const mode=discovery.formingModes?.[0];
    return {...base,state:'wait',pipelineStage:'forming',pipelineStageLabel:'فرصت در حال شکل‌گیری؛ هنوز ستاپ سخت یک استراتژی کامل نشده است',formingOnly:true,triggerFramesReady:false,technicalTriggerReady:false,triggerReady:false,reasons:[mode?.reason||'نشانه اولیه وجود دارد؛ تأیید ساختار و ماشه هنوز باقی است',...executionBlockers]};
  }
  const f15=a.tfMap?.['15m'],f5=a.tfMap?.['5m'];
  if(!closedFrame(f15,'15m')||!closedFrame(f5,'5m')){
    const missing=[];if(!closedFrame(f15,'15m'))missing.push('داده معتبر و بسته‌شده ۱۵ دقیقه‌ای در صف دریافت پایش است');if(!closedFrame(f5,'5m'))missing.push('داده معتبر و بسته‌شده ۵ دقیقه‌ای در صف دریافت پایش است');
    return {...base,state:'wait',pipelineStage:'forming',pipelineStageLabel:'در حال شکل‌گیری؛ داده ماشه ۱۵m/۵m هنوز کامل نیست',triggerFramesReady:false,triggerFresh15:false,triggerFresh5:false,triggerContextReady:false,trigger5Ready:false,triggerPriceInZone:false,technicalTriggerReady:false,triggerReady:false,reasons:[...executionBlockers,...missing,...softWarnings]};
  }
  const assessments=discovery.modes.map(mode=>({mode,result:assessStrategyTrigger(mode,coin,a,risk)})).sort((x,y)=>(Number(y.result.ready)-Number(x.result.ready))||(Number(y.result.technicalReady)-Number(x.result.technicalReady))||(y.mode.score-x.mode.score));
  const chosen=assessments[0],mode=chosen.mode,ev=chosen.result;
  const technicalReady=ev.technicalReady===true;
  const ready=executionEligible&&ev.ready===true;
  let reasons;
  if(ready)reasons=[`استراتژی ${mode.label} در ۱۵m و ۵m تأیید شده است`,`کندل‌های بررسی‌شده بسته و تازه‌اند`,`R/R خالص ${risk.rrNet.toFixed(2)} و حداقل مجاز ${prefs.minRR} رعایت شده است`];
  else if(technicalReady&&!executionEligible)reasons=[`ماشه تکنیکی ${mode.label} در ۱۵m/۵m تشکیل شده، اما مجوز ورود به دلیل شروط اقتصادی یا تنظیمات صادر نمی‌شود.`,...executionBlockers,...softWarnings];
  else reasons=[...executionBlockers,...(ev.reasons||[]),...softWarnings];
  const support=risk?.support??discovery.support,resistance=risk?.ceiling??discovery.resistance;
  const pipelineStage=ready?'entry-confirmed':'forming';
  const pipelineStageLabel=ready?'شرایط ورود تأیید شده':technicalReady?'ماشه فنی تشکیل شده؛ مجوز ورود صادر نشده':'در حال شکل‌گیری؛ تأیید ساختار ۱۵m/۵m باقی است';
  return {...base,strategyId:mode.id,strategy:mode.label,state:ready?'ready':'wait',pipelineStage,pipelineStageLabel,triggerFramesReady:true,triggerFresh15:ev.fresh15===true,triggerFresh5:ev.fresh5===true,triggerContextReady:ev.context15===true,trigger5Ready:ev.trigger5===true,triggerPriceInZone:ev.entryZoneOk===true,technicalTriggerReady:technicalReady,triggerReady:ready,triggerCandidateReady:technicalReady,modeScore:mode.score,reasons:[...new Set(reasons)],setup:ev.setup,triggerPattern:ev.triggerPattern,entryReason:ev.entryReason,triggerLevel:ev.triggerLevel,entryLow:ev.entryLow,entryHigh:ev.entryHigh,entryReference:ev.entryReference,target:risk?.takeProfit??null,stopLoss:risk?.stopLoss??null,rrNet:risk?.rrNet??null,positionSize:risk?.positionSize??null,notional:risk?.notional??null,riskAmount:risk?.riskAmount??null,support,resistance,spread:risk?.spread??null,strategyDiagnostics,volumeRatio:ev.volumeRatio,trend1:a.tfMap['1h']?.trendScore,trend4:a.tfMap['4h']?.trendScore,trend15:ev.trend15,rsi15:ev.rsi15,rsi5:ev.rsi5,ema9_15:ev.ema9_15,ema20_15:ev.ema20_15,ema9_5:ev.ema9_5,ema20_5:ev.ema20_5,triggerCandleAt:ev.triggerCandleAt,invalidationCandle:ev.invalidationCandle,invalidationHard:ev.invalidationHard};
}
const OPPORTUNITY_HISTORY_KEY='nb4:opportunity-history-v1';
function tehranDayKey(at=Date.now()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(at));
  const get=t=>parts.find(x=>x.type===t)?.value||'00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function readOpportunityHistory(){
  try{const parsed=JSON.parse(LS(OPPORTUNITY_HISTORY_KEY)||'[]');return Array.isArray(parsed)?parsed.filter(x=>x&&typeof x.key==='string'&&Number.isFinite(x.at)):[];}catch{return [];}
}
function recordOpportunityHistory(op){
  if(!op?.triggerReady||!op.coin?.nobitexSymbol)return;
  const candleAt=op.triggerCandleAt||0,day=tehranDayKey(),key=`${day}|${op.coin.nobitexSymbol}`;
  const rows=readOpportunityHistory();if(rows.some(x=>x.key===key))return;
  rows.push({key,day,at:Date.now(),symbol:op.coin.nobitexSymbol,base:op.coin.symbol,strategyId:op.strategyId||null,strategy:op.strategy||null,
    opportunityScore:op.opportunityScore??null,entry:op.entryReference??null,target:op.target??null,stopLoss:op.stopLoss??null,rrNet:op.rrNet??null,candleAt});
  rows.sort((a,b)=>a.at-b.at);if(rows.length>1000)rows.splice(0,rows.length-1000);
  LS(OPPORTUNITY_HISTORY_KEY,JSON.stringify(rows));
}
function opportunityHistorySummary(){
  const rows=readOpportunityHistory(),today=tehranDayKey(),todayRows=rows.filter(x=>x.day===today);
  const days=new Set(rows.filter(x=>Date.now()-x.at<=30*86400000).map(x=>x.day));
  const count30=rows.filter(x=>Date.now()-x.at<=30*86400000).length;
  return {today:todayRows.length,todayRows,count30,activeDays30:days.size,averagePerCalendarDay30:count30/30};
}
const entryDeliveries=new Set(),uncertainEntryCandles=new Map();
let lastEntryDelivery=null;
const deliveryLabels={notSent:'ارسال ثبت نشده',legacy:'واردشده از دفتر بازبینی؛ اعلان نامشخص',pending:'درخواست ارسال؛ نتیجه هنوز ثبت نشده',posted:'تحویل به سیستم اعلان',scheduled:'در صف اعلان محلی',permission:'مجوز اعلان داده نشده',channel:'کانال «هشدار موقعیت ورود» بسته است',disabled:'اعلان برنامه خاموش است',unavailable:'ارسال اعلان ناموفق بود',unknown:'نتیجهٔ ارسال مشخص نیست',unconfirmed:'تأیید ورود دریافت نشد'};
function readEntryLedger(){
  try{const data=JSON.parse(LS('nb4:entry-opportunity-alerts')||'{}');if(data&&typeof data==='object'&&!Array.isArray(data))return data;}catch{}
  return {};
}
async function notifyEntryOpportunity(op){
  if(!scannerActive()||!entryPresentation(op).allowed)return;
  const symbol=op.coin.nobitexSymbol,candleAt=op.triggerCandleAt||0,key=`${symbol}:${candleAt}`;
  recordOpportunityHistory(op);
  if(entryDeliveries.has(key)||permitEvents?.suppressRepeat(key)||uncertainEntryCandles.get(symbol)>=candleAt||readEntryLedger()[symbol]>=candleAt)return;
  entryDeliveries.add(key);
  try{
    const audit=window.Signal39,signal=audit.snapshot(op,prefs,formatPrice,levelPrice);
    if(!signal){entryDeliveries.delete(key);return 'unconfirmed'}
    if(!await audit.claim(signal)){entryDeliveries.delete(key);return 'duplicate'}
    await audit.append(key,'requested');
    const latest=opportunityState.get(op.coin.id),check=audit.snapshot(op,prefs,formatPrice,levelPrice);
    if(!scannerActive()||!marketHealthy||op.coin.marketClosed||navigator.onLine===false||!check||check.quoteAt!==signal.quoteAt||check.entry!==signal.entry||check.stop!==signal.stop||check.target!==signal.target||JSON.stringify(check.policy)!==JSON.stringify(signal.policy)||
      (latest&&latest!==op&&(!latest.triggerReady||latest.target!==signal.target||latest.stopLoss!==signal.stop||latest.entryReference!==signal.entry||latest.triggerCandleAt!==candleAt))){
      await audit.append(key,'cancelled',{reason:'مجوز یا مظنه هنگام ثبت تغییر کرد'});entryDeliveries.delete(key);return 'unconfirmed';
    }
  }catch(err){entryDeliveries.delete(key);eventLog('ثبت قطعی سیگنال انجام نشد؛ اعلان متوقف شد: '+String(err),'info');return 'storage-error'}
  permitEvents?.delivery(key,'pending');
  const body=`ورود مرجع: ${formatPrice(op.entryReference)} USDT\nهدف: ${formatPrice(op.target)}  ·  حد ضرر: ${formatPrice(op.stopLoss)}\nنسبت سود به زیان خالص: ${op.rrNet.toFixed(2)}`;
  eventLog(`${op.coin.symbol}: ماشه و شروط ورود تأیید شد؛ ${body.replaceAll('\n',' | ')}`,'signal');
  return Promise.resolve(notif.notify('تأیید موقعیت ورود دریافت شد','',key,'buy',symbol)).catch(()=>'unknown').then(async result=>{
    const status=Object.hasOwn(deliveryLabels,result)?result:'unknown';
    try{await window.Signal39.append(key,'result',{status})}catch{eventLog('ذخیره نتیجه اعلان ناموفق بود','info')}
    lastEntryDelivery={symbol,candleAt,status,at:Date.now()};
    permitEvents?.delivery(key,status);
    eventLog(`${symbol}: ${deliveryLabels[status]}`,'info');
    if(status==='unknown'||status==='posted'||status==='scheduled')uncertainEntryCandles.set(symbol,Math.max(candleAt,uncertainEntryCandles.get(symbol)||0));
    if(status==='posted'||status==='scheduled'){
      const ledger=readEntryLedger();
      if(!(ledger[symbol]>candleAt))ledger[symbol]=candleAt;
      const keys=Object.keys(ledger);if(keys.length>250)for(const k of keys.slice(0,keys.length-250))delete ledger[k];
      if(LS('nb4:entry-opportunity-alerts',JSON.stringify(ledger))===null)eventLog('ثبت نتیجهٔ اعلان در حافظهٔ محلی ناموفق بود','info');
    }
    scheduleRender();
    return status;
  }).finally(()=>entryDeliveries.delete(key));
}
const ENTRY_CONFIRMATION_MS=6000;
function publishOpportunity(coin,record,force=false){
  const frameStamp=k=>record?.tfMap?.[k]?.candles?.at(-1)?.t||0;
  const frameKey=['1h','4h','15m','5m'].map(frameStamp).join(':');
  const policy=[frameKey,prefs.minRR,prefs.feeRate,prefs.sellFeeRate,prefs.slippageRate,prefs.maxSpread,prefs.minVolume,prefs.minQuality,prefs.capital,prefs.riskPct,prefs.costAssumptionsConfirmed,record?.stopTf].join('|');
  const fingerprint=[coin.marketClosed,coin.volume,record?.updatedAt||0,coin.quoteAt||0,coin.price||0,coin.bestAsk||0,coin.bestBid||0,frameStamp('1h'),frameStamp('4h'),frameStamp('15m'),frameStamp('5m'),policy,marketHealthy,Math.floor(Date.now()/5000)].join('|');
  const previous=opportunityState.get(coin.id),quoteAt=coin.quoteAt;
  const age=Date.now()-quoteAt;
  if(!force&&previous?._fingerprint===fingerprint&&previous.analysis===record&&age>=0&&age<=(previous.candidateCount?15000:90000))return previous;
  const next=computeEntryOpportunity(coin,record),now=Date.now(),candidateAt=next.triggerCandleAt||0;
  if(next.triggerReady){
    // A redraw is not a market observation. Count monotonic quote receipts, not timer ticks.
    const fresh=Number.isFinite(quoteAt)&&quoteAt>0&&quoteAt<=now&&now-quoteAt<=15000;
    const sameCandidate=fresh&&previous?.candidateCandleAt===candidateAt&&candidateAt>0&&previous.candidateCount>0&&
      now>=previous.lastCandidateAt&&now-previous.lastCandidateQuoteAt<=15000&&quoteAt>=previous.lastCandidateQuoteAt&&
      previous.strategyId===next.strategyId&&previous.target===next.target&&previous.stopLoss===next.stopLoss&&previous.setup===next.setup&&previous.triggerLevel===next.triggerLevel&&previous._policy===policy;
    next._policy=policy;
    next.candidateSince=sameCandidate?previous.candidateSince:now;
    next.firstCandidateQuoteAt=sameCandidate?previous.firstCandidateQuoteAt:fresh?quoteAt:0;
    next.lastCandidateQuoteAt=fresh?quoteAt:0;
    next.lastCandidateAt=now;next.candidateCandleAt=candidateAt;
    next.candidateCount=sameCandidate?previous.candidateCount+Number(quoteAt>previous.lastCandidateQuoteAt):fresh?1:0;
    const confirmed=sameCandidate&&next.candidateCount>=2&&quoteAt-next.candidateSince>=ENTRY_CONFIRMATION_MS;
    next.triggerCandidateReady=true;next.triggerReady=confirmed;
    if(!confirmed){next.state='wait';next.pipelineStage='await-quote';next.pipelineStageLabel='ماشه تشکیل شده؛ منتظر مظنهٔ تازه برای تأیید نهایی';next.reasons=['تأیید نهایی به دو مظنهٔ تازه برای همان ماشه و کندل، با فاصلهٔ حداقل ۶ ثانیه نیاز دارد.'];}
  } else {
    next.triggerCandidateReady=false;next.candidateCandleAt=0;next.candidateSince=0;next.candidateCount=0;
    if(next.state==='wait'&&next.executionEligible===true&&next.triggerFramesReady&&typeof window!=='undefined'){
      const near=window.NobitexTradingSessionCore?.classifyOpportunityBuckets([next],prefs.minRR,{maxSpread:prefs.maxSpread,minVolume:prefs.minVolume})?.nearEntry?.[0];
      if(near){next.pipelineStage='near-entry';next.pipelineStageLabel=near.proximityReason;}
    }
  }
  if(previous?.triggerReady&&(!next.triggerReady||next.triggerCandleAt!==previous.triggerCandleAt||previous.target!==next.target||previous.stopLoss!==next.stopLoss)){
    const reason=next.triggerCandleAt!==previous.triggerCandleAt&&next.triggerCandleAt?'کندل جدید':previous.target!==next.target||previous.stopLoss!==next.stopLoss?'تغییر سطوح':next.pipelineStageLabel||'پایان تأیید';
    if(typeof window!=='undefined'&&coin.nobitexSymbol)window.Signal39?.append(`${coin.nobitexSymbol}:${previous.triggerCandleAt}`,'invalidated',{reason,reasons:next.reasons||[]}).catch(()=>eventLog('ثبت ابطال ناموفق بود','info'));
  }
  next.snapshot40={at:quoteAt,ask:coin.bestAsk,bid:coin.bestBid,volume:coin.volume,frames:frameKey};
  next._fingerprint=fingerprint;opportunityState.set(coin.id,next);
  if(!previous||previous.pipelineStage!==next.pipelineStage||previous.strategyId!==next.strategyId||Math.abs((previous.opportunityScore||0)-(next.opportunityScore||0))>=5)scheduleWsSync();
  if((!!previous?.triggerReady!==!!next.triggerReady||!!previous?.triggerCandidateReady!==!!next.triggerCandidateReady)&&typeof scheduleRender==='function')scheduleRender();
  if(next.triggerReady&&(previous?.triggerReady!==true||previous.triggerCandleAt!==next.triggerCandleAt)){
    if(typeof permitEvents!=='undefined')permitEvents?.add(next,prefs.costAssumptionsConfirmed);
    notifyEntryOpportunity(next);
    try{if(typeof permitReview!=='undefined'&&permitReview?.add(next,prefs))renderReview();}catch(e){eventLog('ثبت ارزیابی مجوز: '+e.message,'info');}
  }
  // Shadow evaluation only consumes published results. Never feed it into admission.
  try{if(typeof pullbackLab!=='undefined'&&pullbackLab&&scannerActive())pullbackLab.observe(next,prefs,now,marketHealthy);}catch(e){eventLog('ارزیابی آزمایشی: '+e.message,'info');}
  return next;
}
async function ensureOpportunityFrames(coin){
  if(!scannerActive())return null;
  if(opportunityInflight.has(coin.id))return opportunityInflight.get(coin.id);
  const current=analysisCache.get(coin.id);if(!current)return null;
  const pre=computeEntryOpportunity(coin,current);if(!pre.baseReady)return pre; // Strict trading gates remain unchanged.
  triggerMonitorLastAt.set(coin.id,Date.now());
  const task=(async()=>{
    const patch={};
    for(const key of ['15m','5m']){
      if(!scannerActive()||!frameDue(coin,key))continue;
      const res=await fetchTimeframe(coin,key,urgent36(opportunityState.get(coin.id))?21:STRICT_TRIGGER_FETCH_PRIORITY,false);
      const item=res.ready?analyzeTimeframe(res.candles,key,res.source):{ready:false,tf:key,trendScore:null,reversalScore:null,bearishReversalScore:null,dataQuality:res.quality?.quality??0,labels:[],candles:res.candles||[],candlesCount:(res.candles||[]).length};
      Object.assign(item,{source:res.source,pair:res.pair,stale:res.stale,networkError:res.networkError,error:res.error,validation:res.validation,fetchedAt:res.fetchedAt,dataQualityDetail:item.dataQualityDetail||res.quality||null});
      patch[key]=item;
    }
    if(!coinById.has(coin.id))return null;
    coin=coinById.get(coin.id);
    if(Object.keys(patch).length){
      let updated=finalizeRecord(coin,mergeLiveFrames(coin,current,patch));
      const assessment=computeEntryOpportunity(coin,updated),q15=timeframeQualitySnapshot(updated.tfMap,'15m',true),q5=timeframeQualitySnapshot(updated.tfMap,'5m',true);
      updated=reconcileTriggerMonitoring(updated,assessment,q15,q5,Date.now());
      analysisCache.set(coin.id,updated);publishOpportunity(coin,updated,true);recordDiagnosticSnapshot(coin,updated);
    }
    const finalRecord=analysisCache.get(coin.id)||current;
    const assessment=publishOpportunity(coin,finalRecord);
    scheduleRender();
    return assessment;
  })().catch(e=>{eventLog(`${coin.symbol}: بررسی ماشه ورود ناموفق بود؛ ${e.message}`,'info');return publishOpportunity(coin,analysisCache.get(coin.id)||current)}).finally(()=>opportunityInflight.delete(coin.id));
  opportunityInflight.set(coin.id,task);return task;
}
async function runOpportunityRefresh(){
  if(opportunityRefreshBusy||!scannerActive()||!marketHealthy||!allCoins.length)return;
  opportunityRefreshBusy=true;lastOpportunityPass=Date.now();
  try{
    const sessionSymbols=tradingSession?.status==='active'&&Date.now()<tradingSession.endsAt?new Set(tradingSession.symbols.map(x=>x.symbol)):null;
    const monitorCandidates=[],dailyCandidates=[];
    for(const coin of allCoins){
      let rec=analysisCache.get(coin.id);if(!rec||opportunityInflight.has(coin.id))continue;
      let pre=publishOpportunity(coin,rec),m=pre.analysis?.mtf||rec.mtf;
      const q15=rec.tfMap?.['15m']?timeframeQualitySnapshot(rec.tfMap,'15m',true):null,q5=rec.tfMap?.['5m']?timeframeQualitySnapshot(rec.tfMap,'5m',true):null;
      const reconciled=reconcileTriggerMonitoring(rec,pre,q15,q5,Date.now());
      if(reconciled!==rec){rec=reconciled;analysisCache.set(coin.id,rec);pre=publishOpportunity(coin,rec,true);m=pre.analysis?.mtf||rec.mtf;recordDiagnosticSnapshot(coin,rec);}
      if(pre.surveillanceEligible){
        // Session selection never removes a global candidate. Every other dispatch
        // retains the age-based queue even while focus jobs keep arriving.
        const pulse=updateMonitorPulse(coin,pre),lastMonitorAt=triggerMonitorLastAt.get(coin.id)||0;
        const needsFrames=['15m','5m'].some(k=>frameDue(coin,k));
        monitorCandidates.push({coin,op:pre,pulse,lastMonitorAt,waitSince:rec.triggerMonitoring?.queuedAt||0,needsFrames,strict:pre.executionEligible===true,sessionSelected:!!sessionSymbols?.has(coin.nobitexSymbol),queueState:rec.triggerMonitoring?.queueState||'queued'});
        const lastDiag=monitorDiagnosticAt.get(coin.id)||0;
        if(Date.now()-lastDiag>=MONITOR_DIAGNOSTIC_MS){monitorDiagnosticAt.set(coin.id,Date.now());recordDiagnosticSnapshot(coin,rec);}
        if(!rec.tfMap?.['1d']?.ready&&frameDue(coin,'1d'))dailyCandidates.push({coin,score:monitorQueueScore({coin,op:pre})});
      }else if(pre.strategyCandidate||m?.monitorKey==='early'){
        // Persist an explicit ineligible state and release previously active monitors.
        const lastDiag=monitorDiagnosticAt.get(coin.id)||0;if(Date.now()-lastDiag>=MONITOR_DIAGNOSTIC_MS){monitorDiagnosticAt.set(coin.id,Date.now());recordDiagnosticSnapshot(coin,rec);}
      }
    }
    const now=Date.now();
    const due=monitorCandidates.filter(x=>x.needsFrames&&now-x.lastMonitorAt>=TRIGGER_MONITOR_SYMBOL_COOLDOWN_MS);
    // Bound priority boosts so established jobs cannot starve.
    rank32(due,now);
    recovery32.tiers=[0,1,2,3].map(k=>due.filter(x=>x.tier===k).length).concat(allCoins.length-monitorCandidates.length);
    for(const coin of allCoins){const op=opportunityState.get(coin.id);if(op){observe32(coin,op,now);if(typeof sample33==='function')sample33(coin,op,now);}}
    // Do not wait for the entire 1H/4H universe scan to become idle. The shared request queue
    // still enforces rate limits and prioritizes strict checks over surveillance requests.
    for(const x of due){const tf=x.op.analysis?.tfMap;
      // A bounded extra credit for jobs missing both trigger intervals, never bypass backoff.
      if(['5m','15m'].every(k=>!tf?.[k]?.ready||frameDue(x.coin,k)))x.order-=12000;
    }
    due.sort((a,b)=>a.order-b.order||compareMonitorQueueCandidates(a,b));
    focusOrder40=planFocus40(due,now);
    pendingMonitors=due.map(x=>x.coin.id);
    drainMonitorQueue().catch(e=>eventLog('صف پایش: '+e.message));
    // Daily OHLC remains optional and is scheduled outside the primary 5m/15m surveillance queue.
    if(!due.length&&opportunityInflight.size===0&&!triggerMonitorBusy&&dailyCandidates.length&&Date.now()>=nextDailyMonitorAt&&!dailyMonitorBusy){
      dailyCandidates.sort((a,b)=>b.score-a.score);
      nextDailyMonitorAt=Date.now()+DAILY_MONITOR_COOLDOWN_MS;
      ensureMonitorDailyFrame(dailyCandidates[0].coin).catch(e=>eventLog('غنی‌سازی روزانه ناموفق: '+e.message,'info'));
    }
    if(!document.hidden)renderOpportunityBoard();
    renderDiag();
  }finally{opportunityRefreshBusy=false;}
}
async function drainMonitorQueue(){
  if(monitorWorkerBusy)return;
  monitorWorkerBusy=true;
  try{
    while(pendingMonitors.length&&scannerActive()&&marketHealthy&&Date.now()>=netCooldown){
      const id=takeMonitor40(),coin=coinById.get(id),rec=analysisCache.get(id);
      if(!coin||!rec||opportunityInflight.has(id)||Date.now()-(triggerMonitorLastAt.get(id)||0)<TRIGGER_MONITOR_SYMBOL_COOLDOWN_MS)continue;
      if(!['5m','15m'].some(k=>frameDue(coin,k)))continue;
      const op=publishOpportunity(coin,rec);
      if(!op.surveillanceEligible)continue;
      focusTurn40=!focusTurn40;
      if(op.executionEligible===true)await ensureOpportunityFrames(coin);
      else await ensureMonitorTriggerFrames(coin);
    }
  }finally{monitorWorkerBusy=false;}
}
function entryPresentation(op){
  // Use published results only. A raw trigger or an MTF trend is not authorization.
  const allowed=!!(prefs.costAssumptionsConfirmed&&op?.state==='ready'&&op.executionEligible===true&&op.triggerReady===true);
  const awaiting=!!(prefs.costAssumptionsConfirmed&&op?.state==='wait'&&op.executionEligible===true);
  const status=allowed?'ready':awaiting?'await-trigger':op?.surveillanceEligible?'surveillance-only':op?.strategyCandidate?'blocked-candidate':op?.state==='blocked'?'no-pattern':'pending';
  const technical=op?.technicalTriggerReady?'ماشه تشکیل شده':op?.surveillanceEligible?(op.formingOnly?'الگو در حال شکل‌گیری':awaiting?'در انتظار ماشهٔ ۱۵ و ۵ دقیقه‌ای':'فقط پایش؛ ماشه تشکیل نشده'):op?.state&&op.state!=='pending'?'شرایط پایش برقرار نیست':'در انتظار تحلیل';
  const blockers=new Set(),warnings=new Set(op?.softWarnings||[]);
  if(!allowed){
    const cost='کارمزد، لغزش و حداقل حجم باید در تنظیمات تأیید شوند';
    const add=x=>{if(x&&x!==cost&&!warnings.has(x)&&!String(x).startsWith('ماشه تکنیکی '))blockers.add(String(x))};
    for(const x of op?.surveillanceReasons||[])add(x);
    for(const x of op?.executionBlockers||[])add(x);
    if(!op?.surveillanceEligible){
      for(const g of universalExecutionRiskFailures(op?.decision?.risks)){
        const val=g.ok===null?'داده یا محاسبه در دسترس نیست':`مقدار ${g.val??'—'}`;
        add(`${g.name}: ${val}؛ شرط لازم ${g.need??'—'}`);
      }
    }
    if(!op?.triggerReady)for(const x of op?.reasons||op?.reason||[])add(x);
    if(!Number.isFinite(op?.analysis?.risk?.rrNet))add(op?.analysis?.risk?.rrUnavailableReason);
    if(!op?.state||op.state==='pending'){if(!blockers.size)add('دادهٔ تحلیلی این ارز هنوز آماده نیست');}
    if(!prefs.costAssumptionsConfirmed)add('شرط عمومی هزینه‌ها (بالای صفحه)');
    if(!blockers.size)add(op?.pipelineStageLabel||'نتیجهٔ نهایی تحلیل هنوز ثبت نشده است');
  }
  const waitLabel=awaiting?(op.triggerCandidateReady?'ماشه تشکیل شده؛ منتظر مظنهٔ تازه برای تأیید نهایی':'در انتظار ماشهٔ ۱۵ و ۵ دقیقه‌ای'):'';
  return {allowed,awaiting,waitLabel,status,technical,reasons:[...blockers],warnings:[...warnings]};
}
function entryStatusHTML(view,summary=true){
  const reason=summary&&view.reasons.length?`<small>علت: ${escapeHTML(view.reasons[0])}</small>`:'';
  return `<div class="entry-status"><span>پایش فنی: ${escapeHTML(view.technical)}</span><b class="${view.allowed?'permitted':''}">مجوز ورود: ${view.allowed?'صادر شد':'صادر نشده'}</b>${reason}</div>`;
}
function renderAllOpportunityReasons(op,view=entryPresentation(op)){
  const list=items=>`<ul>${items.map(x=>`<li>${escapeHTML(x)}</li>`).join('')}</ul>`;
  const notes=view.warnings.length?`<div>نکات تکمیلی (مانع قطعی نیستند)${list(view.warnings)}</div>`:'';
  if(view.allowed)return notes;
  return `<details class="opportunity-wait-wrap blocker-details" open><summary>چرا مجوز خرید صادر نشد؟ <span>${view.reasons.length} مورد</span></summary><div class="op-reasons">${list(view.reasons)}${notes}</div></details>`;
}
function monitorQualityLabel(record,key,required){
  const frame=record?.tfMap?.[key];
  if(!required)return 'هنوز به مرحله بررسی ماشه نرسیده';
  if(!frame)return 'در انتظار دریافت';
  const q=timeframeQualitySnapshot(record.tfMap,key,true);
  const status=q.valid?'معتبر':q.status==='network_error'?'خطای دریافت':q.status==='stale'?'داده کهنه':q.status==='not_loaded'?'در انتظار دریافت':'نامعتبر';
  return `${status}؛ ${q.bars}/${q.minBars} کندل؛ پوشش ${Number.isFinite(q.coveragePercent)?q.coveragePercent:0}٪${q.maxGap!=null?`؛ شکاف ${q.maxGap}`:''}`;
}
function renderMonitorCandidateCard(item){
  const {coin,op,record}=item,analysis=op.analysis||record||{},risk=analysis.risk||{};
  const strategy=op.strategy||'استراتژی در حال ارزیابی';
  const view=entryPresentation(op);
  const status=view.waitLabel||(op.surveillanceEligible?'پایش ۱۵m/۵m؛ مجوز ورود صادر نشده':'مسدود؛ داده یا Snapshot پایه نامعتبر');
  const price=coin.bestAsk>0?coin.bestAsk:coin.price;
  const score=Number.isFinite(op.opportunityScore)?Math.round(op.opportunityScore):'—';
  const tradeScore=Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore):'—';
  const rr=Number.isFinite(risk.rrNet)?risk.rrNet.toFixed(2):'—';
  const q1=monitorQualityLabel(analysis,'1h',true),q4=monitorQualityLabel(analysis,'4h',true);
  const monitorSampled=record?.triggerMonitoring?.active===true||analysis?.triggerMonitoring?.active===true;
  const q15=monitorQualityLabel(analysis,'15m',op.surveillanceEligible===true||monitorSampled),q5=monitorQualityLabel(analysis,'5m',op.surveillanceEligible===true||monitorSampled);
  const pulse=item.pulse||monitorPulseMap.get(coin.id),snap=pulse?.snap||{};
  const val=x=>Number.isFinite(x)&&x>0?formatPrice(x):'—';
  const detail=`<details class="op-card-details"><summary>جزئیات فنی و شروط باقی‌مانده</summary>
    ${renderAllOpportunityReasons(op,view)}
    <div class="op-detail-grid">
      <span>روند ۴H / ۱H: <b dir="ltr">${analysis.tfMap?.['4h']?.trendScore??'—'} / ${analysis.tfMap?.['1h']?.trendScore??'—'}</b></span>
      <span>کیفیت داده ۱H: <b>${escapeHTML(q1)}</b></span>
      <span>کیفیت داده ۴H: <b>${escapeHTML(q4)}</b></span>
      <span>کیفیت داده ۱۵m: <b>${escapeHTML(q15)}</b></span>
      <span>کیفیت داده ۵m: <b>${escapeHTML(q5)}</b></span>
      <span>اسپرد: <b dir="ltr">${Number.isFinite(risk.spread)?(risk.spread*100).toFixed(3)+'٪':'—'}</b></span>
      <span>قابلیت معامله: <b dir="ltr">${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore)+'/100':'—'}</b></span><span>حجم ۲۴ساعته: <b dir="ltr">${Number.isFinite(coin.volume)?Math.round(coin.volume).toLocaleString('en-US')+' USDT':'—'}</b></span>
      <span>حجم نسبی: <b dir="ltr">${Number.isFinite(op.discovery?.relVol)?op.discovery.relVol.toFixed(2)+'×':'—'}</b></span>
      <span>دفتر سفارش ۱۰ سطح: <b>${coin.orderBook&&Date.now()-coin.orderBook.at<30000?`${Number.isFinite(coin.orderBook.imbalance)?`عدم‌تعادل ${(coin.orderBook.imbalance*100).toFixed(1)}٪`:'عمق قابل جمع‌بندی نیست'}؛ خرید ${Math.round(coin.orderBook.bidDepthQuote).toLocaleString('en-US')} / فروش ${Math.round(coin.orderBook.askDepthQuote).toLocaleString('en-US')} USDT`:'داده تازه در دسترس نیست'}</b></span>
      <span>حمایت / مقاومت: <b dir="ltr">${val(risk.support)} / ${val(risk.ceiling)}</b></span>
      <span>آخرین پایش: <b>${snap.at?new Date(snap.at).toLocaleTimeString('fa-IR'):'—'}</b></span>
    </div>
    <p class="dr-note">امتیاز کشف و قابلیت معامله صرفاً برای رتبه‌بندی است؛ این نماد هنوز مجوز ورود یا ثبت سفارش ندارد.</p>
  </details>`;
  return `<article class="op-card wait monitor-candidate-card compact-monitor-card">
    <div class="op-card-top"><div><b>${escapeHTML(coin.symbol)}/USDT</b><small>${escapeHTML(strategy)} · کشف ${score}/100 · قابلیت معامله ${tradeScore}/100</small></div><span class="op-tag wait">${escapeHTML(status)}</span></div>
    <div class="op-compact-summary">
      <span><small>قیمت</small><b dir="ltr">${val(price)}</b></span>
      <span><small>R/R خالص</small><b dir="ltr">${rr}</b></span>
      <span><small>قابلیت معامله</small><b dir="ltr">${tradeScore}/100</b></span>
      <span><small>ورود محاسباتی</small><b dir="ltr">${val(risk.entry)}</b></span>
    </div>
    ${entryStatusHTML(view)}
    ${detail}
    <div class="op-card-actions"><button type="button" class="refresh-btn" data-op-open="${escapeHTML(coin.id)}">گزارش کامل</button><button type="button" class="refresh-btn" data-watch-add="${escapeHTML(coin.nobitexSymbol)}">＋ واچ‌لیست</button></div>
  </article>`;
}
function renderMonitorCandidatesBoard(){
  const host=$('monitorCandidateList');if(!host)return;
  const candidates=[];
  for(const coin of allCoins){
    const record=analysisCache.get(coin.id);if(!record)continue;
    const op=publishOpportunity(coin,record),m=op.analysis?.mtf||record.mtf||{};
    if(op.state==='ready')continue;
    if(op.strategyCandidate||op.baseReady||m.monitorKey==='early'){
      const tier=op.baseReady?'trigger':record.triggerMonitoring?.active?'monitoring':m.monitorQualified?'qualified':'raw';
      candidates.push({coin,record,op,tier,score:Number(op.rankingScore)||Number(op.priority)||Number(op.opportunityScore)||Number(m.trendScore)||0});
    }
  }
  const weight={trigger:4,monitoring:3,qualified:2,raw:1};
  candidates.forEach(x=>{if(x.op.baseReady)x.tier='trigger';else if(x.record.triggerMonitoring?.active)x.tier='monitoring';});
  candidates.sort((a,b)=>(weight[b.tier]-weight[a.tier])||(b.score-a.score));
  const raw=candidates.filter(x=>x.op.strategyCandidate&&!x.op.surveillanceEligible).length;
  const qualified=candidates.filter(x=>x.op.surveillanceEligible&&!x.op.executionEligible).length;
  const monitoring=candidates.filter(x=>x.record.triggerMonitoring?.active===true&&Date.now()-(x.record.triggerMonitoring.at||0)<20*60*1000).length;
  const trigger=candidates.filter(x=>x.op.baseReady).length;
  $('monitorRawCount').textContent=`نامزدهای استراتژی: ${raw}`;
  $('monitorQualifiedCount').textContent=`نامزدهای در صف پایش: ${qualified}`;
  const monitorActiveCount=$('monitorActiveCount');if(monitorActiveCount)monitorActiveCount.textContent=`پایش ۵m/۱۵m: ${monitoring}`;
  $('monitorTriggerCount').textContent=`دروازه ورود: ${trigger}`;
  host.innerHTML=candidates.length?candidates.slice(0,30).map(renderMonitorCandidateCard).join('')+(candidates.length>30?`<div class="opportunity-empty">${candidates.length-30} نامزد دیگر در پایش داخلی هستند؛ ۳۰ مورد برتر در این پنل نمایش داده شده‌اند.</div>`:''):'<div class="opportunity-empty">در حال حاضر نامزد پایش اولیه یا نمادی دروازه ورود شناسایی نشده است. این وضعیت به‌معنای فقدان داده بازار نیست.</div>';
}

function renderOpportunityCard(op,compact=false){
  const coin=op.coin,r=op.analysis?.risk||{},strategy=escapeHTML(op.strategy||'الگوی در حال ارزیابی');
  const score=Number.isFinite(op.opportunityScore)?Math.round(op.opportunityScore):'—';
  const rr=Number.isFinite(op.rrNet)?op.rrNet.toFixed(2):Number.isFinite(r.rrNet)?r.rrNet.toFixed(2):'—';
  const price=coin.bestAsk>0?coin.bestAsk:coin.price;
  const view=entryPresentation(op),reason=view.reasons;
  const mainReason=reason[0]||op.entryReason||'در انتظار نتیجه';
  const reasonsMarkup=renderAllOpportunityReasons(op,view);
  const waitLevels=`<div class="op-compact-summary"><span><small>قیمت</small><b dir="ltr">${formatPrice(price)}</b></span><span><small>امتیاز کشف</small><b dir="ltr">${score}/100</b></span><span><small>قابلیت معامله</small><b dir="ltr">${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore):'—'}/100</b></span><span><small>R/R خالص</small><b dir="ltr">${rr}</b></span></div>`;
  const detailMarkup=`<details class="op-card-details"><summary>جزئیات تحلیل، شروط و موانع (${reason.length||0})</summary>${reasonsMarkup}<div class="op-detail-grid">
    <span>روند ۴H / ۱H: <b dir="ltr">${op.trend4??op.analysis?.tfMap?.['4h']?.trendScore??'—'} / ${op.trend1??op.analysis?.tfMap?.['1h']?.trendScore??'—'}</b></span>
    <span>اسپرد: <b dir="ltr">${Number.isFinite(r.spread)?(r.spread*100).toFixed(3)+'٪':'—'}</b></span>
    <span>حجم نسبی ۵m: <b dir="ltr">${Number.isFinite(op.volumeRatio)?op.volumeRatio.toFixed(2)+'×':'پس از دریافت داده'}</b></span>
    <span>حمایت / مقاومت: <b dir="ltr">${Number.isFinite(r.support)?formatPrice(r.support):'—'} / ${Number.isFinite(r.ceiling)?formatPrice(r.ceiling):'—'}</b></span>
    <span>قابلیت معامله: <b dir="ltr">${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore)+'/100':'—'}</b></span><span>حجم ۲۴ساعته: <b dir="ltr">${Number.isFinite(coin.volume)?Math.round(coin.volume).toLocaleString('en-US')+' USDT':'—'}</b></span>
    <span>ورود مرجع: <b dir="ltr">${Number.isFinite(r.entry)?formatPrice(r.entry):'—'}</b></span><span>هدف ساختاری: <b dir="ltr">${Number.isFinite(r.takeProfit)?formatPrice(r.takeProfit):'—'}</b></span><span>حد ضرر محاسباتی: <b dir="ltr">${Number.isFinite(r.stopLoss)?formatPrice(r.stopLoss):'—'}</b></span>
    <span>کیفیت داده: <b>۱H و ۴H ${op.analysis?.snapshotMeta?.dataCoherent?'هم‌تراز':'نیازمند کنترل'}</b></span>
    <span>مرحله فرصت: <b>${escapeHTML(op.pipelineStageLabel||'کشف اولیه')}</b></span>
    <span>اجزای امتیاز کشف: <b>${escapeHTML(Object.entries(op.discovery?.scoreComponents||{}).map(([k,v])=>`${k}:${Math.round(Number(v)||0)}`).join(' · ')||'—')}</b></span>
    <span>دفتر سفارش ۱۰ سطح: <b>${coin.orderBook&&Date.now()-coin.orderBook.at<30000?`${Number.isFinite(coin.orderBook.imbalance)?`عدم‌تعادل ${(coin.orderBook.imbalance*100).toFixed(1)}٪`:'عمق قابل جمع‌بندی نیست'}؛ خرید ${Math.round(coin.orderBook.bidDepthQuote).toLocaleString('en-US')} / فروش ${Math.round(coin.orderBook.askDepthQuote).toLocaleString('en-US')} USDT`:'داده تازه در دسترس نیست'}</b></span>
  </div></details>`;
  if(!view.allowed){
    const tag=op.pipelineStageLabel|| (op.technicalTriggerReady&&!op.executionEligible?'ماشه فنی تأیید؛ ورود مسدود':op.baseReady?'در انتظار تأیید ماشه ۱۵m/۵m':op.surveillanceEligible?'در پایش؛ مجوز ورود صادر نشده':'کشف اولیه؛ پایش متوقف است');
    const triggerInfo=Number.isFinite(op.triggerLevel)?`سطح ماشه ${formatPrice(op.triggerLevel)}؛ محدوده ورود ${formatPrice(op.entryLow)} تا ${formatPrice(op.entryHigh)}`:mainReason;
    return `<article class="op-card wait ${op.state==='blocked'?'blocked':''}">
      <div class="op-card-top"><div><b>${escapeHTML(coin.symbol)}/USDT</b><small>${strategy} · امتیاز کشف ${score}/100 · قابلیت معامله ${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore):'—'}/100</small></div><span class="op-tag wait">${tag}</span></div>
      ${entryStatusHTML(view)}
      ${waitLevels}
      ${pullbackLab?.card?.(op)||''}
      ${Number.isFinite(op.triggerLevel)?`<div class="op-trigger-hint">${escapeHTML(triggerInfo)}</div>`:''}
      ${detailMarkup}
      <div class="op-card-actions"><button type="button" class="refresh-btn" data-op-open="${escapeHTML(coin.id)}">گزارش کامل و نمودار</button><button type="button" class="refresh-btn" data-watch-add="${escapeHTML(coin.nobitexSymbol)}">＋ واچ‌لیست</button></div>
    </article>`;
  }
  const pct=(v,b)=>Number.isFinite(v)&&Number.isFinite(b)&&b>0?`${((v-b)/b*100).toFixed(2)}٪`:'—';
  const zone=`${formatPrice(op.entryLow)} تا ${formatPrice(op.entryHigh)}`;
  return `<article class="op-card ready">
    <div class="op-card-top"><div><b>${escapeHTML(coin.symbol)}/USDT</b><small>${strategy} · ${escapeHTML(op.setup||'ماشه تأییدشده')}</small></div><span class="op-tag ready">آماده بررسی ورود</span></div>
    ${entryStatusHTML(view,false)}
    <div class="op-price-grid op-ready-core">
      <div><span>قیمت مرجع ورود</span><strong dir="ltr">${formatPrice(op.entryReference)}</strong></div>
      <div><span>محدوده مجاز ورود</span><strong dir="ltr">${zone}</strong></div>
      <div><span>هدف فروش</span><strong class="positive" dir="ltr">${formatPrice(op.target)} <small>(${pct(op.target,op.entryReference)})</small></strong></div>
      <div><span>حد ضرر</span><strong class="negative" dir="ltr">${formatPrice(op.stopLoss)} <small>(${pct(op.stopLoss,op.entryReference)})</small></strong></div>
      <div><span>R/R خالص پس از هزینه‌ها</span><strong dir="ltr">${rr}</strong></div>
      <div><span>زیان برآوردی در حد ضرر</span><strong class="negative" dir="ltr">${Number.isFinite(op.riskAmount)?op.riskAmount.toFixed(2)+' USDT':'—'}</strong></div>
    </div>
    <div class="op-confirmation"><b>دلیل پیشنهاد:</b> ${escapeHTML(op.entryReason||'شروط استراتژی و ماشه تأیید شده‌اند')}. این وضعیت به معنی ارسال سفارش نیست؛ قیمت زنده و اعتبار سیگنال پیش از ثبت دستی سفارش دوباره کنترل شود.</div>
    <div class="op-invalidation"><b>شرط ابطال:</b> شکست سطح ماشه ${formatPrice(op.invalidationCandle)}، رسیدن قیمت به حد ضرر ${formatPrice(op.invalidationHard)}، کهنه‌شدن مظنه یا افت R/R خالص به کمتر از ${prefs.minRR}.</div>
    ${detailMarkup}
    <div class="op-card-actions"><button type="button" class="refresh-btn" data-op-open="${escapeHTML(coin.id)}">گزارش کامل و نمودار</button><button type="button" class="refresh-btn" data-watch-add="${escapeHTML(coin.nobitexSymbol)}">＋ واچ‌لیست</button></div>
  </article>`;
}
// =========================================================
// v7.9.12 — SESSION PREVIEW WITH SEPARATE ECONOMIC AUTHORIZATION
// The session is an overlay on the existing opportunity/surveillance engine.
// It never relaxes execution gates and never places orders.
// =========================================================
const TRADE_SESSION_KEY='nb4:trade-session-v1';
const TRADE_SESSION_HISTORY_KEY='nb4:trade-session-history-v1';
const TRADE_SESSION_DURATION_MS=30*60*1000;
function selectedSessionDuration(){
  const minutes=Number($('tradeSessionMinutes')?.value);
  return [15,30,45,60].includes(minutes)?minutes*60000:TRADE_SESSION_DURATION_MS;
}
function durationLabel(ms){return (ms/60000).toLocaleString('fa-IR')+' دقیقه‌ای';}
let tradingSession=loadTradingSession();
let tradingSessionTimer=null;
function loadTradingSession(){
  try{
    const s=JSON.parse(LS(TRADE_SESSION_KEY)||'null');
    if(!s||!['active','completed','ended'].includes(s.status)||!Array.isArray(s.symbols)||!Number.isFinite(s.startedAt)||!Number.isFinite(s.endsAt))return null;
    s.events=Array.isArray(s.events)?s.events:[];s.results=Array.isArray(s.results)?s.results:[];
    return s;
  }catch{return null;}
}
function saveTradingSession(){return LS(TRADE_SESSION_KEY,JSON.stringify(tradingSession))!==null;}
function readTradingSessionHistory(){
  try{const rows=JSON.parse(LS(TRADE_SESSION_HISTORY_KEY)||'[]');return Array.isArray(rows)?rows.filter(x=>x&&Number.isFinite(x.startedAt)):[];}catch{return [];}
}
function tradingSessionScanState(){
  const total=allCoins.length,processed=scannedSymbolCount();
  return {total,processed,complete:total>0&&processed>=total};
}
function collectTradingSessionCandidates(limit){
  const candidates=[];let strategyCandidateCount=0;const surveillanceBlockers=new Map();
  for(const coin of allCoins){
    const record=analysisCache.get(coin.id);if(!record)continue;
    const op=publishOpportunity(coin,record);
    if(op?.strategyCandidate===true)strategyCandidateCount++;
    // A session selects candidates that are safe to monitor. Economic authorization is
    // counted separately and remains mandatory before any valid buy alert can be emitted.
    if(op?.surveillanceEligible===true)candidates.push({coin,op,focus:focus40(coin,op,false,Date.now())});
    else if(op){
      const reason=(op.surveillanceReasons||op.reasons||['شرایط پایه پایش کامل نیست'])[0];
      surveillanceBlockers.set(reason,(surveillanceBlockers.get(reason)||0)+1);
    }
  }
  const history=readTradingSessionHistory();
  const rotation=window.NobitexTradingSessionCore?.selectCandidatesDetailed(candidates,limit,history.slice(-2));
  const result=rotation||{selected:candidates.slice(0,limit),eligibleCount:candidates.length,executionEligibleCount:candidates.filter(x=>x.op.executionEligible===true).length,newSlots:Math.floor(limit*.7),returningSlots:limit-Math.floor(limit*.7),newSelected:Math.min(candidates.length,Math.floor(limit*.7)),returningSelected:0,repeatedFromPrevious:0,restedFromTwoSessions:0};
  return {...result,strategyCandidateCount,surveillanceBlockers:[...surveillanceBlockers.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3)};
}
function isTradingSessionSelectedSymbol(symbol){return tradingSession?.status!=='active'||tradingSession.symbols.some(x=>x.symbol===symbol);}
function startTradingSession(){
  const scan=tradingSessionScanState();
  if(!scan.complete){uiAlert(`اسکن هنوز کامل نشده است (${scan.processed}/${scan.total}). پس از تکمیل بررسی همه بازارها دوباره اقدام کنید.`);return;}
  if(!marketHealthy){uiAlert('آمار زنده بازار تأیید نشده است. ابتدا اتصال و دریافت تازه قیمت‌ها را بررسی کنید.');return;}
  const limit=Math.max(5,Math.min(15,Number($('tradeSessionLimit')?.value)||12));
  const rotation=collectTradingSessionCandidates(limit),selected=rotation.selected||[];
  if(!selected.length){
    const blockerText=(rotation.surveillanceBlockers||[]).map(([reason,n])=>`${reason} (${n})`).join('؛ ');
    uiAlert(`نامزد دارای شرایط پایه پایش پیدا نشد. الگوهای شناسایی‌شده: ${rotation.strategyCandidateCount||0}.
علل اصلی عدم احراز پایش: ${blockerText||'Snapshot معتبر، مظنه تازه یا محاسبه ریسک پایه در دسترس نیست.'}
پایش فنی مستقل از مجوز ورود است.`);return;
  }
  const now=Date.now();
  const durationMs=selectedSessionDuration();
  tradingSession={id:`TS-${now}`,status:'active',startedAt:now,endsAt:now+durationMs,durationMs,universeSize:scan.total,scannedCount:scan.processed,requestedLimit:limit,eligiblePoolCount:rotation.eligibleCount,
    executionEligiblePoolCount:rotation.executionEligibleCount||0,surveillanceOnlyPoolCount:rotation.surveillanceOnlyCount??Math.max(0,rotation.eligibleCount-(rotation.executionEligibleCount||0)),
    costAssumptionsConfirmedAtStart:prefs.costAssumptionsConfirmed===true,
    rotation:{newSlots:rotation.newSlots,returningSlots:rotation.returningSlots,newSelected:rotation.newSelected,returningSelected:rotation.returningSelected,repeatedFromPrevious:rotation.repeatedFromPrevious,restedFromTwoSessions:rotation.restedFromTwoSessions},
    symbols:selected.map((x,index)=>({symbol:x.coin.nobitexSymbol,base:x.coin.symbol,name:x.coin.name||x.coin.symbol,initialRank:index+1,selectionTier:x.selectionTier||'ranked',selectionReason:x.selectionReason||'رتبه‌بندی فرصت و قابلیت معامله',
      executionEligibleAtSelection:x.op.executionEligible===true,executionBlockersAtSelection:x.op.executionBlockers||[],
      rankingScore:Number(x.op.rankingScore??x.op.priority??x.op.opportunityScore)||0,
      opportunityScore:Number(x.op.opportunityScore)||0,tradeabilityScore:Number(x.op.tradeabilityScore)||0})),events:[],results:[],finishedAt:null};
  saveTradingSession();scheduleWsSync();
  if($('tradeSessionReportDetails'))$('tradeSessionReportDetails').open=false;
  eventLog(`جلسه پایش ${durationLabel(durationMs)} آغاز شد؛ ${selected.length} نامزد از ${rotation.eligibleCount} نامزد واجد شرایط پایش انتخاب شدند؛ مجوز اقتصادی/ریسک در شروع برای ${rotation.executionEligibleCount||0} نامزد برقرار بود؛ ${rotation.newSelected} جدید و ${rotation.returningSelected} بازگشتی.`,'info');
  renderTradingSession();
  uiToast(`جلسه پایش ${durationLabel(durationMs)} آغاز شد؛ ${selected.length} ارز انتخاب شدند. مجوز خرید هر ارز جداگانه کنترل می‌شود.`);
}
function currentTradingSessionRow(item){
  const coin=coinBySym.get(item.symbol)||allCoins.find(c=>c.nobitexSymbol===item.symbol);
  if(!coin)return {item,coin:null,op:null,state:'unavailable',label:'نماد در بازار فعلی نیست',blockers:['نماد در بازار فعلی دریافت نشد']};
  const record=analysisCache.get(coin.id);
  if(!record)return {item,coin,op:null,state:'pending',label:'در انتظار دریافت تحلیل',blockers:['تحلیل این نماد هنوز در دسترس نیست']};
  const op=publishOpportunity(coin,record);
  const view=entryPresentation(op);
  if(view.allowed)return {item,coin,op,state:'ready',label:'آماده بررسی ورود',blockers:[]};
  if(view.awaiting)return {item,coin,op,state:'wait',label:view.waitLabel,blockers:view.reasons};
  if(op?.technicalTriggerReady===true&&!op?.executionEligible)return {item,coin,op,state:'blocked',label:'ماشه فنی؛ مجوز ورود صادر نشده',blockers:[...(op.executionBlockers||[]),...(op.reasons||[])].filter(Boolean)};
  if(op?.surveillanceEligible===true)return {item,coin,op,state:'wait',label:'پایش فنی؛ مجوز اقتصادی/ریسک صادر نشده',blockers:view.reasons};
  return {item,coin,op,state:'blocked',label:'خارج از شرایط پایش',blockers:(op.executionBlockers||op.reasons||op.surveillanceReasons||[]).filter(Boolean)};
}
function sessionLevels(op){
  const risk=op.analysis?.risk||{};
  return {entry:num(op.entryReference??risk.entry,NaN),target:num(op.target??risk.takeProfit,NaN),stop:num(op.stopLoss??risk.stopLoss,NaN),rr:num(op.rrNet??risk.rrNet,NaN)};
}
function recordTradingSessionConfirmation(row){
  if(!tradingSession||tradingSession.status!=='active'||row.state!=='ready'||!row.coin||!row.op)return;
  const candleAt=Number(row.op.triggerCandleAt)||0,key=`${row.item.symbol}|${candleAt}`;
  if(!candleAt||tradingSession.events.some(x=>x.key===key))return;
  const op=row.op,{entry,target,stop:stopLoss,rr:rrNet}=sessionLevels(op);
  tradingSession.events.push({key,at:Date.now(),symbol:row.item.symbol,base:row.coin.symbol,strategy:op.strategy||'',entry:Number.isFinite(entry)?entry:null,target:Number.isFinite(target)?target:null,
    stopLoss:Number.isFinite(stopLoss)?stopLoss:null,rrNet:Number.isFinite(rrNet)?rrNet:null,candleAt});
  if(tradingSession.events.length>100)tradingSession.events.splice(0,tradingSession.events.length-100);
  saveTradingSession();
  eventLog(`جلسه معاملاتی: ماشه ${row.coin.symbol} تأیید شد؛ ورود ${formatPrice(entry)}، هدف ${formatPrice(target)}، حد ضرر ${formatPrice(stopLoss)}، R/R ${Number.isFinite(rrNet)?rrNet.toFixed(2):'—'}.`,'signal');
}
function snapshotTradingSessionResults(){
  if(!tradingSession)return [];
  // Capture confirmations before changing status; the recorder intentionally accepts active sessions only.
  const rows=tradingSession.symbols.map(item=>currentTradingSessionRow(item));
  rows.forEach(recordTradingSessionConfirmation);
  return rows.map(row=>{
    const item=row.item,op=row.op||{},{entry,target,stop,rr}=sessionLevels(op);
    return {symbol:item.symbol,base:item.base,status:row.label||'نامشخص',state:row.state,blockers:row.blockers||[],selectionReason:item.selectionReason||'',price:row.coin?(Number(row.coin.bestAsk)>0?row.coin.bestAsk:row.coin.price):null,
      entry:Number.isFinite(entry)?entry:null,target:Number.isFinite(target)?target:null,stopLoss:Number.isFinite(stop)?stop:null,rrNet:Number.isFinite(rr)?rr:null,
      strategy:op.strategy||'',snapshotId:op.analysis?.snapshotId||null};
  });
}
function finishTradingSession(reason='completed'){
  if(!tradingSession||tradingSession.status!=='active')return;
  // Take the final market snapshot while the session is still active so a just-confirmed trigger is not lost.
  const results=snapshotTradingSessionResults();
  tradingSession.status=reason==='ended'?'ended':'completed';tradingSession.finishedAt=Date.now();
  tradingSession.results=results;
  tradingSession.confirmedCount=tradingSession.events.length;
  const history=readTradingSessionHistory();history.push({id:tradingSession.id,status:tradingSession.status,startedAt:tradingSession.startedAt,finishedAt:tradingSession.finishedAt,
    universeSize:tradingSession.universeSize,scannedCount:tradingSession.scannedCount,eligiblePoolCount:tradingSession.eligiblePoolCount||0,executionEligiblePoolCount:tradingSession.executionEligiblePoolCount||0,surveillanceOnlyPoolCount:tradingSession.surveillanceOnlyPoolCount||0,costAssumptionsConfirmedAtStart:tradingSession.costAssumptionsConfirmedAtStart===true,requestedLimit:tradingSession.requestedLimit||tradingSession.symbols.length,rotation:tradingSession.rotation||null,durationMs:tradingSession.durationMs||TRADE_SESSION_DURATION_MS,symbols:tradingSession.symbols,events:tradingSession.events,results:tradingSession.results,summary:window.NobitexTradingSessionCore?.summarizeResults(tradingSession.results)||null,confirmedCount:tradingSession.confirmedCount});
  while(history.length>30)history.shift();
  LS(TRADE_SESSION_HISTORY_KEY,JSON.stringify(history));saveTradingSession();scheduleWsSync();
  eventLog(`جلسه معاملاتی ${tradingSession.status==='ended'?'به‌صورت دستی پایان یافت':'به پایان رسید'}؛ ${tradingSession.symbols.length} نامزد و ${tradingSession.confirmedCount} ماشه تأییدشده ثبت شد.`,'info');
  renderTradingSession();
}
function formatSessionDate(at){return Number.isFinite(Number(at))?new Date(Number(at)).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}):'—';}
function renderTradingSessionReport(){
  const host=$('tradeSessionReport');if(!host)return;
  const report=tradingSession&&tradingSession.status!=='active'?tradingSession:readTradingSessionHistory().at(-1);
  if(!report){host.innerHTML='<div class="opportunity-empty">هنوز جلسه‌ای به پایان نرسیده است.</div>';return;}
  const results=report.results||[],summary=report.summary||window.NobitexTradingSessionCore?.summarizeResults(results)||{};
  const rotation=report.rotation||{};
  const rows=results.map(x=>`<tr><td>${escapeHTML(x.base||x.symbol)}</td><td>${escapeHTML(x.status||'—')}</td><td dir="ltr">${x.entry?formatPrice(x.entry):'—'}</td><td dir="ltr">${x.target?formatPrice(x.target):'—'}</td><td dir="ltr">${x.stopLoss?formatPrice(x.stopLoss):'—'}</td><td dir="ltr">${Number.isFinite(x.rrNet)?x.rrNet.toFixed(2):'—'}</td><td>${escapeHTML(x.selectionReason||'—')}</td></tr>`).join('');
  const events=(report.events||[]).map(x=>`<div class="trade-session-event"><b>${escapeHTML(x.base||x.symbol)}</b> · ${escapeHTML(x.strategy||'استراتژی تأییدشده')} · ${formatSessionDate(x.at)}<br/>ورود ${x.entry?formatPrice(x.entry):'—'} | هدف ${x.target?formatPrice(x.target):'—'} | حد ضرر ${x.stopLoss?formatPrice(x.stopLoss):'—'} | R/R ${Number.isFinite(x.rrNet)?x.rrNet.toFixed(2):'—'}</div>`).join('');
  const diagnosis=[['ماشه ورود تأییدشده',summary.confirmed||0],['در انتظار کندل ۱۵m',summary.waiting15m||0],['در انتظار کندل ۵m',summary.waiting5m||0],['سایر موارد انتظار ماشه',summary.waitingForTrigger||0],['داده یا تحلیل ناقص',summary.dataOrAnalysis||0],['مانع مقاومت',summary.resistance||0],['R/R یا هزینه نامناسب',summary.riskRewardOrCost||0],['کیفیت داده',summary.dataQuality||0],['روند یا ساختار نامناسب',summary.trendOrStructure||0],['سایر شروط سخت',summary.otherHardGate||0]];
  host.innerHTML=`<div class="trade-session-message ${report.confirmedCount?'good':'warn'}">جلسه ${report.status==='ended'?'پایان‌یافته دستی':'تکمیل‌شده'} · شروع: ${formatSessionDate(report.startedAt)} · پایان: ${formatSessionDate(report.finishedAt)} · مدت: ${Math.round((report.durationMs||Math.max(0,(report.finishedAt||0)-report.startedAt))/60000)||TRADE_SESSION_DURATION_MS/60000} دقیقه · بازار بررسی‌شده: ${report.scannedCount||0}/${report.universeSize||0} · استخر واجد شرایط پایش: ${report.eligiblePoolCount||0} · دارای مجوز اقتصادی/ریسک: ${report.executionEligiblePoolCount||0} · نامزد انتخابی: ${(report.symbols||[]).length} · ماشه تأییدشده: ${report.confirmedCount??(report.events||[]).length}</div>
    <div class="trade-session-message">چرخش انتخاب: ${rotation.newSelected??'—'} فرصت جدید · ${rotation.returningSelected??'—'} فرصت بازگشتی · ${rotation.repeatedFromPrevious??'—'} تکرار از جلسه قبل · ${rotation.restedFromTwoSessions??'—'} غایب در دو جلسه اخیر.</div>
    <div style="font-weight:700;font-size:.72rem;margin:8px 0 5px;color:#c7d9e8">تشخیص علت نتیجه جلسه</div><div class="trade-session-diagnosis">${diagnosis.map(([label,value])=>`<span><small>${label}</small><b>${value}</b></span>`).join('')}</div>
    <div style="font-weight:700;font-size:.72rem;margin:8px 0 5px;color:#c7d9e8">نتیجه نامزدهای انتخاب‌شده</div>
    <table><thead><tr><th>ارز</th><th>وضعیت نهایی</th><th>ورود</th><th>هدف</th><th>حد ضرر</th><th>R/R</th><th>علت انتخاب</th></tr></thead><tbody>${rows||'<tr><td colspan="7">اطلاعات نهایی نامزدها ثبت نشده است.</td></tr>'}</tbody></table>
    <div style="font-weight:700;font-size:.72rem;margin:10px 0 5px;color:#c7d9e8">فرصت‌های دارای ماشه تأییدشده</div>${events||'<div class="opportunity-empty">در این جلسه ماشه ورود تأییدشده‌ای ثبت نشد. علت‌های عدم تأیید در جدول تشخیص بالا تفکیک شده‌اند.</div>'}`;
}
function renderTradingSession(){
  const panel=$('tradingSessionPanel');if(!panel)return;
  if(tradingSession&&window.NobitexTradingSessionCore?.isExpired(tradingSession,Date.now())&&
      ((allCoins.length>0&&marketHealthy)||Date.now()>tradingSession.endsAt+120000))finishTradingSession('completed');
  const scan=tradingSessionScanState(),active=tradingSession?.status==='active';
  const start=$('tradeSessionStartBtn'),end=$('tradeSessionEndBtn'),scanHost=$('tradeSessionScan'),remaining=$('tradeSessionRemaining'),count=$('tradeSessionCandidates'),confirmed=$('tradeSessionConfirmed'),bar=$('tradeSessionProgressBar'),message=$('tradeSessionMessage'),list=$('tradeSessionCandidateList');
  const limitControl=$('tradeSessionLimit'),sessionLimit=Math.max(5,Math.min(15,Number(limitControl?.value)||12));
  // Before starting the timer, display the same ranked shortlist that startTradingSession will use.
  // This is a read-only preview: it does not create a session or authorize a buy.
  const previewRotation=!active&&marketHealthy?collectTradingSessionCandidates(sessionLimit):null;
  const previewRows=(previewRotation?.selected||[]).map((item,index)=>({
    item:{...item,symbol:item.coin?.nobitexSymbol||item.coin?.symbol,base:item.coin?.symbol,name:item.coin?.name||item.coin?.symbol,rankingScore:Number(item.op?.rankingScore??item.op?.priority??item.op?.opportunityScore)||0,initialRank:index+1},coin:item.coin,op:item.op,state:'preview',preview:true,
    label:'پیش‌نمایش؛ بدون مجوز خرید',
    blockers:[...(item.op?.executionBlockers||[]),...(item.op?.reasons||[])].filter(Boolean)
  }));
  const minutesControl=$('tradeSessionMinutes');
  if(minutesControl){minutesControl.disabled=active;if(active)minutesControl.value=String((tradingSession.durationMs||TRADE_SESSION_DURATION_MS)/60000);}
  const chosenDuration=selectedSessionDuration();
  if(start){start.disabled=active||!scan.complete||!marketHealthy||(!active&&!!previewRotation&&!previewRows.length);start.textContent=active?'جلسه در حال اجرا':`شروع جلسه ${durationLabel(chosenDuration)}`;}
  if(end)end.disabled=!active;
  if(limitControl)limitControl.disabled=active;
  if(scanHost)scanHost.textContent=`${scan.processed} / ${scan.total}`;
  const duration=active?Math.max(1,Number(tradingSession.durationMs)||Number(tradingSession.endsAt-tradingSession.startedAt)||TRADE_SESSION_DURATION_MS):chosenDuration;
  const left=active?(window.NobitexTradingSessionCore?.remainingMs(tradingSession,Date.now())??Math.max(0,tradingSession.endsAt-Date.now())):chosenDuration;
  if(remaining)remaining.textContent=window.NobitexTradingSessionCore?.formatCountdown(left)||'۳۰:۰۰';
  const elapsed=active?Math.max(0,Date.now()-tradingSession.startedAt):0;
  if(bar){const progress=active?elapsed/duration:tradingSession?.status==='completed'?1:tradingSession?.status==='ended'?Math.max(0,Math.min(1,(tradingSession.finishedAt-tradingSession.startedAt)/duration)):0;bar.style.width=`${Math.min(100,progress*100)}%`;}
  const rows=active?tradingSession.symbols.map(currentTradingSessionRow):[];
  rows.forEach(recordTradingSessionConfirmation);
  const displayRows=active?rows:previewRows;
  if(count)count.textContent=active?`${rows.length} / ${tradingSession.requestedLimit||rows.length}`:previewRotation?`${previewRows.length} / ${previewRotation.requestedLimit||sessionLimit}`:tradingSession?.symbols?.length?String(tradingSession.symbols.length):'۰';
  if(confirmed)confirmed.textContent=active?String(tradingSession.events.length):String(tradingSession?.confirmedCount??tradingSession?.events?.length??0);
  renderCostStatus();
  if(message){
    if(active&&Date.now()>=tradingSession.endsAt){message.className='trade-session-message warn';message.textContent='زمان جلسه به پایان رسیده است؛ برای ثبت آخرین وضعیت، دریافت تازه بازار تکمیل می‌شود.';}
    else if(active){const rotation=tradingSession.rotation||{},authorized=tradingSession.executionEligiblePoolCount||0;message.className='trade-session-message good';message.textContent=`جلسه فعال است؛ ${rows.length} نماد منتخب پایش می‌شوند (${rotation.newSelected??0} نامزد جدید و ${rotation.returningSelected??0} فرصت بازگشتی). در زمان شروع، ${authorized} از ${tradingSession.eligiblePoolCount||0} نامزد مجوز اقتصادی/ریسک داشتند. پایش فنی به‌تنهایی مجوز خرید نیست. پایان برنامه‌ریزی‌شده: ${formatSessionDate(tradingSession.endsAt)}.`;}
    else if(!scan.complete){message.className='trade-session-message warn';message.textContent=`پیش‌نمایش موقت: ${previewRows.length} نامزد پایش. برای شروع جلسه باید بررسی تمام بازارهای موجود تکمیل شود. پیشرفت فعلی ${scan.processed}/${scan.total} است. خطاها و تحلیل‌های ناقص نیز در شمارنده بررسی‌شده محسوب می‌شوند، اما نامزد فاقد صلاحیت وارد جلسه نخواهد شد.`;}
    else if(!marketHealthy){message.className='trade-session-message bad';message.textContent='آمار زنده بازار در حال حاضر معتبر نیست؛ با دریافت تازه و تأیید اتصال، جلسه را آغاز کنید.';}
    else if(previewRotation){
      const pool=previewRotation.eligibleCount||0,authorized=previewRotation.executionEligibleCount||0;
      if(previewRows.length){message.className='trade-session-message';message.textContent=`پیش‌نمایش آماده است: از ${pool} نامزد واجد شرایط پایش، ${previewRows.length} نماد برتر برای جلسه بعد انتخاب شده‌اند (${previewRotation.newSelected||0} نامزد جدید و ${previewRotation.returningSelected||0} بازگشتی). در حال حاضر ${authorized} نامزد مجوز اقتصادی/ریسک دارند. برای آغاز پایش ${durationLabel(chosenDuration)}، دکمه شروع جلسه را بزنید؛ نمایش این فهرست به معنی مجوز خرید نیست.`;}
      else{const blockers=(previewRotation.surveillanceBlockers||[]).map(([reason,n])=>`${reason} (${n})`).join('؛ ');message.className='trade-session-message warn';message.textContent=`پس از اسکن کامل، نامزد دارای صلاحیت پایه پایش پیدا نشد. الگوهای شناسایی‌شده: ${previewRotation.strategyCandidateCount||0}. علت‌های اصلی کنارگذاری: ${blockers||'دلیل ثبت‌شده‌ای موجود نیست.'} شروط ورود یا ریسک برای تولید فهرست آسان نشده‌اند.`;}
    }
    else if(tradingSession?.status==='completed'||tradingSession?.status==='ended'){const summary=tradingSession.summary||window.NobitexTradingSessionCore?.summarizeResults(tradingSession.results)||{};message.className='trade-session-message warn';message.textContent=`آخرین جلسه پایان یافته است. ${(tradingSession.results||[]).length} نامزد گزارش شده؛ ${tradingSession.confirmedCount||0} ماشه تأیید و ${(summary.waitingForTrigger||0)+(summary.waiting15m||0)+(summary.waiting5m||0)} نامزد در انتظار تأیید ماشه بوده‌اند. پس از تکمیل اسکن زنده، پیش‌نمایش جلسه بعد در فهرست نمایش داده می‌شود.`;}
    else{message.className='trade-session-message';message.textContent='اسکن کامل شده است. پس از تکمیل داده‌های بازار، پیش‌نمایش نامزدهای منتخب را در همین بخش می‌بینید. جلسه با انتخاب ۷۰٪ نامزد جدید و ۳۰٪ فرصت بازگشتی آغاز می‌شود. مجوز اقتصادی/ریسک شرط جداگانه هشدار خرید است.';}
  }
  if(list){
    list.innerHTML=displayRows.length?((!active?'<div class="trade-session-preview-note">پیش‌نمایش انتخاب جلسه بعد؛ هنوز تایمر جلسه شروع نشده است. این نمادها فقط برای پایش پیشنهاد شده‌اند و وضعیت هرکدام باید جداگانه بررسی شود.</div>':'')+displayRows.map(row=>{
      const op=row.op||{},price=row.coin?(row.coin.bestAsk>0?row.coin.bestAsk:row.coin.price):NaN;
      const {entry,target,stop,rr}=sessionLevels(op);
      const cls=row.preview?'preview':row.state==='ready'?'ready':row.state==='blocked'?'blocked':'wait';
      const reason=row.state==='ready'?(op.entryReason||'شروط ماشه و مجوز ورود تأیید شده‌اند'):entryPresentation(op).reasons[0]||row.item.selectionReason||'در انتظار تحلیل';
      const selectionLabel={'new-or-rested':'جدید؛ غایب در دو جلسه','new-after-break':'غایب در جلسه قبل','returning-strong':'فرصت بازگشتی قوی','fallback-strong-repeat':'تکرار قوی برای تکمیل ظرفیت','fallback-new':'نامزد جدید برای تکمیل ظرفیت'}[row.item.selectionTier]||'رتبه‌بندی فرصت';
      return `<article class="trade-session-card ${cls}"><div class="trade-session-card-top"><div><b>${escapeHTML(row.item.base||row.item.symbol)}/USDT</b><small>رتبه ${row.item.initialRank} · ${escapeHTML(op.strategy||'الگو در حال ارزیابی')} · ${escapeHTML(selectionLabel)}</small></div><span class="trade-session-tag">${escapeHTML(row.preview?'پیش‌نمایش؛ بدون مجوز خرید':row.label)}</span></div>
        <div class="trade-session-values"><span><small>قیمت فعلی</small><b dir="ltr">${Number.isFinite(price)?formatPrice(price):'—'}</b></span><span><small>ورود مرجع</small><b dir="ltr">${Number.isFinite(entry)?formatPrice(entry):'—'}</b></span><span><small>هدف فروش</small><b class="positive" dir="ltr">${Number.isFinite(target)?formatPrice(target):'—'}</b></span><span><small>حد ضرر</small><b class="negative" dir="ltr">${Number.isFinite(stop)?formatPrice(stop):'—'}</b></span><span><small>R/R خالص</small><b dir="ltr">${Number.isFinite(rr)?rr.toFixed(2):'—'}</b></span><span><small>امتیاز رتبه‌بندی</small><b dir="ltr">${Number.isFinite(row.item.rankingScore)?Math.round(row.item.rankingScore)+'/100':'—'}</b></span><span><small>قابلیت معامله</small><b dir="ltr">${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore)+'/100':'—'}</b></span><span><small>مجوز اقتصادی/ریسک</small><b class="${op.executionEligible?'positive':'negative'}">${op.executionEligible?'معتبر':'صادر نشده'}</b></span></div>
        <div class="trade-session-reason">${escapeHTML(reason)}</div><div class="trade-session-card-actions"><button type="button" class="refresh-btn" data-session-open="${escapeHTML(row.coin?.id||'')}">گزارش و نمودار</button><button type="button" class="refresh-btn" data-session-watch="${escapeHTML(row.item.symbol)}">واچ‌لیست شخصی</button></div></article>`;
    }).join('')):'<div class="opportunity-empty">'+(active?'نامزدهای جلسه در حال همگام‌سازی با بازار هستند.':scan.complete&&marketHealthy?'هیچ نمادی شرایط پایه پایش را نداشته است؛ علت‌ها در پیام بالای این بخش آمده‌اند.':'فهرست پایش با پیشرفت اسکن و دریافت داده تازه به‌روز می‌شود.')+'</div>';
  }
  renderTradingSessionReport();
  if(active&&!tradingSessionTimer&&typeof window!=='undefined')tradingSessionTimer=setInterval(()=>{if($('tradingSessionPanel'))renderTradingSession();},1000);
  if(!active&&tradingSessionTimer){clearInterval(tradingSessionTimer);tradingSessionTimer=null;}
}

function renderOpportunityProximityCard(op,kind){
  const coin=op.coin||{},risk=op.analysis?.risk||{},price=Number(coin.bestAsk>0?coin.bestAsk:coin.price),{entry,target,stop,rr}=sessionLevels(op);
  const view=entryPresentation(op);
  const near=kind==='near-entry'&&view.awaiting,title=near?view.waitLabel:'فرصت نزدیک به تأیید · فقط پایش';
  const status=near?'مجوز پایه معتبر است؛ مجوز ورود هنوز صادر نشده است.':'نامزد مناسب بررسی بیشتر است؛ مجوز خرید صادر نشده و شروط سخت ورود همچنان برقرارند.';
  const score=Number.isFinite(op.rankingScore)?Math.round(op.rankingScore):'—';
  const spread=Number.isFinite(risk.spread)?`${(risk.spread*100).toFixed(3)}٪`:'—';
  const volume=Number.isFinite(coin.volume)?`${Math.round(coin.volume).toLocaleString('en-US')} USDT`:'—';
  return `<article class="op-card ${near?'wait':'forming'}">
    <div class="op-card-top"><div><b>${escapeHTML(coin.symbol||'—')}/USDT</b><small>${escapeHTML(op.strategy||'الگوی در حال ارزیابی')} · رتبه ${score}/100</small></div><span class="op-tag ${near?'wait':'forming'}">${title}</span></div>
    <div class="op-compact-summary"><span><small>قیمت فعلی</small><b dir="ltr">${Number.isFinite(price)?formatPrice(price):'—'}</b></span><span><small>ورود مرجع</small><b dir="ltr">${Number.isFinite(entry)?formatPrice(entry):'—'}</b></span><span><small>R/R خالص</small><b dir="ltr">${Number.isFinite(rr)?rr.toFixed(2):'—'}</b></span><span><small>قابلیت معامله</small><b dir="ltr">${Number.isFinite(op.tradeabilityScore)?Math.round(op.tradeabilityScore)+'/100':'—'}</b></span></div>
    <div class="op-price-grid"><div><span>هدف محاسباتی</span><strong dir="ltr">${Number.isFinite(target)?formatPrice(target):'—'}</strong></div><div><span>حد ضرر</span><strong class="negative" dir="ltr">${Number.isFinite(stop)?formatPrice(stop):'—'}</strong></div><div><span>سطح ماشه</span><strong dir="ltr">${Number.isFinite(op.triggerLevel)?formatPrice(op.triggerLevel):'پس از کندل'}</strong></div><div><span>اسپرد / حجم روزانه</span><strong dir="ltr">${spread} / ${volume}</strong></div></div>
    <div class="op-invalidation"><b>${status}</b>${entryStatusHTML(view)}</div>
    <div class="op-card-actions"><button type="button" class="refresh-btn" data-op-open="${escapeHTML(coin.id||'')}">گزارش کامل و نمودار</button><button type="button" class="refresh-btn" data-watch-add="${escapeHTML(coin.nobitexSymbol||'')}">＋ واچ‌لیست</button></div>
  </article>`;
}

function renderEntryHistory(){
  const host=$('opTodayCount');if(!host)return;
  const {today,todayRows}=opportunityHistorySummary();
  host.textContent=`فرصت‌های تأییدشده امروز در این دستگاه: ${today} نماد`;
  const list=$('opTodayList'),delivery=$('entryDelivery');
  const time=at=>new Date(at).toLocaleTimeString('fa-IR',{timeZone:'Asia/Tehran',hour12:false});
  if(list){
    const stamp=todayRows.map(x=>x.key+':'+x.at).join('|');
    if(list.dataset.stamp!==stamp){
      list.dataset.stamp=stamp;
      list.textContent=today?`اولین تأیید هر نماد به وقت تهران (سابقه است، نه مجوز فعلی): ${todayRows.reverse().map(x=>`${x.symbol} ساعت ${time(x.at)}`).join(' • ')}`:'';
    }
  }
  if(delivery&&lastEntryDelivery){
    const {symbol,status,at}=lastEntryDelivery;
    delivery.textContent=`آخرین اعلان ورود در این اجرا: ${symbol} • ${time(at)} تهران • ${deliveryLabels[status]}`;
  }
}
function renderOpportunityBoard(){
  const readyHost=$('opportunityReadyList'),waitHost=$('opportunityWaitList'),blockedHost=$('opportunityBlockedList');if(!readyHost||!waitHost)return;
  const rows=[];
  for(const coin of allCoins){const rec=analysisCache.get(coin.id);if(!rec)continue;const op=publishOpportunity(coin,rec);if(op.strategyCandidate||op.state==='ready'||op.baseReady)rows.push(op);}
  const analyzed=scannedSymbolCount(),strategyFilter=$('opportunityStrategyFilter')?.value||'all';
  const rank=x=>Number(x.rankingScore??x.priority??x.opportunityScore)||0;
  const readyAll=rows.filter(x=>x.state==='ready'&&x.executionEligible===true&&x.triggerReady===true).sort((a,b)=>rank(b)-rank(a)||(b.rrNet||0)-(a.rrNet||0));
  const waitAll=rows.filter(x=>x.state==='wait').sort((a,b)=>rank(b)-rank(a));
  const authorizedWaitAll=waitAll.filter(x=>x.executionEligible===true);
  const blockedAll=rows.filter(x=>x.state==='blocked').sort((a,b)=>rank(b)-rank(a));
  const match=x=>strategyFilter==='all'||x.strategyId===strategyFilter;
  const ready=readyAll.filter(match),wait=waitAll.filter(match),blocked=blockedAll.filter(match);
  const proximity=window.NobitexTradingSessionCore?.classifyOpportunityBuckets(rows,prefs.minRR,{maxSpread:prefs.maxSpread,minVolume:prefs.minVolume})||{nearEntry:[],forming:[],nearEntryCount:0,formingCount:0};
  const nearEntry=proximity.nearEntry.filter(match);
  const forming=proximity.forming.filter(match);
  $('opReadyCount').textContent=`ماشۀ ورود تأییدشده: ${readyAll.length}`;
  $('opWaitCount').textContent=`در حال پایش/انتظار: ${waitAll.length}`;
  const authorizedWaitHost=$('opAuthorizedWaitCount');if(authorizedWaitHost)authorizedWaitHost.textContent=`منتظر تأیید نهایی با مجوز پایه: ${authorizedWaitAll.length}`;
  const nearWatchHost=$('opNearConfirmCount');if(nearWatchHost)nearWatchHost.textContent=`فرصت نزدیک به تأیید؛ فقط پایش: ${forming.length}`;
  const surveillanceHost=$('opSurveillanceCount');if(surveillanceHost)surveillanceHost.textContent=`واجد شرایط پایش ۵m/۱۵m: ${rows.filter(x=>x.surveillanceEligible).length}`;
  $('opScannedCount').textContent=`کشف ${rows.length} · شکل‌گیری ${rows.filter(x=>['forming','discovered'].includes(x.pipelineStage)).length} · نزدیک ورود در فیلتر ${nearEntry.length} · منتظر مظنه ${authorizedWaitAll.filter(x=>x.triggerCandidateReady).length} · تأیید ${readyAll.length} | اسکن ${analyzed}/${allCoins.length}`;
  renderEntryHistory();
  $('opportunityWaitSummary').textContent=`${waitAll.length} مورد`;
  if($('opportunityBlockedSummary'))$('opportunityBlockedSummary').textContent=`${blockedAll.length} مورد`;
  const statsHost=$('opStrategySummary');
  if(statsHost){const defs=Object.values(OPPORTUNITY_STRATEGIES);statsHost.innerHTML=defs.map(d=>{const count=rows.filter(x=>x.strategyId===d.id).length;return `<span>${escapeHTML(d.label)}: <b>${count}</b></span>`}).join('');}
  readyHost.innerHTML=ready.length?ready.slice(0,10).map(x=>renderOpportunityCard(x)).join(''):'<div class="opportunity-empty">در این Snapshot ماشه ورود دارای مجوز کامل و تأیید پایدار شناسایی نشده است. شروط ورود برای افزایش تعداد خروجی کاهش داده نمی‌شوند.</div>';
  waitHost.innerHTML=wait.length?wait.slice(0,16).map(x=>renderOpportunityCard(x,true)).join(''):'<div class="opportunity-empty">نامزد دارای وضعیت انتظار در این فیلتر استراتژی وجود ندارد.</div>';
  if(blockedHost)blockedHost.innerHTML=blocked.length?blocked.slice(0,12).map(x=>renderOpportunityCard(x,true)).join(''):'<div class="opportunity-empty">مورد مسدودشده‌ای در این فیلتر وجود ندارد.</div>';
  const nearHost=$('nearEntryOpportunityList'),formingHost=$('formingOpportunityList');
  if(nearHost)nearHost.innerHTML=nearEntry.length?nearEntry.slice(0,12).map(x=>renderOpportunityProximityCard(x,'near-entry')).join(''):'<div class="opportunity-empty">هنوز نامزدی که مجوزهای پایه اقتصادی و ریسک را گذرانده و فقط یک تأیید کندلی تا ماشه ورود فاصله دارد، شناسایی نشده است.</div>';
  if(formingHost)formingHost.innerHTML=forming.length?forming.slice(0,16).map(x=>renderOpportunityProximityCard(x,'forming')).join(''):'<div class="opportunity-empty">در حال حاضر نامزد در حال شکل‌گیری شناسایی نشده است. این بخش فقط فرصت‌های قابل پایش را نمایش می‌دهد.</div>';
  const nearCount=$('nearEntryOpportunityCount');if(nearCount)nearCount.textContent=`${nearEntry.length} مورد`;
  const formingCount=$('formingOpportunityCount');if(formingCount)formingCount.textContent=`${forming.length} مورد`;
  renderMonitorCandidatesBoard();
  renderTradingSession();
}

function currentBaseFrames(record,now=Date.now()){
  return MANDATORY_TFS.every(k=>{
    const f=record?.tfMap?.[k];
    if(!f?.ready||f.stale||f.networkError||f.validation?.invalid||f.validation?.duplicates||!(f.fetchedAt>0&&f.fetchedAt<=now))return false;
    const last=f.candles?.at(-1)?.t,ms=TIMEFRAMES[k].seconds*1000;
    if(!(last+ms<=now&&last>=latestClosedCandleStart(k,now,f.candles)))return false;
    const q=computeDataQuality(f.candles,k,now);
    return q.usable&&q.quality>=prefs.minQuality;
  });
}
let filterSnapshot=null;
function currentFilterSnapshot(at=Date.now()){
  // Refresh the read model from existing data, without evaluating or publishing a candidate.
  const visible=new Set((filterSnapshot?.rows||[]).filter(r=>r.visible).map(r=>r.symbol));
  const rows=allCoins.map(c=>{
    const a=analysisCache.get(c.id),op=opportunityState.get(c.id),age=at-c.quoteAt;
    const valid=currentBaseFrames(a,at),fresh=c.quoteAt>0&&age>=0&&age<=90000;
    const sameQuote=fresh&&!c.marketClosed&&matchesPublication40(c,op,a?.tfMap);
    const flags=window.NobitexReview.signals(sameQuote&&marketHealthy&&valid?op:null,prefs.costAssumptionsConfirmed);
    // A new 5m/15m bucket can close before the next quote or refresh arrives.
    const expiredPair=(flags.technical||flags.ready)&&!freshTriggerPair40(a?.tfMap,at);
    if(expiredPair)flags.technical=flags.ready=false;
    if(age>15000)flags.ready=false;
    const currentDecision=sameQuote&&marketHealthy&&valid&&!expiredPair&&(op.state!=='ready'||flags.ready);
    return {symbol:c.nobitexSymbol,margins33:sameQuote?margins33(c,op):null,dataIssue33:!fresh?'quote':!valid?'base':!sameQuote?'snapshot':expiredPair?'trigger':null,...flags,visible:visible.has(c.nobitexSymbol),scanned:scanProgress.has(c.id)||!!a,valid,fresh,quoteAt:c.quoteAt,
      state:currentDecision?op.state:null,stage:currentDecision?op.pipelineStage:null,queueState:a?.triggerMonitoring?.queueState,scan:scanProgress.get(c.id)?.status,
      frames:Object.fromEntries(Object.keys(TIMEFRAMES).map(k=>{const f=a?.tfMap?.[k],t=f?.candles?.at(-1)?.t;return [k,{fetchedAt:f?.fetchedAt||null,lastClosedStart:t||null,lagBars:t?Math.max(0,Math.round((latestClosedCandleStart(k,at,f.candles)-t)/(TIMEFRAMES[k].seconds*1000))):null,source:f?.source||null,error:f?.networkError||null}];})),
      reason:sameQuote?(op.executionBlockers?.[0]||op.surveillanceReasons?.[0]||op.reasons?.[0]||null):null};
  });
  return {at,rows,visibleAt:filterSnapshot?.at??null,controls:filterSnapshot?.controls,scanned:rows.filter(r=>r.scanned).length,valid:rows.filter(r=>r.valid).length,fresh:rows.filter(r=>r.fresh).length,
    queue:pendingMonitors.length,costs:!!prefs.costAssumptionsConfirmed,warmCount,marketHealthy,
    thresholds:{minRR:prefs.minRR,minQuality:prefs.minQuality,maxSpread:prefs.maxSpread,minVolume:prefs.minVolume,feeRate:prefs.feeRate,sellFeeRate:prefs.sellFeeRate,slippageRate:prefs.slippageRate},
    engine:{...scanHealth,lastCandleReceived:{...scanHealth.lastCandleReceived},attemptsLastMinute:scanCompletedAt.filter(t=>t<=at&&at-t<60000).length,
      scansInFlight:analysisInflight.size,requestsQueued:networkQueue.length,oldestRequestWaitMs:networkQueue.reduce((n,j)=>Math.max(n,at-j.queuedAt),0),triggerQueued:pendingMonitors.length,
      missingOrLaggedBase:rows.filter(x=>MANDATORY_TFS.some(k=>x.frames[k].lagBars!==0)).length}};
}
const quoteTimeFormatter=new Intl.DateTimeFormat('fa-IR',{timeZone:'Asia/Tehran',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});
function quoteTimeLabel(at){
  const d=new Date(at);
  return at&&Number.isFinite(d.getTime())?quoteTimeFormatter.format(d):'قیمت قدیمی/ذخیره‌شده';
}
function patchMarketRows(items,markup){
  const existing=new Map([...tableBody.children].map(el=>[el.dataset.id,el]));
  const wanted=new Set(items.map(x=>x.coin.id));
  for(const [id,el] of existing)if(!wanted.has(id))el.remove();
  let next=tableBody.firstElementChild;
  const temp=document.createElement('tbody');
  for(let i=0;i<items.length;i++){
    let row=existing.get(items[i].coin.id);
    if(!row||row._marketHTML!==markup[i]){
      temp.innerHTML=markup[i];const fresh=temp.firstElementChild;fresh._marketHTML=markup[i];
      if(row){if(next===row)next=fresh;row.replaceWith(fresh);}row=fresh;
    }
    if(row!==next)tableBody.insertBefore(row,next);
    next=row.nextElementSibling;
  }
}
function renderTable(coins){
  const filterVal=trendFilter.value;
  const minScore=num(minScoreInput.value,0);
  const minRR=num(minRRInput.value,0);
  const q=(searchInput.value||'').trim().toLowerCase();
  const hideStableCoins=hideStable.checked;
  const onlyConf=onlyConfirmed.checked;
  const ichiOnly=ichiFilter.checked;

  const enriched=coins.map(c=>({coin:c, analysis:finalizeRecord(c,analysisCache.get(c.id)||null)}));
  const sf=signalFilter.value;
  // The main signal filters now read the same opportunity engine as the entry board.
  // Legacy MTF states are kept under separate names and cannot masquerade as an entry.
  const opportunityById=new Map();
  for(const item of enriched)opportunityById.set(item.coin.id,publishOpportunity(item.coin,item.analysis));
  const opportunityRows=[...opportunityById.values()];
  const proximity=window.NobitexTradingSessionCore?.classifyOpportunityBuckets(opportunityRows,prefs.minRR,{maxSpread:prefs.maxSpread,minVolume:prefs.minVolume})||{nearEntry:[],forming:[]};
  const nearSymbols=new Set((proximity.forming||[]).map(op=>String(op.coin?.nobitexSymbol||op.coin?.symbol||'').toUpperCase()));
  const flags=new Map(enriched.map(x=>[x.coin.id,window.NobitexReview.signals(opportunityById.get(x.coin.id),prefs.costAssumptionsConfirmed)]));
  const categories=new Map();
  const signalCategory=x=>{if(!categories.has(x.coin.id))categories.set(x.coin.id,classify(x));return categories.get(x.coin.id)};
  const classify=x=>{
    const f=flags.get(x.coin.id);if(f.ready)return 'ready';if(f.await)return 'await';
    const m=x.analysis?.mtf||{},sig=m.signalKey||'pending',op=opportunityById.get(x.coin.id);
    if((op?.state==='ready'||op?.state==='wait')&&op.executionEligible===true)return 'pending';
    const legacyDecision=(sig==='await'||(sig==='ready'&&!m.eligible))?computeDecision(x.coin,x.analysis):{};
    const symbol=String(x.coin?.nobitexSymbol||x.coin?.symbol||'').toUpperCase();
    const core=window.NobitexTradingSessionCore;
    if(core?.classifySignalFilter)return core.classifySignalFilter(op,sig,m.eligible===true,legacyDecision,nearSymbols.has(symbol));
    if(op?.state==='ready'&&op.executionEligible===true&&op.triggerReady===true)return 'ready';
    if(op?.state==='wait'&&op.executionEligible===true)return 'await';
    if(nearSymbols.has(symbol))return 'near';
    if(sig==='ready'&&m.eligible)return 'mtfReady';
    if(sig==='await'||(sig==='ready'&&!m.eligible))return 'mtfAwait';
    return sig;
  };
  const matchesSignalFilter=x=>{
    const m=x.analysis?.mtf||{},category=signalCategory(x);
    if(sf==='surveillance')return flags.get(x.coin.id).surveillance;
    if(['technical','ready','await'].includes(sf))return flags.get(x.coin.id)[sf];
    if(sf==='longCandidates')return ['ready','await','reversal'].includes(category);
    if(sf==='early')return m.monitorKey==='early'&&!m.monitorQualified;
    if(sf==='earlyQualified')return m.monitorKey==='early'&&m.monitorQualified;
    if(sf==='all')return true;
    if(sf==='buyish')return category==='ready';
    return category===sf;
  };
  const pre=enriched.filter(x=>{
    if(onlyConf&&signalCategory(x)!=='ready')return false;
    if(hideStableCoins && STABLES.has(String(x.coin.symbol).toUpperCase())) return false;
    if(q){ const s=(x.coin.symbol||'').toLowerCase(), n=(x.coin.name||'').toLowerCase();
      if(!s.includes(q) && !n.includes(q)) return false; }
    const a=x.analysis?.mtf;
    if(filterVal!=='all'){
      const target={strong_bull:'صعودی قوی',bull:'صعودی',neutral:'خنثی',bear:'نزولی',strong_bear:'نزولی قوی'}[filterVal];
      if((a?.label?.label||'نامشخص')!==target) return false;
    }
    if(minScore>0 && (a?.quality??0) < minScore) return false;
    if(minRR>0 && (x.analysis?.risk?.rrNet??0) < minRR) return false;
    if(ichiOnly){
      const ichi = x.analysis?.tfMap?.['1h']?.metrics?.ichimokuScore;
      if(!Number.isFinite(ichi) || ichi < 62) return false;
    }
    return true;
  });
  const cnt={}; pre.forEach(x=>{const k=signalCategory(x);cnt[k]=(cnt[k]||0)+1;const candidate=opportunityById.get(x.coin.id);if(candidate?.surveillanceEligible===true&&candidate.executionEligible!==true)cnt.surveillance=(cnt.surveillance||0)+1;const m=x.analysis?.mtf||{};if(m.monitorKey==='early'){const mk=m.monitorQualified?'earlyQualified':'early';cnt[mk]=(cnt[mk]||0)+1;}});
  const shown=new Set(pre.map(x=>x.coin.id)),at=Date.now();
  const rows=enriched.map(({coin:c,analysis:a})=>{
    const op=opportunityById.get(c.id),age=at-c.quoteAt;
    return {symbol:c.nobitexSymbol,...flags.get(c.id),visible:shown.has(c.id),scanned:scanProgress.has(c.id)||analysisCache.has(c.id),
      valid:currentBaseFrames(a,at),fresh:age>=0&&age<=90000,quoteAt:c.quoteAt,
      state:op?.state,stage:op?.pipelineStage,queueState:a?.triggerMonitoring?.queueState,scan:scanProgress.get(c.id)?.status,
      reason:op?.executionBlockers?.[0]||op?.surveillanceReasons?.[0]||op?.reasons?.[0]||null};
  });
  filterSnapshot={at,rows,scanned:rows.filter(r=>r.scanned).length,valid:rows.filter(r=>r.valid).length,fresh:rows.filter(r=>r.fresh).length,
    queue:rows.filter(r=>['queued','fetching'].includes(r.queueState)).length,costs:!!prefs.costAssumptionsConfirmed,warmCount,marketHealthy,
    thresholds:{minRR:prefs.minRR,minQuality:prefs.minQuality,maxSpread:prefs.maxSpread,minVolume:prefs.minVolume,feeRate:prefs.feeRate,sellFeeRate:prefs.sellFeeRate,slippageRate:prefs.slippageRate},
    controls:{trend:filterVal,minScore,minRR,search:q,hideStableCoins,onlyConf,ichiOnly,signal:sf}};
  Object.assign(cnt,window.NobitexReview.count(rows.filter(r=>r.visible)));
  cnt.buyish=cnt.ready||0;cnt.longCandidates=cnt.buyish+(cnt.await||0)+(cnt.reversal||0);cnt.all=pre.length;
  const activeReady=rows.filter(r=>r.ready).length;
  const visibleReady=cnt.ready||0;
  for(const btn of document.querySelectorAll('[data-quick-signal]')){
    const key=btn.dataset.quickSignal;
    btn.querySelector('b').textContent=String(key==='ready'?activeReady:(cnt[key]||0));
    btn.setAttribute('aria-pressed',String(sf===key||(key==='ready'&&sf==='buyish')));
  }
  const filterHint=$('filterHint');
  const readyHint=`ورود فعال: ${activeReady} • قابل نمایش با فیلترهای جانبی: ${visibleReady}`+(visibleReady<activeReady?' • برای برداشتن فیلترهای جانبی و دیدن همهٔ ورودها، «مناسب ورود» را بزنید.':'');
  if(filterHint)filterHint.textContent=[readyHint,!prefs.costAssumptionsConfirmed?'هزینه‌ها در این دستگاه تأیید نشده‌اند؛ مجوز ورود صادر نمی‌شود.':'',onlyConf?'فقط تأییدشده فعال است':'',sf==='technical'?'این فهرست همه ماشه‌های فنی را شامل می‌شود؛ فقط فیلتر ورود تأییدشده مجوز ورود را نشان می‌دهد.':sf==='surveillance'?'پایش فنی مجوز خرید نیست.':''].filter(Boolean).join(' • ');
  for(const o of signalFilter.options){
    const counts=['ready','buyish'].includes(o.value)&&visibleReady!==activeReady?`${visibleReady} از ${activeReady}`:String(cnt[o.value]||0);
    o.textContent=`${o.dataset.l} (${counts})`;
  }
  let filtered=pre.filter(x=>{
    const op=opportunityById.get(x.coin.id);if(onlyConf&&!(op?.state==='ready'&&op.executionEligible===true&&op.triggerReady===true))return false;
    if(!matchesSignalFilter(x))return false;
    return true;
  });

  filtered=sortCoins(filtered);
  lastRenderedFiltered=filtered.slice();
  visibleCount.textContent=filtered.length;

  if(!filtered.length){
    renderWatchlist();renderOpportunityBoard();
    const totalAnalyzed = analysisCache.size;
    let msg = `⚡ هیچ ارزی با این فیلترها یافت نشد`;
    if(totalAnalyzed < allCoins.length) msg += ` — تحلیل در حال تکمیل است (${totalAnalyzed}/${allCoins.length})`;
    let hint = '';
    if(onlyConf && sf==='all') hint = `<div style="margin-top:14px;color:var(--yellow);font-size:0.85rem;">💡 تیک «فقط تأییدشده» را بردارید.</div>`;
    if(ichiOnly) hint += `<div style="margin-top:8px;color:var(--yellow);font-size:0.85rem;">💡 فیلتر «ایچیموکو صعودی» را بردارید.</div>`;
    if(lastAnalysisError) hint += `<div style="margin-top:8px;color:#ff8a8a;font-size:0.78rem;font-family:monospace;direction:ltr;">${escapeHTML(lastAnalysisError)}</div>`;
    tableBody.innerHTML=`<tr><td colspan="20" style="text-align:center;padding:40px;color:var(--text3);">${msg}${hint}</td></tr>`;
    return;
  }

  const markup=filtered.map(({coin, analysis})=>{
    const mtf=analysis?.mtf;
    const opportunity=opportunityById.get(coin.id)||{};
    const trend=mtf?.label||trendLabel(null);
    const strong=opportunity.state==='ready'&&opportunity.executionEligible===true&&opportunity.triggerReady===true;
    const rowClass=strong?'highlight-row':'';
    const quality=mtf?.quality??0;
    const tfCount=mtf?.decisionValidCount??0;
    const tfCountCls=tfCount===2?'full':tfCount===1?'partial':'none';
    const updatedAt=analysis?.updatedAt;
    const risk=analysis?.risk;

    // Ichimoku از 1H
    const ichiMetrics = analysis?.tfMap?.['1h']?.metrics;
    const ichiScore = ichiMetrics?.ichimokuScore;
    const ichiCls = ichiTone(ichiScore);
    const ichiLabel = Number.isFinite(ichiScore) ? Math.round(ichiScore) : '—';

    const entryStr = risk?.entry ? formatPrice(risk.entry) : '—';
    const slStr = risk?.stopLoss ? formatPrice(risk.stopLoss) : '—';
    const tpStr = risk?.takeProfit ? formatPrice(risk.takeProfit) : '—';
    const ceilingStr = risk?.ceiling ? formatPrice(risk.ceiling) : '—';
    const spreadStr = Number.isFinite(risk?.spread) ? (risk.spread*100).toFixed(3)+'٪' : '—';
    const rrVal = risk?.rrNet;
    const rrStr = Number.isFinite(rrVal) ? rrVal.toFixed(2) : '—';
    const rrCls = Number.isFinite(rrVal) ? (rrVal >= 1.5 ? 'ok' : rrVal >= 1 ? 'warn' : 'bad') : '';

    const status=entryStatusHTML(entryPresentation(opportunity));

    return `<tr class="clickable ${rowClass}" data-id="${escapeHTML(coin.id)}" data-snapshot-id="${escapeHTML(analysis?.snapshotId||'')}" tabindex="0" role="button" aria-label="جزئیات ${escapeHTML(coin.symbol)}">
      <td class="rank">${coin.rank}</td>
      <td><div class="coin-info"><span class="symbol">${escapeHTML(coin.symbol)}</span><span class="name">${escapeHTML(coin.name)}</span></div></td>
      <td class="price ${Date.now()-(coin.priceAt||0)>90000?'quote-old':''}" title="${quoteTimeLabel(coin.priceAt)}" style="text-align:left;" data-p="${escapeHTML(coin.id)}" data-v="${coin.price}">$${formatPrice(coin.price)}</td>
      <td style="text-align:left;"><span class="change ${changeClass(coin.change24h)}" data-c="${escapeHTML(coin.id)}">${formatChange(coin.change24h)}</span></td>
      <td style="text-align:left;">${tfBadge(analysis?.tfMap?.['5m'],'5m')}</td>
      <td style="text-align:left;">${tfBadge(analysis?.tfMap?.['15m'],'15m')}</td>
      <td style="text-align:left;">${tfBadge(analysis?.tfMap?.['1h'],'1H')}</td>
      <td style="text-align:left;">${tfBadge(analysis?.tfMap?.['4h'],'4H')}</td>
      <td style="text-align:left;">${tfBadge(analysis?.tfMap?.['1d'],'1D')}</td>
      <td style="text-align:left;"><span class="ichi-score ${ichiCls}">${ichiLabel}</span></td>
      <td style="text-align:left;">
        <span class="mtf-score ${scoreTone(mtf?.trendScore)}">${Number.isFinite(mtf?.trendScore)?mtf.trendScore:'—'}</span>
        <span class="quality-bar"><span style="width:${quality}%"></span></span>
        <span class="tf-count-pill ${tfCountCls}">${tfCount}/2 اصلی</span>
      </td>
      <td data-risk-value="entry" style="text-align:left;font-size:0.68rem;font-family:monospace;">${entryStr}</td>
      <td data-risk-value="stopLoss" style="text-align:left;font-size:0.68rem;font-family:monospace;color:var(--red2);">${slStr}</td>
      <td data-risk-value="target" style="text-align:left;font-size:0.68rem;font-family:monospace;color:var(--green);">${tpStr}</td>
      <td data-risk-value="ceiling" style="text-align:left;font-size:0.68rem;font-family:monospace;">${ceilingStr}</td>
      <td data-risk-value="spread" style="text-align:left;font-size:0.68rem;font-family:monospace;">${spreadStr}</td>
      <td style="text-align:left;"><span class="risk-badge ${rrCls}" data-risk-value="rrNet">${rrStr}</span></td>
      <td style="text-align:left;">${ageBadge(updatedAt)}</td>
      <td data-risk-value="snapshotId" title="${escapeHTML(analysis?.snapshotId||'')}" style="font-family:monospace;font-size:.62rem;direction:ltr;">${escapeHTML((analysis?.snapshotId||'—').slice(0,10))}</td>
      <td><div data-risk-value="state">${status}</div><button type="button" class="refresh-btn row-watch-add" data-watch-add="${escapeHTML(coin.nobitexSymbol)}" aria-label="افزودن ${escapeHTML(coin.symbol)} به واچ‌لیست">＋ واچ‌لیست</button></td>
    </tr>`;
  });
  patchMarketRows(filtered,markup);
  renderWatchlist();renderOpportunityBoard();

}

// =========================================================
// MODAL
// =========================================================
function mini(label,value){
  return `<div class="mini-stat"><div class="k">${escapeHTML(label)}</div><div class="v">${escapeHTML(value)}</div></div>`;
}

function renderTimeframeDetail(key, data){
  if(!data || !data.ready){
    return `<div class="tf-detail"><h5>${key} · داده کافی نیست</h5>
      <div style="color:var(--text3);font-size:.72rem;">${escapeHTML(data?.error||'OHLCV در دسترس نیست.')}</div></div>`;
  }
  const m=data.metrics;
  const dq=data.dataQualityDetail||{};
  const ichiScore = m.ichimokuScore ?? '—';
  const fibNearest = m.fib?.nearestLabel || '—';
  return `<div class="tf-detail">
    <h5>${key} · ${data.trend.label} · روند ${Math.round(data.trendScore)}/100 · شواهد برگشت ${Math.round(data.reversalScore)}/100 · کیفیت ${data.dataQuality}%</h5>
    <div class="tf-detail-grid">
      ${mini('RSI 14', m.rsi.toFixed(1))}
      ${mini('ADX 14', m.adx.toFixed(1))}
      ${mini('EMA 20', formatPrice(m.ema20))}
      ${mini('EMA 50', formatPrice(m.ema50))}
      ${mini('ATR 14', formatPrice(m.atr))}
      ${mini('MACD', m.macd.toFixed(6))}
      ${mini('Vol/SMA20', m.volRatio.toFixed(2)+'×')}
      ${mini('Structure', m.structure)}
      ${mini('Ichimoku', String(ichiScore))}
      ${mini('Tenkan', formatPrice(m.tenkan))}
      ${mini('Kijun', formatPrice(m.kijun))}
      ${mini('Cloud Top', formatPrice(m.cloudTop))}
      ${mini('Cloud Bot', formatPrice(m.cloudBot))}
      ${mini('Fib Near', fibNearest)}
      ${mini('کندل معتبر', String(data.candlesCount))}
      ${mini('پوشش تاریخچه', String((dq.coveragePercent??0)+'٪'))}${mini('مجموع کندل‌های مفقود', String(dq.gaps||0))}${mini('بزرگ‌ترین شکاف', String(dq.maxGap||0))}${mini('زمان آخرین کندل',new Date(data.lastTime).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}))}
    </div>
    <div style="margin-top:6px;color:#99aacd;font-size:.68rem;line-height:1.7;">
      ${escapeHTML(data.labels.length ? data.labels.join(' • ') : 'نشانه برگشت قوی ثبت نشده است.')} ${data.networkError?'⚠ '+escapeHTML(data.networkError):''}
    </div>
  </div>`;
}

// Public, chart-only feeds: no credentials, main queue, IndexedDB or analysis records.
const referenceFeeds=[
  {id:'wallex',name:'والکس',host:'https://api.wallex.ir',path:'/v1/udf/history'},
  {id:'ompfinex',name:'او‌ام‌پی‌فینکس',host:'https://api.ompfinex.com',path:'/v2/udf/real/history'}
];
const referenceCache=new Map(),referenceJobs=new Map();
let nextReferenceWarmup=0,chartGeneration=0,activeChartKey=null,referenceActive=0;
const referenceWaiting=[];
function referencePlan(tfKey){
  const seconds=TIMEFRAMES[tfKey].seconds;
  const step=seconds<3600?60:seconds<86400?3600:86400;
  return {seconds,step,resolution:step===86400?'1D':String(step/60)};
}
function referenceBars(data,symbol,tfKey,now=Date.now()){
  if(data?.s!=='ok'||(data.symbol!=null&&data.symbol!==symbol))throw Error('بازار یا بازه در دسترس نیست');
  if(!['t','o','h','l','c','v'].every(k=>Array.isArray(data[k])&&data[k].length<=3000&&data[k].every(n=>typeof n==='number'||(typeof n==='string'&&/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(n)))))throw Error('قالب نامعتبر');
  const raw=normalizeNobitex(data,tfKey),{seconds,step}=referencePlan(tfKey);
  if(raw.validation.invalid||raw.validation.duplicates)throw Error('کندل نامعتبر یا تکراری');
  const interval=seconds*1000,unit=step*1000;
  // Accept exact source intervals only; never invent missing sub-bars.
  const groups=new Map();
  for(const b of raw){
    if(b.t%unit)throw Error('زمان کندل ناسازگار');
    const t=Math.floor(b.t/interval)*interval;
    if(t+interval>now)continue;
    if(!groups.has(t))groups.set(t,[]);
    groups.get(t).push(b);
  }
  const bars=[];
  for(const [t,part] of groups){
    if(part.length!==seconds/step)continue;
    const v=part.reduce((sum,b)=>sum+b.v,0);
    if(!Number.isFinite(v))throw Error('حجم نامعتبر');
    bars.push({t,o:part[0].o,h:Math.max(...part.map(b=>b.h)),l:Math.min(...part.map(b=>b.l)),c:part.at(-1).c,v,tf:tfKey});
  }
  const q=computeDataQuality(bars,tfKey,now);
  if(!q.usable||q.quality<prefs.minQuality||!bars.some(b=>b.v>0))throw Error(q.reason||'کیفیت یا حجم کافی نیست');
  return bars;
}
async function loadReference(symbol,tfKey){
  const {seconds,resolution}=referencePlan(tfKey),to=Math.floor(Date.now()/1000),from=to-seconds*160;
  const problems=[];
  for(const feed of referenceFeeds){
    if(Date.now()<feed.retryAt){problems.push(feed.name+': محدودیت موقت');continue;}
    const started=Date.now(),market=symbol+':'+tfKey;
    try{
      const path=`${feed.path}?symbol=${symbol}&resolution=${resolution}&from=${from}&to=${to}`;
      const url=isLocalMode()?`/api/exchange?source=${feed.id}&path=${encodeURIComponent(path)}`:feed.host+path;
      const data=isNativeAndroid()?await window.NobitexNativeBridge.publicCandles(feed.id,path):await fetchJSON(url,{redirect:'error',referrerPolicy:'no-referrer'},7500);
      const candles=referenceBars(data,symbol,tfKey);
      const until=Math.min(Date.now()+120000,candles.at(-1).t+seconds*2000);
      if(until<=Date.now())throw Error('آخرین کندل بسته‌شده موجود نیست');
      sourceSample(feed.id,market,started);
      return {name:feed.name,candles,until};
    }catch(e){
      sourceSample(feed.id,market,started,e);
      if(e.status===429)feed.retryAt=Date.now()+Math.max(60,e.retryAfter||0)*1000;
      problems.push(feed.name+': '+String(e.message||'خطای دریافت').slice(0,100));
    }
  }
  return {error:problems.join('؛ '),until:Date.now()+45000};
}
function requestReference(symbol,tfKey){
  if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol)||!Object.hasOwn(TIMEFRAMES,tfKey))return Promise.reject(Error('نماد یا بازه نامعتبر'));
  const key=symbol+'|'+tfKey,cached=referenceCache.get(key);
  if(cached?.until>Date.now())return Promise.resolve(cached);
  if(referenceJobs.has(key))return referenceJobs.get(key);
  const job=(async()=>{
    if(referenceActive>=2){
      if(referenceWaiting.length>=8)throw Error('صف نمودار کمکی پر است');
      await new Promise(resolve=>referenceWaiting.unshift(resolve));
    }else referenceActive++;
    try{return await loadReference(symbol,tfKey)}finally{
      const next=referenceWaiting.shift();if(next)next();else referenceActive--;
    }
  })().then(result=>{
    referenceCache.delete(key);referenceCache.set(key,result);
    if(referenceCache.size>24)referenceCache.delete(referenceCache.keys().next().value);
    return result;
  }).finally(()=>referenceJobs.delete(key));
  referenceJobs.set(key,job);return job;
}
function renderModalChart(coin, analysis, tfKey,reference=null){
  const generation=++chartGeneration;
  if(modalChartInstance&&activeChartKey){try{chartViews.set(activeChartKey,modalChartInstance.timeScale().getVisibleLogicalRange())}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}}
  if(modalChartResizeObserver){ modalChartResizeObserver.disconnect(); modalChartResizeObserver=null; }
  if(modalChartInstance){ try{ modalChartInstance.remove(); }catch(e){eventLog('آزادسازی نمودار قبلی ناموفق بود: '+String(e?.message||e).slice(0,100),'info')} modalChartInstance=null; }
  modalChart.innerHTML='';if($('marketLayers')){$('marketLayers').innerHTML='';$('marketLayers').hidden=true;}
  chartTfLabel.textContent='—';
  const notice=$('chartNotice'),kind=$('chartKind');
  notice.textContent='';kind.textContent='📈 کندل + EMA20 + ایچیموکو + لایه‌های تحلیل';
  if(typeof LightweightCharts==='undefined'){
    modalChart.innerHTML='<div class="chart-empty">کتابخانه چارت بارگذاری نشد.</div>';
    return;
  }
  const prefer = tfKey ? [tfKey] : ['15m','1h','4h','5m','1d'];
  let chosen=null;
  for(const k of prefer){
    const tf=analysis?.tfMap?.[k];
    if(tf?.networkError){
      if(reference?.candles&&reference.until<=Date.now())reference=null;
      modalCurrentTf=k;
      kind.textContent='کندل و حجم • اختلال دریافت نوبیتکس';
      const cached=referenceCache.get(coin.nobitexSymbol+'|'+k);
      if(!reference&&cached?.until>Date.now())reference=cached;
      if(!reference){
        notice.textContent=`اختلال نوبیتکس در ${k}؛ بررسی نمودار کمکی والکس و او‌ام‌پی‌فینکس…`;
        requestReference(coin.nobitexSymbol,k).then(result=>{
          if(generation!==chartGeneration||modalCurrentCoin?.id!==coin.id||modalCurrentTf!==k)return;
          const latest=analysisCache.get(coin.id)||analysis;
          renderModalChart(coin,latest,k,latest.tfMap?.[k]?.networkError?result:null);
        }).catch(()=>{if(generation===chartGeneration)notice.textContent='دریافت نمودار کمکی ناموفق بود.'});
      }else if(reference.candles){
        chosen={key:k,tf:{candles:reference.candles},aux:reference.name};
        kind.textContent='نمودار کمکی • کندل و حجم';
        notice.textContent=`${coin.nobitexSymbol} • ${reference.name} • فقط برای مشاهده؛ قیمت و حجم این بازار در سیگنال، سطوح معامله و بک‌تست نوبیتکس استفاده نمی‌شود.`;
        break;
      }else notice.textContent='اختلال نوبیتکس؛ نمودار کمکی معتبر یافت نشد. '+reference.error;
    }
    if(Array.isArray(tf?.candles) && tf.candles.length>=2){ chosen={key:k, tf}; break; }
  }
  if(!chosen){
    modalChart.innerHTML='<div class="chart-empty">کندل کافی برای نمایش وجود ندارد.</div>';
    return;
  }
  chartTfLabel.textContent=`${chosen.key} • ${chosen.tf.candles.length} کندل • ${chosen.aux||(chosen.tf.networkError?'کش نوبیتکس • خطای دریافت':'Nobitex')}`;
  activeChartKey=coin.nobitexSymbol+'|'+chosen.key+'|'+(chosen.aux||'Nobitex');
  modalCurrentTf = chosen.key;

  const chart=LightweightCharts.createChart(modalChart,{
    width: modalChart.clientWidth,
    height: modalChart.clientHeight || 340,
    layout:{ background:{color:'#0b0e14'}, textColor:'#8899bb', fontFamily:'Segoe UI, Tahoma, sans-serif' },
    grid:{ vertLines:{color:'#1f2735'}, horzLines:{color:'#1f2735'} },
    timeScale:{ timeVisible:true, secondsVisible:false, borderColor:'#2a3140', rightOffset:2 },
    rightPriceScale:{ borderColor:'#2a3140' },localization:{timeFormatter:chartTime},
    crosshair:{ mode:LightweightCharts.CrosshairMode.Normal }
  });

  const candleSeries=chart.addCandlestickSeries({
    upColor:'#2ecc71', downColor:'#e74c3c',priceFormat:{type:'price',precision:Math.min(12,Math.max(2,5-Math.floor(Math.log10(chosen.tf.candles.at(-1).c)))),minMove:Math.pow(10,-Math.min(12,Math.max(2,5-Math.floor(Math.log10(chosen.tf.candles.at(-1).c)))))},
    borderUpColor:'#2ecc71', borderDownColor:'#e74c3c',
    wickUpColor:'#2ecc71', wickDownColor:'#e74c3c'
  });

  const seen=new Set();
  const candleData=[];
  chosen.tf.candles.forEach(c=>{
    const t=Math.floor(c.t/1000);
    if(!seen.has(t)){ seen.add(t); candleData.push({time:t, open:c.o, high:c.h, low:c.l, close:c.c}); }
  });
  candleData.sort((a,b)=>a.time-b.time);
  candleSeries.setData(candleData);

  if(!chosen.aux&&!chosen.tf.networkError){
  const closes=chosen.tf.candles.map(c=>c.c);
  const ema20=emaSeries(closes,20);
  const emaLine=chart.addLineSeries({ color:'#f7931a', lineWidth:2, priceLineVisible:false, lastValueVisible:false });
  const emaData=[];
  const seenE=new Set();
  chosen.tf.candles.forEach((c,i)=>{
    const t=Math.floor(c.t/1000);
    if(ema20[i]!=null && !seenE.has(t)){ seenE.add(t); emaData.push({time:t, value:ema20[i]}); }
  });
  emaData.sort((a,b)=>a.time-b.time);
  emaLine.setData(emaData);

  // ✅ Ichimoku: Tenkan و Kijun
  const ichi = chosen.tf.metrics?.ichimokuSeries || ichimokuCalc(chosen.tf.candles);
  if(ichi&&$('showIchi')?.checked!==false){
    const tData=[], kData=[];
    const seenT=new Set(), seenK=new Set();
    chosen.tf.candles.forEach((c,i)=>{
      const t=Math.floor(c.t/1000);
      if(ichi.tenkan[i]!=null && !seenT.has(t)){ seenT.add(t); tData.push({time:t, value:ichi.tenkan[i]}); }
      if(ichi.kijun[i]!=null && !seenK.has(t)){ seenK.add(t); kData.push({time:t, value:ichi.kijun[i]}); }
    });
    const tenkanLine = chart.addLineSeries({ color:'#2979ff', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    tenkanLine.setData(tData);
    const kijunLine = chart.addLineSeries({ color:'#ff6d00', lineWidth:1, priceLineVisible:false, lastValueVisible:false });
    kijunLine.setData(kData);
  }

  addChartLayers(chart,candleSeries,chosen);renderMarketLayers(chart,candleSeries,chosen,analysis);
  }
  const volSeries=chart.addHistogramSeries({ priceFormat:{type:'volume'}, priceScaleId:'vol', color:'#4a90e2' });
  chart.priceScale('vol').applyOptions({ scaleMargins:{ top:0.82, bottom:0 } });
  const volData=[];
  const seenV=new Set();
  chosen.tf.candles.forEach(c=>{
    const t=Math.floor(c.t/1000);
    if(seenV.has(t)) return; seenV.add(t);
    volData.push({ time:t, value:c.v, color: c.c>=c.o?'rgba(46,204,113,0.45)':'rgba(231,76,60,0.45)' });
  });
  volData.sort((a,b)=>a.time-b.time);
  volSeries.setData(volData);

  const risk = analysis?.risk;
  if(!chosen.aux && !chosen.tf.networkError && risk && chosen.key === risk.tfKey){
    try {
      candleSeries.createPriceLine({ price: risk.entry, color:'#f7931a', lineWidth:2,
        lineStyle: LightweightCharts.LineStyle.Solid, axisLabelVisible: true, title: 'ورود' });
      candleSeries.createPriceLine({ price: risk.stopLoss, color:'#e74c3c', lineWidth:2,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: 'حد ضرر' });
      if(Number.isFinite(risk.takeProfit)&&risk.takeProfit>risk.entry)candleSeries.createPriceLine({ price: risk.takeProfit, color:'#2ecc71', lineWidth:2,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: 'هدف ساختاری' });
    } catch(e){eventLog('ثبت خطوط ریسک روی نمودار ناموفق بود: '+String(e?.message||e).slice(0,120),'info')}
  }

  const view=chartViews.get(activeChartKey);if(view)chart.timeScale().setVisibleLogicalRange(view);else chart.timeScale().setVisibleLogicalRange({from:Math.max(0,chosen.tf.candles.length-130),to:chosen.tf.candles.length+26});
  modalChartInstance=chart;
  modalChartResizeObserver=new ResizeObserver(()=>{
    if(!modalChartInstance) return;
    modalChartInstance.applyOptions({ width: modalChart.clientWidth, height: modalChart.clientHeight || 340 });
  });
  modalChartResizeObserver.observe(modalChart);
}


// =========================================================
// گزارش نهایی تصمیم معاملاتی (v7.0)
// آستانه‌ها اولیه و بک‌تست‌نشده‌اند؛ ۵ دقیقه‌ای هرگز به‌تنهایی مجوز ورود نمی‌دهد.
// =========================================================
const DR_NA='قابل محاسبه نیست';
function buildSixPointReview(coin,analysis){
  const h1=analysis?.tfMap?.['1h'],h4=analysis?.tfMap?.['4h'];
  const v1=!!h1&&isTimeframeValid(h1,'1h'),v4=!!h4&&isTimeframeValid(h4,'4h');
  const m1=v1?h1.metrics:null,m4=v4?h4.metrics:null,risk=analysis?.risk;
  let hist=null,histPrev=null;
  if(v1){try{const mm=macdSeries(h1.candles.map(c=>c.c));hist=mm.hist.at(-1);histPrev=mm.hist.at(-2)}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}}
  const fmt=(n,d=2)=>Number.isFinite(n)?n.toFixed(d):'—';
  const rows=[];
  const push=(name,current,ideal,state,summary)=>rows.push({name,current,ideal,state,summary});
  const status=(ok,partial=false)=>ok?'good':partial?'wait':'bad';
  const stateLabel=s=>s==='good'?'مطلوب':s==='wait'?'نیازمند صبر':s==='bad'?'نامطلوب':'شاخص در دسترس نیست';

  // 1) EMA 9/20/50 — use the closed 1H candle values.
  if(m1){
    const cross=m1.ema9>m1.ema20,stack=m1.ema20>m1.ema50;
    push('EMA 9 / 20 / 50 (۱ساعته)',
      `EMA9: ${formatPrice(m1.ema9)} | EMA20: ${formatPrice(m1.ema20)} | EMA50: ${formatPrice(m1.ema50)}`,
      'EMA9 بالاتر از EMA20؛ ترجیحاً EMA20 بالاتر از EMA50',
      status(cross,!cross),
      cross?(stack?'چیدمان صعودی کامل است؛ هم‌جهتی میانگین‌ها مثبت است.':'تقاطع کوتاه‌مدت مثبت است؛ برای اطمینان بیشتر، صعود EMA20 بالای EMA50 را هم زیر نظر بگیرید.'):'فعلاً خرید را به تأخیر بیندازید؛ منتظر عبور و تثبیت EMA9 بالای EMA20 بمانید.');
  }else push('EMA 9 / 20 / 50 (۱ساعته)',DR_NA,'EMA9 بالاتر از EMA20؛ ترجیحاً EMA20 بالاتر از EMA50','na','تایم‌فریم ۱ساعته در این نوبت معتبر/آماده نیست؛ وضعیت دریافت و کیفیت آن را در جدول پایین بررسی کنید.');

  // 2) RSI 1H
  if(m1){
    const ok=m1.rsi>=50&&m1.rsi<=68,hot=m1.rsi>68;
    push('RSI (۱ساعته)',fmt(m1.rsi,1),'بین ۵۰ تا ۶۸',status(ok,!ok&&!hot),
      ok?'مومنتوم در محدوده مطلوب است.':m1.rsi<50?'قدرت خرید هنوز کافی نیست؛ تا عبور RSI از ۵۰ صبر کنید.':m1.rsi>75?'RSI بالاست؛ از تعقیب قیمت و ورود دیرهنگام خودداری کنید.':'RSI بالاتر از محدوده ترجیحی است؛ بهتر است پس از آرام‌شدن حرکت دوباره بررسی شود.');
  }else push('RSI (۱ساعته)',DR_NA,'بین ۵۰ تا ۶۸','na','داده معتبر ۱ساعته در این نوبت آماده نیست؛ علت در جدول کیفیت تایم‌فریم‌ها ثبت شده است.');

  // 3) MACD 1H: MACD above signal, positive histogram and rising histogram.
  if(m1&&Number.isFinite(hist)&&Number.isFinite(histPrev)){
    const ok=m1.macd>0&&m1.macd>m1.signal&&hist>0&&hist>histPrev;
    push('MACD (۱ساعته)',
      `MACD: ${fmt(m1.macd,6)} | Signal: ${fmt(m1.signal,6)} | Hist: ${fmt(hist,6)} (قبلی ${fmt(histPrev,6)})`,
      'MACD مثبت، بالاتر از Signal و هیستوگرام مثبتِ رو به رشد',
      status(ok,!ok&&m1.macd>m1.signal&&hist>0),
      ok?'شتاب صعودی در حال تقویت است.':m1.macd<=m1.signal?'تقاطع صعودی هنوز تأیید نشده؛ منتظر قرارگرفتن MACD بالای خط Signal بمانید.':'شتاب صعودی کافی نیست؛ منتظر مثبت‌شدن و تقویت هیستوگرام باشید.');
  }else push('MACD (۱ساعته)',DR_NA,'MACD مثبت، بالاتر از Signal و هیستوگرام مثبتِ رو به رشد','na','MACD در این نوبت از داده معتبر ۱ساعته قابل محاسبه نیست؛ جزئیات در جدول کیفیت داده آمده است.');

  // 4) Ichimoku 1H
  if(m1&&Number.isFinite(m1.cloudTop)){
    const ok=m1.lastClose>m1.cloudTop;
    push('ایچیموکو (۱ساعته)',
      `قیمت بسته‌شدن: ${formatPrice(m1.lastClose)} | سقف ابر: ${formatPrice(m1.cloudTop)} | کف ابر: ${formatPrice(m1.cloudBot)}`,
      'قیمت بالاتر از سقف ابر',status(ok,!ok&&m1.lastClose>=m1.cloudBot),
      ok?'قیمت بالای ابر است؛ ساختار ایچیموکو به نفع خریداران است.':m1.lastClose>=m1.cloudBot?'قیمت داخل ابر است؛ جهت روشن نیست، منتظر خروج و تثبیت بالای ابر بمانید.':'قیمت زیر ابر است؛ برای معامله لانگ فعلاً مناسب نیست.');
  }else push('ایچیموکو (۱ساعته)',DR_NA,'قیمت بالاتر از سقف ابر','na','برای محاسبه ابر فعلی، داده معتبر ۱ساعته در دسترس نیست؛ جدول کیفیت داده را بررسی کنید.');

  // 5) ADX 4H + DI direction
  if(m4){
    const diUp=Number.isFinite(m4.plusDI)&&Number.isFinite(m4.minusDI)&&m4.plusDI>m4.minusDI;
    const enoughStrength=m4.adx>=RULES.adxMin,ok=enoughStrength&&diUp;
    push('ADX و جهت DI (۴ساعته)',
      `ADX: ${fmt(m4.adx,1)} | +DI: ${fmt(m4.plusDI,1)} | −DI: ${fmt(m4.minusDI,1)}`,
      `ADX حداقل ${RULES.adxMin} و +DI بالاتر از −DI؛ ${RULES.adxMin} تا ${RULES.adxPreferredMax} ترجیحی و بدون سقف سخت`,status(ok,!diUp&&m4.adx>=RULES.adxMin),
      ok?(m4.adx>50?'قدرت روند بالاست؛ فاصله قیمت از ساختار و ATR را نیز بررسی کنید.':'قدرت و جهت روند چهارساعته با سناریوی لانگ هم‌خوان است.'):m4.adx<RULES.adxMin?'روند قدرت کافی ندارد؛ منتظر تقویت روند بمانید.':'جهت DI به نفع فروشندگان است؛ برای لانگ صبر کنید.');
  }else push('ADX و جهت DI (۴ساعته)',DR_NA,`ADX حداقل ${RULES.adxMin} و +DI بالاتر از −DI؛ ${RULES.adxMin} تا ${RULES.adxPreferredMax} ترجیحی و بدون سقف سخت`,'na','داده معتبر ۴ساعته در این نوبت آماده نیست؛ علت در جدول کیفیت تایم‌فریم‌ها ثبت شده است.');

  // 6) Support / resistance context versus the net 2R target.
  if(m1){
    const entry=risk?.entry??(coin.bestAsk>0?coin.bestAsk:coin.price);
    const support=risk?.support??null;
    const resistance=risk?.ceiling??null;
    const validEntry=Number.isFinite(entry)&&entry>0;
    const supportDist=validEntry&&Number.isFinite(support)&&support>0?(entry-support)/entry*100:null;
    const room=validEntry&&Number.isFinite(resistance)&&resistance>0?(resistance-entry)/entry*100:null;
    const target=risk?.takeProfit;
    const hasTarget=Number.isFinite(target)&&target>0;
    const nearSupport=supportDist!=null&&supportDist>=0&&supportDist<=3;
    const targetBeforeResistance=hasTarget&&validEntry&&room!=null&&entry<target&&target<resistance;
    const incomplete=supportDist==null||room==null||!hasTarget;
    const ok=nearSupport&&targetBeforeResistance&&room>1;
    const current=`قیمت مرجع: ${formatPrice(entry)} | حمایت: ${formatPrice(support)} (${supportDist==null?'—':fmt(supportDist,2)+'٪ فاصله'}) | مقاومت: ${formatPrice(resistance)} (${room==null?'—':fmt(room,2)+'٪ فاصله'}) | هدف: ${hasTarget?formatPrice(target):'—'}`;
    const suggestion=!validEntry?'قیمت مرجع معتبر برای ارزیابی ساختار در دسترس نیست.':
      room==null?'مقاومت معتبر مشخص نیست؛ فضای کافی تا هدف را نمی‌توان تأیید کرد.':
      !hasTarget?(risk?.rrUnavailableReason||'هدف سود معتبر تعیین نشده است.'):
      !targetBeforeResistance?'هدف معتبر باید بالاتر از قیمت مرجع و پایین‌تر از مقاومت قرار بگیرد.':
      room<=1?`فاصلهٔ مقاومت تا قیمت مرجع (${fmt(room,2)}٪) شرط بیش از ۱٪ را برآورده نمی‌کند.`:
      supportDist==null?'حمایت معتبر برای ارزیابی فاصله در دسترس نیست.':
      supportDist<0?'قیمت مرجع پایین‌تر از حمایت محاسباتی است.':
      !nearSupport?'فاصله از حمایت بیش از محدودهٔ ترجیحی این جدول است؛ این معیار برای همهٔ استراتژی‌ها یکسان نیست.':
      'قیمت به حمایت نزدیک است و هدف پیش از مقاومت قرار می‌گیرد؛ مجوز ورود جداگانه بررسی می‌شود.';
    push('حمایت و مقاومت',current,'حمایت ۴ساعته/روزانه حداکثر ۳٪ پایین‌تر؛ هدف ساختاری پیش از مقاومت و فضای آزاد بیش از ۱٪',incomplete?'na':status(ok,targetBeforeResistance&&room>1&&supportDist>3),suggestion);
  }else push('حمایت و مقاومت',DR_NA,'حمایت ۴ساعته/روزانه نزدیک و مقاومت ساختاری معتبر','na','داده معتبر ۱ساعته در این نوبت آماده نیست؛ علت در جدول کیفیت تایم‌فریم‌ها ثبت شده است.');

  const tableRows=rows.map(r=>`<tr class="review-row ${r.state}">
    <td class="review-factor" data-label="شاخص">${escapeHTML(r.name)}</td>
    <td data-label="وضعیت فعلی"><div class="review-current">${escapeHTML(r.current)}</div><span class="review-state ${r.state}">${stateLabel(r.state)}</span></td>
    <td class="review-ideal" data-label="وضعیت مطلوب">${escapeHTML(r.ideal)}</td>
    <td class="review-advice" data-label="جمع‌بندی و پیشنهاد">${escapeHTML(r.summary)}</td>
  </tr>`).join('');
  const good=rows.filter(r=>r.state==='good').length;
  const wait=rows.filter(r=>r.state==='wait').length;
  const bad=rows.filter(r=>r.state==='bad').length;
  const na=rows.filter(r=>r.state==='na').length;
  const overall=bad?'یک یا چند شاخص با معیارهای ترجیحی این جدول هم‌خوان نیست':na?'یک یا چند شاخص در این نوبت قابل ارزیابی نیست؛ دلیل را در ردیف مربوط و گزارش کیفیت ببینید':wait?'نیازمند صبر و بررسی دوباره':'هر ۶ شاخص با معیارهای این جدول هم‌خوان است؛ مجوز ورود جداگانه بررسی می‌شود';
  return `<section class="six-review" aria-label="جدول شش شاخص بررسی رمزارز">
    <div class="six-review-head"><div><div class="six-review-title">🔎 بررسی سریع ۶ شاخص برای معامله لانگ</div><div class="six-review-sub">مقادیر بر اساس آخرین کندل بسته و داده بازار دریافت‌شده محاسبه می‌شوند.</div></div><div class="six-review-counts"><span class="good">مطلوب ${good}</span><span class="wait">صبر ${wait}</span><span class="bad">نامطلوب ${bad}</span><span class="na">نامشخص ${na}</span></div></div>
    <div class="six-review-wrap"><table class="six-review-table"><thead><tr><th>شاخص</th><th>وضعیت فعلی رمزارز</th><th>وضعیت مطلوب</th><th>جمع‌بندی و پیشنهاد</th></tr></thead><tbody>${tableRows}</tbody></table></div>
    <div class="six-review-footer"><b>جمع‌بندی:</b> ${escapeHTML(overall)}<span> این جدول وضعیت عمومی را توضیح می‌دهد؛ کشف استراتژی، طبقه‌بندی «نزدیک ورود» و مجوز نهایی جداگانه محاسبه می‌شوند.</span></div>
  </section>`;
}
function computeDecision(coin,analysis){
  const f=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):null;
  const h1=analysis?.tfMap?.['1h'],h4=analysis?.tfMap?.['4h'],risk=analysis?.risk,mtf=analysis?.mtf;
  const v1=!!h1&&isTimeframeValid(h1,'1h'),v4=!!h4&&isTimeframeValid(h4,'4h');
  const m1=v1?h1.metrics:null,m4=v4?h4.metrics:null;
  let hist=null,histPrev=null;
  if(v1){try{const mm=macdSeries(h1.candles.map(c=>c.c));hist=mm.hist.at(-1);histPrev=mm.hist.at(-2)}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}}
  const rows=[];
  const add=(name,need,val,ok,hard=true)=>rows.push({name,need,val:val??DR_NA,ok:val==null?null:ok,hard});
  add('روند ۴ساعته','امتیاز ≥ '+RULES.trend,v4?f(h4.trendScore,0):null,v4&&h4.trendScore>=RULES.trend,true);
  add('روند ۱ساعته','امتیاز ≥ '+RULES.trend,v1?f(h1.trendScore,0):null,v1&&h1.trendScore>=RULES.trend,true);
  add('EMA 9 و 20 (۱ساعته)','EMA9 بالاتر از EMA20',m1?`EMA9=${f(m1.ema9,m1.ema9<1?6:4)} / EMA20=${f(m1.ema20,m1.ema20<1?6:4)}`:null,m1&&m1.ema9>m1.ema20);
  add('RSI یک‌ساعته',`${RULES.rsiMin} تا ${RULES.rsiMax}`,m1?f(m1.rsi):null,m1&&m1.rsi>=RULES.rsiMin&&m1.rsi<=RULES.rsiMax);
  add('ADX و جهت DI چهار‌ساعته',`ADX ≥ ${RULES.adxMin} و +DI بالاتر از −DI؛ ${RULES.adxMin} تا ${RULES.adxPreferredMax} ترجیحی، بدون سقف سخت`,m4?`ADX=${f(m4.adx)} / +DI=${f(m4.plusDI)} / −DI=${f(m4.minusDI)}`:null,m4&&m4.adx>=RULES.adxMin&&m4.plusDI>m4.minusDI);
  const macdOk=m1&&m1.macd>m1.signal&&Number.isFinite(hist)&&hist>0&&Number.isFinite(histPrev)&&hist>histPrev;
  add('MACD یک‌ساعته','مثبت و رو به تقویت',m1&&Number.isFinite(hist)&&Number.isFinite(histPrev)?`هیستوگرام ${f(hist,6)} (قبلی ${f(histPrev,6)})`:null,macdOk,false);
  add('قیمت و ابر ایچیموکو (۱ساعته)','قیمت بالای ابر',m1&&Number.isFinite(m1.cloudTop)?`قیمت ${formatPrice(m1.lastClose)} / سقف ابر ${formatPrice(m1.cloudTop)}`:null,m1&&Number.isFinite(m1.cloudTop)&&m1.lastClose>m1.cloudTop);
  const q1=h1?.candles?.length?computeDataQuality(h1.candles,'1h',Number.isFinite(h1.analysisAsOf)?h1.analysisAsOf:Date.now()).quality:null,q4=h4?.candles?.length?computeDataQuality(h4.candles,'4h',Number.isFinite(h4.analysisAsOf)?h4.analysisAsOf:Date.now()).quality:null;
  const qMin=(q1!=null&&q4!=null)?Math.min(q1,q4):null;
  const risks=[];
  const addR=(name,need,val,ok)=>risks.push({name,need,val:val??DR_NA,ok:val==null?null:ok,hard:true});
  addR('اسپرد',`حداکثر ${(prefs.maxSpread*100).toFixed(2)}٪`,risk&&risk.spread!=null?(risk.spread*100).toFixed(3)+'٪':(risk?'اسپرد از دفتر سفارش قابل محاسبه نیست':'محاسبه ریسک/اسپرد انجام نشده'),risk&&risk.spread!=null&&risk.spread<=prefs.maxSpread);
  const qText=`۱ساعته ${q1==null?'دریافت/اعتبارسنجی نشده':q1+'٪'}؛ ۴ساعته ${q4==null?'دریافت/اعتبارسنجی نشده':q4+'٪'}؛ حداقل کندل و پوشش: ${v1?'۱H معتبر':'۱H نامعتبر'} / ${v4?'۴H معتبر':'۴H نامعتبر'}`;
  addR('اعتبار داده اجباری',`هر دو تایم‌فریم ۱H و ۴H معتبر و کیفیت ≥ ${prefs.minQuality}٪`,qText,v1&&v4&&qMin!=null&&qMin>=prefs.minQuality);
  const rrText=!risk?riskCalculationUnavailableReason(coin,analysis):Number.isFinite(risk.rrNet)?f(risk.rrNet,2):(risk.rrUnavailableReason||'هدف سود خالص معتبر قابل تعیین نیست');
  addR('نسبت سود به زیان خالص',`حداقل ${prefs.minRR}`,rrText,!!risk&&Number.isFinite(risk.rrNet)&&risk.rrNet>=prefs.minRR-1e-6);
  addR('حجم ۲۴ساعته',`حداقل ${prefs.minVolume.toLocaleString('en-US')} USDT`,Number.isFinite(coin.volume)?Math.round(coin.volume).toLocaleString('en-US')+' USDT':'حجم ۲۴ساعته از بازار دریافت نشده',Number.isFinite(coin.volume)&&coin.volume>=prefs.minVolume);
  const entry=risk?.entry??(coin.bestAsk>0?coin.bestAsk:coin.price);
  const support=risk?.support??null;
  const resistance=risk?.ceiling??null;
  const supportDistance=support>0&&entry>0?(entry-support)/entry*100:null;
  const resistanceRoom=Number.isFinite(resistance)&&resistance>0&&entry>0?(resistance-entry)/entry*100:null;
  const supportReady=Number.isFinite(supportDistance)&&supportDistance>=0&&supportDistance<=3;
  const resistanceClear=Number.isFinite(resistanceRoom)&&resistanceRoom>1.0&&risk&&Number.isFinite(risk.takeProfit)&&risk.takeProfit>entry&&resistance>risk.takeProfit;
  addR('حمایت ساختاری','حمایت معتبر حداکثر ۳٪ پایین‌تر از قیمت ورود',supportDistance==null?'حمایت ساختاری معتبر در دسترس نیست':`فاصله حمایت ${supportDistance.toFixed(2)}٪`,supportReady);
  const resistanceText=resistanceRoom==null?(risk?.rrUnavailableReason||'مقاومت بالاسر معتبر قابل شناسایی نیست'):`فاصله مقاومت ${resistanceRoom.toFixed(2)}٪${Number.isFinite(risk?.takeProfit)?'؛ هدف '+formatPrice(risk.takeProfit):'؛ هدف سود معتبر تعیین نشده'}`;
  addR('فضای سود تا مقاومت','مقاومت بیش از ۱٪ بالاتر از ورود و هدف معتبر پیش از مقاومت',resistanceText,resistanceClear);
  const momentumReady=!!macdOk;
  const spreadReady=!!risk&&risk.spread!=null&&risk.spread<=prefs.maxSpread;
  const rrReady=!!risk&&Number.isFinite(risk.rrNet)&&risk.rrNet>=prefs.minRR;
  const entryQuality=Math.round((supportReady?25:0)+(resistanceClear?30:0)+(momentumReady?25:0)+(spreadReady&&rrReady?20:0));

  const hot=[];
  if(m1&&m1.rsi>75)hot.push(`RSI یک‌ساعته ${f(m1.rsi)} بالاتر از ۷۵`);
  if(v1){const c=h1.candles.at(-1);if(m1.atr>0&&(c.h-c.l)>3*m1.atr)hot.push('جهش شدید آخرین کندل ۱ساعته (دامنه بیش از ۳ برابر ATR)')}
  if(risk&&(risk.entry-risk.stopLoss)/risk.entry>0.08)hot.push(`فاصله حد ضرر ${(((risk.entry-risk.stopLoss)/risk.entry)*100).toFixed(1)}٪ بیش از ۸٪`);
  const all=[...rows,...risks];
  const hardFail=all.filter(r=>r.hard&&r.ok!==true);
  const softFail=all.filter(r=>!r.hard&&r.ok!==true);
  const extra=(mtf?.blockReasons||[]).filter(Boolean);
  let cls,title,why,category;
  if(!v1||!v4){cls='no';category='data';title='داده اجباری نامعتبر یا دریافت‌نشده';why=`اعتبار داده اجباری: ${!v1?'۱ساعته نامعتبر/دریافت‌نشده':''}${!v1&&!v4?' و ':''}${!v4?'۴ساعته نامعتبر/دریافت‌نشده':''}. جزئیات علت در جدول کیفیت تایم‌فریم‌ها آمده است.`}
  else if(hot.length){cls='hot';category='risk';title='بیش‌ازحد پرریسک';why=hot.join('؛ ')}
  else if(risk&&!Number.isFinite(risk.rrNet)){cls='no';category='risk_reward';title='فضای سود کافی نیست؛ هدف معتبر تعیین نشده';why=risk.rrUnavailableReason||'مقاومت بالاسر یا بازده خالص قابل محاسبه نیست؛ ورود مسدود است.'}
  else if(hardFail.length){cls='no';category=hardFail.some(r=>/روند|EMA|RSI|ADX|DI|ایچیموکو/.test(r.name))?'trend_momentum':hardFail.some(r=>/فضای سود|نسبت سود|مقاومت|حمایت/.test(r.name))?'risk_reward':'other';title=category==='trend_momentum'?'شرایط روند/مومنتوم تأیید نشده':category==='risk_reward'?'ریسک به بازده یا ساختار قیمت نامناسب است':'عدم ورود؛ یکی از شروط سخت برقرار نیست';why=hardFail.map(r=>`${r.name}: ${r.val}؛ شرط لازم: ${r.need}`).join(' | ')}
  else if(softFail.length){cls='wait';category='confirmation';title='در انتظار تأیید';why=softFail.map(r=>`${r.name}: اکنون ${r.val}؛ لازم است ${r.need}`).join(' | ')}
  else if(extra.length){cls='no';category='other';title='عدم ورود';why=extra.join('؛ ')}
  else{cls='good';category='eligible';title='معیارهای پایهٔ روند برقرارند';why='همه شروط جدول بالا برقرارند: '+all.map(r=>`${r.name} (${r.val})`).join('، ')}
  return{rows,risks,cls,title,why,category,entryQuality,supportDistance,resistanceRoom};
}
function buildDataQualityAudit(analysis){
  const tfMap=analysis?.tfMap||{};
  const specs=[['1h','۱ ساعته',true],['4h','۴ ساعته',true],['1d','روزانه',false],['15m','۱۵ دقیقه',false],['5m','۵ دقیقه',false]];
  const rows=specs.map(([key,label,required])=>{
    const snap=timeframeQualitySnapshot(tfMap,key,required);
    let statusText,statusClass;
    if(snap.status==='valid'){statusText='معتبر';statusClass='ok';}
    else if(snap.status==='not_requested'){statusText=required?'دریافت نشده':'در این مرحله درخواست نشده؛ غیرالزامی';statusClass='na';}
    else if(snap.status==='not_loaded'){statusText='داده اجباری دریافت نشده';statusClass='bad';}
    else if(snap.status==='network_error'||snap.status==='stale'){statusText='خطای دریافت / داده کهنه';statusClass='bad';}
    else {statusText='داده دریافت شده، اما معیار کیفیت را نگذرانده';statusClass='bad';}
    const detail=snap.status==='not_requested'||snap.status==='not_loaded'
      ? (required?'داده پایه هنوز در دسترس نیست.':'در اسکن پایه اجباری نیست؛ هنگام نیاز یا بازکردن جزئیات دریافت می‌شود.')
      : `${snap.bars}/${snap.minBars} کندل؛ پوشش ${snap.coveragePercent}٪؛ شکاف کل ${snap.gaps??0}؛ بزرگ‌ترین شکاف ${snap.maxGap??0} کندل؛ فاصله نامنظم ${snap.misaligned??0}؛ سن آخرین کندل ${Number.isFinite(snap.ageSec)?Math.round(snap.ageSec/60)+' دقیقه':'—'}؛ تازگی مجاز ${Math.round(snap.freshnessLimitSec/60)} دقیقه${snap.quality!=null?'؛ امتیاز کیفیت '+snap.quality+'٪':''}`;
    const reason=snap.error?`<div class="dq-reason">${escapeHTML(snap.error)}</div>`:'';
    return `<tr><td data-label="تایم‌فریم"><b>${label}</b>${required?' <small>(اجباری)</small>':' <small>(اختیاری)</small>'}</td><td data-label="وضعیت"><span class="${statusClass==='ok'?'ok':statusClass==='bad'?'bad':'na'}">${statusText}</span></td><td data-label="جزئیات">${escapeHTML(detail)}${reason}</td><td data-label="منبع">${escapeHTML(snap.source||'—')}</td></tr>`;
  }).join('');
  return `<div class="dq-audit"><div class="dr-note">اعتبار داده اجباری فقط بر اساس ۱H و ۴H تعیین می‌شود. نبود داده ۱D، ۱۵m یا ۵m در اسکن پایه به‌تنهایی به معنی «داده ناکافی» نیست؛ این تایم‌فریم‌ها بسته به مرحله تحلیل دریافت می‌شوند.</div><div class="dr-wrap"><table><thead><tr><th>تایم‌فریم</th><th>وضعیت</th><th>جزئیات کیفیت</th><th>منبع</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function levelPrice(value){
  if(!Number.isFinite(value)||value<=0)return '';
  // Numeric, ungrouped USDT text. Avoid exponent notation for very small quotes.
  const s=String(Number(value.toPrecision(12)));
  if(s.includes('e+'))return value.toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:0});
  return s.replace(/^(\d)(?:\.(\d+))?e-(\d+)$/,(_,first,rest,exp)=>'0.'+'0'.repeat(Number(exp)-1)+first+(rest||''));
}
function levelCard(kind,label,shortLabel,value,suffix=''){
  const price=levelPrice(value);
  return `<div class="trade-level level-${kind}"><span>${label}</span>${price?`<bdi dir="ltr">${price}</bdi>${suffix}`:'قابل تعیین نیست'}
    <button type="button" class="level-copy" data-level-price="${price}" aria-label="کپی ${shortLabel}" ${price?'':'disabled'}>کپی ${shortLabel}</button></div>`;
}
async function copyLevelText(text){
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return true;}}catch{/* Older WebViews may only support selection-based copy. */}
  const field=document.createElement('textarea'),previous=document.activeElement;
  field.value=text;field.readOnly=true;field.style.cssText='position:fixed;top:0;left:0;opacity:0;font-size:16px';
  try{
    document.body.append(field);field.focus();field.select();field.setSelectionRange(0,text.length);
    return document.execCommand('copy')===true;
  }catch{return false;}
  finally{field.remove();previous?.focus?.({preventScroll:true});}
}
async function copyReportLevel(event){
  const button=event.target.closest('button.level-copy');if(!button||button.disabled)return;
  // Read all values from this render, not from a subsequently refreshed analysis.
  const group=button.hasAttribute('data-level-all');
  const values=group?[...button.closest('.dr').querySelectorAll('[data-level-price]')].map(b=>b.dataset.levelPrice):[button.dataset.levelPrice];
  if(values.length!==(group?3:1)||!values.every(v=>/^\d+(?:\.\d+)?$/.test(v)&&Number(v)>0))return;
  const text=group?`${button.dataset.levelAll}/USDT\nورود پیشنهادی: ${values[0]}\nحد ضرر: ${values[1]}\nهدف: ${values[2]}`:values[0];
  const copied=await copyLevelText(text);
  uiToast(copied?(group?'هر سه قیمت کپی شد.':`قیمت ${text} کپی شد.`):'کپی خودکار انجام نشد. عدد را انتخاب و دستی کپی کنید.');
}
function buildDecisionReport(coin,analysis){
  const f=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):null;
  const risk=analysis?.risk,mtf=analysis?.mtf;
  const {rows,risks,cls,title,why,entryQuality,supportDistance,resistanceRoom}=computeDecision(coin,analysis);
  const icon=r=>r.ok===true?'<span class="ok">✓ برقرار</span>':r.ok===false?'<span class="bad">✗ برقرار نیست</span>':'<span class="na">— '+DR_NA+'</span>';
  const tbl=list=>`<div class="dr-wrap"><table><thead><tr><th>شاخص</th><th>شرط مطلوب</th><th>مقدار فعلی</th><th>وضعیت</th></tr></thead><tbody>${list.map(r=>`<tr><td data-label="شاخص">${escapeHTML(r.name)}</td><td data-label="شرط مطلوب">${escapeHTML(r.need)}</td><td data-label="مقدار فعلی" dir="ltr" style="text-align:right">${escapeHTML(String(r.val))}</td><td data-label="وضعیت">${icon(r)}</td></tr>`).join('')}</tbody></table></div>`;
  let levels;
  if(risk){
    const res=risk.ceiling;
    const pct=(a,b)=>a>0&&b>0?((a-b)/b*100).toFixed(2)+'٪':'—';
    const target=risk.takeProfit>risk.entry&&(!Number.isFinite(res)||risk.takeProfit<res)?risk.takeProfit:null;
    const complete=[risk.entry,risk.stopLoss,target].every(levelPrice);
    levels=`<div class="dr-levels">
      ${levelCard('entry','قیمت ورود پیشنهادی (Ask)','ورود',risk.entry)}
      ${levelCard('stop','حد ضرر','حد ضرر',risk.stopLoss,risk.entry>0?` (${pct(risk.stopLoss,risk.entry)})`:'')}
      <div><span>حمایت ساختاری (${escapeHTML(risk.supportSource||'منبع نامشخص')})</span>${Number.isFinite(risk.support)?formatPrice(risk.support)+` · ${risk.supportTouches||0} پیوت · قدرت ${risk.supportStrength||0}${risk.supportConfluence?' · هم‌پوشانی ۴ساعته/روزانه':''}`:'حمایت معتبر یافت نشد'}</div>
      ${levelCard('target','هدف فروش ساختاری (پیش از مقاومت)','هدف',target,risk.entry>0?` (+${pct(target,risk.entry)})`:'')}
      <div><span>مقاومت ساختاری (${escapeHTML(risk.resistanceSource||'منبع نامشخص')})</span>${res?formatPrice(res)+' ('+pct(res,risk.entry)+') · '+(risk.resistanceTouches||0)+' پیوت · قدرت '+(risk.resistanceStrength||0)+(risk.resistanceConfluence?' · هم‌پوشانی ۴ساعته/روزانه':''):'مقاومت معتبر یافت نشد'}</div>
      <div><span>R/R خالص بر مبنای هدف ساختاری</span>${Number.isFinite(risk.structuralRRNet)?risk.structuralRRNet.toFixed(2):'قابل محاسبه نیست'}</div>
      <div><span>مقدار ریسک (خالص)</span>${risk.riskAmount?risk.riskAmount.toFixed(2)+' USDT ('+(risk.riskPct*100).toFixed(2)+'٪ سرمایه)':DR_NA}</div>
    </div>
    <button class="level-copy" type="button" data-level-all="${escapeHTML(coin.symbol)}" ${complete?'':'disabled'}>کپی هر سه قیمت</button>
    <div class="dr-note">${complete?'قیمت‌ها بر حسب USDT هستند. کپی به معنی تأیید ورود نیست.':'برای کپی هر سه قیمت، ورود، حد ضرر و هدف باید مشخص باشند.'} ماندن نماد در فیلتر، اعتبار فرصت را تضمین نمی‌کند. شرایط با داده‌های تازه دوباره بررسی می‌شود.</div>`;
  }else levels=`<div class="dr-note">قیمت ورود، حد ضرر، هدف و مقدار ریسک محاسبه نشده است: ${escapeHTML(riskCalculationUnavailableReason(coin,analysis))}</div>`;
  const score=Number.isFinite(mtf?.trendScore)?mtf.trendScore:null;
  const sixPointReview=buildSixPointReview(coin,analysis);
  return `<section class="dr" aria-label="گزارش نهایی تصمیم معاملاتی">
    ${sixPointReview}
    <div class="dr-head"><div><div class="dr-title">گزارش نهایی تصمیم معاملاتی — ${escapeHTML(coin.symbol)}/USDT</div>
    <div class="dr-note">امتیاز همگرایی چندتایم‌فریمی؛ احتمال برد نیست و سیگنال خرید قطعی محسوب نمی‌شود.</div></div>
    <div class="dr-score">${score!=null?score:'—'}<small> / 100</small></div></div>
    <h4>۱. وضعیت روند و اندیکاتورها (۴ساعته و ۱ساعته)</h4>${tbl(rows)}
    <h4>۲. کنترل ریسک و نقدشوندگی بازار</h4>${tbl(risks)}
    <h4>۳. کیفیت و کفایت داده در هر تایم‌فریم</h4>${buildDataQualityAudit(analysis)}
    <h4>۴. کیفیت مستقل نقطه ورود</h4>
    <div class="dr-note">کیفیت ورود: <b>${entryQuality} از ۱۰۰</b> | فاصله حمایت: ${Number.isFinite(supportDistance)?supportDistance.toFixed(2)+'٪':'نامشخص'} | فضای تا مقاومت: ${Number.isFinite(resistanceRoom)?resistanceRoom.toFixed(2)+'٪':'نامشخص'} — این امتیاز مستقل از امتیاز روند است و شروط حیاتی را دور نمی‌زند.</div>
    <h4>۵. نتیجهٔ ارزیابی پایه</h4>
    <div class="dr-final ${cls}"><b>ارزیابی پایهٔ روند و ریسک (مستقل از مجوز نهایی): ${title}</b><br>${escapeHTML(why)}</div>
    <div class="dr-note" style="margin-top:6px">معیارهای مدل روند (نه شرط مشترک همهٔ استراتژی‌ها): روند ۴ساعته و ۱ساعته ≥ ${RULES.trend}، EMA9 بالای EMA20، RSI یک‌ساعته بین ${RULES.rsiMin} تا ${RULES.rsiMax}، ADX چهارساعته حداقل ${RULES.adxMin} و +DI بالاتر از −DI (بدون سقف سخت)، MACD مثبت و رو به تقویت (تأییدی)، قیمت بالای ابر، اسپرد ≤ ${(prefs.maxSpread*100).toFixed(2)}٪، کیفیت داده ≥ ${prefs.minQuality}٪، حمایت/مقاومت ساختاری ۴ساعته یا روزانه و R/R خالص واقعی ≥ ${prefs.minRR}. هدف سود از مقاومت ساختاری نزدیک و با حاشیه احتیاط تعیین می‌شود؛ در نبود فضای کافی، نسبت سود به زیان رد خواهد شد. RSI بالای ۷۵، کندل جهشی یا حد ضرر دورتر از ۸٪ همچنان پرریسک محسوب می‌شود.</div>
    <h4>۶. سطوح پیشنهادی معامله</h4>${levels}
    <div class="dr-note" style="margin-top:8px">⚠ این آستانه‌ها پیشنهادی‌اند و هنوز با آمار واقعی آزموده نشده‌اند. تایم‌فریم ۵ دقیقه‌ای به‌تنهایی مجوز ورود نمی‌دهد. توصیه مالی نیست.</div>
  </section>`;
}

function openDetailModal(coin){
  const analysis=analysisCache.get(coin.id);
  const mtf=analysis?.mtf;
  const risk=analysis?.risk;
  // Do not promote a trend label or an unconfirmed technical trigger to an entry.
  const current=analysis&&publishOpportunity(coin,analysis);
  const presentation=entryPresentation(current);
  const signalReason=presentation.reasons.join('؛ ');
  if($('historicalBacktestResults')?.dataset.coin!==String(coin.id)){
    for(const id of ['historicalBacktestResults','indicatorParityResults']){const out=$(id);if(out){out.dataset.coin=String(coin.id);out.textContent='';}}
    testGeneration++;$('runBacktestBtn').disabled=false;$('indicatorParityBtn').disabled=false;
  }
  if(modalCurrentCoin?.id!==coin.id){modalCurrentTf=null;chartGeneration++;}
  modalCurrentCoin = coin;
  live.bookSym=coin.nobitexSymbol; wsSync();

  modalTitle.textContent=`${coin.symbol} / USDT`;
  modalSub.textContent=`${coin.name} • ${coin.rankSource||'حجم تتری'} • ${mtf?.alignment||'در حال تحلیل'} • Snapshot: ${analysis?.snapshotId||'در دسترس نیست'}`;
  $('detailModal').dataset.snapshotId=analysis?.snapshotId||'';

  const tfKeys = Object.keys(TIMEFRAMES);
  tfSelectors.innerHTML = tfKeys.map(k=>{
    const tf=analysis?.tfMap?.[k];
    const disabled = !tf?.networkError&&!(tf?.candles?.length>=2);
    return `<button class="tf-sel-btn" data-tf="${k}" ${tf?.networkError?'data-failed title="اختلال نوبیتکس؛ بررسی منبع کمکی"':''} ${disabled?'disabled style="opacity:.4;cursor:not-allowed"':''}>${TIMEFRAMES[k].label}${tf?.networkError?' ⚠':disabled?' ✕':''}</button>`;
  }).join('');

  tfSelectors.querySelectorAll('button[data-tf]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      if(btn.disabled) return;
      tfSelectors.querySelectorAll('button').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      renderModalChart(coin, analysisCache.get(coin.id)||analysis, btn.dataset.tf);
    });
  });

  const ichiM = analysis?.tfMap?.['1h']?.metrics;
  const ichiScore = ichiM?.ichimokuScore;
  const ichiLabels = ichiM?.ichimokuLabels?.join(' • ') || '—';

  modalGrid.innerHTML=`
    <div class="item"><div class="label">قیمت نوبیتکس</div><div class="value" id="mPrice">$${formatPrice(coin.price)}</div></div>
    <div class="item"><div class="label">تغییر ۲۴ساعته</div><div class="value">${formatChange(coin.change24h)}</div></div>
    <div class="item"><div class="label">حجم ۲۴ساعته</div><div class="value">$${(coin.volume||0).toLocaleString('en-US',{maximumFractionDigits:0})}</div></div>
    <div class="item"><div class="label">Ask / Bid</div><div class="value"><span id="mAsk">$${formatPrice(coin.bestAsk)}</span> / <span id="mBid">$${formatPrice(coin.bestBid)}</span></div></div>
    <div class="item"><div class="label">اسپرد Snapshot</div><div class="value" id="mSpread">${Number.isFinite(risk?.spread)?(risk.spread*100).toFixed(3)+'%':'نامعتبر'}</div></div>
    <div class="item"><div class="label">جریان معاملات ۶۰ ثانیه اخیر</div><div class="value" id="mTradeFlow">در انتظار معاملات زنده</div></div>
    <div class="item"><div class="label">همگرایی MTF</div><div class="value"><span class="mtf-score ${scoreTone(mtf?.trendScore)}">${Number.isFinite(mtf?.trendScore)?mtf.trendScore:'—'}</span></div></div>
    <div class="item"><div class="label">کیفیت داده</div><div class="value">${mtf?.quality??0}%</div></div>
    <div class="item" style="grid-column:1/-1;display:flex;align-items:center;justify-content:center;"><button type="button" id="registerPurchasedTradeBtn" class="refresh-btn" style="padding:12px 18px;font-weight:800;">✓ خرید انجام شد؛ ثبت در دفتر معاملات</button></div>
    <div class="item"><div class="label">تایم‌فریم‌های اصلی معتبر</div><div class="value">${mtf?.decisionValidCount??0}/2</div></div>
    <div class="item"><div class="label">امتیاز Ichimoku (1H)</div><div class="value"><span class="ichi-score ${ichiTone(ichiScore)}">${Number.isFinite(ichiScore)?Math.round(ichiScore):'—'}</span></div></div>
    <div class="item" style="grid-column:span 3;"><div class="label">وضعیت Ichimoku</div><div class="value" style="direction:rtl;text-align:right;font-size:0.72rem;">${escapeHTML(ichiLabels)}</div></div>
  `;
  const purchaseBtn=$('registerPurchasedTradeBtn');
  if(purchaseBtn){purchaseBtn.disabled=!(analysis&&risk&&risk.entry>0&&risk.stopLoss>0&&risk.takeProfit>0);purchaseBtn.title=purchaseBtn.disabled?'سطوح تحلیلی معتبر هنوز آماده نیستند':'';purchaseBtn.onclick=()=>registerPurchasedTrade(coin,analysis);}
  $('runBacktestBtn').onclick=()=>runBacktestPair(coin,analysisCache.get(coin.id));
  $('indicatorParityBtn').onclick=()=>checkMarketIndicators(coin,analysisCache.get(coin.id));

  try{$('decisionReport').innerHTML=buildDecisionReport(coin,analysis)}catch(e){$('decisionReport').innerHTML='<div class="dr-note">گزارش نهایی: '+escapeHTML(e.message)+'</div>';eventLog('گزارش نهایی '+coin.symbol+': '+e.message)}
  const margin36=margins33(coin,current),now36=Date.now();
  const candles36=['5m','15m'].map(k=>{
    const f=analysis?.tfMap?.[k],b=f?.candles,t=b?.at(-1)?.t;
    if(!t)return k+': ناموجود';
    const ok=f.ready&&!f.networkError&&!f.validation?.invalid&&!f.validation?.duplicates;
    return k+' • بسته‌شدن '+new Date(t+TIMEFRAMES[k].seconds*1000).toLocaleString('fa-IR')+' • '+(!ok?'نیازمند بررسی':t===latestClosedCandleStart(k,now36,b)?'تازه':'ناهم‌زمان');
  });
  gateInfo.innerHTML=`<div class="dr-note">${candles36.join('<br>')}<br>اسپرد: ${margin36.spread==null?'—':((prefs.maxSpread-margin36.spread)*100).toFixed(3)+'٪'} • سود به زیان خالص: ${margin36.rr==null?'—':(margin36.rr+Number(prefs.minRR)).toFixed(2)}<br>ماشه فنی: ${current?.technicalTriggerReady?'تأیید':'تأیید نشده'} • مجوز: ${presentation.allowed?'تأیید':'صادر نشده'}</div>`+renderAllOpportunityReasons(current,presentation);

  // ✅ کارت فیبوناچی
  const fibData = analysis?.tfMap?.['1h']?.metrics?.fib;
  if(fibData && fibData.levels){
    fibCard.style.display='block';
    fibGrid.innerHTML = fibData.levels.map(lv=>{
      const isNearest = fibData.nearest && Math.abs(lv.p - fibData.nearest.p) < 0.001;
      return `<div class="fib-item ${isNearest?'nearest':''}">
        <div class="p">${lv.label}</div>
        <div class="v">$${formatPrice(lv.price)}</div>
      </div>`;
    }).join('');
  } else {
    fibCard.style.display='none';
  }

  if(risk){
    riskCard.style.display='block';
    const rrCls = risk.rrNet>=1.5?'var(--green)':(risk.rrNet>=1?'var(--yellow)':'var(--red)');
    riskGrid.innerHTML=`
      <div class="risk-item"><div class="k">ورود (Ask)</div><div class="v" style="color:var(--accent);">$${formatPrice(risk.entry)}</div></div>
      <div class="risk-item"><div class="k">حد ضرر</div><div class="v" style="color:var(--red2);">$${formatPrice(risk.stopLoss)}</div></div>
      <div class="risk-item"><div class="k">هدف ساختاری</div><div class="v" style="color:var(--green);">$${formatPrice(risk.takeProfit)}</div></div>
      <div class="risk-item"><div class="k">R/R ناخالص</div><div class="v">${risk.rrGross?risk.rrGross.toFixed(2):'—'}</div></div>
      <div class="risk-item"><div class="k">R/R خالص</div><div class="v" style="color:${rrCls};">${risk.rrNet?risk.rrNet.toFixed(2):'—'}</div></div>
      <div class="risk-item"><div class="k">ATR 14</div><div class="v">$${formatPrice(risk.atr)}</div></div>
      <div class="risk-item"><div class="k">کف ساختاری</div><div class="v">$${formatPrice(risk.structLow)}</div></div>
      <div class="risk-item"><div class="k">مقاومت / سقف محاسباتی</div><div class="v">$${formatPrice(risk.ceiling)}</div></div>
      <div class="risk-item"><div class="k">اسپرد Snapshot</div><div class="v">${Number.isFinite(risk.spread)?(risk.spread*100).toFixed(3)+'%':'—'}</div></div>
      <div class="risk-item"><div class="k">کارمزد کل</div><div class="v">${((risk.feeRate+(risk.sellFeeRate??risk.feeRate))*100).toFixed(2)}%</div></div>
      <div class="risk-item"><div class="k">لغزش کل</div><div class="v">${(risk.slippageRate*200).toFixed(2)}%</div></div>
      <div class="risk-item"><div class="k">اندازه موقعیت</div><div class="v">${risk.positionSize?risk.positionSize.toFixed(6):'—'}</div></div>
      <div class="risk-item"><div class="k">سرمایه فرضی</div><div class="v">$${risk.capital}</div></div>
      <div class="risk-item" style="grid-column:1/-1"><div class="k">شناسه Snapshot تحلیل</div><div class="v" style="font-size:.68rem;direction:ltr">${escapeHTML(analysis?.snapshotId||'—')}</div></div>
    `;
  } else {
    riskCard.style.display='none';
  }

  const parts=[];
  if(mtf){
    parts.push(`روند: ${mtf.label.label} (${mtf.trendScore}/100)`);
    parts.push(`شواهد برگشت صعودی: ${mtf.reversalScore}/100  •  نزولی: ${mtf.bearishReversalScore}/100`);
    parts.push(`چیدمان: ${mtf.alignment}  •  تایم‌فریم‌های اصلی معتبر: ${mtf.decisionValidCount??0}/2  •  کیفیت: ${mtf.quality}%`);
    parts.push(`دروازه‌ها: داده ${mtf.gates?.dataValid?'✓':'✗'}  •  رژیم ۴ساعته ${mtf.gates?.regimeOK?'✓':'✗'}`);
    parts.push(`ارزیابی مستقل روند (نه مجوز ورود): ${mtf.signal}`);
    if(current?.strategy)parts.push(`استراتژی: ${current.strategy} • ${current.setup||current.pipelineStageLabel||'در حال بررسی'}`);
  } else {
    parts.push('داده OHLCV هنوز کامل نشده است...');
  }
  analysisText.textContent=parts.join('\n');

  signalBadge.title=signalReason;
  signalBadge.innerHTML=entryStatusHTML(presentation,false);

  tfDetailHost.innerHTML=Object.keys(TIMEFRAMES)
    .map(k=>renderTimeframeDetail(k, analysis?.tfMap?.[k]))
    .join('');

  modalOverlay.classList.add('active');
  if(document.activeElement===document.body)modalClose.focus();

  setTimeout(()=>{
    if(!modalOverlay.classList.contains('active')||modalCurrentCoin?.id!==coin.id)return;
    const available=k=>analysis?.tfMap?.[k]?.networkError||analysis?.tfMap?.[k]?.candles?.length>=2;
    const firstReady = (modalCurrentTf&&available(modalCurrentTf))?modalCurrentTf:
      tfKeys.find(k=>available(k)&&!analysis.tfMap[k].networkError)||tfKeys.find(available);
    if(firstReady){
      const btn=tfSelectors.querySelector(`button[data-tf="${firstReady}"]`);
      if(btn){ btn.classList.add('active'); }
      renderModalChart(coin, analysis, firstReady);
    } else {
      renderModalChart(coin, analysis);
    }
  }, 50);
}

function closeModal(){
  modalOverlay.classList.remove('active');
  if(modalChartResizeObserver){ modalChartResizeObserver.disconnect(); modalChartResizeObserver=null; }
  if(modalChartInstance){ try{ modalChartInstance.remove(); }catch(e){eventLog('آزادسازی نمودار قبلی ناموفق بود: '+String(e?.message||e).slice(0,100),'info')} modalChartInstance=null; }
  modalChart.innerHTML='';if($('marketLayers')){$('marketLayers').innerHTML='';$('marketLayers').hidden=true;}
  live.bookSym=null; wsSync();
  chartGeneration++;activeChartKey=null;
  modalCurrentCoin=null; modalCurrentTf=null;
}

// =========================================================
// WEBSOCKET
// =========================================================
const live={ws:null,id:0,retry:0,timer:null,sub:new Set(),bookSym:null,ok:false,pending:new Map(),tradeTape:new Map(),candleBars:new Map(),lastCandleAt:0,lastTradeAt:0};
const WS_CHANNEL_BUDGET=440,WS_BASE_CANDLE_SYMBOLS=130,WS_CANDIDATE_SYMBOLS=55;let wsSyncTimer=null;
const TRAFFIC_MODES={full:'کامل (پیش‌فرض)',balanced:'متعادل (آزمایشی)',economy:'اقتصادی (آزمایشی)'};
const trafficPref=LS('nb7:traffic-mode');
let trafficMode=Object.hasOwn(TRAFFIC_MODES,trafficPref)?trafficPref:'full';
const traffic={startedAt:Date.now(),rx:0,tx:0,hiddenBytes:0,bySource:Object.create(null),minutes:new Map()};
function trafficSource(url){
  const value=String(url);
  if(/wallex/i.test(value))return 'Wallex';
  if(/ompfinex/i.test(value))return 'OMPFinex';
  if(/coingecko/i.test(value))return 'CoinGecko';
  if(/(?:nobitex|\/market\/)/i.test(value))return 'Nobitex REST';
  return 'Other REST';
}
const trafficEncoder=typeof TextEncoder==='function'?new TextEncoder():null;
function countTraffic(source,text,outgoing=false){
  if(!trafficEncoder)return;
  const size=trafficEncoder.encode(text).length,dir=outgoing?'tx':'rx';
  if(source==='Nobitex WS'&&!outgoing){const kind=/public:orderbook-/.test(text)?'book':/public:market-stats-/.test(text)?'stats':/candle|ohlc/i.test(text)?'candles':'other';care33.bytes[kind]=(care33.bytes[kind]||0)+size;}
  traffic[dir]+=size;(traffic.bySource[source]??={rx:0,tx:0})[dir]+=size;
  if(document.hidden)traffic.hiddenBytes+=size;
  const minute=Math.floor(Date.now()/60000);
  traffic.minutes.set(minute,(traffic.minutes.get(minute)||0)+size);
  for(const key of traffic.minutes.keys()){if(key>=minute-1500)break;traffic.minutes.delete(key);}
}
function trafficSummary(now=Date.now()){
  const minute=Math.floor(now/60000),day=new Date(now);day.setHours(0,0,0,0);
  let hourBytes=0,todayBytes=0;
  for(const [t,bytes] of traffic.minutes){if(t>minute-60)hourBytes+=bytes;if(t>=Math.floor(+day/60000))todayBytes+=bytes;}
  const age=now-traffic.startedAt;
  return {mode:trafficMode,startedAt:traffic.startedAt,rx:traffic.rx,tx:traffic.tx,hiddenBytes:traffic.hiddenBytes,hourBytes,todayBytes,channels:live.sub.size,bySource:traffic.bySource,projected30d:age>=3600000?(traffic.rx+traffic.tx)*2592000000/age:null};
}
function renderTraffic(){
  const node=$('trafficTotal');if(!node)return;
  const pretty=n=>(n/1e6).toLocaleString('fa-IR',{maximumFractionDigits:3});
  const x=trafficSummary();
  node.textContent=`این اجرا: دریافت ${pretty(x.rx)} و ارسال ${pretty(x.tx)} مگابایت؛ ساعت اخیر ${pretty(x.hourBytes)}، امروز در این اجرا ${pretty(x.todayBytes)}، هنگام پنهان بودن صفحه ${pretty(x.hiddenBytes)} مگابایت. اشتراک فعال: ${x.channels.toLocaleString('fa-IR')}.`;
  const sources=$('trafficSources');if(!sources)return;
  sources.textContent=[...Object.entries(x.bySource).map(([name,s])=>`${name}: ↓${pretty(s.rx)} ↑${pretty(s.tx)} MB`),`برآورد ۳۰ روزه با همین نرخ: ${x.projected30d===null?'پس از یک ساعت نمایش داده می‌شود':pretty(x.projected30d)+' مگابایت'}`].join(' · ');
}
function installTrafficControl(){
  const host=$('feedPanel');if(!host)return;
  const wrap=document.createElement('p');
  const label=document.createElement('label');label.textContent='حالت مصرف داده: ';
  const select=document.createElement('select');select.id='trafficMode';
  for(const [value,name] of Object.entries(TRAFFIC_MODES)){const opt=document.createElement('option');opt.value=value;opt.textContent=name;select.append(opt);}
  select.value=trafficMode;label.append(select);wrap.append(label);
  const total=document.createElement('span');total.id='trafficTotal';total.style.display='block';wrap.append(total);
  const sources=document.createElement('span');sources.id='trafficSources';sources.style.display='block';wrap.append(sources);
  const note=document.createElement('small');note.textContent='حالت‌های آزمایشی ممکن است تازگی قیمت یا زمان اعلان را تغییر دهند. شمارنده حجم متن پردازش‌شده را نشان می‌دهد، نه مصرف شبکهٔ گوشی (فشرده‌سازی، سربار، و برخی درخواست‌ها شمرده نمی‌شوند).';wrap.append(note);
  host.querySelector('summary')?.after(wrap);renderTraffic();setInterval(renderTraffic,5000);
  select.onchange=()=>{if(!Object.hasOwn(TRAFFIC_MODES,select.value))return;trafficMode=select.value;LS('nb7:traffic-mode',trafficMode);wsSync();monitorTick(true);};
}
function scheduleWsSync(){if(wsSyncTimer)return;wsSyncTimer=setTimeout(()=>{wsSyncTimer=null;wsSync()},1200);}
const dirty=new Set(); let liveTimer=null;
function markDirty(c){ dirty.add(c.id); if(!liveTimer) liveTimer=setTimeout(flushLive,800); }
function flushLive(){
  liveTimer=null;
  const flashes=[];
  for(const id of dirty){
    const c=coinById.get(id); if(!c) continue;
    const p=document.querySelector(`[data-p="${CSS.escape(id)}"]`);
    const row=p?.closest('tr[data-id]');
    // A direct quote patch invalidates the previous full-row HTML even if the price reverts.
    if(row)row._marketHTML=null;
    if(p){
      p.title=quoteTimeLabel(c.priceAt);p.classList.toggle('quote-old',Date.now()-(c.priceAt||0)>90000);
      const prev=num(p.dataset.v); p.dataset.v=c.price; p.textContent='$'+formatPrice(c.price);
      if(c.price!==prev){ p.classList.remove('fu','fd'); flashes.push([p,c.price>prev?'fu':'fd']); }
    }
    const ch=row?.querySelector('[data-c]');
    if(ch){ ch.className='change '+changeClass(c.change24h); ch.textContent=formatChange(c.change24h); }
    const rec=analysisCache.get(c.id);
    if(rec){
      publishOpportunity(c,rec,true); // Rebuild risk, targets and entry state from this fresh quote snapshot.
      if(row){
        row.dataset.snapshotId=rec.snapshotId||'';row.title='Snapshot: '+(rec.snapshotId||'—');
        const values={entry:rec.risk?.entry,stopLoss:rec.risk?.stopLoss,target:rec.risk?.takeProfit,ceiling:rec.risk?.ceiling,spread:rec.risk?.spread,rrNet:rec.risk?.rrNet,snapshotId:rec.snapshotId};
        for(const [key,value] of Object.entries(values)){const cell=row.querySelector(`[data-risk-value="${key}"]`);if(!cell)continue;cell.textContent=key==='snapshotId'?String(value||'—').slice(0,10):Number.isFinite(value)?(key==='rrNet'?value.toFixed(2):key==='spread'?(value*100).toFixed(3)+'٪':formatPrice(value)):'—';if(key==='snapshotId')cell.title=String(value||'');}
        const rrCell=row.querySelector('[data-risk-value="rrNet"]');if(rrCell){rrCell.className='risk-badge '+(Number.isFinite(values.rrNet)?(values.rrNet>=1.5?'ok':values.rrNet>=1?'warn':'bad'):'');}
        const state=row.querySelector('[data-risk-value="state"]');
        const view=entryPresentation(opportunityState.get(c.id));
        if(state)state.innerHTML=entryStatusHTML(view);
        row.classList.toggle('highlight-row',view.allowed);
      }
    }
    if(modalCurrentCoin && modalCurrentCoin.id===id){
      const set=(i,v)=>{ const e=$(i); if(e) e.textContent='$'+formatPrice(v); };
      set('mPrice',c.price);set('mBid',c.bestBid);set('mAsk',c.bestAsk);
      const flow=$('mTradeFlow');if(flow)flow.textContent=tradeFlowLabel(c.nobitexSymbol);
      const r=rec?.risk,sp=$('mSpread');if(sp)sp.textContent=Number.isFinite(r?.spread)?(r.spread*100).toFixed(3)+'%':'نامعتبر';
      if(rec)refreshOpenModal(false);
    }
  }
  // Restart all changed-price animations with a single layout read per batch.
  if(flashes.length){void tableBody.offsetWidth;for(const [cell,cls] of flashes)cell.classList.add(cls);}
  dirty.clear();
}
function bookPrice(x){ return num(Array.isArray(x)?x[0]:(x?.price??x?.p)); }
function candleResolution(tf){return ({'5m':'5','15m':'15','1h':'60','4h':'240'})[tf]||null;}
function tradeFlowLabel(symbol){
  const rows=(live.tradeTape.get(symbol)||[]).filter(x=>Date.now()-x.time<=60000);
  if(!rows.length)return 'داده کافی نیست';
  let buy=0,sell=0;for(const x of rows){if(x.type==='buy')buy+=x.volume;else if(x.type==='sell')sell+=x.volume;}
  const total=buy+sell;if(!total)return 'حجم صفر';
  return `خرید ${(buy/total*100).toFixed(0)}٪ • فروش ${(sell/total*100).toFixed(0)}٪ • ${rows.length} معامله`;
}
async function ingestLiveCandle(symbol,tfKey,data){
  const tf=TIMEFRAMES[tfKey];if(!tf||!data||!['t','o','h','l','c','v'].every(k=>data[k]!==undefined))return;
  let stamp=num(data.t,NaN);if(stamp>1e12)stamp=Math.floor(stamp/1000);
  const normalized=normalizeNobitex({s:'ok',t:[stamp],o:[data.o],h:[data.h],l:[data.l],c:[data.c],v:[data.v]},tfKey);
  if(!normalized.length)return;
  const bar=normalized[0],key=symbol+'|'+tfKey;
  try{
    if(frameTasks.has(key))await frameTasks.get(key);
    const rec=await dbGet('candles',key);let bars=validateCachedCandles(rec?.candles||[],tfKey);
    if(frameTasks.has(key)||bar.t<(bars.at(-1)?.t||0))return;
    live.lastCandleAt=Date.now();
    // Never let one streaming candle suppress a full REST bootstrap or clear retry state.
    if(bars.length<80||rec?.networkError||rec?.validation?.invalid)return;
    const previous=live.candleBars.get(key)??bars.at(-1)?.t,changed=previous!==undefined&&previous<bar.t;
    if(previous>bar.t)return;
    live.candleBars.set(key,bar.t);const map=new Map(bars.map(x=>[x.t,x]));map.set(bar.t,bar);
    bars=[...map.values()].sort((a,b)=>a.t-b.t).slice(-600);
    await dbPut('candles',{...rec,candles:bars,streamAt:Date.now()});
    // Recompute the cached coin from the new series when a new bar opens; trigger checks
    // therefore continue to use only candles that have fully closed.
    const coin=coinBySym.get(symbol),current=coin&&analysisCache.get(coin.id);
    if(changed&&coin&&current){
      const item=analyzeTimeframe(bars,tfKey,'Nobitex WebSocket');
      if(item?.ready){
        Object.assign(item,{source:'Nobitex WebSocket',fetchedAt:rec.fetchedAt,stale:false,networkError:null,error:null,validation:{invalid:0,duplicates:0},dataQualityDetail:item.dataQualityDetail||computeDataQuality(item.candles||[],tfKey)});
        const updated=finalizeRecord(coin,{...current,tfMap:{...(current.tfMap||{}),[tfKey]:item},updatedAt:Date.now()});
        analysisCache.set(coin.id,updated);publishOpportunity(coin,updated,true);recordDiagnosticSnapshot(coin,updated);
        if(modalCurrentCoin?.id===coin.id){modalRefreshAt=0;refreshOpenModal(false);}
        scheduleWsSync();scheduleRender();
      }
    }
  }catch(e){eventLog('ذخیره یا تحلیل کندل زنده '+symbol+' '+tfKey+': '+e.message)}
}
function handlePush(channel,data){
  if(typeof data==='string'){try{data=JSON.parse(data)}catch{return}}
  const singleMarket=channel.match(/^public:market-stats-([A-Z0-9][A-Z0-9_]{0,23})USDT$/);
  if(singleMarket){
    const base=singleMarket[1],c=coinBySym.get(base+'USDT');
    if(!c||!data||typeof data!=='object')return;
    if(!diag.ws.startsWith('✓ آمار زنده بازار تتری')){diag.ws='✓ آمار زنده بازار تتری';renderDiag();}
    if(data.isClosed===true){c.marketClosed=true;c.quoteAt=0;markDirty(c);return;}
    let st;try{st=statsMap({[base+'-usdt']:data},Date.now()).get(base);}catch{return;}
    c.marketClosed=false;applyMarketTick(c,st);return;
  }
  if(channel==='public:market-stats-all'){
    const raw=data?.stats||data?.marketStats||data;if(!raw||typeof raw!=='object')return;
    let stats;try{stats=statsMap(raw,Date.now());latestMarketStats=stats}catch{return}
    live.lastDataAt=Date.now();marketHealthy=true;diag.ws='✓ آمار زنده بازار';
    if(!allCoins.length){setUniverse(augmentUniverseWithWatchlist(buildUniverse(null,stats),stats));countBadge.textContent=`${allCoins.length} بازار تتری؛ WS`;loadingState.style.display='none';tableContainer.style.display='block';startAnalysis();scheduleRender()}
    for(const st of stats.values()){const c=coinBySym.get(st.symbol);if(!c)continue;c.marketClosed=false;applyMarketTick(c,st);}
    for(const [key,v] of Object.entries(raw)){if(!v?.isClosed)continue;const symbol=key.toUpperCase().replace(/[-_\/]USDT$/,'USDT'),c=coinBySym.get(symbol);if(c){c.marketClosed=true;c.quoteAt=0}}
    renderDiag();return;
  }
  if(channel.startsWith('public:orderbook-')){
    const c=coinBySym.get(channel.slice('public:orderbook-'.length));if(!c)return;
    const asksRaw=Array.isArray(data?.asks)?data.asks:[],bidsRaw=Array.isArray(data?.bids)?data.bids:[];
    const priceOf=x=>bookPrice(x),amountOf=x=>num(Array.isArray(x)?x[1]:(x?.amount??x?.volume??x?.quantity??x?.q),NaN);
    const asks=asksRaw.map(priceOf).filter(p=>p>0),bids=bidsRaw.map(priceOf).filter(p=>p>0);
    if(asks.length&&bids.length){
      c.bestAsk=Math.min(...asks);c.bestBid=Math.max(...bids);c.quoteAt=Date.now();
      const depth=(rows)=>rows.slice(0,10).reduce((sum,row)=>{const p=priceOf(row),q=amountOf(row);return sum+(p>0&&Number.isFinite(q)&&q>0?p*q:0)},0);
      const bidDepthQuote=depth(bidsRaw),askDepthQuote=depth(asksRaw),total=bidDepthQuote+askDepthQuote;
      c.orderBook={at:Date.now(),source:'Nobitex WebSocket',bidLevels:bidsRaw.length,askLevels:asksRaw.length,bidDepthQuote,askDepthQuote,imbalance:total>0?(bidDepthQuote-askDepthQuote)/total:null};
      markDirty(c);
    }return;
  }
  if(channel.startsWith('public:candle-')){
    const m=channel.match(/^public:candle-([A-Z0-9][A-Z0-9_]{0,23}USDT)-(5|15|60|240)$/);if(!m)return;
    const tf=({'5':'5m','15':'15m','60':'1h','240':'4h'})[m[2]];if(tf)void ingestLiveCandle(m[1],tf,data);return;
  }
  if(channel.startsWith('public:trades-')){
    const symbol=channel.slice('public:trades-'.length);if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol))return;
    const time=num(data?.time,Date.now());const row={time:time>1e12?time:time*1000,price:num(data?.price),volume:num(data?.volume),type:String(data?.type||'').toLowerCase()};
    if(!row.price||!row.volume||!['buy','sell'].includes(row.type))return;
    const tape=live.tradeTape.get(symbol)||[];tape.push(row);const cutoff=Date.now()-60000;live.tradeTape.set(symbol,tape.filter(x=>x.time>=cutoff).slice(-500));live.lastTradeAt=Date.now();
    if(modalCurrentCoin?.nobitexSymbol===symbol){const el=$('mTradeFlow');if(el)el.textContent=tradeFlowLabel(symbol)}return;
  }
}
function applyMarketTick(c,st){
  Object.assign(c,{price:st.lastPrice,dayOpen:st.dayOpen,change24h:st.change24h,volume:st.volumeQuote,high24h:st.high,low24h:st.low,bestBid:st.bestBid,bestAsk:st.bestAsk,quoteAt:st.quoteAt,priceAt:st.priceAt});markDirty(c);
}
function wsSend(o){if(live.ws?.readyState!==1)return;const text=JSON.stringify(o);live.ws.send(text);countTraffic('Nobitex WS',text,true);}
function wsChannelPlan(ranked,candidates,modalSymbol,mode){
  const wanted=new Set(),full=mode==='full',economy=mode==='economy';
  const candles=(symbol,frames)=>{for(const tf of frames)wanted.add(`public:candle-${symbol}-${tf}`);};
  if(full)wanted.add('public:market-stats-all');
  if(modalSymbol){wanted.add('public:orderbook-'+modalSymbol);wanted.add('public:trades-'+modalSymbol);candles(modalSymbol,[5,15,60,240]);}
  const base=()=>{for(const coin of ranked.slice(0,WS_BASE_CANDLE_SYMBOLS))candles(coin.nobitexSymbol,[60,240]);};
  if(full)base();
  for(const {coin,near} of candidates.slice(0,WS_CANDIDATE_SYMBOLS))candles(coin.nobitexSymbol,[5,15]);
  for(const {coin} of (full?candidates.slice(0,WS_CANDIDATE_SYMBOLS):candidates.filter(x=>x.near).slice(0,economy?2:8)))wanted.add('public:orderbook-'+coin.nobitexSymbol);
  if(!full){
    const addStats=coin=>wanted.add('public:market-stats-'+coin.nobitexSymbol);
    if(modalSymbol)wanted.add('public:market-stats-'+modalSymbol);
    for(const {coin} of candidates)addStats(coin);
    if(!economy){for(const coin of ranked)addStats(coin);base();}
  }
  return new Set([...wanted].slice(0,WS_CHANNEL_BUDGET));
}
function wsSync(){
  if(!live.ok)return;live.pending??=new Map();
  const now=Date.now(),session=tradingSession?.status==='active'&&now<tradingSession.endsAt?new Set(tradingSession.symbols.map(x=>x.symbol)):null;
  const rankedBase=allCoins.slice().sort((a,b)=>(Number(b.volume)||0)-(Number(a.volume)||0));
  const candidates=[];
  for(const coin of allCoins){
    const rec=analysisCache.get(coin.id);if(!rec)continue;
    const discovery=computeOpportunityDiscovery(coin,rec);
    if(!discovery.candidate)continue;
    const published=opportunityState.get(coin.id);
    candidates.push({coin,focus:focus40(coin,published,session?.has(coin.nobitexSymbol),now),score:Number(discovery.rankingScore??discovery.score)||0,near:published?.state==='ready'||published?.executionEligible===true||published?.triggerPriceInZone===true});
  }
  candidates.sort((a,b)=>b.focus-a.focus||b.score-a.score||(Number(b.coin.volume)||0)-(Number(a.coin.volume)||0));
  const bounded=wsChannelPlan(rankedBase,candidates,live.bookSym,trafficMode);
  if(document.hidden&&trafficMode==='full'){
    const depth=new Set([live.bookSym,...candidates.filter(x=>x.near).slice(0,8).map(x=>x.coin.nobitexSymbol)]);
    for(const key of bounded)if(key.startsWith('public:orderbook-')&&!depth.has(key.slice('public:orderbook-'.length)))bounded.delete(key);
  }
  live.wanted=bounded;
  for(const channel of [...live.sub])if(!bounded.has(channel)){wsSend({id:++live.id,unsubscribe:{channel}});live.sub.delete(channel);}
  const pendingChannels=new Set([...live.pending.values()].map(x=>x.channel));
  for(const channel of bounded){
    if(live.sub.has(channel)||pendingChannels.has(channel)||live.sub.size+live.pending.size>=WS_CHANNEL_BUDGET)continue;
    const id=++live.id;live.pending.set(id,{channel,kind:'subscribe'});wsSend({id,subscribe:{channel}});
  }
}
function wsConnect(){
  if(!scannerActive()||live.ws&&live.ws.readyState<=1)return;
  let ws;try{ws=new WebSocket(WS_URL)}catch{diag.ws='اتصال ناموفق';renderDiag();return;}
  live.ws=ws;lastSocketEvent=Date.now();live.pending=new Map();diag.ws='در حال اتصال';renderDiag();
  let closed=false;
  const down=()=>{if(closed||live.ws!==ws)return;closed=true;live.ws=null;live.ok=false;live.sub.clear();live.pending.clear();try{ws.close()}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}diag.ws='قطع؛ تلاش مجدد';renderDiag();if((!document.hidden||mayRunWhenHidden())&&!live.timer)live.timer=setTimeout(()=>{live.timer=null;wsConnect()},Math.min(60000,1000*2**Math.min(6,live.retry++)));};
  ws.onopen=()=>wsSend({id:++live.id,connect:{name:'NobitexScanner-v5'}});
  ws.onmessage=event=>{
    if(live.ws!==ws)return;
    const raw=String(event.data);countTraffic('Nobitex WS',raw);
    if(!scannerActive())return;
    lastSocketEvent=Date.now();
    noteNobitexTransport();
    if(raw.length>32&&raw===ws.previous33&&lastSocketEvent-ws.previousAt33<1000&&raw.includes('"push"')&&!raw.includes('"id"'))return;
    ws.previous33=raw.length<524288?raw:null;ws.previousAt33=lastSocketEvent;
    for(const line of raw.split('\n')){
      let m;try{m=JSON.parse(line)}catch{continue;}
      if(m.connect){live.ok=true;live.retry=0;diag.ws='✓ متصل؛ منتظر داده';renderDiag();wsSync();}
      else if(m.error){const p=live.pending.get(m.id);if(p)live.pending.delete(m.id);eventLog('خطای اشتراک WS: '+(m.error.message||m.error.code));if(p?.kind==='subscribe')diag.ws='خطای اشتراک';renderDiag();}
      else if(m.subscribe&&live.pending.has(m.id)){
        const p=live.pending.get(m.id);live.pending.delete(m.id);
        if(live.wanted?.has(p.channel))live.sub.add(p.channel);
        else {wsSend({id:++live.id,unsubscribe:{channel:p.channel}});scheduleWsSync();}
      }else if(m.push?.channel&&live.wanted?.has(m.push.channel))handlePush(m.push.channel,m.push.pub?.data);
      else if(!Object.keys(m).length)wsSend({});
    }
  };
  ws.onclose=down;ws.onerror=down;
}

// =========================================================
// REFRESH / INIT
// =========================================================
let lastConfirmationRefresh=0;
function needsConfirmationQuote(now){
  if(!scannerActive()||!marketHealthy||!prefs.costAssumptionsConfirmed||navigator.onLine===false||now<netCooldown||now-lastConfirmationRefresh<30000)return false;
  for(const [id,op] of opportunityState){
    if(op.pipelineStage!=='await-quote'||!op.executionEligible||!op.candidateCount||!op.candidateCandleAt)continue;
    const coin=coinById.get(id);
    if(!coin||coin.marketClosed||!analysisCache.has(id)||coin.quoteAt!==op.lastCandidateQuoteAt)continue;
    const due=op.candidateSince+ENTRY_CONFIRMATION_MS;
    if(now>=due&&coin.quoteAt<due&&now-coin.quoteAt<=15000)return true;
  }
  return false;
}
function monitorTick(force=false){
  if(pageSuspended)return;
  const now=Date.now();
  for(const wait of monitorWaits)if(wait.due<=now){monitorHealth.lateDeadlines++;wait.finish();}
  if(!monitorInitialized||exitingMonitor)return;
  checkAndroidLink(now);
  if(isNativeAndroid()&&now-lastPulseAck>=15000)syncBackgroundMonitor();
  if(!scannerActive())return;
  if(recovery32.tick&&now-recovery32.tick>60000){
    recovery32.gaps.push({from:recovery32.tick,ms:now-recovery32.tick});
    if(recovery32.gaps.length>100)recovery32.gaps.shift();
    force=true;
  }
  recovery32.tick=now;
  if(typeof coverage33==='function')coverage33(now);
  if(live.ws&&now-lastSocketEvent>90000)wsStop();
  if(!live.timer)wsConnect();
  if((force&&now-lastMarketAttempt>=5000)||now-lastMarketAttempt>=TICKER_REFRESH_MS)refreshData();
  else if(!refreshInFlight&&needsConfirmationQuote(now))refreshData(true);
  startAnalysis();
  if(force||now-lastOpportunityPass>=TRIGGER_MONITOR_REFRESH_MS)runOpportunityRefresh().catch(e=>eventLog('موتور فرصت‌یابی: '+e.message,'info'));
}
function installMonitorLifecycle(){
  setWebSession(!analysisPaused);
  const resume=()=>{if(!pageSuspended){monitorTick(true);scheduleRender();}};
  const reconnect33=()=>{if(!scannerActive()||Date.now()<netCooldown||Date.now()-care33.lastResume<15000)return;care33.lastResume=Date.now();wsStop();monitorTick(true);runOpportunityRefresh().catch(e=>eventLog('بازیابی پایش: '+e.message,'info'));};
  navigator.connection?.addEventListener?.('change',reconnect33);
  window.addEventListener('online',()=>{if(isNativeAndroid())resetLinkEvidence();resume();reconnect33();});
  document.addEventListener('visibilitychange',()=>{if(live.ok)wsSync();});
  if(isNativeAndroid())window.addEventListener('offline',()=>checkAndroidLink(Date.now()));
  window.addEventListener('pageshow',e=>{if(e.persisted){pageSuspended=false;setWebSession(!analysisPaused);resume();}});
  window.addEventListener('pagehide',()=>{if(isNativeAndroid()&&!exitingMonitor){monitorTick();return;}pageSuspended=true;setWebSession(false);checkAndroidLink(Date.now());analysisLoopShouldRun=false;pendingMonitors=[];wsStop();});
  document.addEventListener('resume',resume);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){if(!mayRunWhenHidden())wsStop();else monitorTick();}
    else{lastPulseAck=0;resume();}
  });
  if(isNativeAndroid()){
    window.addEventListener('nobitex:handoff37',()=>{
      if(exitingMonitor||window.NobitexNativeBridge.serviceOwned)return;
      pageSuspended=true;invalidateMonitorSync();wsStop();
    });
    window.addEventListener('nobitex:androidResumed',()=>{if(exitingMonitor)return;pageSuspended=false;nextNativeStart=0;lastPulseAck=0;restoreEntryAlerts();resume();});
    window.nobitexRecover32=()=>{
      if(!scannerActive()||Date.now()<netCooldown)return;
      wsStop();monitorTick(true);
      drainMonitorQueue().catch(e=>eventLog('بازیابی صف: '+e.message));
    };
    window.nobitexNativeInfo33=(bytes,issue)=>{care33.nativeInfo={bytes,issue,at:Date.now()};};
    window.nobitexCache33=(job,at,data)=>{if(!/^[A-Z0-9_]+USDT\|(5m|15m)$/.test(job)||Date.now()-at>90000)return;care33.native.set(job,{at,data});if(care33.native.size>60)care33.native.delete(care33.native.keys().next().value);};
    window.nobitexMonitorPulse=()=>{
      monitorTick();
      if(!monitorInitialized||exitingMonitor||pageSuspended||!backgroundMonitorEnabled||analysisPaused)return null;
      monitorHealth.lastPulseAt=Date.now();
      const now=Date.now();
      return {running:true,status:backgroundStatusText(),engineWorkPending:marketHealthy&&now>=netCooldown&&(pendingMonitors.length>0||analysisInflight.size>0||allCoins.some(c=>MANDATORY_TFS.some(k=>frameDue(c,k)))),validScanAt38:scanHealth.lastValidScanAt||0,engineProgressAt:care33.progress,coverage:coverage33(now),jobs:now>=netCooldown?jobs33():[],cooldown:netCooldown,lastIssue:care33.lastError&&now-care33.lastError.at<180000?care33.lastError.kind:''};
    };

  }
}
function startAnalysis(){
  if(allCoins.length&&scannerActive()){analysisLoopShouldRun=true;if(!analysisLoopRunning)analysisLoop();if(!warmStarted)restoreCurrentFrames().catch(e=>eventLog(e.message,'info'));}
}
async function refreshData(confirmationOnly=false){
  if(refreshInFlight||!scannerActive())return;
  const early=confirmationOnly===true;
  if(!early)lastMarketAttempt=Date.now();
  refreshInFlight=true;refreshBtn.disabled=true;
  try{
    if(!early){statusDot.className='dot yellow';statusText.textContent='دریافت آمار بازار';}
    const response=await fetchNobitexMarketStats(early?()=>needsConfirmationQuote(Date.now()):undefined,
      early?t=>{lastConfirmationRefresh=lastMarketAttempt=t;}:undefined);
    if(!response)return;
    const cachedCg=prefs.useCoinGecko?(await dbGet('meta','cgList'))?.list:null;const stats=mergeMarketRefresh(response.stats,response.startedAt);latestMarketStats=stats;setUniverse(augmentUniverseWithWatchlist(buildUniverse(cachedCg,stats),stats));if(!diagnosticRunInitialized){beginDiagnosticRun();diagnosticRunInitialized=true;}for(const id of analysisCache.keys())if(!coinById.has(id))analysisCache.delete(id);marketHealthy=true;lastMarketAt=Date.now();countBadge.textContent=`${allCoins.length} بازار تتری`;lastUpdateEl.textContent=new Date(lastMarketAt).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})+' | '+new Date(lastMarketAt).toISOString().replace('T',' ').slice(0,19)+' UTC';loadingState.style.display='none';tableContainer.style.display='block';renderTable(allCoins);updateAnalysisStatus();statusDot.className='dot green';statusText.textContent='آمار بازار تازه است';await dbPut('meta',{key:'universe',coins:allCoins,ts:lastMarketAt});if(prefs.useCoinGecko)fetchTopCoins().then(()=>renderDiag());wsConnect();wsSync()}catch(error){marketHealthy=live.ok&&Date.now()-(live.lastDataAt||0)<90000;statusDot.className=marketHealthy?'dot yellow':'dot red';statusText.textContent=marketHealthy?'REST ناموفق؛ دریافت WS برقرار است':allCoins.length?'خطای دریافت؛ نمایش داده ذخیره‌شده':'اتصال ناموفق';eventLog(error.message);if(allCoins.length){renderTable(allCoins)}else{loadingState.style.display='block';tableContainer.style.display='none';loadingState.innerHTML=`<div style="color:#ff8a8a">${escapeHTML(error.message)}</div><p style="margin-top:12px;line-height:2">برای اتصال از رایانه، بسته را کامل استخراج و دستور python start.py را اجرا کنید. یا در «اتصال و ریسک» یک واسط اختصاصی معتبر وارد کنید. تغییر VPN به‌تنهایی محدودیت Origin مرورگر را رفع نمی‌کند.</p>`}}finally{startAnalysis();refreshInFlight=false;refreshBtn.disabled=false;renderDiag()}}

function initSortHeaders(){
  document.querySelectorAll('th.sortable').forEach(th=>{
    th.addEventListener('click', ()=>{
      const key=th.dataset.sort;
      if(sortState.key===key){ sortState.dir=sortState.dir==='asc'?'desc':'asc'; }
      else { sortState={key, dir:'asc'}; }
      document.querySelectorAll('th.sortable').forEach(x=>x.classList.remove('sort-asc','sort-desc'));
      th.classList.add(sortState.dir==='asc'?'sort-asc':'sort-desc');
      if(allCoins.length) renderTable(allCoins);
    });
  });
  const rankTh=document.querySelector('th.sortable[data-sort="rank"]');
  if(rankTh) rankTh.classList.add('sort-asc');
}

const feedLabels={ok:'پاسخ دریافت شد',timeout:'اتمام مهلت',rate_limit:'محدودیت نرخ',offline:'آفلاین',network:'خطای ارتباط یا دسترسی',upstream:'خطای سرویس یا واسط',http:'خطای HTTP',data:'داده یا پاسخ نامعتبر',unknown:'خطای ثبت‌شده'};
function retryLabel(alarm,now){
  const seconds=Math.ceil((Math.max(alarm.retryAt||0,netCooldown||0)-now)/1000);
  if(navigator.onLine===false)return 'آفلاین';
  if(seconds>0)return `تا مجاز شدن: ${seconds} ثانیه`;
  if(frameTasks.has(alarm.key))return 'در صف یا در حال دریافت';
  return scannerActive()?'در انتظار بررسی بعدی':'اسکن متوقف است';
}
function renderFeedPanel(){
  const panel=$('feedPanel');if(!panel||document.hidden)return;
  const now=Date.now(),alerts=[...frameErrors.values()];
  const symbols=new Set(alerts.map(x=>x.key.split('|')[0])).size;
  const severe=alerts.filter(x=>x.severity==='persistent').length;
  const title='وضعیت منابع کندل‌ و خطاها • '+(alerts.length?`${symbols} نماد · ${alerts.length-severe} موقت · ${severe} پایدار`:'بدون هشدار فعال نمادها');
  const caption=$('feedCaption');if(caption.textContent!==title)caption.textContent=title;
  panel.dataset.severity=severe?'persistent':alerts.length?'temporary':'none';
  if(!panel.open)return;
  const samples=[{id:'nobitex',name:'نوبیتکس',retryAt:netCooldown},...referenceFeeds].map(feed=>{
    const s=sourceSamples.get(feed.id),wait=Math.ceil(((feed.retryAt||0)-now)/1000);
    const text=s?`${feedLabels[s.kind]||feedLabels.unknown}${s.status?` (${s.status})`:''} · ${s.market} · ${s.elapsedMs} ms · ${new Date(s.at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})}`:'هنوز درخواستی ثبت نشده';
    return `<div><b>${feed.name}</b><br>${escapeHTML(text)}${wait>0?' · مکث '+wait+' ثانیه':''}</div>`;
  }).join('');
  const cards=$('feedSamples');if(cards.innerHTML!==samples)cards.innerHTML=samples;
  $('feedPace').textContent=`مهلت کندل نوبیتکس: ${candlePace.timeoutMs/1000} ثانیه · مکث افزوده پس از پاسخ: ${candlePace.pauseMs/1000} ثانیه · زمان تهران`;
  const list=$('feedAlerts');
  const rows=alerts.reverse().map(a=>`<div class="${a.severity}"><strong>${a.severity==='persistent'?'پایدار':'موقت'} · ${feedLabels[a.kind]||feedLabels.unknown}</strong> — ${escapeHTML(a.message)} <b>· ${retryLabel(a,now)}</b></div>`).join('');
  if(list.innerHTML!==rows)list.innerHTML=rows;
}
let pullbackLab=null;
let permitReview=null,permitEvents=null,reviewBusy=false;
function permitEventsHTML(report){
  if(!report)return '';
  const time=t=>new Date(t).toLocaleString('fa-IR',{timeZone:'Asia/Tehran',dateStyle:'short',timeStyle:'medium'});
  const rows=report.rows.map(r=>`<article><bdi>${escapeHTML(r.symbol)}</bdi> · ${time(r.at)} تهران<br>ورود مرجع: ${escapeHTML(String(r.entry??'—'))} · هدف: ${escapeHTML(String(r.target??'—'))} · توقف: ${escapeHTML(String(r.stop??'—'))}<br>درخواست اعلان: ${Number.isFinite(r.requestedAt)?time(r.requestedAt):'ثبت نشده'} · نتیجه: ${escapeHTML(deliveryLabels[r.delivery]||'نامشخص')} ${Number.isFinite(r.deliveryAt)?time(r.deliveryAt):''}</article>`).join('');
  return `<section class="dr-note"><h4>مجوزهای قطعی ثبت‌شده: <b id="permitEventCount">${report.count}</b> · ${report.unique} نماد</h4>${escapeHTML(report.warning)}<br>${window.NobitexReview.rangeHTML('بازهٔ مجوزهای ثبت‌شده',window.NobitexReview.timeRange(report.rows))}<details ${report.count?'open':''}><summary>آخرین ${report.limit} مجوز این دستگاه، مستقل از نمونه‌ها و وضعیت فعلی</summary><div style="max-height:32vh;overflow:auto">${rows||'هنوز مجوز ثبت‌شده‌ای وجود ندارد.'}</div></details>تحویل به سیستم به معنی مشاهدهٔ اعلان یا اجرای معامله نیست. اعلان برنامه: ${notif.enabled?'روشن':'خاموش'} ${isNativeAndroid()?'<span data-entry-state role="status">در حال بررسی کانال…</span> <button type="button" data-entry-channel>تنظیمات هشدار ورود</button>':''}</section>`;
}
async function installEntrySettings(d,filters){
  if(!isNativeAndroid())return null;
  const btn=d.querySelector('[data-entry-channel]');
  if(btn)btn.onclick=async()=>{try{await window.NobitexNativeBridge.openEntrySettings();}catch{uiAlert('از تنظیمات گوشی، مجوز اعلان برنامه و دستهٔ هشدار موقعیت ورود را بررسی کنید.');}};
  const labels={enabled:'فعال',quiet:'بی‌صدا یا با اهمیت پایین؛ ممکن است اعلان شناور نمایش داده نشود',permission:'مجوز اعلان در اندروید غیرفعال است',channel:'کانال ورود بسته است',unavailable:'سرویس اعلان در دسترس نیست',unknown:'نامشخص'};
  let channel='unknown';
  try{
    const reply=await nativeReply(window.NobitexNativeBridge.getBackgroundMonitorStatus(),2500);
    if(Object.hasOwn(labels,reply?.entryChannel))channel=reply.entryChannel;
    if(filters&&reply){
      const stamp=t=>Number.isFinite(t)&&t>0?t:null;
      filters.periods.session={state:reply.userStopped?'stopped':reply.active?'running':'waiting',
        startedAt:stamp(reply.startedAt),endedAt:null,previousStart:stamp(reply.previousStart),previousEnd:stamp(reply.previousEnd)};
      const node=d.querySelector('[data-monitor-period]');
      if(node)node.innerHTML=window.NobitexReview.sessionHTML(filters.periods.session);
    }
  }catch{}
  const status=d.querySelector('[data-entry-state]');
  if(status)status.textContent=' · کانال اندروید هنگام باز کردن گزارش: '+labels[channel];
  return channel;
}
const reviewRetry=new Map();
function renderReview(){
  const el=$('permitResults');if(!permitReview||!$('permitPanel')?.open||!el)return;
  const opened=[...el.querySelectorAll('details')].map(d=>d.open),scroll=el.lastElementChild?.scrollTop||0;
  el.innerHTML=window.NobitexReview.performanceHTML(permitReview.report(),escapeHTML,formatPrice);
  el.querySelectorAll('details').forEach((d,i)=>{d.open=!!opened[i]});
  if(el.lastElementChild)el.lastElementChild.scrollTop=scroll;
}
async function refreshReview(){
  if(!permitReview||reviewBusy||!scannerActive()||!marketHealthy||Date.now()<netCooldown)return;
  const symbol=permitReview.pending().filter(s=>coinBySym.has(s)&&Date.now()>=(reviewRetry.get(s)||0))
    .sort((a,b)=>(reviewRetry.get(a)||0)-(reviewRetry.get(b)||0))[0];
  if(!symbol)return;
  reviewBusy=true;reviewRetry.set(symbol,Date.now()+60000);
  try{
    const result=await fetchTimeframe(coinBySym.get(symbol),'5m',-20,false);
    if(result?.ready&&!result.networkError&&!result.stale&&!result.validation?.duplicates&&result.source==='Nobitex')permitReview.observe(symbol,result.candles);
  }
  catch(e){eventLog('ارزیابی مجوز: '+e.message,'info');}finally{reviewBusy=false;renderReview();}
}
async function lookupSymbol(event){
  event.preventDefault();const status=$('lookupStatus'),btn=$('lookupButton');if(btn.disabled)return;
  const raw=$('lookupSymbol').value.trim().toUpperCase().replace(/[-/\s_]+USDT$/,'USDT');
  const symbol=raw.endsWith('USDT')?raw:raw+'USDT';
  if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(symbol)){status.textContent='نماد معتبر مثل BTC یا BTC/USDT وارد کنید.';return;}
  if(!scannerActive()){status.textContent='پایش متوقف است؛ ابتدا آن را از سر بگیرید.';return;}
  btn.disabled=true;status.textContent='در حال بررسی '+symbol+' در نوبیتکس…';
  try{
    if(!monitorInitialized){status.textContent='در حال راه‌اندازی بازار؛ کمی بعد دوباره جست‌وجو کنید.';return;}
    let coin=coinBySym.get(symbol);
    if(!marketHealthy||!coin||!Number.isFinite(coin.quoteAt)||coin.quoteAt>Date.now()||Date.now()-coin.quoteAt>90000){
      if(refreshInFlight){while(refreshInFlight&&scannerActive())await sleep(100);}else await refreshData();
      coin=coinBySym.get(symbol);
    }
    if(!scannerActive()){status.textContent='پایش متوقف است؛ ابتدا آن را از سر بگیرید.';return;}
    if(!coin||coin.marketClosed||!marketHealthy){status.textContent=marketHealthy?'نماد در بازارهای فعال تتری نوبیتکس پیدا نشد.':'دریافت تازهٔ بازار ممکن نشد.';return;}
    if(!Number.isFinite(coin.quoteAt)||coin.quoteAt>Date.now()||Date.now()-coin.quoteAt>90000){status.textContent='مظنهٔ تازه برای تحلیل این بازار دریافت نشد.';return;}
    status.textContent='تحلیل مستقل '+symbol+'؛ داده‌های ناقص در صف دریافت هستند.';
    await openCoinDetail(coin,35);
    const a=analysisCache.get(coin.id);
    status.textContent=symbol+' · '+(currentBaseFrames(a)?'تحلیل پایه انجام شد؛ وضعیت ورود را در جزئیات ببینید.':'دادهٔ معتبر پایه هنوز کامل نیست؛ جزئیات را بررسی کنید.');
  }catch(e){status.textContent='تحلیل کامل نشد: '+e.message;}finally{btn.disabled=false;}
}
function installReview(){
  if(!window.NobitexReview||!$('lookupForm'))return;
  const storage={read:k=>localStorage.getItem(k),write:LS,now:()=>Date.now()};
  permitReview=window.NobitexReview.ledger(storage);
  permitEvents=window.NobitexReview.journal({...storage,prior:permitReview.report().rows});
  if(window.NobitexPullback){
    try{pullbackLab=window.NobitexPullback.install(storage,formatPrice,escapeHTML,()=>scannerActive()&&marketHealthy,()=>prefs,computeRisk,()=>opportunityState.values());}
    catch(e){eventLog('صف آزمایشی در دسترس نیست: '+e.message,'info');}
  }
  $('lookupForm').addEventListener('submit',lookupSymbol);
  $('permitPanel').addEventListener('toggle',()=>{if($('permitPanel').open){renderReview();refreshReview();}});
  $('permitRefresh').onclick=()=>{renderReview();refreshReview();};
  $('signals39')?.addEventListener('click',()=>openSignals39());
  $('permitExport').onclick=async()=>downloadBlob('nobitex-permissions-v40.json',new Blob([JSON.stringify({...permitReview.report(),audit39:await audit39(),pullback:pullbackLab?.report(),permissions:permitEvents.report()},null,2)],{type:'application/json'}));
  setInterval(refreshReview,30000);
}
function init(){
  installReview();installTrafficControl();
  $('feedPanel')?.addEventListener('toggle',renderFeedPanel);
  setInterval(renderFeedPanel,1000);
  $('decisionReport').addEventListener('click',copyReportLevel);
  installAlertNavigation();
  window.addEventListener('storage',e=>{if(e.key===null||e.key==='nb4:prefs')syncPrefs()});
  window.addEventListener('pageshow',syncPrefs);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncPrefs()});
  renderCostStatus();renderEntryHistory();
  document.querySelectorAll('[data-quick-signal]').forEach(btn=>btn.addEventListener('click',()=>{
    signalFilter.value=btn.dataset.quickSignal;
    if(signalFilter.value==='ready'){
      // Only table controls, never change the trading or risk policy.
      searchInput.value='';trendFilter.value='all';minScoreInput.value=minRRInput.value='0';
      hideStable.checked=ichiFilter.checked=false;
    }else onlyConfirmed.checked=false;
    signalFilter.dispatchEvent(new Event('change',{bubbles:true}));scheduleRender();
  }));
  installJournalButton();installDiagnosticsButton();try{PROXY=validProxy(PROXY)}catch(error){PROXY='';LS('proxyUrl','');eventLog('واسط اختصاصی نامعتبر بود و غیرفعال شد: '+String(error?.message||error).slice(0,120),'info')}initSortHeaders();renderDiag();loadingState.style.display='block';tableContainer.style.display='none';countBadge.textContent='در انتظار بازار واقعی';analysisBadge.textContent='تحلیل: ۰';installMonitorLifecycle();restoreBackgroundMonitor();(async()=>{await idbOpen();renderDiag();setTimeout(()=>dbPrune().catch(error=>eventLog('پاک‌سازی کش محلی ناموفق بود: '+String(error?.message||error).slice(0,120),'info')),60000);const cached=await dbGet('meta','universe');if(Array.isArray(cached?.coins)&&cached.coins.length){setUniverse(cached.coins.filter(c=>/^[A-Z0-9]{1,24}USDT$/.test(c.nobitexSymbol)));countBadge.textContent=`${allCoins.length} بازار ذخیره‌شده؛ نیازمند دریافت تازه`;loadingState.style.display='none';tableContainer.style.display='block';renderTable(allCoins)}})().catch(e=>eventLog('راه‌اندازی: '+e.message)).finally(()=>{monitorInitialized=true;monitorTick(true);});refreshBtn.addEventListener('click',refreshData);tickerTimer=setInterval(()=>monitorTick(),TICKER_REFRESH_MS);for(const control of [trendFilter,signalFilter,hideStable,onlyConfirmed,ichiFilter])control.addEventListener('change',()=>renderTable(allCoins));for(const control of [searchInput,minScoreInput,minRRInput])control.addEventListener('input',debounce(()=>renderTable(allCoins),250));tableBody.addEventListener('click',event=>{const add=event.target.closest('[data-watch-add]');if(add){event.preventDefault();event.stopPropagation();const c=coinBySym.get(add.dataset.watchAdd);if(c)addCoinToWatchlist(c,'table-filter');return;}const row=event.target.closest('tr[data-id]'),coin=row&&coinById.get(row.dataset.id);if(coin)openCoinDetail(coin)});
$('tradeSessionMinutes')?.addEventListener('change',()=>renderTradingSession());
$('tradeSessionStartBtn')?.addEventListener('click',startTradingSession);$('tradeSessionOpenSettingsBtn')?.addEventListener('click',showCostReview);$('tradeSessionEndBtn')?.addEventListener('click',async()=>{if(tradingSession?.status==='active'&&await uiConfirm('جلسه فعلی همین حالا پایان یابد و گزارش آن ثبت شود؟'))finishTradingSession('ended');});$('tradeSessionLimit')?.addEventListener('change',()=>{if(tradingSession?.status!=='active')renderTradingSession()});$('tradingSessionPanel')?.addEventListener('click',e=>{const open=e.target.closest('[data-session-open]'),watch=e.target.closest('[data-session-watch]');if(open){const coin=coinById.get(open.dataset.sessionOpen);if(coin)openCoinDetail(coin);return;}if(watch){const coin=coinBySym.get(watch.dataset.sessionWatch);if(coin)addCoinToWatchlist(coin,'trading-session');}});renderTradingSession();$('opportunityStrategyFilter')?.addEventListener('change',renderOpportunityBoard);$('watchManualAddBtn').addEventListener('click',()=>addManualWatchSymbol($('watchManualSymbol').value));$('watchManualSymbol').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addManualWatchSymbol(e.currentTarget.value)}});$('watchAddFilteredBtn').addEventListener('click',addFilteredResultsToWatchlist);$('addEarlyBtn').addEventListener('click',()=>addEarlyMonitorCandidates(false));$('addEarlyQualifiedBtn').addEventListener('click',()=>addEarlyMonitorCandidates(true));$('addAwaitBtn').addEventListener('click',()=>{if(signalFilter.value!=='await'){uiAlert('ابتدا فیلتر سیگنال را روی «منتظر تأیید نهایی؛ مجوز پایه معتبر» قرار دهید.');return;}const candidates=collectAwaitFilterCandidates();if(!candidates.length){uiAlert('با فیلترهای فعلی، نامزدی که هم مجوز پایه اقتصادی/ریسک داشته باشد و هم منتظر تأیید نهایی باشد، وجود ندارد.');return;}addAwaitCandidates(candidates)});$('exportWatchlistBtn').addEventListener('click',exportWatchlist);$('clearWatchlistBtn').addEventListener('click',async()=>{if(await uiConfirm('تمام ارزهای واچ‌لیست حذف شوند؟')){watchlist=[];saveWatchlist()}});$('monitorCandidatesPanel').addEventListener('click',e=>{const w=e.target.closest('[data-watch-add]');if(w){e.preventDefault();e.stopPropagation();const c=coinBySym.get(w.dataset.watchAdd);if(c)addCoinToWatchlist(c,'monitor-filter');return;}const b=e.target.closest('[data-op-open]');if(b){const c=coinById.get(b.dataset.opOpen);if(c)openCoinDetail(c)}});$('entryOpportunityPanel').addEventListener('click',e=>{const w=e.target.closest('[data-watch-add]');if(w){e.preventDefault();e.stopPropagation();const c=coinBySym.get(w.dataset.watchAdd);if(c)addCoinToWatchlist(c,'opportunity-filter');return;}const b=e.target.closest('[data-op-open]');if(b){const c=coinById.get(b.dataset.opOpen);if(c)openCoinDetail(c)}});$('watchlistBody').addEventListener('click',e=>{const rm=e.target.closest('[data-watch-remove]'),op=e.target.closest('[data-watch-open]');if(rm){watchlist=watchlist.filter(x=>x.symbol!==rm.dataset.watchRemove);saveWatchlist()}else if(op){const c=coinById.get(op.dataset.watchOpen);if(c)openCoinDetail(c)}});renderWatchlist();tableBody.addEventListener('keydown',event=>{if(event.key==='Enter'){const row=event.target.closest('tr[data-id]'),coin=row&&coinById.get(row.dataset.id);if(coin)openCoinDetail(coin)}});modalClose.addEventListener('click',closeModal);modalOverlay.addEventListener('click',e=>{if(e.target===modalOverlay)closeModal()});document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal()});updateNotificationButton();notifBtn.addEventListener('click',async()=>{alertRevision++;if(notif.enabled){notif.disable();LS('nb5:entryAlerts','0');}else if(!await notif.enable())uiAlert(notif.problem||'دسترسی اعلان داده نشد. مجوز اعلان برنامه یا سایت را بررسی کنید.');else LS('nb5:entryAlerts','1');updateNotificationButton()});installNotificationControl();testSoundBtn.textContent='🔊 صدا خاموش';testSoundBtn.title='فعال‌سازی مستقل صدا؛ بدون درخواست مجوز اعلان';testSoundBtn.addEventListener('click',async()=>{if(notif.soundEnabled)notif.soundEnabled=false;else if(await notif.enableSound())notif.beep("buy",true);testSoundBtn.classList.toggle('active',notif.soundEnabled);testSoundBtn.textContent=notif.soundEnabled?'🔊 صدا فعال':'🔊 صدا خاموش'});proxyBtn.textContent='⚙ اتصال و ریسک';proxyBtn.onclick=showSettings;const pause=$('pauseBtn');
if(isNativeAndroid()){
  pause.textContent='خروج و توقف پایش';pause.title='بستن برنامه و پایان پایش پس‌زمینه';pause.onclick=exitAndroidMonitor;
}else{
  pause.onclick=()=>{analysisPaused=!analysisPaused;setWebSession(!analysisPaused);pause.textContent=analysisPaused?'▶ ادامه اسکن':'⏸ توقف اسکن';if(analysisPaused){invalidateMonitorSync();pendingMonitors=[];wsStop();opportunityState.clear();}else{nextNativeStart=0;lastPulseAck=0;monitorTick(true);}updateAnalysisStatus()};
  $('backgroundMonitorBtn').addEventListener('click',()=>setBackgroundMonitorEnabled(!backgroundMonitorEnabled));
}
$('portfolioBacktestBtn')?.addEventListener('click',runPortfolioBacktest);$('eventsBtn').onclick=showEvents;$('modalRetry').onclick=()=>{if(modalCurrentCoin&&!modalBusy)analyzeCoin(modalCurrentCoin,true,true).then(()=>{modalRefreshAt=0;refreshOpenModal();scheduleRender()}).catch(e=>eventLog(e.message))};setInterval(()=>{if(!document.hidden){updateAnalysisStatus();scheduleRender()}},15000);if(opportunityRefreshTimer)clearInterval(opportunityRefreshTimer);opportunityRefreshTimer=setInterval(()=>monitorTick(),TRIGGER_MONITOR_REFRESH_MS);}


// v4 runtime state and helpers
const DEFAULT_PREFS={feeRate:.0012,sellFeeRate:.0012,slippageRate:.0015,capital:100,riskPct:.005,minRR:2,minVolume:10000,maxSpread:.0036,minQuality:80,useCoinGecko:false,costAssumptionsConfirmed:false};
const COST_FIELDS=['feeRate','sellFeeRate','slippageRate','minVolume'];

let prefs=loadPrefs();

function loadPrefs(){let p={};try{p=JSON.parse(LS('nb4:prefs')||'{}')||{}}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}const out={...DEFAULT_PREFS};for(const [k,min,max] of [['feeRate',0,.02],['sellFeeRate',0,.02],['slippageRate',0,.05],['capital',1,1e9],['riskPct',.0001,.05],['minRR',1,10],['minVolume',0,1e12],['maxSpread',.0001,.1],['minQuality',50,100]]){if(Number.isFinite(p[k]))out[k]=Math.max(min,Math.min(max,p[k]));}
  out.useCoinGecko=p.useCoinGecko===true;
  // Never inherit confirmation if a saved cost was missing, clamped or replaced.
  out.costAssumptionsConfirmed=p.costAssumptionsConfirmed===true&&COST_FIELDS.every(k=>p[k]===out[k]);
  return out;
}

function validateCachedCandles(bars,tfKey){if(!Array.isArray(bars))return [];return normalizeNobitex({s:'ok',t:bars.map(b=>b.t/1000),o:bars.map(b=>b.o),h:bars.map(b=>b.h),l:bars.map(b=>b.l),c:bars.map(b=>b.c),v:bars.map(b=>b.v)},tfKey);}

function contiguousTail(candles,tfKey){if(!candles.length)return [];const step=TIMEFRAMES[tfKey].seconds*1000;let i=candles.length-1;while(i>0&&candles[i].t-candles[i-1].t===step)i--;return candles.slice(i);}

function isTimeframeValid(d,k){if(!d?.ready||d.networkError||d.stale||d.validation?.invalid)return false;const asOf=Number.isFinite(d.analysisAsOf)?d.analysisAsOf:Date.now();const q=computeDataQuality(d.candles||[],k,asOf);return q.usable&&q.quality>=prefs.minQuality;}

function snapshotHash(input){let h=2166136261;for(let i=0;i<input.length;i++){h^=input.charCodeAt(i);h=Math.imul(h,16777619)}return (h>>>0).toString(36).toUpperCase()}
function analysisSnapshotMeta(coin,record){
  const h1=record?.tfMap?.['1h'],h4=record?.tfMap?.['4h'];
  const quoteAt=Number(coin?.quoteAt)||0,ask=Number(coin?.bestAsk)||0,bid=Number(coin?.bestBid)||0;
  const fetch1=Number(h1?.fetchedAt)||0,fetch4=Number(h4?.fetchedAt)||0;
  const last1=Number(h1?.lastTime)||0,last4=Number(h4?.lastTime)||0;
  const skew=fetch1&&fetch4?Math.abs(fetch1-fetch4):null;
  const h1Close=last1+3600000,h4Close=last4+14400000,asOf=record?.backtestMode===true&&Number.isFinite(record.historicalAsOf)?record.historicalAsOf:Date.now();
  const expected1=last1?latestClosedCandleStart('1h',asOf,h1?.candles):null;
  const expected4=last4?latestClosedCandleStart('4h',asOf,h4?.candles):null;
  const lag1=last1&&expected1!=null?Math.max(0,Math.round((expected1-last1)/3600000)):null;
  const lag4=last4&&expected4!=null?Math.max(0,Math.round((expected4-last4)/14400000)):null;
  const coherent=!!(h1?.ready&&h4?.ready&&last1&&last4&&h4Close<=h1Close&&h1Close-h4Close<=14400000);
  const barSignature=[h1?.candles?.at(-1),h4?.candles?.at(-1)].map(b=>b?[b.t,b.o,b.h,b.l,b.c,b.v].join(':'):'missing').join('|');
  const material=[coin?.nobitexSymbol,record?.stopTf||'1h',quoteAt,ask,bid,coin?.priceAt,last1,last4,expected1,expected4,barSignature,fetch1,fetch4,prefs.minRR,prefs.feeRate,prefs.sellFeeRate,prefs.slippageRate,prefs.maxSpread,prefs.minVolume,prefs.minQuality,prefs.capital,prefs.riskPct,prefs.costAssumptionsConfirmed].join('|');
  return {id:'S'+snapshotHash(material),createdAt:asOf,quoteAt,quoteAgeMs:quoteAt?Math.max(0,asOf-quoteAt):null,ask,bid,priceAt:Number(coin?.priceAt)||0,fetch1h:fetch1||null,fetch4h:fetch4||null,last1h:last1||null,last4h:last4||null,expectedLast1h:expected1,expectedLast4h:expected4,lagBars1h:lag1,lagBars4h:lag4,frameFetchSkewMs:skew,dataCoherent:coherent,settings:{minRR:prefs.minRR,feeRate:prefs.feeRate,sellFeeRate:prefs.sellFeeRate,slippageRate:prefs.slippageRate,maxSpread:prefs.maxSpread,minVolume:prefs.minVolume,capital:prefs.capital,riskPct:prefs.riskPct,minQuality:prefs.minQuality,costAssumptionsConfirmed:prefs.costAssumptionsConfirmed}};
}
function validateRiskSnapshot(risk,coin){
  if(!risk)return {valid:false,reasons:['محاسبه ریسک موجود نیست']};
  const reasons=[];
  if(!(Number.isFinite(risk.entry)&&risk.entry>0))reasons.push('قیمت ورود معتبر نیست');
  if(!(Number.isFinite(risk.stopLoss)&&risk.stopLoss>0&&risk.stopLoss<risk.entry))reasons.push('حد ضرر باید پایین‌تر از ورود باشد');
  if(!(Number.isFinite(risk.takeProfit)&&risk.takeProfit>risk.entry))reasons.push('هدف سود باید بالاتر از ورود باشد');
  if(!(Number.isFinite(risk.ceiling)&&risk.ceiling>risk.takeProfit))reasons.push('هدف سود باید پایین‌تر از سقف ساختاری باشد');
  if(!(Number.isFinite(risk.spread)&&risk.spread>=0))reasons.push('اسپرد Snapshot معتبر نیست');
  const ask=Number(coin?.bestAsk),bid=Number(coin?.bestBid);
  if(ask>0&&Math.abs(risk.entry-ask)>Math.max(1e-10,ask*1e-8))reasons.push('قیمت ورود با Ask همین Snapshot یکسان نیست');
  if(ask>0&&bid>0&&ask>=bid){const expected=(ask-bid)/((ask+bid)/2);if(Math.abs(risk.spread-expected)>Math.max(1e-9,expected*1e-6))reasons.push('اسپرد با Bid/Ask همین Snapshot قابل بازتولید نیست');}
  if(!(Number.isFinite(risk.netRisk)&&risk.netRisk>0&&Number.isFinite(risk.netReward)&&risk.netReward>0))reasons.push('ریسک و پاداش خالص معتبر نیستند');
  const recomputed=risk.netRisk>0?risk.netReward/risk.netRisk:NaN;
  if(!(Number.isFinite(risk.rrNet)&&Number.isFinite(recomputed)&&Math.abs(risk.rrNet-recomputed)<=Math.max(1e-8,Math.abs(recomputed)*1e-8)))reasons.push('R/R خالص با نسبت پاداش به ریسک قابل بازتولید نیست');
  return {valid:reasons.length===0,reasons,recomputedRR:Number.isFinite(recomputed)?recomputed:null};
}
const readyGateStability = new Map();
const READY_GATE_CONFIRMATION_MS = 6000;
function confirmReadyGateStability(coin, record) {
  const id = coin?.id;
  const quoteAt = Number(coin?.quoteAt) || 0;
  const one = record?.tfMap?.['1h']?.candles?.at(-1)?.t || 0;
  const four = record?.tfMap?.['4h']?.candles?.at(-1)?.t || 0;
  if (!id || !quoteAt || !one || !four) { if (id) readyGateStability.delete(id); return false; }
  const frameKey = `${one}|${four}`;
  const now = Date.now();
  const previous = readyGateStability.get(id);
  if (!previous || previous.frameKey !== frameKey || quoteAt <= previous.lastQuoteAt) {
    readyGateStability.set(id, { frameKey, since: now, firstQuoteAt: quoteAt, lastQuoteAt: quoteAt, observations: 1 });
    return false;
  }
  previous.lastQuoteAt = quoteAt;
  previous.observations += 1;
  return previous.observations >= 2 && now - previous.since >= READY_GATE_CONFIRMATION_MS;
}

function finalizeRecord(coin,record){
  if(!record)return null;
  const historicalAsOf=Number.isFinite(record.historicalAsOf)?record.historicalAsOf:Date.now();
  record.snapshotMeta=analysisSnapshotMeta(coin,record);record.snapshotId=record.snapshotMeta.id;
  record.risk=computeRisk(coin,record,record.stopTf==='4h'?'4h':'1h');if(record.risk){record.risk.integrity=validateRiskSnapshot(record.risk,coin);record.risk.snapshotId=record.snapshotId;record.risk.snapshotMeta=record.snapshotMeta;record.risk.snapshot={snapshotId:record.snapshotId,createdAt:record.snapshotMeta.createdAt,entry:record.risk.entry,stopLoss:record.risk.stopLoss,target:record.risk.takeProfit,ceiling:record.risk.ceiling,spread:record.risk.spread,rrNet:record.risk.rrNet,recomputedRR:record.risk.integrity.recomputedRR,integrityValid:record.risk.integrity.valid,tfKey:record.risk.tfKey};record.riskSnapshot=record.risk.snapshot;}else{record.riskSnapshot={snapshotId:record.snapshotId,available:false,reason:riskCalculationUnavailableReason(coin,record)};}
  record.mtf=aggregateMTF(record.tfMap,coin,record.risk);
  const m=record.mtf,r=record.risk,blocks=[],EPS=1e-6;
  if(!record.backtestMode&&!marketHealthy)blocks.push('دریافت تازه بازار تأیید نشده است');
  if(coin.marketClosed)blocks.push('بازار نماد بسته است');
  if(m.gateBlocked)blocks.push(m.gateReason);
  if(!record.snapshotMeta.dataCoherent)blocks.push('Snapshot تایم‌فریم‌های ۱H و ۴H هم‌زمان یا هم‌تراز نیست');
  if(historicalAsOf-(coin.quoteAt||0)>90000)blocks.push('آمار خرید و فروش قدیمی است');
  if(!(coin.volume>=prefs.minVolume))blocks.push('حجم روزانه کمتر از حد انتخابی است');
  if(!record.backtestMode&&!prefs.costAssumptionsConfirmed)blocks.push('شرط عمومی هزینه‌ها (بالای صفحه)');
  if(!r)blocks.push('محاسبه ریسک معتبر نیست');
  else{
    if(r.integrity?.valid!==true)blocks.push('ناسازگاری داخلی محاسبه ریسک: '+(r.integrity?.reasons||['تطبیق Snapshot ناموفق']).join('؛ '));
    const refCandles=record.tfMap?.[r.tfKey]?.candles||record.tfMap?.['1h']?.candles||[];
    if(!refCandles.length||Math.abs(r.entry-refCandles.at(-1).c)>2*r.atr)blocks.push('فاصله قیمت جاری از کندل مرجع بیش از ۲ ATR است');
    if(r.spread===null||r.spread>prefs.maxSpread)blocks.push('اسپرد نامعتبر یا بیش از حد مجاز است');
    if(!Number.isFinite(r.rrNet)||r.rrNet<prefs.minRR-EPS)blocks.push('نسبت سود به زیان خالص کافی نیست');
    if(r.positionSize<=0||r.notional>prefs.capital+1e-8)blocks.push('اندازه موقعیت معتبر نیست');
  }
  m.eligible=false;m.gates.riskOK=!!r&&r.rrNet>=prefs.minRR-EPS;m.gates.quoteFresh=historicalAsOf-(coin.quoteAt||0)<=90000;m.gates.snapshotCoherent=record.snapshotMeta.dataCoherent;m.blockReasons=blocks;
  if(m.signalKey==='ready'){
    const block=why=>{m.signalKey='riskblocked';m.signal='ردشده؛ '+why;m.signalClass='blocked';m.gateBlocked=true;m.gateReason=why};
    if(blocks.length){if(!record.backtestMode)readyGateStability.delete(coin.id);block(blocks.join('؛ '));}
    else{const dec=computeDecision(coin,record);if(dec.cls==='good'){
      const stable=record.backtestMode===true||confirmReadyGateStability(coin,record);
      if(stable)m.eligible=true;
      else{m.signalKey='await';m.signal='در انتظار تثبیت شرایط';m.signalClass='hold';m.gateReason='شرایط پایه باید در دست‌کم دو مظنه تازه و با فاصله زمانی حداقل ۶ ثانیه پایدار بماند.';}
    }else if(dec.cls==='hot'||dec.cls==='no'){if(!record.backtestMode)readyGateStability.delete(coin.id);block(dec.why);}else{if(!record.backtestMode)readyGateStability.delete(coin.id);m.signalKey='await';m.signal='در انتظار تأیید';m.signalClass='hold';}}
  }
  return record;
}

const frameMeta=new Map(),analysisInflight=new Map();

let networkNext=0,networkBusy=false,networkQueue=[],netTimes=[],netCooldown=0,netFails=0,analysisPaused=false,backgroundMonitorEnabled=false;
const BACKGROUND_MONITOR_PREF='nb5:backgroundMonitorEnabled';

const requestInflight=new Map(),eventHistory=[];

const circuits={nobitex:{fails:0,until:0},coingecko:{fails:0,until:0}};

class ApiError extends Error{constructor(message,status=0,retryAfter=30,code=null){super(message);this.status=status;this.retryAfter=retryAfter;this.code=code;}}

function eventLog(message,type='error'){eventHistory.unshift({at:Date.now(),message:String(message).slice(0,600),type});if(eventHistory.length>100)eventHistory.pop();if(type==='error'){lastAnalysisError=String(message);lastErrorKey=null;}}

const queue35={candles:[],samples:[],phase:'آزاد',since:Date.now(),timeouts:0,last:null};
function stage35(phase){Object.assign(queue35,{phase,since:Date.now()});}
async function bounded35(job,run){
  const ctrl=new AbortController();let timer;
  const expire=phase=>{queue35.timeouts++;queue35.last={at:Date.now(),phase,key:job.key};};
  const enter=async()=>{
    clearTimeout(timer);stage35('فاصله مجاز');
    return run(ctrl,expire);
  };
  if(!navigator.locks)return enter();
  stage35('انتظار قفل');
  timer=setTimeout(()=>{expire('lock');ctrl.abort();},15000);
  try{return await navigator.locks.request('nb4:network',{signal:ctrl.signal},enter);}
  finally{clearTimeout(timer);}
}
const SKIPPED_REQUEST=Symbol('obsolete market observation');
function requestJob(key,run,priority=0,service='nobitex',intervalMs=0,shouldRun){if(requestInflight.has(key))return requestInflight.get(key);const promise=new Promise((resolve,reject)=>{networkQueue.push({run,priority,resolve,reject,key,service,intervalMs,shouldRun,queuedAt:Date.now()});drainRequests()});requestInflight.set(key,promise);promise.finally(()=>requestInflight.delete(key)).catch(()=>{});return promise;}

async function drainRequests(){
  if(networkBusy)return;networkBusy=true;
  try{
    while(networkQueue.length){
      const now=Date.now(),weight=x=>x.priority+Math.floor((now-x.queuedAt)/1000);
      networkQueue.sort((a,b)=>weight(b)-weight(a));
      const job=networkQueue.shift(),circuit=circuits[job.service];
      const requestedFloor=Math.max(250,Number(job.intervalMs)||(job.service==='nobitex'?NOBITEX_DEFAULT_INTERVAL_MS:1000));
      let settled=false,attempt=0;
      while(!settled&&attempt<2){
        try{
          if(job.shouldRun&&!job.shouldRun()){job.resolve(SKIPPED_REQUEST);settled=true;break;}
          if(Date.now()<circuit.until){
            const wait=Math.max(0,circuit.until-Date.now());
            if(job.service==='nobitex')netCooldown=circuit.until;
            stage35('محدودیت سرویس');await sleep(wait+250);
          }
          const run=async(ctrl,expire)=>{
            const previous=Math.min(Date.now(),num(LS('nb4:lastRequest'),0));
            const floor=Math.max(requestedFloor,Number(circuit.intervalMs)||0);
            await sleep(Math.max(0,Math.max(networkNext,previous+floor)-Date.now()));
            if(job.shouldRun&&!job.shouldRun())return SKIPPED_REQUEST;
            const startedAt=Date.now();
            networkNext=startedAt+floor;
            LS('nb4:lastRequest',String(startedAt));
            netTimes.push(startedAt);
            stage35('دریافت');let timer;
            let failure=null;
            try{return await Promise.race([Promise.resolve().then(()=>job.run(ctrl.signal)),new Promise((_,reject)=>{
              timer=setTimeout(()=>{expire('request');ctrl.abort();reject(new ApiError('مهلت عملیات شبکه پایان یافت'));},Math.max(30000,candlePace.timeoutMs+5000,DIRECT_TIMEOUT_MS+5000));
            })]);}catch(e){failure=e?.kind||'error';throw e;}finally{
              clearTimeout(timer);
              const samples=queue35.samples;
              samples.push({at:startedAt,service:job.service,priority:job.priority,waitSinceQueuedMs:startedAt-job.queuedAt,responseMs:Date.now()-startedAt,failure});
              if(samples.length>200)samples.shift();
            }
          };
          const value=await bounded35(job,run);
          if(value===SKIPPED_REQUEST){job.resolve(value);settled=true;break;}
          circuit.fails=0;circuit.until=0;
          circuit.successStreak=(circuit.successStreak||0)+1;
          // After a sustained clean run, cautiously recover toward the configured floor.
          if(circuit.intervalMs&&circuit.successStreak>=40){
            circuit.intervalMs=Math.max(requestedFloor,circuit.intervalMs-100);
            circuit.successStreak=0;
          }
          if(job.service==='nobitex'){netFails=0;netCooldown=0;}
          job.resolve(value);settled=true;
        }catch(e){
          attempt++;circuit.fails++;circuit.successStreak=0;
          if(e.status===429){
            const waitSec=Math.max(1,Math.min(3600,Number(e.retryAfter)||30));
            circuit.until=Date.now()+waitSec*1000;
            const currentFloor=Math.max(requestedFloor,Number(circuit.intervalMs)||0);
            circuit.intervalMs=Math.min(NOBITEX_MAX_INTERVAL_MS,Math.max(currentFloor+500,Math.ceil(currentFloor*1.5)));
            if(job.service==='nobitex'){netFails=circuit.fails;netCooldown=circuit.until;}
            eventLog(`محدودیت نرخ API؛ صف حفظ شد، فاصله درخواست به ${circuit.intervalMs}ms افزایش یافت و پس از ${waitSec} ثانیه ادامه می‌یابد`,'info');
            if(attempt<2&&!job.shouldRun)continue;
          }else if(circuit.fails>=3)circuit.until=Date.now()+30000;
          if(job.service==='nobitex')netCooldown=circuit.until;
          job.reject(e);settled=true;
        }
      }
      renderDiag();
    }
  }finally{stage35('آزاد');networkBusy=false;if(networkQueue.length)queueMicrotask(drainRequests);}
}

function isLocalMode(){if(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())return false;return ['http:','https:'].includes(location.protocol)&&['127.0.0.1','localhost','[::1]'].includes(location.hostname);}

function validProxy(value){if(!value)return '';const u=new URL(value);if(u.username||u.password||u.search||u.hash)throw new Error('نشانی واسط باید بدون رمز، پارامتر و بخش انتهایی باشد');if(u.protocol!=='https:'&&!(['127.0.0.1','localhost'].includes(u.hostname)&&u.protocol==='http:'))throw new Error('واسط باید HTTPS یا نشانی محلی باشد');return u.href.replace(/\/+$/,'');}

function statsMap(stats,at){const map=new Map();for(const [key,s] of Object.entries(stats||{})){const match=key.toUpperCase().match(/^([A-Z0-9][A-Z0-9_]{0,23})[-_\/]?USDT$/);if(!match||s.isClosed===true)continue;const base=match[1].replace(/[-_/]$/,'');if(base==='USDT'||base==='RLS')continue;const lastPrice=num(s.latest,NaN),quoteVolume=num(s.volumeDst,NaN);if(!(lastPrice>0&&quoteVolume>0))continue;map.set(base,{symbol:base+'USDT',base,lastPrice,dayOpen:num(s.dayOpen),change24h:num(s.dayChange,NaN),volumeQuote:quoteVolume,volume:num(s.volumeSrc),high:num(s.dayHigh),low:num(s.dayLow),bestBid:num(s.bestBuy),bestAsk:num(s.bestSell),isClosed:false,quoteAt:at,priceAt:at})}if(!map.size)throw new ApiError('بازار تتری فعال با قیمت و حجم معتبر دریافت نشد');return map;}

function candleGridOffset(candles,intervalMs){
  const first=Number(Array.isArray(candles)&&candles.length?candles[0]?.t:NaN);
  if(!Number.isFinite(first)||!(intervalMs>0))return 0;
  return ((first%intervalMs)+intervalMs)%intervalMs;
}
function latestClosedCandleStart(tfKey,now=Date.now(),candles=null){
  const ms=TIMEFRAMES[tfKey].seconds*1000,phase=candleGridOffset(candles,ms);
  const currentBucketStart=phase+Math.floor((now-phase)/ms)*ms;
  return currentBucketStart-ms;
}
function candleSeriesNeedsRefresh(candles,tfKey,now=Date.now(),lastFetchAt=0){
  if(!Array.isArray(candles)||!candles.length)return true;
  const ms=TIMEFRAMES[tfKey].seconds*1000,last=Number(candles.at(-1)?.t)||0;
  const expected=latestClosedCandleStart(tfKey,now,candles);
  if(last>=expected)return false;
  // The missing bar is actionable only after its close. If we already fetched
  // after that close, do not hammer an illiquid market for a candle it may omit.
  const expectedCloseAt=expected+ms;
  return !lastFetchAt||lastFetchAt<expectedCloseAt;
}
function candleRefreshDue(candles,tfKey,now,lastFetchAt,mode=trafficMode){
  const ms=TIMEFRAMES[tfKey].seconds*1000;
  if(!lastFetchAt||!candles.length)return true;
  if(mode==='full')return now-lastFetchAt>=ms;
  // Reconcile once after the actual Nobitex candle closes, even if WS provided a provisional bar.
  return lastFetchAt<latestClosedCandleStart(tfKey,now,candles)+ms;
}
function catchup32(bars,k,now,fetched){
  // One delayed reconciliation after a late publication, never poll an empty interval repeatedly.
  if(!bars.length||!['5m','15m','1h','4h'].includes(k))return false;
  const expected=latestClosedCandleStart(k,now,bars),close=expected+TIMEFRAMES[k].seconds*1000;
  const short=k==='5m'||k==='15m';
  return bars.at(-1).t<expected&&fetched>=close&&fetched<close+(short?30000:60000)&&now>=close+(short?45000:90000);
}
function frameDue(coin,k){
  const meta=frameMeta.get(coin.nobitexSymbol+'|'+k),a=analysisCache.get(coin.id)?.tfMap?.[k],now=Date.now(),retryAt=Math.max(Number(meta?.retryAt)||0,Number(a?.retryAt)||0);
  if(retryAt>now)return false;
  if(!a?.candles?.length)return true;
  if(a.networkError||a.validation?.invalid)return true;
  const lastFetchAt=Math.max(Number(meta?.fetchedAt)||0,Number(a?.fetchedAt)||0);
  return candleSeriesNeedsRefresh(a.candles,k,now,lastFetchAt)||catchup32(a.candles,k,now,lastFetchAt)||candleRefreshDue(a.candles,k,now,lastFetchAt);
}

let marketHealthy=false,lastMarketAt=0,modalBusy=false,settingsDialog=null,modalRefreshAt=0;

function claimSignal(ledger,symbol,bar,now=Date.now()){const key=`N:${symbol}:1h:${bar}:long:v4`,cool='cool:'+symbol;if(ledger[key]||now-(ledger[cool]||0)<3600000)return{allowed:false,ledger};const clean=Object.fromEntries(Object.entries(ledger).filter(([,v])=>now-v<7*86400000));clean[key]=now;clean[cool]=now;return{allowed:true,ledger:clean,key};}


// ======================= Trade Journal v6 =======================
// The application does not place orders. Automatic records therefore capture
// a confirmed signal snapshot; execution price and realized outcome are user-entered.
const JOURNAL_KEY='nb6:trade-journal:v1';
function loadTradeJournal(){try{const x=JSON.parse(LS(JOURNAL_KEY)||'[]');return Array.isArray(x)?x:[]}catch(error){eventLog('خواندن دفتر معاملات ناموفق بود: '+String(error?.message||error).slice(0,140),'info');return[]}}
let tradeJournal=loadTradeJournal();
function saveTradeJournal(next){
  if(LS(JOURNAL_KEY,JSON.stringify(next))===null){uiAlert('دفتر معاملات ذخیره نشد؛ فضای ذخیره‌سازی برنامه را بررسی کنید یا نسخهٔ پشتیبان بگیرید.');return false;}
  tradeJournal=next;return true;
}
function tradeContext(coin,record,decision){
  const gates=list=>(list||[]).map(({name,need,val,ok,hard})=>({name,need,val,ok,hard}));
  const frames=Object.fromEntries(Object.entries(record.tfMap||{}).map(([tf,f])=>{
    const metrics=Object.fromEntries(Object.entries(f?.metrics||{}).filter(([,v])=>v===null||['number','string','boolean'].includes(typeof v)));
    const bar=f?.candles?.at(-1);
    return [tf,{source:f?.source??null,ready:!!f?.ready,trendScore:f?.trendScore??null,reversalScore:f?.reversalScore??null,
      dataQuality:f?.dataQuality??null,candlesCount:f?.candlesCount??f?.candles?.length??null,fetchedAt:f?.fetchedAt??null,
      analysisAsOf:f?.analysisAsOf??null,lastClosed:bar?{t:bar.t,o:bar.o,h:bar.h,l:bar.l,c:bar.c,v:bar.v}:null,metrics}];
  }));
  const op=opportunityState.get(coin.id);
  const matching=op?.analysis?.snapshotId&&op.analysis.snapshotId===record.snapshotId;
  const context={version:1,source:'Nobitex',quoteCurrency:'USDT',name:coin.name??null,rank:coin.rank??null,marketRank:coin.marketRank??null,
    market:{price:coin.price??null,priceAt:coin.priceAt??null,bestBid:coin.bestBid??null,bestAsk:coin.bestAsk??null,quoteAt:coin.quoteAt??null,
      volume24h:coin.volume??null,change24h:coin.change24h??null,high24h:coin.high24h??null,low24h:coin.low24h??null,dayOpen:coin.dayOpen??null,closed:coin.marketClosed===true},
    orderBook:coin.orderBook&&Date.now()-coin.orderBook.at<30000?{...coin.orderBook}:null,
    frames,decision:{category:decision.category??null,title:decision.title??null,why:decision.why??null,technical:gates(decision.rows),risk:gates(decision.risks)},
    opportunity:matching?{state:op.state,strategy:op.strategy,executionEligible:op.executionEligible===true,reasons:op.reasons||[]}:null,
    costs:{confirmed:prefs.costAssumptionsConfirmed===true,feeRate:prefs.feeRate,sellFeeRate:prefs.sellFeeRate,slippageRate:prefs.slippageRate,minVolume:prefs.minVolume,maxSpread:prefs.maxSpread,minRR:prefs.minRR}};
  return JSON.parse(JSON.stringify(context));
}
function captureTradeSnapshot(coin,record,signalKey){
  const old=tradeJournal.find(x=>x.signalKey===signalKey);
  if(old)return old;
  const h1=record.tfMap?.['1h'],h4=record.tfMap?.['4h'],m1=h1?.metrics,m4=h4?.metrics,r=record.risk;
  let hist=null,histPrev=null;try{const z=macdSeries(h1.candles.map(c=>c.c));hist=z.hist.at(-1);histPrev=z.hist.at(-2)}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}
  const decision=computeDecision(coin,record);
  const snap={
    id:'J'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),
    signalKey,symbol:coin.nobitexSymbol,base:coin.symbol,at:Date.now(),
    status:'سیگنال تأییدشده؛ اجرای واقعی ثبت نشده',
    context:tradeContext(coin,record,decision),
    snapshotId:record.snapshotId||null,snapshotMeta:record.snapshotMeta||null,riskSnapshot:{snapshotId:record?.snapshotId||null,entry:r?.entry??null,stopLoss:r?.stopLoss??null,target:r?.takeProfit??null,ceiling:r?.ceiling??null,spread:r?.spread??null,rrNet:r?.rrNet??null,tfKey:r?.tfKey??null,available:!!r},trendScore:record.mtf?.trendScore??null,entryReference:r?.entry??null,
    stopLoss:r?.stopLoss??null,target:r?.takeProfit??null,rrNet:r?.rrNet??null,
    entryQuality:decision.entryQuality,
    six:{
      ema:!!(m1&&m1.ema9>m1.ema20),
      rsi:!!(m1&&m1.rsi>=50&&m1.rsi<=68),
      macd:!!(m1&&m1.macd>m1.signal&&hist>0&&hist>histPrev),
      ichimoku:!!(m1&&m1.lastClose>m1.cloudTop),
      adx:!!(m4&&m4.adx>=RULES.adxMin&&m4.plusDI>m4.minusDI),
      supportResistance:decision.risks.filter(x=>['حمایت ساختاری','فضای سود تا مقاومت'].includes(x.name)&&x.ok===true).length===2
    },
    indicators:{
      ema9:m1?.ema9??null,ema20:m1?.ema20??null,ema50:m1?.ema50??null,
      rsi:m1?.rsi??null,macd:m1?.macd??null,macdSignal:m1?.signal??null,
      macdHist:hist,macdHistPrev:histPrev,adx:m4?.adx??null,
      plusDI:m4?.plusDI??null,minusDI:m4?.minusDI??null,
      support:m1?.support??null,resistance:r?.ceiling??m1?.resistance??null
    },
    actualEntry:null,actualExit:null,outcome:'ثبت‌نشده',pnl:null,notes:''
  };
  return JSON.parse(JSON.stringify(snap));
}
async function registerPurchasedTrade(coin,record){
  const risk=record?.risk;if(!risk||!(risk.entry>0&&risk.stopLoss>0&&risk.takeProfit>0)){uiAlert('سطوح پیشنهادی معتبر نیستند؛ تحلیل را تازه‌سازی کنید.');return;}
  if(tradeJournal.length>=500){uiAlert('دفتر به سقف ۵۰۰ رکورد رسیده است؛ ابتدا پشتیبان بگیرید و در صورت نیاز رکوردی را حذف کنید.');return;}
  const signalKey='MANUAL:'+coin.nobitexSymbol+':'+Date.now()+':'+Math.random().toString(36).slice(2,7);
  const x=captureTradeSnapshot(coin,record,signalKey);
  const entryRaw=await uiPrompt('قیمت واقعی خرید اجراشده در نوبیتکس (USDT):',String(x.entryReference));if(entryRaw===null)return;
  const actualEntry=Number(entryRaw);if(!(actualEntry>0&&Number.isFinite(actualEntry))){uiAlert('قیمت واقعی خرید باید عددی بزرگ‌تر از صفر باشد.');return;}
  x.manualPurchase=true;x.actualEntry=actualEntry;x.status='خرید واقعی ثبت شده؛ سفارش OCO نیازمند ثبت در صرافی است';
  x.ocoTarget=x.target;x.ocoStopTrigger=x.stopLoss;x.ocoStopLimit=x.stopLoss;
  x.purchaseAt=Date.now();x.outcome='باز';
  if(!saveTradeJournal([x,...tradeJournal]))return;
  journalDialog();
  eventLog(`${coin.symbol}: خرید واقعی در دفتر معاملات ثبت شد؛ قیمت اجرا ${actualEntry}`,'signal');
}
function journalDialog(){
  let d=document.getElementById('tradeJournalDialog');
  if(!d){d=document.createElement('dialog');d.id='tradeJournalDialog';d.className='v4-dialog';document.body.append(d);}
  const rows=tradeJournal.map((x,i)=>({x,i})).filter(({x})=>x.manualPurchase).map(({x,i})=>`<tr><td>${i+1}</td><td>${escapeHTML(x.base||x.symbol||'—')}</td><td title="${escapeHTML(x.snapshotId||'')}" style="font-family:monospace;font-size:.62rem;direction:ltr">${escapeHTML((x.snapshotId||'—').slice(0,10))}</td><td>${new Date(x.purchaseAt||x.at).toLocaleString('fa-IR')}</td><td>${Number.isFinite(Number(x.actualEntry))?escapeHTML(String(x.actualEntry)):'—'}</td><td>${Number.isFinite(Number(x.ocoTarget??x.target))?escapeHTML(String(x.ocoTarget??x.target)):'—'}</td><td>${Number.isFinite(Number(x.ocoStopTrigger??x.stopLoss))?escapeHTML(String(x.ocoStopTrigger??x.stopLoss)):'—'}</td><td>${Number.isFinite(Number(x.ocoStopLimit??x.stopLoss))?escapeHTML(String(x.ocoStopLimit??x.stopLoss)):'—'}</td><td>${escapeHTML(x.outcome||'باز')}</td><td>${Number.isFinite(Number(x.pnl))?Number(x.pnl).toFixed(8):'—'}</td><td style="white-space:nowrap"><button type="button" class="refresh-btn" data-journal-oco="${i}">ویرایش OCO</button> <button type="button" class="refresh-btn" data-journal-result="${i}">ثبت فروش/نتیجه</button> <button type="button" class="refresh-btn" data-journal-delete="${i}" style="background:#a52a2a">حذف</button></td></tr>`).join('');
  d.innerHTML=`<h3>دفتر معاملات واقعی</h3>
  <p>هر ردیف پس از خرید واقعی و با فشردن دکمه ثبت خرید ایجاد می‌شود. هدف فروش و دو قیمت سفارش حد ضرر OCO از سطوح پیشنهادی تحلیل مقداردهی اولیه می‌شوند؛ ثبت سفارش در صرافی همچنان دستی است.</p>
  <div style="max-height:55vh;overflow:auto"><table><thead><tr><th>#</th><th>ارز</th><th>Snapshot</th><th>زمان خرید</th><th>قیمت واقعی خرید</th><th>هدف فروش OCO</th><th>فعال‌سازی حد ضرر</th><th>قیمت سفارش حد ضرر</th><th>وضعیت</th><th>P/L (USDT)</th><th>عملیات</th></tr></thead><tbody>${rows||'<tr><td colspan="11">هنوز خریدی به‌صورت دستی ثبت نشده است.</td></tr>'}</tbody></table></div>
  <div class="v4-actions journal-actions"><button type="button" id="journalExport">خروجی CSV</button><button type="button" id="journalBackup">پشتیبان JSON</button><button type="button" id="journalRestore">بازیابی پشتیبان</button><input type="file" id="journalRestoreFile" accept="application/json,.json" hidden><button type="button" id="journalClose">بستن</button></div>`;
  d.querySelector('#journalClose').onclick=()=>d.close();d.querySelector('#journalExport').onclick=exportTradeJournal;
  d.querySelector('#journalBackup').onclick=backupTradeJournal;
  d.querySelector('#journalRestore').onclick=()=>d.querySelector('#journalRestoreFile').click();
  d.querySelector('#journalRestoreFile').onchange=e=>restoreTradeJournal(e.target.files?.[0]);
  d.querySelectorAll('[data-journal-oco]').forEach(b=>b.onclick=async()=>{
    const x=tradeJournal[Number(b.dataset.journalOco)];if(!x)return;
    const ask=(label,current)=>uiPrompt(label,current==null?'':String(current));
    const target=await ask('قیمت هدف فروش OCO (USDT):',x.ocoTarget??x.target);if(target===null)return;
    const trigger=await ask('قیمت فعال‌سازی حد ضرر (Stop Trigger) (USDT):',x.ocoStopTrigger??x.stopLoss);if(trigger===null)return;
    const limit=await ask('قیمت سفارش حد ضرر (Stop Limit) (USDT):',x.ocoStopLimit??x.stopLoss);if(limit===null)return;
    const t=Number(target),tr=Number(trigger),l=Number(limit);if(!(t>0&&tr>0&&l>0&&[t,tr,l].every(Number.isFinite))){uiAlert('هر سه قیمت OCO باید عددی معتبر و بزرگ‌تر از صفر باشند.');return;}
    if(saveTradeJournal(tradeJournal.map(y=>y.id===x.id?{...y,ocoTarget:t,ocoStopTrigger:tr,ocoStopLimit:l,status:'قیمت‌های OCO در دفتر ثبت شد؛ کنترل ثبت در صرافی با کاربر است'}:y)))journalDialog();
  });
  d.querySelectorAll('[data-journal-result]').forEach(b=>b.onclick=async()=>{
    const x=tradeJournal[Number(b.dataset.journalResult)];if(!x)return;
    const exit=await uiPrompt('قیمت واقعی فروش اجراشده (USDT):',x.actualExit??'');if(exit===null)return;
    const qty=await uiPrompt('مقدار دارایی فروخته‌شده:',x.quantity??'');if(qty===null)return;
    const fee=await uiPrompt('مجموع کارمزد خرید و فروش پرداختی (USDT):',x.fees??'0');if(fee===null)return;
    const ex=Number(exit),q=Number(qty),fees=Number(fee),en=Number(x.actualEntry);
    if(!(en>0&&ex>0&&q>0&&fees>=0&&[en,ex,q,fees].every(Number.isFinite))){uiAlert('قیمت‌ها و مقدار باید مثبت و کارمزد صفر یا بیشتر باشد.');return;}
    const pnl=(ex-en)*q-fees;
    if(saveTradeJournal(tradeJournal.map(y=>y.id===x.id?{...y,actualExit:ex,quantity:q,fees,pnl,outcome:pnl>0?'سودآور':pnl<0?'زیان‌ده':'سربه‌سر',status:'فروش ثبت شد',exitAt:Date.now()}:y)))journalDialog();
  });
  d.querySelectorAll('[data-journal-delete]').forEach(b=>b.onclick=async()=>{
    const index=Number(b.dataset.journalDelete),x=tradeJournal[index];if(!x)return;
    if(!await uiConfirm(`رکورد ${x.base||x.symbol} از دفتر معاملات حذف شود؟ این کار قابل بازگشت نیست.`))return;
    if(saveTradeJournal(tradeJournal.filter(y=>y.id!==x.id)))journalDialog();
  });
  if(!d.open)d.showModal();
}
function backtestMetrics(trades,initialCapital){
  const wins=trades.filter(t=>t.pnl>0),losses=trades.filter(t=>t.pnl<0),grossWin=wins.reduce((s,t)=>s+t.pnl,0),grossLoss=Math.abs(losses.reduce((s,t)=>s+t.pnl,0));
  let equity=initialCapital,peak=initialCapital,maxDD=0;const curve=[equity];
  for(const t of trades){equity+=t.pnl;peak=Math.max(peak,equity);maxDD=Math.max(maxDD,peak>0?(peak-equity)/peak:0);curve.push(equity)}
  return{trades:trades.length,winRate:trades.length?wins.length/trades.length*100:null,profitFactor:grossLoss>0?grossWin/grossLoss:(grossWin>0?Infinity:null),maxDrawdown:maxDD*100,expectancyR:trades.length?trades.reduce((s,t)=>s+t.rMultiple,0)/trades.length:null,expectancyPct:trades.length?trades.reduce((s,t)=>s+t.pnlPercent,0)/trades.length:null,netPnl:equity-initialCapital,finalEquity:equity};
}
function backtestStopFillPrice(openPrice,lowPrice,stopPrice){if(![openPrice,lowPrice,stopPrice].every(Number.isFinite))return null;return (openPrice<=stopPrice||lowPrice<=stopPrice)?Math.min(openPrice,stopPrice):null;}
function backtestBarClose(bar){return bar.t+3600000;}
async function runHistoricalBacktest(coin,record,stopTf='1h'){
  const now=Date.now();
  const h1=dropOpenCandleStrict(record?.tfMap?.['1h']?.candles||[],'1h',now),h4=dropOpenCandleStrict(record?.tfMap?.['4h']?.candles||[],'4h',now);
  if(h1.length<140||h4.length<90)throw new Error('برای بک‌تست پایه حداقل ۱۴۰ کندل ۱H و ۹۰ کندل ۴H لازم است.');
  const capitalStart=prefs.capital,spread=Math.max(0,prefs.maxSpread),halfSpread=spread/2,fee=prefs.feeRate,slip=prefs.slippageRate;
  const trades=[];let i=100,equity=capitalStart,checked=0,passed=0;
  const rejections=new Map();
  while(i<h1.length-2){
    if((i%16)===0)await new Promise(resolve=>setTimeout(resolve,0));
    const bar=h1[i],asOf=backtestBarClose(bar);
    const h1Window=h1.slice(0,i+1),h4Window=h4.filter(x=>x.t+14400000<=asOf);
    if(h4Window.length<80){i++;continue;}
    const a1=analyzeTimeframe(h1Window,'1h','Backtest',asOf),a4=analyzeTimeframe(h4Window,'4h','Backtest',asOf);
    if(!a1.ready||!a4.ready){i++;continue;}
    const close=bar.c,simCoin={...coin,price:close,bestAsk:close*(1+halfSpread),bestBid:close*(1-halfSpread),quoteAt:asOf,priceAt:asOf,volume:h1.slice(Math.max(0,i-23),i+1).reduce((s,x)=>s+x.v*x.c,0),marketClosed:false};
    const simRecord={tfMap:{'1h':a1,'4h':a4},historicalAsOf:asOf,backtestMode:true,stopTf};
    finalizeRecord(simCoin,simRecord);
    const dec=computeDecision(simCoin,simRecord);
    checked++;
    if(dec.cls!=='good'||!simRecord.mtf?.eligible){
      const cause=dec.rows?.find(r=>r.hard!==false&&r.ok!==true)?.name||simRecord.mtf?.blockReasons?.[0]||'شروط روند و ریسک';
      rejections.set(cause,(rejections.get(cause)||0)+1);i++;continue;
    }
    passed++;
    const next=h1[i+1];if(!next||!(next.o>0)){i++;continue;}
    const rawEntry=next.o*(1+halfSpread),fillEntry=rawEntry*(1+slip)/(1-fee);
    simCoin.bestAsk=rawEntry;simCoin.bestBid=next.o*(1-halfSpread);simCoin.price=next.o;simCoin.quoteAt=next.t;
    const risk=computeRisk(simCoin,simRecord,stopTf);
    const gapTooLarge=!risk||Math.abs(risk.entry-a1.lastClose)>2*risk.atr;
    const supportDistance=risk?.support>0?(risk.entry-risk.support)/risk.entry*100:Infinity;
    const resistanceRoom=risk?.ceiling>risk?.entry?(risk.ceiling-risk.entry)/risk.entry*100:0;
    const stopTooWide=risk&&((risk.entry-risk.stopLoss)/risk.entry)>.08;
    if(!risk||gapTooLarge||risk.spread>prefs.maxSpread||risk.stopLoss>=fillEntry||risk.takeProfit<=fillEntry||risk.rrNet<prefs.minRR||supportDistance>3||resistanceRoom<=1||stopTooWide||simCoin.volume<prefs.minVolume||!(equity>0)){i++;continue;}
    const unitRiskNet=risk.netRisk;
    if(!(unitRiskNet>0)){i++;continue;}
    const qty=Math.min((equity*prefs.riskPct)/unitRiskNet,equity/fillEntry);if(!(qty>0)){i++;continue;}
    let exitPrice=null,exitIndex=i+1,exitReason='افق ۷۲ کندل';
    const end=Math.min(h1.length-1,i+72);
    for(let j=i+1;j<=end;j++){
      const f=h1[j],stopFill=backtestStopFillPrice(f.o,f.l,risk.stopLoss),hitStop=stopFill!==null,hitTarget=f.h>=risk.takeProfit;
      if(hitStop&&hitTarget){exitPrice=stopFill;exitIndex=j;exitReason=f.o<risk.stopLoss?'گپ زیر حد ضرر (پرشدن روی Open؛ اولویت محافظه‌کارانه)':'حد ضرر (اولویت محافظه‌کارانه در برخورد هم‌زمان)';break;}
      if(hitStop){exitPrice=stopFill;exitIndex=j;exitReason=f.o<risk.stopLoss?'گپ زیر حد ضرر (پرشدن روی Open)':'حد ضرر';break;}
      if(hitTarget){exitPrice=risk.takeProfit;exitIndex=j;exitReason='هدف سود';break;}
    }
    if(exitPrice==null){exitPrice=h1[end].c;exitIndex=end;}
    const sellNet=exitPrice*(1-halfSpread)*(1-slip)*(1-(prefs.sellFeeRate??fee)),pnl=(sellNet-fillEntry)*qty;
    // Intrabar order is unknown. Keep the slot occupied until the exit bar closes.
    trades.push({entryAt:next.t,exitAt:backtestBarClose(h1[exitIndex]),entry:fillEntry,exit:exitPrice,stopLoss:risk.stopLoss,target:risk.takeProfit,qty,pnl,pnlPercent:pnl/(qty*fillEntry)*100,rMultiple:pnl/(unitRiskNet*qty),reason:exitReason,stopTf,equityBefore:equity});
    equity+=pnl;
    i=Math.max(i+1,exitIndex+1);
  }
  if(!checked)throw new Error('هیچ پنجره هم‌زمان و معتبر ۱H و ۴H برای ارزیابی موجود نیست؛ پوشش و فاصله کندل‌ها را بررسی کنید.');
  const firstBlock=[...rejections].sort((a,b)=>b[1]-a[1])[0];
  return{stopTf,checked,passed,firstBlock,assumptions:{spreadPct:spread*100,spreadModel:'اسپرد ثابت برابر سقف تنظیم‌شده کاربر؛ دفتر سفارش تاریخی در کش وجود ندارد',feePct:fee*100,sellFeePct:(prefs.sellFeeRate??fee)*100,slippagePct:slip*100,horizonHours:72,capitalModel:'ریسک درصدی از Equity جاری با به‌روزرسانی پس از هر معامله؛ بدون موقعیت هم‌زمان',entry:'ورود روی Open کندل ۱H بعد از سیگنال با spread/fee/slippage',sameBarRule:'اگر TP و SL در یک کندل لمس شوند، SL مقدم فرض می‌شود',entryTrigger:'این آزمون دروازه پایه ۱H/۴H را می‌سنجد؛ ماشه مستقل ۱۵m/۵m در تاریخچه OHLCV ذخیره‌شده بازسازی نشده است',referenceBars:h1.length,independentOutOfSample:false,orderBookDepthIncluded:false,stopFrame:stopTf},trades,metrics:backtestMetrics(trades,capitalStart)};
}
function renderBacktestResult(label,result){const m=result.metrics,fmt=v=>v==null?'—':Number.isFinite(v)?v.toFixed(2):'∞';return `<section class="backtest-result"><h4>${label}</h4><p>آزمون تکمیل شد: ${result.checked} پنجره معتبر، ${result.passed} عبور از شروط پایه.${m.trades?'':' هیچ معامله‌ای مطابق شروط ثبت نشد؛ نرخ برد قابل محاسبه نیست.'}${result.firstBlock?' پرتکرارترین مانع اولیه: '+escapeHTML(result.firstBlock[0])+' ('+result.firstBlock[1]+')':''}</p><div class="backtest-metrics"><span>تعداد معاملات <b>${m.trades}</b></span><span>Win Rate <b>${m.trades?fmt(m.winRate)+'٪':'—'}</b></span><span>Profit Factor <b>${m.trades?fmt(m.profitFactor):'—'}</b></span><span>Max Drawdown <b>${fmt(m.maxDrawdown)}٪</b></span><span>Expectancy <b>${m.trades?fmt(m.expectancyR)+'R':'—'}</b></span><span>خالص P/L <b>${fmt(m.netPnl)} USDT</b></span></div><p>فرض اسپرد ${fmt(result.assumptions.spreadPct)}٪، کارمزد خرید ${fmt(result.assumptions.feePct)}٪، فروش ${fmt(result.assumptions.sellFeePct)}٪ و لغزش هر سمت ${fmt(result.assumptions.slippagePct)}٪. دوره داده: ${result.assumptions.referenceBars} کندل ۱H. ${result.assumptions.entryTrigger}</p></section>`;}
function aggregatePortfolioTrades(symbolTrades,initialCapital,maxConcurrent=3,riskPct=prefs.riskPct){
  const events=[];symbolTrades.forEach((row,index)=>{for(const trade of row.trades){const id=`${row.symbol}:${index}:${trade.entryAt}:${trade.exitAt}`;events.push({at:trade.entryAt,type:'entry',id,trade,symbol:row.symbol},{at:trade.exitAt,type:'exit',id,trade,symbol:row.symbol});}});
  events.sort((a,b)=>a.at-b.at||(a.type===b.type?0:a.type==='exit'?-1:1));
  let equity=initialCapital,peak=initialCapital,maxConcurrentSeen=0,skipped=0;
  const open=new Map(),closed=[];
  for(const event of events){
    if(event.type==='entry'){
      if(open.size>=maxConcurrent){skipped++;continue;}
      const riskCash=equity*riskPct/maxConcurrent;
      open.set(event.id,{...event,riskCash,equityAtEntry:equity});maxConcurrentSeen=Math.max(maxConcurrentSeen,open.size);
    }else{
      const position=open.get(event.id);if(!position)continue;open.delete(event.id);
      const pnl=position.riskCash*position.trade.rMultiple;
      const before=equity;equity+=pnl;peak=Math.max(peak,equity);
      closed.push({...position.trade,symbol:position.symbol,pnl,pnlPercent:before>0?pnl/before*100:0,equityBefore:before,portfolioRiskCash:position.riskCash});
    }
  }
  return {trades:closed,metrics:backtestMetrics(closed,initialCapital),symbols:[...new Set(closed.map(t=>t.symbol))],maxConcurrentSeen,skippedByConcurrency:skipped};
}
let testGeneration=0;
function presentTest(out){out.scrollIntoView({block:'nearest',inline:'nearest'});}
async function testHistory(coin,record,tf,min){
  let bars=dropOpenCandleStrict(record?.tfMap?.[tf]?.candles||[],tf);
  if(bars.length<min){
    const fetched=await fetchTimeframe(coin,tf,45,true);
    if(fetched.candles.length>bars.length)bars=fetched.candles;
    if(bars.length<min)throw new Error(`${tf}: ${bars.length} از ${min} کندل لازم. ${fetched.error||'تاریخچه کافی موجود نیست.'}`);
  }
  return bars;
}
async function checkMarketIndicators(coin,record){
  const out=$('indicatorParityResults'),btn=$('indicatorParityBtn'),token=testGeneration;
  btn.disabled=true;out.textContent='در حال دریافت کندل و تطبیق اندیکاتورها…';presentTest(out);
  try{
    const bars=await testHistory(coin,record,'1h',80);
    if(token!==testGeneration)return;
    const x=runIndicatorParityChecks(bars);
    out.innerHTML=`<b>${escapeHTML(coin.symbol)} · ${bars.length} کندل بسته ۱H · ${x.pass?'تطبیق موفق':'اختلاف عددی'} (${x.results.length} سری)</b><details><summary>جزئیات اختلاف با مرجع داخلی</summary>${x.results.map(r=>`${r.name}: ${r.max.toExponential(2)} (${r.count} مقدار)`).join('<br>')}</details><small>${x.reference}</small>`;
  }catch(e){if(token===testGeneration)out.textContent='تطبیق اجرا نشد: '+e.message;}
  finally{if(token===testGeneration){btn.disabled=false;presentTest(out);}}
}
async function runBacktestPair(coin,record){
  const out=$('historicalBacktestResults'),btn=$('runBacktestBtn'),token=testGeneration;
  btn.disabled=true;out.textContent='در حال بررسی تاریخچه ساعتی…';presentTest(out);
  try{
    const hourly=await testHistory(coin,record,'1h',140);
    if(token!==testGeneration)return;
    const fourHours=await testHistory(coin,record,'4h',90);
    if(token!==testGeneration)return;
    const frozen={tfMap:{'1h':{candles:hourly},'4h':{candles:fourHours}}};
    out.textContent='در حال محاسبه با حد ضرر ۱H…';
    const one=await runHistoricalBacktest(coin,frozen,'1h');
    if(token!==testGeneration)return;
    out.textContent='در حال محاسبه با حد ضرر ۴H…';
    const four=await runHistoricalBacktest(coin,frozen,'4h');
    if(token!==testGeneration)return;
    out.innerHTML=renderBacktestResult('حد ضرر مبتنی بر ۱H',one)+renderBacktestResult('حد ضرر مبتنی بر ۴H',four)+'<p class="backtest-note">این مقایسه فقط شروط پایه ساعتی را می‌سنجد؛ ماشه ۵ و ۱۵ دقیقه، عمق بازار و لغزش متغیر بازسازی نشده‌اند.</p>';
  }catch(e){if(token===testGeneration)out.textContent='بک‌تست اجرا نشد: '+e.message;}
  finally{if(token===testGeneration){btn.disabled=false;out.scrollIntoView({block:'start'});}}
}
async function runPortfolioBacktest(){
  const out=$('portfolioBacktestResults');if(!out)return;
  const candidates=allCoins.map(coin=>({coin,record:analysisCache.get(coin.id)})).filter(x=>x.record?.tfMap?.['1h']?.candles?.length>=140&&x.record?.tfMap?.['4h']?.candles?.length>=90).sort((a,b)=>(b.coin.volume||0)-(a.coin.volume||0)).slice(0,12);
  if(candidates.length<2){out.textContent='برای آزمون چندنمادی، دست‌کم دو نماد با تاریخچه معتبر در کش محلی لازم است. ابتدا اسکن کامل را اجرا کنید.';return;}
  out.textContent=`آزمون پرتفوی برای ${candidates.length} نماد در حال اجراست…`;
  try{
    const [oneRows,fourRows]=await Promise.all([['1h'],['4h']].map(async ([tf])=>{const rows=[];for(const {coin,record} of candidates){const result=await runHistoricalBacktest(coin,record,tf);rows.push({symbol:coin.symbol,trades:result.trades,checked:result.checked});}return rows;}));
    const one=aggregatePortfolioTrades(oneRows,prefs.capital,3,prefs.riskPct),four=aggregatePortfolioTrades(fourRows,prefs.capital,3,prefs.riskPct);
    const render=(label,p,rows)=>`<section class="backtest-result"><h4>${label}</h4><p>آزمون تکمیل شد: ${rows.reduce((n,r)=>n+r.checked,0)} پنجره معتبر در مجموع نمادها.${p.metrics.trades?'':' هیچ معامله‌ای ثبت نشد؛ نرخ برد قابل محاسبه نیست.'}</p><div class="backtest-metrics"><span>تعداد معاملات <b>${p.metrics.trades}</b></span><span>Win Rate <b>${p.metrics.trades?p.metrics.winRate.toFixed(2)+'٪':'—'}</b></span><span>Profit Factor <b>${p.metrics.profitFactor==null?'—':Number.isFinite(p.metrics.profitFactor)?p.metrics.profitFactor.toFixed(2):'∞'}</b></span><span>Max Drawdown <b>${p.metrics.maxDrawdown.toFixed(2)}٪</b></span><span>Expectancy <b>${p.metrics.trades?p.metrics.expectancyR.toFixed(2)+'R':'—'}</b></span><span>خالص P/L <b>${p.metrics.netPnl.toFixed(2)} USDT</b></span></div><p>نمادهای معامله‌شده: ${p.symbols.length} از ${candidates.length}؛ حداکثر موقعیت هم‌زمان: ${p.maxConcurrentSeen}/3؛ موقعیت‌های حذف‌شده به‌علت سقف هم‌زمانی: ${p.skippedByConcurrency}</p></section>`;
    out.innerHTML=render('پرتفوی چندنمادی؛ حد ضرر ۱H',one,oneRows)+render('پرتفوی چندنمادی؛ حد ضرر ۴H',four,fourRows)+`<p class="backtest-note">این برآورد روی ${candidates.length} نماد دارای تاریخچه محلی اجرا شده و حداکثر ۳ موقعیت هم‌زمان با تقسیم بودجه ریسک میان آن‌ها را فرض می‌کند. طول داده هر نماد محدود به کش موجود (حداکثر حدود ۵۰۰ کندل ۱H) است؛ ماشه ۵/۱۵ دقیقه‌ای، عمق دفتر سفارش، لغزش متغیر و اعتبارسنجی خارج از نمونه بازسازی نشده‌اند. این نتیجه برای اثبات سودآوری یا پیش‌بینی نرخ برد آینده کافی نیست.</p>`;
  }catch(error){out.textContent='آزمون چندنمادی اجرا نشد: '+String(error?.message||error);eventLog('بک‌تست چندنمادی: '+String(error?.message||error));}
}
function runIndicatorParityChecks(marketBars=null){
  const vals=marketBars?marketBars.map(b=>b.c):Array.from({length:240},(_,i)=>100+Math.sin(i*.17)*4+i*.035+Math.cos(i*.037)*1.2);
  const bars=marketBars||vals.map((c,i)=>{const p=vals[Math.max(0,i-1)];return{t:1700000000000+i*3600000,o:p,h:Math.max(p,c)+.6,l:Math.min(p,c)-.5,c,v:100+i%17}});
  const maxDiff=(a,b)=>{let m=0,n=0;for(let i=0;i<Math.min(a.length,b.length);i++)if(Number.isFinite(a[i])&&Number.isFinite(b[i])){m=Math.max(m,Math.abs(a[i]-b[i]));n++}return{max:m,count:n}};
  const refEMA=(v,p)=>{const out=Array(v.length).fill(null);if(v.length<p)return out;let seed=0;for(let i=0;i<p;i++)seed+=v[i];let e=seed/p;out[p-1]=e;const alpha=2/(p+1);for(let i=p;i<v.length;i++){e=e+alpha*(v[i]-e);out[i]=e}return out};
  const refRSI=(v,p=14)=>{const out=Array(v.length).fill(null);if(v.length<=p)return out;let up=0,down=0;for(let i=1;i<=p;i++){const d=v[i]-v[i-1];up+=d>0?d:0;down+=d<0?-d:0}up/=p;down/=p;for(let i=p;i<v.length;i++){if(i>p){const d=v[i]-v[i-1];up=(up*(p-1)+(d>0?d:0))/p;down=(down*(p-1)+(d<0?-d:0))/p}out[i]=down===0?(up===0?50:100):100-100/(1+up/down)}return out};
  const refTR=(b)=>b.map((x,i)=>i===0?x.h-x.l:Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)));
  const refATR=(b,p=14)=>{const tr=refTR(b),out=Array(b.length).fill(null);if(b.length<p)return out;let x=tr.slice(0,p).reduce((a,z)=>a+z,0)/p;out[p-1]=x;for(let i=p;i<tr.length;i++){x=(x*(p-1)+tr[i])/p;out[i]=x}return out};
  const refMACD=(v)=>{const fast=refEMA(v,12),slow=refEMA(v,26),line=Array(v.length).fill(null),signal=Array(v.length).fill(null),hist=Array(v.length).fill(null);let first=-1;for(let i=0;i<v.length;i++){if(fast[i]!=null&&slow[i]!=null){line[i]=fast[i]-slow[i];if(first<0)first=i}}if(first>=0){const raw=line.slice(first).filter(Number.isFinite),sig=refEMA(raw,9);for(let i=0;i<sig.length;i++)signal[first+i]=sig[i]}for(let i=0;i<v.length;i++)if(line[i]!=null&&signal[i]!=null)hist[i]=line[i]-signal[i];return{macd:line,signal,hist}};
  const refADX=(b,p=14)=>{const n=b.length,adx=Array(n).fill(null),plus=Array(n).fill(null),minus=Array(n).fill(null),dx=[];if(n<p*2)return{adx,plus,minus};let trSm=0,posSm=0,negSm=0;for(let i=1;i<n;i++){const up=b[i].h-b[i-1].h,dn=b[i-1].l-b[i].l,tr=refTR([b[i-1],b[i]])[1],pos=up>dn&&up>0?up:0,neg=dn>up&&dn>0?dn:0;if(i<=p){trSm+=tr;posSm+=pos;negSm+=neg}else{trSm=trSm-trSm/p+tr;posSm=posSm-posSm/p+pos;negSm=negSm-negSm/p+neg}if(i>=p){const pdi=trSm?100*posSm/trSm:0,mdi=trSm?100*negSm/trSm:0;plus[i]=pdi;minus[i]=mdi;dx.push({i,value:pdi+mdi?100*Math.abs(pdi-mdi)/(pdi+mdi):0})}}if(dx.length>=p){let v=dx.slice(0,p).reduce((a,z)=>a+z.value,0)/p;adx[dx[p-1].i]=v;for(let j=p;j<dx.length;j++){v=(v*(p-1)+dx[j].value)/p;adx[dx[j].i]=v}}return{adx,plus,minus}};
  const refIchi=(b,periods=[9,26,52])=>{const calc=p=>{const o=Array(b.length).fill(null);for(let i=p-1;i<b.length;i++){let hi=-Infinity,lo=Infinity;for(let j=i-p+1;j<=i;j++){hi=Math.max(hi,b[j].h);lo=Math.min(lo,b[j].l)}o[i]=(hi+lo)/2}return o};const tenkan=calc(periods[0]),kijun=calc(periods[1]),senkouB=calc(periods[2]),senkouA=tenkan.map((v,i)=>v==null||kijun[i]==null?null:(v+kijun[i])/2);return{tenkan,kijun,senkouA,senkouB}};
  const macd=macdSeries(vals),refMacd=refMACD(vals),adx=adxSeries(bars),refAdx=refADX(bars),ichi=ichimokuCalc(bars),refIch=refIchi(bars);
  const rows=[
    ['EMA20',emaSeries(vals,20),refEMA(vals,20)],['RSI14',rsiSeries(vals,14),refRSI(vals,14)],['ATR14',atrSeries(bars,14),refATR(bars,14)],
    ['MACD line',macd.macd,refMacd.macd],['MACD signal',macd.signal,refMacd.signal],['MACD histogram',macd.hist,refMacd.hist],
    ['ADX14',adx,refAdx.adx],['+DI14',adx.plusDI,refAdx.plus],['-DI14',adx.minusDI,refAdx.minus],
    ['Ichimoku Tenkan',ichi.tenkan,refIch.tenkan],['Ichimoku Kijun',ichi.kijun,refIch.kijun],['Ichimoku Senkou A',ichi.senkouA,refIch.senkouA],['Ichimoku Senkou B',ichi.senkouB,refIch.senkouB]
  ];
  const results=rows.map(([name,a,b])=>({name,...maxDiff(a,b)}));
  const pass=results.every(x=>x.max<=1e-9&&x.count>0);
  return{pass,results,reference:marketBars?'مقایسه با فرمول‌های مستقل داخلی روی داده واقعی همین نماد؛ نه تطبیق با یک سرویس بیرونی.':'بازمحاسبه مستقل با فرمول‌های مرجع درون‌برنامه‌ای روی داده مصنوعی قطعی؛ این آزمون معادل تطبیق با TA-Lib/TradingView یا آزمون داده بازار نیست.'};
}

async function downloadBlob(filename,blob){
  if(isNativeAndroid()){
    try{
      if(blob.size>32*1024*1024)throw Error('حجم فایل از سقف ۳۲ مگابایت بیشتر است.');
      const text=new TextDecoder('utf-8',{ignoreBOM:true}).decode(await blob.arrayBuffer());
      if(!blob.size)throw Error('گزارش خالی است.');
      const result=await window.NobitexNativeBridge.saveReport(filename,text);
      if(result?.saved)uiToast(result.bytes?`فایل بررسی شد: ${result.bytes} بایت.`:'فایل در مسیر انتخابی ذخیره شد.');
    }catch(error){await uiAlert('ذخیرهٔ خروجی ناموفق: '+(error?.message||error));}
    return;
  }
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function backupTradeJournal(){
  const payload={format:'nobitex-trade-journal',version:1,exportedAt:new Date().toISOString(),records:tradeJournal.filter(x=>x.manualPurchase)};
  downloadBlob('nobitex-trade-journal-backup.json',new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'}));
}
function normalizeImportedTrade(x){
  if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('رکورد معامله باید شیء باشد.');
  const allowed=['id','signalKey','symbol','base','at','purchaseAt','exitAt','status','snapshotId','snapshotMeta','riskSnapshot','trendScore','entryReference','stopLoss','target','ocoTarget','ocoStopTrigger','ocoStopLimit','rrNet','entryQuality','six','indicators','actualEntry','actualExit','outcome','pnl','notes','manualPurchase','quantity','fees','context'];
  for(const key of Object.keys(x))if(!allowed.includes(key))throw new Error('فیلد ناشناخته در فایل پشتیبان: '+key);
  const out={};
  const str=(k,max,required=false)=>{const v=x[k];if(v==null&&!required)return null;if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v))throw new Error('فیلد متنی نامعتبر: '+k);return v};
  const numField=(k,{min=-Number.MAX_VALUE,max=Number.MAX_VALUE,required=false}={})=>{const v=x[k];if(v==null&&!required)return null;const n=Number(v);if(!Number.isFinite(n)||n<min||n>max)throw new Error('فیلد عددی نامعتبر: '+k);return n};
  out.id=str('id',100,true);out.signalKey=str('signalKey',180)||'';out.symbol=str('symbol',40,true);out.base=str('base',24)||out.symbol;
  if(!/^[A-Z0-9][A-Z0-9_]{0,23}USDT$/.test(out.symbol))throw new Error('نماد معامله معتبر نیست.');
  out.at=numField('at',{min:0,max:Date.now()+86400000,required:true});out.purchaseAt=numField('purchaseAt',{min:0,max:Date.now()+86400000});out.exitAt=numField('exitAt',{min:0,max:Date.now()+86400000});
  out.manualPurchase=x.manualPurchase===true;if(!out.manualPurchase)throw new Error('فقط معاملات خرید دستی قابل بازیابی هستند.');
  for(const k of ['trendScore','entryReference','stopLoss','target','ocoTarget','ocoStopTrigger','ocoStopLimit','rrNet','entryQuality','actualEntry','actualExit','pnl','quantity','fees'])out[k]=numField(k,{min:k==='trendScore'||k==='entryQuality'?0:-1e15,max:1e15});
  if(!(out.actualEntry>0))throw new Error('قیمت خرید واقعی معتبر نیست.');
  out.status=str('status',240)||'بازیابی‌شده';out.snapshotId=str('snapshotId',80)||null;for(const k of ['snapshotMeta','riskSnapshot']){if(x[k]!=null){if(typeof x[k]!=='object'||Array.isArray(x[k]))throw new Error('ساختار '+k+' معتبر نیست.');out[k]=x[k]}}out.outcome=str('outcome',80)||'ثبت‌نشده';out.notes=str('notes',2000)||'';
  if(x.six!=null){if(typeof x.six!=='object'||Array.isArray(x.six))throw new Error('ساختار six نامعتبر است.');out.six={};for(const k of ['ema','rsi','macd','ichimoku','adx','supportResistance']){if(k in x.six&&typeof x.six[k]!=='boolean')throw new Error('فیلد six نامعتبر است: '+k);if(k in x.six)out.six[k]=x.six[k]}}
  if(x.indicators!=null){if(typeof x.indicators!=='object'||Array.isArray(x.indicators))throw new Error('ساختار indicators نامعتبر است.');out.indicators={};for(const k of ['ema9','ema20','ema50','rsi','macd','macdSignal','macdHist','macdHistPrev','adx','plusDI','minusDI','support','resistance'])if(k in x.indicators){const n=Number(x.indicators[k]);if(x.indicators[k]!==null&&!Number.isFinite(n))throw new Error('اندیکاتور نامعتبر: '+k);out.indicators[k]=x.indicators[k]===null?null:n}}
  if(x.context!=null){if(typeof x.context!=='object'||Array.isArray(x.context)||x.context.version!==1||JSON.stringify(x.context).length>65536)throw new Error('ساختار جزئیات معامله معتبر نیست.');out.context=x.context;}
  return out;
}
async function restoreTradeJournal(file){
  if(!file)return;
  try{
    if(file.size>5*1024*1024)throw new Error('حجم فایل پشتیبان نباید بیشتر از ۵ مگابایت باشد.');
    const data=JSON.parse(await file.text());
    if(!data||data.format!=='nobitex-trade-journal'||data.version!==1||!Array.isArray(data.records))throw new Error('ساختار یا نسخه فایل پشتیبان معتبر نیست.');
    if(data.records.length>500)throw new Error('تعداد رکوردها از سقف ۵۰۰ بیشتر است.');
    const valid=data.records.map(normalizeImportedTrade);
    if(!await uiConfirm(`${valid.length} رکورد معتبر از فایل پشتیبان بازیابی شود؟ رکوردهای هم‌شناسه جایگزین خواهند شد.`))return;
    const byId=new Map(tradeJournal.map(x=>[x.id,x]));for(const x of valid)byId.set(x.id,x);
    if(byId.size>500)throw new Error('با ادغام این پشتیبان، تعداد رکوردها از سقف ۵۰۰ عبور می‌کند.');
    const next=Array.from(byId.values()).sort((a,b)=>(b.purchaseAt||b.at||0)-(a.purchaseAt||a.at||0));
    if(saveTradeJournal(next)){journalDialog();uiAlert('بازیابی دفتر معاملات انجام شد.');}
  }catch(err){uiAlert('بازیابی ناموفق: '+err.message)}finally{const f=document.getElementById('journalRestoreFile');if(f)f.value='';}
}

function tradeJournalCSV(entries){
  const cols=['symbol','base','at','purchaseAt','exitAt','status','snapshotId','snapshotMeta','riskSnapshot','context','indicators','trendScore','entryReference','actualEntry','stopLoss','target','ocoTarget','ocoStopTrigger','ocoStopLimit','rrNet','entryQuality','ema','rsi','macd','ichimoku','adx','supportResistance','actualExit','quantity','fees','outcome','pnl','notes'];
  const dateKeys=new Set(['at','purchaseAt','exitAt']);
  const rows=[cols,...entries.filter(x=>x.manualPurchase).map(x=>cols.map(k=>dateKeys.has(k)?(x[k]!=null?new Date(x[k]).toISOString():''):k in (x.six||{})?x.six[k]:x[k]??''))];
  return csvRows(rows);
}
function csvRows(rows){
  const cell=value=>{
    const raw=typeof value==='object'?JSON.stringify(value):String(value);
    const safe=typeof value==='string'&&(/^[\s\uFEFF]*[=+@-]/.test(raw)||/^[\t\r\n]/.test(raw))?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  return '\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n');
}
function exportTradeJournal(){
  downloadBlob('nobitex-trade-journal-v7.csv',new Blob([tradeJournalCSV(tradeJournal)],{type:'text/csv;charset=utf-8'}));
}
function installJournalButton(){
  if(document.getElementById('tradeJournalBtn'))return;
  const b=document.createElement('button');b.id='tradeJournalBtn';b.type='button';b.textContent='دفتر معاملات';
  const dock=document.getElementById('mobileActions');
  if(!dock)b.style.cssText='position:fixed;bottom:18px;left:18px;z-index:900;background:#087f78;color:white;border:1px solid #35bdb0;border-radius:10px;padding:12px 16px;min-height:48px;font-weight:700;cursor:pointer;touch-action:manipulation;box-shadow:0 5px 20px #0008';
  b.onclick=journalDialog;(dock||document.body).append(b);
}

async function emitSignal(coin,record){const run=async()=>{
  // Recheck after acquiring the lock: the quote, policy or record may have changed.
  if(!scannerActive()||analysisCache.get(coin.id)!==record||coinById.get(coin.id)!==coin)return;
  // Only publishOpportunity may dispatch a confirmed entry. Waiting is UI-only.
  publishOpportunity(coin,record);
};if(navigator.locks)await navigator.locks.request('nb4:alert-ledger',run);else await run();}

function renderCostStatus(){
  const notice=$('tradeSessionAuthorizationStatus'),confirmed=prefs.costAssumptionsConfirmed===true;
  if(!notice)return;
  const percent=n=>(n*100).toLocaleString('fa-IR',{maximumFractionDigits:5})+'٪';
  const text=confirmed?`✓ هزینه‌ها تأیید شده‌اند؛ کارمزد خرید ${percent(prefs.feeRate)}، فروش ${percent(prefs.sellFeeRate)}، لغزش هر سمت ${percent(prefs.slippageRate)} و حداقل حجم روزانه ${prefs.minVolume.toLocaleString('fa-IR')} USDT. مجوز ورود هر ارز جداگانه بررسی می‌شود.`
    :'کارمزد، لغزش و حداقل حجم هنوز تأیید نشده‌اند. پایش فنی ادامه دارد؛ مجوز ورود و هشدار خرید تا تأیید شما غیرفعال‌اند.';
  if(notice.textContent!==text)notice.textContent=text;
  $('costStatus')?.classList.toggle('confirmed',confirmed);
}
function showCostReview(){
  syncPrefs();
  if(prefs.costAssumptionsConfirmed)return showSettings();
  const reviewed={...prefs};
  const d=document.createElement('dialog');d.id='costReview';d.className='v4-dialog';
  const percent=v=>Number((100*v).toPrecision(15));
  d.innerHTML=`<h3 tabindex="-1" autofocus>بررسی هزینه‌های فعلی</h3>
    <p>این مقادیر از حساب نوبیتکس خوانده نشده‌اند. فقط پس از تطبیق با شرایط واقعی معاملاتتان تأیید کنید.</p>
    <p>کارمزد خرید: <bdi dir="ltr">${percent(reviewed.feeRate)}%</bdi><br>کارمزد فروش: <bdi dir="ltr">${percent(reviewed.sellFeeRate)}%</bdi><br>لغزش هر سمت: <bdi dir="ltr">${percent(reviewed.slippageRate)}%</bdi><br>حداقل حجم روزانه: <bdi dir="ltr">${reviewed.minVolume} USDT</bdi></p>
    <p>تأیید هزینه‌ها به‌تنهایی مجوز ورود نیست.</p>
    <div class="v4-actions"><button type="button" id="saveReviewedCosts">تأیید و ذخیره همین چهار مقدار</button><button type="button" id="editCostPrefs">ویرایش تنظیمات</button><button type="button" id="cancelCostReview">انصراف</button></div>
    <p id="costReviewError" role="alert" tabindex="-1"></p>`;
  document.body.append(d);d.onclose=()=>d.remove();
  $('cancelCostReview').onclick=()=>d.close();
  // Switch dialogs in one callback so the back-stack observer never sees an empty overlay.
  $('editCostPrefs').onclick=()=>{d.close();showSettings()};
  $('saveReviewedCosts').onclick=()=>{
    try{saveCheckedPrefs({...reviewed,costAssumptionsConfirmed:true},reviewed)}
    catch(error){showSaveError(d.querySelector('#costReviewError'),error);return}
    d.close();finishSettingsSave();
  };
  d.showModal();
}
function showSaveError(node,error){
  node.textContent=error.message;node.focus();node.scrollIntoView({block:'center'});
}
function showSettings(){
  syncPrefs();const original={...prefs};
  if(!settingsDialog){settingsDialog=document.createElement('dialog');settingsDialog.id='settingsDialog';settingsDialog.className='v4-dialog';document.body.append(settingsDialog)}const fields=[['feeRate','کارمزد خرید (درصد)',prefs.feeRate*100,0,2,.01],['sellFeeRate','کارمزد فروش (درصد)',prefs.sellFeeRate*100,0,2,.01],['slippageRate','لغزش هر سمت (درصد)',prefs.slippageRate*100,0,5,.01],['capital','سرمایه فرضی (USDT)',prefs.capital,1,1e9,1],['riskPct','ریسک هر معامله (درصد سرمایه)',prefs.riskPct*100,.01,5,.01],['minRR','نسبت سود به زیان خالصِ هدف (و حداقل مجاز)',prefs.minRR,1,10,.1],['minVolume','حداقل حجم روزانه (USDT)',prefs.minVolume,0,1e12,1],['maxSpread','حداکثر اسپرد (درصد)',prefs.maxSpread*100,.01,10,.01],['minQuality','حداقل کیفیت داده',prefs.minQuality,50,100,1]];settingsDialog.innerHTML=`<form id="settingsForm" novalidate><h3>اتصال، هزینه و ریسک</h3><p>اتصال پیش‌فرض مستقیم است. واسط اختصاصی و رتبه‌بندی جهانی اختیاری‌اند. مقادیر پیش‌فرض بدون ذخیره فعال‌اند و از حساب نوبیتکس خوانده نمی‌شوند.</p><label>واسط اختصاصی HTTPS (اختیاری؛ مبدأ آن باید در connect-src همین CSP مجاز شود)<input id="proxyField" type="url" value="${escapeHTML(PROXY)}" placeholder="https://your-worker.example" dir="ltr"></label><label><input id="cgEnabled" type="checkbox" ${prefs.useCoinGecko?'checked':''}> رتبه جهانی CoinGecko؛ اختیاری و مستقل از دریافت قیمت</label><div class="v4-fields">${fields.map(([k,l,v,min,max,step])=>`<label>${l}<input type="number" required data-pref="${k}" value="${Number(v.toPrecision(14))}" min="${min}" max="${max}" step="${step}" dir="ltr"></label>`).join('')}</div><label class="assumption-confirm"><input id="costAssumptionsConfirmed" type="checkbox" ${prefs.costAssumptionsConfirmed?'checked':''}> کارمزد، لغزش و حداقل حجم را با شرایط واقعی معاملاتم تطبیق داده‌ام و تأیید می‌کنم.</label><p id="settingsHint" aria-live="polite">با تغییر هر یک از این چهار مقدار باید دوباره تأیید کنید. تیک به‌تنهایی ذخیره نمی‌شود.</p><div class="v4-actions"><button type="submit" id="saveSettings">ذخیره تنظیمات</button><button type="button" id="settingsClose">بستن بدون ذخیره</button></div><p id="settingsError" tabindex="-1" role="alert"></p></form>`;
  const form=$('settingsForm'),confirmation=$('costAssumptionsConfirmed');
  const costSnapshot=()=>JSON.stringify(COST_FIELDS.map(k=>form.querySelector(`[data-pref="${k}"]`).valueAsNumber));
  let approved=confirmation.checked?costSnapshot():null;
  const updateSubmit=()=>{$('saveSettings').textContent=confirmation.checked?'تأیید و ذخیره تنظیمات':'ذخیره بدون تأیید هزینه‌ها'};
  updateSubmit();
  confirmation.onchange=()=>{
    approved=confirmation.checked?costSnapshot():null;updateSubmit();
    $('settingsHint').textContent=confirmation.checked?'برای ثبت تأیید، «تأیید و ذخیره تنظیمات» را بزنید.':'با ذخیره در این حالت هزینه‌ها تأیید نخواهند بود.';
  };
  form.oninput=e=>{
    $('settingsError').textContent='';
    if(COST_FIELDS.includes(e.target.dataset.pref)&&approved!==costSnapshot()){
      confirmation.checked=false;approved=null;updateSubmit();
      $('settingsHint').textContent='مقادیر هزینه تغییر کردند. پس از بررسی، دوباره تیک تأیید را بزنید و ذخیره کنید.';
    }
  };
  $('settingsClose').onclick=()=>settingsDialog.close();
  form.onsubmit=e=>{
    e.preventDefault();let nextProxy;
    try{
      const proxy=$('proxyField');
      if(!proxy.checkValidity())throw new Error('نشانی واسط معتبر نیست. آن را اصلاح یا خالی کنید.');
      nextProxy=validProxy(proxy.value.trim());
      const next={...original};
      for(const input of form.querySelectorAll('[data-pref]')){
        const key=input.dataset.pref;
        if(!input.checkValidity()||!Number.isFinite(input.valueAsNumber)){
          const label=fields.find(([k])=>k===key)[1];
          throw new Error(`ذخیره نشد. «${label}» باید بین ${input.min} و ${input.max} با گام ${input.step} باشد.`);
        }
        if(input.value===input.defaultValue)continue;
        const value=input.valueAsNumber;
        next[key]=['feeRate','sellFeeRate','slippageRate','riskPct','maxSpread'].includes(key)?value/100:value;
      }
      if(confirmation.checked&&approved!==costSnapshot())throw new Error('مقادیر هزینه عوض شده‌اند. تیک را بردارید، دوباره بررسی و تأیید کنید.');
      next.useCoinGecko=$('cgEnabled').checked;
      next.costAssumptionsConfirmed=confirmation.checked;
      saveCheckedPrefs(next,original);
    }catch(error){showSaveError($('settingsError'),error);return}
    const sourceChanged=nextProxy!==PROXY;PROXY=nextProxy;
    if(LS('proxyUrl',PROXY)===null)uiToast('نشانی واسط ذخیره نشد.');
    if(sourceChanged){netCooldown=0;netFails=0;frameMeta.clear();sourceSamples.clear();Object.assign(candlePace,{timeoutMs:DIRECT_TIMEOUT_MS,pauseMs:0,fast:0});nextPriorityRetry=0;for(const c of Object.values(circuits)){c.fails=0;c.until=0}}
    settingsDialog.close();finishSettingsSave();
  };
  settingsDialog.showModal();settingsDialog.scrollTop=0;
}
function samePrefs(a,b){
  return Object.keys(DEFAULT_PREFS).every(key=>a[key]===b[key]);
}
function saveCheckedPrefs(prefs,reviewed){
  if(!samePrefs(loadPrefs(),reviewed))throw new Error('تنظیمات از زمان باز کردن پنجره تغییر کرده‌اند. پنجره را ببندید و مقادیر جدید را بررسی کنید.');
  if(LS('nb4:prefs',JSON.stringify(prefs))===null)throw new Error('ذخیره نشد. دسترسی به حافظهٔ محلی و فضای خالی دستگاه را بررسی کنید.');
  if(LS('nb4:prefs')!==JSON.stringify(prefs)||!samePrefs(loadPrefs(),prefs)){
    throw new Error('ثبت تنظیمات در حافظه قابل تأیید نیست. برنامه را دوباره باز و مقادیر را بررسی کنید.');
  }
}
function syncPrefs(){
  const stored=loadPrefs();
  if(samePrefs(stored,prefs))return;
  prefs=stored;opportunityState.clear();renderCostStatus();
  for(const c of allCoins){const a=analysisCache.get(c.id);if(a)finalizeRecord(c,a)}
  scheduleRender();
}
function finishSettingsSave(){
  syncPrefs();renderCostStatus();
  uiToast(prefs.costAssumptionsConfirmed?'تأیید هزینه‌ها ذخیره شد.':'تنظیمات ذخیره شد؛ هزینه‌ها تأیید نشده‌اند.');
  refreshData();
}

function showEvents(){const d=document.createElement('dialog');d.className='v4-dialog';d.innerHTML=`<h3 tabindex="-1" autofocus>گزارش رخدادها</h3>${permitEventsHTML(permitEvents?.report())}<h4>۱۰۰ پیام آخر این اجرا</h4><div>${eventHistory.length?eventHistory.map(e=>`<article><small>${new Date(e.at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})}</small><p>${escapeHTML(e.message)}</p></article>`).join(''):'رخدادی ثبت نشده است.'}</div><button data-close-events>بستن</button>`;document.body.append(d);installEntrySettings(d);d.querySelector('[data-close-events]').onclick=()=>d.close();d.addEventListener('close',()=>d.remove());d.showModal();d.scrollTop=0;}

function refreshOpenModal(force=false){if(!modalCurrentCoin||!modalOverlay.classList.contains('active')||(!force&&Date.now()-modalRefreshAt<1200))return;const selected=modalCurrentTf,scroll=$('detailModal').querySelector('.modal-box').scrollTop;openDetailModal(coinById.get(modalCurrentCoin.id)||modalCurrentCoin);if(selected){modalCurrentTf=selected;renderModalChart(modalCurrentCoin,analysisCache.get(modalCurrentCoin.id),selected);tfSelectors.querySelectorAll('[data-tf]').forEach(b=>b.classList.toggle('active',b.dataset.tf===selected))}$('detailModal').querySelector('.modal-box').scrollTop=scroll;modalRefreshAt=Date.now();}

async function openCoinDetail(coin,priority=3){clearAlertRequest();openDetailModal(coin);modalBusy=true;try{const joined=analysisInflight.has(coin.id);await analyzeCoin(coin,false,true,priority);if(joined||!analysisCache.get(coin.id)?.tfMap?.['5m']||!analysisCache.get(coin.id)?.tfMap?.['1d'])await analyzeCoin(coinById.get(coin.id)||coin,false,true,priority);coin=coinById.get(coin.id)||coin;const rec=analysisCache.get(coin.id);if(rec){publishOpportunity(coin,rec);if(computeEntryOpportunity(coin,rec).baseReady)ensureOpportunityFrames(coin).catch(error=>eventLog('تکمیل داده‌های فرصت '+coin.symbol+' ناموفق بود: '+String(error?.message||error).slice(0,120),'info'));}if(modalCurrentCoin?.id===coin.id){modalRefreshAt=0;refreshOpenModal()}}catch(e){eventLog(coin.symbol+': '+e.message)}finally{modalBusy=false;updateAnalysisStatus();scheduleRender()}}

function wsStop(){if(live.timer)clearTimeout(live.timer);live.timer=null;const ws=live.ws;live.ws=null;live.ok=false;live.sub.clear();live.pending?.clear();if(ws){ws.onclose=null;ws.onerror=null;try{ws.close(1000)}catch(error){eventLog('خطای غیرمسدودکننده: '+String(error?.message||error).slice(0,140),'info')}}diag.ws='مکث';renderDiag();}

const chartViews=new Map();

function chartTime(value){let t=value;if(typeof value==='object')t=Date.UTC(value.year,value.month-1,value.day)/1000;return new Date(t*1000).toLocaleString('fa-IR',{timeZone:'Asia/Tehran',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}

function addChartLayers(chart,candleSeries,chosen){const bars=chosen.tf.candles,step=TIMEFRAMES[chosen.key].seconds,ichi=chosen.tf.metrics?.ichimokuSeries||ichimokuCalc(bars);const line=(values,shift,color,width=1)=>{const s=chart.addLineSeries({color,lineWidth:width,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});s.setData(values.flatMap((v,i)=>v==null?[]:[{time:Math.floor(bars[i].t/1000)+shift*step,value:v}]));return s};if($('showIchi')?.checked!==false){line(ichi.senkouA,26,'#42c78f');line(ichi.senkouB,26,'#d98571');line(bars.map(b=>b.c),-26,'#aa80d6');}const fib=chosen.tf.metrics?.fib||zigzagFib(bars);if(fib&&$('showZig')?.checked!==false){const s=chart.addLineSeries({color:'#dfc278',lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});s.setData(fib.pivots.map(p=>({time:Math.floor(bars[p.i].t/1000),value:p.price})));candleSeries.setMarkers(fib.pivots.map(p=>({time:Math.floor(bars[p.i].t/1000),position:p.type==='H'?'aboveBar':'belowBar',color:'#dfc278',shape:'circle',text:p.type,size:.6})));const last=fib.pivots.at(-1);if(last.i<bars.length-1){const provisional=chart.addLineSeries({color:'#ac9865',lineWidth:1,lineStyle:LightweightCharts.LineStyle.Dashed,priceLineVisible:false,lastValueVisible:false});provisional.setData([{time:Math.floor(bars[last.i].t/1000),value:last.price},{time:Math.floor(bars.at(-1).t/1000),value:bars.at(-1).c}])}}if(fib&&$('showFib')?.checked){for(const lv of fib.levels)candleSeries.createPriceLine({price:lv.price,color:'#9472bb88',lineWidth:1,lineStyle:LightweightCharts.LineStyle.Dotted,axisLabelVisible:false,title:'Fib '+lv.label});}}

function classicPivots(bar){
  if(!bar||![bar.h,bar.l,bar.c].every(Number.isFinite)||bar.l<=0||bar.h<bar.l||bar.c<bar.l||bar.c>bar.h)return null;
  const p=(bar.h+bar.l+bar.c)/3,range=bar.h-bar.l;
  return {P:p,R1:2*p-bar.l,S1:2*p-bar.h,R2:p+range,S2:p-range};
}

function volumeProfile(candles,count=24){
  const bars=candles.slice(-200).filter(b=>[b.l,b.h,b.c,b.v].every(Number.isFinite)&&b.l>0&&b.h>=b.l&&b.v>=0);
  if(!bars.length)return null;
  const low=Math.min(...bars.map(b=>b.l)),high=Math.max(...bars.map(b=>b.h)),total=bars.reduce((sum,b)=>sum+b.v,0);
  if(!(total>0))return null;
  if(high===low)return {bins:[{low,high,volume:total}],total,poc:low,val:low,vah:high,pocIndex:0,from:bars[0].t,to:bars.at(-1).t,candles:bars.length};
  count=Math.max(4,Math.min(80,Math.floor(count)||24));
  const step=(high-low)/count,bins=Array.from({length:count},(_,i)=>({low:low+i*step,high:low+(i+1)*step,volume:0}));
  for(const bar of bars){
    if(bar.h===bar.l){bins[Math.min(count-1,Math.max(0,Math.floor((bar.c-low)/step)))].volume+=bar.v;continue}
    for(const bin of bins)bin.volume+=bar.v*Math.max(0,Math.min(bin.high,bar.h)-Math.max(bin.low,bar.l))/(bar.h-bar.l);
  }
  const pocIndex=bins.reduce((best,b,i)=>b.volume>bins[best].volume?i:best,0);
  let left=pocIndex,right=pocIndex,area=bins[pocIndex].volume;
  while(area<total*.7&&(left>0||right<count-1)){
    if(right<count-1&&(left===0||bins[right+1].volume>=bins[left-1].volume))area+=bins[++right].volume;
    else area+=bins[--left].volume;
  }
  return {bins,total,poc:(bins[pocIndex].low+bins[pocIndex].high)/2,pocIndex,val:bins[left].low,vah:bins[right].high,from:bars[0].t,to:bars.at(-1).t,candles:bars.length};
}

function renderMarketLayers(chart,series,chosen,analysis){
  const container=$('marketLayers');if(!container)return;const parts=[];
  const addLine=(price,title,color)=>series.createPriceLine({price,title,color,lineWidth:1,lineStyle:LightweightCharts.LineStyle.Dotted,axisLabelVisible:false});
  if($('showPivots')?.checked){
    const day=analysis?.tfMap?.['1d'],pivots=isTimeframeValid(day,'1d')?classicPivots(day.candles.at(-1)):null;
    if(pivots){for(const [key,price] of Object.entries(pivots))addLine(price,key,key==='P'?'#e4b268aa':'#879bb077');parts.push(`<p>پیوت کلاسیک روزانه، از آخرین کندل روزانه بسته نوبیتکس (${new Date(day.lastTime).toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'})}): ${Object.entries(pivots).map(([k,v])=>`${k}: ${formatPrice(v)}`).join(' · ')}</p>`)}
    else parts.push('<p>پیوت روزانه در انتظار کندل روزانه تازه و معتبر است.</p>');
  }
  if($('showProfile')?.checked){
    const profile=volumeProfile(chosen.tf.candles);
    if(profile){
      addLine(profile.poc,'POC','#d7a5ed');addLine(profile.val,'VAL','#879acb');addLine(profile.vah,'VAH','#879acb');
      const max=Math.max(...profile.bins.map(b=>b.volume)),height=profile.bins.length*7+8;
      const bars=profile.bins.map((b,i)=>`<rect x="132" y="${4+(profile.bins.length-1-i)*7}" width="${((b.volume/max)*440).toFixed(2)}" height="5" fill="${i===profile.pocIndex?'#d7a5ed':'#55789a'}"><title>${formatPrice(b.low)}–${formatPrice(b.high)}: ${b.volume.toFixed(4)}</title></rect>`).join('');
      parts.push(`<p>Volume Profile تخمینی · ${profile.candles} کندل بسته ${chosen.key} · POC: ${formatPrice(profile.poc)} · VAL: ${formatPrice(profile.val)} · VAH: ${formatPrice(profile.vah)}</p><svg viewBox="0 0 600 ${height}" role="img" aria-label="پروفایل تخمینی حجم بر حسب قیمت"><text x="2" y="14" fill="#a5b8d0" font-size="11">${formatPrice(profile.bins.at(-1).high)}</text><text x="2" y="${height-4}" fill="#a5b8d0" font-size="11">${formatPrice(profile.bins[0].low)}</text>${bars}</svg><p>حجم پایه هر کندل به نسبت هم‌پوشانی بازه قیمت در ۲۴ سطل توزیع می‌شود؛ ناحیه ارزش ۷۰٪ است. این تخمین OHLCV، داده واقعی معاملات در هر قیمت نیست و وارد امتیاز سیگنال نمی‌شود.</p>`);
    }else parts.push('<p>برای پروفایل حجم، داده دارای حجم مثبت لازم است.</p>');
  }
  container.innerHTML=parts.join('');container.hidden=!parts.length;
}


for(const id of ['showIchi','showZig','showFib','showPivots','showProfile'])$(id)?.addEventListener('change',()=>{if(modalCurrentCoin)renderModalChart(modalCurrentCoin,analysisCache.get(modalCurrentCoin.id),modalCurrentTf)});
if(window.AdaptiveDesk&&!window.NobitexNativeBridge?.serviceOwned){
  try{window.AdaptiveDesk({
    get:(path,shouldRun)=>apiReq('nobitex',path,{priority:2,shouldRun}),
    prioritySymbols:()=>allCoins.filter(c=>tier32(opportunityState.get(c.id))<=2).map(c=>c.nobitexSymbol),
    active:()=>scannerActive()&&!document.hidden,
    save:downloadBlob,
    inspect:symbol=>{const coin=coinBySym.get(symbol);if(coin)openCoinDetail(coin);else uiToast('هنوز در اسکنر تتری بارگذاری نشده است');}
  });}catch(err){console.error('Adaptive desk',err);}
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();


// ===== رفتار موبایل: دکمه‌های تاشو و دکمه برگشت اندروید =====
(function(){
  const hdr=document.querySelector('header'),bar=document.querySelector('.status-bar'),flt=document.querySelector('.filters');
  if(bar){const legacyMore=bar.querySelector('#mobMore');if(legacyMore)legacyMore.remove();}
  if(flt){const b=flt.querySelector('#mobFilterBtn')||document.createElement('button');b.id='mobFilterBtn';b.type='button';b.textContent='🎛 فیلترهای بیشتر';
    b.onclick=()=>{flt.classList.toggle('open');b.textContent=flt.classList.contains('open')?'▲ بستن فیلترها':'🎛 فیلترهای بیشتر'};if(!b.parentElement)flt.appendChild(b)}
  // مدیریت یکپارچه Back اندروید برای پنجره‌ها و صفحه جزئیات
  const backTargets = [
    { selector: '#nbxApiModal.open', close: () => document.getElementById('nbxApiCloseBtn')?.click() },
    { selector: 'dialog[open]', close: () => { const d=[...document.querySelectorAll('dialog[open]')].pop(); if(d) d.close(); } },
    { selector: '#detailModal.active', close: () => document.getElementById('modalClose')?.click() },
    { selector: '.modal-overlay.active', close: () => document.querySelector('.modal-overlay.active .modal-close, .modal-overlay.active [data-close]')?.click() },
    { selector: 'details[open]', close: () => { const all=[...document.querySelectorAll('details[open]')]; all.at(-1)?.removeAttribute('open'); } },
    { selector: '.filters.open', close: () => { const x=document.querySelector('.filters.open'); if(x){x.classList.remove('open');const b=document.getElementById('mobFilterBtn');if(b)b.textContent='🎛 فیلترهای بیشتر';} } },
    { selector: 'header.more', close: () => { const x=document.querySelector('header.more'); if(x){x.classList.remove('more');const b=document.getElementById('mobMore');if(b)b.textContent='⋯ بیشتر';} } }
  ];
  const visibleBackTarget = () => backTargets.find(x => document.querySelector(x.selector));
  let backStateActive = false;
  let closingFromPop = false;
  const syncBackState = () => {
    const target = visibleBackTarget();
    if (target && !backStateActive && !closingFromPop) {
      history.pushState({ nobitexOverlay: true }, '', location.href);
      backStateActive = true;
    } else if (!target && backStateActive && !closingFromPop) {
      backStateActive = false;
      if (history.state?.nobitexOverlay) history.back();
    }
  };
  const backObserver = new MutationObserver(syncBackState);
  backObserver.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['class','open','aria-hidden']});
  window.addEventListener('nobitex:back',()=>{const target=visibleBackTarget();if(target)target.close();});
  window.addEventListener('popstate', () => {
    if (backStateActive) {
      backStateActive = false;
      closingFromPop = true;
      const target = visibleBackTarget();
      if (target) target.close();
      setTimeout(() => { closingFromPop = false; syncBackState(); }, 0);
    } else if (visibleBackTarget()) {
      const target = visibleBackTarget();
      target.close();
    }
  });

})();
