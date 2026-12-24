import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFile(path.join(root, name), 'utf8');
const fail = (message) => { throw new Error(message); };
const checkNode = (file) => {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });
  if (result.status !== 0) fail(`${file}: syntax check failed\n${result.stderr || result.stdout}`);
};
const requiredNativeFiles = ['NobitexNativePlugin.java', 'BackgroundScanner.java', 'MarketMonitorService.java', 'ReportSpool.java', 'SpotTicket.java'];
for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
  for (const icon of ['ic_launcher.png', 'ic_launcher_round.png']) {
    requiredNativeFiles.push(`icons/mipmap-${density}/${icon}`);
  }
}
const missingNativeFiles = [];
for (const file of requiredNativeFiles) {
  const name = `native/android/${file}`;
  const info = await stat(path.join(root, name)).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return null;
  });
  if (!info?.isFile() || !info.size) missingNativeFiles.push(name);
}
if (missingNativeFiles.length) {
  fail(`Incomplete Android sources. Restore native/android/ next to package.json. Missing or empty files:\n${missingNativeFiles.join('\n')}`);
}
const buildWeb = await read('scripts/build-web.mjs');
for(const name of ['web/index.html','web/mobile-index.html']){
  const html=await read(name);
  if(!html.includes('id="pullbackPanel"')||!/<script[^>]+src="\.\/pullback\.js"[\s\S]*src="\.\/app\.js"/.test(html))fail('Missing pullback panel or script: '+name);
}
if(!buildWeb.includes("'pullback.js'")||!(await read('web/sw.js')).includes("'./pullback.js'"))fail('Missing pullback observer in mobile/offline bundle');
const app = await read('web/app.js');
const account = await read('web/nobitex-account.js');
const bridge = await read('src/native-bridge.js');
const native = await read('native/android/NobitexNativePlugin.java');
const prepareAndroid = await read('scripts/prepare-android.mjs');
const workflow = await read('.github/workflows/build-android.yml');
const pkg = JSON.parse(await read('package.json'));
if (pkg.version !== '7.9.40') fail(`package.json version must be 7.9.40, got ${pkg.version}`);
for(const file of ['VERSION.txt','web/VERSION.txt'])if((await read(file)).trim()!==pkg.version)fail(file+' does not match package.json');
if(!app.includes(`appVersion:'${pkg.version}'`)||!app.includes(`nobitex-v${pkg.version}-diagnostics.json`)||app.includes("appVersion:'7.9.16'"))fail('Outdated diagnostic version');

for (const file of [
  'web/app.js', 'web/adaptive.js', 'web/adaptive-desk.js', 'web/adaptive-worker.js', 'web/adaptive-research.js', 'web/pullback.js', 'scripts/test-pullback-7926.mjs', 'web/sw.js', 'scripts/test-levels-and-alerts.mjs', 'web/trading-session-core.js', 'web/nobitex-account.js', 'web/pwa-register.js',
  'src/scanner-bridge.js', 'src/native-bridge.js', 'scripts/build-web.mjs', 'scripts/prepare-android.mjs',
  'scripts/test-indicators.mjs', 'scripts/test-indicator-reference-vectors.mjs', 'scripts/test-opportunity-engine.mjs', 'scripts/test-legacy-discovery.mjs', 'scripts/test-opportunity-history.mjs', 'scripts/test-surveillance-engine.mjs', 'scripts/test-monitor-lifecycle.mjs', 'scripts/test-candle-refresh-schedule.mjs', 'scripts/test-trading-session.mjs', 'scripts/test-opportunity-proximity.mjs', 'scripts/test-signal-filter.mjs'
]) checkNode(file);

