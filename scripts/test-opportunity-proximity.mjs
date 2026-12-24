import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = require(path.join(root, 'web', 'trading-session-core.js'));

function make(symbol, overrides = {}) {
  const base = {
    coin: { symbol, nobitexSymbol: `${symbol}USDT`, bestAsk: 100, volume: 25000 },
    state: 'wait', strategyCandidate: true, surveillanceEligible: true,
    executionEligible: true, baseReady: true,
    analysis: {
      risk: { integrity: { valid: true }, rrNet: 2.4, entry: 100, stopLoss: 97,
        takeProfit: 115, support: 97, ceiling: 120, spread: 0.001 },
      snapshotMeta: { dataCoherent: true }
    },
    decision: {
      risks: [
        { name: 'اسپرد', ok: true }, { name: 'اعتبار داده اجباری', ok: true },
        { name: 'نسبت سود به زیان خالص', ok: true }, { name: 'حجم ۲۴ساعته', ok: true },
        { name: 'حمایت ساختاری', ok: true }, { name: 'فضای سود تا مقاومت', ok: true }
      ],
      rows: [{name:'روند ۱ساعته',ok:true,hard:true}]    },
    executionBlockers: [], rrNet: 2.4, spread: 0.001,
    triggerFramesReady: true, triggerFresh15: true, triggerFresh5: true,
    triggerPriceInZone: true, triggerLevel: 100, entryLow: 99.7,
    entryHigh: 100.8, entryReference: 100,
    triggerContextReady: true, trigger5Ready: false,
    rankingScore: 90, tradeabilityScore: 92, opportunityScore: 88
  };
  return {
    ...base,
    ...overrides,
    coin: { ...base.coin, ...(overrides.coin || {}) },
    analysis: { ...base.analysis, ...(overrides.analysis || {}) },
    decision: { ...base.decision, ...(overrides.decision || {}) }
  };
}

const near = make('NEAR');
const forming = make('DOTLIKE', {
  executionEligible: false,
  baseReady: false,
  executionBlockers: [
    'حمایت ساختاری: فاصله حمایت 3.20٪؛ شرط لازم حداکثر ۳٪',
    'کارمزد، لغزش و حداقل حجم باید در تنظیمات تأیید شوند'
  ],
  analysis: { risk: { integrity: { valid: true }, rrNet: 6.5, entry: 100,
    stopLoss: 98.5, takeProfit: 115, support: 96.8, ceiling: 120, spread: 0.0035 } },
  decision: {
    risks: [
      { name: 'اسپرد', ok: true }, { name: 'اعتبار داده اجباری', ok: true },
      { name: 'نسبت سود به زیان خالص', ok: true }, { name: 'حجم ۲۴ساعته', ok: true },
      { name: 'حمایت ساختاری', ok: false }, { name: 'فضای سود تا مقاومت', ok: true }
    ],
    rows: [{ name: 'RSI یک‌ساعته', hard: true, ok: false }]
  },
  rrNet: 6.5, spread: 0.0035, entryReference: 99.95,
  entryLow: 100, entryHigh: 100.8,
  triggerPriceInZone: false, triggerContextReady: false, trigger5Ready: false
});
const weakRR = make('WEAKRR', {
  analysis: { risk: { integrity: { valid: true }, rrNet: 1.2, entry: 100,
    stopLoss: 97, takeProfit: 104, support: 97, ceiling: 105, spread: 0.001 } },
  rrNet: 1.2,
  decision: { risks: [{ name: 'R/R', ok: false }], rows: [] }
});
const badStructure = make('BADSTRUCT', {
  decision: { risks: [{ name: 'حمایت ساختاری', ok: false }], rows: [] }
});
const badData = make('BADDATA', { surveillanceEligible: false });
const ready = make('READY', { state: 'ready', triggerReady: true });

const out = core.classifyOpportunityBuckets(
  [near, forming, weakRR, badStructure, badData, ready],
  2,
  { maxSpread: 0.004, minVolume: 10000 }
);
assert.deepEqual(out.nearEntry.map(x => x.coin.symbol), ['NEAR']);
assert.deepEqual(out.forming.map(x => x.coin.symbol), ['DOTLIKE']);
assert.equal(out.nearEntryCount, 1);
assert.equal(out.formingCount, 1);
assert.equal(out.forming[0].executionEligible, false, 'display-only proximity must never grant execution authorization');

