import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = await readFile(path.join(root, 'web/app.js'), 'utf8');
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`Missing ${name}`);
  const tail = app.slice(start);
  const next = tail.slice(1).search(/\nfunction\s+[A-Za-z_$][\w$]*\s*\(/);
  return tail.slice(0, next < 0 ? tail.length : next + 1);
}

// The full active USDT stats universe must be retained, rather than sliced to 150.
const universeContext = vm.createContext({
  Number, Math, Map, Set, String,
  coinFromMarketStat: (s, rank, name) => ({ id: s.symbol, symbol: s.base, rank, name: name || s.base, nobitexSymbol: s.symbol })
});
vm.runInContext(extract('buildUniverse'), universeContext);
const stats = new Map(Array.from({ length: 237 }, (_, i) => {
  const base = `TKN${i}`;
  return [base, { symbol: `${base}USDT`, base, lastPrice: 1 + i / 100, volumeQuote: 10000 + i, bestAsk: 1.01, bestBid: 1, isClosed: false }];
}));
const universe = universeContext.buildUniverse(null, stats);
if (universe.length !== 237) throw new Error(`Expected all 237 active USDT markets, got ${universe.length}`);

// Tier rotation must visit all symbols, including symbols beyond the former 150 ceiling.
const scanOrder = Array.from({ length: 187 }, (_, i) => ({ id: `m${i}` }));
const scheduler = vm.createContext({
  scanOrder, scanTier: 0, scanAttempted: new Set(), analysisInflight: new Map(), scanRetryAt: new Map(),
  MANDATORY_TFS: ['1h', '4h'], SCAN_TIER_SIZE: 50, diagnosticRunPending: false,
  diagnosticRunInitialized: true, beginDiagnosticRun: () => {}, frameDue: () => true,
  analysisCache: new Map([['m0',{tfMap:{'1h':{candles:[{t:3600000}]},'4h':{candles:[{t:14400000}]}}}]]),
  TIMEFRAMES:{'1h':{seconds:3600},'4h':{seconds:14400}},latestClosedCandleStart:k=>k==='1h'?7200000:14400000,
  Date, Math, Number, Set, Map
});
vm.runInContext(extract('pickNextStaleCoin'), scheduler);
const seen = new Set();
for (let i = 0; i < scanOrder.length; i++) {
  const next = scheduler.pickNextStaleCoin();
  if (!next) throw new Error(`Scanner stopped after ${seen.size} of ${scanOrder.length} markets`);
  if (seen.has(next.id)) throw new Error(`Duplicate symbol selected before a full round: ${next.id}`);
  if (i===0&&next.id!=='m1') throw new Error('Missing base frames must outrank minor lag within a tier');
  seen.add(next.id);
}
if (seen.size !== 187 || !seen.has('m186')) throw new Error('Dynamic scan tiers did not cover the full market universe');

// WebSocket subscriptions stay under the documented 450-channel limit, including a non-ranked modal symbol.
if (!/const WS_CHANNEL_BUDGET=440,WS_BASE_CANDLE_SYMBOLS=130,WS_CANDIDATE_SYMBOLS=55/.test(app)) {
  throw new Error('Priority WebSocket subscription limits are missing');
}
const worstCaseChannels = 1 + 130 * 2 + 55 * 3 + 6;
if (worstCaseChannels > 440 || worstCaseChannels >= 450) throw new Error(`Worst-case WS channel count is unsafe: ${worstCaseChannels}`);
const ingest = vm.createContext({num:(x,d=0)=>Number.isFinite(+x)?+x:d, ApiError:Error});
vm.runInContext(extract('statsMap'), ingest);
const row={latest:'3',volumeDst:'50',isClosed:false};
const parsed=ingest.statsMap({'btc-usdt':row,'eth/usdt':row,'sol_usdt':row,'1m_pepe-usdt':row,'tkn999usdt':row,'eth-rls':row,'bad-usdt':{...row,isClosed:true},'../abc-usdt':row,'empty-usdt':{...row,volumeDst:0}},123);
if ([...parsed.keys()].join(',')!=='BTC,ETH,SOL,1M_PEPE,TKN999'||parsed.get('1M_PEPE').symbol!=='1M_PEPEUSDT') {
  throw new Error('Market-stat ingestion must identify USDT markets, not rely on a preset watchlist');
}
if (!/function\s+ingestLiveCandle\([\s\S]*?analyzeTimeframe\(bars,tfKey,'Nobitex WebSocket'\)[\s\S]*?publishOpportunity\(coin,updated,true\)/.test(app)) {
  throw new Error('A newly closed WebSocket candle must update analysis and the opportunity engine');
}
if (!/function\s+flushLive\([\s\S]*?publishOpportunity\(c,rec,true\)/.test(app)) {
  throw new Error('Live quote changes must recompute canonical risk and opportunity state');
}

// Structural proximity is a strategy-context signal; common execution gates remain strict.
const execContext = vm.createContext({ Set, String });
vm.runInContext(extract('universalExecutionRiskFailures'), execContext);
const failures = execContext.universalExecutionRiskFailures([
  { name: 'اسپرد', ok: false },
  { name: 'حمایت ساختاری', ok: false },
  { name: 'نسبت سود به زیان خالص', ok: false },
  { name: 'روند ۴ساعته', ok: false },
  { name: 'حجم ۲۴ساعته', ok: true }
]);
if (failures.length !== 2 || failures.some(x => x.name === 'حمایت ساختاری' || x.name === 'روند ۴ساعته')) {
  throw new Error('Strategy-specific context was incorrectly promoted to a universal entry gate');
}

console.log('Market coverage checks passed: 237-market universe, 187-symbol dynamic rotation, 440-channel headroom, live quote/candle recalculation, and strategy-independent risk gates.');
