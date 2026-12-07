// The monitor's self-check (plan to beta step 2, 2026-11-17; Codex's review: "exercise both services"), like the
// fetcher's (fetcher/self-check.mjs): run once as yourself (outside) and once inside the real service (the file
// /etc/sparat/self-check present, then restart), and compare. Exit code 78: all as expected; 79: not.
// Inside, a device at home must be blocked; the fetcher's status, the site's data and the mail server must work.
// (The monitor may reach 127.0.0.1, where its own page is opened, so that is not tried.)
import { connect } from 'node:net';
import { mailCheck } from './mail.mjs';
import { readNewest } from './site-read.mjs';

const blocked = got => got === 'blocked by Linux' || got === 'no answer in 4 s';   // inside: refused or dropped; only believed because it answered outside
function tcp(hostPort) {
  const [host, port] = hostPort.split(/:(?=\d+$)/);
  return new Promise(res => {
    const s = connect({ host, port: Number(port) });
    const done = r => { clearTimeout(t); s.destroy(); res(r); };
    // Linux's fence drops the connection silently (measured on the Linux PC 2026-11-17: no answer, not a refusal).
    const t = setTimeout(() => done('no answer in 4 s'), 4000);
    s.on('connect', () => done('reachable'));
    s.on('error', e => done(e.code === 'EPERM' || e.code === 'EACCES' ? 'blocked by Linux' : e.code ?? e.message));
  });
}

export async function selfCheck(where, cfg, { args, readStatus, dataUrl }) {
  const arg = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
  const inside = where === 'inside', router = arg('--router', '192.168.50.1:80');
  const rows = [];
  const row = (what, got, ok) => { rows.push(ok); console.log(`self-check ${ok ? 'ok  ' : 'FAIL'} ${what}: ${got}`); };
  console.log(`monitor self-check (${inside ? 'inside the service: the device at home must be blocked' : 'outside, as yourself: all must work'})`);
  const r = await tcp(router);
  row(`a device at home (${router})`, inside && blocked(r) ? `blocked (${r})` : r, inside ? blocked(r) : r === 'reachable');
  let st;
  try { const s = await readStatus(); st = `answers (process ${s.pid})`; } catch (e) { st = e.cause?.code ?? e.code ?? e.message; }
  row('the fetcher\'s status', st, st.startsWith('answers'));
  if (dataUrl) {
    // The newest file is read as the monitor reads it each minute (monitor/site-read.mjs; 2026-12-05: until then only
    // the folder's headers were asked for, and anything that answered counted). As before any answer says the site can
    // be reached from here; new: "found" with something that is not the map's data is a FAIL, saying why.
    const r = await readNewest(dataUrl);
    const one = r.status === 'error' ? `no answer (${r.why ?? 'error'})`
      : r.status === 200 ? (r.bad ? `answers "found" (HTTP 200), but the map's data cannot be read: ${r.bad}` : `answers, and the newest file is the map's data (HTTP 200, ${r.age} s old)`)
      : r.status === 404 ? 'answers (HTTP 404: no file from the last 20 s there; fine while the fetcher is not uploading)' : `answers (HTTP ${r.status})`;
    row(`the site (${dataUrl})`, one, r.status !== 'error' && !(r.status === 200 && r.bad));
  } else console.log('self-check      the site: skipped (no MONITOR_DATA_URL readable here)');
  // The outside warning (2026-11-23): its address answers (a call here counts as one of the minute's calls).
  if (cfg.MONITOR_PING_URL) {
    let p;
    try { const r = await fetch(cfg.MONITOR_PING_URL, { signal: AbortSignal.timeout(10000) }); p = r.ok ? `answers (HTTP ${r.status})` : `HTTP ${r.status}`; } catch (e) { p = e.cause?.code ?? e.message; }
    row('the outside warning (MONITOR_PING_URL)', p, p.startsWith('answers'));
  } else console.log('self-check      outside warning: skipped (no MONITOR_PING_URL)');
  if (cfg.MAIL_HOST) {
    let mail;
    try { await mailCheck(cfg); mail = 'logged in (nothing sent)'; } catch (e) { mail = e.code ?? e.message; }
    row(`the mail server (${cfg.MAIL_HOST})`, mail, mail.startsWith('logged in'));
  } else console.log('self-check      mail: skipped (no mail settings readable here)');
  const ok = rows.every(Boolean);
  console.log(`self-check ${ok ? 'done: all as expected' : 'done: NOT as expected, see FAIL above'}`);
  return ok ? 78 : 79;
}
