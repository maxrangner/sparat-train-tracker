// The guard (cost guard 1, docs/cloudflare-move.md; Max, 2026-12-07: "I do NOT want to encounter a bot or attack
// that spamms something so I get an anormous bill"). Cloudflare has no spending cap for R2, so this Worker, run by
// Cloudflare's timer every 5 minutes (no address, nothing else runs it), reads R2's request counts and:
//   - reads (Class B) over READS_HOUR in the last hour, or READS_MONTH this month (UTC) -> shuts the doors: turns on
//     the block rule (ref "sparat-guard") in the zone's custom rules and the rule that shows the page address's
//     paused page (ref "sparat-guard-page" in the URL rules): every other request to the page and data addresses is
//     blocked by Cloudflare before it reaches R2; a person opening the page sees "paused" (cached, no R2 read each);
//   - writes (Class A) over WRITES_HOUR in the last hour -> marks "writes high"; over WRITES_MONTH this month (R2's
//     free million), or heading past it at the month's pace (judge) -> marks "writes past the month's limit" (blocking the addresses doesn't stop writes:
//     they come with a key; the monitor mails both).
// The doors stay shut until `node tools/cloudflare.mjs guard open`. Since 2026-12-08 (the review of the move, Max: all
// picked) opening lifts only that shutting: the month's read limit keeps counting (before, it was off for the rest of
// the month); `guard open --month` gives the month 2 million reads more, written in the row's allow ("YYYY-MM+extra").
// While the row says shut, every run makes sure the block rule is really on (a click in the dashboard or a run of
// apply at the wrong moment could have turned it off).
// When something fails (2026-12-08, the same review; Codex and three reviewers: the guard could be blind for hours
// and look healthy): the hour and the month are asked separately (one refused leaves the other judged), the counts
// are judged and the doors shut even when D1 can't be read, a failed run keeps the last "writes high" marks (it said
// "not high" before, and the monitor mailed a false "OK again"), and the row keeps ok_at, the time of the last run
// that read both counts: /guard (count/worker.mjs) gives it and the error's kind, and the monitor mails when it is
// older than 15 minutes.
// Its state is one row in D1 (table guard), written every run (288 writes a day of D1's free 100,000).
// Bindings (tools/cloudflare.mjs): DB (D1), CF_GUARD_TOKEN (secret: Account Analytics Read, the zone's WAF and
// Transform Rules rights), ACCOUNT_ID, ZONE_ID, and the four limits as text.
// Which operation is which class: R2's pricing page (2026-12-07). A name not on either list is counted as a write
// (the worse case) and kept in the row (unknown), so it can be put on a list; Delete* is free.
const CLASS_A = new Set(['ListBuckets', 'PutBucket', 'ListObjects', 'ListObjectsV2', 'PutObject', 'CopyObject',
  'CompleteMultipartUpload', 'CreateMultipartUpload', 'LifecycleStorageTierTransition', 'ListMultipartUploads', 'UploadPart',
  'UploadPartCopy', 'ListParts', 'PutBucketEncryption', 'PutBucketCors', 'PutBucketLifecycleConfiguration']);
const CLASS_B = new Set(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation',
  'GetBucketCors', 'GetBucketLifecycleConfiguration']);
const API = 'https://api.cloudflare.com/client/v4';
const HOUR = 3600000;
// `guard open --month` adds this many reads to the month's limit (tools/cloudflare.mjs).
export const MONTH_EXTRA = 2000000;
// The rules the guard switches: the block (custom rules) and the page address's paused page (URL rules).
export const DOOR_RULES = [['http_request_firewall_custom', 'sparat-guard'], ['http_request_transform', 'sparat-guard-page']];

export function classify(groups) {
  const out = { reads: 0, writes: 0, free: 0, unknown: {} };
  for (const g of groups ?? []) {
    const a = g.dimensions?.actionType ?? '?', n = Number(g.sum?.requests ?? 0);
    if (CLASS_B.has(a)) out.reads += n;
    else if (CLASS_A.has(a)) out.writes += n;
    else if (/^Delete|^AbortMultipartUpload$/.test(a)) out.free += n;
    else { out.writes += n; out.unknown[a] = (out.unknown[a] ?? 0) + n; }
  }
  return out;
}

