// Is the view kept out of the address, and not remembered? (Max, 2026-11-18: "Is that possible to hide?" → yes; then
// "It should start with Sweden zoomed out like before": the last place no longer kept.) Opens a #view link: the map
// must open there and the address must lose #view (but keep the rest, here #nothing=1). Then moves the map, reloads
// without a #view: the map must open at the middle of Sweden, not where it was left. A place saved by the older version
// (localStorage "view") is forgotten. Then a fresh browser: the middle of Sweden. The bug mail must still name the view.
// A setting too (TODO 68, 2026-12-05): opened with #theme=dark, Settings opened and Light chosen there, the address
// loses the setting (the rest kept); the browser's back closes Settings and must not bring the setting back into the
// address (it landed on the older history entry, which still had it, and a reload there made the page dark again);
// a reload: light. And the browser's back after a reload (2026-12-04, the sheet's own history entry taken over, not one
// more pushed): Settings open, reload, Settings again: the history no longer, back closes it and stays on the page;
// the same when the setting was taken out of the address on the sheet's own entry (its mark was written over), and
// when a #view was (src/map.js startView, 2026-12-05: a link's address put into the open tab, a page opened, a reload).
// Run (with `npm run dev` going): node tools/view-check.mjs
import puppeteer from 'puppeteer-core';
import { BROWSER_PATH, PAGE } from './lib/browser.mjs';
import { openFromMenu, until } from './lib/screen.mjs';

