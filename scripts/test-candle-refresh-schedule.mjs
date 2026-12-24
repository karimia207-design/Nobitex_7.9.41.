import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(path.join(root, 'web/app.js'), 'utf8');
function extract(name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`Missing ${name}`);
  const tail = source.slice(start);
  const next = tail.slice(1).search(/\nfunction\s+[A-Za-z_$][\w$]*\s*\(/);
  return tail.slice(0, next < 0 ? tail.length : next + 1);
}

let clock = Date.UTC(2026, 11, 14, 10, 0, 0);
class FixedDate extends Date {
  static now() { return clock; }
}
const context = vm.createContext({
  TIMEFRAMES: { '1h': { seconds: 3600 }, '4h': { seconds: 14400 } },
  trafficMode: 'full',
  frameMeta: new Map(),
  analysisCache: new Map(),
  prefs: { minRR: 2, feeRate: 0.001, slippageRate: 0.0015, maxSpread: 0.004, minVolume: 10000, minQuality: 80, capital: 100, riskPct: 0.005, costAssumptionsConfirmed: false },
  Date: FixedDate, Number, Math, Array, Object, Map, String,
});
vm.runInContext([
  extract('candleGridOffset'),
  extract('latestClosedCandleStart'),
  extract('candleSeriesNeedsRefresh'),
  extract('dropOpenCandleStrict'),
  extract('aggregate4hFrom1h'),
  extract('candleRefreshDue'),
  extract('catchup32'),
  extract('frameDue'),
  extract('snapshotHash'),
  extract('analysisSnapshotMeta'),
].join('\n'), context);

const H = 3600000;
const now = clock;
const t = (hour, minute = 30) => Date.UTC(2026, 11, 14, hour, minute, 0);
const stale4h = [{ t: t(0), o: 1, h: 1, l: 1, c: 1, v: 1, tf: '4h' }];
const latest1h = [{ t: t(8), o: 1, h: 1, l: 1, c: 1, v: 1, tf: '1h' }];

// 4H bar at 00:30 closed at 04:30; the next 4H bar at 04:30 closed at 08:30.
// A fetch at 07:59 must not postpone this refresh for another four hours.
if (!context.candleSeriesNeedsRefresh(stale4h, '4h', now, t(7, 59))) {
  throw new Error('A 4H candle that closed after the last fetch was not marked for refresh');
}
// Once a successful fetch occurred after the expected close, do not hammer the API
// when the market has no new candle (e.g. no-trade intervals).
if (context.candleSeriesNeedsRefresh(stale4h, '4h', now, t(9, 0))) {
  throw new Error('Refresh scheduler retries continuously after a post-close fetch');
}
if (!context.candleSeriesNeedsRefresh(stale4h, '4h', Date.UTC(2026, 11, 14, 12, 31), t(9, 0))) {
  throw new Error('The next newly closed 4H bar was not scheduled');
}
if (context.latestClosedCandleStart('1h', now, latest1h) !== t(8)) {
  throw new Error('1H close-time phase was not preserved');
}
if (context.candleSeriesNeedsRefresh(latest1h, '1h', now, t(9, 31))) {
  throw new Error('Current 1H closed candle was incorrectly treated as stale');
}

// The first countback row need not be a 4H boundary. Fallback grouping must use
// the 1H feed's sub-hour phase; a direct 4H series, when present, remains authoritative.
const hours = Array.from({ length: 8 }, (_, i) => ({
  t: t(i + 1), o: 10 + i, h: 12 + i, l: 9 + i, c: 11 + i, v: i + 1, tf: '1h'
}));
const fallback4h = context.aggregate4hFrom1h(hours);
if (fallback4h.length !== 1 || fallback4h[0].t !== t(4) || fallback4h[0].v !== 22) {
  throw new Error(`Fallback 4H aggregation did not align to :30 phase: ${JSON.stringify(fallback4h)}`);
}
const anchored4h = context.aggregate4hFrom1h(hours, [{ t: t(0), o: 1, h: 1, l: 1, c: 1, v: 1, tf: '4h' }]);
if (anchored4h.length !== 1 || anchored4h[0].t !== t(4)) {
  throw new Error('4H aggregation did not honor the established direct 4H grid');
}

// Exercise the same scheduling predicate used by the scanner's frameDue().
const coin = { id: 'coin-1', nobitexSymbol: 'COINUSDT' };
context.analysisCache.set(coin.id, { tfMap: { '4h': { candles: stale4h, fetchedAt: t(7, 59), retryAt: 0 } } });
context.frameMeta.set('COINUSDT|4h', { fetchedAt: t(7, 59), retryAt: 0 });
if (!context.frameDue(coin, '4h')) throw new Error('frameDue did not schedule the stale 4H frame');
context.analysisCache.set(coin.id, { tfMap: { '4h': { candles: stale4h, fetchedAt: t(9, 0), retryAt: 0 } } });
context.frameMeta.set('COINUSDT|4h', { fetchedAt: t(9, 0), retryAt: 0 });
if (context.frameDue(coin, '4h')) throw new Error('frameDue should wait after a successful post-close fetch');

for (const mode of ['balanced', 'economy']) {
  if (!context.candleRefreshDue(latest1h, '1h', now, t(9, 29), mode)) throw new Error('Missing post-close reconciliation');
  if (context.candleRefreshDue(latest1h, '1h', now, t(9, 31), mode)) throw new Error('Repeated reconciliation after fetch');
}

// Verify that the hard 1H/4H coherence gate itself was not relaxed.
const frame = (lastTime, tf) => ({ ready: true, lastTime, fetchedAt: now, candles: [{ t: lastTime, o: 1, h: 1, l: 1, c: 1, v: 1, tf }] });
const snapshotCoin = { nobitexSymbol: 'COINUSDT', quoteAt: now, bestAsk: 1, bestBid: 0.999, priceAt: now };
const staleSnapshot = context.analysisSnapshotMeta(snapshotCoin, { tfMap: { '1h': frame(t(8), '1h'), '4h': frame(t(0), '4h') } });
if (staleSnapshot.dataCoherent !== false) throw new Error('The strict 1H/4H coherence gate was accidentally weakened');
const alignedSnapshot = context.analysisSnapshotMeta(snapshotCoin, { tfMap: { '1h': frame(t(8), '1h'), '4h': frame(t(4), '4h') } });
if (alignedSnapshot.dataCoherent !== true) throw new Error('A properly refreshed 1H/4H snapshot was not accepted');

console.log('Candle refresh schedule checks passed: close-aware 1H/4H refresh, no repeated post-close polling, Tehran :30 phase aggregation, frameDue integration and unchanged strict Snapshot coherence.');
