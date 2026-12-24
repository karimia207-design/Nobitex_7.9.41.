# Nobitex Scanner Android Repository · v7.9.40

See [7.9.40 release notes](RELEASE-7940-FA.md) for the Persian build guide, coverage counters and limitations. The default monitoring window is 30 minutes. Liquid near-entry candidates get priority for short-interval data, with alternating oldest-first turns. Priority never authorizes an entry. Live diagnostic counts exclude expired trigger pairs without erasing the historical journal.

Android starts monitoring when the app opens. Hiding it or disabling alerts does not end the session. Use «خروج و توقف پایش» to end it. Reopening starts a new session. Force-stop, reboot, Doze and vendor background policies can interrupt scanning.

`web/pullback.js` passively observes rejected setups. Economic price estimates, readiness ranks, pattern groups and simulated returns cannot issue an alert, authorize entry or place an order. Both JSON reports include `pullback`.

The on-device event journal records the permission timestamp, notification request and outcome independently of live filter counts. Android report exports are staged in chunks and read back for size and SHA-256 verification. Android-only spot limit orders against USDT require a separate native confirmation; the scanner never trades automatically. An uncertain submission blocks another order until manual review. This is a source release, not a tested APK. See [build notes](RELEASE-7940-FA.md).

This release restores only current, complete 1h/4h pairs, updates changed market rows, prioritizes independent symbol lookup, and separates four live filter counts from device history. `web/review.js` evaluates published permissions using subsequent Nobitex candles. Its cost-adjusted model is not an account P&L report. `npm run validate` includes the offline review tests. For the optional desktop/mobile Chromium regression, see `scripts/test-browser-7924.cjs` and the local checks below.

Public Nobitex REST on Android uses the native HTTP bridge for market stats and candle history. Entry confirmation still requires fresh quotes at least six seconds apart. The active count, filtered count and Tehran daily history are distinct. Each installation evaluates its own data; alerts are not mirrored between devices.

The only automatic web and Android alert is «تأیید موقعیت ورود دریافت شد». No early, cancellation or connectivity alerts. The manual «تست اعلان» button sends a separate, symbol-free test without enabling automatic alerts or creating an entry record. Filter diagnostics show session status and retained time ranges in Tehran time; `filters.periods` exports epoch milliseconds and undated counts. An uncertain delivery suppresses retries for that authorization. The mandatory Android foreground-service notice is separate and silent by default. Keep the entry channel and app notifications enabled.

Android monitor recovery: direct WebView replies, bounded plugin waits, overdue network timer handling and lifecycle checks. When market data is healthy and work is pending, five minutes without scanner progress triggers a recovery attempt; the service can rebuild its own scanner but never reloads the active Activity. Diagnostics distinguish completed scan attempts, valid base-frame scans, candle receipt and queue backlog. Within each market tier, missing and more delayed base candles are scanned first. Eligible cached direct 4h history is refreshed incrementally; transfer savings on live traffic have not been measured. Export rebuilds the read-only report from data already in memory. The OS can still suspend or terminate the app. See the release notes for device checks.

Adaptive candle timeout (12–30s), bounded retry priority, per-pair diagnostics and three source observations. CI uploads use SHA-pinned upload-artifact v7.0.2 on Node 24.

Failed Nobitex candle requests can trigger public, chart-only Wallex and OMPFinex history requests for the USDT symbol and time range. No exchange credentials are required. These charts carry a source label, not Nobitex price lines. The feeds never supply entry, price, risk or backtest data. Section 6 uses amber for entry, red for stop and green for target. Diagnostic exports include active frame alerts and a rolling per-page incident history.

Section 6 supports individual, ungrouped USDT prices and a labeled three-price copy. Missing targets disable target and group copy. Confirmed Android and web alerts route to the symbol’s current details, not to an authorization stored in an old notification. This applies to new alerts, not those already posted by older builds.

## v7.9.16
The strict near-entry board rejects missing/conflicting checks and is not authorization. The advisory six-indicator review does not report a valid target when the risk model cannot establish one.
Diagnostics (schema 26), watchlist CSV, entry filters and notifications distinguish the published per-symbol decision from the legacy trend and the technical trigger. Waiting is displayed in-app only. Confirmation requires fresh, distinct quote observations for the same trigger and candle under unchanged policy, at least six seconds apart. Missing targets and net R/R are not zero.
The cost banner opens a separate review of the three current values when unconfirmed. Explicit approval is checked against local storage after saving. Same-origin tabs synchronize status; stale reviews cannot overwrite a detected settings change.
One cost status appears below the header. Technical monitoring and final authorization have separate labels and per-symbol reasons. First-run maximum spread is 0.36%; saved values are preserved. Editing fee, slippage or minimum daily volume requires explicit reconfirmation. Neither account fees nor confirmation are obtained automatically.
The scanner preserves queue progress across market refreshes and resumes on visibility/network changes. Android uses the existing WebView when available. If it is destroyed during an active session, the service can create a local scanner page with public market data only. It cannot access account plugins or submit orders. Background execution remains subject to browser and OS suspension.
Run `python3 start.py` (`py -3 start.py` on Windows) and open `http://127.0.0.1:8765/`. See [release notes](RELEASE-7940-FA.md).

