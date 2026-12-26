// Cartões de ajuste do Relatório: resposta às refeições, madrugada e basal, correções e
// sensibilidade, e rodízio dos locais de aplicação. Os cálculos ficam em ../meals.js,
// ../overnight.js, ../corrections.js e ../sites.js. Todos descrevem o que aconteceu: nenhum sugere dose.
import { $, h, show, chartTheme } from '../dom.js';
import { state } from '../state.js';
import { t, K } from '../i18n.js';
import { fmtBg, unitLabel, dec, toDisplay, isMmol } from '../units.js';
import { detectInterval } from '../stats.js';
import { mealReport } from '../meals.js';
import { overnightReport, DRIFT_MGDL_H, MORNING_RISE } from '../overnight.js';
import { correctionReport, EFFECT_HOURS } from '../corrections.js';
import { siteReport } from '../sites.js';
import { detectLoop } from '../insulin.js';
import { activeProfile } from '../forecast.js';
import { iobCurve } from '../today.js';
import { curveOptions } from './insulinCurve.js';
import { replaceChart, axisTitle } from './charts.js';
import { withAlpha } from '../palette.js';
import { stat, stats, table, td } from './blocks.js';
import { bodyMap, siteText } from './sites.js';
import { cardStatus, MIN_SITE_DOSES } from '../dataCheck.js';
import { setNeeds, markInsufficient, lackingText } from './dataCheckCard.js';

