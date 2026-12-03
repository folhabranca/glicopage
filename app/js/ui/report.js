// Aba "Relatório": busca o período, calcula e desenha.
import { loadingCard } from './loading.js';
import { RANGES, RANGE_KEYS, RANGE_COLORS, LIMITS, classify } from '../config.js';
import { meets, formatTarget, percentToDuration } from '../profiles.js';
import { currentProfile } from './profile.js';
import {
    normalizeEntries, dedupeReadings, detectInterval, summarize,
    reportPeriod, groupByDay, hourlyProfile, heatmapMatrix, cgmEvents, dayNightSummary, dataSufficiency,
    detectCompressions, withoutCompressions, byWearDay, meterComparison, sensorsInPeriod, MIN_MARD_PAIRS, eventsPerWeek
} from '../stats.js';
import { fetchSensorContext } from '../sensorContext.js';
import { fetchPeriodData } from '../periodData.js';
import { dailyInsulin, detectLoop, detectTherapy } from '../insulin.js';
import { CURVES, effectiveDia, peakOf } from '../today.js';
import { curveOptions } from './insulinCurve.js';
import { syncExport } from './exportData.js';
import { dedupeTreatments } from '../daily.js';
import { renderReportGrid, profileDia } from './reportDays.js';
import { renderInsulinCard } from './insulinCard.js';
import { renderCompare } from './compareCard.js';
import { renderAdjustCards } from './adjustCards.js';
import { renderDataCheck } from './dataCheckCard.js';
import { dataInventory } from '../dataCheck.js';
import { activeProfile } from '../forecast.js';
import { renderDistributionCards } from './distributionCards.js';
import { renderPatterns } from './patternsCard.js';
import { renderProfileCard } from './profileCard.js';
import { renderLoopCard } from './loopCard.js';
import { fetchLoopStatus, loopUsage } from '../loopUsage.js';
import { glucosePatterns } from '../patterns.js';
import { fmtBg, rangeLabel, rangeText, zoneName, hasTightBand, unitLabel, isMmol, dec, decAuto, MGDL_PER_MMOL } from '../units.js';
import { $, h, setText, show, chartTheme } from '../dom.js';
import { state, onRedraw, onReset, sequencer } from '../state.js';
import { showNotice, hideNotice } from './notice.js';
import { replaceChart, displaySeries, pointColor, glucoseAxis, glucoseTooltip, zonesPlugin, axisTitle, hourLabels, hourLabel } from './charts.js';
import { withAlpha, rangeFill, shade, TIGHT_SHADE } from '../palette.js';
import { t, K, fmtInt, locale, weekOrder } from '../i18n.js';
import { weekdayName } from './dayView.js';
import { stat, stats, table, td } from './blocks.js';

// Abre um dia na aba Diário (ui/daily.js escuta)
const openDay = key => document.dispatchEvent(new CustomEvent('glicopage:open-day', { detail: { key } }));

const BADGE = 'badge ';
const TONE = { good: 'ok', neutral: '', warn: 'warn', bad: 'bad' };

const loads = sequencer();
let inflight = null; // AbortController do carregamento em andamento

function cancelInflight() {
    inflight?.abort();
    inflight = null;
}

// Barra do aviso de carregamento: leituras pesam 3, tratamentos 1 (são bem menos dados)
const loading = loadingCard('report', 'page-report', K('loading.report'));
const setProgress = loading.progress;

function showBusy(on, days = null) {
    loading.show(on, days ? t('report.loadingDays', { count: days }) : t('ui.report-loading-title'));
    if ($('period-reload')) $('period-reload').disabled = on;
}

// Esconde os números do relatório, mantendo cabeçalho e filtro de período
function clearReport(subtitle) {
    state.lastPeriod = null;
    state.lastReadings = null;
    state.lastSensorContext = null;
    state.lastInsulin = null;
    state.lastTreatments = null;
    state.lastProfiles = null;
    state.lastCorrections = null;
    state.lastLoop = null;
    $('page-report')?.classList.add('no-data');
    syncExport();
    setText('report-period', subtitle);
    for (const id of ['paper-period', 'paper-source', 'paper-targets', 'paper-ranges', 'paper-therapy']) setText(id, '');
    document.dispatchEvent(new CustomEvent('glicopage:reset'));
}

onReset(() => {
    loads.cancel();
    cancelInflight();
    showBusy(false);
    clearReport(t('insulinCard.waiting'));
    show('page-report', false);
});

// Busca o período selecionado e desenha o relatório.
// Cliques rápidos: só a requisição MAIS RECENTE desenha (as anteriores são descartadas).
export async function loadReport() {
    const client = state.client;
    if (!client) {
        showNotice(t('report.connectFirst'));
        return;
    }
    let period;
    try {
        period = reportPeriod({
            days: state.periodDays,
            customStart: $('period-start').value,
            customEnd: $('period-end').value,
            maxDays: LIMITS.maxPeriodDays,
            clock: state.clock
        });
    } catch (err) {
        // Período inválido: avisa e mantém o relatório atual na tela
        showNotice(err.message);
        return;
    }

    state.reportClient = client;
    // Um novo carregamento cancela as requisições do anterior (cliques rápidos não gastam rede)
    cancelInflight();
    const controller = new AbortController();
    inflight = controller;
    const id = loads.next();
    showBusy(true, period.days);
    hideNotice();
    try {
        // Tratamentos (insulina, carboidratos, trocas de sensor, glicosímetro) e perfis em paralelo:
        // falha aqui não impede o relatório, só deixa as seções correspondentes sem dados
        // Status do loop (API v3, só data e aparelho): só quando os tratamentos mostram um loop
        const statusEnd = Math.min(period.end, Date.now());
        const { entries: result, treatments, profiles, extra } = await fetchPeriodData(client, {
            start: period.start, end: period.end, signal: controller.signal,
            onProgress: f => { if (loads.isCurrent(id)) setProgress(f); },
            afterTreatments: tr => Promise.all([
                fetchSensorContext(client, period.start, period.end, controller.signal, tr ? tr.treatments : null),
                tr && detectLoop(tr.treatments)
                    ? fetchLoopStatus(client, period.start, statusEnd, { signal: controller.signal }).catch(err => { if (err?.aborted) throw err; return null; })
                    : null
            ]).then(([sensorContext, loopStatus]) => ({ sensorContext, loopStatus }))
        });
        const sensorContext = extra?.sensorContext ?? null;
        if (!loads.isCurrent(id) || client !== state.client) return;
        const readings = normalizeEntries(result.entries, state.clock);
        if (!readings.length) {
            clearReport(t('report.noReadingsSubtitle'));
            showNotice(t('report.noReadings'), 'info');
            return;
        }
        state.lastPeriod = period;
        state.lastReadings = dedupeReadings(readings);
        state.lastSensorContext = sensorContext;
        state.lastTreatments = treatments ? dedupeTreatments(treatments.treatments) : null;
        state.lastProfiles = profiles;
        state.lastLoop = state.lastTreatments ? loopUsage({ statusTimes: extra?.loopStatus ?? null, treatments: state.lastTreatments, start: period.start, end: statusEnd }) : null;
        // Calculado uma vez por carregamento (tema/unidade só redesenham)
        state.lastInsulin = treatments
            ? { available: true, ...dailyInsulin({ treatments: treatments.treatments, profiles, startMs: period.start, endMs: period.end, clock: state.clock }) }
            : { available: false };
        renderReport();
        document.body.classList.add('report-drawn');
        warnGaps(result, treatments);
    } catch (err) {
        if (!loads.isCurrent(id) || err?.aborted) return;
        console.error(err);
        clearReport(t('report.loadFailedSubtitle'));
        showNotice(t('report.loadFailed', { reason: err.message || t('daily.unknownError') }));
    } finally {
        if (loads.isCurrent(id)) {
            showBusy(false);
            inflight = null;
        }
    }
}

