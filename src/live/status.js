// How the live data is doing, in words: the status pill at the top, the connection screen behind it (a page in the
// sheet, src/connection.js), the open card's line on how its train's place is known, Settings → Debug's rate line.
//
// createStatus({ feeds, trains, stations, stats, panel, mode: { replay, fromFiles }, drawDelay, now, notice }) -> { conn,
//   connPage, showConn(), lineOf(id), onBatch(n), tick(t) }
// notice() -> { n, st }: planned maintenance (src/notice.js; its line above the bar: src/main.js); noticeWords(n, st, t)
// gives its words for that line and this screen.
import { t } from '../i18n.js';
import { hhmm } from '../clock.js';
import { createConnection, pillText } from '../connection.js';
import { DATA_BLOCKED } from '../files-source.js';
import { dayFrom } from '../notice.js';

const BEAT_MS = 10000;          // the live dot pulses for fresh data at most this often
const FRESH_MS = 60000;         // the connection screen's "fresh" trains: a report within this
const QUIET_GPS_S = 60;         // the card says "no GPS for …" after this many seconds
const PASSED_SHOWN_MS = 3 * 3600000;   // a passing older than this isn't named on the card
const clock = hhmm;             // Swedish time, wherever the phone is (src/clock.js)
const mins = sec => `${Math.max(1, Math.floor(sec / 60))} min`;
const modeText = m => t('mode')[m] ?? m;
// Planned maintenance in words (src/notice.js): { line (the pill above the bar), title, text (the connection screen) }.
const dayWord = (at, tNow) => { const d = dayFrom(at, tNow); return d === 0 ? t('noticeToday') : d === 1 ? t('noticeTomorrow') : `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`; };
// The time left until the planned end, ticking (Max, 2026-12-09: "a dynamic count down timer ticking down to online"):
// 1:05:09, or 4:09 under an hour.
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
export function noticeWords(n, st, tNow) {
  if (!n || !st) return null;
  if (st === 'ahead') {
    const day = dayWord(n.from, tNow), a = clock(n.from), b = clock(n.until);
    return { line: t('noticeAhead', day, a, b), title: t('connNotice'), text: t('connNoticeAhead', day, a, b) };
  }
  if (st === 'down') {
    const d = dayFrom(n.until, tNow), back = t('noticeBack', d === 0 ? '' : dayWord(n.until, tNow), clock(n.until));
    // (line: the pill's words before its ticking time, left: that time; src/main.js noticeTick)
    const left = countdown(n.until - tNow);
    return { line: t('noticeDown'), left, title: t('connNotice'), text: t('connNoticeDown', back), count: t('noticeCount', left) };
  }
  return { line: t('noticeLate'), title: t('connNotice'), text: t('connNoticeLate') };
}