// The row's allow: "YYYY-MM+extra" (guard open --month: extra reads this month). An old "YYYY-MM" (before
// 2026-12-08: the month's limit off) gives no extra: the limit holds again.
export function extraFor(allow, monthKey) {
  const m = /^(\d{4}-\d\d)(?:\+(\d+))?$/.exec(String(allow ?? ''));
  return m && m[1] === monthKey ? Number(m[2] ?? 0) : 0;
}

// The month's writes on their pace (2026-12-09, the launch plan's Phase 2; Max: "Yes, build it"): a normal month is
// about 0.97 million writes, so the mark it had, past 900,000, would have come at the end of every month. Now marked
// when the month has passed WRITES_MONTH (R2's free million: a cost being made), or, once 7 days of it have passed (fewer
// days tell too little; a burst is the hour's writesHigh), when its writes so far, at that pace, pass it by the month's
// end. Once marked it stays until the pace is 2 % under (no mail and "OK again" each time it wobbles over the line).
export const PACE_FROM_DAYS = 7, PACE_BACK = 0.98;
// The month's writes at its end, at the pace so far.
export const monthPace = (writes, now) => writes * (nextMonthStart(now) - monthStart(now)) / Math.max(now - monthStart(now), 1);

// What to do, from the counts and the row (pure, for the check): hour and month may each be null (not read this run:
// not judged); now: for the month's pace (left out: the pace not judged). -> { shut, why, writesHigh (null: not known),
// writesMonth (null: not known), writesWhy }
export function judge({ hour, month }, limits, row, monthKey, now = null) {
  const why = [];
  const readsMonth = limits.readsMonth + extraFor(row?.allow, monthKey);
  if (hour && hour.reads > limits.readsHour) why.push(`${hour.reads} reads in the last hour (limit ${limits.readsHour})`);
  if (month && month.reads > readsMonth) why.push(`${month.reads} reads this month (limit ${readsMonth})`);
  const writesHigh = hour ? hour.writes > limits.writesHour : null;
  const past = month ? month.writes > limits.writesMonth : null;
  const pace = month && now !== null && now - monthStart(now) >= PACE_FROM_DAYS * 86400000 ? Math.round(monthPace(month.writes, now)) : null;
  const writesMonth = month ? past || (pace !== null && pace > limits.writesMonth * (row?.writes_month === 1 ? PACE_BACK : 1)) : null;
  const writesWhy = [writesHigh ? `${hour.writes} writes in the last hour (limit ${limits.writesHour})` : '',
    !writesMonth ? '' : past ? `${month.writes} writes this month, past R2's free ${limits.writesMonth}`
      : `${month.writes} writes this month, on pace for ${pace} by its end (R2's free ${limits.writesMonth})`].filter(Boolean).join('; ');
  return { shut: why.length > 0, why: why.join('; '), writesHigh, writesMonth, writesWhy };
}