// Avisa sobre trechos que não puderam ser baixados (o relatório mostra o restante)
function warnGaps({ failed, truncated }, treatments) {
    const fmt = r => t('report.dateRange', { from: state.clock.dayLabel(r.start), to: state.clock.dayLabel(r.end) });
    if (failed.length) {
        showNotice(t('report.gapFailed', { ranges: failed.map(fmt).join('; ') }), 'warn');
    } else if (truncated.length) {
        showNotice(t('report.gapTruncated', { ranges: truncated.map(fmt).join('; ') }), 'warn');
    } else if (treatments?.failed.length) {
        showNotice(t('report.gapTreatmentsFailed', { ranges: treatments.failed.map(fmt).join('; ') }), 'warn');
    } else if (treatments?.truncated.length) {
        showNotice(t('report.gapTreatmentsTruncated', { ranges: treatments.truncated.map(fmt).join('; ') }), 'warn');
    }
}

// Desenha a partir do último período carregado (também usado em tema/unidade/impressão)
function renderReport() {
    const readings = state.lastReadings;
    const period = state.lastPeriod;
    if (!readings || !period) return;

    const values = readings.map(r => r.val);
    const summary = summarize(values);
    const intervalMs = detectInterval(readings);
    const days = groupByDay(readings);
    const hourly = hourlyProfile(readings);

    const sufficiency = dataSufficiency(readings, period.start, period.end, intervalMs);
    const events = cgmEvents(readings, intervalMs);
    const compressions = detectCompressions(readings);
    const withoutComp = compressions.length ? summarize(withoutCompressions(readings, compressions).map(r => r.val)) : null;

    $('page-report')?.classList.remove('no-data');
    renderCards(summary);
    renderDetails(summary, period, sufficiency);
    renderPeriodLabels(period);
    drawCharts(summary, days, hourly);
    renderInsights(summary, hourly, sufficiency, events, compressions, withoutComp);
    renderPatterns(glucosePatterns({ events, days, clock: state.clock }));
    renderSensorQuality(readings, summary, compressions, withoutComp, period);
    // O que existe no período além das leituras: os cartões que dependem disso dizem se dá para concluir
    const profileBasal = (activeProfile(state.lastProfiles)?.basal?.length ?? 0) > 0;
    state.lastInventory = dataInventory({
        coverage: sufficiency.coverage, treatments: state.lastTreatments, profileBasal, sensorContext: state.lastSensorContext,
        startMs: period.start, endMs: period.end, days: sufficiency.days, dayKey: ms => state.clock.dayKey(ms),
        loop: Boolean(state.lastTreatments && detectLoop(state.lastTreatments))
    });
    renderDataCheck(state.lastInventory);
    renderInsulinCard(state.lastInsulin);
    renderLoopCard(state.lastLoop);
    renderAdjustCards({ readings, period });
    renderProfileCard({ profiles: state.lastProfiles, treatments: state.lastTreatments, period });
    renderCompare({ readings, period });
    renderDistributionCards(readings, period, state.clock);
    renderEvents(events, dayNightSummary(readings), period);
    describeCharts(summary, days);
    renderDetailsTable(days);
    renderHeatmap(heatmapMatrix(readings));
    renderReportGrid();
    syncExport();

    show('welcome', false);
    if ($('nav-report')?.getAttribute('aria-selected') === 'true') show('page-report', true);

    // Relatórios extras (custom/) escutam este evento
    document.dispatchEvent(new CustomEvent('glicopage:report', { detail: { readings, period, summary, intervalMs } }));
}

onRedraw(renderReport);

function badge(id, text, tone) {
    const el = setText(id, text);
    if (el) el.className = BADGE + TONE[tone];
}

// Cartões: meta do perfil ativo; média e GMI não têm meta de consenso (Consenso 2023, tabela 2)
function renderCards(s) {
    const goals = currentProfile().targets;
    setText('avg-value', fmtBg(s.mean));
    show('avg-badge', false);

    setText('gmi-value', dec(s.gmi, 1));
    show('gmi-badge', false);
    setText('gmi-note', t('report.gmiNote'));

    setText('cv-value', dec(s.cv, 1));
    targetBadge('cv-badge', 'cv-goal', goals.cv, s.cv, [t('report.stable'), t('report.unstable')]);

    const tir = s.pct.target;
    setText('tir-value', dec(tir, 1));
    // Faixa de glicose e meta de tempo juntas, sem ambiguidade ("70-180 mg/dL" × "70% do dia")
    targetBadge('tir-badge', 'tir-goal', goals.target, tir, [t('report.onTarget'), t('report.belowTarget')], t('report.timeIn', { range: rangeText('target'), unit: unitLabel() }));
}

// Selo verde/âmbar conforme a meta do perfil; sem meta, esconde o selo
function targetBadge(badgeId, noteId, target, value, [okText, missText], prefix = '') {
    const ok = meets(target, value);
    if (prefix) setText(noteId, target ? t('report.goalOfDay', { prefix, goal: formatTarget(target) }) : t('report.noGoalPrefix', { prefix }));
    else setText(noteId, target ? t('report.profileGoal', { goal: formatTarget(target) }) : t('report.noGoal'));
    if (ok === null) {
        show(badgeId, false);
        return;
    }
    show(badgeId, true);
    badge(badgeId, ok ? okText : missText, ok ? 'good' : 'warn');
}