const MEAL_NAMES = { breakfast: K('meals.breakfast'), morningSnack: K('meals.morningSnack'), lunch: K('meals.lunch'), snack: K('meals.snack'), dinner: K('meals.dinner'), supper: K('meals.supper'), late: K('meals.late') };
const PART_NAMES = { night: K('corrections.night'), morning: K('corrections.morning'), afternoon: K('corrections.afternoon'), evening: K('corrections.evening') };
const dash = '—';
const bg = v => (v === null || !isFinite(v) ? dash : fmtBg(v));
// Diferença de glicose com sinal ("+62", "−14"), na unidade da tela
const delta = v => (v === null || !isFinite(v) ? dash : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtBg(Math.abs(v))}`);
const pct = v => (v === null || !isFinite(v) ? dash : `${dec(v, 0)}%`);
const empty = text => h('p', { className: 'custom-empty' }, text);
// Mínimo de cada cartão para mostrar um resultado
export const MIN_MEALS = 5;
export const MIN_NIGHTS = 5;
export const MIN_CORRECTIONS = 3;

// Linha "Usa: …" e o mínimo do cartão. Sem o registro de que depende ou abaixo do mínimo, o corpo vira
// a explicação do que falta (e o cartão sai da impressão). Devolve true quando há o que mostrar.
function gateCard({ card, needsId, body, chart, uses, detail, count, min, needs, soft = [], fewText }) {
    const inventory = state.lastInventory;
    const c = cardStatus({ count, min, needs, soft, inventory });
    setNeeds(needsId, uses, detail, c.status, c.weak, inventory);
    const blocked = c.status === 'few' || c.status === 'missing';
    markInsufficient(card, blocked);
    if (blocked) {
        $(body)?.replaceChildren(empty(c.status === 'missing' ? lackingText(c.lacking, inventory) : fewText));
        if (chart) {
            replaceChart(chart, null);
            show(`${chart}-chart-wrap`, false);
        }
    }
    return !blocked;
}
// Aviso de loop (detectLoop): com o nome dele, ou só que há basais temporárias ou microbolus
const loopNote = (loop, named, unnamed) => (loop.name ? t(named, { loop: loop.name }) : t(unnamed));
// Sensibilidade (mg/dL por U) na unidade da tela
const isfText = v => (v === null || !isFinite(v) ? dash : t('adjust.isf', { value: isMmol() ? dec(toDisplay(v), 1) : Math.round(v), unit: unitLabel() }));

// Chamado pelo relatório a cada carregamento e redesenho
export function renderAdjustCards({ readings, period }) {
    const treatments = state.lastTreatments;
    const ctx = { readings, treatments, startMs: period.start, endMs: period.end, clock: state.clock };
    const loop = treatments ? detectLoop(treatments) : null;
    renderMeals(ctx);
    renderOvernight(ctx, loop);
    renderCorrections(ctx, loop);
    renderSites(ctx);
    // Cartões que só dizem de que dependem (o cálculo deles já trata a falta de dados)
    const inventory = state.lastInventory;
    const items = inventory?.items ?? {};
    const insulin = cardStatus({ count: 1, min: 0, needs: ['bolus'], soft: ['basal', 'carbs'], inventory });
    setNeeds('insulin-needs', K('needs.usesInsulin'), '', insulin.status, insulin.weak, inventory);
    const sensor = cardStatus({ count: 1, min: 0, soft: ['meters', 'sensorChanges'], inventory });
    setNeeds('sensor-needs', K('needs.usesSensor'), t('needs.detailSensor', { meters: items.meters?.count ?? 0, changes: items.sensorChanges?.count ?? 0 }),
        sensor.status, sensor.weak, inventory);
    setNeeds('compare-needs', K('needs.usesCompare'));
}

// ---------- Refeições ----------
function renderMeals(ctx) {
    const r = ctx.treatments ? mealReport(ctx) : null;
    const count = r?.responses.length ?? 0;
    if (!gateCard({
        card: 'meals', needsId: 'meals-needs', body: 'meals-body', chart: 'meals', uses: K('needs.usesMeals'),
        detail: t('needs.detailMeals', { count, min: MIN_MEALS }), count, min: MIN_MEALS, needs: ['carbs'], soft: ['bolus'],
        fewText: count ? t('meals.few', { count, min: MIN_MEALS }) : r?.meals ? t('meals.noReadings', { count: r.meals }) : t('meals.none')
    })) return;
    if (!r.groups.length) {
        $('meals-body')?.replaceChildren(empty(r.meals ? t('meals.noReadings', { count: r.meals }) : t('meals.none')));
        replaceChart('meals', null);
        show('meals-chart-wrap', false);
        return;
    }
    show('meals-chart-wrap', true);
    $('meals-body')?.replaceChildren(table(
        [[t('meals.group')], [t('meals.count'), 1], [t('meals.carbs'), 1], [t('meals.bolus'), 1], [t('meals.before', { unit: unitLabel() }), 1],
            [t('meals.rise'), 1], [t('meals.peakAt'), 1], [t('meals.at2h', { unit: unitLabel() }), 1], [t('meals.above180', { limit: fmtBg(180) }), 1], [t('meals.low', { limit: fmtBg(70) }), 1]],
        r.groups.map(g => h('tr', {},
            td(t(MEAL_NAMES[g.key]), false), td(String(g.count)), td(t('unit.g', { v: Math.round(g.carbs) })),
            td(g.bolus ? t('unit.u', { v: dec(g.bolus, 1) }) : dash), td(bg(g.before)),
            h('td', { className: `num ${g.rise >= 80 ? 'tone-warn' : ''}` }, delta(g.rise)),
            td(t('time.minutes', { min: Math.round(g.peakMin) })), td(bg(g.at2h)),
            h('td', { className: `num ${g.above180at2h >= 50 ? 'tone-warn' : ''}` }, pct(g.above180at2h)),
            h('td', { className: `num ${g.lowPct >= 15 ? 'tone-bad' : ''}` }, pct(g.lowPct))))
    ));
    const theme = chartTheme();
    // uma cor fixa por grupo: o mesmo grupo tem a mesma cor em qualquer período
    const colors = { breakfast: theme.accent, morningSnack: theme.ok, lunch: theme.series2, snack: theme.warn, dinner: theme.bad, supper: theme.label, late: theme.faint };
    replaceChart('meals', $('meals-chart'), {
        type: 'line',
        data: {
            datasets: r.groups.map(g => ({
                label: t(MEAL_NAMES[g.key]), data: g.curve.map(c => ({ x: c.min, y: c.delta === null ? null : isMmol() ? toDisplay(c.delta) : c.delta })),
                borderColor: colors[g.key], backgroundColor: colors[g.key], borderWidth: 2, pointRadius: 0, tension: 0.3, spanGaps: false
            }))
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
            plugins: {
                legend: { position: 'bottom', labels: { color: theme.label, boxWidth: 12 } },
                tooltip: { callbacks: { title: items => t('meals.afterMin', { min: items[0].raw.x }), label: c => ` ${c.dataset.label}: ${delta(r.groups[c.datasetIndex].curve[c.dataIndex].delta)}` } }
            },
            scales: {
                x: { type: 'linear', min: 0, max: 240, grid: { color: theme.grid }, ticks: { color: theme.label, stepSize: 60, callback: v => `${v / 60} h` }, title: axisTitle(t('meals.xAxis'), theme) },
                y: { grid: { color: c => (c.tick.value === 0 ? theme.label : theme.grid) }, ticks: { color: theme.label }, title: axisTitle(t('meals.yAxis', { unit: unitLabel() }), theme) }
            }
        }
    });
}

// ---------- Madrugada ----------
function renderOvernight(ctx, loop) {
    const r = ctx.treatments ? overnightReport({ ...ctx, stepMs: detectInterval(ctx.readings) }) : null;
    const count = r?.clean ?? 0;
    if (!gateCard({
        card: 'overnight', needsId: 'overnight-needs', body: 'overnight-body', chart: 'overnight', uses: K('needs.usesOvernight'),
        detail: t('needs.detailNights', { count, total: r?.nights ?? 0, min: MIN_NIGHTS }), count, min: MIN_NIGHTS, needs: ['carbs', 'bolus'],
        fewText: count ? t('overnight.few', { count, min: MIN_NIGHTS }) : r?.nights ? t('overnight.noneClean', { count: r.nights }) : t('overnight.noNights')
    })) {
        // poucas noites: diz por que as outras ficaram de fora e lista cada uma
        if (r?.nights) $('overnight-body')?.append(h('p', { className: 'hint mt' }, outText(r)), nightList(r));
        return;
    }
    if (!r.clean) {
        $('overnight-body')?.replaceChildren(empty(r.nights ? t('overnight.noneClean', { count: r.nights }) : t('overnight.noNights')));
        replaceChart('overnight', null);
        show('overnight-chart-wrap', false);
        return;
    }
    show('overnight-chart-wrap', true);
    const rate = r.medianPerHour;
    const trend = rate >= DRIFT_MGDL_H ? t('overnight.rises', { v: delta(rate) })
        : rate <= -DRIFT_MGDL_H ? t('overnight.falls', { v: delta(rate) }) : t('overnight.stable', { v: delta(rate) });
    const dawn = r.secondHalf !== null && r.secondHalf - (r.firstHalf ?? 0) >= 20 ? t('overnight.dawn', { v: delta(r.secondHalf) }) : '';
    $('overnight-body')?.replaceChildren(
        stats(
            stat(t('overnight.cleanNights'), t('overnight.cleanOf', { clean: r.clean, total: r.nights }), outText(r)),
            stat(t('overnight.change'), t('overnight.perHour', { v: delta(rate) }), t('overnight.startEnd', { start: bg(r.meanStart), end: bg(r.meanEnd), unit: unitLabel() })),
            stat(t('overnight.halves'), `${delta(r.firstHalf)} · ${delta(r.secondHalf)}`, t('overnight.halvesHint')),
            stat(t('overnight.risingFalling'), `${pct(r.rising)} · ${pct(r.falling)}`, t('overnight.risingFallingHint', { v: fmtBg(DRIFT_MGDL_H) })),
            stat(t('overnight.lowNights'), pct(r.lowNights), t('overnight.lowNightsHint', { limit: fmtBg(70) })),
            stat(t('overnight.morning'), r.morning.count ? t('overnight.cleanOf', { clean: r.morning.rose, total: r.morning.count }) : dash,
                r.morning.count ? t('overnight.morningHint', { limit: fmtBg(MORNING_RISE), v: delta(r.morning.median) }) : t('overnight.morningNone'))
        ),
        h('p', { className: 'mt' }, [trend, dawn, loop ? loopNote(loop, K('overnight.loop'), K('overnight.loopNoName')) : ''].filter(Boolean).join(' ')),
        h('p', { className: 'hint mt' }, [t('overnight.window'), r.lateStarts ? t('overnight.lateStarts', { count: r.lateStarts }) : '', r.earlyEnds ? t('overnight.earlyEnds', { count: r.earlyEnds }) : ''].filter(Boolean).join(' ')),
        nightList(r)
    );
    const theme = chartTheme();
    const y = v => (v === null ? null : toDisplay(v));
    const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    replaceChart('overnight', $('overnight-chart'), {
        type: 'line',
        data: {
            datasets: [
                { label: 'q75', data: r.curve.map(c => ({ x: c.min, y: y(c.q75) })), borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: withAlpha(theme.accent, 0.18) },
                { label: 'q25', data: r.curve.map(c => ({ x: c.min, y: y(c.q25) })), borderWidth: 0, pointRadius: 0, fill: false },
                { label: t('overnight.median'), data: r.curve.map(c => ({ x: c.min, y: y(c.median) })), borderColor: theme.accent, borderWidth: 2.5, pointRadius: 0, tension: 0.3 }
            ]
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
            plugins: { legend: { display: false }, tooltip: { filter: i => i.datasetIndex === 2, callbacks: { title: items => hhmm(items[0].raw.x), label: c => ` ${t('overnight.median')}: ${bg(r.curve[c.dataIndex].median)} ${unitLabel()}` } } },
            scales: {
                x: { type: 'linear', min: 0, max: Math.max(360, ...r.curve.filter(c => c.median !== null).map(c => Math.ceil(c.min / 60) * 60)), grid: { color: theme.grid }, ticks: { color: theme.label, stepSize: 60, callback: v => hhmm(v) } },
                y: { grid: { color: theme.grid }, ticks: { color: theme.label }, title: axisTitle(t('chart.glucoseAxis', { unit: unitLabel() }), theme) }
            }
        }
    });
}

// Quantas noites ficaram de fora e por quê ("As outras 10 ficaram de fora: 9 por insulina…")
function outText(r) {
    const out = r.nights - r.clean;
    if (!out) return t('overnight.allUsed');
    const reasons = [
        r.skipped.food && t('overnight.outFood', { count: r.skipped.food }),
        r.skipped.bolus && t('overnight.outBolus', { count: r.skipped.bolus }),
        r.skipped.sensor && t('overnight.outSensor', { count: r.skipped.sensor })
    ].filter(Boolean);
    return t('overnight.outAll', { count: out, reasons: reasons.join(', ') });
}

// Cada madrugada: usada (com a variação) ou fora (com o primeiro carboidrato ou bolus, ou o sensor)
function nightList(r) {
    const time = ms => state.clock.timeLabel(ms);
    // "+2/h, desde 01:30 · até 05:20 · manhã: +12 até 07:40"
    const used = n => [
        n.from > n.day ? t('overnight.since', { v: delta(n.perHour), time: time(n.from) }) : t('overnight.perHour', { v: delta(n.perHour) }),
        n.to < n.day + 6 * 3600e3 && t('overnight.until', { time: time(n.to) }),
        n.morning && t('overnight.morningItem', { v: delta(n.morning.rise), time: time(n.morning.until) })
    ].filter(Boolean).join(' · ');
    const why = n => (n.clean ? used(n)
        : n.meal ? t('overnight.reasonFood', { g: Math.round(n.meal.carbs), time: time(n.meal.at) })
            : n.dose ? t('overnight.reasonBolus', { u: dec(n.dose.insulin, n.dose.insulin % 1 ? 1 : 0), time: time(n.dose.at) })
                : t('overnight.reasonSensor', { pct: dec(n.coverage * 100, 0) }));
    return h('details', { className: 'table-toggle mt' }, h('summary', {}, t('overnight.seeNights')),
        table([[t('overnight.colNight')], [t('overnight.colUsed')], [t('overnight.colWhy')]],
            [...r.all].reverse().map(n => h('tr', { className: n.clean ? '' : 'insulin-muted' },
                td(state.clock.dayLabel(n.day), false), td(n.clean ? t('overnight.usedYes') : t('overnight.usedNo'), false), td(why(n), false)))));
}

// ---------- Correções ----------
function renderCorrections(ctx, loop) {
    const profiles = state.lastProfiles;
    // parte de 1 U que já agiu em 3 h, pela curva e DIA da insulina ativa (sem DIA no perfil: 5 h)
    const { curve, peak } = curveOptions();
    // A conta depende da curva (quanto de cada correção já agiu em 3 h): sem a escolha, não há padrão
    if (curve === null) {
        state.lastCorrections = null;
        markInsufficient('corrections', true);
        $('corrections-needs')?.replaceChildren();
        $('corrections-body')?.replaceChildren(empty(t('corrections.needsCurve')));
        return;
    }
    const dia = activeProfile(profiles, Math.min(ctx.endMs, Date.now()))?.dia;
    const acted = 1 - iobCurve({ doses: [{ at: 0, insulin: 1 }], times: [EFFECT_HOURS * 3600e3], dia: dia > 0 ? dia : 5, curve, peak })[0];
    const r = ctx.treatments ? correctionReport({ ...ctx, isfAt: ms => activeProfile(profiles, ms)?.isf ?? null, acted, stepMs: detectInterval(ctx.readings) }) : null;
    const count = r?.corrections.length ?? 0;
    // para o cartão do perfil (profileCard.js), que mostra a sensibilidade observada ao lado da do perfil
    state.lastCorrections = count >= MIN_CORRECTIONS && r.observed > 0 ? { observed: r.observed, count } : null;
    const skipped = r ? t('corrections.skipped', { food: r.skipped.food, stacked: r.skipped.stacked, low: r.skipped.low, sensor: r.skipped.sensor, rose: r.skipped.rose, limit: fmtBg(150), rise: fmtBg(20) }) : '';
    const actedPct = r ? dec(r.acted * 100, 0) : '';
    if (!gateCard({
        card: 'corrections', needsId: 'corrections-needs', body: 'corrections-body', uses: K('needs.usesCorrections'),
        detail: t('needs.detailCorrections', { count, min: MIN_CORRECTIONS }), count, min: MIN_CORRECTIONS, needs: ['bolus', 'carbs'],
        fewText: count ? t('corrections.few', { count, min: MIN_CORRECTIONS }) : t('corrections.none')
    })) {
        if (r) $('corrections-body')?.append(h('p', { className: 'hint mt' }, skipped));
        return;
    }
    if (!r.corrections.length) {
        $('corrections-body')?.replaceChildren(empty(t('corrections.none')), h('p', { className: 'hint mt' }, skipped));
        return;
    }
    const verdict = r.ratio === null ? ''
        : r.ratio < 0.7 ? t('corrections.less', { pct: dec((1 - r.ratio) * 100, 0) })
            : r.ratio > 1.3 ? t('corrections.more', { pct: dec((r.ratio - 1) * 100, 0) }) : t('corrections.close');
    const recent = [...r.corrections].reverse().slice(0, 8);
    $('corrections-body')?.replaceChildren(
        stats(
            stat(t('corrections.count'), String(r.corrections.length), skipped),
            stat(t('corrections.observed'), isfText(r.observed), t('corrections.observedHint', { pct: actedPct })),
            stat(t('corrections.profile'), isfText(r.profile), r.profile ? t('corrections.profileHint') : t('corrections.noProfile'))
        ),
        verdict || loop ? h('p', { className: 'mt' }, [verdict, loop ? loopNote(loop, K('corrections.loop'), K('corrections.loopNoName')) : ''].filter(Boolean).join(' ')) : null,
        h('div', { className: 'custom-section-title' }, t('corrections.byPart')),
        table([[t('corrections.part')], [t('corrections.count'), 1], [t('corrections.observed'), 1], [t('corrections.profile'), 1], [t('corrections.lows', { limit: fmtBg(70) }), 1]],
            r.parts.map(p => h('tr', { className: p.count ? '' : 'insulin-muted' }, td(t(PART_NAMES[p.key]), false), td(String(p.count)),
                td(p.count ? isfText(p.observed) : t('corrections.noneInPart')), td(isfText(p.profile)),
                h('td', { className: `num ${p.lows ? 'tone-bad' : ''}` }, p.count ? String(p.lows) : dash)))),
        h('div', { className: 'custom-section-title' }, t('corrections.recent')),
        table([[t('corrections.when')], [t('corrections.units'), 1], [t('corrections.start', { unit: unitLabel() }), 1], [t('corrections.after3h', { unit: unitLabel() }), 1], [t('corrections.observed'), 1]],
            recent.map(c => h('tr', {}, td(state.clock.dateTimeLabel(c.at), false), td(t('unit.u', { v: dec(c.units, c.units % 1 ? 1 : 0) })),
                td(bg(c.start)), td(bg(c.end)), h('td', { className: `num ${c.low ? 'tone-bad' : ''}` }, isfText(c.observed)))))
    );
}

// ---------- Rodízio dos locais ----------
function renderSites(ctx) {
    const r = ctx.treatments ? siteReport(ctx.treatments, ctx.readings, ctx) : null;
    const count = r?.placed ?? 0;
    if (!gateCard({
        card: 'site-rotation', needsId: 'site-rotation-needs', body: 'site-rotation-body', uses: K('needs.usesSites'),
        detail: t('needs.detailSites', { count, doses: r?.doses ?? 0, min: MIN_SITE_DOSES }), count, min: MIN_SITE_DOSES, needs: ['sites'],
        fewText: count ? t('siteRotation.few', { count, min: MIN_SITE_DOSES }) : r?.doses ? t('siteRotation.none', { count: r.doses }) : t('siteRotation.noDoses')
    })) return;
    if (!r.placed) {
        $('site-rotation-body')?.replaceChildren(empty(r.doses ? t('siteRotation.none', { count: r.doses }) : t('siteRotation.noDoses')));
        return;
    }
    const used = r.sites.filter(s => s.count);
    const means = used.map(s => s.mean).filter(v => v !== null);
    const overall = means.length ? means.reduce((a, b) => a + b, 0) / means.length : null;
    const marks = Object.fromEntries(used.map(s => [s.site, String(s.count)]));
    // a região mais usada fica em destaque (rodízio pede regiões variadas)
    const top = used.reduce((m, s) => (s.count > (m?.count ?? 0) ? s : m), null);
    // dica de cada região com os números do período (sem isso o mapa diria "sem uso" em todas)
    const tips = Object.fromEntries(r.sites.map(s => [s.site, s.count
        ? t('siteRotation.tip', { count: s.count, share: dec(s.share, 0), last: s.last ? state.clock.shortDayLabel(s.last) : dash })
        : t('siteRotation.tipNone')]));
    const info = h('p', { className: 'sites-map-info hidden', 'aria-live': 'polite' });
    const showInfo = (_site, text) => { info.textContent = text; info.classList.remove('hidden'); };
    $('site-rotation-body')?.replaceChildren(
        h('div', { className: 'sites-body' },
            h('div', { className: 'site-map site-map--small' }, bodyMap({ marks, tips, onInfo: showInfo, repeats: new Set(top && top.share >= 40 ? [top.site] : []), label: t('siteRotation.mapLabel') })),
            h('div', { className: 'sites-info' },
                info,
                h('p', {}, t('siteRotation.summary', { placed: r.placed, doses: r.doses, regions: used.length })),
                top && top.share >= 40 ? h('p', { className: 'tone-warn' }, t('siteRotation.concentrated', { site: siteText(top.site), pct: dec(top.share, 0) })) : null,
                table([[t('siteRotation.region')], [t('siteRotation.doses'), 1], [t('siteRotation.share'), 1], [t('siteRotation.mean', { unit: unitLabel() }), 1], [t('siteRotation.above180', { limit: fmtBg(180) }), 1], [t('siteRotation.last')]],
                    used.sort((a, b) => b.count - a.count).map(s => h('tr', {},
                        td(siteText(s.site), false), td(String(s.count)), td(pct(s.share)),
                        h('td', { className: `num ${overall !== null && s.mean !== null && s.count >= 3 && s.mean - overall >= 30 ? 'tone-warn' : ''}` }, bg(s.mean)),
                        td(pct(s.above180)), td(s.last ? state.clock.shortDayLabel(s.last) : dash, false)))))));
}
