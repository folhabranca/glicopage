// Cartão "Insulina e Carboidratos": dose diária (basal + bolus) e carboidratos por dia (insulin.js).
// Descreve o que foi registrado no Nightscout; não sugere doses e não tem selos de meta.
import { dec } from '../units.js';
import { $, h, show, chartTheme } from '../dom.js';
import { replaceChart, axisTitle } from './charts.js';
import { withAlpha, FILL_ALPHA } from '../palette.js';
import { t, K } from '../i18n.js';
import { stat, stats, table, td } from './blocks.js';

const SOURCE_TEXT = {
    'profile+temp': K('insulinCard.sourceTemp'),
    injections: K('insulinCard.sourceInjections'),
    'profile+injections': K('insulinCard.sourceProfileInjections'),
    profile: K('insulinCard.sourceProfile'),
    none: K('insulinCard.sourceNone')
};

const u = v => (v === null || v === undefined || !isFinite(v) ? '—' : t('unit.u', { v: dec(v, 1) }));
const g = v => (v === null || v === undefined || !isFinite(v) ? '—' : t('unit.g', { v: Math.round(v) }));
const pct = v => (v === null || v === undefined || !isFinite(v) ? '—' : `${dec(v, 0)}%`);

function renderStats(r) {
    const a = r.average;
    const items = [];
    if (r.hasInsulin) {
        items.push(stat(t('insulinCard.totalDaily'), a.total !== null ? t('unit.uPerDay', { v: dec(a.total, 1) }) : '—',
            a.days ? t('insulinCard.averageOf', { count: a.days }) : t('insulinCard.noFullDay')));
        items.push(stat(t('insulinCard.basal'), a.basal !== null ? t('unit.uPerDay', { v: dec(a.basal, 1) }) : t('insulinCard.notAvailable'),
            a.basalPct !== null ? t('insulinCard.ofTotal', { pct: pct(a.basalPct) }) : null));
        items.push(stat(t('insulinCard.bolus'), a.bolus !== null ? t('unit.uPerDay', { v: dec(a.bolus, 1) }) : '—',
            [a.basalPct !== null ? t('insulinCard.ofTotal', { pct: pct(100 - a.basalPct) }) : null, a.smb ? t('insulinCard.ofWhichSmb', { v: dec(a.smb, 1) }) : null].filter(Boolean).join(' · ') || null));
    }
    if (r.hasCarbs) {
        items.push(stat(t('insulinCard.carbs'), a.carbs !== null ? t('unit.gPerDay', { v: Math.round(a.carbs) }) : '—',
            a.meals !== null ? t('insulinCard.mealsPerDay', { count: a.meals, n: dec(a.meals, 1) }) : null));
    }
    $('insulin-summary')?.replaceChildren(stats(...items));
}

function renderTable(r) {
    const carbs = r.hasCarbs;
    const head = [[t('insulinCard.date')], [t('insulinCard.basal'), 1], [t('insulinCard.bolusSmb'), 1], [t('insulinCard.total'), 1], [t('insulinCard.basalPct'), 1],
        ...(carbs ? [[t('insulinCard.carbs'), 1], [t('insulinCard.records'), 1]] : [])];
    const rows = r.days.map(d => {
        const day = d.shortLabel;
        const label = d.partial ? t('insulinCard.dayPartial', { day }) : !d.hasRecords ? t('insulinCard.dayNoRecords', { day }) : day;
        return h('tr', { className: d.partial || !d.hasRecords ? 'insulin-muted' : '' },
            td(label, false),
            td(u(d.basal)),
            td(d.smb ? `${u(d.bolus)} (${dec(d.smb, 1)})` : u(d.bolus)),
            td(u(d.total)),
            td(pct(d.basalPct)),
            ...(carbs ? [td(d.carbs ? g(d.carbs) : '—'), td(d.meals ? String(d.meals) : '—')] : []));
    });
    const a = r.average;
    const foot = h('tr', { className: 'insulin-average' },
        td(t('insulinCard.averagePerDay'), false), td(u(a.basal)), td(a.smb ? `${u(a.bolus)} (${dec(a.smb, 1)})` : u(a.bolus)), td(u(a.total)), td(pct(a.basalPct)),
        ...(carbs ? [td(g(a.carbs)), td(a.meals !== null ? dec(a.meals, 1) : '—')] : []));
    $('insulin-days')?.replaceChildren(table(head, rows, foot));
}

function renderChart(r) {
    const theme = chartTheme();
    const datasets = [
        { type: 'bar', label: t('insulinCard.chartBasal'), data: r.days.map(d => d.basal), backgroundColor: withAlpha(theme.accent, 0.8), stack: 'insulina', yAxisID: 'y' },
        { type: 'bar', label: t('insulinCard.chartBolus'), data: r.days.map(d => d.bolus), backgroundColor: withAlpha(theme.series2, FILL_ALPHA), stack: 'insulina', yAxisID: 'y' }
    ];
    if (r.hasCarbs) {
        datasets.push({
            type: 'line', label: t('insulinCard.chartCarbs'), data: r.days.map(d => (d.carbs ? d.carbs : null)), yAxisID: 'y1',
            borderColor: theme.label, backgroundColor: theme.label, borderDash: [4, 4], borderWidth: 2, pointRadius: 3, spanGaps: true
        });
    }
    const axis = (title, extra = {}) => ({
        beginAtZero: true, grid: { color: theme.grid }, ticks: { color: theme.label },
        title: axisTitle(title, theme), ...extra
    });
    replaceChart('insulinDaily', $('insulin-chart'), {
        type: 'bar',
        data: { labels: r.days.map(d => d.shortLabel), datasets },
        options: {
            plugins: {
                legend: { labels: { color: theme.label, boxWidth: 12 } },
                tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.raw === null ? '—' : c.dataset.yAxisID === 'y1' ? Math.round(c.raw) : dec(c.raw, 1)}` } }
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { color: theme.label, maxRotation: 0, autoSkip: true } },
                y: axis(t('insulinCard.axisInsulin'), { stacked: true }),
                ...(r.hasCarbs ? { y1: axis(t('insulinCard.chartCarbs'), { position: 'right', grid: { drawOnChartArea: false } }) } : {})
            }
        }
    });
    const a = r.average;
    $('insulin-chart')?.setAttribute('aria-label', r.hasCarbs
        ? t('insulinCard.ariaCarbs', { days: r.days.length, total: u(a.total), basal: u(a.basal), bolus: u(a.bolus), carbs: g(a.carbs) })
        : t('insulinCard.aria', { days: r.days.length, total: u(a.total), basal: u(a.basal), bolus: u(a.bolus) }));
}

// `data`: state.lastInsulin = { available, ...dailyInsulin() } ou null
export function renderInsulinCard(data) {
    const empty = text => {
        replaceChart('insulinDaily', null);
        show('insulin-body', false);
        $('insulin-empty')?.replaceChildren(h('p', { className: 'custom-empty' }, text));
        show('insulin-empty', true);
    };
    if (!data) return empty(t('insulinCard.waiting'));
    if (!data.available) return empty(t('insulinCard.unavailable'));
    if (!data.hasInsulin && !data.hasCarbs) return empty(t('insulinCard.nothing'));
    show('insulin-empty', false);
    show('insulin-body', true);
    renderStats(data);
    renderChart(data);
    renderTable(data);
    const source = data.basalSource ?? 'none';
    $('insulin-note').textContent = t('insulinCard.note', { source: t(SOURCE_TEXT[source]) });
}