// Valor seguido de unidade dentro de spans que já têm um <span data-unit>
function setValueWithUnit(id, text) {
    const el = $(id);
    if (el && el.firstChild) el.firstChild.textContent = `${text} `;
}

function renderDetails(s, period, sufficiency) {
    setText('sum-readings', fmtInt(s.count));
    setText('sum-coverage', `${dec(sufficiency.coverage, 1)}%`);
    setText('sum-days', period.days);
    // Abaixo de 14 dias / 70% de uso a interpretação não é confiável (Consenso 2019)
    $('sum-days')?.classList.toggle('data-insufficient', !sufficiency.enoughDays);
    $('sum-coverage')?.classList.toggle('data-insufficient', !sufficiency.enoughCoverage);
    const g = s.gri;
    const griEl = setText('sum-gri', t('report.gri', { value: dec(g.value, 0), level: g.label }));
    if (griEl) griEl.className = `kv__val ${g.zone <= 'B' ? 'tone-ok' : g.zone === 'C' ? 'tone-warn' : 'tone-bad'}`;
    setValueWithUnit('sum-sd', fmtBg(s.sd));
    setValueWithUnit('sum-max', fmtBg(s.max));
    setValueWithUnit('sum-min', fmtBg(s.min));
    // Percentual e tempo por dia (Consenso 2023: reportar os dois)
    for (const key of RANGE_KEYS) {
        setText(`share-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, `${dec(s.pct[key], 1)}% · ${percentToDuration(s.pct[key])}`);
    }
    // Alvo estrito: parte da faixa-alvo, numa linha recuada abaixo dela
    const tight = hasTightBand();
    show('share-tight-row', tight);
    if (tight) setText('share-tight', `${dec(s.pct.tight, 1)}% · ${percentToDuration(s.pct.tight)}`);
    const profile = currentProfile();
    const goals = profile.targets;
    const parts = [];
    if (goals.target) parts.push(t('report.goalTarget', { range: rangeText('target'), unit: unitLabel(), goal: formatTarget(goals.target) }));
    if (goals.tight && tight) parts.push(t('report.goalTight', { range: rangeText('tight'), unit: unitLabel(), goal: formatTarget(goals.tight) }));
    if (goals.below) parts.push(t('report.goalBelow', { limit: fmtBg(RANGES.low), goal: formatTarget(goals.below) }));
    if (goals.veryLow) parts.push(t('report.goalBelow', { limit: fmtBg(RANGES.veryLow), goal: formatTarget(goals.veryLow) }));
    setText('ranges-note', parts.length
        ? t('report.goalsNote', { profile: profile.label, goals: parts.join('; '), source: profile.source })
        : t('report.noGoalsNote', { profile: profile.label, source: profile.source }));
}

function renderPeriodLabels(period) {
    const fmt = ms => state.clock.dayLabel(ms);
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dates = { from: fmt(period.start), to: fmt(period.end) };
    const range = state.clock.timeZone && state.clock.timeZone !== browserTz
        ? t('report.periodTz', { ...dates, tz: state.clock.timeZone }) : t('report.period', dates);
    const profile = currentProfile();
    setText('paper-targets', t('report.paperTargets', { profile: profile.label, source: profile.source }));
    const source = t('daily.source', { url: state.client?.baseUrl || '' });
    setText('paper-period', range);
    setText('report-period', range);
    setText('paper-source', source);
    setText('paper-ranges', t('report.paperRanges', { unit: unitLabel(), ranges: RANGE_KEYS.map(k => `${zoneName(k)} ${rangeText(k)}`).join(' · ') }));
    setText('paper-therapy', therapyText());
    // Tipo de tratamento (como no cabeçalho do AGP), na tela e no papel
    const kind = treatmentText();
    setText('paper-treatment', kind ?? '');
    const el = setText('report-therapy', kind ?? '');
    el?.setAttribute('title', t('therapy.how'));
    show('report-therapy', Boolean(kind));
}

// "Tratamento: múltiplas doses de insulina (canetas ou seringas); insulina registrada: Fiasp."
function treatmentText() {
    if (!state.lastTreatments) return null;
    const r = detectTherapy(state.lastTreatments);
    const kind = r.kind === 'loop' ? (r.loopName ? t('therapy.loop', { name: r.loopName }) : t('therapy.loopNoName'))
        : r.kind === 'pump' ? t('therapy.pump') : r.kind === 'pens' ? t('therapy.pens') : t('therapy.unknown');
    const text = r.insulins.length ? t('therapy.withInsulins', { kind, names: r.insulins.join(', '), count: r.insulins.length }) : kind;
    return t('therapy.line', { text });
}

// Premissas para o médico: com que curva a insulina ativa foi calculada (Diário e anexo) e se os
// registros mostram um loop
function therapyText() {
    const { curve, peak } = curveOptions();
    const own = curve === null ? null : peakOf(curve, peak);
    const profile = profileDia(state.lastProfiles);
    const dia = effectiveDia(profile, own);
    const curveName = CURVES[curve]?.short ? t(CURVES[curve].short) : t('report.nightscoutCurve');
    const values = { curve: curveName, peak: own ?? '', dia: decAuto(dia) };
    const insulin = curve === null ? t('report.therapyUnchosen') : own
        ? (profile ? t('report.therapyPeak', values) : t('report.therapyPeakNoDia', values))
        : (profile ? t('report.therapy', values) : t('report.therapyNoDia', values));
    if (!state.lastTreatments) return `${insulin} ${t('report.noTreatmentsLoop')}`;
    const loop = detectLoop(state.lastTreatments);
    if (!loop) return `${insulin} ${t('report.noLoop')}`;
    const pieces = [loop.tempBasals && t('report.tempBasals', { count: loop.tempBasals }), loop.smb && t('report.smbs', { count: loop.smb })].filter(Boolean);
    const what = pieces.length === 2 ? t('careportal.bigBoth', { a: pieces[0], b: pieces[1] }) : pieces[0];
    const name = loop.name ?? t('report.loopUnknown');
    return `${insulin} ${what ? t('report.loopWith', { name, what }) : t('report.loop', { name })}`;
}

// Barras empilhadas na ordem da glicose: a primeira série fica embaixo, então "muito baixo" vai na
// base da coluna e "muito alto" no topo (como no AGP)
function stackedDatasets(rows) {
    return RANGE_KEYS.map(key => ({
        label: rangeLabel(key),
        data: rows.map(pct => (pct ? pct[key] : 0)),
        backgroundColor: rangeFill(key),
        borderColor: RANGE_COLORS[key],
        borderWidth: 1
    }));
}

function percentTooltip() {
    return { callbacks: { label: c => ` ${t('report.pctTip', { name: c.dataset.label, pct: dec(c.raw, 1) })}` } };
}

function drawCharts(s, days, hourly) {
    const theme = chartTheme();
    const hours = hourLabels();

    // 1. Rosca do tempo em cada faixa
    // Anel de dentro: o alvo estrito (TITR), no mesmo ângulo do fim da fatia "no alvo" (a parte mais
    // baixa da faixa-alvo), como a faixa estreita dentro da barra do AGP de 2025
    const order = [...RANGE_KEYS].reverse();
    const datasets = [{
        data: order.map(k => s.pct[k]),
        backgroundColor: order.map(rangeFill),
        hoverBackgroundColor: order.map(k => RANGE_COLORS[k]),
        borderWidth: 0,
        spacing: 2,
        borderRadius: 3,
        weight: 3
    }];
    const tightSlice = order.indexOf('target') + 1;
    if (hasTightBand()) {
        const inner = order.flatMap(k => (k === 'target' ? [Math.max(0, s.pct.target - s.pct.tight), s.pct.tight] : [s.pct[k]]));
        // verde mais escuro e um vão entre os anéis: no mesmo verde e colado, o anel de dentro sumia
        const tight = shade(RANGE_COLORS.target, TIGHT_SHADE);
        const only = inner.map((_, i) => (i === tightSlice ? tight : 'transparent'));
        datasets.push({ data: inner, backgroundColor: 'transparent', hoverBackgroundColor: 'transparent', borderWidth: 0, weight: 0.6 });
        datasets.push({ data: inner, backgroundColor: only, hoverBackgroundColor: only, borderWidth: 0, spacing: 2, borderRadius: 2, weight: 1.6 });
    }
    const TIGHT_RING = 2;
    const sliceName = c => (c.datasetIndex === TIGHT_RING ? rangeLabel('tight') : c.label);
    replaceChart('tir', $('ranges-donut'), {
        type: 'doughnut',
        data: { labels: order.map(rangeLabel), datasets },
        options: {
            maintainAspectRatio: true,
            cutout: '70%',
            plugins: {
                legend: { display: false },
                tooltip: {
                    filter: c => c.datasetIndex === 0 || (c.datasetIndex === TIGHT_RING && c.dataIndex === tightSlice),
                    callbacks: { label: c => ` ${t('report.pctTip', { name: sliceName(c), pct: dec(c.raw, 1) })}` }
                }
            }
        }
    });

    // 2. Perfil 24h no formato do AGP: faixa clara de 5 a 95 %, faixa escura de 25 a 75 % e a
    // mediana por cima. As bordas das faixas não aparecem: só o preenchimento entre elas.
    const p95 = displaySeries(hourly.map(hr => hr.p95));
    const p75 = displaySeries(hourly.map(hr => hr.p75));
    const p50 = displaySeries(hourly.map(hr => hr.p50));
    const p25 = displaySeries(hourly.map(hr => hr.p25));
    const p5 = displaySeries(hourly.map(hr => hr.p5));
    const maxP95 = Math.max(...hourly.map(hr => hr.p95 ?? 0));
    const edge = { borderWidth: 0, pointRadius: 0, pointHitRadius: 6, cubicInterpolationMode: 'monotone' };
    // nomes na legenda: só a mediana e as duas faixas (pelo id da série, que não muda com o idioma)
    const LEGEND = { p50: t('agp.legendMedian'), p25: t('agp.legendIqr'), p5: t('agp.legend90') };
    replaceChart('profile', $('agp-chart'), {
        type: 'line',
        data: {
            labels: hours,
            datasets: [
                { id: 'p95', label: t('agp.p95'), data: p95, ...edge, fill: false },
                { id: 'p5', label: t('agp.p5'), data: p5, ...edge, fill: 0, backgroundColor: withAlpha(theme.accent, 0.1) },
                { id: 'p75', label: t('agp.p75'), data: p75, ...edge, fill: false },
                { id: 'p25', label: t('agp.p25'), data: p25, ...edge, fill: 2, backgroundColor: withAlpha(theme.accent, 0.28) },
                {
                    id: 'p50', label: t('agp.median'), data: p50, borderColor: theme.accent, borderWidth: 3, cubicInterpolationMode: 'monotone',
                    pointBackgroundColor: c => pointColor(c.raw), pointBorderColor: c => pointColor(c.raw),
                    pointRadius: 3, pointHoverRadius: 6, fill: false
                }
            ]
        },
        options: {
            scales: { x: { grid: { color: theme.grid }, ticks: { color: theme.label, font: { size: 10 } } }, y: glucoseAxis(theme, maxP95) },
            plugins: {
                legend: {
                    display: true,
                    labels: {
                        color: theme.label, font: { size: 9 }, boxWidth: 12,
                        generateLabels: chart => Chart.defaults.plugins.legend.labels.generateLabels(chart)
                            .map(item => ({ item, id: chart.data.datasets[item.datasetIndex].id }))
                            .filter(({ id }) => id in LEGEND)
                            .map(({ item, id }) => ({ ...item, text: LEGEND[id], lineWidth: 0, ...(id === 'p50' && { fillStyle: theme.accent }) }))
                    }
                },
                tooltip: glucoseTooltip()
            }
        },
        plugins: [zonesPlugin('targetBand', 9)]
    });

    // 3. TIR diário e 4. TIR por hora
    // tickLabel(i): rótulo do eixo x (no dia a dia, a data sem o ano, na horizontal, pulando as que
    // não cabem; a dica do mouse continua com a data completa)
    const stackedOptions = (title, fontSize, tickLabel = null) => ({
        scales: {
            x: {
                stacked: true, grid: { color: theme.grid },
                ticks: tickLabel
                    ? { color: theme.label, font: { size: fontSize }, maxRotation: 0, autoSkip: true, autoSkipPadding: 8, callback: (_, i) => tickLabel(i) }
                    : { color: theme.label, font: { size: fontSize } }
            },
            y: {
                stacked: true, min: 0, max: 100, grid: { color: theme.grid },
                ticks: { color: theme.label, font: { size: fontSize }, callback: v => `${v}%` },
                title: axisTitle(title, theme)
            }
        },
        // na caixa do mouse, de cima para baixo, como na coluna
        plugins: { legend: { display: false }, tooltip: { ...percentTooltip(), itemSort: (a, b) => b.datasetIndex - a.datasetIndex } }
    });

    replaceChart('dailyTir', $('days-chart'), {
        type: 'bar',
        data: { labels: days.map(d => d.label), datasets: stackedDatasets(days.map(d => d.pct)) },
        // clique numa barra: abre o dia no Diário
        options: { ...stackedOptions(t('report.pctOfDay'), 10, i => days[i].shortLabel), onClick: (_, els) => { if (els.length) openDay(days[els[0].index].key); }, onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : ''; } }
    });

    replaceChart('hourlyTir', $('hours-chart'), {
        type: 'bar',
        data: { labels: hours, datasets: stackedDatasets(hourly.map(hr => hr.pct)) },
        options: stackedOptions(t('report.distribution'), 9)
    });
}

// Análises na ordem recomendada: dados suficientes → hipoglicemia (prioridade, Consenso 2019 e
// consenso latino-americano 2025) → tempo no alvo → hiperglicemia → variabilidade → demais.
// Metas sempre do perfil ativo; sem meta na fonte, o texto apenas descreve o valor.
function renderInsights(s, hourly, sufficiency, events, compressions = [], withoutComp = null) {
    const strengths = [];
    const concerns = [];
    const u = unitLabel();
    const profile = currentProfile();
    const goals = profile.targets;
    const tbr = s.pct.low + s.pct.veryLow;
    const tar = s.pct.high + s.pct.veryHigh;
    const lowTxt = `${fmtBg(RANGES.low)} ${u}`;
    const veryLowTxt = `${fmtBg(RANGES.veryLow)} ${u}`;
    const veryHighTxt = `${fmtBg(RANGES.veryHigh)} ${u}`;
    const judge = (target, value, okItem, missItem, neutralItem) => {
        const ok = meets(target, value);
        if (ok === true) strengths.push(okItem);
        else if (ok === false) concerns.push(missItem);
        else if (neutralItem) strengths.push(neutralItem);
    };
    const goal = target => formatTarget(target);

    // 1. Dados suficientes
    if (!sufficiency.ok) {
        concerns.push([t('insight.insufficientTitle'), t('insight.insufficient', { count: Math.round(sufficiency.days), days: dec(sufficiency.days, 0), pct: dec(sufficiency.coverage, 0) })]);
    }

    // 2. Hipoglicemia
    const tbrValues = { pct: dec(tbr, 1), duration: percentToDuration(tbr), limit: lowTxt, goal: goal(goals.below) };
    judge(goals.below, tbr,
        [t('insight.belowOkTitle'), t('insight.belowGoal', tbrValues)],
        [t('insight.belowMissTitle'), t('insight.belowMiss', tbrValues)],
        [t('insight.belowTitle'), t('insight.below', tbrValues)]);
    const veryLowValues = { limit: veryLowTxt, pct: dec(s.pct.veryLow, 1), duration: percentToDuration(s.pct.veryLow), goal: goal(goals.veryLow) };
    judge(goals.veryLow, s.pct.veryLow,
        [t('insight.veryLowOkTitle', veryLowValues), t('insight.veryLowOk', veryLowValues)],
        [t('insight.veryLowMissTitle', veryLowValues), t('insight.veryLowMiss', veryLowValues)]);
    if (compressions.length && withoutComp) {
        const tbrNoComp = withoutComp.pct.low + withoutComp.pct.veryLow;
        concerns.push([t('insight.compressionTitle'), t('insight.compression', { count: compressions.length, limit: lowTxt, without: dec(tbrNoComp, 1), with: dec(tbr, 1) })]);
    }
    if (events.hypoExtended.length) {
        concerns.push([t('insight.hypoLongTitle'), t('insight.hypoLong', { count: events.hypoExtended.length, limit: `${fmtBg(70)} ${u}` })]);
    }

    // 3. Tempo no alvo
    const tirValues = { pct: dec(s.pct.target, 1), duration: percentToDuration(s.pct.target), range: `${rangeText('target')} ${u}`, goal: goal(goals.target) };
    judge(goals.target, s.pct.target,
        [t('insight.tirOkTitle'), t('insight.tirOk', tirValues)],
        [t('insight.tirMissTitle'), t('insight.tirMiss', tirValues)],
        [t('insight.tirTitle'), t('insight.tir', tirValues)]);

    // 4. Hiperglicemia
    const tarValues = { pct: dec(tar, 1), duration: percentToDuration(tar), limit: `${fmtBg(RANGES.high)} ${u}`, goal: goal(goals.above) };
    judge(goals.above, tar,
        [t('insight.aboveOkTitle'), t('insight.aboveOk', tarValues)],
        [t('insight.aboveMissTitle'), t('insight.aboveMiss', tarValues)]);
    const veryHighValues = { limit: veryHighTxt, pct: dec(s.pct.veryHigh, 1), duration: percentToDuration(s.pct.veryHigh), goal: goal(goals.veryHigh) };
    judge(goals.veryHigh, s.pct.veryHigh,
        [t('insight.veryHighOkTitle', veryHighValues), t('insight.veryHighOk', veryHighValues)],
        [t('insight.veryHighMissTitle', veryHighValues), t('insight.veryHighMiss', veryHighValues)]);
    if (events.hyperExtended.length) {
        concerns.push([t('insight.hyperLongTitle'), t('insight.hyperLong', { count: events.hyperExtended.length, limit: `${fmtBg(250)} ${u}` })]);
    }

    // 5. Variabilidade
    const cvValues = { cv: dec(s.cv, 1), goal: goal(goals.cv) };
    judge(goals.cv, s.cv,
        [t('insight.cvOkTitle'), t('insight.cvOk', cvValues)],
        [t('insight.cvMissTitle'), t('insight.cvMiss', cvValues)],
        [t('insight.cvTitle'), t('insight.cv', cvValues)]);

    // 6. Alvo estrito (métrica secundária)
    const tightValues = { pct: dec(s.pct.tight, 1), range: `${rangeText('tight')} ${u}`, goal: goal(goals.tight) };
    judge(goals.tight, s.pct.tight,
        [t('insight.tightOkTitle'), t('insight.tightOk', tightValues)],
        [t('insight.tightMissTitle'), t('insight.tightMiss', tightValues)],
        [t('insight.tightTitle'), t('insight.tight', tightValues)]);

    // 7. GRI (sem meta de consenso; zonas A–E da publicação original)
    const g = s.gri;
    // a divisão em pontos do próprio índice (soma igual ao valor mostrado), mais fácil de ler que porcentagens
    const griPoints = Math.round(g.value);
    const hypoPoints = Math.round(griPoints * g.hypoShare / 100);
    const griSource = griPoints === 0 ? t('insight.griNone')
        : t('insight.griShare', { count: griPoints, hypo: hypoPoints, hyper: griPoints - hypoPoints });
    const griText = t('insight.gri', { value: dec(g.value, 0), level: g.label, zone: g.zone, source: griSource });
    if (g.zone <= 'B') strengths.push([t('insight.griTitle'), griText]);
    else concerns.push([t('insight.griTitle'), griText]);

    // 8. Horários que concentram o problema (comparados com a meta diária do perfil)
    // os 4 horários mais fora da meta, mostrados na ordem do relógio
    const hours = list => list.toSorted((a, b) => a.hour - b.hour).map(x => hourLabel(x.hour)).join(', ');
    if (goals.below) {
        const lowHours = hourly.map((hr, hour) => ({ hour, v: hr.pct ? hr.pct.low + hr.pct.veryLow : 0 }))
            .filter(x => x.v > goals.below.value).sort((a, b) => b.v - a.v).slice(0, 4);
        if (lowHours.length) concerns.push([t('insight.lowHoursTitle'), t('insight.hoursOverGoal', { hours: hours(lowHours), goal: goal(goals.below) })]);
    }
    if (goals.above) {
        const highHours = hourly.map((hr, hour) => ({ hour, v: hr.pct ? hr.pct.high + hr.pct.veryHigh : 0 }))
            .filter(x => x.v > goals.above.value).sort((a, b) => b.v - a.v).slice(0, 4);
        if (highHours.length) concerns.push([t('insight.highHoursTitle'), t('insight.hoursOverGoal', { hours: hours(highHours), goal: goal(goals.above) })]);
    }

    const item = ([title, text], mark, markClass) => h('li', { className: 'insight' },
        h('span', { className: `insight__mark ${markClass}` }, mark),
        title ? h('strong', {}, title) : '', title ? ' ' : '', text);

    $('findings-good')?.replaceChildren(...strengths.map(p => item(p, '✓', 'tone-ok')));
    $('findings-attention')?.replaceChildren(...(concerns.length
        ? concerns.map(w => item(w, '•', 'tone-warn'))
        : [item(['', t('insight.nothing')], '✓', 'tone-ok')]));
}

function renderDetailsTable(days) {
    const td = (cls, ...content) => h('td', { className: cls }, ...content);
    $('days-rows')?.replaceChildren(...days.map(d => h('tr', {},
        td('strong', h('button', { type: 'button', className: 'link-btn', title: t('report.openDay'), onClick: () => openDay(d.key) }, d.label)),
        td('num', fmtBg(d.mean)),
        td('num', `${dec(d.cv, 1)}%`),
        td('num', String(d.count)),
        td('num tone-ok', `${dec(d.pct.target, 1)}%`),
        td('num tone-warn', `${dec(d.pct.high + d.pct.veryHigh, 1)}%`),
        td('num tone-bad', `${dec(d.pct.low + d.pct.veryLow, 1)}%`)
    )));
}

// siglas dos dias (0 = domingo, como a matriz do mapa de calor); as linhas seguem weekOrder
const WEEK_SHORT = [K('weekShort.0'), K('weekShort.1'), K('weekShort.2'), K('weekShort.3'), K('weekShort.4'), K('weekShort.5'), K('weekShort.6')];
// começo de frase: primeira letra maiúscula, pelas regras do idioma
const capital = text => text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1);

function renderHeatmap(matrix) {
    const container = $('heatmap');
    if (!container) return;
    const small = isMmol() ? ' heat--small' : '';
    container.replaceChildren(...weekOrder().map(day => [matrix[day], day]).map(([cells, day]) => h('div', { className: 'heatmap__row' },
        // a sigla em maiúsculas vem do CSS
        h('span', { className: 'heatmap__day' }, t(WEEK_SHORT[day])),
        ...cells.map((cell, hour) => {
            const when = t('heatmap.when', { weekday: capital(weekdayName(day)), time: `${String(hour).padStart(2, '0')}:00` });
            if (!cell.count) return h('span', { className: 'heat heat--none', title: t('heatmap.noData', { when }) }, '-');
            const key = classify(cell.mean);
            return h('span', {
                className: `heat heat--${key}${small}`,
                title: t('heatmap.title', { when, mean: `${fmtBg(cell.mean)} ${unitLabel()}`, zone: zoneName(key), readings: t('day.ariaReadings', { count: cell.count }) })
            }, fmtBg(cell.mean));
        }))));
}


// Texto alternativo dos gráficos para leitores de tela
function describeCharts(s, days) {
    const pct = k => dec(s.pct[k], 1);
    const donut = t('report.donutAria', { target: pct('target'), high: pct('high'), veryHigh: pct('veryHigh'), low: pct('low'), veryLow: pct('veryLow') });
    $('ranges-donut')?.setAttribute('aria-label', hasTightBand() ? `${donut} ${t('report.donutAriaTight', { range: rangeText('tight'), tight: pct('tight') })}` : donut);
    $('agp-chart')?.setAttribute('aria-label', t('report.agpAria', { mean: `${fmtBg(s.mean)} ${unitLabel()}`, cv: dec(s.cv, 1) }));
    const best = days.reduce((a, d) => (d.pct.target > a.pct.target ? d : a), days[0]);
    const worst = days.reduce((a, d) => (d.pct.target < a.pct.target ? d : a), days[0]);
    if (best) $('days-chart')?.setAttribute('aria-label', t('report.daysAria', { count: days.length, best: best.label, bestPct: dec(best.pct.target, 0), worst: worst.label, worstPct: dec(worst.pct.target, 0) }));
}

// Duração em minutos: "45 min" ou "2 h 05" (arredonda antes: 119,6 min é "2 h 00", não "1 h 60")
export function duration(minutes) {
    const m = Math.round(minutes);
    return m >= 60 ? t('time.hoursShort', { h: Math.floor(m / 60), min: String(m % 60).padStart(2, '0') }) : t('time.minutes', { min: m });
}

// Cartão de eventos (Consenso 2023, tabela 4) e madrugada × dia
function renderEvents(events, dayNight, period) {
    const u = unitLabel();
    const below = v => t('events.below', { limit: `${fmtBg(v)} ${u}` });
    const above = v => t('events.above', { limit: `${fmtBg(v)} ${u}` });
    const rows = [
        [t('events.hypo'), t('events.for15', { level: below(70) }), events.hypo],
        [t('events.hypo2'), t('events.for15', { level: below(54) }), events.hypoLevel2],
        [t('events.hypoLong'), t('events.for120', { level: below(70) }), events.hypoExtended],
        [t('events.high'), t('events.for15', { level: above(180) }), events.high],
        [t('events.veryHigh'), t('events.for15', { level: above(250) }), events.veryHigh],
        [t('events.hyperLong'), t('events.for90in2h', { level: above(250) }), events.hyperExtended]
    ];
    const td = (cls, ...c) => h('td', { className: cls }, ...c);
    $('events-rows')?.replaceChildren(...rows.map(([name, crit, list]) => {
        const avg = list.length ? list.reduce((a, e) => a + e.durationMin, 0) / list.length : 0;
        return h('tr', {},
            // no celular, o critério vai embaixo do nome (a coluna dele some: CSS)
            td('', h('strong', {}, name), h('span', { className: 'events-crit-inline' }, crit)),
            td('events-crit', crit),
            td('num', String(list.length)),
            td('num', dec(eventsPerWeek(list.length, period.start, period.end), 1)),
            td('num', list.length ? duration(avg) : '—'));
    }));

    const pct = (summary, key) => (summary.count ? `${dec(summary.pct[key], 1)}%` : '—');
    const row = (label, summary) => h('tr', {},
        td('', h('strong', {}, label)),
        td('num', fmtInt(summary.count)),
        td('num', summary.count ? `${dec(summary.pct.low + summary.pct.veryLow, 1)}%` : '—'),
        td('num', pct(summary, 'target')),
        td('num', summary.count ? `${dec(summary.pct.high + summary.pct.veryHigh, 1)}%` : '—'),
        td('num', summary.count ? `${fmtBg(summary.mean)} ${u}` : '—'));
    $('day-night-rows')?.replaceChildren(row(t('events.night'), dayNight.night), row(t('events.day'), dayNight.day));
    renderHypoEpisodes(events);
}

// Hipoglicemias (< 70 por ≥ 15 min): horário de início e lista das mais recentes.
// "Com nível 2" = o episódio contém um evento < 54 por ≥ 15 min (Consenso 2023).
function renderHypoEpisodes(events) {
    const clock = state.clock;
    const u = unitLabel();
    const theme = chartTheme();
    const episodes = events.hypo.map(e => ({
        ...e,
        hour: clock.parts(e.start).hour,
        level2: events.hypoLevel2.some(l2 => l2.start >= e.start && l2.start <= e.last)
    }));
    const byHour = [new Array(24).fill(0), new Array(24).fill(0)];
    episodes.forEach(e => byHour[e.level2 ? 1 : 0][e.hour]++);

    replaceChart('hypoHours', $('hypo-hours-chart'), {
        type: 'bar',
        data: {
            labels: hourLabels(),
            datasets: [
                { label: t('events.level1Only'), data: byHour[0], backgroundColor: rangeFill('low'), borderRadius: 3 },
                { label: t('events.withLevel2', { limit: `${fmtBg(54)} ${u}` }), data: byHour[1], backgroundColor: rangeFill('veryLow'), borderRadius: 3 }
            ]
        },
        options: {
            plugins: { legend: { labels: { color: theme.label, boxWidth: 12 } } },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { color: theme.label, maxRotation: 0, autoSkip: true } },
                y: { stacked: true, beginAtZero: true, grid: { color: theme.grid }, ticks: { color: theme.label, precision: 0 } }
            }
        }
    });
    const night = episodes.filter(e => e.hour < 6).length;
    $('hypo-hours-chart')?.setAttribute('aria-label', t('events.hoursAria', { count: episodes.length, night }));

    const list = $('hypo-episodes');
    if (!list) return;
    if (!episodes.length) {
        list.replaceChildren(h('p', { className: 'custom-empty' }, t('events.noHypo')));
        return;
    }
    const td = (cls, text) => h('td', { className: cls }, text);
    const recent = episodes.slice(-10).reverse();
    list.replaceChildren(
        h('p', { className: 'events-crit' }, t('events.episodes', { count: episodes.length, night, recent: recent.length })),
        h('div', { className: 'custom-table-wrap' }, h('table', { className: 'custom-table hypo-table' },
            h('thead', {}, h('tr', {}, ...[t('insulinCard.date'), t('events.start'), t('events.duration'), t('events.minimum', { unit: u }), t('events.level2')]
                .map((title, i) => h('th', { className: i >= 2 && i <= 3 ? 'num' : '' }, title)))),
            h('tbody', {}, ...recent.map(e => h('tr', {},
                td('', clock.shortDayLabel(e.start)),
                td('', clock.timeLabel(e.start)),
                td('num', duration(e.durationMin)),
                td('num', fmtBg(e.extreme)),
                h('td', { className: e.level2 ? 'custom-level2' : '' }, e.level2 ? t('events.yes') : t('events.no'))))))));
}

// Velocidade de queda (mg/dL por minuto) na unidade da tela
const fmtRate = mgdl => (isMmol() ? dec(mgdl / MGDL_PER_MMOL, 2) : dec(mgdl, 1));

// Cartão "Qualidade do Sensor": compressões, dia de uso e glicosímetro × sensor
function renderSensorQuality(readings, summary, compressions, withoutComp, period) {
    const u = unitLabel();
    const ctx = state.lastSensorContext || { sensorStarts: [], meters: [], available: false };
    const clock = state.clock;
    const tbr = s => s.pct.low + s.pct.veryLow;
    // Células: [conteúdo, numérica?]
    const tr = cells => h('tr', {}, ...cells.map(([v, n]) => td(v, Boolean(n))));
    const empty = text => h('p', { className: 'custom-empty' }, text);
    const signed = v => `${v >= 0 ? '+' : '−'}${fmtBg(Math.abs(v))}`;

    // 1. Compressões
    const nights = new Set(compressions.map(c => clock.dayKey(c.start - 12 * 3600 * 1000))).size;
    $('compression-summary')?.replaceChildren(stats(
        stat(t('sensor.compressions'), String(compressions.length), compressions.length ? t('sensor.nights', { count: nights }) : t('sensor.noneInPeriod')),
        stat(t('sensor.belowAll', { limit: fmtBg(RANGES.low) }), `${dec(tbr(summary), 1)}%`),
        stat(t('sensor.belowWithout', { limit: fmtBg(RANGES.low) }), `${dec(tbr(withoutComp || summary), 1)}%`, t('sensor.estimate'))));
    $('compression-episodes')?.replaceChildren(...(compressions.length
        ? [table([[t('insulinCard.date')], [t('events.start')], [t('sensor.before'), 1], [t('sensor.minimum'), 1], [t('sensor.drop'), 1], [t('events.duration'), 1]],
            compressions.slice(-10).reverse().map(c => tr([
                [clock.shortDayLabel(c.start)], [clock.timeLabel(c.start)],
                [`${fmtBg(c.baseline)} ${u}`, 1], [`${fmtBg(c.nadir)} ${u}`, 1],
                [t('sensor.rate', { rate: fmtRate(Math.abs(c.dropRate)), unit: u }), 1], [t('time.minutes', { min: Math.round(c.durationMin) }), 1]])))]
        : []));

    // 2. Por dia de uso: o padrão do sensor ao longo dos dias (leituras, média, baixas). A comparação
    // com o glicosímetro fica por sensor (abaixo): por dia, com 1 ou 2 medições, misturava sensores.
    const meters = meterComparison(readings, ctx.meters, { sensorStarts: ctx.sensorStarts });
    const days = byWearDay(readings, ctx.sensorStarts);
    $('wear-days')?.replaceChildren(!ctx.available
        ? empty(t('sensor.noTreatments'))
        : !days.length
            ? empty(t('sensor.noChanges'))
            : table(
                [[t('sensor.wearDay')], [t('dist.readings'), 1], [t('dist.mean'), 1], [`< ${fmtBg(RANGES.low)}`, 1], [`< ${fmtBg(RANGES.veryLow)}`, 1]],
                days.map(d => tr([
                    [t('sensor.dayN', { n: d.day })], [fmtInt(d.count), 1], [`${fmtBg(d.mean)} ${u}`, 1],
                    [`${dec(d.pct.low + d.pct.veryLow, 1)}%`, 1], [`${dec(d.pct.veryLow, 1)}%`, 1]
                ]))));

    // 3. Glicosímetro × sensor, por sensor: o atual em destaque (está lendo bem?) e os anteriores do período
    $('meter-summary')?.replaceChildren(...meterBlocks(meters, ctx, period, u, signed, empty, tr));
}

// Sentido da diferença em palavras: "2 mg/dL a mais" / "a menos"
function biasText(v, u) {
    const amount = `${fmtBg(Math.abs(v))} ${u}`;
    return v >= 0 ? t('sensor.biasHigher', { v: amount }) : t('sensor.biasLower', { v: amount });
}

function meterBlocks(meters, ctx, period, u, signed, empty, tr) {
    if (!meters.pairs.length) return [empty(t('sensor.noMeter'))];
    const clock = state.clock;
    const sensors = ctx.available ? sensorsInPeriod(ctx.sensorStarts, meters.pairs, { startMs: period.start, endMs: period.end, now: Date.now() }) : [];
    const within = s => t('sensor.withinOf', { within: s.within, count: s.count });
    const out = [];
    // Sem troca registrada não há como separar: todas as comparações juntas, avisando
    const placed = sensors.reduce((n, s) => n + s.count, 0);
    if (!sensors.length || placed < meters.pairs.length) {
        const rest = meters.pairs.filter(p => !sensors.some(s => p.timeMs >= s.start && (s.end === null || p.timeMs < s.end)));
        const o = meters.agg(rest);
        out.push(h('p', { className: 'hint' }, t('sensor.unassigned', { count: rest.length })),
            stats(stat(t('sensor.comparisons'), String(o.count), t('sensor.comparisonsHint')),
                stat(t('sensor.within15'), t('sensor.withinOf', { within: rest.filter(p => p.within15).length, count: rest.length })),
                stat(t('sensor.meanBias'), [`${signed(o.bias)} `, h('span', { className: 'metric__unit' }, u)], o.bias < 0 ? t('sensor.readsLower') : t('sensor.readsHigher'))));
    }
    const current = sensors.find(s => s.current);
    if (current) {
        const day = Math.floor(current.days) + 1;
        out.push(h('div', { className: 'custom-section-title' }, t('sensor.currentTitle', { when: clock.dateTimeLabel(current.start), day })));
        if (!current.count) out.push(empty(t('sensor.currentNone')));
        else {
            out.push(h('p', {}, current.count === 1 ? t('sensor.currentOne', { bias: biasText(current.bias, u) })
                : t('sensor.currentSummary', { within: within(current), bias: biasText(current.bias, u) })));
            if (current.attention) out.push(h('p', { className: 'tone-warn sensor-attention' }, t('sensor.attention', { off: current.recentOff, recent: current.recent })));
            out.push(table([[t('sensor.when')], [t('sensor.meter'), 1], [t('sensor.sensorCol'), 1], [t('sensor.diff'), 1], [t('sensor.within15')]],
                current.pairs.slice(-10).reverse().map(p => h('tr', { className: p.within15 ? '' : 'tone-warn' },
                    td(clock.dateTimeLabel(p.timeMs), false), td(`${fmtBg(p.meter)} ${u}`), td(`${fmtBg(p.sensor)} ${u}`),
                    td(`${signed(p.diff)} ${u}`), td(p.within15 ? t('events.yes') : t('sensor.outside'), false)))));
        }
    }
    const others = sensors.filter(s => !s.current).reverse();
    if (others.length) {
        out.push(h('div', { className: 'custom-section-title' }, current ? t('sensor.previousTitle') : t('sensor.periodTitle')),
            table([[t('sensor.started')], [t('sensor.daysUsed'), 1], [t('sensor.comparisons'), 1], [t('sensor.within15'), 1], [t('sensor.meanBias'), 1], ['MARD', 1]],
                others.map(s => tr([
                    [clock.dateTimeLabel(s.start)], [dec(s.days, 1), 1], [String(s.count), 1],
                    [s.count ? within(s) : '—', 1], [s.count ? `${signed(s.bias)} ${u}` : '—', 1],
                    [isFinite(s.mard) ? `${dec(s.mard, 1)}%` : '—', 1]
                ]))));
    }
    out.push(h('p', { className: 'hint' }, t('sensor.mardMin', { n: MIN_MARD_PAIRS })));
    return out;
}
