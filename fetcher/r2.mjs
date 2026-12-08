// Cloudflare R2, through its S3 interface (docs/cloudflare-move.md, 2026-12-07): the fetcher's files, the page and
// the map tiles are kept there instead of on one.com. One client per bucket:
//   createR2(cfg, bucket, { fetch, callMs }) -> { put, head, del, list, deleteMany }
// cfg: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (a key that opens the bucket; the Linux PC's opens only
// sparat-data). Requests are signed with aws4fetch (AWS Signature v4, region "auto", service "s3") and sent to
// https://<account>.r2.cloudflarestorage.com/<bucket>/<key> (path style).
// aws4fetch's own retries are off (retries: 0): it would ask 10 times on a 5xx or 429, hiding line trouble from the
// uploader, which has its own waiting and counting (fetcher/upload.mjs). The tools use withTries below.
// Every failure is an R2Error with a kind:
//   line     no answer in time, the network failed, or 408, 429, 5xx: try again later, nothing is wrong with the request
//   keys     401, 403: the key is wrong, revoked, or doesn't open this bucket for this
//   clock    401, 403 while R2's Date is more than 5 minutes from this computer's clock (or RequestTimeTooSkewed)
//   bucket   404 NoSuchBucket
//   refused  any other 4xx: R2 refuses this request
import { AwsClient } from 'aws4fetch';

export const SITE_BUCKET = 'sparat';
export const DATA_BUCKET = 'sparat-data';
export const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'];

export class R2Error extends Error {
  constructor(message, { status = 0, code = '', kind }) { super(message); this.status = status; this.code = code; this.kind = kind; }
}

// Checks the settings: throws with the setting's name when one is missing or malformed.
export function r2Settings(cfg, who) {
  for (const k of R2_KEYS) if (!cfg[k]) throw new Error(`${who} needs ${k} in the settings file`);
  if (!/^[0-9a-f]{32}$/.test(cfg.R2_ACCOUNT_ID)) throw new Error(`${who}: R2_ACCOUNT_ID is not a Cloudflare account id (32 hex digits)`);
}

