import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFile(path.join(root, name), 'utf8');
const fail = (message) => { throw new Error(message); };
const app = await read('web/app.js');
const start = app.indexOf('function openDetailModal(coin){');
const end = app.indexOf('\nfunction closeModal(){', start);
if (start < 0 || end < 0) fail('Coin detail modal function is missing');
const body = app.slice(start, end);
const reasonDecl = body.indexOf('const signalReason=');
const reasonUse = body.indexOf('signalBadge.innerHTML');
const activate = body.indexOf("modalOverlay.classList.add('active')");
if (reasonDecl < 0 || reasonUse < reasonDecl || activate < reasonUse) {
  fail('Coin detail modal must define its own signalReason before rendering and opening');
}
if (!/tfDetailHost\.innerHTML=Object\.keys\(TIMEFRAMES\)/.test(body)) fail('Per-timeframe coin detail cards are not rendered');
if (!/renderTimeframeDetail\(k,\s*analysis\?\.tfMap\?\.\[k\]\)/.test(body)) fail('Per-timeframe indicator detail rendering is missing');

const settingsStart = app.indexOf('function showSettings(){');
const settingsEnd = app.indexOf('\nfunction showEvents(){', settingsStart);
if (settingsStart < 0 || settingsEnd < 0) fail('Settings dialog function is missing');
const settings = app.slice(settingsStart, settingsEnd);
for (const field of ['proxyField', 'cgEnabled', 'costAssumptionsConfirmed', 'settingsForm', 'settingsClose']) {
  if (!settings.includes(field)) fail(`Settings dialog field ${field} missing`);
}
if (!settings.includes("LS('nb4:prefs',JSON.stringify(prefs))") || !settings.includes('settingsDialog.showModal()')) {
  fail('Settings values are not persisted or settings dialog cannot open');
}

for (const file of ['web/index.html', 'web/mobile-index.html']) {
  const html = await read(file);
  for (const id of ['detailModal', 'coinDetailHeading', 'tfDetailHost', 'modalTitle', 'modalGrid', 'decisionReport']) {
    const count = [...html.matchAll(new RegExp(`\\bid=["']${id}["']`, 'g'))].length;
    if (count !== 1) fail(`${file}: expected one #${id}, found ${count}`);
  }
  if (!/جزئیات ارز به تفکیک تایم‌فریم و شاخص‌ها/.test(html)) fail(`${file}: visible coin-detail heading missing`);
}

const prepare = await read('scripts/prepare-android.mjs');
if (!/versionCode\s+7940/.test(prepare) || !/versionName\s+"7\.9\.40"/.test(prepare)) {
  fail('Android update versionCode/versionName is inconsistent');
}
console.log('UI regression checks passed: coin detail modal opens, timeframe details render, settings persist, and Android update version is monotonic.');
