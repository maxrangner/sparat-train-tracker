// The link preview's picture (soft launch, 2026-12-03; Max: "Keep. Go all"): what a chat shows under a shared link to
// sparat.rangner.com (og:image, put in by tools/build-public.mjs). 1200 x 630, the live site's map round Stockholm
// with its trains, the page's buttons hidden, the logo and one line on a card. Made again only when the look changes:
//   node tools/og-image.mjs [--site https://sparat.rangner.com/] [--view 9.4/59.32/18.1]   -> public/og.jpg
// (run from PowerShell: the Bash tool's sandbox stops the test browser)
import { launch, sleep } from './lib/browser.mjs';
import { fileURLToPath } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const site = arg('site', 'https://sparat.rangner.com/');
const view = arg('view', '9.4/59.32/18.1');
const out = arg('out', fileURLToPath(new URL('../public/og.jpg', import.meta.url)));
const W = 1200, H = 630;

const b = await launch();
try {
  const p = await b.newPage();
  await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  await p.goto(`${site}#view=${view}&theme=light&lang=sv`, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => window.__started === true || document.querySelector('#splash') === null, { timeout: 60000 }).catch(() => {});
  await sleep(15000);   // the trains' first files, their labels, the tiles
  if (process.argv.includes('--raw')) { await p.screenshot({ path: out }); console.log('raw', out); process.exit(0); }
  await p.evaluate(() => {
    // (the copy's mask gets its own name: the original's sits in the hidden About page, where a mask draws nothing)
    let logo = document.querySelector('#help .about-logo')?.innerHTML ?? '';
    const mask = /<mask id="([^"]+)"/.exec(logo)?.[1];
    if (mask) logo = logo.split(`"${mask}"`).join('"og-logo-mask"').split(`#${mask})`).join('#og-logo-mask)');
    const keep = new Set(['map']);
    for (const el of document.body.children) if (!keep.has(el.id) && el.tagName !== 'SCRIPT') el.style.visibility = 'hidden';
    for (const el of document.querySelectorAll('#map button, #map .maplibregl-control-container')) el.style.visibility = 'hidden';
    const card = document.createElement('div');
    card.innerHTML = `<div class="og-logo">${logo}</div><div class="og-line">Sveriges tåg i realtid</div>`;
    Object.assign(card.style, { position: 'fixed', right: '56px', top: '50%', transform: 'translateY(-50%)', padding: '36px 44px',
      background: 'rgba(255,255,255,.94)', borderRadius: '28px', boxShadow: '0 12px 40px rgba(40,40,80,.18)', zIndex: 99999,
      visibility: 'visible', fontFamily: 'Outfit, system-ui, sans-serif', color: '#2b2f45', textAlign: 'center' });
    document.body.appendChild(card);
    const svg = card.querySelector('svg'); if (svg) { svg.style.width = '300px'; svg.style.height = 'auto'; }
    Object.assign(card.querySelector('.og-line').style, { fontSize: '30px', marginTop: '14px', fontWeight: 500 });
  });
  await sleep(500);
  await p.screenshot({ path: out, type: 'jpeg', quality: 88 });   // (a JPEG: WhatsApp skips pictures over ~300 kB)
  console.log('og image', out);
} finally { await b.close(); }
