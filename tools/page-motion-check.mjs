// How a page comes into the sheet (Max, 2026-11-24: "They slide in AND fade in. Remove the fade on all"; the other two
// ways, 'rise' and 'strip', were Debug → Page change until 2026-11-29, Max: "Remove from debug settings ... page
// change"): on a phone and a computer, a train opened from Home at rest, Störningar (live only) and Statistik opened by
// their chips: nothing in them fades while they come in, the page arrives. Opened from Home (nothing open) the page
// itself holds still and comes with the sheet (Max, 2026-12-01: "when cards are expanding from nothing they should come
// from below, but if they replace an already open one they slide from the right"); over another page (a second train,
// Sparade over Statistik) it moves sideways. Replay CARD_HOUR.
// node tools/page-motion-check.mjs (with npm run dev; PAGE= for another port).
import { launch, sleep, CARD_HOUR } from './lib/browser.mjs';
import * as S from './lib/screen.mjs';
const browser = await launch();
const fails = [];
const ok = (c, w) => { console.log(c ? 'ok  ' : 'FAIL', w); if (!c) fails.push(w); };
for (const motion of ['side']) {
  for (const pc of [false, true]) {
    const page = await S.waitForMap(browser, { replay: CARD_HOUR, theme: 'dark', lang: 'sv', ...(pc ? { size: { width: 1280, height: 800 } } : {}) });
    await sleep(2500);
    // (from Home at rest: Home has no other height since the start chips, 2026-11-25; at half until then)
    await S.toRest(page);
    await sleep(800);
    const [id, id2] = await page.evaluate(() => window.__trains.reports().map(r => r.id).slice(3, 5));
    // (and Statistik by its chip: a root page coming over Home, as Störningar's list, which the replay has not; then a
    // second train over the first, Sparade over Statistik: replacing an open one)
    for (const what of ['train', 'train2', 'list', 'stats', 'saved']) {
      if (what === 'list' || what === 'stats') { await S.toRest(page); await sleep(1200); }
      if (what === 'train2' || what === 'saved') await sleep(1200);
      const r = await page.evaluate(async (what, id, id2) => {
        const fades = new Set(), axes = new Set(); let on = true;
        // (elements that are see-through by design, always: not a fade)
        const always = new Set(['st-sub', 'st-mini']);
        const look = () => {
          if (!on) return;
          for (const pg of document.querySelectorAll('#sheet .sh-pages > .pg')) {
            const m = new DOMMatrixReadOnly(getComputedStyle(pg).transform);
            if (Math.abs(m.m41) > 1) axes.add('x'); if (Math.abs(m.m42) > 1) axes.add('y');
            for (const e of [pg, ...pg.querySelectorAll('*')].slice(0, 400)) {
              // (nor Follow's word growing in as the card's head takes its height: the head's own glide, src/pages/train.js
              // glideHead; a train opened from Home at rest comes up from the bar's height)
              // (nor a standing train's "Varför står vi?", .85 always: src/css/train-card.css .why-t small)
              if (Number(getComputedStyle(e).opacity) < 0.98 && e.getBoundingClientRect().height > 0 && ![...e.classList].some(c => always.has(c)) && !e.closest('.sh-follow.morph') && !e.matches('.why-t small')) fades.add(e.className?.toString().split(' ')[0] || e.tagName);
            }
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        if (what === 'train') window.__stack.open(`train:${id}`, { go: true });
        else if (what === 'train2') window.__stack.open(`train:${id2}`, { go: true });
        else if (what === 'saved') document.querySelector('#sheet .sh-chips [data-chip="saved"]')?.click();
        else document.querySelector(`#chips [data-chip="${what === 'list' ? 'dislist' : 'stats'}"]`)?.click();
        await new Promise(res => setTimeout(res, 900));
        on = false;
        return { fades: [...fades].slice(0, 5), axes: [...axes].join(''), top: window.__stack.top() };
      }, what, id, id2);
      const want = what === 'train2' || what === 'saved' ? 'x' : '';
      const arrived = what === 'train' ? r.top === `train:${id}` : what === 'train2' ? r.top === `train:${id2}` : r.top === ({ list: 'dislist', stats: 'stats', saved: 'saved' })[what];
      if (what === 'list' && r.top === 'home') { console.log(`note ${motion} ${pc ? 'PC' : 'phone'}: no Störningar chip now (live only; not checked)`); continue; }
      ok(arrived && r.axes === want && !r.fades.length, `${motion} ${pc ? 'PC' : 'phone'} ${what}: on ${r.top}, the page moved along ${r.axes || 'nothing'} (want ${want || 'nothing'}), fading: ${r.fades.join(', ') || 'none'}`);
    }
    await page.close();
  }
}
// A train opened over another's compact card: the sheet starts up to the new card's half with its slide, every time
// (Max's phone, 2026-12-01: "sometimes new cars slides in then expands to default, but sometimes it does it in one
// motion": a card as tall as the one before waited for the tick, up to a second; src/stack.js watchReady). Six switches,
// the last two back to cards already on the stack.
{
  const page = await S.waitForMap(browser, { replay: CARD_HOUR, theme: 'dark', lang: 'sv' });
  await sleep(2500);
  await S.toRest(page);
  const ids = await page.evaluate(() => window.__trains.reports().map(r => r.id).slice(5, 10));
  await page.evaluate(id => window.__stack.open(`train:${id}`, { go: true }), ids[0]);
  await sleep(1500);
  const late = [];
  for (const id of [...ids.slice(1), ids[1], ids[2]]) {
    await page.evaluate(() => window.__stack.setLevel(0));
    await sleep(1500);
    const at = await page.evaluate(async (id) => {
      const sheet = document.getElementById('sheet'), y0 = sheet.getBoundingClientRect().top, t0 = performance.now();
      window.__stack.open(`train:${id}`, { fromMap: true });
      return new Promise((res) => {
        const f = () => {
          const t = performance.now() - t0;
          if (sheet.getBoundingClientRect().top < y0 - 4) res(Math.round(t));
          else if (t > 1500) res(null); else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      });
    }, id);
    if (at === null || at > 150) late.push(`${id.split('/')[0]}: ${at === null ? 'never' : `${at} ms`}`);
  }
  ok(!late.length, `a train over a compact card: the sheet rises with the slide every time (late: ${late.join(', ') || 'none'})`);
  await page.close();
}
// Debug → Animation speed (Max, 2026-11-24: "Use current speed as fast, and add a slower at 75%"): a page change and the
// sheet's glide take 4/3 as long with 'calm'
for (const speed of ['fast', 'calm']) {
  const page = await S.waitForMap(browser, { replay: CARD_HOUR, theme: 'dark', lang: 'sv', mspeed: speed });
  await sleep(2000);
  const [id, id2] = await page.evaluate(() => window.__trains.reports().map(r => r.id).slice(3, 5));
  // (a train over another: a page change; from Home a page has none, it comes with the sheet)
  await page.evaluate(id => window.__stack.open(`train:${id}`, { go: true }), id2);
  await sleep(1500);
  const ms = await page.evaluate(async (id) => {
    window.__stack.open(`train:${id}`, { go: true });
    await new Promise(r => requestAnimationFrame(r));
    const a = document.querySelector('#sheet .pg.in-r')?.getAnimations()[0];
    const glide = parseFloat(getComputedStyle(document.getElementById('sheet')).transitionDuration) * 1000;
    return { page: a ? Math.round(a.effect.getTiming().duration) : null, glide: Math.round(glide) };
  }, id);
  const want = speed === 'calm' ? { page: 373, glide: 480 } : { page: 280, glide: 360 };
  ok(Math.abs(ms.page - want.page) <= 3 && Math.abs(ms.glide - want.glide) <= 3, `speed ${speed}: a page change ${ms.page} ms (want ${want.page}), the sheet's glide ${ms.glide} ms (want ${want.glide})`);
  await page.close();
}
await browser.close();
console.log(fails.length ? `page-motion-check: ${fails.length} failed` : 'page-motion-check ok: from Home with the sheet, over a page sideways, nothing fades; Calmer takes 4/3');
process.exit(fails.length ? 1 : 0);
