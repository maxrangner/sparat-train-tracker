// The guard (cost guard 1, docs/cloudflare-move.md; Max, 2026-12-07: "I do NOT want to encounter a bot or attack
// that spamms something so I get an anormous bill"). Cloudflare has no spending cap for R2, so this Worker, run by
// Cloudflare's timer every 5 minutes (no address, nothing else runs it), reads R2's request counts and:
//   - reads (Class B) over READS_HOUR in the last hour, or READS_MONTH this month (UTC) -> shuts the doors: turns on
//     the block rule (ref "sparat-guard") in the zone's custom rules: every request to the page and data addresses is
//     blocked by Cloudflare before it reaches R2;
//   - writes (Class A) over WRITES_HOUR in the last hour or WRITES_MONTH this month -> marks "writes high" (blocking
//     the addresses doesn't stop writes: they come with a key; the monitor mails it).
// The doors stay shut until `node tools/cloudflare.mjs guard open` (which also lets this month's reads pass, so the
// month's count doesn't shut them again at once; the hour's limit still holds).
// Its state is one row in D1 (table guard), written every run (288 writes a day of D1's free 100,000).
// Bindings (tools/cloudflare.mjs): DB (D1), CF_GUARD_TOKEN (secret: Account Analytics Read, the zone's WAF rights),
// ACCOUNT_ID, ZONE_ID, and the four limits as text.
// Which operation is which class: R2's pricing page (2026-12-07). A name not on either list is counted as a write
// (the worse case) and kept in the row (unknown), so it can be put on a list; Delete* is free.
const CLASS_A = new Set(['ListBuckets', 'PutBucket', 'ListObjects', 'ListObjectsV2', 'PutObject', 'CopyObject',
  'CompleteMultipartUpload', 'CreateMultipartUpload', 'LifecycleStorageTierTransition', 'ListMultipartUploads', 'UploadPart',
  'UploadPartCopy', 'ListParts', 'PutBucketEncryption', 'PutBucketCors', 'PutBucketLifecycleConfiguration']);
const CLASS_B = new Set(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation',
  'GetBucketCors', 'GetBucketLifecycleConfiguration']);
const API = 'https://api.cloudflare.com/client/v4';
const HOUR = 3600000;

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

// What to do, from the counts and the row (pure, for the check): { shut, why, writesHigh }
export function judge({ hour, month }, limits, row, monthKey) {
  const why = [];
  if (hour.reads > limits.readsHour) why.push(`${hour.reads} reads in the last hour (limit ${limits.readsHour})`);
  if (month.reads > limits.readsMonth && row?.allow !== monthKey) why.push(`${month.reads} reads this month (limit ${limits.readsMonth})`);
  const writesHigh = hour.writes > limits.writesHour || month.writes > limits.writesMonth;
  return { shut: why.length > 0, why: why.join('; '), writesHigh,
    writesWhy: writesHigh ? `${hour.writes} writes in the last hour (limit ${limits.writesHour}), ${month.writes} this month (limit ${limits.writesMonth})` : '' };
}

async function api(env, method, path, body) {
  const res = await fetch(API + path, { method, headers: { Authorization: `Bearer ${env.CF_GUARD_TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) throw new Error(`${method} ${path.replace(/[0-9a-f]{32}/g, '…')}: ${res.status} ${JSON.stringify(j.errors ?? '').slice(0, 300)}`);
  return j;
}

async function counts(env, now) {
  const start = new Date(now); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const query = `query($a: String!, $h: Time!, $m: Time!, $n: Time!) { viewer { accounts(filter: {accountTag: $a}) {
    hour: r2OperationsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $h, datetime_leq: $n}) { sum { requests } dimensions { actionType } }
    month: r2OperationsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $m, datetime_leq: $n}) { sum { requests } dimensions { actionType } } } } }`;
  const j = await api(env, 'POST', '/graphql', { query, variables: { a: env.ACCOUNT_ID, h: new Date(now - HOUR).toISOString(),
    m: start.toISOString(), n: new Date(now).toISOString() } });
  if (j.errors?.length) throw new Error(`graphql: ${JSON.stringify(j.errors).slice(0, 300)}`);
  const acc = j.data?.viewer?.accounts?.[0];
  if (!acc) throw new Error('graphql: no account in the answer');
  return { hour: classify(acc.hour), month: classify(acc.month) };
}

// The block rule on or off: the zone's custom rules read, the guard's rule switched, the whole set put back.
export async function setDoors(env, shut) {
  const path = `/zones/${env.ZONE_ID}/rulesets/phases/http_request_firewall_custom/entrypoint`;
  const set = (await api(env, 'GET', path)).result;
  const rule = set.rules?.find(r => r.ref === 'sparat-guard');
  if (!rule) throw new Error('the block rule (ref sparat-guard) is not in the zone: run node tools/cloudflare.mjs apply');
  if (rule.enabled === shut) return false;
  const rules = set.rules.map(r => ({ id: r.id, ref: r.ref, description: r.description, expression: r.expression, action: r.action,
    ...(r.action_parameters ? { action_parameters: r.action_parameters } : {}), enabled: r.ref === 'sparat-guard' ? shut : r.enabled }));
  await api(env, 'PUT', path, { rules });
  return true;
}

export default {
  async scheduled(event, env) {
    const now = Date.now(), monthKey = new Date(now).toISOString().slice(0, 7);
    const row = await env.DB.prepare('SELECT * FROM guard WHERE id = 1').first();
    const test = row?.test === 1;
    const limits = test ? { readsHour: -1, readsMonth: -1, writesHour: Infinity, writesMonth: Infinity } : {
      readsHour: Number(env.READS_HOUR), readsMonth: Number(env.READS_MONTH), writesHour: Number(env.WRITES_HOUR), writesMonth: Number(env.WRITES_MONTH) };
    let state = row?.state ?? 'open', why = row?.why ?? '', writesHigh = 0, error = null, c = null;
    try {
      c = await counts(env, now);
      const j = judge(c, limits, row, monthKey);
      writesHigh = j.writesHigh ? 1 : 0;
      if (j.shut && state !== 'shut') { await setDoors(env, true); state = 'shut'; why = (test ? 'test: ' : '') + j.why; }
      if (j.writesHigh) why = state === 'shut' ? why : j.writesWhy;
      // Open and writes no longer high: no reason left (Max's yes, 2026-12-08: the morning after the map's upload it
      // still said "22525 writes in the last hour", the tile hour's words).
      else if (state === 'open') why = '';
    } catch (e) { error = String(e.message).slice(0, 300); }
    await env.DB.prepare(`INSERT INTO guard (id, state, writes_high, why, at, last, error, test, allow) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, 0, ?7)
      ON CONFLICT(id) DO UPDATE SET state = ?1, writes_high = ?2, why = ?3, at = ?4, last = ?5, error = ?6, test = 0`)
      .bind(state, writesHigh, why, now, JSON.stringify(c), error, row?.allow ?? null).run();
  },
};
