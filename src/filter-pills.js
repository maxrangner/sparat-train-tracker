// The pills above the search bar while the map shows only some trains (src/filter.js; the line, src/line.js): one
// for the companies and kinds ("Showing only SJ Snabbtåg, Commuter"), one for the lateness ("Showing only late 6+
// min", in that lateness's colour: Max, 2026-11-28, "add the corresponding colors to the pill when active"; one pill
// per lit lateness, they stack: "All filters can stack, like yellow and red"); all hold together, each × lets go of
// its own, a tap opens that group's page.
//
// createFilterPills({ filter, line, home, frame, stack }) -> { show() }; stack is a getter.
import { t } from './i18n.js';
import { esc } from './html.js';

const LATES = ['ontime', 'some', 'late', 'unknown'];

export function createFilterPills(ctx) {
  const { filter, line, home, frame } = ctx;
  function show() {
    frame.invalidate();   // (the dots at once, not at the next refresh: up to a second far out)
    const list = filter.list(), co = list.filter(x => x.type !== 'late'), lates = filter.lates;
    const redraw = () => { const stack = ctx.stack; stack.pageDef(stack.top())?.redraw?.(); home.redraw(); };
    if (!co.length) line.clear('filter');
    else {
      const first = co[0], word = ({ type, v }) => (type === 'kind' ? t(`kind_${v}`) : v || t('stNoCompany'));
      line.set('filter', { priority: 10, always: true, html: `<span>${esc(t('filterShowing', co.map(word).join(', ')))}</span>`,
        onTap: () => ctx.stack.open(first.type === 'kind' ? `kind:${first.v}` : `co:${first.v}`),   // (the first one's page)
        onClose: () => { filter.clearCo(); redraw(); }, closeLabel: t('filterClear') });
    }
    // (one pill per lit lateness, each in its colour and with its own ×: they stack, Max, 2026-11-28)
    LATES.forEach((k, i) => {
      if (!lates.includes(k)) { line.clear(`filter-late-${k}`); return; }
      line.set(`filter-late-${k}`, { priority: 9 - i / 10, always: true, tone: k, html: `<span>${esc(t('filterShowing', t('filtLate')[k]))}</span>`,
        onTap: () => ctx.stack.open('filter'),   // (the Filter page with its lateness bar)
        onClose: () => { filter.toggle('late', k); redraw(); }, closeLabel: t('filterClear') });
    });
  }
  filter.onChange(show);
  return { show };
}
