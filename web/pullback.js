// Passive observer of the existing scanner. No fetch, publication, notification or order API.
(function(root){
'use strict';
const KEY='nb4:pullback-lab-v1', LIMIT=300, LIFE=15*60000, MAX_AGE=15000;
const RR_LEVELS=[2.5,2,1.75,1.5];
const market=/^[A-Z0-9]{1,24}USDT$/;
const positive=n=>Number.isFinite(n)&&n>0;
const policy=p=>JSON.stringify([p.minRR,p.maxSpread,p.minVolume,p.minQuality,p.costAssumptionsConfirmed,p.feeRate,p.sellFeeRate,p.slippageRate,p.riskPct,p.capital]);
const labels={watch:'در انتظار پولبک',spread:'در انتظار کاهش اسپرد',touch:'لمس قیمت؛ هنوز بدون مجوز',review:'اقتصاد مناسب؛ در انتظار تأیید نهایی',confirmed:'مجوز موتور اصلی ثبت شد',expired:'پایان بازهٔ پایش',invalid:'ابطال محدوده یا ماشه',stale:'توقف به دلیل نقص یا کهنگی داده',policy:'تغییر تنظیمات',changed:'تغییر الگو',noTarget:'هدف معتبر موجود نیست',outside:'قیمت مناسب در محدوده یافت نشد',stopped:'عبور از حد ضرر اولیه',interrupted:'پایش قبلی پیوسته نیست'};
// computeRisk can return a positive target whose proceeds do not cover costs.
// Both forms are rejections, never price estimates or scanner confirmations.
function missingTarget(r){
  return r?.rrNet===null&&!!r.rrUnavailableReason&&
    (r.takeProfit===null||(positive(r.takeProfit)&&Number.isFinite(r.netReward)&&r.netReward<=0));
}
function valid(op,p,now,healthy){
  const c=op.coin,a=op.analysis,r=a?.risk,s=a?.snapshotMeta;
  const noTarget=missingTarget(r);
  if(!healthy||a?.backtestMode||c.marketClosed||!positive(c.quoteAt)||now<c.quoteAt||now-c.quoteAt>MAX_AGE||
    !(c.bestAsk>=c.bestBid&&positive(c.bestBid)&&positive(c.bestAsk))||!p.costAssumptionsConfirmed||
    !op.surveillanceEligible||!op.triggerFramesReady||!op.triggerFresh5||!op.triggerFresh15||
    !s?.dataCoherent||s.quoteAt!==c.quoteAt||s.ask!==c.bestAsk||s.bid!==c.bestBid||s.lagBars1h!==0||s.lagBars4h!==0||
    !r||!positive(r.netRisk)||r.snapshotId!==s.id||!s.settings||policy(s.settings)!==policy(p)||
    (!noTarget&&r.integrity?.valid!==true)||r.entry!==c.bestAsk||!positive(r.stopLoss)||r.stopLoss>=c.bestBid||
    !Number.isFinite(r.spread)||r.spread<0||Math.abs(r.spread-2*(c.bestAsk-c.bestBid)/(c.bestAsk+c.bestBid))>1e-9||
    !Number.isFinite(c.volume)||c.volume<p.minVolume||
    !positive(op.triggerCandleAt)||op.triggerCandleAt+300000>now||now-op.triggerCandleAt>900000)return false;
  return validFrames(a,now,op.triggerCandleAt)&&['اعتبار داده اجباری','حجم ۲۴ساعته'].every(name=>op.decision?.risks?.some(g=>g.name===name&&g.ok===true));
}
function validFrames(a,now,triggerAt){
  const frames=a.tfMap,s=a.snapshotMeta;
  if(s.lagBars1h!==0||s.lagBars4h!==0)return false;
  for(const [k,ms] of [['5m',300000],['15m',900000],['1h',3600000],['4h',14400000],['1d',86400000]]){
    const f=frames?.[k];if(k==='1d'&&!f?.ready)continue;
    const t=f?.candles?.at(-1)?.t;
    if(!f?.ready||!/^Nobitex(?: |$)/.test(f.source)||f.stale||f.networkError||f.validation?.invalid||f.validation?.duplicates||!positive(t)||t+ms>now||
       (k==='1h'&&t!==s.last1h)||(k==='4h'&&t!==s.last4h)||
       (k==='5m'&&((triggerAt!==undefined&&t!==triggerAt)||now-t>3*ms))||(k==='15m'&&now-t>3*ms))return false;
    const bars=f.candles;
    if(bars.length<22||bars.slice(-22).some((bar,i,list)=>i&&bar.t-list[i-1].t!==ms))return false;
  }
  return true;
}
function economic(r,p){
  return !!r&&positive(r.entry)&&positive(r.stopLoss)&&r.entry>r.stopLoss&&(r.entry-r.stopLoss)/r.entry<=.08&&
    positive(r.takeProfit)&&r.takeProfit>r.entry&&r.ceiling>r.takeProfit&&r.resistanceRoomPct>1&&
    Number.isFinite(r.rrNet)&&r.rrNet>=p.minRR&&Number.isFinite(r.spread)&&r.spread>=0&&r.spread<=p.maxSpread&&
    positive(r.positionSize)&&positive(r.notional)&&r.notional<=p.capital+1e-8;
}
// Structural levels can jump. Sample downwards, then refine only the first passing interval.
// Reprice both sides at the observed relative spread; recompute ATR stop, structure and costs.
function estimate(op,p,priceRisk){
  const c=op.coin,r=op.analysis.risk,lo=op.entryLow,hi=Math.min(c.bestAsk,op.entryHigh);
  if(!positive(lo)||!positive(hi)||hi<lo||missingTarget(r)||!positive(r.takeProfit)||r.spread>p.maxSpread)return null;
  const evaluate=ask=>{
    const bid=ask*(c.bestBid/c.bestAsk);
    if(bid<=r.stopLoss)return null;
    const risk=priceRisk({...c,bestAsk:ask,bestBid:bid},op.analysis,r.tfKey);
    return risk?.entry===ask&&economic(risk,p)?{price:ask,stop:risk.stopLoss,target:risk.takeProfit,rr:risk.rrNet,at:c.quoteAt,ask:c.bestAsk,spread:r.spread}:null;
  };
  let upper=hi;
  for(let i=0;i<=24;i++){
    const ask=i===24?lo:hi-(hi-lo)*i/24;
    let best=evaluate(ask);
    if(best){
      for(let j=0;i>0&&j<10;j++){
        const mid=(upper+best.price)/2,better=evaluate(mid);
        if(better)best=better;else upper=mid;
      }
      return best;
    }
    if(hi===lo)break;
    upper=ask;
  }
  return null;
}
// Display only. No score or shadow pattern is consumed by the authorization path.
const patternLabels={trend:'ادامه روند',breakout:'شکست مقاومت',retest:'شکست و پولبک',support:'بازگشت از حمایت',squeeze:'خروج از فشردگی',ema:'اصلاح تا میانگین'};
const causeLabels={risk:'ریسک یا بازده',spread:'اسپرد زیاد',aboveZone:'بالای محدوده',noTarget:'نبود هدف معتبر'};
const outcomeLabels={watching:'باز',stop:'حد ضرر فرضی',target:'هدف فرضی',timeout:'پایان مهلت',gap:'داده ناکافی',excluded:'بدون مدل معتبر'};
function readiness(op,p,at){
  const c=op.coin||{},r=op.analysis?.risk,s=op.analysis?.snapshotMeta;
  const data=!!(op.surveillanceEligible&&s?.dataCoherent&&s.quoteAt===c.quoteAt&&positive(c.quoteAt)&&at>=c.quoteAt&&at-c.quoteAt<=MAX_AGE&&op.triggerFresh5&&op.triggerFresh15&&op.decision?.risks?.some(g=>g.name==='اعتبار داده اجباری'&&g.ok===true));
  const parts={structure:op.triggerContextReady&&!op.formingOnly?20:0,rr:Number.isFinite(r?.rrNet)&&r.rrNet>=p.minRR?20:0,
    trigger:op.trigger5Ready&&op.triggerFresh5?20:0,volume:Number.isFinite(c.volume)&&c.volume>=p.minVolume?10:0,
    zone:op.triggerPriceInZone?15:0,spread:Number.isFinite(r?.spread)&&r.spread>=0&&r.spread<=p.maxSpread?5:0,data:data?10:0};
  const wait=[];
  if(!p.costAssumptionsConfirmed)wait.push('تأیید هزینه‌ها');
  if(!parts.data)wait.push('دادهٔ تازه و کندل بسته');
  if(!parts.volume)wait.push('افزایش حجم ۲۴ساعته');
  if(!parts.structure)wait.push('تأیید ساختار ۱۵ دقیقه‌ای');
  if(!parts.trigger)wait.push('تأیید کندل و حجم ۵ دقیقه‌ای');
  if(missingTarget(r))wait.push(r.rrUnavailableReason);
  else if(!parts.rr)wait.push(`بهبود R/R خالص تا ${p.minRR}`);
  if(!parts.spread)wait.push(`اسپرد حداکثر ${(p.maxSpread*100).toFixed(3)}٪`);
  if(!parts.zone&&positive(op.entryLow))wait.push(c.bestAsk<op.entryLow?'قیمت زیر محدوده است':'بازگشت قیمت به محدوده');
  if(op.pipelineStage==='await-quote')wait.push('مظنهٔ متمایز پس از حداقل ۶ ثانیه');
  if(!wait.length&&!op.triggerReady)wait.push(op.executionBlockers?.[0]||op.reasons?.[0]||'تأیید موتور اصلی');
  return {percent:Object.values(parts).reduce((a,b)=>a+b,0),parts,wait};
}
// Initial, overlapping labels only. Use the closed window available at rejection, not later bars.
function patterns(op){
  const f=op.analysis.tfMap['5m'],bars=f.candles.slice(-22),b=bars.at(-1),prev=bars.at(-2);
  if(bars.length!==22||!op.triggerContextReady||b.c<=b.o||!positive(op.volumeRatio))return [];
  const top=list=>Math.max(...list.map(k=>k.h)),prior=top(bars.slice(0,-2)),vol=op.volumeRatio;
  const up=op.trend1>=50&&op.trend4>=50&&op.ema9_15>op.ema20_15;
  const breakout=b.c>top(bars.slice(1,-1))&&vol>=1.15;
  const support=op.analysis.risk.support,held=x=>positive(x)&&b.l>=x*.997&&b.l<=x*1.003&&b.c>x;
  const span=i=>{const w=bars.slice(i,i+5);return top(w)-Math.min(...w.map(x=>x.l));};
  const tests={trend:up&&prev.c<prev.o&&b.l>=prev.l&&b.c>prev.h&&vol>=1,
    breakout,retest:prev.c>prior&&held(prior)&&vol>=.85,
    support:op.analysis.risk.supportTouches>=2&&held(support)&&prev.c<prev.o&&b.c>prev.h&&vol>=1,
    squeeze:breakout&&span(6)>span(11)&&span(11)>span(16)&&span(16)>0,
    ema:up&&held(f.metrics?.ema20)&&b.c>prev.h&&vol>=1};
  return Object.keys(tests).filter(k=>tests[k]);
}
function summarize(rows){
  const done=rows.filter(x=>['stop','target','timeout'].includes(x.outcome)&&Number.isFinite(x.netPct));
  const n=key=>rows.filter(x=>x.outcome===key).length;
  return {total:rows.length,confirmed:rows.filter(x=>x.confirmedAt).length,spreadRecovered:rows.filter(x=>x.spreadRecoveredAt).length,
    target:n('target'),stop:n('stop'),timeout:n('timeout'),incomplete:rows.length-done.length,closed:done.length,
    meanNetPct:done.length?done.reduce((sum,x)=>sum+x.netPct,0)/done.length:null};
}
function create({read,write,now},priceRisk){
  let rows=[],dirty=false,warning=false;
  const active=new Map(),tracking=new Map(),comparisons=new Map();
  try{
    const data=JSON.parse(read(KEY)||'[]');
    if(!Array.isArray(data))throw Error();
    rows=data.filter(x=>x&&market.test(x.symbol)&&positive(x.start)&&Object.hasOwn(labels,x.state)).slice(-LIMIT);
    for(const row of rows){
      if(!row.end){row.end=now();row.state='interrupted';dirty=true;}
      if(row.outcome==='watching'){row.outcome='gap';dirty=true;}
      for(const m of Object.values(row.comparisons||{}))if(m?.outcome==='waiting'||m?.outcome==='open'){m.outcome='gap';dirty=true;}
    }
  }catch{warning=true;}
  function flush(){if(!dirty)return;try{if(write(KEY,JSON.stringify(rows))===null)throw Error();dirty=false;}catch{warning=true;}}
  function finish(row,state,at){row.state=state;row.end=at;row.result=labels[state];active.delete(row.symbol);dirty=true;}
  // Counterfactual: buy at initial ask, exit at a later observable bid, never a predicted price.
  function settle(x,outcome,at,bid){
    tracking.delete(x.key);dirty=true;x.outcome=outcome;x.outcomeAt=at;
    if(positive(bid)){
      x.exitBid=bid;
      x.netPct=100*(bid*(1-(x.sellFee??x.fee))*(1-x.slip)/(x.initialAsk/(1-x.fee)*(1+x.slip))-1);
    }
  }
  function follow(x,op,p,at,healthy){
    const c=op.coin,q=c.quoteAt,a=op.analysis,s=a?.snapshotMeta;
    if(q<x.sampleAt)return;
    if(!healthy||c.marketClosed||a?.backtestMode||!s?.dataCoherent||s.quoteAt!==q||s.bid!==c.bestBid||s.ask!==c.bestAsk||
      !validFrames(a,at)||
      !positive(q)||at<q||at-x.sampleAt>MAX_AGE||at>x.expires||!positive(c.bestBid)||!positive(c.bestAsk)||c.bestBid>c.bestAsk||x.policy!==policy(p))return settle(x,'gap',at);
    if(q===x.sampleAt)return;
    x.sampleAt=q;x.sampleBid=c.bestBid;dirty=true;
    if(c.bestBid<=x.stop)settle(x,'stop',q,c.bestBid);
    else if(c.bestBid>=x.initialTarget)settle(x,'target',q,c.bestBid);
    else if(q===x.expires)settle(x,'timeout',q,c.bestBid);
  }
  function finishComparison(row,m,outcome,at,bid){
    m.outcome=outcome;m.outcomeAt=at;dirty=true;
    if(positive(bid)&&m.entry){m.exitBid=bid;m.netPct=100*(bid*(1-(row.sellFee??row.fee))*(1-row.slip)/(m.entry/(1-row.fee)*(1+row.slip))-1);}
  }
  function followComparisons(row,op,p,at,healthy){
    const c=op.coin,q=c.quoteAt,a=op.analysis,s=a?.snapshotMeta,r=a?.risk;
    if(q<=row.comparisonAt)return;
    for(const m of Object.values(row.comparisons)){
      if(!['waiting','open'].includes(m.outcome))continue;
      if(!healthy||!positive(q)||q>at||at-row.comparisonAt>MAX_AGE||c.marketClosed||a?.backtestMode||!s?.dataCoherent||
         s.quoteAt!==q||s.bid!==c.bestBid||s.ask!==c.bestAsk||!positive(c.bestBid)||c.bestBid>c.bestAsk||!validFrames(a,at)||row.policy!==policy(p)){
        finishComparison(row,m,'gap',at);continue;
      }
      if(at>row.expires){
        if(m.outcome==='waiting')finishComparison(row,m,'noEntry',row.expires);
        else finishComparison(row,m,'timeout',row.comparisonAt,row.comparisonBid);
        continue;
      }
      if(m.outcome==='open'){
        if(c.bestBid<=m.stop)finishComparison(row,m,'stop',q,c.bestBid);
        else if(c.bestBid>=m.target)finishComparison(row,m,'target',q,c.bestBid);
        else if(q===row.expires)finishComparison(row,m,'timeout',q,c.bestBid);
      }else if(c.bestBid<=row.stop||op.triggerCandleAt!==row.candle||op.strategyId!==row.strategy||op.setup!==row.setup||op.triggerLevel!==row.level||
        s.last1h!==row.base1||s.last4h!==row.base4||!op.triggerContextReady||!op.trigger5Ready||!(c.bestAsk>=row.low&&c.bestAsk>=op.entryLow)){
        finishComparison(row,m,'noEntry',q);
      }else if(c.bestAsk<=Math.min(row.high,op.entryHigh)&&valid(op,p,at,healthy)&&economic(r,{...p,minRR:m.minRR})){
        Object.assign(m,{outcome:'open',enteredAt:q,entry:c.bestAsk,stop:r.stopLoss,target:r.takeProfit,rr:r.rrNet});
      }
    }
    row.comparisonAt=q;row.comparisonBid=c.bestBid;dirty=true;
    if(!Object.values(row.comparisons).some(m=>['waiting','open'].includes(m.outcome)))comparisons.delete(row.key);
  }
  function sweep(at,healthy,p){
    for(const row of comparisons.values()){
      for(const m of Object.values(row.comparisons)){
        if(!['waiting','open'].includes(m.outcome))continue;
        if(!healthy||at<row.comparisonAt||row.policy!==policy(p)||Math.min(at,row.expires)-row.comparisonAt>MAX_AGE)finishComparison(row,m,'gap',at);
        else if(at>=row.expires)finishComparison(row,m,m.outcome==='open'?'timeout':'noEntry',m.outcome==='open'?row.comparisonAt:row.expires,row.comparisonBid);
      }
      if(!Object.values(row.comparisons).some(m=>['waiting','open'].includes(m.outcome)))comparisons.delete(row.key);
    }
    for(const x of tracking.values()){
      if(!healthy||at<x.sampleAt||x.policy!==policy(p)||Math.min(at,x.expires)-x.sampleAt>MAX_AGE)settle(x,'gap',at);
      else if(at>=x.expires){if(x.sampleAt>x.start)settle(x,'timeout',x.sampleAt,x.sampleBid);else settle(x,'gap',at);}
    }
    for(const row of active.values()){
      if(at>=row.expires)finish(row,'expired',at);
      else if(row.policy!==policy(p))finish(row,'policy',at);
      else if(!healthy||at<row.lastQuote||at-row.lastQuote>MAX_AGE)finish(row,'stale',at);
    }
  }
  function observe(op,p,at,healthy){
    const c=op?.coin,symbol=c?.nobitexSymbol;if(!market.test(symbol))return;
    for(const row of comparisons.values())if(row.symbol===symbol)followComparisons(row,op,p,at,healthy);
    for(const x of tracking.values())if(x.symbol===symbol)follow(x,op,p,at,healthy);
    const old=active.get(symbol),q=c.quoteAt,a=op.analysis,r=a?.risk;
    if(old){
      if(at>=old.expires)return finish(old,'expired',at);
      if(old.policy!==policy(p)||(r&&old.tf!==r.tfKey))return finish(old,'policy',at);
      if(q<old.lastQuote)return;
      if(healthy&&q>old.lastQuote&&at-old.lastQuote<=MAX_AGE&&positive(q)&&at>=q&&at-q<=MAX_AGE&&positive(c.bestBid)&&c.bestBid<=old.stop&&old.outcome==='stop')return finish(old,'stopped',at);
      if(at-old.lastQuote>MAX_AGE||!valid(op,p,at,healthy))return finish(old,'stale',at);
      // A bid/ask correction without a new observation cannot hit a price boundary.
      if(q===old.lastQuote&&(c.bestAsk!==old.ask||c.bestBid!==old.lastBid))return;
    }else if(!valid(op,p,at,healthy))return;
    const ask=c.bestAsk,lo=op.entryLow,hi=op.entryHigh;
    if(!positive(lo)||!positive(hi)||hi<lo||!positive(op.triggerLevel)||!op.triggerContextReady||!op.trigger5Ready||ask<lo){
      if(old)finish(old,'invalid',at);return;
    }
    if(old){
      if(old.strategy!==op.strategyId||old.setup!==op.setup||old.level!==op.triggerLevel||old.candle!==op.triggerCandleAt||
         old.base1!==a.snapshotMeta.last1h||old.base4!==a.snapshotMeta.last4h)return finish(old,'changed',at);
      if(missingTarget(r)){
        old.targetReason=r.rrUnavailableReason;old.lastQuote=q;old.ask=ask;old.rr=null;old.spread=r.spread;old.readiness=readiness(op,p,at);
        return finish(old,'noTarget',at);
      }
      if(q<=old.lastQuote)return;
      if(!old.plan&&r.spread<=p.maxSpread&&(old.spread>p.maxSpread||r.spread<old.bestTestSpread)){
        old.plan=estimate(op,p,priceRisk);old.bestTestSpread=r.spread;
      }
      old.readiness=readiness(op,p,at);
      if(old.cause==='spread'&&r.spread<=p.maxSpread)old.spreadRecoveredAt??=q;
      old.lastQuote=q;old.lastBid=c.bestBid;old.ask=ask;old.rr=r.rrNet;old.spread=r.spread;old.checks++;dirty=true;
      if(ask<=hi&&old.plan&&q>old.plan.at&&ask<=old.plan.price&&!old.touchAt)old.touchAt=at;
      if(ask<=hi&&economic(r,p)&&op.executionEligible&&op.technicalTriggerReady){
        old.economicAt??=at;old.state='review';
        if(op.state==='ready'&&op.triggerReady===true&&op.candidateCount>=2&&q-op.firstCandidateQuoteAt>=6000){
          old.confirmedAt=at;old.confirmedAsk=ask;old.confirmedRR=r.rrNet;finish(old,'confirmed',at);
        }
      }else old.state=r.spread>p.maxSpread?'spread':!old.plan?'outside':old.touchAt?'touch':'watch';
      if(old.state==='outside')finish(old,'outside',at);
      old.result=labels[old.state];
      return;
    }
    if(op.triggerReady||op.state==='ready'||(ask<=hi&&economic(r,p)))return;
    const key=[symbol,op.triggerCandleAt,op.strategyId,op.triggerLevel,policy(p),r.tfKey].join('|');
    if(rows.some(x=>x.key===key))return;
    const wide=r.spread>p.maxSpread;
    const plan=estimate(op,p,priceRisk);
    const state=missingTarget(r)?'noTarget':wide?'spread':plan?'watch':'outside';
    if(rows.length>=LIMIT){const i=rows.findIndex(x=>x.end&&!tracking.has(x.key)&&!comparisons.has(x.key));if(i<0)return;rows.splice(i,1);}
    const row={key,symbol,strategy:op.strategyId,strategyLabel:op.strategy,setup:op.setup,level:op.triggerLevel,candle:op.triggerCandleAt,tf:r.tfKey,policy:policy(p),start:at,
      base1:a.snapshotMeta.last1h,base4:a.snapshotMeta.last4h,
      expires:Math.min(at+LIFE,op.triggerCandleAt+900000),lastQuote:q,lastBid:c.bestBid,low:lo,high:hi,stop:r.stopLoss,initialAsk:ask,ask,
      initialTarget:r.takeProfit,fee:p.feeRate,sellFee:p.sellFeeRate,slip:p.slippageRate,sampleAt:q,minRR:p.minRR,patterns:patterns(op),readiness:readiness(op,p,at),result:labels[state],
      outcome:state==='noTarget'?'excluded':'watching',initialRR:r.rrNet,rr:r.rrNet,initialSpread:r.spread,spread:r.spread,checks:1,plan,state,
      targetReason:r.rrUnavailableReason||null,bestTestSpread:r.spread,cause:state==='noTarget'?'noTarget':wide?'spread':ask>hi?'aboveZone':'risk',blockers:(op.executionBlockers||[]).slice(0,8)};
    row.comparisonAt=q;row.comparisonBid=c.bestBid;
    row.comparisons=Object.fromEntries(RR_LEVELS.map(minRR=>[minRR,{minRR,outcome:'waiting'}]));
    rows.push(row);comparisons.set(key,row);dirty=true;
    if(row.outcome==='watching')tracking.set(key,row);
    if(state==='noTarget'||state==='outside')finish(row,state,at);else active.set(symbol,row);
  }
  const comparisonSummary=group=>RR_LEVELS.map(minRR=>{
    const models=group.map(x=>x.comparisons?.[minRR]).filter(Boolean);
    const n=k=>models.filter(m=>m.outcome===k).length;
    const closed=models.filter(m=>['target','stop','timeout'].includes(m.outcome)&&Number.isFinite(m.netPct));
    return {minRR,observed:models.length,entered:models.filter(m=>m.enteredAt).length,waiting:n('waiting'),open:n('open'),noEntry:n('noEntry'),gap:n('gap'),target:n('target'),stop:n('stop'),timeout:n('timeout'),closed:closed.length,
      meanNetPct:closed.length?closed.reduce((s,m)=>s+m.netPct,0)/closed.length:null};
  });
  function report(){
    const counts={};for(const x of rows)counts[x.state]=(counts[x.state]||0)+1;
    return {simulation:true,source:'Nobitex',warning,limit:LIMIT,total:rows.length,active:active.size,counts,
      touched:rows.filter(x=>x.touchAt).length,economicallyReady:rows.filter(x=>x.economicAt).length,
      performance:summarize(rows),byCause:Object.fromEntries(Object.keys(causeLabels).map(k=>[k,summarize(rows.filter(x=>x.cause===k))])),
      byPattern:Object.fromEntries(Object.keys(patternLabels).map(k=>[k,summarize(rows.filter(x=>x.patterns?.includes(k)))])),
      byStrategy:Object.fromEntries([...new Set(rows.map(x=>x.strategy))].map(k=>[k,summarize(rows.filter(x=>x.strategy===k))])),
      profiles:{published:rows.filter(x=>x.confirmedAt).length,strictRRPlusHalf:rows.filter(x=>x.confirmedAt&&x.confirmedRR>=x.minRR+.5).length},
      rrComparisons:comparisonSummary(rows),rrByCause:Object.fromEntries(Object.keys(causeLabels).map(k=>[k,comparisonSummary(rows.filter(x=>x.cause===k))])),
      rrByPattern:Object.fromEntries(Object.keys(patternLabels).map(k=>[k,comparisonSummary(rows.filter(x=>x.patterns?.includes(k)))])),
      confirmedByScanner:rows.filter(x=>x.confirmedAt).length,rows:JSON.parse(JSON.stringify(rows))};
  }
  return {observe,sweep,flush,report,activeCount:()=>active.size,current:symbol=>active.get(symbol)};
}
function install(storage,fmt,escape,healthy,prefs,priceRisk,opportunities=()=>[]){
  const lab=create(storage,priceRisk),panel=document.getElementById('pullbackPanel');
  const scoreText=x=>`آمادگی ورود: ${Number(x.percent)}٪ · ${x.wait.length?'شرط باقی‌مانده: '+escape(x.wait.join('؛ ')):'بررسی موتور اصلی'}`;
  const priceText=(plan,ask)=>positive(plan?.price)&&positive(ask)?`قیمت تحت پایش: ${fmt(plan.price)} USDT · ${ask>plan.price?'اصلاح لازم از مظنهٔ فعلی '+((1-plan.price/ask)*100).toFixed(2)+'٪':'مظنه در قیمت برآوردی یا پایین‌تر'} · R/R فرضی ${Number(plan.rr).toFixed(2)}`:'بدون قیمت اقتصادی معتبر';
  function card(op){
    if(!op.strategyCandidate||op.triggerReady||!healthy())return '';
    const x=lab.current(op.coin.nobitexSymbol),at=storage.now(),p=prefs();
    const match=x&&x.candle===op.triggerCandleAt&&x.lastQuote===op.coin.quoteAt&&x.policy===policy(p)&&at<x.expires&&at-x.lastQuote<=MAX_AGE&&x.state!=='spread';
    return `<div class="op-trigger-hint">${scoreText(readiness(op,p,at))}${match?'<br>'+priceText(x.plan,op.coin.bestAsk):''}<br>فقط رتبه‌بندی؛ نه احتمال موفقیت و نه مجوز ورود</div>`;
  }
  function render(){
    document.getElementById('pullbackCount').textContent=`(${lab.activeCount()})`;
    if(!panel.open)return;
    const report=lab.report();
    const items=report.rows.reverse().sort((a,b)=>Number(!!a.end)-Number(!!b.end)||(!a.end?(b.readiness?.percent||0)-(a.readiness?.percent||0):0)).slice(0,24);
    const now=storage.now(),p=prefs(),live=healthy()?[...opportunities()].filter(op=>op.strategyCandidate&&!op.triggerReady&&!lab.current(op.coin.nobitexSymbol)&&op.coin.quoteAt<=now&&now-op.coin.quoteAt<=MAX_AGE)
      .map(op=>({symbol:op.coin.nobitexSymbol,score:readiness(op,p,now)})).sort((a,b)=>b.score.percent-a.score.percent).slice(0,10):[];
    const breakdown=(groups,names)=>Object.entries(groups).filter(([,g])=>g.total).map(([k,g])=>`<div>${escape(names[k]||k)}: ${g.total} نمونه · مجوز ${g.confirmed} · هدف ${g.target} · حد ضرر ${g.stop} · پایان مهلت ${g.timeout} · میانگین خالص ${g.closed?g.meanNetPct.toFixed(2)+'٪':'—'} (${g.closed} نتیجه)</div>`).join('');
    const summary=`از ${report.total} نمونه: لمس قیمت ${report.touched} · عبور از شروط اقتصادی ${report.economicallyReady} · مجوز موتور اصلی ${report.confirmedByScanner} · بهبود اسپرد ${report.performance.spreadRecovered}<br>از همین مجوزها با شرط فرضی R/R نیم واحد سخت‌تر: ${report.profiles.strictRRPlusHalf}<br>آمادگی فقط برای رتبه‌بندی است، نه احتمال سود. بازده فرضی از خرید در لحظهٔ رد تا مظنهٔ خرید بعدی، با هزینه‌های همان زمان است؛ نه سود حساب. دادهٔ ناقص و نتایج باز در میانگین نیستند.`;
    const comparison=report.rrComparisons.map(m=>`<div>R/R ${m.minRR}: ${m.observed} نمونه · ورود فرضی ${m.entered} · بدون ورود ${m.noEntry} · در انتظار/باز ${m.waiting+m.open} · وقفه ${m.gap} · هدف ${m.target} · حد ضرر ${m.stop} · پایان مهلت ${m.timeout} · میانگین خالص ${m.closed?m.meanNetPct.toFixed(2)+'٪':'—'}</div>`).join('');
    const groups=report.total?`<hr><b>ورود فرضی با مظنهٔ تازه پس از رد اولیه</b>${comparison}<p>خروج با مظنهٔ خرید بعدی محاسبه می‌شود؛ هیچ‌یک مجوز ورود نیستند.</p><hr><b>مقایسه بر اساس دلیل اولیهٔ رد</b>${breakdown(report.byCause,causeLabels)}<b>مقایسه بر اساس استراتژی اولیه</b>${breakdown(report.byStrategy,Object.fromEntries(report.rows.map(x=>[x.strategy,x.strategyLabel||x.strategy])))}<b>الگوهای آزمایشی در لحظهٔ رد (ممکن است هم‌پوشانی داشته باشند)</b>${breakdown(report.byPattern,patternLabels)||' -'}`:'';
    const waiting=live.length?'<hr><b>دیگر نامزدهای در انتظار (حداکثر ۱۰ مورد)</b>'+live.map(x=>`<div dir="rtl"><b dir="ltr">${escape(x.symbol)}</b> · ${scoreText(x.score)}</div>`).join(''):'';
    document.getElementById('pullbackResults').innerHTML=(report.warning?'ذخیره یا خواندن سابقه کامل نشد. ':'')+summary+
      items.map(x=>`<div class="dr-note"><b dir="ltr">${escape(x.symbol)}</b> · ${escape(labels[x.state])} · ${new Date(x.start).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})}<br>دلیل اولیه: ${escape(causeLabels[x.cause]||'—')} · ${x.readiness&&Array.isArray(x.readiness.wait)?scoreText(x.readiness):'—'}<br>${x.state==='noTarget'&&x.targetReason?escape(String(x.targetReason))+'<br>':''}آخرین قیمت فروشنده: ${fmt(x.ask)} USDT · ${['noTarget','spread'].includes(x.state)?'بدون برآورد جاری':priceText(x.plan,x.ask)}<br>تعداد بررسی: ${Number(x.checks)} · نتیجهٔ آخرین بازبینی: ${escape(labels[x.state])} · مدل فرضی: ${escape(outcomeLabels[x.outcome]||'—')} ${Number.isFinite(x.netPct)?x.netPct.toFixed(2)+'٪':''}<br>${x.confirmedAt?'مجوز ثبت‌شده در گذشته؛ وضعیت لحظه‌ای را بررسی کنید.':'این ردیف مجوز ورود نیست.'}</div>`).join('')+waiting+groups;
  }
  panel.addEventListener('toggle',render);setInterval(()=>{lab.sweep(storage.now(),healthy(),prefs());lab.flush();render();},3000);window.addEventListener('pagehide',lab.flush);render();
  return {observe:lab.observe,card,report:lab.report};
}
root.NobitexPullback={create,estimate,install,readiness,patterns};
})(typeof window!=='undefined'?window:globalThis);
