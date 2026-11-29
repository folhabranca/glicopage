// Cartão "Comparação com outro período": as métricas do relatório ao lado das do período anterior
// (mesmo número de dias, logo antes) ou de datas escolhidas. O outro período só é buscado quando o
// cartão aparece na tela (ou ao abrir a impressão): não atrasa o relatório nem baixa até 90 dias a
// mais para quem não chega até ele. Cálculo em ../compare.js.
import { $, h, show, setText, local } from '../dom.js';
import { state, onReset, sequencer } from '../state.js';
import { t, K } from '../i18n.js';
import { unitLabel, dec, toDisplay, isMmol } from '../units.js';
import { normalizeEntries, dedupeReadings, reportPeriod } from '../stats.js';
import { fetchPeriodData } from '../periodData.js';
import { dailyInsulin } from '../insulin.js';
import { dedupeTreatments } from '../daily.js';
import { previousPeriod, periodSummary, compareRows, MIN_COMPARE_COVERAGE } from '../compare.js';
import { table, td } from './blocks.js';

const KEY = 'glc.compare';
const runs = sequencer();
let controller = null;
let current = null; // { summary, period } do relatório na tela
let cached = null; // { key, before }: o outro período já calculado (tema e unidade só redesenham)
let loading = null; // chave do outro período sendo buscado
let wanted = false; // o cartão já apareceu na tela

const LABELS = {
    tir: K('compare.tir'), tight: K('compare.tight'), tbr: K('compare.tbr'), tbr54: K('compare.tbr54'),
    tar: K('compare.tar'), tar250: K('compare.tar250'), mean: K('compare.mean'), gmi: K('compare.gmi'),
    cv: K('compare.cv'), gri: K('compare.gri'), coverage: K('compare.coverage'), insulin: K('compare.insulin'), carbs: K('compare.carbs')
};
const TREND = { better: K('compare.better'), worse: K('compare.worse'), same: K('compare.same'), changed: K('compare.changed') };
const TONE = { better: 'tone-ok', worse: 'tone-bad', same: 'tone-muted', changed: 'tone-muted' };

// Valor no formato da métrica; `signed`: com sinal (a diferença)
function fmt(kind, v, signed = false) {
    const sign = signed ? (v > 0 ? '+' : v < 0 ? '−' : '±') : '';
    const a = signed ? Math.abs(v) : v;
    switch (kind) {
        // diferença de percentuais: em pontos percentuais (de 80% para 82%: +2 p.p., não +2%)
        case 'pct': return signed ? t('compare.pp', { v: `${sign}${dec(a, 1)}` }) : `${dec(a, 1)}%`;
        case 'bg': return `${sign}${isMmol() ? dec(toDisplay(a), 1) : Math.round(a)} ${unitLabel()}`;
        case 'gmi': return signed ? t('compare.pp', { v: `${sign}${dec(a, 1)}` }) : `${dec(a, 1)}%`;
        case 'units': return t('unit.u', { v: `${sign}${dec(a, 1)}` });
        case 'grams': return t('unit.g', { v: `${sign}${Math.round(a)}` });
        default: return `${sign}${dec(a, 0)}`;
    }
}

const choice = () => local.getJson(KEY, { mode: 'previous', start: '', end: '' });

// O outro período escolhido (ou o erro de datas inválidas)
function otherPeriod(period) {
    const c = choice();
    if (c.mode !== 'custom') return previousPeriod(period, state.clock);
    return reportPeriod({ days: null, customStart: c.start, customEnd: c.end, clock: state.clock });
}

// Média diária de insulina e carboidratos (null sem tratamentos)
function insulinAverage(treatments, profiles, period) {
    if (!treatments) return null;
    return dailyInsulin({ treatments, profiles, startMs: period.start, endMs: period.end, clock: state.clock }).average;
}

function rangeText(p) {
    return t('report.dateRange', { from: state.clock.dayLabel(p.start), to: state.clock.dayLabel(p.end) });
}

// Chamado pelo relatório a cada carregamento e redesenho (tema, unidade, idioma)
export function renderCompare({ readings, period }) {
    if (!$('compare')) return;
    current = { summary: periodSummary(readings, period, state.lastInsulin?.available ? state.lastInsulin.average : null), period };
    syncControls();
    if (wanted) loadOther();
    else setText('compare-status', '');
}