// app() -> { mustUpdate, unreached, inApp, link }: what the site tells an installed app (src/app-notes.js, src/main.js appTick);
// the website's always false.
export function createStatus({ feeds, trains, stations, stats, panel, frame, mode: { replay, fromFiles }, drawDelay, now, notice = () => ({ n: null, st: null }),
  app = () => ({ mustUpdate: false, unreached: false, link: null }) }) {
  const connPage = document.getElementById('conn-page');
  const conn = createConnection(connPage, { getTrains: () => frame.all, reportTimeOf: id => trains.get(id)?.time ?? null });
  const statusEl = document.getElementById('status'), statusCount = statusEl.querySelector('.count');
  const { state } = feeds;
  let beatSeen = null, beatAt = 0;

  // How things stand at t: worked out once, for the pill, the connection screen and the card.
  function situation(tNow = now()) {
    const { n, st } = notice(), a = app();
    return { tNow, noData: feeds.noData(tNow), paused: state.positions === 'paused' && state.pausedSince !== null,
      outdated: state.positions === 'outdated' || a.mustUpdate, inApp: a.inApp, unreached: a.unreached, link: a.link,
      error: feeds.error(), blocked: state.errors.positions === DATA_BLOCKED,
      // (the work going on: 'down' or 'late'; 'ahead' only adds a sentence)
      working: st === 'down' || st === 'late', words: noticeWords(n, st, tNow) };
  }
  // The card's line for a train's state (trains.stateOf): '' when it simply follows its GPS.
  function statusLine(st, noData) {
    if (!st) return t('notOnMap');
    if (noData) return t('noDataFromTrv', clock(feeds.lastDataAt));
    if (st.syncing) return t('catchingUp');
    const quiet = st.gpsSilentFor >= QUIET_GPS_S ? t('noGpsFor', mins(st.gpsSilentFor)) : null;
    const passed = st.lastPassing && st.lastPassing.time > now() - PASSED_SHOWN_MS
      ? t('lastPassed', stations.name(st.lastPassing.sig), clock(st.lastPassing.time)) : '';
    const q = quiet ?? t('noNewPosition');
    if (st.stale) return t('silentFor', mins(st.silentFor));
    if (st.mode === 'stood') return quiet ? t('stoodStill', quiet, passed) : '';
    if (st.mode === 'waiting' && st.lastPassing?.sig === st.waitingFor && st.lastPassing.activity === 'Ankomst')
      return t('atStation', q, stations.name(st.waitingFor), clock(st.lastPassing.time));
    if (st.mode === 'waiting' && st.waitingAt) return t('waitingAt', q, stations.name(st.waitingFor), passed);
    if (st.mode === 'waiting') return t('waitingBefore', q, stations.name(st.waitingFor), passed);
    if (st.mode === 'timetable') return t('byTimetable', q, passed);
    if (st.mode === 'coasted out') return t('stoppedLastSeen', q, passed);
    return '';
  }
  // The connection screen: the state in words, the chain from Trafikverket to this phone, three numbers.
  function showConn(s = situation()) {
    const { tNow, noData, paused, outdated, error, blocked, working, words, inApp, unreached, link } = s;
    const m = state.positions;
    // (the work before a replay: a notice in a replay is only ever the tools' own, tools/film.mjs)
    // (the app's own before a replay: an app is never one, but the tools film them on one, tools/film.mjs)
    const [st, title, said] = working ? ['bad', words.title, words.text]
      : inApp && outdated ? ['bad', t('needsUpdate'), t('connOutdatedApp')]
      : inApp && unreached ? ['bad', t('appUnreached'), t('appUnreachedText')]
      : replay ? ['replay', t('connReplay'), t('connReplayText', hhmm(tNow))]
      : outdated ? ['bad', t('needsUpdate'), t('connOutdatedText')]
      : paused ? ['bad', t('livePausedSince', clock(state.pausedSince)), t('connPausedText')]
      : noData ? ['bad', t('connNoData', clock(feeds.lastDataAt)), t('connNoDataText')]
      : blocked ? ['bad', t('connBlocked'), inApp ? t('connBlockedApp') : t('connBlockedText')]   // (no ad blockers in the app)
      : error ? ['bad', t('connProblem'), error]
      : m === 'starting' ? ['slow', modeText(m), t('connStartText')]
      : m !== 'stream' ? ['slow', modeText(m), t('connSlowText')]
      : ['live', t('connLive'), t('connLiveText')];
    const text = words && !working && !replay && !outdated ? `${said} ${words.text}` : said;
    const fresh = trains.reports().filter(r => r.time >= tNow - FRESH_MS).length;
    const online = navigator.onLine !== false;
    const trv = { icon: 'train', name: t('connTrv'), sub: noData ? t('connSilent') : m === 'stream' ? t('connStream') : t('connEvery10'),
      st: noData ? 'bad' : m === 'stream' ? 'ok' : 'slow' };
    const lastFileAt = feeds.lastFileAt;
    const you = { icon: 'phone', name: t('connYou'), st: online ? 'ok' : 'bad',
      sub: !online ? t('connOffline') : fromFiles && lastFileAt ? t('connAgo', Math.max(0, Math.round((Date.now() - lastFileAt) / 1000))) : t('connOnline') };
    // (the public page: Trafikverket → our server → the website → you; files stopping can't tell the server from the
    // website: the website is marked, the server "not known")
    const chain = replay ? [] : fromFiles ? [trv,
      { icon: 'server', name: t('connServer'), sub: paused ? t('connUnknown') : t('connListening'), st: paused || !online ? 'unknown' : 'ok' },
      { icon: 'globe', name: t('connWeb'), sub: t('connEvery', Math.round(feeds.every() / 1000)), st: !online ? 'unknown' : paused ? 'bad' : 'ok' }, you] : [trv, you];
    conn.update({ state: st, title, text, chain, trains: trains.count, fresh, behindS: drawDelay / 1000,
      nextAt: fromFiles && !replay ? feeds.nextAt() : null, periodMs: feeds.every(), only: working, count: working ? words.count ?? null : null,
      // (the app's button to its update: src/app-notes.js)
      action: inApp && link && !working && (outdated || unreached) ? { text: t('appUpdateButton'), url: link } : null });
  }
  const lineOf = (id, s = situation()) => statusLine(trains.stateOf(id, s.tNow - drawDelay), s.noData);

  return {
    conn, connPage, showConn, lineOf,
    onBatch: n => conn.onBatch(n),
    relabel() { conn.relabel(); showConn(); },
    // Each second: the pill (two or three words; the whole line its label and title), the connection screen while
    // open, Settings → Debug's line, the open card's line.
    tick(tNow) {
      const s = situation(tNow), { noData, paused, outdated, error, blocked, working } = s;
      const m = `${modeText(state.positions)}${replay ? ` ${hhmm(tNow)}` : ''}`;
      const said = outdated ? t('needsUpdate') : working ? t('connNotice') : paused ? t('livePausedSince', clock(state.pausedSince)) : noData ? t('noDataSince', clock(feeds.lastDataAt)) : blocked ? t('connBlocked') : error ?? m;
      const short = `${t('trainsCount', trains.count)} · ${said}`;
      statusCount.textContent = pillText({ mode: state.positions, replayAt: replay ? hhmm(tNow) : null, outdated, notice: working,
        pausedSince: paused ? clock(state.pausedSince) : null, noDataSince: noData ? clock(feeds.lastDataAt) : null, error: Boolean(error) });
      statusEl.title = short;
      statusEl.ariaLabel = short;
      // (yellow when not streaming: every 10 s, reconnecting, starting; streaming is 'stream', shown as "live")
      statusEl.classList.toggle('slow', state.positions !== 'stream' && !replay);
      if (trains.lastReport && trains.lastReport !== beatSeen && tNow - beatAt > BEAT_MS && !noData && !error) {
        beatSeen = trains.lastReport; beatAt = tNow;
        statusEl.classList.remove('beat'); void statusEl.offsetWidth; statusEl.classList.add('beat');
      }
      statusEl.classList.toggle('problem', Boolean(error) || noData || paused || outdated || working);
      if (!connPage.hidden) showConn(s);
      if (panel.openId) panel.setStatus(lineOf(panel.openId, s));
    },
  };
}
