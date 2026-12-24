// After npm run build:web, run with playwright-core on NODE_PATH and CHROMIUM_PATH set.
const {chromium}=require('playwright-core');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  for(const root of ['web','www']){
   const mobile=root==='www',page=await browser.newPage({serviceWorkers:'block',viewport:{width:mobile?390:1300,height:850}}),errors=[];
   page.setDefaultNavigationTimeout(30000);page.setDefaultTimeout(5500);page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(android=>{
    localStorage.setItem('nb5:backgroundMonitorEnabled','1');
    localStorage.setItem('nb5:askedMonitorPermission','1');
    window.WebSocket=class{readyState=0;close(){this.readyState=3;}};
    window.notes=[];window.prompts=0;
    const permission=()=>localStorage.getItem('mockPermission')||'default';
    const accept=()=>{window.prompts++;localStorage.setItem('mockPermission','granted');return 'granted';};
    window.Notification=class{static get permission(){return permission()}static async requestPermission(){return accept()}
     constructor(title,options){notes.push({title,...options});}};
    if(!android){
     // The browser context explicitly blocks workers. Simulate the PWA registration
     // used by the app, not only the legacy Notification constructor.
     const registration={active:true,async showNotification(title,options){notes.push({title,...options,viaWorker:true});}};
     navigator.serviceWorker.register=async path=>{if(path!=='./sw.js')throw Error('Unexpected worker');return registration;};
     return;
    }
    const t=Date.UTC(2026,11,17,21,10);
    window.Capacitor={isNativePlatform:()=>true,Plugins:{LocalNotifications:{
     async checkPermissions(){return {display:permission()==='default'?'prompt':permission()}},
     async requestPermissions(){const display=accept();window.dispatchEvent(new Event('nobitex:androidResumed'));return {display}},
     async schedule({notifications}){notes.push(...notifications);return {notifications:notifications.map(({id})=>({id}))}},async addListener(){}
    }}};
    window.NobitexNativeBridge={isAndroid:true,async secureGet(){return null},async onEntryTap(){},
     async getBackgroundMonitorStatus(){return {entryChannel:'enabled',active:true,startedAt:t,previousStart:t-180000,previousEnd:t-120000}},
     async startBackgroundMonitor(){},async updateBackgroundMonitorStatus(){},
     async nobitexMarket(){return {status:200,headers:{},data:{status:'ok',stats:{}}}},
     async notifyEntry(){notes.push('unexpected entry')}};
   },mobile);
   await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.pathname.endsWith('/market/stats'))return r.fulfill({json:{status:'ok',stats:{}}});
    if(u.origin!=='https://localhost'||r.request().method()!=='GET')return r.abort();
    if(u.pathname==='/native-bridge.js')return r.fulfill({contentType:'application/javascript',body:'// mocked in init'});
    const file=root+u.pathname;
    return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
   });
   const report=async()=>{
    await page.locator('#diagnosticsBtn').click();
    const periods=page.locator('#filterPeriods');await periods.getByText('ادامه دارد',{exact:false}).first().waitFor();
    const text=await periods.innerText();assert.match(text,/تهران/);assert.match(text,/هنوز داده‌ای ثبت نشده/);
    if(mobile){assert.match(text,/۰۰:۴۰:۰۰/);assert.match(text,/نشست قبلی/);}
    assert.equal(await page.locator('#permitEventCount').textContent(),'0');
    const counts=await page.locator('[id^=live-]').allTextContents();assert.equal(counts.length,4);
    await page.locator('#diagClose').click();await periods.waitFor({state:'detached'});return counts;
   };
   const test=async()=>{
    await page.locator('#headerAdvancedTools:not([open]) > summary').click();
    await page.locator('#testNotificationBtn').click();
    await page.locator('#appToastHost').getByText(/درخواست تست ارسال شد/).first().waitFor();
    await page.locator('#headerAdvancedTools[open] > summary').click();
   };
   await page.goto('https://localhost/index.html');
   const before=await report();await test();
   const state=await page.evaluate(()=>({notes,prompts,pref:localStorage.getItem('nb5:entryAlerts')}));
   assert.equal(state.prompts,1);assert.equal(state.pref,'0');assert.equal(state.notes.length,1);
   const note=state.notes[0];if(!mobile)assert.equal(note.viaWorker,true);assert.equal(note.title,'اعلان آزمایشی نوبیتکس');assert.match(note.body,/سیگنال ورود نیست/);
   assert.equal((note.extra||note.data).test,true);assert.ok(!('symbol' in (note.extra||note.data)));
   assert.equal(await page.locator('#notifBtn').getAttribute('aria-pressed'),'false');
   assert.deepEqual(await report(),before);
   await page.reload();assert.deepEqual(await report(),before);
   assert.equal(await page.locator('#notifBtn').getAttribute('aria-pressed'),'false');
   assert.deepEqual(await page.evaluate(()=>[notes.length,prompts,localStorage.getItem('nb5:entryAlerts')]),[0,0,'0']);
   await page.evaluate(()=>localStorage.setItem('nb5:entryAlerts','1'));await page.reload();
   await page.locator('#notifBtn[aria-pressed=true]').waitFor({state:'attached'});await test();
   assert.deepEqual(await page.evaluate(()=>[notes.length,prompts,localStorage.getItem('nb5:entryAlerts'),document.getElementById('notifBtn').getAttribute('aria-pressed')]),[1,0,'1','true']);
   assert.deepEqual(await report(),before);assert.deepEqual(errors,[]);
   console.log(root+': PASS manual test button, simulated permission grant'+(mobile?' with Android resume':'')+', one test, OFF after reload, ON preserved, no entry or live count change, Tehran session and empty ranges.');
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
