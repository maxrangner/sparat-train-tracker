// The cause of a check's failure, once found (2026-12-03, the test review; docs/test-system.md): marks the newest failure
// of that check in data/.check-failures.jsonl (tools/check.mjs writes one line per failure) that has no cause yet.
//   node tools/check-cause.mjs <check> real|test|busy "<what was found, and what was done>"
//   node tools/check-cause.mjs --list        every failure not judged yet, and the last two weeks by cause
// real: the code was wrong. test: the check's own fault (fixed in the check). busy: the PC was busy (the check fixed to
// wait, never just rerun: CLAUDE.md's hard rule).
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';

const LOG = 'data/.check-failures.jsonl';
const rows = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const [name, cause, what] = process.argv.slice(2);
if (name === '--list' || !name) {
  const open = rows.filter(r => !r.cause);
  for (const r of open) console.log(`not judged: ${r.check} (${r.when.slice(0, 16)}, ${r.branch} ${r.commit}): ${r.lines.join(' | ') || '(no FAIL line kept)'}`);
  const recent = rows.filter(r => r.cause && Date.now() - Date.parse(r.when) < 14 * 864e5);
  console.log(`${open.length} not judged; the last two weeks: ${['real', 'test', 'busy'].map(c => `${c} ${recent.filter(r => r.cause === c).length}`).join(', ')}`);
  process.exit(0);
}
if (!['real', 'test', 'busy'].includes(cause) || !what) { console.log('node tools/check-cause.mjs <check> real|test|busy "<what>"'); process.exit(2); }
const i = rows.map(r => !r.cause && r.check === name).lastIndexOf(true);
if (i < 0) { console.log(`no failure of "${name}" waiting for its cause`); process.exit(1); }
rows[i] = { ...rows[i], cause, what, judged: new Date().toISOString() };
writeFileSync(`${LOG}.${process.pid}.tmp`, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
renameSync(`${LOG}.${process.pid}.tmp`, LOG);
console.log(`${name} (${rows[i].when.slice(0, 16)}): ${cause}: ${what}`);
