"""Capture public Nobitex observations, never account data. Python 3.9+."""
from datetime import datetime, timezone
from pathlib import Path
import time, json, gzip, sys
from urllib.request import urlopen, Request
from urllib.error import HTTPError

BASE = 'https://apiv2.nobitex.ir'
SYMBOLS = ('BTCUSDT ETHUSDT SOLUSDT XRPUSDT DOGEUSDT ZECUSDT TRXUSDT 1M_PEPEUSDT '
           'BTCIRT ETHIRT SOLIRT XRPIRT DOGEIRT USDTIRT').split()
OUT = Path(sys.argv[1] if len(sys.argv)>1 else 'capture.json.gz')
if OUT.exists(): raise SystemExit('Use a new output filename')
log = []
def get(path):
    for retry in range(3):
        time.sleep(1.65)
        try:
            with urlopen(Request(BASE+path, headers={'Accept':'application/json'}),timeout=22) as r:
                data = json.load(r)
                log.append(dict(path=path,received=int(time.time()*1000),server=r.headers.get('date')))
                return data
        except (OSError, ValueError) as e:
            log.append(dict(path=path,error=str(e),at=int(time.time()*1000)))
            if isinstance(e,HTTPError) and e.code == 429:
                pause=e.headers.get('Retry-After','60'); time.sleep(max(60,int(pause) if pause.isdigit() else 60))
            elif retry<2: time.sleep(3*(retry+1))
    return {}

# A second pass extends a completed capture to ~166 days for swing replay.
prior = json.load(gzip.open(sys.argv[2])) if len(sys.argv)>2 else None
if prior and (prior['source']!=BASE or set(prior['markets'])!=set(SYMBOLS)):raise ValueError('Incomplete input capture')
if prior:log.extend(prior['log'])
end = prior['until'] if prior else int(time.time())
archive = prior or dict(source=BASE,until=end,log=log,markets={},stats=get('/market/stats'),books=get('/v3/orderbook/all'),trades=get('/v2/trades/BTCUSDT'))
archive['log']=log
for sym in SYMBOLS:
    market = archive['markets'].setdefault(sym,{})
    plan=[('240',1),('60',7)] if prior else [('D',1),('240',1),('60',1),('15',2),('5',5)]
    for tf,pages in plan:
        rows={int(row[0]/1000):row for row in market.get(tf,[])}
        upper=min(rows)-1 if rows else end
        for page in range(pages):
            data=get(f'/market/udf/history?symbol={sym}&resolution={tf}&countback=500&to={upper}')
            if data.get('s')!='ok' or not data.get('t'):break
            fields=[data[k] for k in 'tohlcv']
            if len(set(map(len,fields)))!=1: raise ValueError('UDF arrays differ')
            for row in zip(*fields):
                t=int(row[0]); entry=[t*1000,*row[1:]]
                if t in rows and rows[t]!=entry: raise ValueError('conflicting bars')
                rows[t]=entry
            if len(data['t'])<500 or min(rows)>=upper:break
            upper=min(rows)-1
        market[tf]=[rows[t] for t in sorted(rows)]
        print(sym,tf,len(rows),datetime.fromtimestamp(min(rows),timezone.utc) if rows else '-',flush=True)
    with gzip.open(str(OUT)+'.tmp','wt') as fp:json.dump(archive,fp,separators=(',',':'))
    Path(str(OUT)+'.tmp').replace(OUT)