async function api(env, method, path, body) {
  const res = await fetch(API + path, { method, headers: { Authorization: `Bearer ${env.CF_GUARD_TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) throw new Error(`${method} ${path.replace(/[0-9a-f]{32}/g, '…')}: ${res.status} ${JSON.stringify(j.errors ?? '').slice(0, 300)}`);
  return j;
}

// R2's operations from `from` to now, classified.
async function counts(env, from, now) {
  const query = `query($a: String!, $f: Time!, $n: Time!) { viewer { accounts(filter: {accountTag: $a}) {
    r2OperationsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $f, datetime_leq: $n}) { sum { requests } dimensions { actionType } } } } }`;
  const j = await api(env, 'POST', '/graphql', { query, variables: { a: env.ACCOUNT_ID, f: new Date(from).toISOString(), n: new Date(now).toISOString() } });
  if (j.errors?.length) throw new Error(`graphql: ${JSON.stringify(j.errors).slice(0, 300)}`);
  const acc = j.data?.viewer?.accounts?.[0];
  if (!acc) throw new Error('graphql: no account in the answer');
  return classify(acc.r2OperationsAdaptiveGroups);
}
const monthStart = now => { const s = new Date(now); s.setUTCDate(1); s.setUTCHours(0, 0, 0, 0); return s.getTime(); };
const nextMonthStart = now => { const s = new Date(monthStart(now)); s.setUTCMonth(s.getUTCMonth() + 1); return s.getTime(); };

// One of the guard's rules on or off: the phase's rules read, the guard's rule switched, the whole set put back (only
// when it is not already so). -> true when it was switched. A phase without its rule: an error (run apply).
async function switchRule(env, phase, ref, on) {
  const path = `/zones/${env.ZONE_ID}/rulesets/phases/${phase}/entrypoint`;
  const set = (await api(env, 'GET', path)).result;
  const rule = set.rules?.find(r => r.ref === ref);
  if (!rule) throw new Error(`the rule ${ref} is not in the zone: run node tools/cloudflare.mjs apply`);
  if (rule.enabled === on) return false;
  const rules = set.rules.map(r => ({ id: r.id, ref: r.ref, description: r.description, expression: r.expression, action: r.action,
    ...(r.action_parameters ? { action_parameters: r.action_parameters } : {}), enabled: r.ref === ref ? on : r.enabled }));
  await api(env, 'PUT', path, { rules });
  return true;
}
// The doors: the block first (it is what keeps the bill from growing), then the paused page. -> { changed, pageError }
// (the paused page failing leaves the doors shut: a visitor then sees Cloudflare's block page; the error is told)
export async function setDoors(env, shut) {
  const [[blockPhase, blockRef], [pagePhase, pageRef]] = DOOR_RULES;
  let changed = await switchRule(env, blockPhase, blockRef, shut), pageError = null;
  try { changed = (await switchRule(env, pagePhase, pageRef, shut)) || changed; } catch (e) { pageError = e; }
  return { changed, pageError };
}

// One run. now: for the check.
export async function run(env, now = Date.now()) {
  const monthKey = new Date(now).toISOString().slice(0, 7);
  const errors = [];
  const fail = (what, e) => errors.push(`${what}: ${String(e?.message ?? e).slice(0, 200)}`);
  let row = null, rowRead = true;
  try { row = await env.DB.prepare('SELECT * FROM guard WHERE id = 1').first(); } catch (e) { rowRead = false; fail('state', e); }
  const test = row?.test === 1;
  const limits = test ? { readsHour: -1, readsMonth: -1, writesHour: Infinity, writesMonth: Infinity } : {
    readsHour: Number(env.READS_HOUR), readsMonth: Number(env.READS_MONTH), writesHour: Number(env.WRITES_HOUR), writesMonth: Number(env.WRITES_MONTH) };
  let hour = null, month = null;
  try { hour = await counts(env, now - HOUR, now); } catch (e) { fail('counts', e); }
  try { month = await counts(env, monthStart(now), now); } catch (e) { fail('counts', e); }
  const j = judge({ hour, month }, limits, row, monthKey, now);
  let state = row?.state ?? 'open', why = row?.why ?? '';
  // Over a limit, or the row says shut: the doors shut (and kept shut: switched back on when found off).
  if (j.shut || state === 'shut') {
    try {
      const { pageError } = await setDoors(env, true);
      if (state !== 'shut') { state = 'shut'; why = (test ? 'test: ' : '') + j.why; }
      if (pageError) fail('page', pageError);
    } catch (e) { fail('doors', e); }
  } else if (state === 'open') why = '';   // (open: no reason left; Max's yes, 2026-12-08)
  const writesHigh = j.writesHigh ?? (row?.writes_high === 1);
  const writesMonth = j.writesMonth ?? (row?.writes_month === 1);
  const writesWhy = j.writesHigh === null || j.writesMonth === null ? row?.writes_why ?? '' : j.writesWhy;
  const okAt = hour && month ? now : row?.ok_at ?? null;
  const error = errors.length ? errors.join('; ').slice(0, 300) : null;
  if (!rowRead) return { state, error };   // (D1 can't be read: nor written, most likely; the counts were judged anyway)
  await env.DB.prepare(`INSERT INTO guard (id, state, writes_high, why, at, last, error, test, allow, ok_at, writes_month, writes_why)
      VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)
    ON CONFLICT(id) DO UPDATE SET state = ?1, writes_high = ?2, why = ?3, at = ?4, last = ?5, error = ?6, test = 0, ok_at = ?8,
      writes_month = ?9, writes_why = ?10`)
    .bind(state, writesHigh ? 1 : 0, why, now, JSON.stringify({ hour, month }), error, row?.allow ?? null, okAt, writesMonth ? 1 : 0, writesWhy).run();
  return { state, error };
}

export default {
  async scheduled(event, env) { await run(env); },
};
