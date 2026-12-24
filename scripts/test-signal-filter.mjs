import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = require(path.join(root, 'web', 'trading-session-core.js'));

assert.equal(core.classifySignalFilter({ state: 'ready', executionEligible: true, triggerReady: true }, 'await', false), 'ready',
  'a confirmed and fully authorized entry must take precedence over a stale legacy state');
assert.equal(core.classifySignalFilter({ state: 'wait', executionEligible: true, triggerReady: false }, 'pending', false), 'await',
  'authorized setups waiting for closed-candle confirmation must be shown as await-trigger');
assert.equal(core.classifySignalFilter({ state: 'wait', executionEligible: false }, 'pending', false, {}, true), 'near',
  'display-only near-confirmation opportunities must not be mixed with authorized wait entries');
assert.equal(core.classifySignalFilter({ state: 'wait', executionEligible: false }, 'await', false, { cls: 'good' }), 'mtfAwait',
  'legacy MTF waiting must remain in a separate category when execution authorization is missing');
assert.equal(core.classifySignalFilter({ state: 'blocked', executionEligible: false }, 'ready', true), 'mtfReady',
  'legacy trend-ready status must not masquerade as a confirmed entry');
assert.equal(core.classifySignalFilter({ state: 'blocked', executionEligible: false }, 'await', false, { cls: 'no', category: 'risk_reward' }), 'riskblocked');
assert.equal(core.classifySignalFilter({ state: 'blocked', executionEligible: false }, 'await', false, { cls: 'no', category: 'trend_momentum' }), 'unconfirmed');
assert.equal(core.classifySignalFilter({ state: 'blocked', executionEligible: false }, null, false), 'pending');

console.log('Signal-filter checks passed: execution-authorized waiting, display-only near candidates, confirmed entry and legacy MTF separation.');
