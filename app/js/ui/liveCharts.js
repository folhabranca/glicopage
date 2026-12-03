// Gráficos do Tempo real: glicose das últimas 3, 6, 12 ou 24 h com a projeção e as marcas de bolus e
// carboidratos, e a basal programada do dia. Cálculo em liveChart.js.
import { RANGES, LIMITS } from '../config.js';
import { basalByHour, devicePrediction, devicePredictionNear, localForecast, habitForecast, carbsUnlogged, forecastBand, situationSkill, QUIET_MS, STABLE_SLOPE, HABIT_BAND, HABIT_DAYS } from '../forecast.js';
import { livePattern, liveSkill } from './livePattern.js';
import { fmtBg, unitLabel, dec, decAuto, plainNumber, toDisplay, isMmol } from '../units.js';
import { $, local, setText, show, chartTheme } from '../dom.js';
import { state } from '../state.js';
import { replaceChart, pointColor, zonesPlugin, axisTitle, hourLabels, isNarrow, readoutTooltip, timedTooltip, timeCursor } from './charts.js';
import { withAlpha } from '../palette.js';
import { chartWindow, windowStart, liveRange, treatmentMarkers, markerGroups, tickStepMinutes, liveHours, gapLimit, withGaps } from '../liveChart.js';
import { ago, bolusSeries, insulinActedFraction, insulinOnBoard, carbsOnBoard, sensorCarbsOnBoard, carbEffect, currentActionWindow, pendingActionWindows, doseActionWindows, mergeSpans, CURVES } from '../today.js';
import { curveOptions, cobReady, cobMode } from './insulinCurve.js';
import { t, K } from '../i18n.js';

// Cor de uma faixa glicêmica no tema atual (tokens CSS)
const range = k => getComputedStyle(document.body).getPropertyValue(`--range-${k}`).trim();

// Quantidade escrita junto das marcas (no celular não há "passar o mouse"): bolus e carboidratos
// do mesmo horário num rótulo só, "40 g · 4 U", com fundo, acima da curva
// Onde vai cada etiqueta ({ x, y, width }: centro, base do texto, largura), da esquerda para a
// direita. Uma que cobriria outra já posta tenta, nesta ordem: deslizar para o lado na mesma linha
// (até meia largura), subir uma ou duas linhas (sem entrar na faixa de cima, `top`, onde fica a
// etiqueta da ação forte da insulina) e descer para baixo da marca. Sempre dentro de [left, right].
export const LABEL_HEIGHT = 15;
export function placeLabels(boxes, { top = 0, left = -Infinity, right = Infinity } = {}) {
    const placed = [];
    const inside = (x, width) => Math.min(right - width / 2, Math.max(left + width / 2, x));
    return boxes.map(b => {
        const clash = (x, y) => placed.find(p => Math.abs(p.x - x) < (p.width + b.width) / 2 + 2 && Math.abs(p.y - y) < LABEL_HEIGHT + 1);
        const x0 = inside(b.x, b.width);
        const tries = [[x0, b.y]];
        const hit = clash(x0, b.y);
        if (hit) {
            for (const side of [1, -1]) {
                const x = inside(hit.x + side * ((hit.width + b.width) / 2 + 3), b.width);
                if (Math.abs(x - b.x) <= b.width / 2) tries.push([x, b.y]);
            }
        }
        for (const k of [1, 2]) if (b.y - k * (LABEL_HEIGHT + 1) - LABEL_HEIGHT + 1 >= top) tries.push([x0, b.y - k * (LABEL_HEIGHT + 1)]);
        for (const k of [0, 1]) tries.push([x0, b.y + 36 + k * (LABEL_HEIGHT + 1)]);
        const [x, y] = tries.find(([tx, ty]) => !clash(tx, ty)) ?? tries[0];
        placed.push({ x, y, width: b.width });
        return { x, y };
    });
}

export const markerLabels = groups => ({
    id: 'markerLabels',
    afterDatasetsDraw(chart) {
        const { ctx, scales, chartArea } = chart;
        const theme = chartTheme();
        ctx.save();
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const boxes = groups.map(g => ({
            x: scales.x.getPixelForValue(g.timeMs),
            y: scales.y.getPixelForValue(toDisplay(g.y)) - 12,
            width: ctx.measureText(g.text).width + 8
        }));
        const order = boxes.map((_box, i) => i).sort((a, b) => boxes[a].x - boxes[b].x);
        // a faixa de cima do gráfico fica para a etiqueta da ação forte da insulina
        const spots = placeLabels(order.map(i => boxes[i]), { top: chartArea.top + 20, left: chartArea.left, right: chartArea.right });
        order.forEach((i, k) => {
            const { x, y } = spots[k];
            const { width } = boxes[i];
            ctx.fillStyle = theme.surface;
            ctx.globalAlpha = 0.85;
            ctx.fillRect(x - width / 2, y - 14, width, LABEL_HEIGHT);
            ctx.globalAlpha = 1;
            ctx.fillStyle = theme.text;
            ctx.fillText(groups[i].text, x, y);
        });
        ctx.restore();
    }
});

// Linha tracejada do bolus até o eixo do tempo, desenhada por baixo da curva: o triângulo azul
// sozinho some sobre a linha verde, e a linha marca o horário em que a insulina sobe no gráfico de baixo
export const bolusLines = points => ({
    id: 'bolusLines',
    beforeDatasetsDraw(chart) {
        // até o fim do eixo da glicose (no Diário, a basal fica numa faixa embaixo dele)
        const { ctx, scales: { x, y }, chartArea } = chart;
        ctx.save();
        ctx.strokeStyle = withAlpha(chartTheme().accent, 0.7);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        for (const p of points) {
            const px = x.getPixelForValue(p.x);
            if (px < chartArea.left || px > chartArea.right) continue;
            ctx.beginPath();
            ctx.moveTo(px, y.getPixelForValue(p.y));
            ctx.lineTo(px, y.bottom);
            ctx.stroke();
        }
        ctx.restore();
    }
});

