import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p, import.meta.url),'utf8');
const app=read('web/app.js'),end=app.indexOf("if(document.readyState==='loading')");
assert.ok(end>0);
const shown=[],writes=[],opened=[],scheduled=[],sent=[],events={},elements=new Map();
const win={addEventListener(){},Notification:{permission:'granted'},NobitexNativeBridge:{isAndroid:false}};
const serviceWorker={addEventListener(k,f){events[k]=f},async getRegistration(){return {active:true,showNotification:(title,data)=>{assert.equal(title,'تأیید موقعیت ورود دریافت شد');shown.push(data)}}}};
const document={getElementById(id){if(!elements.has(id))elements.set(id,{addEventListener(){},querySelector(){return null}});return elements.get(id)},addEventListener(){}};
let cleanURL;
win.isSecureContext=true;
serviceWorker.register=()=>serviceWorker.getRegistration();
const ctx=vm.createContext({Notification:win.Notification,window:win,document,console,opened,URL,queueMicrotask,setTimeout,clearTimeout,localStorage:{getItem:()=>null},
 navigator:{serviceWorker,clipboard:{writeText:text=>writes.push(text)}},location:new URL('https://local.test/sub/mobile-index.html?entrySymbol=BTCUSDT&x=1#ok'),history:{replaceState(a,b,url){cleanURL=url}}});
vm.runInContext(app.slice(0,end)+`\nwindow.run=code=>eval(code);\n})();`,ctx);
const run=win.run;
run(`uiToast=eventLog=()=>{};openCoinDetail=async coin=>opened.push(coin.nobitexSymbol);notif.enabled=true;
 window.markets=['BTC','ETH'].map(symbol=>({id:symbol.toLowerCase(),symbol,nobitexSymbol:symbol+'USDT'}));installAlertNavigation()`);
