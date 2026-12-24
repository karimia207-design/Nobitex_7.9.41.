import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(root, file), 'utf8');
const fail = (message) => { throw new Error(message); };

function detailsBlock(html, id) {
  const start = html.search(new RegExp(`<details\\b[^>]*id="${id}"[^>]*>`, 'i'));
  if (start < 0) return null;
  const tagPattern = /<\/?details\b[^>]*>/gi;
  tagPattern.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tagPattern.exec(html))) {
    if (/^<\//.test(match[0])) depth--;
    else depth++;
    if (depth === 0) return html.slice(start, tagPattern.lastIndex);
  }
  return null;
}

const groups = {
  homeGroupOpportunities: ['tradingSessionPanel', 'entryOpportunityPanel', 'monitorCandidatesPanel'],
  homeGroupWatchlist: ['watchlistPanel'],
  homeGroupMarket: ['signalFilter', 'analysisStatus', 'tableContainer'],
  homeGroupTools: ['connectionGuide', 'nbxApiPanel', 'portfolioBacktestResults']
};

for (const file of ['web/index.html', 'web/mobile-index.html']) {
  const html = await read(file);
  if (!/\.diagnostics-report table thead\s*\{display:table-header-group/.test(html) ||
      !/\.diagnostics-report table tbody\s*\{display:table-row-group/.test(html) ||
      !/\.diagnostics-report table :is\(th,td\)\s*\{display:table-cell!important/.test(html)) {
    fail(`${file}: the mobile market layout must not hide diagnostic headings or filter names`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length) fail(`${file}: duplicated IDs: ${[...new Set(duplicates)].join(', ')}`);

  for (const [group, members] of Object.entries(groups)) {
    const block = detailsBlock(html, group);
    if (!block) fail(`${file}: missing category ${group}`);
    const openTag = block.match(/^<details\b[^>]*>/i)?.[0] || '';
    if (/\sopen(?:\s|=|>)/i.test(openTag)) fail(`${file}: ${group} must be collapsed on first load`);
    for (const member of members) {
      if (!block.includes(`id="${member}"`)) fail(`${file}: ${member} is not inside ${group}`);
    }
  }

  for (const id of ['refreshBtn','pauseBtn','countBadge','analysisBadge','backgroundMonitorBtn','eventsBtn','proxyBtn','notifBtn','testSoundBtn','diagBar','detailModal','modalChart']) {
    if (ids.filter((value) => value === id).length !== 1) fail(`${file}: existing control ${id} was lost or duplicated`);
  }
  if (!html.includes('id="headerAdvancedTools"') || !html.includes('تنظیمات و اعلان‌ها')) fail(`${file}: advanced header tools disclosure missing`);
  if (html.includes('id="mobMore"')) fail(`${file}: legacy mobile more button was not removed`);
  if (!html.includes('class="home-category-grid"') || !html.includes('@media(max-width:760px)')) fail(`${file}: responsive category grid is missing`);
  if (!html.includes('نوبیتکس v7.9.40')) fail(`${file}: release title is not v7.9.40`);
  console.log(`${file}: 4 collapsed categories, key DOM IDs, header tools and responsive layout passed`);
}
console.log('Home category UI regression tests passed.');