if ((app.match(/function\s+computeRisk\s*\(/g) || []).length !== 1) fail('computeRisk must have exactly one definition');
if (!/record\.risk=computeRisk\(/.test(app) || !/record\.snapshotId=record\.snapshotMeta\.id/.test(app)) fail('finalizeRecord must bind a single risk object to a Snapshot');
if (!/riskSnapshot\s*=\s*record\.risk\.snapshot/.test(app)) fail('riskSnapshot is not derived from the canonical risk object');
if (!/validateRiskSnapshot\(record\.risk,coin\)/.test(app) || !/integrityValid:record\.risk\.integrity\.valid/.test(app)) fail('Canonical risk integrity check is missing');
if (!/runId\+'\|'\+coin\.nobitexSymbol\+'\|'\+\(record\?\.snapshotId/.test(app)) fail('Diagnostics keys must include runId, symbol and snapshotId');
const riskFieldChecks = [['entry','entry'],['stopLoss','stopLoss'],['target','takeProfit'],['ceiling','ceiling'],['spread','spread'],['rrNet','rrNet']];
for (const [field, source] of riskFieldChecks) {
  if (!app.includes(`${field}:record.risk.${source}`) && !app.includes(`${field}:r?.${source}`)) fail(`Risk snapshot field ${field} was not found`);
}
if (!/function\s+analysisSnapshotMeta\(/.test(app) || !/last1h/.test(app) || !/last4h/.test(app) || !/barSignature/.test(app) || !/record\?\.stopTf/.test(app)) fail('Snapshot metadata must include closed-candle values and stop model');
if (!/decisionValidCount:valid\.filter\(k=>MANDATORY_TFS\.includes\(k\)\)\.length/.test(app)) fail('Primary timeframe counter must use mandatory frames only');
if (!/function\s+computeOpportunityDiscovery\(/.test(app) || !/function\s+assessStrategyTrigger\(/.test(app) || !/function\s+computeSurveillanceEligibility\(/.test(app) || !/function\s+computeTradeabilityScore\(/.test(app) || !/OPPORTUNITY_STRATEGIES/.test(app)) fail('Multi-strategy opportunity discovery is missing');
if (!/function\s+recordOpportunityHistory\(/.test(app) || !/function\s+opportunityHistorySummary\(/.test(app) || !/فرصت‌های تأییدشده امروز/.test(app)) fail('Daily confirmed-opportunity tracking is missing');
if (!/function\s+runHistoricalBacktest\(/.test(app) || !/function\s+backtestMetrics\(/.test(app)) fail('Historical backtest or metrics function missing');
for (const metric of ['winRate', 'profitFactor', 'maxDrawdown', 'expectancyR', 'netPnl']) if (!app.includes(`${metric}:`)) fail(`Backtest metric ${metric} missing`);
if (!/async\s+function\s+runHistoricalBacktest\(/.test(app) || !/await new Promise\(resolve=>setTimeout\(resolve,0\)\)/.test(app)) fail('Historical backtest must yield periodically to the UI');
if (!/backtestStopFillPrice/.test(app) || !/Math\.min\(openPrice,stopPrice\)/.test(app)) fail('Conservative gap-through-stop fill model missing');
if (!/function\s+aggregatePortfolioTrades\(/.test(app) || !/function\s+runPortfolioBacktest\(/.test(app)) fail('Multi-symbol portfolio backtest is missing');
if (!/DIVERGENCE_MAX_AGE_BARS/.test(app) || !/freshPivot/.test(app)) fail('Divergence maximum age guard missing');
if (!/ENTRY_CONFIRMATION_MS\s*=\s*6000/.test(app) || !/candidateSince/.test(app) || !/candidateCandleAt/.test(app)) fail('Entry hysteresis confirmation is missing');
if (!app.includes('costAssumptionsConfirmed:false') || !app.includes('if(!prefs.costAssumptionsConfirmed)globalMissing.push(') || !app.includes('const executionEligible=globalMissing.length===0;') || !app.includes('const ready=executionEligible&&ev.ready===true;')) fail('Fee/slippage/volume assumptions confirmation gate is missing');
if (!/function\s+runIndicatorParityChecks\(/.test(app)) fail('Internal indicator test missing');
for (const method of ['emaSeries', 'rsiSeries', 'atrSeries', 'macdSeries', 'adxSeries', 'ichimokuCalc']) if (!app.includes(method)) fail(`Indicator implementation ${method} missing`);
if (!/function\s+addManualWatchSymbol\(/.test(app) || !/latestMarketStats\.get\(/.test(app) || !/augmentUniverseWithWatchlist\(/.test(app) || /return ranked\.slice\(0,TOP_LIMIT\)/.test(app)) fail('Manual watchlist or full active USDT universe support is incomplete');
if (!/function\s+addFilteredResultsToWatchlist\(/.test(app)) fail('Bulk add-filter-results action missing');
if (/\b(?:window\.)?(?:alert|prompt)\s*\(/.test(app)) fail('Native alert()/prompt() call remains in app.js');
if (/PUBLIC_PROXIES|function\s+withTimeout\s*\(/.test(app)) fail('Removed proxy/timeout dead code reappeared');
if (!/networkNext/.test(app) || !/navigator\.locks/.test(app) || !/Retry-After/.test(app) || !/backOff/.test(app)) fail('Shared request queue / 429 handling is incomplete');
if (!/ensureMonitorTriggerFrames/.test(app) || !/TRIGGER_MONITOR_REFRESH_MS/.test(app) || !/scheduled-multi-symbol-monitor/.test(app) || !/pre\.surveillanceEligible/.test(app)) fail('Scheduled multi-symbol 5m/15m monitoring queue is missing');
if (!/TRIGGER_MONITOR_FETCH_PRIORITY\s*=\s*12/.test(app) || !/STRICT_TRIGGER_FETCH_PRIORITY\s*=\s*16/.test(app)) fail('Trigger-monitor queue must receive bounded priority over the low-priority universe tail');
if (/triggerProbeBusy|TRIGGER_PROBE_COOLDOWN_MS|probeCandidateTimeframes/.test(app)) fail('Legacy six-hour diagnostic-only trigger probe remains in active scheduler');
if (!/function universalExecutionRiskFailures\(/.test(app) || !/universalExecutionRiskFailures\(dec\.risks\)/.test(app) || !/strategyContextDiagnostics\(/.test(app) || !/surveillanceEligible/.test(app) || !/executionEligible/.test(app) || !/softWarnings=\(dec\.rows\|\|\[\]\)\.filter\(x=>x\.hard===false&&x\.ok!==true\)/.test(app)) fail('Common hard risk gates and strategy-specific surveillance/execution separation are missing');
if (!/opportunityBlockedList/.test(app) || !/const waitAll=rows\.filter\(x=>x\.state==='wait'\)/.test(app) || !/const blockedAll=rows\.filter\(x=>x\.state==='blocked'\)/.test(app)) fail('Opportunity wait/blocked boards are not separated');
if (!/NOBITEX_OHLC_INTERVAL_MS\s*=\s*1600/.test(app)) fail('OHLC initial cadence must remain 1600ms');
if (!/id="costAssumptionsConfirmed"/.test(app)) fail('User cost assumption confirmation UI missing');
if (!app.includes('tradeSessionAuthorizationStatus') || !app.includes("$('tradeSessionOpenSettingsBtn')?.addEventListener('click',showCostReview)") || !app.includes('if(prefs.costAssumptionsConfirmed)return showSettings()')) fail('Session authorization explanation or review shortcut is missing');
if (!app.includes("$('editCostPrefs').onclick=()=>{d.close();showSettings()}") || !app.includes("$('saveReviewedCosts').onclick=()=>{") || !app.includes('saveCheckedPrefs({...reviewed,costAssumptionsConfirmed:true},reviewed)')) fail('Single-callback settings handoff or explicit reviewed cost save is missing');
const modalStart=app.indexOf('function openDetailModal(coin){');
const modalEnd=app.indexOf('\nfunction closeModal(){',modalStart);
if(modalStart<0||modalEnd<0)fail('Coin detail modal boundaries missing');
const modalBody=app.slice(modalStart,modalEnd);
if(!/const signalReason=/.test(modalBody)||!/signalBadge\.title=signalReason/.test(modalBody)||!modalBody.includes('signalBadge.innerHTML=entryStatusHTML(presentation,false)')||!/modalOverlay\.classList\.add\('active'\)/.test(modalBody))fail('Coin details modal references an out-of-scope signalReason or cannot open');
if(!/function\s+showSettings\(/.test(app)||!/id=\\?['"]settingsForm/.test(app)||!/LS\('nb4:prefs',JSON\.stringify\(prefs\)\)/.test(app))fail('Connection/cost/risk settings persistence is missing');
if(!/versionCode\s+7940/.test(prepareAndroid))fail('Android versionCode must be 7940 for the v7.9.40 update');
if (!/const ready=executionEligible&&ev\.ready===true/.test(app)) fail('Buy trigger must remain gated by economic/risk authorization');
if (!/classifyOpportunityBuckets/.test(app) || !/renderOpportunityProximityCard/.test(app) || !/triggerPriceInZone/.test(app)) fail('Near-entry/forming opportunity boards or their strict eligibility data are missing');
if (!app.includes('const legacyTrend=Math.round((Number(h1.trendScore)||0)*.40+(Number(h4.trendScore)||0)*.60);') || !app.includes('legacyReversalSetup') || !app.includes('legacy-v4-compatible') || !app.includes("mode.id==='legacy'")) fail('Legacy v4-compatible 40/60 discovery profile and closed-candle validation are missing');
if (/sessionSymbols&&!sessionSymbols\.has\(coin\.nobitexSymbol\)\)continue/.test(app) || !/sessionSelected:!!sessionSymbols\?\.has\(coin\.nobitexSymbol\)/.test(app)) fail('Global eligible-candidate 5m/15m surveillance must continue outside the selected session list');
if (!/واسط اختصاصی HTTPS/.test(app) || !/connect-src همین CSP/.test(app)) fail('Custom proxy CSP allowlist warning missing');
if (!/await run\('npm', \['run', 'build:web'\]\)/.test(prepareAndroid) || !/NOBITEX_ANDROID_KEYSTORE_PATH/.test(prepareAndroid)) fail('Android preparation or fixed release signing config is missing');
if (!/NobitexScanner\/7\.9\.40 Android/.test(native)) fail('Android user-agent version is inconsistent');
if (JSON.parse(await read('web/manifest.webmanifest')).short_name!=='نوبیتکس ۷٫۹٫۴۰' || !(await read('scripts/build-web.mjs')).includes("manifest.short_name = 'نوبیتکس '+release")) fail('PWA manifest branding version is inconsistent');
if (!/نوبیتکس ۷٫۹٫۴۰/.test(prepareAndroid)) fail('Android app label version is inconsistent');
if (!/versionName \"7\.9\.40\"/.test(prepareAndroid)) fail('Android versionName is inconsistent');
if(!native.includes('"/market/orders/add"') || !native.includes('signer.update(raw)') || !native.includes('putString(PENDING,order.id).commit()') || !native.includes('setPositiveButton(') || app.includes('manualSpot('))fail('Manual-only order safeguards missing');
if(!native.includes('MessageDigest.isEqual')||!bridge.includes('Native.appendReport')||!app.includes('entryChannel=await channelReady'))fail('Android export or channel diagnostics missing');
if (/httpRequest/.test(native) || /call\.getString\("privateKey"/.test(native)) fail('Native bridge exposes a generic HTTP or private-key input method');
if (!/signedWalletRequest\(PluginCall call\)/.test(native) || !/\/users\/wallets\/list/.test(native)) fail('Native wallet signer is missing or not tied to the wallet-list route');
if (!/Signature\.getInstance\("Ed25519", signingProvider\)/.test(native)) fail('Ed25519 signing is not executed by the explicit native provider');
if (!/if \(!PUBLIC_KEY\.equals\(key\)\)/.test(native)) fail('Native secureGet must expose only the public key');
if (/async\s+httpRequest|httpRequest\s*\(/.test(bridge) || /exitApp\s*\(/.test(bridge)) fail('Native bridge exposes generic HTTP or app termination');
if (!/App\.addListener\('backButton'/.test(bridge) || !/nobitex:back/.test(bridge)) fail('Android Back listener is missing');
if (!/npm ci/.test(workflow) || !/npm install --package-lock-only/.test(workflow)) fail('Lockfile bootstrap + npm ci workflow is missing');
if (!/Build Debug APK \(no signing secrets required\)/.test(workflow) || !/assembleDebug/.test(workflow)) fail('Debug APK workflow without signing secrets is missing');
if (!/uses:\s*actions\/checkout@[0-9a-f]{40}/.test(workflow) || !/uses:\s*actions\/setup-node@[0-9a-f]{40}/.test(workflow) || !/uses:\s*actions\/setup-java@[0-9a-f]{40}/.test(workflow) || !/uses:\s*android-actions\/setup-android@[0-9a-f]{40}/.test(workflow)) fail('Third-party build actions are not pinned by full commit SHA');


if (!/function\s+startTradingSession\(/.test(app) || !/function\s+finishTradingSession\(/.test(app) || !/function\s+renderTradingSession\(/.test(app) || !/TRADE_SESSION_DURATION_MS\s*=\s*30\*60\*1000/.test(app)) fail('30-minute smart-rotation trading-session workflow is missing');
if (!/previewRotation=!active&&marketHealthy\?collectTradingSessionCandidates\(sessionLimit\):null/.test(app) || !/const displayRows=active\?rows:previewRows/.test(app)) fail('Pre-session shortlist preview is missing');
if (!/trading-session-core\.js/.test(buildWeb) || !/trading-session-core\.js/.test(await read('web/sw.js'))) fail('Trading-session core is not included in web build/cache');
if (!/nobitex-v7940-shell-v1/.test(await read('web/sw.js')) || /nobitex-v7939-shell-v1/.test(await read('web/sw.js'))) fail('Service worker cache version was not bumped for v7.9.40');
if (!/const WS_CHANNEL_BUDGET=440,WS_BASE_CANDLE_SYMBOLS=130,WS_CANDIDATE_SYMBOLS=55/.test(app) || !/function\s+ingestLiveCandle\(/.test(app) || !/publishOpportunity\(c,rec,true\)/.test(app)) fail('Priority WebSocket coverage and live quote/candle recalculation are missing');
if (!/function\s+candleGridOffset\(/.test(app) || !/function\s+candleSeriesNeedsRefresh\(/.test(app) || !/newlyClosedBarPending\s*=\s*candleSeriesNeedsRefresh/.test(app) || !/return candleSeriesNeedsRefresh\(a\.candles,k,now,lastFetchAt\)/.test(app)) fail('Candle-close-aware refresh scheduling is missing');
if (!/currentItems=items\.filter\(x=>String\(x\.row\?\.appVersion\|\|''\)\.startsWith\('7\.9\.'\)/.test(app)) fail('Diagnostics dashboard must include the current 7.9.x schema');
if (!/aggregate4hFrom1h\(hourly,anchor4h=null\)/.test(app) || !/const phase=Number\.isFinite\(first4\)/.test(app)) fail('4H aggregation must preserve an established 4H phase or infer the Nobitex sub-hour phase');
if (!/value=\"surveillance\"/.test(await read('web/index.html')) || !/value=\"surveillance\"/.test(await read('web/mobile-index.html')) || !/sf==='surveillance'/.test(app)) fail('Separate surveillance-only main-table filter is missing');
const sessionCore = await read('web/trading-session-core.js');
if (!/classifyOpportunityBuckets/.test(sessionCore) || !/selectCandidatesDetailed/.test(sessionCore) || !/surveillanceEligible !== true/.test(sessionCore) || /executionEligible !== true/.test(sessionCore) || !/executionEligibleCount/.test(sessionCore) || !/Math\.floor\(max \* 0\.7\)/.test(sessionCore) || !/strong/.test(sessionCore) || !/summarizeResults/.test(sessionCore)) fail('Surveillance-only session selection, separate execution authorization, smart rotation or session diagnostics are missing');
if (!/Math\.min\(15,Number\(\$\('tradeSessionLimit'\)/.test(app)) fail('Session capacity must be capped at 15');

checkNode('scripts/test-market-coverage.mjs');
const htmlFiles = ['web/index.html', 'web/mobile-index.html'];
const requiredIds = [
  'tableBody', 'tableContainer', 'loadingState', 'detailModal', 'modalTitle', 'modalSub', 'coinDetailHeading', 'tfDetailHost',
  'decisionReport', 'modalGrid', 'riskGrid', 'fibGrid', 'monitorCandidatesPanel',
  'monitorCandidatesDetails', 'monitorCandidateList', 'monitorRawCount',
  'monitorQualifiedCount', 'monitorActiveCount', 'monitorTriggerCount', 'opportunityBlockedSummary', 'opportunityBlockedList', 'watchlistBody', 'watchManualSymbol',
  'watchManualAddBtn', 'watchAddFilteredBtn', 'runBacktestBtn', 'indicatorParityBtn',
  'portfolioBacktestBtn', 'portfolioBacktestResults', 'tradingSessionPanel', 'tradeSessionLimit', 'tradeSessionStartBtn', 'tradeSessionEndBtn', 'tradeSessionScan', 'tradeSessionRemaining', 'tradeSessionCandidates', 'tradeSessionConfirmed', 'tradeSessionProgressBar', 'tradeSessionMessage', 'tradeSessionAuthorizationStatus', 'tradeSessionOpenSettingsBtn', 'opAuthorizedWaitCount', 'opNearConfirmCount', 'tradeSessionCandidateList', 'tradeSessionReportDetails', 'tradeSessionReport', 'opportunityStrategyFilter', 'opStrategySummary', 'opSurveillanceCount', 'opportunityReadyList', 'opportunityWaitList', 'opportunityBlockedList', 'opAuthorizedWaitCount', 'opNearConfirmCount', 'nearEntryOpportunityList', 'nearEntryOpportunityCount', 'formingOpportunityList', 'formingOpportunityCount', 'opTodayCount'
];
for (const file of htmlFiles) {
  const html = await read(file);
  const csp = html.match(/<meta\b(?=[^>]*http-equiv=["']Content-Security-Policy["'])(?=[^>]*content="([^"]+)")[^>]*>/i)?.[1] || '';
  if (!csp.includes("script-src 'self'") || !csp.includes("object-src 'none'") || !csp.includes('https://apiv2.nobitex.ir') || !csp.includes('wss://ws.nobitex.ir') || csp.includes('connect-src \'self\' https: wss:')) fail(`${file}: CSP must restrict network connections to required origins`);
  if (csp.includes('fonts.googleapis.com') || csp.includes('fonts.gstatic.com')) fail(`${file}: unused remote Google Fonts should not be allowlisted`);
  if (/<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/i.test(html)) fail(`${file}: inline script block found, incompatible with the configured CSP`);
  if (/\son[a-z]+\s*=\s*["']/i.test(html)) fail(`${file}: inline event handler found, incompatible with the configured CSP`);
  for (const id of requiredIds) {
    const count = [...html.matchAll(new RegExp(`\\bid=["']${id}["']`, 'g'))].length;
    if (count !== 1) fail(`${file}: expected exactly one #${id}, found ${count}`);
  }
  const details = html.match(/<details\b([^>]*)id=["']monitorCandidatesDetails["']([^>]*)>([\s\S]*?)<\/details>/i);
  if (!details || /\bopen(?:\s|=|$)/i.test(details[1] + details[2])) fail(`${file}: monitor panel must be collapsed by default`);
  const summary = details[3].match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i)?.[1] || '';
  for (const id of ['monitorRawCount', 'monitorQualifiedCount', 'monitorActiveCount', 'monitorTriggerCount']) if (!summary.includes(`id="${id}"`)) fail(`${file}: ${id} must remain visible while collapsed`);
  const mainTable = html.match(/<div\s+id=["']tableContainer["'][\s\S]*?<table>[\s\S]*?<thead>[\s\S]*?<tr>([\s\S]*?)<\/tr>/i)?.[1] || '';
  const mainColumns = [...mainTable.matchAll(/<th\b/g)].length;
  if (mainColumns !== 20) fail(`${file}: expected 20 market table headers, found ${mainColumns}`);
  const watchTable = html.match(/<(?:section|details)\s+id=["']watchlistPanel["'][\s\S]*?<table>[\s\S]*?<thead>[\s\S]*?<tr>([\s\S]*?)<\/tr>/i)?.[1] || '';
  if ([...watchTable.matchAll(/<th\b/g)].length !== 10) fail(`${file}: expected 10 watchlist columns`);
  if (!/id=["']tableBody["'][^>]*>[\s\S]*?colspan=["']20["']/.test(html)) fail(`${file}: market table does not have a 20-column neutral placeholder`);
  if (/DEXE \/ USDT|0\.332٪|1\.2865|CHIPUSDT/.test(html)) fail(`${file}: stale baked-in demo market values remain in the HTML`);
  if (/62\/150|request 60s: 40|2026-11-19 23:06:15|2026\/11\/19/.test(html)) fail(`${file}: stale baked-in market status or request counters remain in the HTML`);
  const selectedSignalOptions = [...(html.match(/<select id="signalFilter">([\s\S]*?)<\/select>/i)?.[1] || '').matchAll(/<option[^>]*selected(?:=|\s|>)/gi)];
  if (selectedSignalOptions.length !== 1) fail(`${file}: signal filter must have exactly one initial selected option`);
  if (!/<optgroup label="نمایش کلی">/.test(html) || !/<optgroup label="ورود و تأیید نهایی">/.test(html) || !/<optgroup label="پایش نامزدها؛ بدون مجوز خرید">/.test(html)) fail(`${file}: grouped signal-filter categories are missing`);
  if (/نسخه ۷\.۴|v7\.5\.[0-9]|v7\.6\.[0-9]|v7\.7\.[0-9]|v7\.8\.[0-9]/.test(html) || !/نوبیتکس v7\.9\.40/.test(html)) fail(`${file}: stale visible version or missing v7.9.40 title`);
  for (const id of ['opTodayList','entryDelivery','filterHint']) if(!html.includes(`id="${id}"`)) fail(`${file}: missing ${id}`);
  const durationOptions=html.match(/<select id="tradeSessionMinutes">([\s\S]*?)<\/select>/)?.[1]||'';
  const capacityOptions=html.match(/<select id="tradeSessionLimit">([\s\S]*?)<\/select>/)?.[1]||'';
  if (!/value="30" selected/.test(durationOptions) || (durationOptions.match(/\bselected\b/g)||[]).length!==1 || !/value="12" selected/.test(capacityOptions) || !/value="15"/.test(capacityOptions) || [...durationOptions.matchAll(/value="(\d+)"/g)].map(x=>x[1]).join(',')!=='15,30,45,60') fail(`${file}: check session capacity and duration controls`);
  for(const key of ['technical','ready','await','surveillance'])if(!html.includes(`data-quick-signal="${key}"`)||!html.includes(`value="${key}"`))fail(`${file}: missing signal filter ${key}`);
  console.log(`${file}: CSP, external scripts, unique DOM IDs, collapsed monitor, portfolio backtest panel and table structure verified`);
}
if (!/value=\"legacy\"/.test((await read('web/index.html')))||!/value=\"legacy\"/.test((await read('web/mobile-index.html')))) fail('Legacy discovery strategy filter is missing from one layout');
if (!/value=\"near\"/.test((await read('web/index.html')))||!/value=\"near\"/.test((await read('web/mobile-index.html')))||!/value=\"mtfAwait\"/.test((await read('web/index.html')))||!/value=\"mtfReady\"/.test((await read('web/mobile-index.html')))) fail('Near-confirmation and legacy MTF signal filters are missing');
if (!/classifySignalFilter/.test(sessionCore)||!/signalFilterBucket/.test(app)||!/collectAwaitFilterCandidates/.test(app)||!/executionEligible!==true/.test(app)) fail('Strict entry-wait filter is not tied to execution authorization');
if (!/signalFilterBucket/.test(app)||!/near-watch-only/.test(app)||!/await-trigger/.test(app)) fail('Diagnostic signal-bucket classification is missing');
if (!/const due=monitorCandidates\.filter/.test(app) || !/rank32\(due,now\)/.test(app) || !/tradeabilityScore/.test(app)) fail('Fair surveillance queue or Tradeability Score is missing');
if (!/function\s+reconcileTriggerMonitoring\(/.test(app) || !/queueState:'ineligible'/.test(app) || !/triggerMonitorQueueState/.test(app)) fail('Monitor lifecycle reconciliation and explicit queue states are missing');
if (!/function\s+monitorQueueScore\(/.test(app) || !/function\s+compareMonitorQueueCandidates\(/.test(app) || !/a\.order-b\.order\|\|compareMonitorQueueCandidates\(a,b\)/.test(app)) fail('Tradeability-aware fair queue ranking is missing');
if (/triggerMonitorActive=record\?\.triggerMonitoring\?\.active===true;/.test(app)) fail('Diagnostics must not count a blocked symbol as actively monitored');
console.log('v7.9.40 release checks passed: full active-USDT universe, rotating scan tiers, prioritized live candle coverage, observation/entry separation, strict execution gates, risk snapshots, backtest, watchlist, session workflow, native bridge and UI.');
