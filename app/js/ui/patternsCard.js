// Cartão "Padrões": o mesmo tipo de evento no mesmo pedaço do dia em vários dias (patterns.js),
// cada padrão com os dias que o formam; um clique no dia abre o Diário.
import { EVENT_THRESHOLDS } from '../config.js';
import { fmtBg, unitLabel } from '../units.js';
import { $, h, setText } from '../dom.js';
import { t, K } from '../i18n.js';

const openDay = key => document.dispatchEvent(new CustomEvent('glicopage:open-day', { detail: { key } }));

const NAMES = {
    'low:night': K('patterns.low.night'), 'low:morning': K('patterns.low.morning'),
    'low:afternoon': K('patterns.low.afternoon'), 'low:evening': K('patterns.low.evening'),
    'high:night': K('patterns.high.night'), 'high:morning': K('patterns.high.morning'),
    'high:afternoon': K('patterns.high.afternoon'), 'high:evening': K('patterns.high.evening')
};

export function renderPatterns({ patterns, more, need }) {
    const list = $('patterns-list');
    if (!list) return;
    const u = unitLabel();
    setText('patterns-hint', t('patterns.hint', { low: fmtBg(EVENT_THRESHOLDS.hypo), high: fmtBg(EVENT_THRESHOLDS.veryHigh), unit: u, need }));
    if (!patterns.length) {
        list.replaceChildren(h('p', { className: 'muted' }, t('patterns.none', { need })));
        setText('patterns-more', '');
        return;
    }
    list.replaceChildren(...patterns.map(p => h('div', { className: `pattern pattern--${p.kind}` },
        h('div', { className: 'pattern__head' },
            h('span', { className: `swatch ${p.kind === 'low' ? 'r-low' : 'r-veryHigh'}` }),
            h('strong', {}, t(NAMES[`${p.kind}:${p.period}`])),
            h('span', { className: 'pattern__count' }, t('patterns.inDays', { count: p.dayCount, total: p.totalDays, events: t('patterns.events', { count: p.events }) }))),
        h('div', { className: 'pattern__days' }, ...p.days.map(d => h('button', {
            type: 'button', className: 'link-btn', title: t('report.openDay'), onClick: () => openDay(d.key)
        }, d.events > 1 ? t('patterns.dayEvents', { day: d.shortLabel, count: d.events }) : d.shortLabel))))));
    setText('patterns-more', more ? t('patterns.more', { count: more }) : '');
}
