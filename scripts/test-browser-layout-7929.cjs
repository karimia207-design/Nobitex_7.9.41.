const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright-core');
// Run from project root after build:web. Local test data only; no exchange access.
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 const root=process.env.OLD_UI||'www';
 try{
 for(const [width,height] of [[390,844],[320,640],[360,800],[430,932],[844,390]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,serviceWorkers:'block'}),errors=[];
  page.setDefaultNavigationTimeout(30000);page.setDefaultTimeout(8000);page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await page.addInitScript(()=>{
   localStorage.setItem('nb5:askedMonitorPermission','1');window.WebSocket=class{readyState=0;close(){this.readyState=3;}};
   const t=Date.now()-400000;
   window.Capacitor={isNativePlatform:()=>true,Plugins:{LocalNotifications:{async checkPermissions(){return {display:'denied'}},async addListener(){}}}};
   window.NobitexNativeBridge={isAndroid:true,async secureGet(){return null},async onEntryTap(){},async getBackgroundMonitorStatus(){return {entryChannel:'permission',active:true,startedAt:t,previousStart:t-3700000,previousEnd:t-180000}},async startBackgroundMonitor(){},async updateBackgroundMonitorStatus(){},async nobitexMarket(){return {status:200,headers:{},data:{status:'ok',stats:{}}}}};
  });
  await page.route('**/*',r=>{
   const u=new URL(r.request().url());if(u.pathname.endsWith('/market/stats'))return r.fulfill({json:{status:'ok',stats:{}}});
   if(u.origin!=='https://localhost'||r.request().method()!=='GET')return r.abort();
   if(u.pathname==='/native-bridge.js')return r.fulfill({contentType:'application/javascript',body:'// simulated'});
   const file=root+u.pathname;
   return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
  });
  await page.goto('https://localhost/index.html',{waitUntil:'domcontentloaded'});await page.locator('#diagnosticsBtn').waitFor();await page.evaluate(()=>document.fonts.ready);
  const snap=async label=>{if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/${width}-${label}.png`})};
  await snap('home');
  if(!process.env.OLD_UI){
   const layout=await page.evaluate(()=>{
    const el=id=>document.getElementById(id),app=el('app'),dock=el('mobileActions'),buttons=[...dock.querySelectorAll('button')];
    return {space:app.getBoundingClientRect().bottom<=dock.getBoundingClientRect().top+1,visible:buttons.length===2&&buttons.every(x=>{const r=x.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.height>=44&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===x}),fits:app.scrollWidth<=app.clientWidth+1,notice:el('costStatus').offsetHeight>0&&el('tradeSessionAuthorizationStatus').textContent.includes('غیرفعال'),font:document.fonts.check('16px Vazirmatn','پایش')};
   });assert.ok(Object.values(layout).every(Boolean),JSON.stringify(layout));
   await page.locator('#headerAdvancedTools>summary').click();await page.locator('#testNotificationBtn').waitFor();await snap('settings');await page.locator('#headerAdvancedTools>summary').click();
   await page.locator('#homeGroupMarket>summary').click();await page.evaluate(()=>{const app=document.querySelector('#app');app.scrollTop=app.scrollHeight});
   assert.ok(await page.evaluate(()=>document.querySelector('.footer').getBoundingClientRect().bottom<=document.querySelector('#mobileActions').getBoundingClientRect().top));
   await page.locator('#tradeJournalBtn').click();await page.locator('#tradeJournalDialog[open]').waitFor();await page.locator('#journalClose').click();
  }
  await page.locator('#diagnosticsBtn').click();await page.locator('[data-monitor-period]').getByText(/نشست قبلی/).first().waitFor();await snap('report');
  if(process.env.OLD_UI)break;
  const tables=await page.evaluate(()=>{
   const report=document.querySelector('.diagnostics-report');
   return {fits:report.scrollWidth<=report.clientWidth+1,tables:[...report.querySelectorAll('table')].map(t=>({id:t.id,heads:t.tHead.rows[0].cells.length,rows:t.tBodies[0].rows.length,visible:[...t.querySelectorAll('th,td:first-child')].every(c=>c.offsetWidth>0&&c.offsetHeight>0&&c.scrollWidth<=c.clientWidth+1&&c.getBoundingClientRect().left>=0&&c.getBoundingClientRect().right<=innerWidth+1)}))};
  });assert.ok(tables.fits&&tables.tables.length>=5&&tables.tables.every(x=>x.visible),JSON.stringify(tables));assert.deepEqual(tables.tables.slice(0,2).map(t=>[t.id,t.heads,t.rows]),[['currentFilters',3,4],['pastFilters',3,4]]);
  await page.locator('.scan-detail>summary').click();await page.locator('.scan-detail[open]').waitFor();
  await page.locator('.diagnostics-report').evaluate(d=>d.scrollTop=d.scrollHeight);await snap('end');assert.ok(await page.locator('#diagClose').evaluate(b=>{const r=b.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b}));
  await page.locator('#diagClose').click();await page.locator('.diagnostics-report').waitFor({state:'detached'});assert.deepEqual(errors,[]);console.log(`${width}x${height}: PASS dock, cost warning, local font, settings, bottom scroll, journal, ${tables.tables.length} tables, headers and row names, report details and sticky close.`);await page.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