const sleep = s => new Promise(r => setTimeout(r, s * 1000));
const fails = [], notes = [];
const browser = await puppeteer.launch({ executablePath: BROWSER_PATH, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async (ctx, hash) => {
  const page = await ctx.newPage();
  await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
  page.on('pageerror', e => fails.push(`page error: ${e.message}`));
  await page.goto(`${PAGE}${hash}`, { waitUntil: 'domcontentloaded' });
  await sleep(6);
  return page;
};
const viewIn = async page => {
  const body = new URLSearchParams((await page.evaluate(() => window.__bugMail())).split('?')[1]).get('body') ?? '';
  return /#view=([^\s]+)/.exec(body)?.[1] ?? null;
};
const near = (got, want) => {
  const g = got?.split('/').map(Number), w = want.split('/').map(Number);
  return g && w.every((v, i) => Math.abs(v - (g[i] ?? 0)) < (i === 0 ? 0.05 : 0.01));
};

try {
  const ctx = await browser.createBrowserContext();
  const page = await open(ctx, '#view=11/59.33/18.06/20/40&nothing=1');
  const hash = await page.evaluate(() => location.hash);
  notes.push(`opened #view=11/59.33/18.06/20/40&nothing=1, the address now ends "${hash}"`);
  if (hash.includes('view')) fails.push('the address still shows the view');
  if (hash !== '#nothing=1') fails.push('the rest of the address was not kept');
  const v1 = await viewIn(page);
  notes.push(`the bug mail names #view=${v1}`);
  if (!near(v1, '11/59.33/18.06/20/40')) fails.push(`the map did not open at the link's view (${v1})`);

  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(120, 300, { steps: 8 }); await page.mouse.up();
  await sleep(2);
  const moved = await viewIn(page);
  const hash2 = await page.evaluate(() => location.hash);
  notes.push(`after a drag: view ${moved}, address "${hash2}"`);
  if (hash2.includes('view')) fails.push('a drag put the view in the address');
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await sleep(6);
  const back = await viewIn(page);
  notes.push(`opened again without #view: ${back}`);
  if (!near(back, '4.3/62.5/16.5')) fails.push(`the map did not open at the middle of Sweden (${back}, left at ${moved})`);
  // A place an older version saved: forgotten.
  await page.evaluate(() => localStorage.setItem('view', '11/59.33/18.06'));
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await sleep(6);
  const old = await viewIn(page), kept = await page.evaluate(() => localStorage.getItem('view'));
  notes.push(`with an older version's saved place: opens at ${old}, the saved place now ${kept}`);
  if (!near(old, '4.3/62.5/16.5') || kept !== null) fails.push(`an older saved place was used or kept (${old}, ${kept})`);
  await ctx.close();

  const fresh = await browser.createBrowserContext();
  const p2 = await open(fresh, '');
  const first = await viewIn(p2);
  notes.push(`a fresh browser opens at ${first}`);
  if (!near(first, '4.3/62.5/16.5')) fails.push(`a fresh browser did not open at the middle of Sweden (${first})`);
  await fresh.close();

  // ---- A setting from the address, changed in Settings, and the browser's back ----
  const look = page => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, hash: location.hash, len: history.length, ours: Boolean(history.state?.sparat), top: window.__stack.top() }));
  const goBack = async (page) => { await Promise.race([page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => null), sleep(4)]); await until(page, () => window.__stack?.top() === 'home', 4000); await sleep(0.5); };
  const again = async (page) => { await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(6); };
  const light = async (page) => { await page.click('#settings .seg[data-key="theme"] button[data-v="light"]'); await sleep(0.5); };
  const c3 = await browser.createBrowserContext();
  const p3 = await open(c3, '#theme=dark&nothing=1');
  const s0 = await look(p3);
  if (s0.theme !== 'dark') fails.push(`#theme=dark in the address: the page is ${s0.theme}`);
  await openFromMenu(p3, 'settings');
  await light(p3);
  const s1 = await look(p3);
  notes.push(`opened #theme=dark&nothing=1, Settings, Light: the page is ${s1.theme}, the address ends "${s1.hash}"`);
  if (s1.theme !== 'light' || s1.hash !== '#nothing=1') fails.push(`Light chosen in Settings: the page is ${s1.theme}, the address "${s1.hash}" (light, "#nothing=1" wanted)`);
  if (s1.len !== s0.len + 1 || !s1.ours) fails.push(`with Settings open the history has ${s1.len} entries (${s0.len} + 1 wanted) and the entry is ${s1.ours ? 'the sheet\'s' : 'not marked as the sheet\'s after the setting left its address'}`);
  await goBack(p3);
  const s2 = await look(p3);
  notes.push(`the browser's back: ${s2.top}, the address ends "${s2.hash}"`);
  if (s2.top !== 'home') fails.push(`the browser's back did not close Settings (${s2.top})`);
  if (s2.hash !== '#nothing=1') fails.push(`the browser's back brought the setting back into the address: "${s2.hash}" ("#nothing=1" wanted)`);
  await again(p3);
  const s3 = await look(p3);
  notes.push(`loaded again there: the page is ${s3.theme}, the address ends "${s3.hash}"`);
  if (s3.theme !== 'light') fails.push(`loaded again after the back: the page is ${s3.theme} (light wanted, as chosen)`);
  // the browser's back after a reload with a page open
  await openFromMenu(p3, 'settings');
  const s4 = await look(p3);
  await again(p3);
  await openFromMenu(p3, 'settings');
  const s5 = await look(p3);
  await goBack(p3);
  const s6 = await look(p3);
  notes.push(`Settings open, loaded again, Settings again: the history ${s4.len} then ${s5.len} entries; back: ${s6.top}, still on the page: ${s6.hash === s5.hash && s6.len === s5.len}`);
  if (s5.len !== s4.len || s6.top !== 'home' || s6.len !== s5.len) fails.push(`back after a reload: the history ${s4.len} entries before, ${s5.len} with Settings open again (the same wanted), back gave ${s6.top} (home wanted)`);
  await c3.close();
  // the setting taken out of the address while the sheet's own entry is the current one, then a reload
  const c4 = await browser.createBrowserContext();
  const p4 = await open(c4, '#theme=dark');
  await openFromMenu(p4, 'settings');
  await light(p4);
  const t1 = await look(p4);
  await again(p4);
  await openFromMenu(p4, 'settings');
  const t2 = await look(p4);
  await goBack(p4);
  const t3 = await look(p4);
  notes.push(`#theme=dark, Settings, Light, loaded again, Settings again: the history ${t1.len} then ${t2.len} entries, the page ${t2.theme}; back: ${t3.top}`);
  if (t2.len !== t1.len || t2.theme !== 'light' || t3.top !== 'home') fails.push(`a setting taken out of the address on the sheet's entry, then a reload: the history ${t1.len} then ${t2.len} entries (the same wanted), the page ${t2.theme} (light), back gave ${t3.top} (home)`);
  await c4.close();
  // a #view taken out of the address at the start while the sheet's own entry is the current one (src/map.js
  // startView). The entry gets a #view when a link's address is put into the tab with the page already open (the page
  // stays, the view is read only at a start) and a page of the sheet is then opened: its entry copies the address.
  const c5 = await browser.createBrowserContext();
  const p5 = await open(c5, '#view=11/59.33/18.06&nothing=1');
  await p5.evaluate(() => { location.hash = 'view=12/57.71/11.97&nothing=1'; });
  await sleep(0.5);
  await openFromMenu(p5, 'settings');
  const u1 = await look(p5);
  await again(p5);
  const u2 = await look(p5), v5 = await viewIn(p5);
  await openFromMenu(p5, 'settings');
  const u3 = await look(p5);
  await goBack(p5);
  const u4 = await look(p5);
  notes.push(`a #view link's address put into the open tab, Settings (its entry's address ends "${u1.hash}", the sheet's: ${u1.ours}), loaded again: the map at ${v5}, the address ends "${u2.hash}", the entry still the sheet's: ${u2.ours}; Settings again: the history ${u1.len} then ${u3.len} entries; back: ${u4.top}`);
  if (!u1.ours || !u1.hash.includes('view=')) fails.push(`the step did not put a #view on the sheet's own entry (the address "${u1.hash}", the sheet's: ${u1.ours}): it tests nothing`);
  if (!near(v5, '12/57.71/11.97') || u2.hash !== '#nothing=1') fails.push(`a #view on the sheet's entry, loaded again: the map at ${v5} (12/57.71/11.97 wanted), the address "${u2.hash}" ("#nothing=1" wanted)`);
  if (!u2.ours || u3.len !== u1.len || u4.top !== 'home' || u4.len !== u3.len) fails.push(`a #view taken out of the address on the sheet's entry: the entry is ${u2.ours ? 'still' : 'no longer'} marked as the sheet's, the history ${u1.len} then ${u3.len} entries (the same wanted), back gave ${u4.top} (home)`);
  await c5.close();
} finally { await browser.close(); }

for (const n of notes) console.log(`  ${n}`);
console.log(fails.length ? `FAIL\n  ${fails.join('\n  ')}` : 'OK: the view stays out of the address; the map always starts at the middle of Sweden (or a link\'s #view); a setting changed in Settings stays out of the address after back; back works after a reload, also one that took a setting or a #view out of the sheet\'s own entry');
process.exit(fails.length ? 1 : 0);
