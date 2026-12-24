/* Replay and metrics used unchanged by CLI and dashboard worker. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make(require('./adaptive.js'));
  else root.AdaptiveResearch=make(root.Adaptive);
})(globalThis,E=>{
'use strict';
const avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
function metrics(trades,capital=1000){
  const sorted=trades.slice().sort((a,b)=>a.end-b.end),n=sorted.length;
  if(!n)return {n,avgR:null,pf:null,win:null,returnPct:null,ddPct:null,insufficient:true};
  const a=sorted.map(t=>t.r),wins=a.filter(r=>r>0),losses=a.filter(r=>r<0),sum=x=>x.reduce((s,z)=>s+z,0);
  const avgR=avg(a),se=n>1?Math.sqrt(sum(a.map(x=>(x-avgR)**2))/(n*(n-1))):null;
  const win=wins.length/n,z=1.96,mid=(win+z*z/(2*n))/(1+z*z/n),delta=z*Math.sqrt(win*(1-win)/n+z*z/(4*n*n))/(1+z*z/n);
  let peak=capital,equity=capital,ddPct=0,streak=0,maxLossStreak=0;
  for(const t of sorted){equity+=t.pnl;peak=Math.max(peak,equity);ddPct=Math.max(ddPct,100*(1-equity/peak));streak=t.r<0?streak+1:0;maxLossStreak=Math.max(maxLossStreak,streak);}
  const cash=sorted.map(t=>t.pnl),gains=cash.filter(x=>x>0),loss=cash.filter(x=>x<0);
  return {n,expectancy:avg(cash),avgWin:avg(gains),avgLoss:avg(loss),cashPF:loss.length?-sum(gains)/sum(loss):null,
    turnover:sum(sorted.map(t=>2*t.cost+t.pnl))/capital,win,wilson95:[mid-delta,mid+delta],avgR,lowR:se===null?null:avgR-z*se,highR:se===null?null:avgR+z*se,
    pf:losses.length?-sum(wins)/sum(losses):null,meanWinR:avg(wins),meanLossR:avg(losses),maxLossStreak,
    avgMAE:avg(sorted.map(t=>t.mae)),avgMFE:avg(sorted.map(t=>t.mfe)),meanHours:avg(sorted.map(t=>(t.end-t.start)/36e5)),
    returnPct:100*(equity/capital-1),ddPct,insufficient:n<40};
}
// Realized daily equity only. Do not annualize sparse or short series.
function dailyRisk(trades,start,end,capital){
  const first=Math.floor(start/E.MS.D),days=Math.floor(end/E.MS.D)-first+1;
  const pnl=Array(days).fill(0);
  for(const t of trades)pnl[Math.floor(t.end/E.MS.D)-first]+=t.pnl;
  const out={days,activeDays:pnl.filter(Boolean).length,sharpe:null,sortino:null,calmar:null};
  if(days<60||out.activeDays<20||trades.length<40)return out;
  let equity=capital,peak=capital,dd=0;
  const returns=pnl.map(p=>{const r=p/equity;equity+=p;peak=Math.max(peak,equity);dd=Math.max(dd,1-equity/peak);return r;});
  const mu=avg(returns),sd=Math.sqrt(avg(returns.map(r=>(r-mu)**2))),down=Math.sqrt(avg(returns.map(r=>Math.min(0,r)**2)));
  return {...out,sharpe:sd?Math.sqrt(365)*mu/sd:null,sortino:down?Math.sqrt(365)*mu/down:null,calmar:dd&&equity>0?((equity/capital)**(365/days)-1)/dd:null};
}
function grouped(trades,key,capital){
  const bins=new Map();for(const t of trades){const k=key(t);if(!bins.has(k))bins.set(k,[]);bins.get(k).push(t);}
  return Object.fromEntries([...bins].map(([k,v])=>[k,metrics(v,capital)]));
}
const evidence=(trades,capital)=>grouped(trades,t=>[t.mode,t.id,t.regime].join('|'),capital);
// Do not use today's order book, volume or FX for a historical bar. Notional is
// expressed in fixed budget units (1 USDT or 250k toman), not historical USD FX.
function proxy(symbol,data,x,bar,cfg){
  const unit=symbol.endsWith('IRT')?250000:1,tf=E.modes[x.mode].micro;
  const recent=E.closed(data,tf,x.at,20),notional=recent.map(b=>b[4]*b[5]/unit);
  const typical=avg(notional),volume=typical*864e5/E.MS[tf];
  const cap=Math.min(typical,notional.at(-1));
  return {symbol,unit,volume,buy:cap,sell:cap,stamp:x.at,ask:bar[1]*(1+cfg.spread/2),bid:bar[1]*(1-cfg.spread/2)};
}
function simulate(plan,serie,index,step,cfg,end){
  let pos=E.open(plan,serie[index][0]);
  for(let i=index;i<serie.length;i++){
    const [t,o,h,l,c,v]=serie[i],k=1-cfg.spread/2;
    if(t+step>end||t!==pos.last||![o,h,l,c,v].every(Number.isFinite)||v<0||l<=0||l>Math.min(o,c)||h<Math.max(o,c))return null;
    if(!v){if(i===index)return null;pos.last=t+step;continue;}
    pos=E.advance(pos,{t:t+step,o:o*k,h:h*k,l:l*k,c:c*k});
    if(pos.exit)return {symbol:plan.symbol,mode:plan.mode,id:plan.id,regime:plan.regime,signal:plan.time,start:pos.at,end:pos.last,
      r:pos.r,pnl:pos.profit,exit:pos.exit,mae:pos.mae,mfe:pos.mfe,rr:plan.rr,entry:plan.entry,qty:plan.qty,stop:plan.stop,target:plan.target,
      cost:plan.paid*plan.qty/plan.unit,risk:plan.riskUSD,events:pos.events};
  }
  return null;
}
function collect(markets,mode,start,end,cfg,counts){
  const {micro,base}=E.modes[mode],step=E.MS[micro],period=E.MS[base],pool=[];
  const count=k=>{counts[k]=(counts[k]||0)+1;};
  for(const [symbol,data] of Object.entries(markets)){
    if(cfg.quote&&!symbol.endsWith(cfg.quote))continue;
    const series=data[micro];if(!series?.length||!data[base]?.length){count('missingSeries');continue;}
    const ref=markets[E.benchmark(symbol)];if(!ref?.[base]?.length){count('missingBenchmark');continue;}
    for(const b of data[base]){
      const time=b[0]+period,at=time+step;
      if(time<start||time+12*period>end)continue; // purge decisions with a crossing horizon
      count('bars');
      try{
        // Decide one micro interval later; only this bar's open can enter the quote.
        const x=E.context(data,ref,mode,at);
        if(x.time!==time)throw Error('زمان نامنطبق');
        count('regime:'+x.regime);
        for(const r of x.rows)if(r.hit)count('fires:'+r.id);
        if(!x.rows.some(r=>r.hit))continue;
        const i=E.endIndex(series,at)-1,bar=series[i];
        if(!bar||bar[0]!==at||series[i-1]?.[0]!==time||!(series[i-1][5]>0)){count('missingEntry');continue;}
        const q=proxy(symbol,data,x,bar,cfg);
        if(!q.buy){count('noVolume');continue;}
        const one=E.decide(symbol,x,q,cfg);
        for(const row of one.rows.filter(r=>r.hit)){
          count(row.state);
          for(const why of row.bans)count('block:'+why);
        }
        if(one.votes||one.rows.some(r=>r.hit&&r.bans.length===1&&r.bans[0]==='امتیاز پایین'&&!r.late)){pool.push({symbol,time,at,x,q,i,series,step});}
      }catch(err){count('invalid:'+err.message);}
    }
  }
  return pool.sort((a,b)=>a.time-b.time||a.symbol.localeCompare(b.symbol));
}
function runFold(markets,mode,start,end,cfg,prior,ledger){
  const counts={},pool=collect(markets,mode,start,end,cfg,counts),seen=new Map(),samples=[],entries=[];
  for(const item of pool){
    const {symbol,x,q,i,series,step}=item;
    const adapted=E.decide(symbol,x,q,cfg,prior);
    // Choose the portfolio plan before examining any fill or outcome. A past
    // score adjustment may also promote a plan below the static threshold.
    const a=adapted.top;
    if(a.state==='candidate')entries.push({item,plan:a.plan,score:a.score,history:a.n});
    for(const r of E.decide(symbol,x,q,cfg).rows){
      if(r.state!=='candidate')continue;
      if(!series[i][5]){counts.unfilled=(counts.unfilled||0)+1;continue;}
      const result=simulate(r.plan,series,i,step,cfg,end);
      if(!result){counts.incomplete=(counts.incomplete||0)+1;continue;}
      const id=symbol+':'+r.id;
      if(!(seen.get(id)>item.at)){samples.push(result);seen.set(id,result.end);}
    }
  }
  entries.sort((a,b)=>a.item.at-b.item.at||b.score-a.score||a.item.symbol.localeCompare(b.item.symbol));
  const portfolio=[];
  for(const {item,plan,score,history} of entries){
    const {symbol,at:start,x,series,i,step}=item;
    const next=E.exposure(plan,start,x.returns);
    const blocked=E.riskGate(next,ledger,cfg.capital);
    if(blocked){const k='risk:'+blocked;counts[k]=(counts[k]||0)+1;continue;}
    if(!series[i][5])continue;
    const trade=simulate(plan,series,i,step,cfg,end);
    if(!trade){counts.incompletePortfolio=(counts.incompletePortfolio||0)+1;ledger.push({...next,end:Infinity});continue;}
    portfolio.push({...trade,score,history});ledger.push({...next,end:trade.end,pnl:trade.pnl});
  }
  const bh=[];
  for(const [symbol,data] of Object.entries(markets)){
    if(cfg.quote&&!symbol.endsWith(cfg.quote))continue;
    const bars=data[E.modes[mode].base]?.filter(b=>b[0]>=start&&b[0]+E.MS[E.modes[mode].base]<=end&&b[5]>0);
    if(bars?.length>1){const fee=(1-cfg.fee)*(1-cfg.slip)*(1-cfg.spread/2)/((1+cfg.fee)*(1+cfg.slip)*(1+cfg.spread/2));bh.push(100*(bars.at(-1)[4]/bars[0][1]*fee-1));}
  }
  return {start,end,counts,samples,portfolio,buyHoldPct:avg(bh)};
}
function replay(markets,mode,until,options={}){
  const cfg=E.config(options),base=E.modes[mode].base,step=E.MS[base];
  const reference=cfg.quote?markets['BTC'+cfg.quote]:markets.BTCUSDT||markets.BTCIRT,btc=reference?.[base];
  if(!btc?.length||!(until>0)||cfg.spread<=0)throw Error('مرجع BTC، زمان یا اسپرد فرضی موجود نیست');
  if(cfg.quote&&!['IRT','USDT'].includes(cfg.quote))throw Error('بازار نامعتبر');
  // Check timestamp ordering before binary searches. Never repair a gap with future data.
  for(const [symbol,data] of Object.entries(markets)){
    if(!E.validSymbol(symbol))throw Error('نماد نامعتبر');
    for(const tf of Object.keys(E.MS)){
      if(data[tf]?.some((b,i,a)=>!Number.isSafeInteger(b?.[0])||b[0]<=0||(i&&a[i-1][0]>=b[0])))throw Error('تکرار یا ترتیب نامعتبر '+symbol+' '+tf);
    }
  }
  const bars=btc.slice(0,E.endIndex(btc,until-step));
  if(bars.length<215)throw Error('حداقل ۲۱۵ کندل اصلی برای تقسیم زمانی لازم است');
  const micro=E.modes[mode].micro,microStart=reference[micro]?.[0]?.[0];
  const rawStart=bars[89][0]+step,end=bars.at(-1)[0]+step;
  const start=rawStart+Math.max(0,Math.ceil((microStart+20*E.MS[micro]-rawStart)/step))*step;
  const n=Math.floor((end-start)/step),cut=Math.floor(.4*n);
  if(!(n>=100))throw Error('هم‌پوشانی دادهٔ بازه‌های زمانی کافی نیست');
  const bounds=[0,cut,cut+Math.floor(.2*n),cut+Math.floor(.4*n),n].map(k=>start+k*step);
  const folds=[],learn=[],samples=[],trades=[],counts={},ledger=[];
  for(let i=0;i<4;i++){
    const hist=evidence(learn,cfg.capital),f=runFold(markets,mode,bounds[i],bounds[i+1],cfg,hist,i?ledger:[]);
    if(i){samples.push(...f.samples);trades.push(...f.portfolio);for(const [k,v] of Object.entries(f.counts))counts[k]=(counts[k]||0)+v;}
    folds.push({start:f.start,end:f.end,stage:i?'OOS-'+i:'warmup',trainingN:learn.length,signals:f.samples.length,portfolio:metrics(f.portfolio,cfg.capital),buyHoldPct:f.buyHoldPct,counts:f.counts});
    learn.push(...f.samples.filter(t=>t.end<=f.end));
  }
  const by=k=>grouped(samples,t=>t[k],cfg.capital);
  return {mode,settings:cfg,folds,counts,portfolio:{...metrics(trades,cfg.capital),...dailyRisk(trades,bounds[1],end,cfg.capital)},byStrategy:by('id'),byRegime:by('regime'),bySymbol:by('symbol'),
    monitor:monitor(samples,bounds[1],end,cfg.capital),evidence:evidence(samples,cfg.capital),portfolioExits:grouped(trades,t=>t.exit,cfg.capital),trades,samples};
}
// Descriptive monitoring: never turn a few recent wins into a trading permit.
function monitor(samples,start,end,capital){
  return Object.fromEntries(E.keys.map(id=>{
    const group=samples.filter(t=>t.id===id&&t.start>=start&&t.end<=end);
    const windows=Object.fromEntries([7,30,90].map(days=>[days,{fullWindow:end-start>=days*E.MS.D,...metrics(group.filter(t=>t.start>=end-days*E.MS.D),capital)}]));
    const m=metrics(group,capital);
    const status=m.n<20?'retest':m.n<40?'watch':m.highR<0?'paused':m.lowR>0&&windows[30].n>=20&&windows[30].avgR>0?'active':'limited';
    return [id,{status,windows,asOf:end,n:m.n}];
  }));
}
return {metrics,grouped,evidence,replay,monitor};
});
