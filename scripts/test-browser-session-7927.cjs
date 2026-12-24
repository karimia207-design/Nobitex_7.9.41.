// Run after npm run build:web with playwright-core on NODE_PATH and CHROMIUM_PATH set.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const p=await browser.newPage({serviceWorkers:'block'}),errors=[],market=[],external=[],scripts=[];
  p.on('pageerror',error=>errors.push(error.message));
  await p.addInitScript(()=>{
    Object.defineProperty(document,'hidden',{get:()=>true});
    Object.defineProperty(document,'visibilityState',{get:()=>'hidden'});
    localStorage.setItem('nb5:backgroundMonitorEnabled','0');
    localStorage.setItem('proxyUrl','https://example.invalid');
    window.ScannerEntry={channel:()=>'permission',post(){throw Error('Unexpected alert');}};
    window.WebSocket=class{readyState=0;close(){this.readyState=3;}};
  });
  await p.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!=='https://localhost'||req.method()!=='GET'){external.push(req.url());return r.abort();}
    if(u.pathname.startsWith('/market/')){
      market.push(u.pathname+u.search);
      const json=u.pathname==='/market/stats'?{status:'ok',stats:{'btc-usdt':{latest:'100',bestBuy:'99.9',bestSell:'100',volumeDst:'80000'}}}:{s:'no_data'};
      return r.fulfill({json});
    }
    if(u.pathname.endsWith('.js'))scripts.push(u.pathname);
    const path='www'+u.pathname;
    return fs.existsSync(path)&&fs.statSync(path).isFile()?r.fulfill({path}):r.abort();
  });
  await p.goto('https://localhost/scanner.html');
  await p.waitForFunction(()=>window.nobitexMonitorPulse?.()?.running,null,{timeout:6000});
  await p.evaluate(()=>{window.dispatchEvent(new Event('pagehide'));document.dispatchEvent(new Event('visibilitychange'));});
  for(let i=0;i<80&&!market.some(url=>url.includes('/udf/history'));i++)await p.waitForTimeout(100);
  const state=await p.evaluate(()=>({running:window.nobitexMonitorPulse()?.running,proxy:localStorage.getItem('proxyUrl'),off:document.getElementById('notifBtn').getAttribute('aria-pressed'),service:window.NobitexNativeBridge.serviceOwned}));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  assert.deepEqual(state,{running:true,proxy:'https://example.invalid',off:'false',service:true});
  assert.ok(scripts.includes('/scanner-bridge.js')&&scripts.includes('/app.js'));
  assert.ok(!scripts.some(path=>/native-bridge|nobitex-account|pwa-register/.test(path)));
  assert.equal(market[0],'/market/stats?dstCurrency=usdt');
  assert.ok(market.some(url=>url.startsWith('/market/udf/history?symbol=BTCUSDT&')),JSON.stringify(market));
  console.log('Chromium scanner.html passed: hidden page + pagehide, denied notifications, legacy disabled setting, saved proxy unchanged, synthetic public stats and candle requests. No real network or device.');
  const main=await browser.newPage({serviceWorkers:'block'});
  main.on('pageerror',error=>errors.push(error.message));
  await main.addInitScript(()=>{
    localStorage.setItem('nb5:backgroundMonitorEnabled','0');
    window.WebSocket=class{readyState=0;close(){this.readyState=3;}};
    window.Capacitor={isNativePlatform:()=>true,Plugins:{LocalNotifications:{
      async checkPermissions(){return {display:'denied'};},async addListener(){}
    }}};
    window.sim={starts:0,exits:0,active:false,hidden:false};
    Object.defineProperty(document,'hidden',{get:()=>sim.hidden});
    window.NobitexNativeBridge={isAndroid:true,async onEntryTap(){},async secureGet(){return null},
      async getBackgroundMonitorStatus(){return {active:sim.active,userStopped:!!localStorage.getItem('mockStopped')}} ,
      async updateBackgroundMonitorStatus(){},
      async startBackgroundMonitor(){sim.active=true;sim.starts++;localStorage.removeItem('mockStopped')},
      async exitMonitor(){sim.active=false;sim.exits++;localStorage.setItem('mockStopped','1')},
      async nobitexMarket(){return {status:200,headers:{},data:{status:'ok',stats:{}}}}
    };
  });
  await main.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!=='https://localhost'||req.method()!=='GET'){external.push(req.url());return r.abort()}
    if(u.pathname==='/native-bridge.js')return r.fulfill({contentType:'application/javascript',body:'// simulated in init'});
    const file='www'+u.pathname;
    return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
  });
  const running=()=>main.waitForFunction(()=>sim.active&&window.nobitexMonitorPulse?.()?.running,null,{timeout:6000});
  await main.goto('https://localhost/index.html');await running();
  assert.equal(await main.locator('#pauseBtn').textContent(),'خروج و توقف پایش');
  assert.equal(await main.locator('#backgroundMonitorBtn').isDisabled(),true);
  assert.equal(await main.evaluate(()=>{
    sim.hidden=true;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pagehide'));
    return sim.active&&window.nobitexMonitorPulse()?.running;
  }),true);
  await main.evaluate(()=>{sim.hidden=false;document.dispatchEvent(new Event('visibilitychange'))});
  await main.locator('#pauseBtn').click({timeout:4000});
  assert.deepEqual(await main.evaluate(async()=>{
    window.dispatchEvent(new Event('nobitex:androidResumed'));document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(r=>setTimeout(r,50));
    return [sim.starts,sim.exits,sim.active,window.nobitexMonitorPulse(),localStorage.getItem('mockStopped')];
  }),[1,1,false,null,'1']);
  await main.reload();await running();
  assert.deepEqual(await main.evaluate(()=>[sim.starts,sim.exits,localStorage.getItem('mockStopped')]),[1,0,null]);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('Chromium mobile UI + mock native bridge passed: automatic start, hidden scan, explicit exit, no restart on late resume, fresh start on reopen.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
