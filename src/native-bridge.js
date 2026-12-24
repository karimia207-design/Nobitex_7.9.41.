import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';

const Native = registerPlugin('NobitexNative');
const isAndroid = Capacitor.getPlatform() === 'android';

// Keep compatibility with the legacy web application's existing plugin lookups.
if(isAndroid) window.monitorHistory38=async()=>JSON.parse((await Native.monitorHistory38()).rows);
const cap = window.Capacitor || Capacitor;
cap.Plugins = cap.Plugins || {};
cap.Plugins.App = App;
cap.Plugins.LocalNotifications = LocalNotifications;

if (isAndroid) {
  window.NobitexNativeBridge = Object.freeze({
    isAndroid: true,
    async nobitexMarket(path, timeoutMs) {
      // Only public market GET routes. Never accept a host or account headers.
      if (typeof path !== 'string' || !/^\/(?:v3\/orderbook\/all|v2\/trades\/[A-Z0-9][A-Z0-9_]{0,23}(?:USDT|IRT)|market\/(?:stats(?:\?dstCurrency=usdt)?|udf\/history\?symbol=[A-Z0-9][A-Z0-9_]{0,23}(?:USDT|IRT)&resolution=(?:5|15|60|240|D)&(?:countback=500|from=\d{1,11})&to=\d{1,11}))$/.test(path)) {
        throw Error('Invalid Nobitex public market path');
      }
      const limit = Math.max(1000, Math.min(60000, Number(timeoutMs) || 12000));
      return CapacitorHttp.get({url:'https://apiv2.nobitex.ir'+path, disableRedirects:true,
        headers:{Accept:'application/json','Cache-Control':'no-cache, no-store'},
        connectTimeout:Math.min(5000,limit), readTimeout:limit});
    },
    async publicCandles(source, path) {
      const endpoint = source === 'wallex' ? 'https://api.wallex.ir/v1/udf/history' :
        source === 'ompfinex' ? 'https://api.ompfinex.com/v2/udf/real/history' : null;
      const query = path.slice(path.indexOf('?'));
      if (!endpoint || !/^\?symbol=[A-Z0-9]{1,24}USDT&resolution=(?:1|60|1D)&from=\d{10}&to=\d{10}$/.test(query)) throw Error('Invalid public history request');
      const result = await CapacitorHttp.get({url:endpoint+query, connectTimeout:4000, readTimeout:6000, disableRedirects:true});
      if (result.status !== 200) throw Object.assign(Error('HTTP '+result.status), {status:result.status});
      return typeof result.data === 'string' ? JSON.parse(result.data) : result.data;
    },
    openEntrySettings() { return Native.openEntrySettings(); },
    openMonitorChannelSettings() {
      return Native.openMonitorChannelSettings();
    },
    async startBackgroundMonitor() {
      return Native.startBackgroundMonitor();
    },
    async exitMonitor() {
      return Native.exitMonitor();
    },
    async getBackgroundMonitorStatus() {
      const result = await Native.getBackgroundMonitorStatus();
      if (result?.backgroundProof37) {
        const [pulseAt, candleProgressAt, coverage] = JSON.parse(result.backgroundProof37);
        window.backgroundProof37 = {pulseAt,candleProgressAt,coverage};
      }
      return { active: result?.active === true, userStopped: result?.userStopped === true, entryChannel: result?.entryChannel || 'unknown',
        startedAt: result?.startedAt, previousStart: result?.previousStart, previousEnd: result?.previousEnd };
    },
    async updateBackgroundMonitorStatus(status) {
      return Native.updateBackgroundMonitorStatus({ status: String(status || '').slice(0, 180) });
    },
    onEntryTap(handler) {
      return Native.addListener('entryTap', event => handler(event.symbol, event.signalId));
    },
    async saveReport(filename, text) {
      // Keep the document picker's saved Activity state small, even for full diagnostics.
      const size=new Blob([text]).size;
      if(!size||size>32*1024*1024)throw Error('اندازهٔ گزارش نامعتبر است.');
      const {ticket}=await Native.beginReport({filename,size});
      try{
        let index=0;
        for(let start=0;start<text.length;){
          let end=Math.min(start+65536,text.length);
          if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;
          await Native.appendReport({ticket,index:index++,chunk:text.slice(start,end)});
          start=end;
        }
        const result=await Native.saveReport({ticket,filename});
        if(result?.saved&&result.bytes!==size)throw Error('اندازهٔ خروجی صحیح نیست.');
        return result;
      }catch(error){await Native.abortReport({ticket}).catch(()=>{});throw error;}
    },
    async notifyEntry({ title, body, tag, symbol, confirmed }) {
      return Native.notifyEntry({ title, body, tag, symbol, confirmed });
    }
  });

  // Back is page-local: close the topmost overlay or expanded mobile panel.
  // At the root screen it intentionally does nothing; it never exits/minimizes the app.
  App.addListener('backButton', () => {
    if (window.history.state && window.history.state.nobitexOverlay) {
      window.history.back();
      return;
    }
    window.dispatchEvent(new CustomEvent('nobitex:back'));
  }).catch((error) => console.warn('ثبت مدیریت Back اندروید ناموفق بود', error));
} else {
  window.NobitexNativeBridge = Object.freeze({ isAndroid: false });
}