// Soma das camadas (um bolus cada) de bolusSeries num campo ('iob' ou 'activity'), ponto a ponto
const sumLayers = (series, key) => series.times.map((t, j) => ({ x: t, y: series.layers.reduce((total, layer) => total + layer[key][j], 0) }));

// Valor de uma série [{ x, y }] em ordem de x no instante `ms`, interpolado; fora dela, 0
function valueAt(points, ms) {
    const k = points.findIndex(p => p.x >= ms);
    if (k < 0 || (k === 0 && points[0].x > ms)) return 0;
    if (points[k].x === ms) return points[k].y;
    const a = points[k - 1], b = points[k];
    return a.y + (b.y - a.y) * (ms - a.x) / (b.x - a.x);
}

// Período do gráfico (3, 6 ou 12 h), salvo neste navegador
const HOURS_KEY = 'glc.liveHours';
// Período escolhido no gráfico (3, 6, 12 ou 24 h)
export const selectedLiveHours = () => liveHours(local.get(HOURS_KEY));

// Eixo de tempo comum aos dois gráficos: marcas em horas redondas, mais espaçadas em períodos longos
// e em tela estreita. `labels: false` só desenha a grade (o gráfico da insulina fica embaixo do da glicose).
function timeAxis(theme, hours, { min, max }, labels = true) {
    return {
        type: 'linear', min, max,
        grid: { color: theme.grid },
        ticks: { display: labels, color: theme.label, font: { size: 9 }, callback: v => state.clock.timeLabel(v), maxRotation: 0 },
        afterBuildTicks: axis => {
            const step = tickStepMinutes(hours, axis.width < 500) * 60 * 1000;
            axis.ticks = [];
            for (let t = Math.ceil(axis.min / step) * step; t <= axis.max; t += step) axis.ticks.push({ value: t });
        }
    };
}

// Eixo vertical da mesma largura nos dois gráficos, para os horários ficarem um embaixo do outro
// Celular (uma coluna): eixos mais estreitos, sem o título do eixo da glicose (a unidade está no
// card), e rótulos mais curtos, para sobrar largura para as curvas (era ~200 de 303 px)
const narrow = isNarrow;
const alignY = axis => { axis.width = narrow() ? 34 : 56; };
// À direita, o eixo da ação da insulina; o gráfico da glicose reserva a mesma largura
const rightAxis = () => (narrow() ? 24 : 44);
const alignRight = axis => { axis.width = rightAxis(); };

// os textos que o HTML traz de início
const READOUT_IDLE = K('ui.forecast-readout');
const INSULIN_LEGEND = { iob: K('ui.insulin-read-iob'), act: K('ui.insulin-read-act') };

// Legenda do gráfico da insulina como leitura: com o dedo ou o mouse no gráfico, a hora e os dois
// valores daquele momento; fora dele, os nomes das curvas
function insulinReadout(items, time, now) {
    const iob = items.find(d => d.dataset.unit === 'U');
    const act = items.find(d => d.dataset.unit === 'U/h');
    const at = (iob ?? act)?.raw.x;
    const timeEl = $('insulin-read-time');
    if (timeEl) {
        timeEl.textContent = at === undefined ? '' : at > now ? t('live.predicted', { time: time(at) }) : time(at);
        timeEl.classList.toggle('hidden', at === undefined);
    }
    setText('insulin-read-iob', iob ? t('live.readIob', { units: dec(iob.raw.y, 2) }) : t(INSULIN_LEGEND.iob));
    setText('insulin-read-act', act ? t('live.readAct', { rate: dec(act.raw.y, 2) }) : t(INSULIN_LEGEND.act));
    $('insulin-panel')?.querySelector('.insulin-legend')?.classList.toggle('is-active', at !== undefined);
}