assert.equal(core.classifyOpportunityBuckets([
  make('NOZONE', { triggerPriceInZone: false, triggerContextReady: false, trigger5Ready: false })
], 2).nearEntry.length, 0);
assert.equal(core.classifyOpportunityBuckets([
  make('STALE', { triggerFresh5: false })
], 2).nearEntry.length, 0, 'stale 5m/15m candles must not appear as near-entry');
assert.equal(core.classifyOpportunityBuckets([
  make('RUNAWAY', { triggerPriceInZone: false, entryReference: 99, entryLow: 100,
    entryHigh: 100.8, executionEligible: false,
    executionBlockers: ['کارمزد تأیید نشده'], trigger5Ready: true })
], 2).forming.length, 0, 'price outside approach band must not appear as forming');
assert.equal(core.classifyOpportunityBuckets([
  make('BADSPREAD', {
    executionEligible: false, spread: 0.006,
    analysis: { risk: { integrity: { valid: true }, rrNet: 4, entry: 100, stopLoss: 97,
      takeProfit: 115, support: 97, ceiling: 120, spread: 0.006 } },
    decision: { risks: [{ name: 'اسپرد', ok: false }, { name: 'حمایت ساختاری', ok: true },
      { name: 'فضای سود تا مقاومت', ok: true }], rows: [] },
    executionBlockers: ['اسپرد نامناسب', 'کارمزد تأیید نشده']
  })
], 2).forming.length, 0, 'spread above the strict limit must stay excluded');
assert.equal(core.classifyOpportunityBuckets([
  make('BADVOLUME', {
    executionEligible: false,
    coin: { symbol: 'BADVOLUME', nobitexSymbol: 'BADVOLUMEUSDT', bestAsk: 100, volume: 9999 },
    decision: { risks: [{ name: 'حجم ۲۴ساعته', ok: false }, { name: 'حمایت ساختاری', ok: true },
      { name: 'فضای سود تا مقاومت', ok: true }], rows: [] },
    executionBlockers: ['حجم نامناسب', 'کارمزد تأیید نشده']
  })
], 2).forming.length, 0, 'volume below the strict limit must stay excluded');
assert.equal(core.classifyOpportunityBuckets([
  make('BADSUPPORT', {
    executionEligible: false,
    analysis: { risk: { integrity: { valid: true }, rrNet: 4, entry: 100, stopLoss: 97,
      takeProfit: 115, support: 96.4, ceiling: 120, spread: 0.001 } },
    decision: { risks: [{ name: 'اسپرد', ok: true }, { name: 'حجم', ok: true },
      { name: 'نسبت سود', ok: true }, { name: 'حمایت ساختاری', ok: false },
      { name: 'فضای سود تا مقاومت', ok: true }], rows: [{ name: 'RSI', hard: true, ok: false }] },
    executionBlockers: ['حمایت ساختاری', 'کارمزد تأیید نشده']
  })
], 2).forming.length, 0, 'support deviation beyond the display-only tolerance must stay excluded');

for (const source of [near, forming]) {
  for (const [key, value] of Object.entries({
    'analysis.risk.spread': null, 'analysis.risk.rrNet': null, 'analysis.risk.takeProfit': null,
    'analysis.risk.stopLoss': null, 'analysis.risk.ceiling': null, 'analysis.risk.support': null,
    'analysis.snapshotMeta.dataCoherent': false, 'coin.volume': 9999, 'triggerFresh15': false,
    triggerContextReady: null, trigger5Ready: null, entryLow: null, entryHigh: null, entryReference: null,
    'decision.risks': [{name:'اسپرد',ok:true}], 'decision.rows': [], 'analysis.risk.integrity.valid': false
  })) {
    const bad = structuredClone(source), parts = key.split('.'), last = parts.pop();
    parts.reduce((obj, part) => obj[part], bad)[last] = value;
    const rejected = core.classifyOpportunityBuckets([bad]);
    assert.equal(rejected.nearEntryCount + rejected.formingCount, 0, `${source.coin.symbol}: ${key}`);
  }
}
for (const delta of [{executionBlockers:['کارمزد تأیید نشده']}, {entryReference:101}, {baseReady:false},
  {triggerCandidateReady:true}, {rrNet:null}, {spread:null}, {trigger5Ready:true}, {triggerContextReady:false}]) {
  assert.equal(core.classifyOpportunityBuckets([{...near, ...delta}]).nearEntryCount, 0, JSON.stringify(delta));
}
for (const spread of [null, -0.001, 0.00361, '']) {
  const bad = structuredClone(near); bad.spread = bad.analysis.risk.spread = spread;
  assert.equal(core.classifyOpportunityBuckets([bad]).nearEntryCount, 0);
}
const boundary = structuredClone(near);
boundary.spread = boundary.analysis.risk.spread = .0036;
boundary.coin.volume = 10000; boundary.rrNet = boundary.analysis.risk.rrNet = 2;
assert.equal(core.classifyOpportunityBuckets([boundary, boundary]).nearEntryCount, 1);
console.log('Opportunity proximity passed: missing/conflicting data excluded, strict boundaries, separate marginal watch and near-entry.');
