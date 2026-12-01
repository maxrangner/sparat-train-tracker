// A tap on a train shown inside a "N trains" group opens the group's list, not the train (2026-11-18, Max: "Should
// only show the menu for choosing all n number of trains"); a train with its own label still opens its card.
// Far out (the map's grouped labels) and close in (the page's bubbles), on the rush-hour replay. Also: close in no
// bubble lies over a station's name (Max's pick B, 2026-11-19).
// node tools/group-check.mjs (with npm run dev; PAGE= for another port).
import { launch, address, sleep, PHONE, CARD_HOUR, RUSH_HOUR } from './lib/browser.mjs';

const fails = [], notes = [];
const expect = (ok, what) => { (ok ? notes : fails).push(what); };
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.setViewport(PHONE);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(address({ replay: CARD_HOUR, lang: 'en', view: '7/59.3/17.9' }), { waitUntil: 'domcontentloaded' });
  for (let t0 = Date.now(); Date.now() - t0 < 40000; await sleep(400)) {
    if (await page.evaluate(() => (window.__trains?.count ?? 0) > 0 && Boolean(window.__map?.loaded())).catch(() => false)) break;
  }
  await sleep(3000);
  // (the pickers' and the train's pages closed, one step back each, as their × did)
  const shut = () => page.evaluate(() => {
    for (let i = 0; i < 12 && /^(pick|train):/.test(window.__stack.top() ?? ''); i++) window.__stack.back();
    for (const id of ['picker', 'panel']) document.getElementById(id).hidden = true;
  });
  const state = () => page.evaluate(() => ({ picker: !document.getElementById('picker').hidden, rows: document.querySelectorAll('#picker [data-i]').length,
    card: !document.getElementById('panel').hidden && document.querySelector('#panel .panel-head strong')?.textContent }));

  // ---- Far out: a grouped label's trains ----
  const far = await page.evaluate(async () => {
    const m = window.__map, g = m.queryRenderedFeatures({ layers: ['train-labels'] }).find(f => f.properties.cluster_id !== undefined && f.properties.point_count >= 2);
    if (!g) return null;
    const leaves = await m.getSource('train-groups').getClusterLeaves(g.properties.cluster_id, 200, 0);
    const ids = new Set(leaves.map(l => l.properties.id));
    const dot = m.queryRenderedFeatures({ layers: ['train-dots'] }).find(f => ids.has(f.properties.id));
    if (!dot) return { count: leaves.length, none: true };
    const q = m.project(dot.geometry.coordinates);
    m.fire('click', { point: q, lngLat: m.unproject(q), originalEvent: new MouseEvent('click') });
    return { count: leaves.length, id: dot.properties.id };
  });
  if (!far || far.none) notes.push(`far out: no grouped train to tap (${far ? 'its dots not drawn' : 'no group on screen'}): not checked`);
  else {
    await sleep(1500);
    const s = await state();
    expect(s.picker && s.rows === far.count && !s.card, `far out: a tap on a train in a "${far.count} trains" group lists ${s.rows} (card ${s.card || 'not opened'})`);
    await shut(); await sleep(500);
  }
  // A train with its own label far out still opens.
  const lone = await page.evaluate(() => {
    const m = window.__map, own = new Set(m.queryRenderedFeatures({ layers: ['train-labels'] }).filter(f => f.properties.id).map(f => f.properties.id));
    // With no other train within 24 px (the nearest dot wins a tap, rightly).
    // Nor under another train's label (a label wins a tap, as before).
    const clear = f => { const q = m.project(f.geometry.coordinates);
      return m.queryRenderedFeatures([[q.x - 24, q.y - 24], [q.x + 24, q.y + 24]], { layers: ['train-dots'] }).length === 1
        && !m.queryRenderedFeatures([[q.x - 4, q.y - 4], [q.x + 4, q.y + 4]], { layers: ['train-labels'] }).some(l => l.properties.id !== f.properties.id); };
    const dot = m.queryRenderedFeatures({ layers: ['train-dots'] }).find(f => own.has(f.properties.id) && clear(f));
    if (!dot) return null;
    const q = m.project(dot.geometry.coordinates);
    m.fire('click', { point: q, lngLat: m.unproject(q), originalEvent: new MouseEvent('click') });
    return String(window.__trains.get(dot.properties.id).number);
  });
  if (lone) {
    await sleep(2000);
    const s = await state();
    expect(s.card && String(s.card).startsWith(lone) && !s.picker, `far out: a train on its own (${lone}) opens its card ("${s.card}")`);
    await shut(); await sleep(800);
  } else notes.push('far out: no train on its own to tap: not checked');

  // ---- Close in: the page's "N trains" bubbles ----
  // (every "N trains" bubble on screen tried, at three zooms: since 2026-11-28 groups close in are fewer, only trains
  // whose bubbles can't each find room)
  let near = null;
  for (const z of [12.5, 12, 11.5]) {
  await page.evaluate((z) => window.__map.jumpTo({ center: [18.06, 59.33], zoom: z }), z);
  await sleep(3500);
  near = await page.evaluate(() => {
   let seen = 0;
   for (const b of document.querySelectorAll('.near-label.group')) {
    seen++;
    const n = parseInt(b.textContent, 10), r = b.getBoundingClientRect(), box = window.__map.getContainer().getBoundingClientRect();
    // The group's trains are next to its bubble: 16 px above it (src/map.js LABEL_DY), below it when it is above them
    // ('up'), 22 px to its left or right when it is beside them (SIDE_DX): the nearest dot there.
    const c = b.classList, mx = (r.left + r.right) / 2, my = (r.top + r.bottom) / 2;
    const x = (c.contains('right') ? r.left - 22 : c.contains('left') ? r.right + 22 : mx) - box.left;
    const y = (c.contains('up') ? r.bottom + 16 : c.contains('right') || c.contains('left') ? my : r.top - 16) - box.top;
    // (the nearest dot there that has no bubble of its own: since 2026-11-28 a train with room keeps its own bubble
    // right beside a group, and a tap on it rightly opens its card; the round's check, 2549 by Stockholm C)
    const own = new Set([...document.querySelectorAll('.near-label:not(.group):not(.hover) b')].map(e => e.textContent.trim()));
    const m = window.__map, dot = m.queryRenderedFeatures([[x - 30, y - 30], [x + 30, y + 30]], { layers: ['train-dots'] })
      .filter(f => !own.has(String(window.__trains.get(f.properties.id)?.number ?? '')))
      .map(f => ({ f, d: Math.hypot(m.project(f.geometry.coordinates).x - x, m.project(f.geometry.coordinates).y - y) }))
      .sort((a, b) => a.d - b.d)[0]?.f;
    if (!dot) continue;
    const q = m.project(dot.geometry.coordinates);
    m.fire('click', { point: q, lngLat: m.unproject(q), originalEvent: new MouseEvent('click') });
    return { n };
   }
   return seen ? { n: seen, none: true } : null;
  });
  if (near && !near.none) break;
  }
  if (!near || near.none) notes.push(`close in: no "N trains" bubble with a dot to tap at Stockholm C (zoom 12.5, 12, 11.5): not checked`);
  else {
    await sleep(1500);
    const s = await state();
    expect(s.picker && s.rows === near.n && !s.card, `close in: a tap on a train under a "${near.n} trains" bubble lists ${s.rows} (card ${s.card || 'not opened'})`);
  }
  expect(!errors.length, `page errors: ${errors.slice(0, 3).join(' | ') || 'none'}`);

  // ---- Close in: no bubble over a station's name (Max's pick B, 2026-11-19) ----
  // In the morning rush at 07:01 a "2 trains" bubble at Stockholm C lay under the name "Stockholm C" (before:
  // 40 looks of 40): now the bubble moves beside its train. Watched for 10 s.
  const rush = await browser.newPage();
  await rush.setViewport(PHONE);
  const rushErrors = [];
  rush.on('pageerror', e => rushErrors.push(e.message));
  await rush.goto(address({ replay: RUSH_HOUR, lang: 'en', theme: 'light', view: '14/59.3308/18.0585' }), { waitUntil: 'domcontentloaded' });
  for (let t0 = Date.now(); Date.now() - t0 < 40000; await sleep(400)) {
    if (await rush.evaluate(() => (window.__trains?.count ?? 0) > 0 && Boolean(window.__map?.getLayer('trains-3d'))).catch(() => false)) break;
  }
  await sleep(2000);
  // (and no bubble on another: Max, 2026-11-28, UI review picture 2, "3900 7919 2 tåg" on top of each other; trains
  // 40-100 px apart each had a bubble that avoided the names but not the other bubbles)
  let looks = 0, over = 0, beside = 0, onEach = 0, pairs = 0;
  for (let i = 0; i < 20; i++, await sleep(500)) {
    const r = await rush.evaluate(() => {
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const names = [...document.querySelectorAll('.station-name')].map(n => n.getBoundingClientRect());
      const bubbles = [...document.querySelectorAll('.near-label:not(.out):not(.gliding)')].filter(b => !b.classList.contains('hover'));
      const boxes = bubbles.map(b => b.getBoundingClientRect()).filter(b => b.width > 0);
      let on = 0, n = 0;
      for (let a = 0; a < boxes.length; a++) for (let c = a + 1; c < boxes.length; c++) { n++; if (hit(boxes[a], boxes[c])) on++; }
      return { list: bubbles.map(b => ({ over: names.some(n => hit(b.getBoundingClientRect(), n)), beside: b.classList.contains('right') || b.classList.contains('left') })), on, n };
    });
    for (const b of r.list) { looks++; over += b.over; beside += b.beside; }
    onEach += r.on; pairs += r.n;
  }
  expect(looks > 0 && over === 0, `close in at Stockholm C (rush 07:01): bubbles over a station's name ${over} of ${looks} looks (${beside} beside their trains)`);
  // (the overlaps come and go as the trains move: 32 views of the rush, Stockholm, Malmö, Göteborg and Uppsala at four
  // zooms, three looks each; before the fix a scan found them at zoom 13.2 by Stockholm C)
  const views = [];
  for (const [lat, lon] of [[59.3308, 18.0585], [59.32, 18.06], [59.345, 18.04], [59.37, 18.01], [59.30, 18.05], [55.609, 13.0], [57.709, 11.973], [59.858, 17.646]])
    for (const z of [12.6, 13.2, 13.8, 14.4]) views.push([z, lat, lon]);
  for (const [z, lat, lon] of views) {
   await rush.evaluate((v) => window.__map.jumpTo({ zoom: v[0], center: [v[2], v[1]] }), [z, lat, lon]);
   await sleep(400);
   for (let i = 0; i < 3; i++, await sleep(400)) {
    const r = await rush.evaluate(() => {
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const boxes = [...document.querySelectorAll('.near-label:not(.out):not(.gliding)')].filter(b => !b.classList.contains('hover')).map(b => b.getBoundingClientRect()).filter(b => b.width > 0);
      let on = 0, n = 0;
      for (let a = 0; a < boxes.length; a++) for (let c = a + 1; c < boxes.length; c++) { n++; if (hit(boxes[a], boxes[c])) on++; }
      return { on, n };
    });
    onEach += r.on; pairs += r.n;
   }
  }
  expect(onEach === 0, `close in (rush 07:01, Stockholm C at zoom 14, then 32 views of four cities): bubbles on top of each other ${onEach} of ${pairs} pairs looked at`);
  // (two trains side by side at Stockholm City with room for both bubbles: each its own, no "2 trains"; Max, 2026-11-28:
  // "A lot of times it looks like there is plenty of room to show all labels")
  await rush.evaluate(() => window.__map.jumpTo({ zoom: 15, center: [18.0585, 59.3308] })); await sleep(1500);
  const city = await rush.evaluate(() => { const ls = [...document.querySelectorAll('.near-label:not(.out)')]; return { groups: ls.filter(l => l.classList.contains('group')).length, own: ls.filter(l => !l.classList.contains('group')).length }; });
  expect(city.groups === 0 && city.own >= 2, `close in at Stockholm City (rush 07:01, zoom 15): ${city.own} bubbles of their own, ${city.groups} "N trains" (want 2+ and 0: room for both)`);
  // The open train's label remembers its size (2026-12-01: until then it asked the page for it in every frame, 12 % of
  // the page's work with a train followed close in). Its outline must be as big as the label is after every change of
  // its words (minutes, the company line coming and going with the zoom, another train), and the page asked for its
  // size only a few times while a train is followed.
  {
    // (the moving train nearest Karlberg, the map put on it close in, then a click where it is; a moving train can slip
    // from under a click: three tries)
    const open = async (not) => {
      const id = await rush.evaluate((not) => {
        const C = [18.0345, 59.3405], kx = Math.cos(C[1] * Math.PI / 180);
        const far = t => Math.hypot((t.lon - C[0]) * kx, t.lat - C[1]);
        const x = (window.__last3d ?? []).filter(t => t.id !== not && (t.v ?? 0) > 3 && !t.stale).sort((p, q) => far(p) - far(q))[0];
        if (x) window.__map.jumpTo({ zoom: 14.5, center: [x.lon, x.lat], bearing: 0, pitch: 0 });
        return x?.id ?? null;
      }, not);
      if (!id) return null;
      await sleep(1500);
      for (let tries = 0; tries < 3; tries++) {
        await rush.evaluate((id) => {
          const m = window.__map, x = (window.__last3d ?? []).find(t => t.id === id);
          if (!x) return;
          const p = m.project([x.lon, x.lat]);
          m.fire('click', { point: p, lngLat: m.unproject(p), originalEvent: new MouseEvent('click') });
        }, id);
        await sleep(900);
        if (await rush.evaluate(id => window.__stack.top() === `train:${id}` || (window.__stack.top() ?? '').startsWith('train:'), id)) break;
      }
      for (let t0 = Date.now(); Date.now() - t0 < 5000; await sleep(100)) if (await rush.evaluate(() => { const l = document.querySelector('.sel-label'); return Boolean(l && !l.hidden && l.offsetWidth); })) break;
      await sleep(1800);   // (the camera's glide to it over, the label at rest by it)
      return id;
    };
    const look = () => rush.evaluate(() => {
      const l = document.querySelector('.sel-label');
      if (!l || l.hidden) return null;
      const b = l.querySelector('.sel-bg path').getBBox(), side = ['up', 'right', 'left'].find(s => l.classList.contains(s)) ?? 'down';
      // (the outline is the label's box 1 px out, with a pointer on one side: across that side it is as wide as the box)
      const off = side === 'down' || side === 'up' ? Math.abs(b.width - (l.offsetWidth + 2)) : Math.abs(b.height - (l.offsetHeight + 2));
      return { w: l.offsetWidth, h: l.offsetHeight, off, text: l.textContent };
    });
    const sized = (r, was, what) => expect(Boolean(r) && r.off < 0.6 && (!was || r.text !== was.text),
      `the open train's label ${what}: "${r?.text}" ${r?.w} × ${r?.h} px, its outline ${r ? r.off.toFixed(1) : '?'} px from that (want under 0.6${was ? `, and other words than "${was.text}"` : ''})`);
    const first = await open(null);
    const a = await look();
    sized(a, null, 'as it opens');
    if (a) {
    // (how often the page is asked for the label's size while the train is followed, 2 s)
    const asked = await rush.evaluate(() => new Promise((done) => {
      const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'), l = document.querySelector('.sel-label');
      let n = 0;
      Object.defineProperty(l, 'offsetWidth', { configurable: true, get() { n++; return d.get.call(this); } });
      setTimeout(() => { delete l.offsetWidth; done(n); }, 2000);
    }));
    expect(asked <= 6, `... the page asked for its size ${asked} times in 2 s of following it (want 6 or fewer; every frame until 2026-12-01)`);
    await rush.evaluate((id) => { const L = window.__lateness, get = L.get.bind(L); L.__real = L.get; L.get = k => (k === id ? { ...get(k), minutes: 127 } : get(k)); }, first);
    await sleep(1500);
    const b = await look();
    sized(b, a, 'with other minutes');
    await rush.evaluate(() => { const L = window.__lateness; L.get = L.__real; });
    await rush.evaluate(() => window.__map.easeTo({ zoom: 10.5, duration: 0 })); await sleep(2000);
    const c = await look();
    sized(c, b, 'far out (no company line, the ring round a dot)');
    await rush.evaluate(() => window.__map.easeTo({ zoom: 14.5, duration: 0 })); await sleep(2500);
    const d = await look();
    sized(d, c, 'close in again');
    await rush.evaluate(() => { for (let i = 0; i < 6 && /^train:/.test(window.__stack.top() ?? ''); i++) window.__stack.back(); });
    await sleep(1200);
    await open(first);
    const e = await look();
    sized(e, d, 'on another train');
    }
    await rush.evaluate(() => { for (let i = 0; i < 6 && /^train:/.test(window.__stack.top() ?? ''); i++) window.__stack.back(); });
    await sleep(600);
  }
  // (a label going to another side of its train glides there, never in one jump; Max, 2026-11-29: "Labels pop to their
  // optimal location. Have them move smoothly into place". Zoomed out and in over Stockholm C, the glide 4 times
  // slower (window.__glideSlow) so a busy PC's long frames don't count: at each side change the largest one-frame step
  // of the label's offset from its train; a jump is 40-60 px)
  // (on the evening rush of 17 Nov: there labels at Stockholm C change side as the zoom changes; the morning's don't)
  const eve = await browser.newPage();
  await eve.setViewport(PHONE);
  eve.on('pageerror', e => rushErrors.push(e.message));
  await eve.goto(address({ replay: CARD_HOUR, lang: 'sv', view: '14.2/59.331/18.058' }), { waitUntil: 'domcontentloaded' });
  for (let t0 = Date.now(); Date.now() - t0 < 40000; await sleep(400)) {
    if (await eve.evaluate(() => (window.__trains?.count ?? 0) > 0 && Boolean(window.__map?.getLayer('trains-3d'))).catch(() => false)) break;
  }
  await sleep(3000);
  await eve.evaluate(() => { window.__glideSlow = 4; });
  const glides = await eve.evaluate(() => new Promise((done) => {
    const m = window.__map, t0 = performance.now(), was = new Map(), changes = [];
    const sideOf = el => ['up', 'right', 'left'].find(x => el.classList.contains(x)) ?? 'down';
    const f = () => {
      const now = performance.now();
      m.jumpTo({ zoom: 14.2 - 1.2 * Math.sin((now - t0) / 2200) });
      const c = m.getCanvasContainer().getBoundingClientRect(), trains = window.__last3d ?? [];
      for (const el of document.querySelectorAll('.near-label:not(.group):not(.out)')) {
        const num = el.querySelector('b')?.textContent, tr = trains.find(t => String(window.__trains.get(t.id)?.number ?? '') === num);
        if (!tr) continue;
        const q = m.project([tr.lon, tr.lat]), r = el.getBoundingClientRect();
        const off = { x: r.left + r.width / 2 - c.left - q.x, y: r.top + r.height / 2 - c.top - q.y }, side = sideOf(el), w = was.get(num);
        if (w) {
          const step = Math.hypot(off.x - w.off.x, off.y - w.off.y);
          if (side !== w.side) changes.push({ num, at: now, max: step });
          for (const ch of changes) if (ch.num === num && now - ch.at < 1200) ch.max = Math.max(ch.max, step);
        }
        was.set(num, { off, side });
      }
      if (now - t0 < 14000) requestAnimationFrame(f); else done(changes.map(ch => Math.round(ch.max)));
    };
    requestAnimationFrame(f);
  }));
  await eve.close();
  if (!glides.length) notes.push('labels: no side change while zooming over Stockholm C (the glide not checked)');
  else expect(Math.max(...glides) <= 25, `labels going to another side of their train (zooming over Stockholm C, the glide 4x slower): the largest one-frame steps ${glides.join(', ')} px (want 25 or less: a glide, not a jump)`);
  expect(!rushErrors.length, `page errors (rush):${rushErrors.slice(0, 3).join(' | ') || 'none'}`);
} finally { await browser.close(); }

for (const n of notes) console.log(`  ok   ${n}`);
for (const f of fails) console.log(`  FAIL ${f}`);
console.log(fails.length ? `group-check: ${fails.length} failed` : 'group-check ok: a tap on a grouped train lists the group; a train on its own opens');
process.exit(fails.length ? 1 : 0);