assert.equal(cleanURL,'https://local.test/sub/mobile-index.html?x=1#ok');
assert.deepEqual(opened,[]);
run('setUniverse([window.markets[1]])');await Promise.resolve();assert.deepEqual(opened,[]);
run('setUniverse(window.markets)');await Promise.resolve();assert.deepEqual(opened,['BTCUSDT']);
run('setUniverse(window.markets)');await Promise.resolve();assert.equal(opened.length,1);
await run(`notif.notify('wait','message','tag-1','info','BTCUSDT')`);
assert.equal(shown.length,0);
await run(`notif.notify('ready','message','tag-1','buy','BTCUSDT')`);
await run(`notif.notify('ready','message','tag-2','buy','ETHUSDT')`);
assert.ok(shown.every(n=>n.body===''));
assert.deepEqual(shown.map(n=>n.data.symbol),['BTCUSDT','ETHUSDT']);
serviceWorker.getRegistration=async()=>({active:true,async showNotification(){throw Error('lost browser reply')}});
assert.equal(await run(`notif.notify('ready','','tag-3','buy','BTCUSDT')`),'unknown');
// Execute the real service worker handlers against simulated browser clients.
const urls=[],handlers={};let windows=[],focused=0;
const self={addEventListener(k,f){handlers[k]=f},registration:{scope:'https://local.test/sub/'},clients:{matchAll:async()=>windows,openWindow:async u=>urls.push(u)}};
vm.runInNewContext(read('web/sw.js'),{self,URL});
async function tap(data){let p,closed=false;handlers.notificationclick({notification:{data,close(){closed=true}},waitUntil(task){p=task}});await p;assert.ok(closed)}
await tap(shown[1].data);assert.equal(urls[0],'https://local.test/sub/mobile-index.html?entrySymbol=ETHUSDT');
await tap({symbol:'../../bad',url:'https://other.test/'});assert.equal(urls[1],'https://local.test/sub/index.html');
windows=[{url:'https://local.test/other/'},{url:'https://local.test/sub/mobile-index.html',focus:async()=>focused++,postMessage:data=>events.message({data})}];
await tap(shown[1].data);await tap(shown[0].data);
assert.equal(focused,2);assert.deepEqual(opened,['BTCUSDT','ETHUSDT','BTCUSDT']);
run(`requestAlertDetail('MISSINGUSDT');requestAlertDetail('ETHUSDT');requestAlertDetail('BTC/USDT');setUniverse(window.markets)`);await Promise.resolve();assert.equal(opened.length,4);assert.equal(opened.at(-1),'ETHUSDT');
// Native and fallback transport: mock only the device side, not the JS dispatch.
win.NobitexNativeBridge={isAndroid:true,async onEntryTap(f){events.native=f},async notifyEntry(data){sent.push(data);return {status:'posted'}}};
win.Capacitor={Plugins:{LocalNotifications:{async checkPermissions(){return {display:'granted'}},async addListener(k,f){events[k]=f},async schedule(data){scheduled.push(data.notifications[0])}}}};
ctx.location=new URL(cleanURL);run('installAlertNavigation()');
await run(`notif.notify('a','b','c','info','BTCUSDT')`);
await run(`notif.notify('test','test','test-entry','info')`);
assert.equal(sent.length,0);assert.equal(scheduled.length,0);
await run(`notif.notify('a','b','c','buy','BTCUSDT')`);
assert.equal(sent.length,1);assert.equal(sent[0].title,'تأیید موقعیت ورود دریافت شد');assert.equal(sent[0].body,'');assert.equal(sent[0].confirmed,true);assert.equal(sent[0].symbol,'BTCUSDT');events.native(sent[0].symbol);
win.NobitexNativeBridge.notifyEntry=async()=>{throw Error('lost reply')};
assert.equal(await run(`notif.notify('uncertain','b','uncertain','buy','BTCUSDT')`),'unknown');
assert.equal(scheduled.length,0);
win.NobitexNativeBridge.notifyEntry=async()=>({status:'unavailable'});
await run(`notif.notify('a','b','c','info','BTCUSDT')`);assert.equal(scheduled.length,0);
await run(`notif.notify('d','e','f','buy','ETHUSDT')`);assert.equal(scheduled.length,1);assert.equal(scheduled[0].title,'تأیید موقعیت ورود دریافت شد');assert.equal(scheduled[0].body,'');assert.equal(scheduled[0].channelId,'nobitex_entry_alerts');assert.equal(scheduled[0].extra.symbol,'ETHUSDT');events.localNotificationActionPerformed({notification:scheduled[0]});
assert.deepEqual(opened.slice(-2),['BTCUSDT','ETHUSDT']);
const java=read('native/android/MarketMonitorService.java'),plugin=read('native/android/NobitexNativePlugin.java');
assert.match(java,/setAction\(ACTION_ENTRY \+ symbol .*key\)/);assert.match(java,/putExtra\(EXTRA_ENTRY_SYMBOL, symbol\)/);
assert.match(plugin,/handleOnNewIntent\(Intent intent\)/);assert.match(plugin,/notifyListeners\("entryTap", data, true\)/);
assert.match(read('src/native-bridge.js'),/Native\.addListener\('entryTap'/);
console.log('Alert routing passed: delayed universe, distinct notices, worker warm/cold routes, invalid input, mock Android and local fallback. Java contract checked statically.');
for(const n of ['null','0','NaN','Infinity','-1'])assert.equal(run(`levelPrice(${n})`),'');
assert.equal(run('levelPrice(3.456e-9)'),'0.000000003456');
const report=t=>run(`buildDecisionReport(window.markets[0],{tfMap:{},risk:{entry:12345.67,stopLoss:12000,takeProfit:${t},ceiling:14000}})`);
for(const invalid of ['null',0,12000,14000]){
 const html=report(invalid);assert.match(html,/data-level-price="" aria-label="کپی هدف" disabled/);assert.match(html,/data-level-all="BTC" disabled/);
}
const html=report(13500),buttons=[...html.matchAll(/data-level-price="([^"]*)"/g)].map(m=>({dataset:{levelPrice:m[1]},hasAttribute:()=>false}));
assert.deepEqual(buttons.map(b=>b.dataset.levelPrice),['12345.67','12000','13500']);
const all={dataset:{levelAll:'BTC'},hasAttribute:()=>true,closest:()=>({querySelectorAll:()=>buttons})};
for(const b of [...buttons,all,{...all,disabled:true}]){win.click={target:{closest:()=>b}};await run('copyReportLevel(window.click)')}
assert.deepEqual(writes,['12345.67','12000','13500','BTC/USDT\nورود پیشنهادی: 12345.67\nحد ضرر: 12000\nهدف: 13500']);
console.log('Level copying passed: individual decimal strings, tiny prices, grouped text, disabled/invalid targets.');