The release repairs short WebSocket histories, separates technical triggers from authorized entries, adds selectable monitoring times and distinguishes an empty backtest from missing data. The Android project and build workflow are included as source, not a compiled APK.

## v7.9.9 — wider market discovery and separate entry authorization

- Removed the fixed 150-symbol ceiling from the active USDT market universe; the scanner rotates over the available active markets in dynamic 50-symbol tiers.
- Added observation-only forming opportunities that do not require a completed risk model and cannot authorize a trade.
- Separated strategy-context diagnostics from universal execution gates. Support proximity is no longer a blanket condition for every strategy; spread, valid data, quote freshness, volume, resistance room, net R/R, Snapshot integrity, confirmed cost assumptions, stop validity and position sizing remain required for entry.
- Prioritized WebSocket subscriptions within a 440-channel budget: up to 130 symbols for 1h/4h candles and 55 candidates for 5m/15m candles and order-book depth. Other symbols are refreshed through the shared REST queue.
- Recompute the opportunity and canonical Snapshot after live quote changes and newly closed WebSocket candles.
- Expanded scan diagnostics for market coverage, data quality, discovery stages, execution blockers, retries, errors and scan timing.

## Important scope limits

The 5m/15m WebSocket stream is not subscribed for every market simultaneously. Order-book depth is limited to prioritized candidates, and the trade tape is subscribed for the opened detail symbol. The full BOS/CHOCH/MSS, Fair Value Gap, Order Block and Premium/Discount modules are not implemented as tested independent engines. Stop placement still uses the current 1h/4h ATR and recent-candle model; it has not been replaced by a 5m/15m structure model without a dedicated backtest. Live Nobitex connectivity, out-of-sample backtests and a physical Android installation were not tested in this build environment.

## Build Android APK

1. Extract the complete ZIP and upload all its contents to the root of a GitHub repository.
2. Keep `.github/workflows/build-android.yml` at this exact path.
3. Open **Actions** → **Build Nobitex Android APK**.
4. Run the workflow (or push to `main` / `master`).
5. After a successful run, download `nobitex-v7.9.40-android-debug-apk` from the workflow Artifacts.

The repository contains source and a GitHub Actions workflow, not a prebuilt APK. The workflow builds a debug APK and does not require signing secrets.

## Local checks

Requires Node.js 22:

```bash
npm test
npm ci
node scripts/test-signal39.mjs
```

For optional offline browser checks, first run `npm run build:web`. Make `playwright-core` available on `NODE_PATH`, set `CHROMIUM_PATH` to Chromium and run each `scripts/test-browser-*.cjs` with Node. They use synthetic data and mocked bridges and are not physical device tests.

`npm run research` regenerates the two historical outputs `reports/adaptive/RESULTS-FA.md` and `reports/adaptive/replays.json.gz` from the included inputs. They are omitted from the 99-file source ZIP. The command also rewrites `web/adaptive-study.json`.

To prepare and build locally after installing dependencies:

```bash
npm ci
npm run android:prepare
cd android
./gradlew assembleDebug
```

## Security and operation

- For balances and browser access use **READ only**. For optional manual spot limit orders on Android use a separate **READ + TRADE** key, never withdrawals. Confirm each real order in the Android dialog. Never repeat an uncertain request without checking the exchange.
- Never commit API keys, private keys, passwords, keystores or signing credentials.
- No automatic buy/sell order submission or withdrawal capability is included.
- Web background operation depends on the tab remaining open and the browser's scheduling policy. Native Android monitoring must be checked on the actual device, including Doze and vendor battery policies.
- Read `SECURITY.md` before publishing the repository.

## Prior capabilities retained

The project retains the Capacitor wrapper, local watchlist, detail charts, per-timeframe analysis, risk settings, local diagnostics, signal filters, backtest tools, smart 15/30/45/60-minute sessions, and existing notification and native bridge components. The execution engine remains a decision-support tool; surveillance and forming states are not buy authorizations.
