// Sends the monitor's mails (nodemailer, plain SMTP: a Gmail used only for this, with an app password; Max, 2026-11-16).
// Mails wait in a queue and go in order; one that can't go (no internet, the mail server refusing) is tried
// again after 1, 2, 5, 10, then every 10 minutes, so mails made while the internet is out arrive when it is back.
// A late mail says when it was written. The queue keeps at most 100 (the oldest dropped first). The waiting mails are
// in memory and, since 2026-12-05, in a file too, so they are still sent after the monitor restarts (keep() below).
import nodemailer from 'nodemailer';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const WAITS = [60000, 120000, 300000, 600000];
const MOST = 100, OLD_MS = 24 * 3600000;
const when = t => new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function makeTransport(cfg) {
  const port = Number(cfg.MAIL_PORT ?? 465);
  return nodemailer.createTransport({
    // Always encrypted before the password goes (Codex's review, 2026-11-17): from the first byte on 465, otherwise the
    // server must switch to encryption first (requireTLS) or nothing is sent.
    host: cfg.MAIL_HOST, port, secure: (cfg.MAIL_SECURE ?? (port === 465 ? 'yes' : 'no')) === 'yes', requireTLS: true,
    auth: { user: cfg.MAIL_USER, pass: cfg.MAIL_PASS },
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000,
  });
}
// Logs in to the mail server and leaves, sending nothing (the self-check, monitor/self-check.mjs).
export const mailCheck = cfg => makeTransport(cfg).verify();

// version: the line every mail ends with ("Spårat 0.8.0 (commit abc1234)"; Max, 2026-11-23).
// transport: a stand-in for the mail server (tools/monitor-check.mjs; nothing is sent then).
export function createMailer(cfg, log, { offline = () => false, version = null, file = null, transport: standIn = null } = {}) {
  const need = ['MAIL_HOST', 'MAIL_USER', 'MAIL_PASS', 'MAIL_TO'];
  if (need.every(k => !cfg[k])) return null;                      // no mail settings: no mails (page and terminal only)
  for (const k of need) if (!cfg[k]) throw new Error(`mail needs ${k} in the settings file (or none of the MAIL_ lines)`);
  const transport = standIn ?? makeTransport(cfg);
  const queue = [];
  const stats = { sent: 0, failed: 0, waiting: 0, lastError: null, lastSentAt: null };
  let busy = false, tries = 0, timer = null;

  // The waiting mails are also kept in `file` (monitor/main.mjs: mail-queue.json beside its rows and state), written
  // whole through a temporary file at every change, and read back at the start: a mail that could not go is still sent
  // after a restart (2026-12-05, v1 review, Codex's point 14; decisions C17: the rules' memory, which is kept, already
  // said "mailed", so the mail was simply lost). A mail leaves the file only after the mail server took it, so none is
  // lost; the one way to a mail sent twice is the monitor being stopped in the moment between the server taking a mail
  // and the file being written. At the start, a mail written more than a day ago is dropped, with a line in the log
  // (a file left from long ago is not mailed as news; while the monitor runs, a waiting mail is tried for as long as
  // it takes, as before). Without `file`, or when it can't be written: memory only, said once in the log.
  let fileError = null;
  function keep() {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, JSON.stringify({ v: 1, mails: queue }));
      renameSync(`${file}.new`, file);
      fileError = null;
    } catch (e) {
      if (fileError !== e.message) log(`mail: the waiting mails could not be kept in ${file} (${e.message}): they wait in memory only`);
      fileError = e.message;
    }
  }
  if (file) {
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8')).mails;
      if (!Array.isArray(kept)) throw new Error('no list of mails in it');
      const now = Date.now();
      for (const m of kept.slice(-MOST)) {
        if (!m || typeof m.t !== 'number' || typeof m.subject !== 'string' || typeof m.text !== 'string') continue;
        if (now - m.t > OLD_MS) { log(`mail: dropped, not sent: "${m.subject}", written ${when(m.t)} (it waited over a day, through a restart)`); continue; }
        queue.push({ t: m.t, key: m.key, kind: m.kind, subject: m.subject, text: m.text, ...(typeof m.html === 'string' ? { html: m.html } : {}) });
      }
      if (queue.length) log(`mail: ${queue.length} waiting from before the restart, sending now`);
      if (queue.length !== kept.length) keep();
    } catch (e) {
      if (e.code !== 'ENOENT') log(`mail: the file of waiting mails (${file}) could not be read (${e.message}): starting with none`);
    }
    stats.waiting = queue.length;
  }

  async function work() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const m = queue[0];
      try {
        if (offline()) throw new Error('test: no internet');
        const late = Date.now() - m.t > 2 * 60000;
        const written = when(m.t);
        const foot = [late ? `Written ${written}, sent late (no connection until now).` : null,
          `Spårat's monitor on the Linux PC (page: http://127.0.0.1:8092/ on that PC)${version ? `; ${version}` : ''}.`].filter(Boolean);
        await transport.sendMail({
          from: cfg.MAIL_FROM || `Spårat monitor <${cfg.MAIL_USER}>`, to: cfg.MAIL_TO,
          subject: `Spårat: ${m.subject}`,
          text: `${m.text}\n\n--\n${foot.join('\n')}`,
          // The daily summary also as a page with graphs (monitor/summary-mail.mjs); the text stays for mail programs
          // that show only text.
          ...(m.html ? { html: m.html.replace('<!--foot-->', foot.map(esc).join('<br>')) } : {}),
          date: new Date(m.t),
        });
        // (taken out by itself: the cap below may have shifted the queue meanwhile, and then the next, unsent mail was
        // taken out instead; the code review of 2026-11-28)
        const i = queue.indexOf(m); if (i >= 0) queue.splice(i, 1);
        keep();   // (out of the file only now: the mail server has taken it)
        stats.sent++; stats.lastSentAt = Date.now(); tries = 0;
        log(`mail sent: ${m.subject}`);
      } catch (e) {
        stats.failed++; stats.lastError = e.message;
        const wait = WAITS[Math.min(tries, WAITS.length - 1)];
        if (tries === 0 || tries % 6 === 0) log(`mail: ${e.message}; ${queue.length} waiting, trying again in ${wait / 60000} min`);
        tries++;
        clearTimeout(timer); timer = setTimeout(work, wait);
        break;
      }
    }
    stats.waiting = queue.length;
    busy = false;
  }

  if (queue.length) work();   // those kept from before a restart
  return {
    send(m) {
      queue.push(m);
      while (queue.length > MOST) queue.splice(busy ? 1 : 0, 1);   // (the oldest waiting; not the one being sent)
      keep();
      stats.waiting = queue.length;
      if (!timer || tries === 0) work();
    },
    // After an internet loss, try at once rather than waiting out the pause.
    nudge() { if (queue.length) { clearTimeout(timer); timer = null; tries = 0; work(); } },
    stats: () => ({ ...stats }),
    close() { clearTimeout(timer); transport.close(); },
  };
}
