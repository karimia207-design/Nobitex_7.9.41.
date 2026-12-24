"""Local read-only launcher. Python 3.9+, no packages or credentials."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen, Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError
import re

WEB = Path(__file__).resolve().parent / 'web'
PUBLIC = {
    'nobitex': ('https://apiv2.nobitex.ir', re.compile(
        r'/(?:v3/orderbook/all|v2/trades/[A-Z0-9][A-Z0-9_]{0,23}(?:USDT|IRT)|market/(?:stats(?:\?dstCurrency=usdt)?|udf/history\?symbol=[A-Z0-9][A-Z0-9_]{0,23}(?:USDT|IRT)&resolution=(?:5|15|60|240|D|1D|1440)&(?:countback=500|from=\d{1,11})&to=\d{1,11}))')),
    'wallex': ('https://api.wallex.ir', re.compile(
        r'/v1/udf/history\?symbol=[A-Z0-9]{1,24}USDT&resolution=(?:1|60|1D)&from=[0-9]{10}&to=[0-9]{10}')),
    'ompfinex': ('https://api.ompfinex.com', re.compile(
        r'/v2/udf/real/history\?symbol=[A-Z0-9]{1,24}USDT&resolution=(?:1|60|1D)&from=[0-9]{10}&to=[0-9]{10}')),
    'coingecko': ('https://api.coingecko.com', re.compile(
        r'/api/v3/coins/markets\?vs_currency=usd&order=market_cap_desc&per_page=150&page=1&sparkline=false')),
}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

class Local(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def do_GET(self):
        if self.headers.get('Host') not in ('127.0.0.1:8765', 'localhost:8765'):
            return self.send_error(403)
        url = urlsplit(self.path)
        if url.path != '/api/exchange':
            return super().do_GET()
        query = parse_qs(url.query)
        service = PUBLIC.get(query.get('source', [''])[0])
        path = query.get('path', [''])[0]
        if not service or not service[1].fullmatch(path):
            return self.send_error(400, 'Only public market data supported')
        try:
            auxiliary = query['source'][0] in ('wallex', 'ompfinex')
            fetch = build_opener(NoRedirect).open
            # Keep the browser's per-request candle deadline authoritative.
            deadline = 31 if path.startswith('/market/udf/history?') else (6 if auxiliary else 10)
            with fetch(Request(service[0]+path, headers={'Accept':'application/json'}), timeout=deadline) as res:
                data = res.read(8000001)
                if len(data)>8000000:
                    return self.send_error(502)
        except HTTPError as e:
            self.send_response(e.code)
            retry = e.headers.get('Retry-After') if e.headers else None
            if retry and re.fullmatch(r'[a-zA-Z0-9,: -]{1,60}', retry):
                self.send_header('Retry-After',retry)
            elif e.code==429:
                self.send_header('Retry-After','60')
            self.end_headers()
            return
        except TimeoutError:
            return self.send_error(504, 'Upstream timeout')
        except OSError as exc:
            if isinstance(getattr(exc, 'reason', None), TimeoutError):
                return self.send_error(504, 'Upstream timeout')
            return self.send_error(502, 'Upstream unavailable')
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # Browser cancelled while the upstream request was still pending.

if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',8765),Local) as server:
        print('http://127.0.0.1:8765/  -  Ctrl+C to stop',flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