async function loadOther() {
    const c = state.client;
    if (!c || !current) return;
    const id = runs.next();
    controller?.abort();
    controller = new AbortController();
    let other;
    try {
        other = otherPeriod(current.period);
    } catch (err) {
        setText('compare-status', err.message);
        $('compare-body')?.replaceChildren();
        return;
    }
    setText('compare-subtitle', t('compare.subtitle', { now: rangeText(current.period), before: rangeText(other) }));
    const key = `${other.start}-${other.end}`;
    if (cached?.key === key) return paint(cached.before);
    if (loading === key) return; // já está vindo (um redesenho não recomeça a busca)
    loading = key;
    setText('compare-status', t('compare.loading'));
    try {
        const { entries, treatments, profiles } = await fetchPeriodData(c, { start: other.start, end: other.end, signal: controller.signal });
        if (!runs.isCurrent(id) || c !== state.client) return;
        const readings = dedupeReadings(normalizeEntries(entries.entries, state.clock));
        const before = periodSummary(readings, other, insulinAverage(treatments ? dedupeTreatments(treatments.treatments) : null, profiles, other));
        cached = { key, before };
        paint(before);
    } catch (err) {
        if (err?.aborted || !runs.isCurrent(id)) return;
        setText('compare-status', t('compare.failed', { reason: err.message }));
        $('compare-body')?.replaceChildren();
    } finally {
        if (loading === key) loading = null;
    }
}

// Busca o outro período na primeira vez que o cartão aparece (ou ao abrir a impressão)
function want() {
    if (wanted) return;
    wanted = true;
    loadOther();
}

function paint(before) {
    if (before.glucose.count === 0) {
        setText('compare-status', t('compare.noData'));
        $('compare-body')?.replaceChildren();
        return;
    }
    if (before.coverage < MIN_COMPARE_COVERAGE) {
        setText('compare-status', t('compare.lowCoverage', { pct: dec(before.coverage, 0), min: MIN_COMPARE_COVERAGE }));
        $('compare-body')?.replaceChildren();
        return;
    }
    const rows = compareRows(current.summary, before);
    const better = rows.filter(r => r.trend === 'better').length;
    const worse = rows.filter(r => r.trend === 'worse').length;
    setText('compare-status', t('compare.verdict', { better, worse }));
    $('compare-body')?.replaceChildren(table(
        [[t('compare.metric')], [t('compare.before'), 1], [t('compare.now'), 1], [t('compare.change'), 1], [t('compare.result')]],
        rows.map(r => h('tr', {},
            td(t(LABELS[r.key]), false), td(fmt(r.kind, r.before)), td(fmt(r.kind, r.now)),
            h('td', { className: `num ${TONE[r.trend]}` }, fmt(r.kind, r.delta, true)),
            h('td', { className: TONE[r.trend] }, t(TREND[r.trend]))))
    ));
}

function syncControls() {
    const c = choice();
    if ($('compare-mode')) $('compare-mode').value = c.mode;
    show('compare-dates', c.mode === 'custom');
    if (c.mode === 'custom') {
        if ($('compare-start') && !$('compare-start').value) $('compare-start').value = c.start;
        if ($('compare-end') && !$('compare-end').value) $('compare-end').value = c.end;
    }
}

export function initCompare() {
    $('compare-mode')?.addEventListener('change', e => {
        const c = { ...choice(), mode: e.target.value };
        // datas escolhidas começam no período anterior (dá para ajustar a partir dele)
        if (c.mode === 'custom' && !c.start && current) {
            const prev = previousPeriod(current.period, state.clock);
            c.start = state.clock.dayKey(prev.start);
            c.end = state.clock.dayKey(prev.end);
            $('compare-start').value = c.start;
            $('compare-end').value = c.end;
        }
        local.setJson(KEY, c);
        syncControls();
        loadOther();
    });
    const card = $('compare');
    if (card && typeof IntersectionObserver === 'function') {
        new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) want(); }, { rootMargin: '300px' }).observe(card);
    } else {
        wanted = true;
    }
    $('print-open')?.addEventListener('click', want);
    $('compare-go')?.addEventListener('click', () => {
        local.setJson(KEY, { mode: 'custom', start: $('compare-start').value, end: $('compare-end').value });
        loadOther();
    });
    onReset(() => {
        runs.cancel();
        controller?.abort();
        current = null;
        cached = null;
        loading = null;
        setText('compare-status', '');
        setText('compare-subtitle', '');
        $('compare-body')?.replaceChildren();
    });
}

