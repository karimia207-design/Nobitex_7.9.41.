// Loaded only by the service's pinned local page. No account methods or permission prompts.
(() => {
  const entry=window.ScannerEntry;
  if(!entry)return;
  window.Capacitor={isNativePlatform:()=>true,Plugins:{LocalNotifications:{
    async checkPermissions(){return {display:entry.channel()==='permission'?'denied':'granted'};}
  }}};
  window.NobitexNativeBridge=Object.freeze({
    isAndroid:true,serviceOwned:true,
    async getBackgroundMonitorStatus(){return {active:true,userStopped:false,entryChannel:entry.channel()};},
    async updateBackgroundMonitorStatus(){},async onEntryTap(){},
    async notifyEntry({symbol,tag,confirmed}){return {status:entry.post(symbol,tag,confirmed===true)};},
    async nobitexMarket(path,timeoutMs){
      if(!/^\/market\/(?:stats\?dstCurrency=usdt|udf\/history\?symbol=[A-Z0-9][A-Z0-9_]{0,23}USDT&resolution=(?:5|15|60|240|D)&(?:countback=500|from=\d{1,11})&to=\d{1,11})$/.test(path))throw Error('Invalid public path');
      const response=await fetch(path,{cache:'no-store',redirect:'error',credentials:'omit',headers:{'X-Scanner-Timeout':String(Math.round(Number(timeoutMs)||12000))}});
      return {status:response.status,headers:Object.fromEntries(response.headers),data:await response.text()};
    },
    async publicCandles(){throw Error('Reference review requires a visible screen');}
  });
})();
