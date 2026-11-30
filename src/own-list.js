// A long list in a card on a computer, scrolling in a box of its own so what is above it stays (Max's PC, 2026-11-30:
// "Expanded train cards should always show the part above the stations, and stations are scrollable by themselves"):
// the train card's stops (src/panel.js) and a station's board (src/board.js, src/pages/station.js). The box gets a max
// height (--list-max on the host) that fills what is left of its page under it, down to what must stay under it
// (after(): the train card's "Fewer"); never under min (then the page scrolls as a whole, as before). Measured afresh
// whenever the page or the host changes size. The sheet measures the page's full height without it (without(fn)), so
// the sheet is as tall as the whole list needs and the box then fits what is left.
//   ownList(host, { box() -> the list's element or null, after() -> element or null, on() -> bool, min })
//     -> { fit() (asks for a measure next frame), now() (measures at once), active(el) (that element scrolls by itself
//     now), without(fn) }
export function ownList(host, { box, after = () => null, on, min = 176 }) {
  let asked = false, page = null;
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  ro?.observe(host);
  const clear = () => { if (host.style.getPropertyValue('--list-max')) host.style.removeProperty('--list-max'); };
  function measure() {
    asked = false;
    const pg = host.closest('.pg');
    if (pg && pg !== page) { if (page) ro?.unobserve(page); page = pg; ro?.observe(pg); }
    const b = pg && on() ? box() : null;
    if (!b || !pg.clientHeight || !b.offsetHeight) { clear(); return; }
    const bottom = pg.getBoundingClientRect().top + pg.clientHeight - parseFloat(getComputedStyle(pg).paddingBottom);
    const a = after();
    const end = a ? a.getBoundingClientRect().bottom + parseFloat(getComputedStyle(a).marginBottom) : b.getBoundingClientRect().bottom;
    const h = Math.max(min, Math.floor(b.offsetHeight - (end - bottom)));
    if (host.style.getPropertyValue('--list-max') !== `${h}px`) host.style.setProperty('--list-max', `${h}px`);
  }
  function fit() { if (!asked) { asked = true; requestAnimationFrame(measure); } }
  addEventListener('resize', fit);
  return {
    fit,
    now: measure,   // (at once: before scrolling the list to a row)
    active: el => Boolean(host.style.getPropertyValue('--list-max')) && el.scrollHeight > el.clientHeight + 1,
    // (the box's own scroll kept: without its height it can't scroll, so it was back at its top after every measure, the
    // sheet's each second)
    without(fn) {
      const v = host.style.getPropertyValue('--list-max');
      if (!v) return fn();
      const b = box(), at = b?.scrollTop ?? 0;
      host.style.removeProperty('--list-max');
      try { return fn(); } finally { host.style.setProperty('--list-max', v); if (b && at) b.scrollTop = at; }
    },
  };
}
