import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = require(path.join(root, 'web', 'trading-session-core.js'));
const item = (symbol, rankingScore, tradeabilityScore, eligible = true) => ({
  coin: { symbol, nobitexSymbol: `${symbol}USDT` },
  op: { surveillanceEligible: eligible, executionEligible: eligible, rankingScore, tradeabilityScore, opportunityScore: rankingScore - 1 }
});

const focused = {...item('NOENTRY',1,1),focus:4};
focused.op.executionEligible=false;
const picked = core.selectCandidates([item('HIGH', 999, 999), focused, {...item('INELIGIBLE', 1, 1, false),focus:9}],1);
assert.equal(picked[0].coin.symbol,'NOENTRY');
assert.equal(picked[0].op.executionEligible,false);
const chosen = core.selectCandidates([
  item('AAA', 70, 80), item('BBB', 90, 60), item('CCC', 95, 55, false),
  item('DDD', 90, 75), item('EEE', 60, 99), item('FFF', 85, 90)
], 3);
assert.deepEqual(chosen.map(x => x.coin.symbol), ['DDD', 'BBB', 'FFF']);
assert.equal(core.selectCandidates([item('AAA', 1, 1, false)], 8).length, 0);
const surveillanceOnly = { coin: { symbol: 'NOENTRY', nobitexSymbol: 'NOENTRYUSDT' }, op: { surveillanceEligible: true, executionEligible: false, rankingScore: 100, tradeabilityScore: 100 } };
assert.equal(core.selectCandidates([surveillanceOnly], 8).length, 1, 'surveillance-eligible candidates must enter monitoring even before economic authorization');
assert.equal(core.selectCandidates([item('NO-SURVEILLANCE', 100, 100, false)], 8).length, 0, 'symbols failing base surveillance eligibility must remain excluded');
const mixedPool = [surveillanceOnly, item('AUTHORIZED', 80, 80, true)];
const mixedRotation = core.selectCandidatesDetailed(mixedPool, 8);
assert.equal(mixedRotation.eligibleCount, 2);
assert.equal(mixedRotation.executionEligibleCount, 1);
assert.equal(mixedRotation.surveillanceOnlyCount, 1);
assert.equal(mixedRotation.selected.length, 2, 'economic authorization must not gate technical monitoring selection');
assert.equal(core.selectCandidates(Array.from({ length: 18 }, (_, i) => item(`C${i}`, i + 1, i + 1)), 15).length, 15);

const pool = Array.from({ length: 18 }, (_, i) => item(`N${i}`, 100 - i, 100 - i));
pool.push(item('OLD1', 99, 98), item('OLD2', 92, 94), item('OLD3', 40, 35));
const history = [
  { id: 's-1', symbols: [{ symbol: 'OLD1USDT' }, { symbol: 'OLD2USDT' }, { symbol: 'OLD3USDT' }] },
  { id: 's-2', symbols: [{ symbol: 'N0USDT' }, { symbol: 'N1USDT' }] }
];
const rotation = core.selectCandidatesDetailed(pool, 12, history);
assert.equal(rotation.requestedLimit, 12);
assert.equal(rotation.newSlots, 8);
assert.equal(rotation.returningSlots, 4);
assert.equal(rotation.selected.length, 12);
assert.ok(rotation.selected.filter(x => x.selectionTier === 'new-or-rested' || x.selectionTier === 'new-after-break').length >= 8);
assert.ok(rotation.selected.some(x => x.coin.symbol === 'OLD1'), 'strong previous-session candidate should remain eligible for reselection');
assert.ok(!rotation.selected.some(x => x.coin.symbol === 'OLD3'), 'weak repeat should not consume a reserved returning slot');
assert.equal(new Set(rotation.selected.map(x => x.coin.nobitexSymbol)).size, rotation.selected.length);
const fifteen = core.selectCandidatesDetailed(pool, 15, history);
assert.equal(fifteen.selected.length, 15);
assert.equal(fifteen.newSlots, 10);
assert.equal(fifteen.returningSlots, 5);

const session = { status: 'active', startedAt: 10_000, endsAt: 25_000, durationMs: 15_000 };
assert.equal(core.remainingMs(session, 20_000), 5_000);
assert.equal(core.isExpired(session, 24_999), false);
assert.equal(core.isExpired(session, 25_000), true);
assert.equal(core.formatCountdown(1_000), '00:01');
assert.equal(core.formatCountdown(901_000), '15:01');

const summary = core.summarizeResults([
  { state: 'ready', blockers: [] },
  { state: 'wait', blockers: ['داده معتبر و بسته‌شده ۱۵ دقیقه‌ای در صف دریافت پایش است'] },
  { state: 'wait', blockers: ['داده معتبر و بسته‌شده ۵ دقیقه‌ای در صف دریافت پایش است'] },
  { state: 'blocked', blockers: ['R/R خالص کمتر از حداقل مجاز است'] }
]);
assert.equal(summary.confirmed, 1);
assert.equal(summary.waiting15m, 1);
assert.equal(summary.waiting5m, 1);
assert.equal(summary.riskRewardOrCost, 1);

const app = await readFile(path.join(root, 'web', 'app.js'), 'utf8');
const html = await readFile(path.join(root, 'web', 'mobile-index.html'), 'utf8');
for (const token of ['startTradingSession', 'finishTradingSession', 'renderTradingSession', 'TRADE_SESSION_DURATION_MS', 'sessionSymbols', 'isTradingSessionSelectedSymbol', 'selectCandidatesDetailed', 'rotation', 'selectionReason', 'surveillanceEligible===true']) {
  assert.ok(app.includes(token), `missing session feature: ${token}`);
}
assert.match(app, /TRADE_SESSION_DURATION_MS\s*=\s*30\*60\*1000/);
assert.match(app, /Math\.min\(15,Number\(\$\('tradeSessionLimit'\)/);
const finishBlock = app.slice(app.indexOf('function finishTradingSession('), app.indexOf('function formatSessionDate('));
assert.ok(finishBlock.indexOf('const results=snapshotTradingSessionResults()') < finishBlock.indexOf("tradingSession.status=reason==='ended'"), 'final snapshot must be taken before the session leaves active state');
assert.match(html, /id="tradingSessionPanel"/);
assert.match(html, /value="12" selected/);
assert.match(html, /value="15"/);
assert.match(html, /id="tradeSessionMinutes"/);
assert.match(app,/endsAt:now\+durationMs,durationMs/);
assert.match(html, /۷۰٪ ظرفیت/);
assert.match(app, /previewRotation=!active&&marketHealthy\?collectTradingSessionCandidates\(sessionLimit\):null/);
assert.match(app, /const displayRows=active\?rows:previewRows/);
assert.match(app, /پیش‌نمایش انتخاب جلسه بعد/);
assert.match(html, /پیش‌نمایش نامزدهای برتر/);
console.log('Trading-session v7.9.30 checks passed: surveillance selection is separate from execution authorization; 15/30/45/60 minute timeboxes, 12-default/15-max capacity, 70/30 rotation, two-session cooldown priority, strong-repeat exception and trigger diagnostics.');
