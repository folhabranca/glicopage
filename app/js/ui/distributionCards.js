// Cartões "Distribuição Semanal" (semanas do calendário, só em períodos de 30 dias ou mais) e
// "Estatísticas por Hora" (candle + tabela). Cálculo em stats.js (weeklyDistribution, hourlyStats).
import { RANGES } from '../config.js';
import { weeklyDistribution, hourlyStats } from '../stats.js';
import { fmtBg, toDisplay, unitLabel, isMmol, dec } from '../units.js';
import { $, h, show, chartTheme } from '../dom.js';
import { replaceChart, glucoseAxis, zonesPlugin, hourLabel } from './charts.js';
import { withAlpha } from '../palette.js';
import { t, fmtInt, firstDayOfWeek } from '../i18n.js';
import { table, td } from './blocks.js';

const MIN_WEEKLY_DAYS = 30;
const pct = v => `${dec(v, 1)}%`;
const bg = v => (v === null ? '—' : fmtBg(v));

function renderWeekly(readings, period, clock) {
    const visible = period.days >= MIN_WEEKLY_DAYS;
    show('weekly', visible);
    if (!visible) {
        $('weekly-rows')?.replaceChildren();
        return;
    }
    const { weeks, all } = weeklyDistribution(readings, period, clock, firstDayOfWeek());
    const u = unitLabel();
    const head = [
        [t('dist.week')], [t('dist.readings'), 1], [t('dist.hypoPct', { low: fmtBg(RANGES.low) }), 1], [t('dist.targetPct'), 1], [t('dist.hyperPct', { high: fmtBg(RANGES.high) }), 1],
        [t('dist.sdUnit', { unit: u }), 1], [t('dist.lowerQuartile', { unit: u }), 1], [t('dist.meanUnit', { unit: u }), 1], [t('dist.upperQuartile', { unit: u }), 1]
    ];
    const cells = w => [td(fmtInt(w.count)), td(pct(w.hypo)), td(pct(w.target)), td(pct(w.hyper)),
        td(bg(w.sd)), td(bg(w.q25)), td(bg(w.mean)), td(bg(w.q75))];
    const rows = weeks.map(w => h('tr', { className: w.partial ? 'dist-partial' : '' },
        td(w.partial ? t('dist.weekRangePartial', { from: w.startShort, to: w.endShort })
            : t('dist.weekRange', { from: w.startShort, to: w.endShort }), false), ...cells(w)));
    $('weekly-rows')?.replaceChildren(table(head, rows, h('tr', { className: 'dist-all' }, td(t('dist.allWeeks'), false), ...cells(all))));
}

function renderHourly(readings) {
    const hours = hourlyStats(readings);
    const theme = chartTheme();
    const labels = hours.map(x => hourLabel(x.hour));
    const d = v => (v === null ? null : toDisplay(v));
    const range = (lo, hi) => hours.map(x => (x.count ? [d(x[lo]), d(x[hi])] : null));
    const fmt = v => (v === null ? '—' : isMmol() ? dec(v, 1) : String(Math.round(v)));
    replaceChart('hourlyCandle', $('hourly-chart'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: t('dist.minMax'), data: range('min', 'max'), grouped: false, barPercentage: 0.12, backgroundColor: withAlpha(theme.faint, 0.55), order: 3 },
                { label: t('dist.iqr'), data: range('q25', 'q75'), grouped: false, barPercentage: 0.6, backgroundColor: withAlpha(theme.accent, 0.45), borderColor: theme.accent, borderWidth: 1, order: 2 },
                { type: 'line', label: t('dist.median'), data: hours.map(x => d(x.median)), showLine: false, pointStyle: 'line', pointRadius: 9, pointHoverRadius: 11, borderWidth: 2.5, borderColor: theme.text, order: 1 },
                { type: 'line', label: t('dist.mean'), data: hours.map(x => d(x.mean)), showLine: false, pointStyle: 'circle', pointRadius: 3, backgroundColor: theme.warn, borderColor: theme.warn, order: 0 }
            ]
        },
        options: {
            plugins: {
                legend: { labels: { color: theme.label, boxWidth: 12 } },
                tooltip: {
                    callbacks: {
                        label: c => {
                            const x = hours[c.dataIndex];
                            if (!x.count) return ` ${t('dist.noReadings')}`;
                            if (c.datasetIndex > 1) return ` ${c.dataset.label}: ${fmt(c.raw)} ${unitLabel()}`;
                            return ` ${c.dataset.label}: ${fmt(c.raw[0])}–${fmt(c.raw[1])} ${unitLabel()}`;
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: theme.label, maxRotation: 0, autoSkip: true } },
                y: glucoseAxis(theme, Math.max(...hours.map(x => x.max ?? 0)))
            }
        },
        plugins: [zonesPlugin('targetLinesCandle', 9)]
    });

    const u = unitLabel();
    const head = [[t('dist.hour')], [t('dist.readings'), 1], [t('dist.meanUnit', { unit: u }), 1], [t('dist.min'), 1], [t('dist.q25'), 1], [t('dist.median'), 1],
        [t('dist.q75'), 1], [t('dist.max'), 1], [t('dist.sd'), 1]];
    $('hourly-rows')?.replaceChildren(table(head, hours.map(x => h('tr', {},
        td(`${String(x.hour).padStart(2, '0')}:00`, false), td(fmtInt(x.count)),
        td(bg(x.mean)), td(bg(x.min)), td(bg(x.q25)), td(bg(x.median)), td(bg(x.q75)), td(bg(x.max)), td(bg(x.sd))))));
    const valid = hours.filter(x => x.count);
    const highest = valid.reduce((a, x) => (x.median > a.median ? x : a), valid[0]);
    const lowest = valid.reduce((a, x) => (x.median < a.median ? x : a), valid[0]);
    if (highest) {
        $('hourly-chart')?.setAttribute('aria-label', t('dist.hourlyAria', { high: hourLabel(highest.hour), highValue: `${fmtBg(highest.median)} ${u}`, low: hourLabel(lowest.hour), lowValue: `${fmtBg(lowest.median)} ${u}` }));
    }
}

export function renderDistributionCards(readings, period, clock) {
    renderWeekly(readings, period, clock);
    renderHourly(readings);
}