// `last`: o que a aba guardou da última busca (leituras, histórico, previsão do loop, IOB/COB, perfil)
export function renderForecast(last) {
    const label = $('forecast-note');
    const readings = last.entries;
    if (!label || !readings || !readings.length) return;

    const hours = selectedLiveHours();
    setText('forecast-title', t('live.lastHours', { count: hours }));
    for (const btn of document.querySelectorAll('#live-hours button')) btn.setAttribute('aria-pressed', String(Number(btn.dataset.hours) === hours));
    // Pelo tempo, com sensor de 1 ou de 5 min; além de 3 h, o histórico do dia completa as recentes
    const history = chartWindow(last.history?.length ? last.history : readings, hours);
    const newest = history[history.length - 1];
    const fromDevice = devicePrediction(last.deviceStatus);
    const allReadings = last.history?.length ? last.history : readings;
    // Sem o loop, duas estimativas locais:
    //  - com carboidratos registrados (e ISF e relação no perfil): tendência + IOB/COB;
    //  - sem eles: pelo hábito, a glicose voltando ao que costuma ser neste horário nos últimos 14
    //    dias (forecast.js, habitForecast). A insulina sem a comida registrada não explica a glicose:
    //    num backtest de 9 meses, a estimativa com a insulina das correções errava mais (36 mg/dL em
    //    90 min) do que repetir o valor atual (31); a do hábito erra 26.
    const at = newest.timeMs;
    const hasProfile = last.profile?.isf > 0 && last.profile?.cr > 0;
    const carbsLogged = Array.isArray(last.treatments) && last.treatments.some(tr => Number(tr.carbs) > 0 && at - Date.parse(tr.created_at) <= 24 * 60 * 60 * 1000)
        && !carbsUnlogged(last.treatments, { now: at });
    // Sem as escolhas de IOB e COB (não há padrão), a estimativa com IOB/COB não tem como ser feita
    const byHabit = !fromDevice && !(hasProfile && carbsLogged && cobReady());
    const pattern = byHabit ? livePattern(state.client, state.clock, () => renderForecast(last)) : null;
    const curveNow = curveOptions();
    const iobNow = last.iob ?? 0;
    const forecast = fromDevice
        ? { ...fromDevice, points: fromDevice.points.filter(p => p.timeMs >= at - 60 * 1000 && p.timeMs <= at + 90 * 60 * 1000) }
        : byHabit
            ? habitForecast({ readings: chartWindow(readings), history: allReadings, pattern })
            : localForecast({
                readings: chartWindow(readings), iob: iobNow, cob: last.cob ?? 0, isf: last.profile?.isf, cr: last.profile?.cr,
                // a mesma curva e DIA do gráfico da insulina, a partir da leitura mais nova
                insulinActed: insulinActedFraction({ treatments: last.treatments, dia: last.profile?.dia, ...curveNow, now: at }),
                ...carbsShape({ last, readings: allReadings, cob: last.cob ?? 0, at })
            });
    // Faixa em volta da estimativa local: como a glicose desta pessoa variou em cada intervalo nas
    // últimas horas (8 em cada 10 vezes ficou dentro dela). A previsão do loop vem sem faixa.
    // Pelo hábito, a faixa vem de quanto a própria estimativa errou nos últimos 14 dias (habitSkill);
    // até essa conta sair, ou com a estimativa com IOB/COB, de como a glicose variou nas últimas horas
    const allSkill = byHabit ? liveSkill(state.client, state.clock) : null;
    // só com os instantes parecidos com agora (sem nada agindo, mesma parte do dia, glicose estável)
    const skill = allSkill && (situationSkill(allSkill, situationNow(last.treatments, newest, forecast.slope)) ?? { ...allSkill, filters: [] });
    const band = fromDevice ? null : skill?.band ?? forecastBand(allReadings, byHabit ? HABIT_BAND : {});
    // A estimativa feita há 30 min, pelo mesmo método, até agora: mostra se dá para confiar na de agora
    const past = pastForecast({ last, allReadings, newest, fromDevice, byHabit, pattern });

    const time = ms => state.clock.timeLabel(ms); // fuso do paciente, como o relatório
    // Leitura mais nova antiga (sensor ou celular parado): sem projeção. Ela partiria de um valor
    // velho e cobriria um horário que já passou, como se fosse o que vem pela frente
    const staleData = Date.now() - newest.timeMs > LIMITS.staleMinutes * 60 * 1000;
    const future = staleData ? [] : forecast.points.filter(p => p.timeMs > newest.timeMs);
    const point = p => ({ x: p.timeMs, y: toDisplay(p.val) });
    const real = history.map(point);
    const projected = staleData ? [] : [point(newest), ...future.map(point)];
    const bandAt = (p, side) => {
        const m = Math.round((p.timeMs - newest.timeMs) / 60000 / 5) * 5;
        const b = band?.[m];
        return point({ timeMs: p.timeMs, val: Math.max(39, Math.min(400, p.val + (b ? b[side] : 0))) });
    };
    const bandLo = band && projected.length ? [point(newest), ...future.map(p => bandAt(p, 'lo'))] : [];
    const bandHi = band && projected.length ? [point(newest), ...future.map(p => bandAt(p, 'hi'))] : [];
    const from = windowStart(history, hours);
    const markers = treatmentMarkers(last.treatments, history, from, Date.now());
    const bolus = markers.filter(m => m.kind === 'bolus').map(m => ({ ...point({ timeMs: m.timeMs, val: m.y }), amount: m.amount }));
    const carbs = markers.filter(m => m.kind === 'carbs').map(m => ({ ...point({ timeMs: m.timeMs, val: m.y }), amount: m.amount }));
    const theme = chartTheme();
    const span = liveRange([...history.map(p => p.val), ...future.map(p => p.val)], RANGES);
    // a faixa não estica a escala: ela é cortada nas bordas do gráfico
    const segColor = fallback => ({ borderColor: c => (c.p1.raw?.y === undefined ? fallback : pointColor(c.p1.raw.y, fallback)) });
    const end = future.length ? future[future.length - 1].timeMs : newest.timeMs;
    const xRange = { min: from, max: Math.max(end, newest.timeMs + 30 * 60 * 1000) };
    const { curve, peak } = curveOptions();
    // Sem a curva escolhida, nenhuma curva de insulina: o gráfico dela fica vazio, pedindo a escolha
    const insulin = curve === null
        ? { times: [], layers: [], dia: null }
        : bolusSeries({ treatments: last.treatments, from: xRange.min, to: xRange.max, dia: last.profile?.dia, curve, peak });
    const activity = sumLayers(insulin, 'activity');
    const now = Date.now();
    // Uma fase forte por dose, nos dois gráficos. Pela soma das doses, uma dose nova logo depois do
    // pico da anterior alongava a fase forte dela e ficava sem pico próprio. No da insulina, todas as
    // fases, com o pico marcado na curva somada; no da glicose, só do bolus até o fim da ação forte.
    const doses = curve === null ? [] : doseActionWindows({ treatments: last.treatments, from: xRange.min, to: xRange.max, dia: last.profile?.dia, curve, peak });
    const windows = insulin.layers.length ? doses.map(w => ({ ...w, peak: valueAt(activity, w.peakAt) })) : [];
    const pending = pendingActionWindows(doses, now);

    // Valores do ponto sob o mouse ou o dedo (dica no computador, linha acima do gráfico no celular)
    const tipTitle = items => (!items.length ? '' : items[0].raw.x > Date.now() ? t('live.predicted', { time: time(items[0].raw.x) }) : time(items[0].raw.x));
    const glucoseTip = c => (c.dataset.id === 'bolus' ? t('day.tipBolus', { units: plainNumber(c.raw.amount) })
        : c.dataset.id === 'carbs' ? t('day.tipCarbs', { grams: plainNumber(c.raw.amount) })
            : t('day.tipValue', { name: c.dataset.id === 'readings' ? t('day.glucose') : c.dataset.label, value: `${isMmol() ? dec(c.raw.y, 1) : Math.round(c.raw.y)} ${unitLabel()}` }));
    setText('forecast-readout', t(READOUT_IDLE));
    $('forecast-readout')?.classList.remove('is-active');
    replaceChart('forecast', $('forecast-chart'), {
        type: 'line',
        data: {
            datasets: [
                {
                    // buraco onde faltam leituras (withGaps), em vez de uma reta que nunca foi medida
                    id: 'readings', label: t('live.readings'), data: withGaps(real, gapLimit(real.map(p => p.x))), borderColor: range('target'), segment: segColor(range('target')),
                    backgroundColor: withAlpha(range('target'), 0.05), borderWidth: 3,
                    pointRadius: c => (c.dataIndex === c.dataset.data.length - 1 ? 5 : 0),
                    pointBackgroundColor: c => pointColor(c.raw?.y, range('target')), pointBorderColor: c => pointColor(c.raw?.y, range('target')),
                    tension: 0.2, spanGaps: false
                },
                // faixa da estimativa: entre bandLo e bandHi (fill '-1'), sem linha e sem dica
                { id: 'bandLo', label: t('live.band'), data: bandLo, borderWidth: 0, pointRadius: 0, pointHitRadius: 0, fill: false, tension: 0.3 },
                { id: 'bandHi', label: t('live.band'), data: bandHi, borderWidth: 0, pointRadius: 0, pointHitRadius: 0, fill: '-1', backgroundColor: withAlpha(theme.series2, 0.14), tension: 0.3 },
                {
                    id: 'projection', label: t('live.projection'), data: projected, borderColor: theme.series2, segment: segColor(theme.series2),
                    borderDash: [5, 5], borderWidth: 2.5, pointRadius: 0, tension: 0.3
                },
                {
                    // a estimativa de 30 min atrás, até agora (fina e pontilhada: fica atrás da glicose)
                    id: 'past', label: t('live.pastLabel', { min: past?.minutes ?? 30 }), data: staleData || !past ? [] : past.points.map(point),
                    borderColor: withAlpha(theme.label, 0.85), borderDash: [2, 4], borderWidth: 2, pointRadius: 0, tension: 0.3
                },
                {
                    // contorno na cor do fundo: o triângulo descola da linha da glicose
                    type: 'scatter', id: 'bolus', label: t('day.bolus'), data: bolus, pointStyle: 'triangle', rotation: 180, pointRadius: 9, pointHoverRadius: 11,
                    backgroundColor: theme.accent, borderColor: theme.surface, borderWidth: 2.5
                },
                {
                    type: 'scatter', id: 'carbs', label: t('day.carbs'), data: carbs, pointStyle: 'circle', pointRadius: 6, pointHoverRadius: 8,
                    backgroundColor: theme.surface, borderColor: theme.text, borderWidth: 2
                }
            ]
        },
        options: {
            parsing: false,
            // a dica segue a hora sob o mouse (charts.js): basta passar perto da hora, em qualquer altura
            interaction: { mode: 'time', intersect: false },
            // sem o gráfico da insulina embaixo (tratamentos não vieram), não precisa da margem do eixo dele
            layout: { padding: { right: Array.isArray(last.treatments) ? rightAxis() : 0 } },
            scales: {
                x: timeAxis(theme, hours, xRange),
                y: {
                    min: toDisplay(span.min), max: toDisplay(span.max), afterFit: alignY,
                    grid: { color: theme.grid }, ticks: { color: theme.label, font: { size: 10 } },
                    title: { ...axisTitle(t('chart.glucoseAxis', { unit: unitLabel() }), theme), display: !narrow() }
                }
            },
            plugins: {
                legend: { display: false },
                // computador: a dica ao lado do ponto; celular: a leitura numa linha acima do gráfico
                tooltip: {
                    ...(narrow()
                        ? readoutTooltip($('forecast-readout'), { title: items => tipTitle(items), label: c => glucoseTip(c).replace(': ', ' '), idle: t(READOUT_IDLE), time })
                        : timedTooltip({ title: tipTitle, label: c => ` ${glucoseTip(c)}`, time })),
                    filter: c => !String(c.dataset.id).startsWith('band')
                }
            }
        },
        plugins: [zonesPlugin('targetBandForecast', 8, { label: !narrow() }), glucoseActionMarks(pending, theme.series2, now), bolusLines(bolus), markerLabels(markerGroups(markers)), timeCursor]
    });
    const counts = { hours, bolus: t('day.ariaBolus', { count: bolus.length }), carbs: t('day.ariaCarbs', { count: carbs.length }) };
    $('forecast-chart')?.setAttribute('aria-label', `${staleData ? t('live.aria', counts) : t('live.ariaProjection', counts)} ${doseNote(pending)}`.trim());
    renderInsulinChart(insulin, curve, hours, xRange, windows, now, Array.isArray(last.treatments));

    // Embaixo do gráfico, uma linha só (a fonte, o valor no fim da projeção e a faixa provável); como
    // a estimativa foi feita fica em "Como ler o gráfico", que vem recolhido
    const detail = $('forecast-detail');
    const setDetail = lines => {
        if (!detail) return;
        detail.textContent = lines.filter(Boolean).join(' ');
        detail.classList.toggle('hidden', !detail.textContent);
    };
    if (staleData) {
        label.textContent = t('live.noProjection', { time: time(newest.timeMs), ago: ago(newest.timeMs) });
        setDetail([]);
        return;
    }
    const last_ = future[future.length - 1];
    if (!last_) {
        label.textContent = t('live.noFuture', { source: forecast.source });
        setDetail([]);
        return;
    }
    const minutes = Math.round((last_.timeMs - newest.timeMs) / 60000);
    const value = `${fmtBg(last_.val)} ${unitLabel()}`;
    const b = band && band[Math.min(90, Math.round(minutes / 5) * 5)];
    label.textContent = b
        ? t('live.forecastRange', { source: forecast.source, min: minutes, value, lo: fmtBg(Math.max(39, last_.val + b.lo)), hi: fmtBg(Math.min(400, last_.val + b.hi)) })
        : t('live.forecastIn', { source: forecast.source, min: minutes, value });
    const lines = [];
    if (byHabit) lines.push(forecast.usedPattern ? t('live.habitNote', { days: HABIT_DAYS }) : t('live.habitRecentNote'));
    if (!fromDevice && forecast.usesProfile) {
        lines.push(last.iob === null && last.cob === null
            ? t('live.noIobCob')
            : t('live.iobCob', { iob: last.iob === null ? '--' : t('unit.u', { v: dec(last.iob, 2) }), cob: last.cob === null ? '--' : t('unit.g', { v: Math.round(last.cob) }) }));
    }
    if (!fromDevice && forecast.usesProfile && last.cob > 0) {
        lines.push(cobMode() === 'sensor' ? t('live.carbsSensor') : t('live.carbsTime', { rate: plainNumber(last.profile?.carbsHr > 0 ? last.profile.carbsHr : 20) }));
    }
    // A IOB do loop pode vir só de basal temporária, sem bolus nos registros para dar a curva
    if (!fromDevice && forecast.usesProfile && iobNow > 0 && !forecast.insulinCurve) lines.push(t('live.roughCurve'));
    if (past) {
        const diff = newest.val - past.predicted;
        const v = { min: past.minutes, value: fmtBg(past.predicted), actual: fmtBg(newest.val), diff: fmtBg(Math.abs(diff)), unit: unitLabel() };
        lines.push(Math.abs(diff) < 1 ? t('live.pastSame', v) : diff > 0 ? t('live.pastBelow', v) : t('live.pastAbove', v));
    }
    const like = skill?.filters?.length ? likeText(skill.filters, situationNow(last.treatments, newest, forecast.slope)) : '';
    if (b) {
        const v = { lo: fmtBg(Math.abs(b.lo)), hi: fmtBg(b.hi), min: minutes, days: HABIT_DAYS, like };
        lines.push(!skill?.band ? t('live.bandNote', v) : like ? t('live.bandNoteLike', v) : t('live.bandNoteSkill', v));
    }
    if (skill) {
        const v = { days: HABIT_DAYS, e30: fmtBg(skill.mae[30]), e60: fmtBg(skill.mae[60]), unit: unitLabel(), count: skill.origins };
        lines.push(like ? t('live.habitSkillLike', v) : t('live.habitSkill', v));
    }
    setDetail(lines);
}

