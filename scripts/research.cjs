'use strict';
// Offline, fixed comparisons. Never search for or select a best parameter.
const fs=require('node:fs'),z=require('node:zlib'),crypto=require('node:crypto');
const E=require('../web/adaptive.js'),R=require('../web/adaptive-research.js');
const base='reports/adaptive/',bytes=fs.readFileSync(base+'capture.json.gz');
const a=JSON.parse(z.gunzipSync(bytes)),until=a.until*1000;
const frames=Object.fromEntries(Object.entries(a.markets).map(([symbol,d])=>[symbol,Object.fromEntries(Object.entries(d).map(([tf,b])=>[tf,b.filter(row=>row[0]+E.MS[tf]<=until).length]))]));
const forward=z.gunzipSync(fs.readFileSync(base+'forward.jsonl.gz')).toString().trim().split('\n').map(line=>{
  const r=JSON.parse(line);if(r.error)return {at:r.end,error:r.error};
  const u=E.universe(r.stats,r.books,r.booksAt),fresh=u.list.filter(q=>!q.stale);
  const tradable=fresh.filter(q=>q.volume>=E.defaults.minUSD&&q.spread<=E.defaults.maxSpread);
  return {at:r.booksAt,statsAt:r.statsAt,ms:r.end-r.started,total:u.total,rejected:u.rejected,books:u.list.length,fresh:fresh.length,screen:tradable.length,usdt:tradable.filter(q=>q.symbol.endsWith('USDT')).length,btcFlow:E.flow({status:'ok',trades:r.btc},r.btcAt)};
});
const study={version:'7.9.31',until,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),requests:a.log.length,errors:a.log.filter(k=>k.error),frames,forward};
const full={};
const scenarios={adaptive:{},fixed:{staticRules:true},stress:{fee:.0035,slip:.002,spread:.003},stricterRR:{minRR:1.9}};
for(const mode of Object.keys(E.modes)){
  const runs=full[mode]={};
  for(const [name,cfg] of Object.entries(scenarios)){
    const x=runs[name]=R.replay(a.markets,mode,until,cfg);
    console.log(mode,name,JSON.stringify(x.portfolio));
  }
  const {trades,samples,...summary}=runs.adaptive;
  study[mode]={...summary,comparisons:Object.fromEntries(Object.entries(runs).map(([name,r])=>[name,{settings:r.settings,portfolio:r.portfolio}]))};
}
fs.writeFileSync(base+'replays.json.gz',z.gzipSync(JSON.stringify(full)));
fs.writeFileSync('web/adaptive-study.json',JSON.stringify(study)+'\n');
const fmt=n=>Number.isFinite(n)?n.toFixed(3):'—';
const lines=['# گزارش محاسبات بازپخش ۷٫۹٫۳۱','',`برش UTC: ${new Date(until).toISOString()} • SHA-256 فایل داده: \`${study.sha256}\``,
'','۴ فرض در هر افق، ۸ اجرای این ماتریس. هیچ سطری با بهینه‌سازی انتخاب نشده است. این پنجره‌ها طی توسعه هم دیده شده‌اند؛ آزمون کور نهایی نیستند. بازده و افت سبد از تحقق سود/زیان و سرمایه ۱۰۰۰ واحدی است، نه ارزش لحظه‌ای. R به معنی سود/زیان خالص تقسیم بر ریسک اولیه است. خط تیره یعنی داده یا مخرج کافی وجود ندارد.'];
for(const [mode,title] of [['fast','کوتاه‌مدت'],['swing','موجی']]){
 const s=study[mode];lines.push('',`## ${title}`,'','| فروض | تعداد | بازده ٪ | افت ٪ | برد ٪ | PF نقدی | میانگین R | امید نقدی | میانگین برد | میانگین باخت | گردش | ساعت نگهداری |','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
 for(const [key,{portfolio:m}] of Object.entries(s.comparisons))lines.push(`| ${key} | ${m.n} | ${[m.returnPct,m.ddPct,m.n?m.win*100:null,m.cashPF,m.avgR,m.expectancy,m.avgWin,m.avgLoss,m.turnover,m.meanHours].map(fmt).join(' | ')} |`);
 lines.push('','| پنجره | آغاز UTC | پایان UTC | تعداد | بازده سبد ٪ | خرید و نگهداری ٪ |','|---|---|---|---:|---:|---:|');
 for(const f of s.folds)lines.push(`| ${f.stage} | ${new Date(f.start).toISOString()} | ${new Date(f.end).toISOString()} | ${f.portfolio.n} | ${fmt(f.portfolio.returnPct)} | ${fmt(f.buyHoldPct)} |`);
 lines.push('','نمونه‌های فرضیه‌ها پیش از محدودیت سبدند و جمع‌پذیر نیستند. فاصلهٔ ۹۵٪ برای میانگین R صرفاً تقریب نرمال بدون تعدیل وابستگی است.','', '| خانواده | ماشه | معامله | میانگین R | کران پایین | کران بالا | برد ٪ | PF نقدی | وضعیت |','|---|---:|---:|---:|---:|---:|---:|---:|---|');
 for(const k of E.keys){const m=s.byStrategy[k]||{n:0};lines.push(`| ${E.names[k]} | ${s.counts['fires:'+k]||0} | ${m.n} | ${[m.avgR,m.lowR,m.highR,m.n?100*m.win:null,m.cashPF].map(fmt).join(' | ')} | ${s.monitor[k].status} |`);}
 for(const [name,group] of [['نماد',s.bySymbol],['رژیم',s.byRegime]]){
  lines.push('',`| ${name} | نمونهٔ مستقل از سقف سبد | میانگین R | امید نقدی |`,'|---|---:|---:|---:|');
  for(const [key,m] of Object.entries(group))lines.push(`| ${E.labels[key]||key} | ${m.n} | ${fmt(m.avgR)} | ${fmt(m.expectancy)} |`);
 }
 lines.push('',`روزهای تقویمی/فعال: ${s.portfolio.days}/${s.portfolio.activeDays}. شارپ، سورتینو و کالمار: ${[s.portfolio.sharpe,s.portfolio.sortino,s.portfolio.calmar].map(fmt).join(' / ')}. حداقل ۶۰ روز، ۲۰ روز با تغییر موجودی و ۴۰ معامله لازم است.`, '',`رویدادهای OOS، با امکان چند علت برای هر رد: \`${JSON.stringify(s.counts)}\``);
}
lines.push('','## مشاهدات متوالی عمومی (بدون معامله)','', '| زمان UTC دریافت دفتر | آمار | دفتر معتبر | تازه | فیلتر حجم و اسپرد | از آن تتری |','|---|---:|---:|---:|---:|---:|');
for(const r of forward)lines.push(r.error?r.error:`| ${new Date(r.at).toISOString()} | ${r.total} | ${r.books} | ${r.fresh} | ${r.screen} | ${r.usdt} |`);
lines.push('','انتخاب تاریخی ثابت است. شکست دریافت USDTIRT، عدم دسترسی به دفتر تاریخی و فرض هزینه‌ها را در گزارش فنی بخوانید. برای بازتولید: `npm run research`.');
fs.writeFileSync(base+'RESULTS-FA.md',lines.join('\n')+'\n');