const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const keyPath = key => String(key).split('/').map(encodeURIComponent).join('/');
const xmlText = (xml, tag) => [...String(xml).matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))]
  .map(m => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
const kindOf = (status, code) =>
  status === 408 || status === 429 || status >= 500 ? 'line'
    : status === 401 || status === 403 ? 'keys'
      : code === 'NoSuchBucket' ? 'bucket' : 'refused';

export function createR2(cfg, bucket, { fetch = globalThis.fetch, callMs = 30000 } = {}) {
  r2Settings(cfg, 'R2');
  if (!BUCKET.test(bucket)) throw new Error(`R2: "${bucket}" is not a bucket name`);
  const aws = new AwsClient({ accessKeyId: cfg.R2_ACCESS_KEY_ID, secretAccessKey: cfg.R2_SECRET_ACCESS_KEY,
    service: 's3', region: 'auto', retries: 0 });
  const base = `https://${cfg.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}`;

  // One signed request with a time limit (also a promise limit: a fetch that never answers, nor to its signal,
  // still ends). ok: the statuses that are not failures for this call.
  async function call(method, key, { query = '', headers = {}, body, ok = [200] } = {}) {
    const what = `R2 ${method} ${bucket}/${key}`;
    const url = `${base}/${keyPath(key)}${query ? '?' + query : ''}`;
    let timer;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new R2Error(`${what}: no answer in ${callMs / 1000} s`, { kind: 'line' })), callMs); });
    try {
      const res = await Promise.race([(async () => {
        const req = await aws.sign(url, { method, headers, body });
        return fetch(req, { signal: AbortSignal.timeout(callMs) });
      })(), limit]);
      if (ok.includes(res.status)) return res;
      const text = method === 'HEAD' ? '' : await Promise.race([res.text(), limit]).catch(() => '');
      const code = xmlText(text, 'Code')[0] ?? '';
      // A refusal from a clock far off (R2 refuses a request signed more than 15 minutes from its own time; a HEAD's
      // answer has no body to say so): told by R2's Date against this computer's (2026-12-08, the review of the move:
      // it was said as "keys refused").
      const off = Date.parse(res.headers.get('date') ?? '') - Date.now();
      if ([401, 403].includes(res.status) && (code === 'RequestTimeTooSkewed' || Math.abs(off) > 5 * 60000)) {
        throw new R2Error(`${what}: ${res.status}${code ? ` ${code}` : ''}: this computer's clock is ${Math.round(Math.abs(off) / 60000)} min ${off > 0 ? 'behind' : 'ahead of'} R2's, `
          + 'and R2 refuses a request signed more than 15 minutes off. Set the clock (on Linux: timedatectl; sudo timedatectl set-ntp true)', { status: res.status, code, kind: 'clock' });
      }
      throw new R2Error(`${what}: ${res.status} ${code}`.trim(), { status: res.status, code, kind: kindOf(res.status, code) });
    } catch (e) {
      if (e instanceof R2Error) throw e;
      throw new R2Error(`${what}: ${e.message}`, { kind: 'line' });
    } finally { clearTimeout(timer); }
  }

  return {
    bucket,
    async put(key, body, headers = {}) { await call('PUT', key, { body, headers }); },
    // { status: 200, size, etag, headers } or { status: 404 }
    async head(key) {
      const res = await call('HEAD', key, { ok: [200, 404] });
      if (res.status === 404) return { status: 404 };
      return { status: 200, size: Number(res.headers.get('content-length')), etag: res.headers.get('etag'), headers: res.headers };
    },
    async get(key) {
      const res = await call('GET', key, { ok: [200, 404] });
      return res.status === 404 ? null : Buffer.from(await res.arrayBuffer());
    },
    // A delete of a name that isn't there is fine.
    async del(key) { await call('DELETE', key, { ok: [200, 204, 404] }); },
    // Every key under prefix (ListObjectsV2, 1000 a page). With delimiter: also the "folders" one level down.
    async list(prefix = '', { delimiter = '' } = {}) {
      const keys = [], prefixes = [];
      let token = '';
      do {
        const q = new URLSearchParams({ 'list-type': '2', 'max-keys': '1000', prefix });
        if (delimiter) q.set('delimiter', delimiter);
        if (token) q.set('continuation-token', token);
        const xml = await (await call('GET', '', { query: q.toString() })).text();
        for (const c of xml.match(/<Contents>[\s\S]*?<\/Contents>/g) ?? []) keys.push({ key: xmlText(c, 'Key')[0], size: Number(xmlText(c, 'Size')[0]) });
        for (const c of xml.match(/<CommonPrefixes>[\s\S]*?<\/CommonPrefixes>/g) ?? []) prefixes.push(xmlText(c, 'Prefix')[0]);
        token = xmlText(xml, 'IsTruncated')[0] === 'true' ? xmlText(xml, 'NextContinuationToken')[0] ?? '' : '';
      } while (token);
      return { keys, prefixes };
    },
    // Many deletes, 1000 a request (DeleteObjects).
    async deleteMany(list) {
      const { createHash } = await import('node:crypto');
      const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      for (let i = 0; i < list.length; i += 1000) {
        const body = `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>${list.slice(i, i + 1000).map(k => `<Object><Key>${esc(k)}</Key></Object>`).join('')}</Delete>`;
        const res = await call('POST', '', { query: 'delete', body, headers: { 'Content-Type': 'application/xml', 'Content-MD5': createHash('md5').update(body).digest('base64') } });
        const errs = xmlText(await res.text(), 'Error');
        if (errs.length) throw new R2Error(`R2 DeleteObjects ${bucket}: ${errs.length} not deleted (${xmlText(errs[0], 'Key')[0]}: ${xmlText(errs[0], 'Code')[0]})`, { kind: 'refused' });
      }
    },
  };
}

// For the tools (not the uploader): a call tried again on line trouble, waiting 1, 2, 5, 10, 30 s; anything else
// is thrown at once.
export async function withTries(fn, waits = [1000, 2000, 5000, 10000, 30000]) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (e?.kind !== 'line' || i >= waits.length) throw e;
      await new Promise(r => setTimeout(r, waits[i]));
    }
  }
}
