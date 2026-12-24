/* Shared deterministic spot/long engine. OHLCV = [openTime_ms,o,h,l,c,v]. No transport, clock or account methods. */
(function(root,make){
  const lib=Object.freeze(make());
  if(typeof module==='object' && module.exports) module.exports=lib;
  else root.Adaptive=lib;
})(globalThis,()=>{
'use strict';
const MS={5:300000,15:900000,60:3600000,240:14400000,D:86400000};
const modes={fast:{base:'15',micro:'5',higher:['60','240','D']},swing:{base:'240',micro:'60',higher:['D']}};
const names={pull:'پولبک روند',break:'شکست کانال',test:'بازآزمایی شکست',squeeze:'خروج از فشردگی',range:'بازگشت از کف رنج',sweep:'جمع‌آوری نقدینگی',vwap:'بازپس‌گیری VWAP',momentum:'شتاب حجمی',div:'واگرایی صعودی',flag:'پرچم صعودی',relative:'قدرت نسبی به بیت‌کوین'};
const labels={bull:'روند صعودی',bear:'روند نزولی',box:'خنثی / رنج',tight:'فشردگی',expand:'گسترش دامنه',shock:'شوک / توقف',thin:'کم‌معامله'};
const keys=Object.keys(names),sum=a=>a.reduce((x,y)=>x+y,0),mean=a=>sum(a)/a.length;
const sd=a=>Math.sqrt(Math.max(0,mean(a.map(x=>x*x))-mean(a)**2));
const clip=(x,l,h)=>Math.min(h,Math.max(l,x));
const ema=(a,n)=>a.reduce((p,x)=>p+(x-p)*2/(n+1));
const rsi=a=>{const dif=a.slice(-14).map((v,i)=>v-a[a.length-15+i]);return 50+50*sum(dif)/(sum(dif.map(Math.abs))||1);};
const ult=a=>a.at(-1),positive=x=>Number.isFinite(x)&&x>0;
const validSymbol=s=>typeof s==='string'&&/^[A-Z0-9][A-Z0-9_]{0,23}(?:IRT|USDT)$/.test(s);
function benchmark(symbol){
  if(!validSymbol(symbol))throw Error('نماد نامعتبر');
  return symbol.endsWith('IRT')?'BTCIRT':'BTCUSDT';
}
const defaults={capital:1000,risk:.005,fee:.002,slip:.001,spread:.002,minRR:1.6,maxSpread:.004,minUSD:10000,maxAllocation:.2};
function config(v={}){
  const c={...defaults,...v};
  for(const [k,l,h] of [['capital',1,1e12],['risk',.0001,.02],['fee',0,.03],['slip',0,.03],['spread',0,.05],['minRR',1,10],['maxSpread',.0001,.02],['minUSD',1,1e10],['maxAllocation',.01,1]]){
    if(!Number.isFinite(c[k])||c[k]<l||c[k]>h)throw Error('پارامتر نامعتبر: '+k);
  }
  return c;
}
function udf(x){
  if(x?.s!=='ok'||!x.t?.length||![...'tohlcv'].every(k=>Array.isArray(x[k])&&x[k].length===x.t.length))throw Error('پاسخ ناقص کندل');
  return x.t.map((t,i)=>[t*1000,...[...'ohlcv'].map(k=>x[k][i]==null?NaN:Number(x[k][i]))]);
}
function endIndex(a,t){let l=0,r=a.length;while(l<r){const m=(l+r)>>>1;if(a[m][0]<=t)l=m+1;else r=m;}return l;}
function closed(data,tf,at,n){
  const step=MS[tf],a=data?.[tf];
  if(!Array.isArray(a)||!step||!Number.isFinite(at))throw Error('داده موجود نیست: '+tf);
  const end=endIndex(a,at-step),out=a.slice(Math.max(0,end-n),end);
  if(out.length<n||at-ult(out)[0]>=2*step)throw Error('کندل کهنه یا ناکافی: '+tf);
  for(let i=0;i<n;i++){
    const [t,o,h,l,c,v]=out[i];
    if(!Number.isSafeInteger(t)||t<=0||t+step>at||![o,h,l,c].every(positive)||!Number.isFinite(v)||v<0||h<Math.max(o,c)||l>Math.min(o,c)||(i&&t-out[i-1][0]!==step))throw Error('کندل نامعتبر، تکراری یا گسست: '+tf);
  }
  return out;
}
// Monetary comparisons are in USDT equivalents; charts and levels retain their native units.
function universe(stats,books,now){
  if(stats?.status!=='ok'||!stats.stats||books?.status!=='ok')throw Error('آمار یا دفتر سفارش نامعتبر');
  const rates=Object.entries(stats.stats).filter(([k,s])=>k.toLowerCase()==='usdt-rls'&&s?.isClosed===false);
  const fx=rates.length===1?Number(rates[0][1].latest)/10:NaN,list=[],rejected={},seen=new Set();
  const drop=k=>{rejected[k]=(rejected[k]||0)+1;};
  for(const [pair,s] of Object.entries(stats.stats)){
    const m=/^([a-z0-9][a-z0-9_]{0,23})-(usdt|rls)$/i.exec(pair);
    if(!m||!s||typeof s!=='object'){drop('symbol');continue;}
    if(s.isClosed!==false){drop('closed');continue;}
    const irt=m[2].toLowerCase()==='rls',scale=irt?10:1,unit=irt?fx:1,symbol=m[1].toUpperCase()+(irt?'IRT':'USDT'),book=books[symbol];
    const volume=Number(s.volumeDst)/scale/unit,last=Number(s.latest)/scale,change=Number(s.dayChange);
    if(seen.has(symbol))throw Error('نماد تکراری در آمار: '+symbol);
    seen.add(symbol);
    if(s.dayChange==null||![volume,last,unit].every(positive)||!Number.isFinite(change)){drop('stats');continue;}
    const asks=book?.asks,bids=book?.bids,bid=Number(bids?.[0]?.[0])/scale,ask=Number(asks?.[0]?.[0])/scale,stamp=Number(book?.lastUpdate);
    if(![bid,ask,stamp].every(positive)||bid>=ask||!Array.isArray(asks)||!Array.isArray(bids)||[...asks.slice(0,10),...bids.slice(0,10)].some(level=>!Array.isArray(level)||level.length<2)){drop('book');continue;}
    const depth=(rows,side,px)=>sum(rows.slice(0,10).map(([p,q],i)=>{
      const price=p/scale,diff=side*(price/px-1);
      if(!positive(price)||!positive(+q)||diff<0||(i&&side*(p-rows[i-1][0])<0))return NaN;
      return diff<=.003?price*q/unit:0;
    }));
    const buy=depth(asks,1,ask),sell=depth(bids,-1,bid),spread=ask/bid-1;
    if(!positive(buy)||!positive(sell)){drop('depth');continue;}
    const stale=stamp>now+2000||now-stamp>45000;
    const grade=12*Math.log10(volume)+4*Math.log10(Math.min(buy,sell))+Math.min(10,Math.abs(change))-spread*2400-(stale?100:0);
    const imbalance=(sell-buy)/(sell+buy);
    const concentration=Math.max(...[...asks.slice(0,10),...bids.slice(0,10)].map(([p,q])=>p*q/scale/unit).filter(Number.isFinite));
    list.push({symbol,unit,volume,last,change,bid,ask,stamp,buy,sell,spread,stale,grade,imbalance,largestLevelUSD:concentration});
  }
  return {list:list.sort((a,b)=>b.grade-a.grade),rejected,fx,total:Object.keys(stats.stats).length,breadth:list.length?list.filter(q=>q.change>0).length/list.length:null};
}
function context(data,benchmark,mode,at){
  const {base,micro,higher}=modes[mode],a=closed(data,base,at,90),fast=closed(data,micro,at,20);
  const votes=higher.map(tf=>{
    const c=closed(data,tf,at,50).map(b=>b[4]),f=ema(c,10),s=ema(c,30);
    return {tf,trend:ult(c)>f&&f>s?1:ult(c)<f&&f<s?-1:0};
  });
  const bias=mean(votes.map(x=>x.trend)),tick=fast.map(b=>b[4]),microOK=ult(tick)>=ema(tick,8)&&ult(fast)[5]>0;
  const c=a.map(b=>b[4]),v=a.map(b=>b[5]),p=ult(c),prev=c.at(-2),bar=ult(a),prior=a.slice(0,-1);
  const hi=bars=>Math.max(...bars.map(b=>b[2])),lo=bars=>Math.min(...bars.map(b=>b[3]));
  const ranges=a.slice(1).map((b,i)=>Math.max(b[2]-b[3],Math.abs(b[2]-c[i]),Math.abs(b[3]-c[i])));
  const atr=mean(ranges.slice(-15,-1));if(!positive(atr))throw Error('نوسان قابل اندازه‌گیری نیست');
  const relVol=ult(v)/(mean(v.slice(-21,-1))||Infinity),fastMA=ema(c,10),ma=ema(c,20),slow=ema(c,50);
  const width=4*sd(c.slice(-21,-1))/atr,mid=mean(c.slice(-21,-1)),upper=hi(prior.slice(-20)),lower=lo(prior.slice(-20));
  const compressed=width<3.2,accel=(p-c.at(-4))/atr,extension=(p-ma)/atr;
  const eff=Math.abs(p-c.at(-15))/(sum(c.slice(-14).map((x,i)=>Math.abs(x-c[c.length-15+i])))||Infinity);
  const trend=fastMA>ma&&ma>slow&&eff>.18?1:fastMA<ma&&ma<slow&&eff>.18?-1:0;
  const thin=v.slice(-20).filter(z=>z===0).length>4||!ult(v);
  const regime=thin?'thin':ult(ranges)>4*atr||Math.abs(accel)>5?'shock':ult(ranges)>1.7*atr&&relVol>1.3?'expand':compressed?'tight':trend===1?'bull':trend===-1?'bear':'box';
  const vw=a.slice(-24),vwap=sum(vw.map(b=>(b[2]+b[3]+b[4])/3*b[5]))/(sum(vw.map(b=>b[5]))||Infinity);
  const swing=prior.slice(-25,-5),pivot=lo(swing),idx=prior.findLastIndex(b=>b[3]===pivot),osc=rsi(c);
  const oldHigh=hi(swing),recent=prior.slice(-5),green=p>bar[1]&&p>prev,closePos=(p-bar[3])/(bar[2]-bar[3]||Infinity);
  let btc=null;
  if(benchmark){const ref=closed(benchmark,base,at,13);btc=ult(ref)[4]/ref[0][4]-1;}
  const relative=btc===null?null:p/c.at(-13)-1-btc;
  const cap=prior.slice(2,-2).filter((b,i)=>b[2]>p+.2*atr&&b[2]===hi(prior.slice(i,i+5))).map(b=>b[2]);
  const resistance=cap.length?Math.min(...cap):null,foundation=Math.min(lo(a.slice(-3)),p-.7*atr);
  const highFlag=hi(recent),lowFlag=lo(recent),reclaimed=bar[3]<lower&&p>lower&&closePos>.6;
  const rows=[];
  // Rules form independent hypotheses; no family is short-circuited by a previous hit.
  function rule(id,setup,trigger,anchor,floor,fit,why){
    rows.push({id,setup:!!setup,hit:!!(setup&&trigger),anchor,floor,fit:fit.includes(regime),why});
  }
  rule('pull',ma>slow&&bar[3]<=ma+.45*atr&&bar[3]>ma-1.2*atr,green&&p>ma,ma,foundation,['bull','box'],'تماس EMA20 و بسته‌شدن مثبت بالای آن');
  rule('break',p>upper-.6*atr,p>upper&&relVol>=1.25&&closePos>.65,upper,upper-1.15*atr,['expand','bull','tight'],'بسته‌شدن بالای سقف ۲۰ کندل با حجم ≥۱٫۲۵');
  rule('test',hi(recent)>oldHigh+.25*atr&&prev>oldHigh,bar[3]<=oldHigh+.35*atr&&p>oldHigh&&green,oldHigh,oldHigh-.85*atr,['bull','box'],'بازآزمایی سقف شکسته‌شده طی ۵ کندل');
  rule('squeeze',compressed,p>mid+width*atr/2&&relVol>1.15&&green,mid+width*atr/2,mid-.35*atr,['tight','expand'],'باند باریک و خروج حجمی بالای دو انحراف معیار');
  rule('range',!trend&&bar[3]<lower+.55*atr&&upper-lower>3*atr,green&&p>lower&&osc<50,lower+.25*atr,lower-.45*atr,['box','tight'],'کف کانال بدون روند و بازگشت با RSI زیر ۵۰');
  rule('sweep',bar[3]<lower,reclaimed&&relVol>1,lower,bar[3]-.25*atr,['box','expand','bear'],'شکست کاذب کف و بسته‌شدن در ۴۰٪ بالای دامنه');
  rule('vwap',prev<=vwap&&p>vwap-.5*atr,green&&p>vwap&&relVol>1,vwap,foundation,['box','bull'],'عبور صعودی از VWAP متحرک ۲۴ کندلی');
  rule('momentum',accel>1,accel>1.45&&relVol>1.6&&p>fastMA&&closePos>.7,prev,prev-.9*atr,['expand','bull'],'شتاب سه کندلی با حجم بالای ۱٫۶ برابر');
  rule('div',bar[3]<pivot&&idx>=15,green&&osc>rsi(c.slice(0,idx+1))+4&&osc<56,pivot,bar[3]-.3*atr,['box','bear'],'کف پایین‌تر با RSI بالاتر از کف قبلی و برگشت');
  rule('flag',c.at(-6)-c.at(-12)>2*atr&&highFlag-lowFlag<2.8*atr,p>highFlag&&relVol>1,highFlag,lowFlag-.2*atr,['bull','tight'],'میله صعودی، تراکم پنج کندل و شکست');
  rule('relative',relative!==null&&relative>atr/p,green&&p>hi(prior.slice(-4))&&p>ma&&btc>-.025,hi(prior.slice(-4)),foundation,['bull','expand','box'],'برتری بر BTC طی ۱۲ کندل و شکست سقف کوتاه');
  const peakIndex=prior.findLastIndex(b=>b[2]===oldHigh);
  const fading=peakIndex>=15&&p>oldHigh&&osc+4<rsi(c.slice(0,peakIndex+1));
  const failedBreak=bar[2]>upper+.2*atr&&p<upper&&closePos<.45;
  const since=fast.filter(b=>b[0]>=bar[0]+MS[base]);
  const returns=c.slice(-30).map((p,i)=>[a[i+a.length-30][0],p/c[i+c.length-31]-1]);
  const strength=trend===1?(eff>.45&&bias>0?'strong':'weak'):null;
  // Descriptive evidence only; the support count is not a win probability.
  const priorMA=ema(c.slice(0,-5),20),early=prior.slice(-19,-9),late=a.slice(-10);
  const structure=hi(late)>hi(early)&&lo(late)>lo(early)?1:hi(late)<hi(early)&&lo(late)<lo(early)?-1:0;
  const slope=(ma-priorMA)/atr,rangeRatio=ult(ranges)/atr;
  const alignment=[structure,Math.sign(slope),Math.sign(bias),Math.sign(p-ma)].filter(s=>s===trend).length;
  const transition=!!(trend&&(structure===-trend||slope*trend<0||bias*trend<0));
  const diagnostic={structure,slope,rangeRatio,width,alignment:trend?alignment:null,transition};
  return {mode,at,time:bar[0]+MS[base],since,p,atr,regime,returns,strength,diagnostic,fading,failedBreak,votes,bias,microOK,btc,relative,relVol,osc,eff,extension,accel,upper,lower,resistance,ma,vwap,rows};
}
function decide(symbol,x,q,settings,book={}){
  if(!validSymbol(symbol))throw Error('نماد نامعتبر');
  const cfg=config(settings),{atr,p,regime,at,time,mode}=x,step=MS[modes[mode].base],common=[];
  const expires=time+MS[modes[mode].micro]*2;
  if(!q||q.symbol!==symbol||![q.ask,q.bid,q.unit,q.buy,q.sell,q.volume,q.stamp].every(positive)||q.ask<=q.bid||q.stamp>at+2000||at-q.stamp>45000||q.stale)throw Error('دفتر سفارش نامعتبر یا کهنه');
  if(q.volume<cfg.minUSD)common.push('گردش کم');
  if(q.ask/q.bid-1>cfg.maxSpread)common.push('اسپرد زیاد');
  if(!x.microOK)common.push('تأیید بازه پایین غایب');
  if(x.fading)common.push('واگرایی منفی نسبت به سقف پیشین');
  if(x.failedBreak)common.push('شکست ناموفق سقف');
  if(x.bias<-.5)common.push('تعارض روند بالادست');
  if(x.btc==null||x.btc<-.045)common.push('ریسک یا نبود مرجع BTC');
  if(regime==='thin'||regime==='shock')common.push(labels[regime]);
  if(at<time+MS[modes[mode].micro])common.push('انتظار برای اولین کندل تأیید پس از ماشه');
  if(at>=expires||at<time||q.stamp<time)common.push('انقضا یا دفتر پیش از سیگنال');
  if(Math.abs(q.ask-p)>1.5*atr||Math.abs(q.ask/p-1)>.08)common.push('واگرایی قیمت و کندل');
  const entry=q.ask*(1+cfg.slip),paid=entry*(1+cfg.fee),sale=(1-cfg.slip)*(1-cfg.fee);
  const rows=x.rows.map(row=>{
    const {id,anchor,floor,setup,hit}=row,bans=[...common];
    const stop=Math.min(floor,p-.85*atr),risk=p-stop;
    const ceiling=x.resistance===null?Infinity:x.resistance-.12*atr;
    const fit=row.fit&&!cfg.staticRules;
    const target=Math.min(ceiling,p+risk*(fit?3.6:3.1),id==='range'?x.upper-.12*atr:Infinity);
    const first=Math.min(p+1.45*risk,p+(target-p)*.6),fraction=.35;
    const loss=paid-stop*sale,gain=(fraction*first+(1-fraction)*target)*sale-paid,rr=loss>0?gain/loss:0;
    const used=(entry-anchor)/Math.max(target-anchor,atr*.01),drift=(entry-anchor)/atr;
    const late=drift>1.25||used>.48||x.extension>3.3||x.osc>81||entry>=first||entry>p+.6*atr;
    const directional=['pull','break','test','squeeze','momentum','flag','relative'].includes(id);
    if(x.since?.some(b=>b[3]<=stop||b[2]>=first))bans.push('عبور از توقف یا هدف پیش از ورود');
    if(regime==='bear'&&directional&&!cfg.staticRules)bans.push('رژیم ناسازگار');
    if(late)bans.push('دیرهنگام؛ تعقیب ممنوع');
    if(stop<=0||entry<=stop||entry<anchor-.45*atr||risk>2.8*atr||loss<=0)bans.push('ابطال ساختار یا توقف دور');
    if(rr<cfg.minRR||first*sale<=paid||!Number.isFinite(rr))bans.push('بازده خالص یا فضای سقف ناکافی');
    const liquidity=.1*Math.min(q.buy,q.sell)*q.unit;
    const riskScale=regime==='expand'?.5:1;
    const qty=loss>0?Math.max(0,Math.min(cfg.capital*q.unit*cfg.risk*riskScale/loss,cfg.capital*q.unit*cfg.maxAllocation/paid,liquidity/paid)):0;
    if(qty*paid/q.unit<5)bans.push('عمق ناکافی برای اندازه حداقلی مدل');
    const evidence=!cfg.staticRules&&book[mode+'|'+id+'|'+regime];
    const n=evidence?.n||0,edge=n>=20?clip(evidence.avgR*n/(n+40),-.5,.5):0;
    if(n>=40&&evidence.highR<0)bans.push('سابقه منفی خارج نمونه');
    const opportunity=Math.round(clip((hit?46:setup?26:4)+(fit?13:0)+10*x.bias+Math.min(x.relVol,3)*4+(x.microOK?8:0)+clip((x.relative||0)*160,-5,5)+edge*24-15*Number(late),0,100));
    const tradeability=Math.round(clip(35*clip(rr/(2*cfg.minRR),0,1)+20*clip(1-(q.ask/q.bid-1)/cfg.maxSpread,0,1)+20*clip(q.volume/(2*cfg.minUSD),0,1)+25*clip(qty*paid/q.unit/(cfg.capital*cfg.maxAllocation),0,1),0,100));
    const score=Math.round(.7*opportunity+.3*tradeability);
    if(score<55)bans.push('امتیاز پایین');
    const state=!setup?'idle':!hit?'watch':late?'late':bans.length?'veto':'candidate';
    const weighted=fraction*first+(1-fraction)*target;
    const maxPaid=Math.min(first*sale,(weighted+cfg.minRR*stop)*sale/(1+cfg.minRR));
    const limit=Math.min(anchor+1.25*atr,anchor+.48*Math.max(target-anchor,atr*.01),p+.6*atr,first,maxPaid/(1+cfg.fee))/(1+cfg.slip);
    const lower=Math.max(stop,anchor-.45*atr)/(1+cfg.slip);
    return {...row,state,score,opportunity,tradeability,bans,late,drift,used,edge,n,plan:{symbol,id,regime,mode,time,expires,lower,limit,entry,paid,stop,first,target,rr,fraction,qty,riskScale,riskUSD:qty*loss/q.unit,atr,unit:q.unit,loss,sale,deadline:time+12*step}};
  });
  const rank={candidate:4,late:2,veto:2,watch:1,idle:0};
  rows.sort((a,b)=>rank[b.state]-rank[a.state]||b.score-a.score);
  return {symbol,mode,at,time,expires,regime,rows,top:rows[0],votes:rows.filter(r=>r.state==='candidate').length};
}
function open(plan,at){
  if(!Number.isFinite(at)||at>=plan.expires||at<plan.time+MS[modes[plan.mode].micro]||!(plan.paid>plan.stop&&plan.target>plan.first&&plan.first>plan.entry&&plan.qty>0&&plan.stop>0&&plan.loss>0))throw Error('طرح منقضی یا نامعتبر');
  return {plan,at,last:at,stop:plan.stop,left:1,net:0,high:plan.entry,low:plan.entry,events:[]};
}
// Apply only observations made after entry. Stop takes priority for ambiguous bars;
// new trailing stops become effective on the NEXT observation, not retrospectively.
function advance(pos,obs){
  const {t,o,h,l,c}=obs,p=pos.plan;
  if(pos.exit||t<=pos.last)return pos;
  if(![o,h,l,c,t].every(positive)||l>Math.min(o,c)||h<Math.max(o,c))throw Error('مشاهده نامعتبر');
  const s={...pos,last:t,events:[...pos.events]};
  function fill(type,px,part){
    s.net+=part*(px*p.sale-p.paid);s.left-=part;s.events.push({t,type,px,part});
    if(s.left<1e-8){s.exit=type;s.r=s.net/p.loss;s.profit=s.net*p.qty/p.unit;s.returnPct=100*s.net/p.paid;}
  }
  s.low=Math.min(pos.low,l);s.high=Math.max(pos.high,h);
  if(l<=pos.stop)fill(pos.left===1?'stop':'trail',Math.min(o,pos.stop),pos.left);
  else{
    if(s.left===1&&h>=p.first){fill('partial',p.first,p.fraction);s.stop=Math.max(s.stop,p.paid/p.sale);}
    if(h>=p.target)fill('target',p.target,s.left);
    else if(t>=p.deadline)fill('time',c,s.left);
    else if(s.left<1)s.stop=Math.max(s.stop,Math.min(c,s.high-1.6*p.atr));
  }
  s.mae=(p.entry-s.low)/p.loss;s.mfe=(s.high-p.entry)/p.loss;
  return s;
}
// Matching timestamps only: no zero padding, no correlation inferred across frequencies.
function correlation(a,b){
  const usable=series=>Array.isArray(series)&&series.every((row,i)=>Array.isArray(row)&&Number.isSafeInteger(row[0])&&Number.isFinite(row[1])&&(!i||row[0]>series[i-1][0]));
  if(!usable(a)||!usable(b))return null;
  const index=new Map(a),pairs=b.filter(([t])=>index.has(t));
  if(pairs.length<20)return null;
  const x=pairs.map(([t])=>index.get(t)),y=pairs.map(([,r])=>r);
  if(x.every(r=>r===x[0])||y.every(r=>r===y[0]))return null;
  const mx=mean(x),my=mean(y),scale=sd(x)*sd(y);
  return scale?clip(mean(x.map((r,i)=>(r-mx)*(y[i]-my)))/scale,-1,1):null;
}
// This guard only reads entry data for open positions. Daily resets use UTC.
function riskGate(next,ledger,capital){
  if(!positive(capital)||[next,...ledger].some(t=>!positive(t.start)||t.start>next.start||!positive(t.risk)||!positive(t.cost)||!validSymbol(t.symbol)||(t!==next&&(!(t.end>=t.start)||(t.end<=next.start&&!Number.isFinite(t.pnl))))))return 'دفتر ریسک نامعتبر';
  const live=ledger.filter(t=>t.end>next.start),asset=s=>s.replace(/(USDT|IRT)$/,'');
  if(live.length>=3)return 'سه موقعیت باز';
  if(live.some(t=>asset(t.symbol)===asset(next.symbol)))return 'دارایی هم‌پوشان';
  for(const t of live){
    const rho=correlation(t.returns,next.returns);
    if(!Number.isFinite(rho))return 'همبستگی نامعلوم؛ داده هم‌زمان کافی نیست';
    if(rho>=.8)return 'همبستگی مثبت بالا';
  }
  let equity=capital,peak=capital,day=0;
  for(const t of ledger.filter(t=>t.end<=next.start).sort((a,b)=>a.end-b.end)){
    equity+=t.pnl;peak=Math.max(peak,equity);
    if(Math.floor(t.end/MS.D)===Math.floor(next.start/MS.D))day+=t.pnl;
  }
  if(day<=-capital*.015)return 'حد زیان روزانه';
  if(equity<=peak*.94)return 'توقف افت سرمایه';
  if(sum(live.map(t=>t.risk))+next.risk>Math.min(equity,capital)*.015+1e-7)return 'ریسک کل';
  if(sum(live.map(t=>t.cost))+next.cost>Math.min(equity,capital)+1e-7)return 'سرمایه ناکافی';
  return null;
}
function exposure(plan,start,returns){
  return {symbol:plan.symbol,start,returns,risk:plan.riskUSD,cost:plan.paid*plan.qty/plan.unit};
}
function paperGate(plan,at,returns,positions,capital){
  if(!Array.isArray(positions)||positions.some(s=>!s?.plan||!Number.isFinite(s.at)||!Number.isFinite(s.last)||s.last<s.at||(s.exit&&!Number.isFinite(s.profit))))return 'دفتر ریسک نامعتبر';
  if(positions.some(s=>s.plan.symbol===plan.symbol&&s.plan.time===plan.time))return 'ورود تکراری';
  const ledger=positions.map(s=>({...exposure(s.plan,s.at,s.returns),end:s.exit?s.last:Infinity,pnl:s.profit}));
  return riskGate(exposure(plan,at,returns),ledger,capital);
}
function flow(data,at){
  if(data?.status!=='ok'||!Array.isArray(data.trades))return null;
  const seen=new Set();let buy=0,sell=0,latest=0,first=Infinity;
  for(const t of data.trades){
    const v=+t?.volume,time=+t?.time;
    if(!positive(v)||!positive(+t.price)||!positive(time)||time>at+2000||at-time>300000||!['buy','sell'].includes(t.type))continue;
    const k=[time,t.price,v,t.type].join('|');if(seen.has(k))continue;
    seen.add(k);latest=Math.max(time,latest);first=Math.min(time,first);
    if(t.type==='buy')buy+=v;else sell+=v;
  }
  return latest?{at,latest,first,n:seen.size,buy,sell,delta:buy-sell}:null;
}
return {MS,modes,keys,names,labels,validSymbol,benchmark,defaults,config,udf,closed,endIndex,universe,context,decide,open,advance,correlation,riskGate,exposure,paperGate,flow};
});