export function renderBasalChart(basal) {
    const canvas = $('profile-basal-chart');
    if (!basal || !canvas) return;
    const theme = chartTheme();
    // Uma barra por hora: a basal programada naquela hora do perfil
    replaceChart('basal', canvas, {
        type: 'bar',
        data: {
            labels: hourLabels(),
            datasets: [{
                label: t('live.basalHourly'), data: basalByHour(basal), backgroundColor: withAlpha(range('target'), 0.45),
                hoverBackgroundColor: range('target'), borderRadius: 2, categoryPercentage: 1, barPercentage: 0.88
            }]
        },
        options: {
            scales: {
                x: { grid: { color: theme.grid }, ticks: { color: theme.label, font: { size: 8 }, autoSkip: true, maxTicksLimit: 6 } },
                y: { grid: { color: theme.grid }, ticks: { color: theme.label, font: { size: 8 } }, title: axisTitle('U/h', theme, 8) }
            },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${t('live.basalTip', { rate: dec(c.raw, 2) })}` } } }
        },
        plugins: [nowLine]
    });
}

// Linha vertical na hora atual do paciente, no gráfico da basal
const nowLine = {
    id: 'nowLine',
    afterDatasetsDraw(chart) {
        const { ctx, scales: { x, y } } = chart;
        const p = state.clock.parts(Date.now());
        // cada barra ocupa a hora inteira, do meio da anterior ao meio da seguinte
        const px = x.getPixelForValue(p.hour + p.minute / 60 - 0.5);
        const theme = chartTheme();
        ctx.save();
        ctx.strokeStyle = theme.text;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(px, y.top);
        ctx.lineTo(px, y.bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = theme.text;
        ctx.font = '600 9px system-ui, sans-serif';
        ctx.textAlign = px > x.right - 30 ? 'right' : 'left';
        ctx.fillText(t('time.now'), px + (ctx.textAlign === 'left' ? 4 : -4), y.top + 10);
        ctx.restore();
    }
};

// ---------- Insulina dos bolus ----------

// Linha tracejada vertical em "agora"
const nowMarker = now => ({
    id: 'nowMarker',
    afterDatasetsDraw(chart) {
        const { ctx, scales: { x, y } } = chart;
        if (now < x.min || now > x.max) return;
        const px = x.getPixelForValue(now);
        ctx.save();
        ctx.strokeStyle = chartTheme().label;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(px, y.top);
        ctx.lineTo(px, y.bottom);
        ctx.stroke();
        ctx.restore();
    }
});

// Linha vertical fina no instante sob o mouse, do ponto marcado até o eixo
const hoverLine = {
    id: 'hoverLine',
    afterDatasetsDraw(chart) {
        const point = chart.tooltip?.getActiveElements?.()[0]?.element;
        if (!point) return;
        const { ctx, scales: { y } } = chart;
        ctx.save();
        ctx.strokeStyle = withAlpha(chartTheme().label, 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(point.x, y.bottom);
        ctx.stroke();
        ctx.restore();
    }
};

// Fases de ação forte da insulina, uma por dose (de doseActionWindows, com `peak` = a ação somada
// no pico): faixa translúcida por dose (onde se sobrepõem, a cor soma) e o pico marcado na curva,
// com o rótulo acima do gráfico (há uma margem para isso no topo). A fase que interessa agora (a
// atual, a próxima ou a última) leva o intervalo no rótulo; as outras, só o pico. Rótulos que se
// encostariam no dela ou num anterior ficam de fora.
const actionBands = (windows, color, now) => ({
    id: 'actionBands',
    beforeDatasetsDraw(chart) {
        const { ctx, chartArea: area, scales: { x } } = chart;
        ctx.save();
        ctx.fillStyle = withAlpha(color, 0.14);
        for (const w of windows) {
            const left = Math.max(area.left, x.getPixelForValue(w.from));
            const right = Math.min(area.right, x.getPixelForValue(w.to));
            if (right > left) ctx.fillRect(left, area.top, right - left, area.bottom - area.top);
        }
        ctx.restore();
    },
    afterDatasetsDraw(chart) {
        const { ctx, chartArea: area, scales: { x, y2 } } = chart;
        const theme = chartTheme();
        ctx.save();
        ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
        ctx.textBaseline = 'bottom';
        ctx.textAlign = 'left';
        const main = currentActionWindow(windows, now);
        const hm = ms => state.clock.timeLabel(ms);
        const visible = windows.filter(w => {
            const px = x.getPixelForValue(w.peakAt);
            return px >= area.left && px <= area.right;
        });
        for (const w of visible) {
            ctx.fillStyle = color;
            ctx.strokeStyle = theme.surface;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x.getPixelForValue(w.peakAt), y2.getPixelForValue(w.peak), 3.5, 0, 2 * Math.PI);
            ctx.fill();
            ctx.stroke();
        }
        const taken = [];
        for (const w of [...visible.filter(v => v === main), ...visible.filter(v => v !== main)]) {
            // no celular, a fase principal leva só o intervalo (o pico está marcado na curva)
            const text = w !== main ? t('live.peak', { time: hm(w.peakAt) })
                : narrow() ? t('live.strong', { from: hm(w.from), to: hm(w.to) }) : t('live.strongPeak', { from: hm(w.from), to: hm(w.to), peak: hm(w.peakAt) });
            const width = ctx.measureText(text).width;
            const left = Math.min(area.right - width, Math.max(area.left, x.getPixelForValue(w.peakAt) - width / 2));
            if (taken.some(([l, r]) => left < r + 8 && left + width > l - 8)) continue;
            taken.push([left, left + width]);
            ctx.fillStyle = theme.text;
            ctx.fillText(text, left, area.top - 1);
        }
        ctx.restore();
    }
});

// A fase forte de cada dose no gráfico da glicose, onde se vê o efeito, só enquanto não termina
// (recebe as pendentes, de doseActionWindows + pendingActionWindows). Retângulo claro cobrindo a
// fase forte de cada dose e uma linha tracejada vertical no pico de
// cada dose, com "pico HH:MM" embaixo (rótulos que se encostariam ficam de fora). Os retângulos se
// somam onde se sobrepõem; o trecho contínuo da dose que interessa agora leva o intervalo no alto. O tracejado é mais longo e mais fino que o da
// linha do bolus, para não confundir as duas.
export const glucoseActionMarks = (windows, color, now) => ({
    id: 'glucoseActionMarks',
    beforeDatasetsDraw(chart) {
        if (!windows.length) return;
        const { ctx, chartArea: area, scales: { x } } = chart;
        const theme = chartTheme();
        const hm = ms => state.clock.timeLabel(ms);
        const clip = ms => Math.min(area.right, Math.max(area.left, x.getPixelForValue(ms)));
        const tag = (text, tx, ty) => {
            const width = ctx.measureText(text).width;
            ctx.fillStyle = withAlpha(theme.surface, 0.85);
            ctx.fillRect(tx - 3, ty - 2, width + 6, 14);
            ctx.fillStyle = color;
            ctx.fillText(text, tx, ty);
            return width;
        };
        ctx.save();
        // um retângulo translúcido por dose: onde as fases se sobrepõem, as camadas somam e a cor
        // fica mais forte (mais insulina agindo ao mesmo tempo)
        ctx.fillStyle = withAlpha(color, 0.15);
        for (const w of windows) {
            const left = clip(w.from), right = clip(w.to);
            if (right > left) ctx.fillRect(left, area.top, right - left, area.bottom - area.top);
        }
        const spans = mergeSpans(windows);
        ctx.strokeStyle = withAlpha(color, 0.85);
        ctx.lineWidth = 1.25;
        ctx.setLineDash([7, 4]);
        for (const w of windows) {
            const px = x.getPixelForValue(w.peakAt);
            if (px < area.left || px > area.right) continue;
            ctx.beginPath();
            ctx.moveTo(px, area.top);
            ctx.lineTo(px, area.bottom);
            ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.font = `600 10px ${getComputedStyle(document.body).fontFamily}`;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        // embaixo, o horário de cada pico
        let free = -Infinity;
        for (const w of windows) {
            const px = x.getPixelForValue(w.peakAt);
            if (px < area.left || px > area.right) continue;
            const text = t('live.peak', { time: hm(w.peakAt) });
            const width = ctx.measureText(text).width;
            const tx = Math.max(area.left + 4, Math.min(area.right - width - 4, px - width / 2));
            if (tx < free) continue;
            tag(text, tx, area.bottom - 16);
            free = tx + width + 10;
        }
        // no alto, o intervalo forte do retângulo da dose que interessa agora
        const main = currentActionWindow(windows, now);
        const span = main && spans.find(sp => sp.from <= main.from && sp.to >= main.to);
        if (span) {
            const text = t('live.strongInsulin', { from: hm(span.from), to: hm(span.to) });
            const width = ctx.measureText(text).width;
            tag(text, Math.max(area.left + 4, Math.min(area.right - width - 4, clip(span.from) + 4)), area.top + 5);
        }
        ctx.restore();
    }
});

// Para leitor de tela, no gráfico da glicose: cada intervalo forte (doses próximas juntas) e os picos dele
function doseNote(windows) {
    if (!windows.length) return '';
    const hm = ms => state.clock.timeLabel(ms);
    const parts = mergeSpans(windows).map(span => {
        const peaks = windows.filter(w => w.peakAt >= span.from && w.peakAt <= span.to).map(w => hm(w.peakAt));
        return t('live.doseSpan', { from: hm(span.from), to: hm(span.to), peaks: t('live.peaks', { count: peaks.length, times: peaks.join(', ') }) });
    });
    return t('live.doseNote', { spans: parts.join('; ') });
}

// Aviso no meio de um gráfico vazio
const emptyNote = text => ({
    id: 'emptyNote',
    afterDraw(chart) {
        const { ctx, chartArea: area } = chart;
        ctx.save();
        ctx.font = `600 11px ${getComputedStyle(document.body).fontFamily}`;
        ctx.fillStyle = chartTheme().label;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, (area.left + area.right) / 2, (area.top + area.bottom) / 2);
        ctx.restore();
    }
});

// Frase sob o gráfico: a fase forte que está acontecendo, a próxima ou a última
function actionNote(windows, now) {
    const w = currentActionWindow(windows, now);
    if (!w) return '';
    const hm = ms => state.clock.timeLabel(ms);
    const peak = w.peakAt > now ? t('live.peakAt', { time: hm(w.peakAt) }) : t('live.peakWasAt', { time: hm(w.peakAt) });
    return w.from <= now && w.to >= now ? t('live.strongNow', { to: hm(w.to), peak })
        : w.from > now ? t('live.strongNext', { from: hm(w.from), to: hm(w.to), peak })
            : t('live.strongEnded', { to: hm(w.to), peak });
}

// Rótulo do eixo da insulina: com as casas que o passo precisa (0,05 e 0,25 com duas), para nunca
// virar "0,0" numa marca acima de zero
export const insulinTick = v => dec(v, Math.abs(v * 10 - Math.round(v * 10)) > 1e-9 ? 2 : v % 1 ? 1 : 0);
// Escala mínima dos dois eixos (U e U/h): o resto de um bolus antigo (0,03 U) fica perto do chão,
// como é, em vez de esticado até o topo como se fosse uma dose
export const INSULIN_AXIS_MIN_MAX = 0.2;
// Só os trechos com insulina ativa; nas pontas, um ponto em zero, para a curva sair do chão e voltar
// a ele (o valor de verdade ali, 0,004 U/h, ficava pendurado no meio do gráfico)
export const plotActive = (list, active) => list.map((p, j) => (active[j] ? p : active[j - 1] || active[j + 1] ? { x: p.x, y: 0 } : { x: p.x, y: null }));

// Insulina dos bolus (`series`, de bolusSeries) num gráfico só, no mesmo eixo de tempo da glicose: a ativa (U que ainda faltam
// agir), em área, com o eixo à esquerda; e a ação (U/h agindo naquele momento), em linha, com o eixo
// à direita. Cada eixo tem a cor da sua curva. Sem bolus agindo no período, fica vazio, com um aviso; só some quando os tratamentos não vieram.
function renderInsulinChart(series, curve, hours, xRange, windows, now, available) {
    const canvas = $('live-insulin-chart');
    if (!canvas) return;
    // Sempre que os tratamentos vieram: sem bolus agindo no período, o gráfico fica vazio, com o aviso
    show('insulin-panel', available);
    if (!available) {
        replaceChart('liveInsulin', null);
        return;
    }

    const theme = chartTheme();
    const time = ms => state.clock.timeLabel(ms);
    const iob = sumLayers(series, 'iob');
    const activity = sumLayers(series, 'activity');
    // Sem insulina ativa (antes do primeiro bolus, depois que a última dose acaba), as curvas não são
    // desenhadas: seria um traço no zero.
    const active = iob.map((p, j) => p.y >= 0.005 || activity[j].y >= 0.005);
    const plotted = list => plotActive(list, active);
    const anyActive = active.some(Boolean);
    // depois de agora: o que vem pela frente, se nada mudar
    const future = { borderDash: c => (c.p0.parsed.x >= now ? [4, 4] : undefined) };
    const hover = { pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: theme.text, pointHoverBorderColor: theme.surface, pointHoverBorderWidth: 2 };
    const ticks = color => ({ color, font: { size: 9 }, maxTicksLimit: 3, callback: insulinTick });

    insulinReadout([], time, now);
    replaceChart('liveInsulin', canvas, {
        type: 'line',
        data: {
            datasets: [
                {
                    label: t('live.iob'), unit: 'U', yAxisID: 'y', data: plotted(iob), borderColor: theme.accent, backgroundColor: withAlpha(theme.accent, 0.25),
                    fill: 'origin', borderWidth: 1.5, tension: 0.2, segment: future, ...hover
                },
                {
                    label: t('live.activity'), unit: 'U/h', yAxisID: 'y2', data: plotted(activity), borderColor: theme.series2,
                    borderWidth: 2, tension: 0.2, segment: future, ...hover
                }
            ]
        },
        options: {
            parsing: false,
            layout: { padding: { top: windows.length ? 10 : 0 } },
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: timeAxis(theme, hours, xRange, false),
                y: { position: 'left', min: 0, suggestedMax: INSULIN_AXIS_MIN_MAX, afterFit: alignY, grid: { color: theme.grid }, ticks: ticks(theme.accent) },
                y2: { position: 'right', min: 0, suggestedMax: INSULIN_AXIS_MIN_MAX, afterFit: alignRight, grid: { display: false }, ticks: ticks(theme.series2) }
            },
            plugins: {
                legend: { display: false },
                // A leitura vai na legenda, acima do gráfico: a dica flutuante cobria quase o gráfico
                // todo (ele é baixo). Onde não há insulina ativa (curva não desenhada), a legenda volta
                tooltip: {
                    enabled: false,
                    filter: item => item.raw?.y !== null,
                    external: ({ tooltip }) => insulinReadout(tooltip.opacity ? tooltip.dataPoints ?? [] : [], time, now)
                }
            }
        },
        plugins: [actionBands(windows, theme.series2, now), nowMarker(now), hoverLine, ...(anyActive ? [] : [emptyNote(curve === null ? t('live.insulinUnchosen') : t('live.noInsulin', { hours }))])]
    });

    // Texto para leitor de tela: os dois valores agora
    const at = series.times.findIndex(t => t >= now);
    const curveName = CURVES[curve]?.short ? t(CURVES[curve].short) : t('curve.nightscoutCurveName');
    if (curve === null) {
        canvas.setAttribute('aria-label', t('live.insulinUnchosen'));
        return;
    }
    const nowText = !anyActive ? ` ${t('live.noInsulinSentence', { hours })}`
        : at < 0 ? '' : ` ${t('live.insulinNow', { iob: dec(iob[at].y, 2), rate: dec(activity[at].y, 2) })}`;
    canvas.setAttribute('aria-label', `${t('live.insulinAria', { curve: curveName, dia: decAuto(series.dia) })}${nowText} ${actionNote(windows, now)}`.trim());
}

// Botões 3 h | 6 h | 12 h | 24 h: a escolha fica salva neste navegador e redesenha o gráfico
export function initLiveCharts(redraw) {
    const wire = (selector, key, attr) => {
        for (const btn of document.querySelectorAll(selector)) {
            btn.addEventListener('click', () => {
                local.set(key, btn.dataset[attr]);
                redraw();
            });
        }
    };
    wire('#live-hours button', HOURS_KEY, 'hours');
}

// Quanto dos carboidratos ativos sobe a glicose até cada minuto, na forma escolhida para o COB:
// pelo tempo, 20 min de espera e o carbs_hr do perfil; pelo sensor, como o AAPS (a subida que o
// sensor mostra continua; por isso, sem o momento da tendência, que contaria a mesma subida duas vezes)
function carbsShape({ last, readings, cob, at }) {
    const mode = cobMode();
    const effect = carbEffect({ mode, cob, treatments: last.treatments, profile: last.profile, readings, ...curveOptions(), now: at });
    return { carbEffect: effect, momentum: !(effect && mode === 'sensor') };
}

// A estimativa que a página mostraria há 30 min (pelo mesmo método de agora), do início até a leitura
// mais nova, e o valor que ela previa para agora. Com o loop, a previsão que ele mandou perto daquele
// horário; com IOB/COB, a insulina e os carboidratos ativos calculados para aquele instante pelos
// registros. null sem leitura perto de 30 min atrás ou sem previsão para comparar.
const PAST_MIN = 30;
function pastForecast({ last, allReadings, newest, fromDevice, byHabit, pattern }) {
    const MIN = 60 * 1000;
    const target = newest.timeMs - PAST_MIN * MIN;
    const upTo = allReadings.filter(r => r.timeMs <= target + 2.5 * MIN);
    const origin = upTo.at(-1);
    if (!origin || target - origin.timeMs > 5 * MIN) return null;
    const at = origin.timeMs;
    const curve = curveOptions();
    let f = null;
    if (fromDevice) f = devicePredictionNear(last.deviceStatus, at);
    else if (byHabit) f = habitForecast({ readings: chartWindow(upTo), history: upTo, pattern });
    else {
        const common = { deviceStatus: [], treatments: last.treatments, ...curve, fromServer: null, now: at };
        const cob = (cobMode() === 'sensor' ? sensorCarbsOnBoard({ ...common, readings: upTo, profile: last.profile }).cob : null)
            ?? carbsOnBoard({ ...common, profile: last.profile }).cob ?? 0;
        f = localForecast({
            readings: chartWindow(upTo), isf: last.profile?.isf, cr: last.profile?.cr,
            iob: insulinOnBoard({ ...common, dia: last.profile?.dia }).iob ?? 0,
            cob,
            insulinActed: insulinActedFraction({ treatments: last.treatments, dia: last.profile?.dia, ...curve, now: at }),
            ...carbsShape({ last, readings: upTo, cob, at })
        });
    }
    const points = (f?.points ?? []).filter(p => p.timeMs >= at - MIN && p.timeMs <= newest.timeMs + 2.5 * MIN);
    const end = points.reduce((b, p) => (!b || Math.abs(p.timeMs - newest.timeMs) < Math.abs(b.timeMs - newest.timeMs) ? p : b), null);
    if (!end || Math.abs(end.timeMs - newest.timeMs) > 2.5 * MIN) return null;
    return { points, predicted: end.val, minutes: Math.round((newest.timeMs - at) / MIN) };
}

// A situação de agora, para a faixa pelos instantes parecidos: sem bolus (fora os microbolus do loop)
// nem carboidrato nas 3 h antes, o minuto do dia no fuso do paciente e a tendência (mg/dL por min).
// Sem os tratamentos (não vieram), a insulina fica de fora da comparação.
function situationNow(treatments, newest, slope) {
    const at = newest.timeMs;
    const quiet = !Array.isArray(treatments) ? null : !treatments.some(tr => {
        const when = Date.parse(tr.created_at) || Number(tr.mills);
        const dose = Number(tr.insulin) > 0 && !(tr.isSMB === true || /smb/i.test(tr.type || ''));
        return (dose || Number(tr.carbs) > 0) && when <= at && at - when <= QUIET_MS;
    });
    const p = state.clock.parts(at);
    return { quiet, minute: p.hour * 60 + p.minute, slope };
}

// "sem bolus nem carboidrato nas 3 h antes, mesma parte do dia, glicose estável"
function likeText(filters, now) {
    const parts = {
        quiet: now.quiet ? t('live.likeQuiet') : t('live.likeActive'),
        part: t('live.likePart'),
        stable: Math.abs(now.slope) <= STABLE_SLOPE ? t('live.likeStable') : t('live.likeMoving')
    };
    return filters.map(f => parts[f]).join(', ');
}
