"""Bounded forward read-only public market monitor. No token or private endpoints."""
import json,time,gzip,sys
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from pathlib import Path

out=Path(sys.argv[1])
count=max(1,min(120,int(sys.argv[2])))
if out.exists():raise SystemExit('use an unused output path')
for i in range(count):
    if i:time.sleep(45)
    row={'started':int(time.time()*1000)}
    try:
        for path,key in [('/market/stats','stats'),('/v3/orderbook/all','books'),('/v2/trades/BTCUSDT','btc')]:
            time.sleep(2)
            req=Request('https://apiv2.nobitex.ir'+path,headers={'Accept':'application/json'})
            with urlopen(req,timeout=15) as r:
                x=json.load(r)
                if x['status']!='ok':raise ValueError('bad response '+path)
                row[key+'At']=int(time.time()*1000)
                if key=='stats':row[key]=x
                elif key=='btc':row[key]=x['trades'][:5]
                else:
                    for b in x.values():
                        if isinstance(b,dict):
                            for side in ('asks','bids'):b[side]=b.get(side,[])[:10]
                    row[key]=x
    except (OSError,KeyError,ValueError) as e:
        row['error']=str(e)
    row['end']=int(time.time()*1000)
    with gzip.open(out,'at') as f:f.write(json.dumps(row,separators=(',',':'))+'\n')
    print(i,row['end'],row.get('error','OK'),flush=True)
    if 'error' in row:break
