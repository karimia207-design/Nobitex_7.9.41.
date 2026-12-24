// Read-only observations of published permissions. Never feeds the decision engine.
(function(root){
'use strict';
const STEP=300000, HORIZON=288, KEY='nb4:permit-review-v1';
const labels={open:'باز',gap:'داده ناکافی',ambiguous:'ترتیب نامشخص',target:'اول هدف',stop:'اول حد ضرر',timeout:'پایان دوره'};
const terminal=r=>['target','stop','timeout','ambiguous'].includes(r.status);
const following=r=>r.status==='stop'&&r.follow?.checked<12;
const due=(r,time)=>following(r)?r.lastCloseAt+(r.follow.checked+1)*STEP<=time:!terminal(r)&&r.start+(r.checked+1)*STEP<=time;
function followStop(r,series,time){
  const f={...r.follow,status:'open'};
  for(let i=f.checked;i<12;i++){
    const t=r.lastCloseAt+i*STEP;if(t+STEP>time)break;
    const b=series.get(t);if(!b){f.status='gap';break;}
    f.checked++;f.high=Math.max(f.high??0,b.h);f.low=Math.min(f.low??Infinity,b.l);
    f.returnedToEntry=f.high>=r.entry;f.reachedTarget=f.high>=r.target;
    if(f.checked===12)f.status='complete';
  }
  return {...r,follow:f};
}
function create(op,cost,at){
  const symbol=op?.coin?.nobitexSymbol, candleAt=op?.triggerCandleAt;
  const entry=op?.entryReference, target=op?.target, stop=op?.stopLoss;
  const fee=cost?.feeRate, slip=cost?.slippageRate, spread=op?.spread??op?.analysis?.risk?.spread;
  if(cost?.costAssumptionsConfirmed!==true||op?.state!=='ready'||op.executionEligible!==true||op.triggerReady!==true||
    !/^[A-Z0-9]{1,24}USDT$/.test(symbol)||![entry,target,stop,candleAt,at].every(v=>Number.isFinite(v)&&v>0)||
    !(target>entry&&entry>stop)||![fee,slip,spread].every(x=>Number.isFinite(x)&&x>=0&&x<1))return null;
  return {id:symbol+':'+candleAt,symbol,at,candleAt,entry,target,stop,fee,sellFee:cost.sellFeeRate??fee,slip,spread,rrNet:op.rrNet,
    strategy:op.strategy||op.strategyId||'نامشخص',strategyId:op.strategyId,snapshot:op.analysis?.snapshotId,
    score:op.opportunityScore??null,setup:op.setup,pattern:op.triggerPattern,reasonAtEntry:op.entryReason||op.reasons?.join('؛ ')||'',
    quoteAt:op.coin.quoteAt,confirmations:op.candidateCount,
    start:Math.floor(at/STEP)*STEP,status:'open',checked:0,mfe:null,mae:null,net:null};
}
function evaluate(record,bars,now){
  if(terminal(record)&&!following(record))return record;
  const r={...record}, series=new Map();
  const first=Math.ceil(r.at/STEP)*STEP, end=first+HORIZON*STEP;
  for(const b of bars){
    if(!Number.isFinite(b?.t)||b.t<r.start||b.t>=end+12*STEP||b.t+STEP>now)continue;
    if(series.has(b.t)||![b.o,b.c,b.l,b.h].every(v=>Number.isFinite(v)&&v>0)||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c))series.set(b.t,null);
    else series.set(b.t,b);
  }
  if(following(record))return followStop(r,series,now);
  r.status='open';
  // Never infer order from OHLC, nor attribute an extreme before publication to the permission.
  for(let t=r.start+r.checked*STEP;t<end&&t+STEP<=now;t+=STEP){
    const b=series.get(t);if(!b){r.status='gap';break;}
    const hit=b.h>=r.target, stopped=b.l<=r.stop;
    r.checked++;r.lastCloseAt=t+STEP;
    if((t<r.at&&(hit||stopped))||(hit&&stopped)){
      r.status='ambiguous';r.reason=t<r.at?'لمس در کندل صدور':'هر دو حد در یک کندل';break;
    }
    if(t<r.at)continue;
    const exit=hit?r.target:stopped?Math.min(b.o,r.stop):t+STEP===end?b.c:null;
    // Terminal bar extremes could follow exit. Only include the observed boundary, not its overshoot.
    const hi=hit||stopped?exit:b.h,lo=hit||stopped?exit:b.l;
    r.mfe=Math.max(r.mfe??0,100*(hi/r.entry-1)); r.mae=Math.min(r.mae??0,100*(lo/r.entry-1));
    if(exit!==null){
      r.status=hit?'target':stopped?'stop':'timeout'; r.exit=exit;
      const paid=r.entry*(1+r.slip)*(r.sellFee==null?1+r.fee:1/(1-r.fee)), received=exit*(1-r.spread/2)*(1-r.slip)*(1-(r.sellFee??r.fee));
      r.elapsedToCloseMs=r.lastCloseAt-r.at;
      r.net=(received/paid-1)*100;
      if(stopped)return followStop({...r,follow:{checked:0}},series,now);
      break;
    }
  }
  return r;
}
function summarize(rows){
  const closed=rows.filter(x=>['target','stop','timeout'].includes(x.status)&&Number.isFinite(x.net));
  const pos=closed.filter(x=>x.net>0),sum=a=>a.reduce((n,x)=>n+x.net,0),gain=sum(pos),loss=-sum(closed.filter(x=>x.net<0));
  // Synthetic index of equal-weight returns, in order of resolution. Not account equity.
  let peak=1,index=1,maxDrawdown=null;
  for(const r of closed.sort((a,b)=>a.lastCloseAt-b.lastCloseAt||a.at-b.at)){
    index*=1+r.net/100;peak=Math.max(peak,index);maxDrawdown=Math.max(maxDrawdown??0,100*(1-index/peak));
  }
  return {total:rows.length,closed:closed.length,wins:pos.length,losses:closed.filter(x=>x.net<0).length,flat:closed.filter(x=>x.net===0).length,maxDrawdown,winRate:closed.length?100*pos.length/closed.length:null,
    average:closed.length?sum(closed)/closed.length:null,profitFactor:loss>0?gain/loss:null,
    counts:Object.fromEntries(Object.keys(labels).map(k=>[k,rows.filter(r=>r.status===k).length]))};
}
function breakdown(list){
  return {summary:summarize(list),byStrategy:[...new Set(list.map(x=>x.strategy))].map(strategy=>({strategy,...summarize(list.filter(x=>x.strategy===strategy))}))};
}
function ledger({read,write,now}){
  let rows=[],warning='';
  try{const saved=JSON.parse(read(KEY)||'[]');if(!Array.isArray(saved)||saved.some(r=>!r||!Object.hasOwn(labels,r.status)||r.id!==r.symbol+':'+r.candleAt||!Number.isInteger(r.checked)||r.checked<0||r.checked>HORIZON+1||![r.at,r.start,r.entry,r.target,r.stop,r.fee,r.slip,r.spread].every(Number.isFinite)))throw Error();rows=saved;}
  catch{warning='سابقه خوانده نشد؛ برای جلوگیری از بازنویسی، ثبت متوقف است.';}
  const failed=!!warning;
  function save(){
    if(failed)return;
    try{const text=JSON.stringify(rows);if(write(KEY,text)===null||read(KEY)!==text)throw Error();warning='';}
    catch{warning='ذخیره روی دستگاه انجام نشد؛ داده‌های جدید فقط در این اجرا هستند.';}
  }
  return {
    add(op,prefs){const r=create(op,prefs,now());if(failed||!r||rows.some(x=>x.id===r.id))return false;rows.push(r);save();return true;},
    observe(symbol,bars){if(!Array.isArray(bars)||!bars.length)return false;
      let dirty=false;const time=now();rows=rows.map(r=>{
        if(r.symbol!==symbol||!due(r,time))return r;
        const n=evaluate(r,bars,time);if(n.checked!==r.checked||n.status!==r.status||n.follow?.checked!==r.follow?.checked||n.follow?.status!==r.follow?.status)dirty=true;return n;
      });if(dirty)save();return dirty;
    },
    pending(){const time=now();return [...new Set(rows.filter(r=>due(r,time)).map(x=>x.symbol))];},
    report(){const time=now(),list=rows.map(r=>!due(r,time)?{...r}:following(r)?{...r,follow:{...r.follow,status:'gap'}}:{...r,status:'gap'});
      const periods=[1,7,30].map(days=>({days,...breakdown(list.filter(r=>r.at>time-days*86400000&&r.at<=time))}));
      return {asOf:time,warning,...breakdown(list),periods,rows:list.reverse()};}
  };
}
// The event journal is independent of diagnostic sampling and of outcome eligibility.
function journal({read,write,now,prior=[]}){
  const key='nb4:permit-events-v1', limit=1000;
  let rows=[],warning='',locked=false;
  const valid=r=>r&&/^[A-Z0-9]{1,24}USDT$/.test(r.symbol)&&Number.isFinite(r.at)&&r.at>0&&Number.isFinite(r.candleAt)&&r.candleAt>0&&r.id===r.symbol+':'+r.candleAt;
  try{
    const saved=JSON.parse(read(key)||'[]');
    if(!Array.isArray(saved)||!saved.every(valid))throw Error();
    rows=saved;
  }catch{locked=true;warning='دفتر مجوز قابل خواندن نیست؛ نسخهٔ قبلی بازنویسی نشد.';}
  function save(){
    if(locked)return;
    try{const text=JSON.stringify(rows);if(write(key,text)===null||read(key)!==text)throw Error();warning='';}
    catch{warning='ذخیرهٔ مجوزها روی دستگاه ناموفق بود؛ تغییرات جدید فقط در این اجرا در دسترس است.';}
  }
  const seen=new Set(rows.map(r=>r.id));
  for(const r of prior)if(valid(r)&&!seen.has(r.id)){
    const {id,symbol,candleAt,at,entry,target,stop}=r;
    rows.push({id,symbol,candleAt,at,entry,target,stop,delivery:'legacy'});seen.add(id);
  }
  rows.sort((a,b)=>b.at-a.at);rows.length=Math.min(rows.length,limit);
  return {
    add(op,confirmed){
      if(!signals(op,confirmed).ready||!(op.candidateCount>=2))return;
      const symbol=op.coin?.nobitexSymbol,candleAt=op.triggerCandleAt,id=symbol+':'+candleAt;
      const r={id,symbol,candleAt,at:now(),entry:op.entryReference,target:op.target,stop:op.stopLoss,delivery:'notSent'};
      if(!valid(r)||rows.some(x=>x.id===id))return;
      rows.unshift(r);if(rows.length>limit)rows.pop();save();
    },
    suppressRepeat(id){return ['pending','unknown','posted','scheduled'].includes(rows.find(r=>r.id===id)?.delivery);},
    delivery(id,status){
      const row=rows.find(r=>r.id===id);if(!row)return;
      row.delivery=status;
      if(status==='pending'){row.requestedAt=now();delete row.deliveryAt;}
      else row.deliveryAt=now();
      save();
    },
    report(){return {limit,warning,count:rows.length,unique:new Set(rows.map(r=>r.symbol)).size,rows:rows.map(r=>({...r,iso:new Date(r.at).toISOString(),requestedIso:Number.isFinite(r.requestedAt)?new Date(r.requestedAt).toISOString():null,deliveryIso:Number.isFinite(r.deliveryAt)?new Date(r.deliveryAt).toISOString():null}))};}
  };
}
const fields={surveillance:'فقط پایش',await:'منتظر تأیید نهایی',technical:'ماشه فنی',ready:'مناسب ورود'};
function signals(op,costConfirmed){return {
  surveillance:op?.surveillanceEligible===true&&op.executionEligible!==true,
  await:!!costConfirmed&&op?.state==='wait'&&op.executionEligible===true,
  technical:op?.technicalTriggerReady===true,
  ready:!!costConfirmed&&op?.state==='ready'&&op.executionEligible===true&&op.triggerReady===true
};}
function count(rows){return Object.fromEntries(Object.keys(fields).map(k=>[k,rows.filter(r=>r[k]).length]));}
const timeZone='Asia/Tehran';
function timeRange(rows){
  let startAt=null,endAt=null,undated=0;
  for(const row of rows){
    const t=row?.at;
    if(!Number.isFinite(t)||t<=0||!Number.isFinite(new Date(t).getTime())){undated++;continue;}
    if(startAt===null||t<startAt)startAt=t;
    if(endAt===null||t>endAt)endAt=t;
  }
  return {startAt,endAt,count:rows.length,undated};
}
function dateHTML(t){
  if(!Number.isFinite(t)||t<=0||!Number.isFinite(new Date(t).getTime()))return 'ثبت نشده';
  return '<bdi>'+new Date(t).toLocaleString('fa-IR',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})+'</bdi>';
}
function rangeHTML(label,r){
  const text=!r.count?'هنوز داده‌ای ثبت نشده':!r.startAt?'زمان ثبت مشخص نیست':
    'از '+dateHTML(r.startAt)+' تا '+dateHTML(r.endAt);
  return `<strong>${label}:</strong> ${text}${r.undated?' · بدون تاریخ: '+r.undated:''}`;
}
function sessionHTML(s){
  if(!s||s.state==='unknown')return 'زمان نشست پایش در دسترس نیست.';
  const end=s.endedAt?dateHTML(s.endedAt):s.state==='running'?'ادامه دارد':s.state==='waiting'?'اتصال به سرویس تأیید نشده':'متوقف شده';
  return `<b>شروع پایش این نشست:</b> ${dateHTML(s.startedAt)}<br><b>پایان پایش:</b> ${end}`+
    (s.previousStart&&s.previousEnd?`<br>نشست قبلی: از ${dateHTML(s.previousStart)} تا ${dateHTML(s.previousEnd)}`:'');
}
function diagnostics(live,items){
  const historical=items.map(x=>x.row).filter(r=>r?.symbol&&typeof r.executionEligible==='boolean'&&typeof r.surveillanceEligible==='boolean'&&typeof r.technicalEntryTriggerDetected==='boolean').map(r=>({symbol:r.symbol,at:r.at,
    surveillance:r.surveillanceEligible&&!r.executionEligible,await:r.signalFilterBucket==='await-trigger'&&r.opportunityState==='wait'&&r.executionEligible,
    ready:r.signalFilterBucket==='ready'&&r.opportunityState==='ready'&&r.executionEligible&&r.entryTriggerStableConfirmed===true&&r.entryAuthorized!==false,technical:r.technicalEntryTriggerDetected}));
  const periods={timeZone,reportAt:Date.now(),liveAt:live.at,samples:timeRange(historical),history:timeRange(items.map(x=>x.row))};
  return {...live,periods,global:count(live.rows),visible:count(live.rows.filter(r=>r.visible)),samples:count(historical),compatible:historical.length,
    unique:Object.fromEntries(Object.keys(fields).map(k=>[k,new Set(historical.filter(x=>x[k]).map(x=>x.symbol)).size]))};
}
function diagnosticsHTML(s,escape){
  const p=s.periods;
  const table=(id,title,a,b,cells)=>`<table id="${id}" aria-label="${title}"><thead><tr><th scope="col">فیلتر</th><th scope="col">${a}</th><th scope="col">${b}</th></tr></thead><tbody>${Object.entries(fields).map(([k,name])=>`<tr><td>${name}</td>${cells(k)}</tr>`).join('')}</tbody></table>`;
  return `<section id="filterPeriods"><h4>بازهٔ زمانی آمار فیلترها · به وقت تهران</h4>
  <div data-monitor-period>${sessionHTML(p.session)}</div>
  <div>زمان تهیهٔ گزارش: ${dateHTML(p.reportAt)}</div>
  <p>${rangeHTML('بازهٔ نمونه‌های جدول',p.samples)}<br>${rangeHTML('بازهٔ کل تاریخچهٔ موجود',p.history)}</p>
  </section>
  <h4>وضعیت لحظه‌ای · ${dateHTML(s.at)} تهران</h4>
  ${table('currentFilters','وضعیت لحظه‌ای فیلترها','کل بازار','با فیلتر جانبی',k=>`<td id="live-${k}">${s.global[k]}</td><td id="visible-${k}">${s.visible[k]}</td>`)}
  <h4>تاریخچهٔ فیلترها · ${s.compatible} ارزیابی</h4>
  ${table('pastFilters','تاریخچهٔ نمونه‌های ذخیره‌شده','نماد یکتا','تعداد نمونه‌ها',k=>`<td>${s.unique[k]}</td><td>${s.samples[k]}</td>`)}
  <div class="dr-note">نمونه‌ها معامله نیستند. بازه‌ها ممکن است شامل چند نشست و وقفه باشند.</div>
  <details><summary>پوشش بازار و راهنمای خواندن آمار</summary>
  <div class="dr-note">بازارها: ${s.rows.length} · بررسی‌شده: ${s.scanned} · بازیابی از کش معتبر در این اجرا: ${s.warmCount||0} · دادهٔ معتبر ۱ و ۴ ساعت: ${s.valid} · مظنهٔ حداکثر ۹۰ ثانیه: ${s.fresh} · در صف پایش: ${s.queue} · تأیید هزینه‌ها: ${s.costs?'بله':'خیر'}<br>ماشهٔ فنی ممکن است با سه ردیف دیگر هم‌پوشانی داشته باشد. «فقط پایش» مجوز پایه ندارد. دکمهٔ «مناسب ورود» کل بازار را نشان می‌دهد؛ سایر دکمه‌ها پس از فیلتر جانبی هستند. تاریخچه: ${s.compatible} ارزیابی سازگار ذخیره‌شده در همین دستگاه، نه تعداد معاملات.</div></details>
  <details><summary>نمادهای هر فیلتر در کل بازار</summary>${Object.entries(fields).map(([k,n])=>`<p>${n}: <bdi>${escape(s.rows.filter(x=>x[k]).map(x=>x.symbol).join(', ')||'—')}</bdi></p>`).join('')}</details>`;
}
function performanceHTML(report,escape,price){
  const pct=n=>Number.isFinite(n)?n.toFixed(2)+'٪':'—', p=n=>Number.isFinite(n)?price(n):'—';
  const summary=s=>`کل: ${s.total} · بسته با نتیجهٔ مشخص: ${s.closed} · برد خالص: ${s.wins} · زیان: ${s.losses} · سربه‌سر: ${s.flat} · نرخ برد: ${pct(s.winRate)} · امید ریاضی (میانگین خالص): ${pct(s.average)} · ضریب سود: ${s.profitFactor?.toFixed(2)??'—'} · بیشترین افت شاخص مدل: ${pct(s.maxDrawdown)}<br>${Object.entries(labels).map(([k,l])=>l+': '+s.counts[k]).join(' · ')}`;
  const strategies=a=>a.map(s=>`<p><b>${escape(s.strategy)}</b> · ${summary(s)}</p>`).join('');
  const after=f=>!f?'':`<br>پس از حد ضرر: ${f.checked} از ۱۲ کندل بعدی · ${f.status==='gap'?'داده ناکافی':f.status==='complete'?'کامل':'در حال بررسی'} · سقف ${p(f.high)} · کف ${p(f.low)} · بازگشت به ورود: ${f.returnedToEntry?'بله':f.status==='complete'?'خیر':'—'} · رسیدن به هدف: ${f.reachedTarget?'بله':f.status==='complete'?'خیر':'—'}`;
  return `<div class="dr-note">${escape(report.warning)} ${summary(report.summary)}</div>
  ${strategies(report.byStrategy)}
  <p>بازه‌ها بر اساس زمان صدور مجوز محاسبه می‌شوند. افت شاخص مدل از ترکیب بازده‌ها به ترتیب بسته‌شدن است و افت واقعی حساب نیست.</p>
  ${report.periods.map(x=>`<details><summary>${x.days} روز اخیر · ${x.summary.total} مجوز</summary>${summary(x.summary)}${strategies(x.byStrategy)}</details>`).join('')}
  <div style="max-height:40vh;overflow:auto">${report.rows.map(r=>`<article class="dr-note"><b>${escape(r.symbol)} · ${escape(r.strategy)} · ${labels[r.status]}</b> ${escape(r.reason||'')}<br>${new Date(r.at).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})} تهران · ورود مرجع ${p(r.entry)} · هدف ${p(r.target)} · حد ضرر ${p(r.stop)} · خروج ${p(r.exit)}<br>امتیاز: ${Number.isFinite(r.score)?r.score:'—'} · ${escape(r.reasonAtEntry||r.pattern||r.setup||'—')}<br>تا بسته‌شدن کندل نتیجه: ${r.elapsedToCloseMs?Math.ceil(r.elapsedToCloseMs/60000)+' دقیقه':'—'}<br>بیشترین رشد (MFE): ${pct(r.mfe)} · بیشترین افت (MAE): ${pct(r.mae)} · بازده خالص مدل: ${pct(r.net)}${after(r.follow)}</article>`).join('')||'از زمان نصب این نسخه هنوز مجوز جدیدی ثبت نشده است.'}</div>`;
}
root.NobitexReview={journal,create,evaluate,summarize,ledger,signals,count,timeRange,rangeHTML,sessionHTML,diagnostics,diagnosticsHTML,performanceHTML};
})(typeof window==='undefined'?globalThis:window);
