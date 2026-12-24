/* Foreground-only desk. The host provides its paced public GET queue, detail route and export dialog, never its signed methods. */
'use strict';
window.AdaptiveDesk=({get,active,save,inspect,prioritySymbols=()=>[]})=>{
const E=window.Adaptive,host=document.getElementById('adaptiveDesk');
if(!host||!E)return;
const el=id=>host.querySelector('#ad-'+id),fmt=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)).toLocaleString('en-US',{maximumFractionDigits:d}):'—';
const px=n=>fmt(n,10),pct=v=>Number.isFinite(v)?fmt(100*v)+'٪':'—',date=t=>new Date(t).toLocaleString('fa-IR',{timeZone:'Asia/Tehran',hour12:false});
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const status={idle:'بدون الگو',watch:'در حال شکل‌گیری',late:'ورود دیرهنگام',veto:'رد ریسک',blocked:'محدودیت سبد',candidate:'نامزد بررسی',confirmed:'تأیید کاغذی',stale:'نیاز به تازه‌سازی'};
const mode=()=>el('mode').value,field=(id,label,value,step)=>`<label>${label}<input id="ad-${id}" value="${value}" type="number" step="${step}" dir="ltr"></label>`;
host.innerHTML=`<details id="ad-panel"><summary><span>میز تصمیم‌یار تطبیقی</span> <small>۱۱ خانواده • اسپات • فقط شبیه‌سازی</small></summary>
<div class="ad-in">
<div class="ad-bar"><label>افق<select id="ad-mode"><option value="fast">کوتاه • ۱۵ دقیقه</option><option value="swing">موج • ۴ ساعت</option></select></label>
<label>بازار<select id="ad-market"><option value="">هر دو بازار</option><option>USDT</option><option>IRT</option></select></label>
<label>اولویت دلخواه<input id="ad-pin" dir="ltr" placeholder="ETHUSDT" list="ad-options" maxlength="28"></label><datalist id="ad-options"></datalist>
<button id="ad-start" class="ad-main" type="button">شروع پایش</button><button type="button" id="ad-stop" disabled>توقف</button>
<button type="button" id="ad-export">خروجی JSON</button></div>
<div id="ad-progress" role="status">پایش مستقل را در صفحهٔ باز شروع کنید. رتبه، احتمال برد یا مجوز معامله نیست.</div>
<details><summary>سرمایه، هزینه و محدودیت‌ها</summary><div class="ad-bar">${field('capital','معادل تتر',1000,10)}${field('risk','ریسک ٪',.5,.1)}${field('fee','کارمزد هر طرف ٪',.2,.01)}${field('slip','لغزش هر طرف ٪',.1,.01)}${field('spread','اسپرد بک‌تست ٪',.2,.01)}${field('rr','حداقل R خالص',1.6,.1)}${field('max','سقف اسپرد ٪',.4,.01)}${field('volume','حداقل گردش تتری',10000,1000)}</div>
<label><input id="ad-consent" type="checkbox"> این اعداد فرضی را برای شبیه‌سازی بررسی کردم.</label> هزینه یکسان برای بازارهای انتخابی؛ برای کارمزدهای متفاوت بازارها را جدا بررسی کنید. تغییر تنظیمات نیازمند شروع مجدد است.</details>
<div class="ad-grid" id="ad-kpis"></div><div class="ad-columns"><div><div class="ad-bar"><strong>رتبهٔ فرصت‌ها</strong><select id="ad-family" aria-label="خانوادهٔ برتر"><option value="">همهٔ خانواده‌ها</option>${E.keys.map(k=>`<option value="${k}">${E.names[k]}</option>`).join('')}</select><select id="ad-filter" aria-label="وضعیت فرصت"><option value="">همه وضعیت‌ها</option>${Object.entries(status).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div><div id="ad-list"></div></div>
<div id="ad-detail">در هر دور، دفتر و گردش بازار غربال می‌شود؛ تاریخچهٔ نمادها به نوبت بررسی می‌شود. قیمت IRT به تومان است.</div></div>
<details><summary>دفتر کاغذی و خروج‌ها</summary><p>این بخش فقط در حین پایش با نمونه‌های bid کار می‌کند. در فاصلهٔ نمونه‌ها یا نبود شبکه ممکن است برخورد قیمت با سطوح دیده نشود.</p><div id="ad-paper"></div></details>
<details id="ad-history"><summary>ارزیابی خارج نمونه و سابقهٔ آماری</summary><div class="ad-bar"><button id="ad-replay" type="button">آزمون داده‌های بارگذاری‌شده</button><span id="ad-work"></span></div><div id="ad-study"></div></details>
<details><summary>سلامت داده و رخدادها</summary><div id="ad-health"></div><div id="ad-summary"></div><div id="ad-log"></div></details>
</div></details>`;
let running=false,epoch=0,cfg,which,pin,universe,statsTime=0,bookTime=0,current='',cycle=0,busy=false,worker,study,localResult;
const cache=new Map(),views=new Map(),events=[],seen=new Set(),tries=new Map(),journal=[],quotes=new Map();
const paperKey='nb:adaptive:paper1';
let paper=[],paperRaw,paperError='',startedAt=0,requestErrors=0;
// Never discard closed trades when calculating drawdown, daily losses or duplicates.
function readPaper(){
  try{
    const raw=localStorage.getItem(paperKey)??'[]';
    if(raw!==paperRaw){
      const rows=JSON.parse(raw);
      if(!Array.isArray(rows)||rows.some(s=>!E.validSymbol(s?.plan?.symbol)||!Number.isFinite(s.at)||!Number.isFinite(s.last)||s.last<s.at||!Array.isArray(s.events)||s.events.some(e=>typeof e?.type!=='string')))throw Error();
      paper=rows;paperRaw=raw;
    }
    paperError='';
  }catch{paperError='دفتر ذخیره‌شده خواندنی یا معتبر نیست؛ ثبت متوقف شد.';}
}
readPaper();
window.addEventListener('storage',e=>{if(e.key===paperKey||e.key===null){readPaper();render();}});
async function changePaper(action){
  const commit=()=>{
    readPaper();if(paperError)throw Error(paperError);
    const rows=action();if(!rows)return;
    const raw=JSON.stringify(rows);
    try{localStorage.setItem(paperKey,raw);}catch{throw Error('ذخیرهٔ دفتر ممکن نیست؛ تغییری ثبت نشد.');}
    paper=rows;paperRaw=raw;
  };
  if(navigator.locks)return navigator.locks.request(paperKey,commit);
  commit();
}
function log(text){events.unshift({at:Date.now(),text});events.length=Math.min(100,events.length);el('log').textContent=events.slice(0,12).map(e=>date(e.at)+' • '+e.text).join('\n');}
function settings(){const val=k=>el(k).valueAsNumber;return E.config({capital:val('capital'),risk:val('risk')/100,fee:val('fee')/100,slip:val('slip')/100,spread:val('spread')/100,minRR:val('rr'),maxSpread:val('max')/100,minUSD:val('volume')});}
function set(text){el('progress').textContent=text;}
function stop(){epoch++;running=false;busy=false;el('start').disabled=false;el('stop').disabled=true;quotes.clear();set('پایش متوقف است؛ سطوح صرفاً سابقه‌اند.');render();}
function start(){
  try{
    pin=el('pin').value.toUpperCase().trim();which=el('market').value;
    if(pin&&(!E.validSymbol(pin)||!pin.endsWith(which)))throw Error('نماد کامل متناسب با بازار وارد کنید؛ نمونه BTCUSDT');
    cfg=settings();if(!active())throw Error('ابتدا توقف اسکن اصلی را بردارید و صفحه را باز نگه دارید');
    readPaper();startedAt=Date.now();requestErrors=0;
    views.clear();seen.clear();tries.clear();quotes.clear();current='';universe=null;bookTime=statsTime=0;cycle=0;running=true;epoch++;el('start').disabled=true;el('stop').disabled=false;
    set('در صف آمار و دفتر نوبیتکس…');run(epoch);
  }catch(e){set(e.message);}
}
const valid=id=>running&&id===epoch&&active();
async function request(path,id){
  if(!valid(id))throw Error('صفحه غیرفعال است');
  try{
    const data=await get(path,()=>valid(id));
    if(!valid(id)||!data||typeof data!=='object')throw Error('درخواست لغو شد');return data;
  }catch(e){if(valid(id))requestErrors++;throw e;}
}
function updatePositions(id){
  if(!valid(id))return;
  let changed=false;
  const next=paper.map(s=>{
    if(s.exit)return s;
    const q=quotes.get(s.plan.symbol);
    if(!q||q.stale||q.stamp<=s.last)return s;
    const t=q.stamp,p=q.bid;
    changed=true;
    try{return E.advance({...s,gaps:(s.gaps||0)+Number(t-s.last>90000)},{t,o:p,h:p,l:p,c:p});}catch(e){log(e.message);return s;}
  });return changed?next:null;
}
async function snapshot(id){
  let stats=universe?.stats,received=statsTime;
  if(!stats||Date.now()-received>65000){stats=await request('/market/stats',id);received=Date.now();}
  const books=await request('/v3/orderbook/all',id),now=Date.now(),u=E.universe(stats,books,now);
  if(!u.list.length||now-received>100000)throw Error('دفتر خالی یا آمار کهنه');
  universe={...u,stats};statsTime=received;bookTime=now;quotes.clear();u.list.forEach(q=>quotes.set(q.symbol,q));
  try{await changePaper(()=>updatePositions(id));}catch(e){log(e.message);}
  if(!valid(id))throw Error('پایش متوقف است');
  el('options').innerHTML=u.list.filter(q=>q.symbol.endsWith(which)).map(q=>`<option value="${q.symbol}"></option>`).join('');
  for(const [s,v] of views)try{analyze(s,v.data,now);}catch(e){v.invalid=e.message;v.confirmed=false;}
  render();
}
function analyze(symbol,data,now){
  const benchmark=E.benchmark(symbol),ref=cache.get(benchmark),x=E.context(data,ref,mode(),now),q=quotes.get(symbol),prior=views.get(symbol);
  const model=study?.until<=now&&study?.[mode()]?.settings;
  const matches=model&&['fee','slip','minRR','spread','maxSpread','minUSD','capital','risk'].every(k=>Math.abs(model[k]-cfg[k])<1e-9);
  const d=E.decide(symbol,x,q,cfg,matches?study[mode()].evidence:{}),key=[symbol,mode(),d.time,d.top.id].join(':'),ok=d.top.state==='candidate';
  const same=ok&&!prior?.invalid&&prior?.key===key&&prior.d.top.state==='candidate'&&now-prior.d.at<=60000&&now-prior.q.stamp<=45000&&q.stamp>=prior.q.stamp&&q.stamp>=d.time;
  const confirmed=!!(same&&el('consent').checked&&q.stamp>prior.q.stamp&&q.stamp-prior.q.stamp>=3000);
  const row={symbol,benchmark,data,x,d,key,q,confirmed:confirmed||!!(same&&prior.confirmed&&el('consent').checked),usesHistory:!!matches};
  views.set(symbol,row);seen.add(symbol);
  if(d.top.hit&&(!prior||prior.key!==key||state(row)!==state(prior))){
    journal.unshift({at:now,key,regime:d.regime,state:state(row),row:d.top,quote:q});journal.length=Math.min(journal.length,500);
    if(confirmed&&state(row)==='confirmed')log(symbol+' • تأیید کاغذی '+E.names[d.top.id]);
  }
}
async function load(symbol,id){
  const m=E.modes[mode()],obj=cache.get(symbol)||{};cache.set(symbol,obj);
  const frames=symbol===E.benchmark(symbol)?[m.base,...m.higher,m.micro]:[...m.higher,m.base,m.micro];
  for(const tf of frames){
    const last=obj[tf]?.at(-1),step=E.MS[tf];
    if(last&&last[0]+2*step>Date.now())continue;
    set(`تحلیل ${symbol} • بازه ${tf} • ${seen.size} نماد بررسی شده`);
    const stamp=Date.now(),path=`/market/udf/history?symbol=${symbol}&resolution=${tf}&countback=500&to=${Math.floor(stamp/1000)}`;
    const raw=E.udf(await request(path,id));
    if(raw.some((b,i)=>i&&b[0]<=raw[i-1][0]))throw Error('تکرار یا ترتیب نامعتبر '+tf);
    // Never promote a previously forming bar to a final one after a boundary.
    obj[tf]=raw.filter(b=>b[0]+step<=stamp);
    if(Date.now()-bookTime>30000)await snapshot(id);
  }
  return obj;
}
function choose(){
  const list=universe.list.filter(q=>!q.stale&&q.symbol.endsWith(which)&&q.volume>=cfg.minUSD&&q.spread<=cfg.maxSpread);
  if(pin&&cycle%4===0&&!quotes.get(pin))log(pin+' • در فهرست دفتر معتبر نیست');
  if(pin&&quotes.has(pin)&&(!tries.has(pin)||cycle%4===0))return pin;
  list.sort((a,b)=>(tries.get(a.symbol)||0)-(tries.get(b.symbol)||0));
  if(cycle%4===2){
    const hot=new Set(prioritySymbols());
    const pick=list.find(q=>hot.has(q.symbol)&&Date.now()-(tries.get(q.symbol)||0)>60000);
    if(pick)return pick.symbol;
  }
  return list[0]?.symbol;
}
async function run(id){
  if(!valid(id)||busy)return;busy=true;let wait=5000,symbol;
  try{
    if(Date.now()-bookTime>23000||!universe)await snapshot(id);
    symbol=choose();if(!symbol)throw Error('با این قیود نماد نقدشونده پیدا نشد');
    tries.set(symbol,Date.now());cycle++;
    const benchmark=E.benchmark(symbol),ref=await load(benchmark,id);
    const data=symbol===benchmark?ref:await load(symbol,id);
    if(Date.now()-bookTime>18000)await snapshot(id);
    analyze(symbol,data,Date.now());if(!current)current=symbol;
    while(cache.size>48){const key=[...cache.keys()].find(s=>s!==E.benchmark(s)&&![symbol,pin,current].includes(s));cache.delete(key);views.delete(key);}
    set(`${symbol} • ${E.labels[views.get(symbol).d.regime]} | بررسی عمیق ${seen.size} از ${universe.list.filter(q=>q.symbol.endsWith(which)).length} دفتر بازار انتخابی • چرخه ${cycle}`);
  }catch(e){
    if(!valid(id))return;wait=12000;
    if(!symbol||Date.now()-bookTime>45000){bookTime=0;quotes.clear();}
    if(views.has(symbol))views.get(symbol).invalid=e.message;
    log((symbol||'دریافت')+' • '+e.message);set('پایش: '+e.message+'؛ تلاش مجدد با رعایت صف.');
  }finally{if(id===epoch){busy=false;render();if(valid(id))setTimeout(()=>run(id),wait);}}
}
function gate(v,at){return paperError||E.paperGate(v.d.top.plan,at,v.x.returns,paper,cfg.capital);}
function state(v,at=Date.now()){
  if(!running||!active()||v.invalid||quotes.get(v.symbol)!==v.q||at-v.q.stamp>45000||at>=v.d.expires||at-statsTime>100000)return 'stale';
  if(v.d.top.state==='candidate'&&gate(v,at))return 'blocked';
  return v.confirmed&&el('consent').checked?'confirmed':v.d.top.state;
}
const tile=(label,value)=>`<div><small>${label}</small><b>${value}</b></div>`;
function render(){
  const pool=[...views.values()],rank=['confirmed','candidate','watch','blocked','veto','late','idle','stale'];
  const rows=pool.sort((a,b)=>rank.indexOf(state(a))-rank.indexOf(state(b))||b.d.top.score-a.d.top.score);
  const u=universe;
  if(u){el('kpis').innerHTML=tile('بازار / دفتر معتبر',u.total+' / '+u.list.length)+tile('سهم مثبت ۲۴ساعته',pct(u.breadth))+tile('غربال عمیق',seen.size)+tile('تأیید کاغذی',pool.filter(v=>state(v)==='confirmed').length)+tile('دیرهنگام',pool.filter(v=>state(v)==='late').length);
    el('health').textContent=`حذف در ورودی ${JSON.stringify(u.rejected)} • دفتر کهنه ${u.list.filter(q=>q.stale).length} • زمان دریافت ${date(bookTime)} • نرخ تتر ${px(u.fx)} تومان • نمادهای تلاش‌شده ${tries.size}`;
    const fresh=rows.filter(v=>state(v)!=='stale'),screen=u.list.filter(q=>q.symbol.endsWith(which)&&!q.stale);
    const failed=screen.filter(q=>q.volume<cfg.minUSD||q.spread>cfg.maxSpread).length;
    const fires=E.keys.map(k=>E.names[k]+': '+fresh.filter(v=>v.d.rows.some(r=>r.id===k&&r.hit)).length);
    el('summary').textContent=`از شروع: ${Math.floor((Date.now()-startedAt)/1000)} ثانیه • خطای درخواست: ${requestErrors} • رد گردش/اسپرد از دفترهای تازهٔ انتخابی: ${failed} از ${screen.length}\nتحلیل تازه در حافظه: ${fresh.length} • روند صعودی: ${fresh.filter(v=>v.x.regime==='bull').length} • رد با علت R خالص: ${fresh.filter(v=>v.d.rows.some(r=>r.hit&&r.bans.includes('بازده خالص یا فضای سقف ناکافی'))).length}\n${fresh.length?'ماشه‌ها پیش از کنترل ریسک (هم‌پوشان): '+fires.join(' • '):'دادهٔ کافی برای نتیجه‌گیری دربارهٔ نبود فرصت نداریم.'}`;
  }
  const filter=el('filter').value,family=el('family').value;
  el('list').innerHTML=rows.filter(v=>(!filter||state(v)===filter)&&(!family||v.d.top.id===family)).map(v=>`<button type="button" class="ad-item ${v.symbol===current?'ad-active':''}" data-symbol="${v.symbol}"><b>${v.symbol}</b><span>${E.names[v.d.top.id]} · ${v.d.top.score}</span><em class="ad-${state(v)}">${status[state(v)]}</em></button>`).join('')||'هنوز ردیفی مطابق فیلتر نیست.';
  const v=views.get(current);
  if(v){
    const {d,x,q}=v,r=d.top,p=r.plan,st=state(v);
    el('detail').innerHTML=`<div class="ad-bar"><strong>${v.symbol} • ${E.labels[x.regime]}</strong><b class="ad-${st}">${status[st]}</b>${v.symbol.endsWith('USDT')?'<button type="button" id="ad-inspect">نمودار اصلی</button>':''}</div>
    <div>دفتر ${date(q.stamp)} • ${v.symbol.endsWith('IRT')?'تومان':'تتر'} • تقاضا ${px(q.bid)} / عرضه ${px(q.ask)} • اسپرد ${pct(q.spread)} • عمق خرید/فروش تا ۰٫۳٪: ${fmt(q.sell)}/${fmt(q.buy)} تتر</div>
    <div>جهت ${x.votes.map(a=>a.tf+': '+(a.trend===1?'↑':a.trend===-1?'↓':'↔')).join(' • ')} | حجم نسبی ${fmt(x.relVol)} • RSI ${fmt(x.osc)} • ATR ${px(x.atr)} • برتری به ${v.benchmark} ${pct(x.relative)}</div>
    ${st==='blocked'?`<b class="ad-veto">ثبت مسدود است: ${esc(gate(v,Date.now()))}</b>`:''}
    ${v.invalid?`<b class="ad-late">${esc(v.invalid)}</b>`:''}
    <p>${r.hit?E.names[r.id]+' • '+d.votes+' نامزد مستقل • فاصله '+fmt(r.drift)+' ATR • حرکت مصرف‌شده '+pct(r.used):'بدون ماشه معتبر؛ سطوح ورود ارائه نمی‌شود.'} ${r.hit?r.bans.join('، '):''}</p>
    ${['confirmed','candidate'].includes(st)?`<div class="ad-grid">${tile('ورود با لغزش',px(p.entry))}${tile('سقف تعقیب',px(p.limit))}${tile('توقف',px(p.stop))}${tile('۳۵٪ / باقی',px(p.first)+' / '+px(p.target))}${tile('R خالص وزنی',fmt(p.rr))}${tile('تعداد / ریسک تتری',px(p.qty)+' / '+fmt(p.riskUSD))}</div>
    <p>انقضا ${date(d.expires)} • خروج زمانی ${date(p.deadline)} • پس از هدف اول، سربه‌سر خالص و دنبالهٔ ۱٫۶ ATR</p>
    ${st==='confirmed'?'<button type="button" id="ad-enter">ثبت آزمایشی، بدون سفارش</button>':'در انتظار تأیید هزینه‌ها و دو دفتر تازهٔ مجزا'}`:''}
    <div class="ad-matrix">${d.rows.map(a=>`<div title="${a.why}"><strong>${E.names[a.id]}</strong><span>${a.score} • ${status[a.state]} • n=${a.n} • ${a.fit?'همسو':'غیرترجیحی'}</span><small>${a.why}${a.hit&&a.bans.length?' — '+a.bans.join('، '):''}</small></div>`).join('')}</div>
    <small>${v.usesHistory?'تعدیل آماری از ۲۰ نمونهٔ هم‌رژیم به بالا':'بدون وزن تاریخی همسان'} • هر ردیف یک فرضیه است، نه رأی مستقل آماری. در حالت کهنه تمام ردیف‌ها صرفاً سابقه‌اند.</small>`;
    if(el('inspect'))el('inspect').onclick=()=>inspect(v.symbol);
    if(el('enter'))el('enter').onclick=()=>enter(v);
  }else if(!running||!views.size)el('detail').textContent='برای بررسی یک نماد، آن را در اولویت دلخواه بنویسید و پایش را شروع کنید.';
  el('paper').innerHTML=paperError||paper.filter((s,i)=>!s.exit||i<75).map(s=>`<p><b>${esc(s.plan.symbol)}</b> • ${date(s.at)} | ${esc(s.exit||'باز')} | توقف ${px(s.stop)} • مانده ${pct(s.left)} • R ${fmt(s.r)} • سود/زیان تتری ${fmt(s.profit)} • وقفه ${esc(s.gaps||0)} • آخرین نمونه ${date(s.last)}<br>${s.events.map(e=>esc(e.type)+' @ '+px(e.px)).join(' ← ')}</p>`).join('')||'بدون موقعیت آزمایشی';
}
async function enter(v){
  try{
    await changePaper(()=>{
      const at=Date.now();
      if(views.get(v.symbol)!==v)throw Error('نرخ نیاز به تأیید مجدد دارد');
      const blocked=gate(v,at);if(blocked)throw Error(blocked);
      if(state(v,at)!=='confirmed')throw Error('نرخ نیاز به تأیید مجدد دارد');
      const position=E.open(v.d.top.plan,at);
      return [{...position,returns:v.x.returns},...paper];
    });
    set('فقط در دفتر آزمایشی ثبت شد.');
  }catch(e){set(e.message);}
  render();
}
function showStudy(){
  const s=localResult||study?.[mode()];if(!s)return;
  const m=s.portfolio;
  el('study').innerHTML=`<p>${localResult?'محاسبه محلی روی حافظهٔ همین صفحه':'گزارش همراه • '+date(study.until)} • ${s.mode} • ۴۰٪ اولیه و ۳ پنجره بعدی • با فرض اسپرد و لغزش، بدون دفتر تاریخی</p>
   <div class="ad-grid">${tile('معامله سبد',m.n)}${tile('میانگین R',fmt(m.avgR))}${tile('برد',pct(m.win))}${tile('افت تحقق‌یافته ٪',fmt(m.ddPct))}${tile('بازده مدل ٪',fmt(m.returnPct))}${tile('ضریب سود R',fmt(m.pf))}</div>
   ${s.folds.map(f=>`<div>${f.stage} • ${date(f.start)} تا ${date(f.end)} • ${f.portfolio.n} معامله • بازده ٪ ${fmt(f.portfolio.returnPct)} • خرید و نگهداری ٪ ${fmt(f.buyHoldPct)}</div>`).join('')}
   <p>خانواده‌ها پیش از سقف سبد؛ نمونه‌ها ممکن است هم‌پوشان باشند. بازهٔ تقریبی ۹۵٪ میانگین R، بدون اصلاح همبستگی:</p>
   <div class="ad-matrix">${E.keys.map(k=>{const a=s.byStrategy[k];return `<div><b>${E.names[k]}</b><span>${a?`n=${a.n} • R ${fmt(a.avgR)} • برد ${pct(a.win)} • PF ${fmt(a.pf)}`:'بدون معامله'}</span><small>${a?`[${fmt(a.lowR)}, ${fmt(a.highR)}] ${a.n<40?'نمونه کم':''}`:''}</small></div>`;}).join('')}</div>`;
}
function replay(){
  try{
    const quote=el('market').value,base=E.modes[mode()].base;
    const symbols=[...seen].filter(s=>s.endsWith(quote)&&cache.get(s)?.[base]?.length);
    if(!symbols.length)throw Error('ابتدا یک چرخه کامل پایش کنید');
    const selected=new Set([...symbols,...symbols.map(E.benchmark)]);
    const markets=Object.fromEntries([...selected].map(s=>[s,cache.get(s)]));
    if(symbols.some(s=>!markets[E.benchmark(s)]?.[base]?.length))throw Error('مرجع هم‌ارز BTC موجود نیست');
    const cfg={...settings(),quote};worker?.terminate();worker=new Worker('./adaptive-worker.js');el('work').textContent='در حال محاسبه…';
    worker.onmessage=({data})=>{worker.terminate();el('work').textContent=data.error||'تمام شد؛ نمونهٔ محلی به وزن زنده اضافه نمی‌شود.';if(data.result){localResult=data.result;showStudy();}};
    worker.onerror=()=>{el('work').textContent='اجرای Worker ممکن نشد';};worker.postMessage({markets,mode:mode(),until:Date.now(),cfg});
  }catch(e){el('work').textContent=e.message;}
}
el('start').onclick=start;el('stop').onclick=stop;el('filter').onchange=el('family').onchange=render;el('replay').onclick=replay;
el('list').onclick=e=>{const s=e.target.closest('[data-symbol]')?.dataset.symbol;if(s){current=s;render();}};
el('consent').onchange=()=>{for(const v of views.values())v.confirmed=false;render();};
for(const field of host.querySelectorAll('input:not([type=checkbox]),#ad-mode,#ad-market'))field.oninput=()=>{
  if(running)stop();if(field.id!=='ad-pin')el('consent').checked=false;
  worker?.terminate();localResult=null;el('work').textContent='';showStudy();
};
el('export').onclick=async()=>{
  try{const payload={version:'7.9.40',exportedAt:Date.now(),mode:mode(),cfg,events,paper,journal,study,localResult,seen:[...seen],
    coverage:universe&&{startedAt,requestErrors,statsTime,bookTime,total:universe.total,rejected:universe.rejected,list:universe.list},
    results:[...views.values()].map(({data,...v})=>({...v,state:state(v)}))};
    await save('nobitex-adaptive.json',new Blob([JSON.stringify(payload)],{type:'application/json'}));}catch(e){set(e.message);}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)stop();});
setInterval(()=>{if(!running)return;if(!active()){stop();return;}if(views.size)render();},5000);
fetch('./adaptive-study.json',{cache:'no-cache'}).then(r=>r.json()).then(x=>{study=x;showStudy();}).catch(()=>{el('work').textContent='گزارش همراه در دسترس نیست';});
render();
};
