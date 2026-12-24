import { mkdir, rm, copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'web');
const out = path.join(root, 'www');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// Android launches the touch-optimized layout as its root screen.
await copyFile(path.join(source, 'mobile-index.html'), path.join(out, 'index.html'));
await copyFile(path.join(source, 'mobile-index.html'), path.join(out, 'mobile-index.html'));
await copyFile(path.join(source, 'index.html'), path.join(out, 'desktop-index.html'));
for (const name of ['VERSION.txt', 'mobile.css', 'vazirmatn-arabic.woff2', 'vazirmatn-latin.woff2', 'Vazirmatn-LICENSE.txt', 'icon.svg', 'manifest.webmanifest', 'sw.js', 'vendor-lightweight-charts.js', 'trading-session-core.js', 'signal39.js', 'review.js', 'adaptive.css', 'adaptive.js', 'adaptive-desk.js', 'adaptive-research.js', 'adaptive-worker.js', 'adaptive-study.json', 'pullback.js', 'app.js', 'pwa-register.js']) {
  await copyFile(path.join(source, name), path.join(out, name));
}

// Same origin and scanner, no Capacitor, wallet, PWA registration or navigation.
const scanner=(await readFile(path.join(out,'index.html'),'utf8'))
  .replace('./native-bridge.js','./scanner-bridge.js')
  .replace(/<script[^>]*src="\.\/(?:adaptive|adaptive-desk|nobitex-account|pwa-register)\.js"><\/script>/g,'')
  .replace('<link rel="stylesheet" href="./adaptive.css"/>','')
  .replace("default-src 'self';", "default-src 'self'; frame-src 'none';")
  .replace(/connect-src [^;]+;/,"connect-src 'self' wss://ws.nobitex.ir;");
if(!scanner.includes('./scanner-bridge.js') || /native-bridge\.js|nobitex-account\.js|pwa-register\.js/.test(scanner))throw Error('Invalid isolated scanner');
await writeFile(path.join(out,'scanner.html'),scanner);
await copyFile(path.join(root,'src','scanner-bridge.js'),path.join(out,'scanner-bridge.js'));

// Keep the displayed PWA name in sync with the shipped application version.
const manifestPath = path.join(out, 'manifest.webmanifest');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const release = (await readFile(path.join(source,'VERSION.txt'),'utf8')).trim();
manifest.short_name = 'نوبیتکس '+release.replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[d]).replaceAll('.', '٫');
await writeFile(manifestPath, JSON.stringify(manifest,null,2)+'\n', 'utf8');

await build({
  entryPoints: [path.join(root, 'src', 'native-bridge.js')],
  outfile: path.join(out, 'native-bridge.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  minify: false,
  sourcemap: false,
  legalComments: 'none'
});

console.log('Web assets for Android prepared in ./www');
