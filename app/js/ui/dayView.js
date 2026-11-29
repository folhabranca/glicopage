// Desenho de um dia (um gráfico com glicose, tratamentos, eventos, insulina e carboidratos ativos e a
// basal; os números do dia ao lado; os registros) e a grade de perfis diários. Usado pela aba Diário
// e pelos dias em detalhe da impressão do relatório.
// `ctx`: { treatments, insulin (dailyInsulin com timeline), dia, profile, available, layers }
import { RANGES, RANGE_KEYS, RANGE_COLORS, classify } from '../config.js';
import { treatmentMarkers, markerGroups, gapLimit, withGaps } from '../liveChart.js';
import { dayEvents, daySummary, dayMarks, dayInsulinSeries, dayCobSeries, dayInsulinLine } from '../daily.js';
import { fmtBg, unitLabel, toDisplay, dec, decAuto, isMmol, rangeLabel } from '../units.js';
import { h, chartTheme } from '../dom.js';
import { state } from '../state.js';
import { replaceChart, pointColor, zonesPlugin, axisTitle, isNarrow, readoutTooltip, timedTooltip, timeCursor } from './charts.js';
import { withAlpha, rangeFill } from '../palette.js';
import { markerLabels, bolusLines } from './liveCharts.js';
import { curveOptions, cobMode } from './insulinCurve.js';
import { num, timeOf, isSmb } from '../treatment.js';
import { activeProfile } from '../forecast.js';
import { t, K, weekOrder } from '../i18n.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
// siglas dos dias (0 = domingo); a grade começa no dia de costume do idioma (weekOrder)
const WEEK_SHORT = [K('weekShort.0'), K('weekShort.1'), K('weekShort.2'), K('weekShort.3'), K('weekShort.4'), K('weekShort.5'), K('weekShort.6')];
const WEEKDAYS = [K('weekday.0'), K('weekday.1'), K('weekday.2'), K('weekday.3'), K('weekday.4'), K('weekday.5'), K('weekday.6')];
// Nome do dia da semana (0 = domingo), no idioma da tela
export const weekdayName = i => t(WEEKDAYS[i]);

// Eixo de 00:00 a 24:00, marcas de 3 em 3 h
function dayAxis(theme, day, labels = true) {
    return {
        type: 'linear', min: day.start, max: day.end + 1,
        grid: { color: theme.grid },
        ticks: { display: labels, color: theme.label, font: { size: 9 }, maxRotation: 0, callback: v => (v > day.end ? '24:00' : state.clock.timeLabel(v)) },
        afterBuildTicks: axis => { axis.ticks = Array.from({ length: 9 }, (_, i) => ({ value: day.start + i * 3 * HOUR })); }
    };
}
const alignY = axis => { axis.width = 56; };

// Camadas do gráfico de um dia (todas ligadas por padrão)
export const DAY_LAYERS = ['basal', 'bolus', 'carbs', 'iob', 'cob', 'events', 'bg'];
const ALL_LAYERS = Object.fromEntries(DAY_LAYERS.map(k => [k, true]));

// Cor de cada tipo de faixa (eventos com duração)
const SPAN_COLOR = { exercise: 'series2', target: 'accent', override: 'warn', offline: 'faint', profile: 'label', suspend: 'bad' };
const clip = (text, n = 26) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// Anotações e eventos por cima da glicose: faixas para os que têm duração (com o nome embaixo) e
// linhas pontilhadas para os pontuais (com o texto no alto, em até 3 fileiras para não se encostarem)
const eventsPlugin = (spans, marks) => ({
    id: 'dayEvents',
    beforeDatasetsDraw(chart) {
        const { ctx, scales: { x, y } } = chart;
        const theme = chartTheme();
        ctx.save();
        for (const s of spans) {
            const left = Math.max(x.left, x.getPixelForValue(s.from)), right = Math.min(x.right, x.getPixelForValue(s.to));
            if (right <= left) continue;
            ctx.fillStyle = withAlpha(theme[SPAN_COLOR[s.kind]] || theme.label, 0.12);
            ctx.fillRect(left, y.top, right - left, y.bottom - y.top);
        }
        ctx.strokeStyle = withAlpha(theme.label, 0.7);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        for (const m of marks) {
            const px = x.getPixelForValue(m.time);
            ctx.beginPath();
            ctx.moveTo(px, y.top);
            ctx.lineTo(px, y.bottom);
            ctx.stroke();
        }
        ctx.restore();
    },
    afterDatasetsDraw(chart) {
        const { ctx, scales: { x, y } } = chart;
        const theme = chartTheme();
        ctx.save();
        ctx.font = `600 9px ${getComputedStyle(document.body).fontFamily}`;
        ctx.textBaseline = 'top';
        const label = (text, px, py, color) => {
            const width = ctx.measureText(text).width;
            const tx = Math.max(x.left + 2, Math.min(x.right - width - 2, px));
            ctx.fillStyle = withAlpha(theme.surface, 0.85);
            ctx.fillRect(tx - 2, py - 1, width + 4, 11);
            ctx.fillStyle = color;
            ctx.fillText(text, tx, py);
            return tx + width;
        };
        const rows = [-Infinity, -Infinity, -Infinity];
        for (const m of marks) {
            const text = clip(m.text);
            const px = x.getPixelForValue(m.time) + 3;
            const row = rows.findIndex(end => px > end + 4);
            if (row < 0) continue;
            rows[row] = label(text, px, y.top + 2 + row * 12, theme.text);
        }
        let free = -Infinity;
        for (const s of spans) {
            const px = Math.max(x.left, x.getPixelForValue(s.from)) + 3;
            if (px < free) continue;
            free = label(clip(s.text, 22), px, y.bottom - 13, theme[SPAN_COLOR[s.kind]] || theme.label) + 6;
        }
        ctx.restore();
    }
});

// Gráfico de um dia, como o "Dia a dia" do Nightscout: glicose com bolus, carboidratos, glicemia de
// dedo, anotações e eventos; insulina ativa e carboidratos ativos em linhas finas (escalas próprias,
// sem eixo: o valor aparece ao passar o mouse); e a basal numa faixa embaixo. `ctx`: { treatments,
// insulin (dailyInsulin com timeline), dia, profile, profiles, available, layers }
const DAY_READOUT_IDLE = K('day.readoutIdle');

function drawDayChart(key, canvas, day, readings, ctx) {
    const L = ctx.layers || ALL_LAYERS;
    const theme = chartTheme();
    const target = RANGE_COLORS.target;
    const { curve, peak } = curveOptions();
    const end = Math.min(day.end, Date.now());
    const point = m => ({ x: m.timeMs, y: toDisplay(m.y), amount: m.amount });
    const real = readings.map(r => ({ x: r.timeMs, y: toDisplay(r.val) }));
    const markers = (readings.length ? treatmentMarkers(ctx.treatments, readings, day.start, day.end) : [])
        .filter(m => (m.kind === 'bolus' ? L.bolus : L.carbs));
    const bolus = markers.filter(m => m.kind === 'bolus').map(point);
    const carbs = markers.filter(m => m.kind === 'carbs').map(point);
    const extra = dayMarks(ctx.treatments, day.start, day.end);
    const spans = L.events ? extra.spans : [];
    const marks = L.events ? extra.marks : [];
    const bg = L.bg ? extra.bg.map(b => ({ x: b.time, y: toDisplay(b.glucose) })) : [];
    const timeline = L.basal ? (ctx.insulin?.timeline || []).filter(p => p.t >= day.start && p.t <= day.end + 1) : [];
    const showBasal = timeline.length > 0;
    // o perfil que valia neste dia (`ctx.profiles`: histórico do Nightscout), lido ao meio-dia
    const dayProfile = (ctx.profiles && activeProfile(ctx.profiles, day.start + 12 * 60 * 60 * 1000)) || ctx.profile;
    const dia = dayProfile?.dia > 0 && ctx.profiles ? dayProfile.dia : ctx.dia;
    // Sem o cálculo escolhido no Tempo real (não há padrão), o dia fica sem as linhas de IOB e COB
    const ins = L.iob && curve !== null && ctx.available && end > day.start
        ? dayInsulinSeries({ treatments: ctx.treatments, timeline: ctx.insulin?.timeline, from: day.start, to: end, dia, curve, peak })
        : null;
    const cob = L.cob && curve !== null && cobMode() !== null && ctx.available && dayProfile && end > day.start
        ? dayCobSeries({ treatments: ctx.treatments, profile: { ...dayProfile, dia: dia ?? dayProfile.dia }, from: day.start, to: end, curve, peak, mode: cobMode(), readings: ctx.cobReadings || readings })
        : null;
    const iobPoints = ins ? ins.times.map((t, i) => ({ x: t, y: ins.total[i] })) : [];
    // só enquanto há carboidratos ativos (o zero viraria uma linha no pé do gráfico o dia todo); as
    // pontas em zero ficam, para a curva sair do chão e voltar a ele
    const cobPoints = cob ? cob.times.map((t, i) => ({ x: t, y: cob.cob[i] > 0 || cob.cob[i - 1] > 0 || cob.cob[i + 1] > 0 ? cob.cob[i] : null })) : [];
    const maxOf = list => Math.max(0, ...list.map(p => p.y ?? 0));
    const top = Math.max(RANGES.veryHigh + 30, ...readings.map(r => r.val + 30), ...extra.bg.map(b => b.glucose + 30));
    const time = ms => state.clock.timeLabel(ms);
    const datasets = [
        {
            id: 'glucose', label: t('day.glucose'), unit: 'glucose', yAxisID: 'y', data: withGaps(real, gapLimit(real.map(p => p.x))), borderColor: target, borderWidth: 2.5, pointRadius: 0, tension: 0.2,
            segment: { borderColor: c => pointColor(c.p1.raw?.y, target) }, spanGaps: false, order: 1
        }
    ];
    if (iobPoints.length) datasets.push({
        id: 'iob', label: t('day.iob'), unit: 'U', yAxisID: 'yIob', data: iobPoints, borderColor: withAlpha(theme.accent, 0.8),
        backgroundColor: withAlpha(theme.accent, 0.08), fill: 'origin', borderWidth: 1.5, pointRadius: 0, tension: 0.2, order: 3
    });
    if (cobPoints.some(p => p.y > 0)) datasets.push({
        id: 'cob', label: cob.mode === 'sensor' ? t('day.cobSensor') : t('day.cobTime'), unit: 'g', yAxisID: 'yCob', data: cobPoints, borderColor: withAlpha(theme.warn, 0.85),
        borderDash: [5, 3], borderWidth: 1.5, pointRadius: 0, tension: 0.2, fill: false, order: 3
    });
    if (bolus.length) datasets.push({
        type: 'scatter', id: 'bolus', label: t('day.bolus'), unit: 'bolus', yAxisID: 'y', data: bolus, pointStyle: 'triangle', rotation: 180, pointRadius: 8, pointHoverRadius: 10,
        backgroundColor: theme.accent, borderColor: theme.surface, borderWidth: 2, order: 0
    });
    if (carbs.length) datasets.push({
        type: 'scatter', id: 'carbs', label: t('day.carbs'), unit: 'carbs', yAxisID: 'y', data: carbs, pointStyle: 'circle', pointRadius: 6, pointHoverRadius: 8,
        backgroundColor: theme.surface, borderColor: theme.text, borderWidth: 2, order: 0
    });
    if (bg.length) datasets.push({
        type: 'scatter', id: 'bg', label: t('day.bg'), unit: 'glucose', yAxisID: 'y', data: bg, pointStyle: 'circle', pointRadius: 5, pointHoverRadius: 7,
        backgroundColor: theme.bad, borderColor: theme.surface, borderWidth: 2, order: 0
    });
    if (showBasal) {
        datasets.push({
            id: 'basal', label: t('day.basal'), unit: 'U/h', yAxisID: 'yBasal', data: timeline.map(p => ({ x: p.t, y: p.rate })), stepped: 'before',
            borderColor: theme.series2, backgroundColor: withAlpha(theme.series2, 0.3), fill: 'origin', borderWidth: 1.25, pointRadius: 0, order: 2
        }, {
            id: 'basalScheduled', label: t('day.basalScheduled'), unit: 'U/h', yAxisID: 'yBasal', data: timeline.filter(p => p.scheduled !== null).map(p => ({ x: p.t, y: p.scheduled })), stepped: 'before',
            borderColor: theme.label, borderDash: [4, 3], borderWidth: 1, pointRadius: 0, fill: false, order: 2
        });
    }
    const glucoseValue = v => `${isMmol() ? dec(v, 1) : Math.round(v)} ${unitLabel()}`;
    // Leitura do celular, curta: "14:05 · 140 mg/dL · IOB 1,20 U · COB 12 g · basal 0,85 U/h"
    const shortTip = c => {
        const u = c.dataset.unit;
        const id = c.dataset.id;
        if (id === 'glucose') return glucoseValue(c.raw.y);
        if (id === 'bg') return t('day.shortBg', { value: glucoseValue(c.raw.y) });
        if (u === 'bolus') return t('day.shortBolus', { units: dec(c.raw.amount, 2) });
        if (u === 'carbs') return t('day.shortCarbs', { grams: dec(c.raw.amount, 0) });
        if (id === 'iob') return t('day.shortIob', { units: dec(c.raw.y, 2) });
        if (id === 'cob') return c.raw.y > 0 ? t('day.shortCob', { grams: dec(c.raw.y, 0) }) : '';
        if (id === 'basal') return t('day.shortBasal', { rate: dec(c.raw.y, 2) });
        return ''; // a basal programada fica de fora (a entregue já está)
    };
    replaceChart(key, canvas, {
        type: 'line',
        data: { datasets },
        options: {
            parsing: false,
            normalized: true,
            layout: { padding: { right: 6 } },
            // a dica segue a hora sob o mouse (charts.js): a leitura daquele horário e o que mais houver nele
            interaction: { mode: 'time', intersect: false },
            scales: {
                x: dayAxis(theme, day),
                // a basal embaixo: no empilhamento do Chart.js, o eixo declarado antes fica embaixo
                ...(showBasal ? {
                    yBasal: {
                        position: 'left', stack: 'day', stackWeight: 1, offset: true, min: 0, afterFit: alignY,
                        grid: { color: theme.grid }, ticks: { color: theme.series2, font: { size: 9 }, maxTicksLimit: 2 },
                        title: axisTitle('U/h', theme, 8)
                    }
                } : {}),
                y: {
                    position: 'left', stack: 'day', stackWeight: 4, afterFit: alignY,
                    min: toDisplay(40), max: toDisplay(Math.min(400, Math.ceil(top / 50) * 50)),
                    grid: { color: theme.grid }, ticks: { color: theme.label, font: { size: 10 } },
                    title: axisTitle(t('chart.glucoseAxis', { unit: unitLabel() }), theme)
                },
                // escalas próprias, sem eixo: a curva ocupa até ~40% da altura
                yIob: { display: false, min: Math.min(0, ...iobPoints.map(p => p.y)) * 2.5, max: Math.max(1, maxOf(iobPoints)) * 2.5 },
                yCob: { display: false, min: 0, max: Math.max(10, maxOf(cobPoints)) * 2.5 }
            },
            plugins: {
                legend: { display: false },
                // computador: a dica ao lado do ponto; celular: a leitura numa linha acima do gráfico,
                // com nomes curtos (a dica, com até 6 linhas, cobria o gráfico do dia)
                tooltip: isNarrow()
                    ? readoutTooltip(canvas.closest('.day-row')?.querySelector('.day-row__readout'), { title: items => time(items[0].raw.x), label: shortTip, idle: t(DAY_READOUT_IDLE), time })
                    : timedTooltip({
                        time,
                        title: items => (items.length ? time(items[0].raw.x) : ''),
                        label: c => {
                            const u = c.dataset.unit;
                            if (u === 'bolus') return ` ${t('day.tipBolus', { units: dec(c.raw.amount, 2) })}`;
                            if (u === 'carbs') return ` ${t('day.tipCarbs', { grams: dec(c.raw.amount, 0) })}`;
                            if (u === 'glucose') return ` ${t('day.tipValue', { name: c.dataset.label, value: glucoseValue(c.raw.y) })}`;
                            return ` ${t('day.tipValue', { name: c.dataset.label, value: `${dec(c.raw.y, u === 'g' ? 0 : 2)} ${u}` })}`;
                        }
                    })
            }
        },
        plugins: [zonesPlugin(`${key}Band`, 8), eventsPlugin(spans, marks), bolusLines(bolus), markerLabels(markerGroups(markers)), timeCursor]
    });
    const parts = [t('day.ariaReadings', { count: readings.length }), t('day.ariaBolus', { count: bolus.length }), t('day.ariaCarbs', { count: carbs.length })];
    if (bg.length) parts.push(t('day.ariaBg', { count: bg.length }));
    if (marks.length + spans.length) parts.push(t('day.ariaEvents', { count: marks.length + spans.length }));
    const summary = { date: day.label, parts: parts.join(', ') };
    canvas.setAttribute('aria-label', showBasal ? t('day.ariaWithBasal', summary) : t('day.aria', summary));
    return { iob: Boolean(iobPoints.length), cob: cobPoints.some(p => p.y > 0), basal: showBasal };
}

// ---------- Números do dia (e do período) ----------

const kvRows = rows => rows.filter(Boolean).map(([k, v]) => h('div', { className: 'kv__row' }, h('span', { className: 'kv__key' }, k), h('span', { className: 'kv__val' }, v)));
const pctText = v => `${dec(v, v < 10 && v > 0 ? 1 : 0)}%`;

// Glicose: faixas, média, CV, mínima e máxima, uso do sensor e hipoglicemias (`s`: daySummary)
export function glucoseRows(s) {
    const u = unitLabel();
    return [
        [t('stats.inRange'), s.pct ? pctText(s.pct.target) : '--'],
        [t('stats.below'), s.pct ? pctText(s.pct.low + s.pct.veryLow) : '--'],
        [t('stats.above'), s.pct ? pctText(s.pct.high + s.pct.veryHigh) : '--'],
        [t('stats.mean'), s.mean === null ? '--' : `${fmtBg(s.mean)} ${u}`],
        [t('stats.cv'), s.cv === null ? '--' : `${dec(s.cv, 0)}%`],
        [t('stats.minMax'), s.min === null ? '--' : t('stats.minMaxValue', { min: fmtBg(s.min), max: fmtBg(s.max), unit: u })],
        [t('stats.coverage'), s.readings ? t('stats.coverageValue', { pct: dec(s.coverage, 0), count: s.readings }) : t('stats.noReadings')],
        [t('stats.hypos'), s.readings ? (s.hypoLevel2 ? t('stats.hyposLevel2', { count: s.hypo, level2: s.hypoLevel2, limit: fmtBg(RANGES.veryLow) }) : String(s.hypo)) : '--']
    ];
}

// Insulina: total, bolus e basal (com a % de cada), a basal programada e o que as temporárias
// acrescentaram ou cortaram, e os SMB. `d`: um dia ou a média de dailyInsulin
export function insulinRows(d) {
    if (!d) return [[t('daily.insulin'), t('daily.noTreatments')]];
    const share = v => (d.total ? ` · ${dec((v / d.total) * 100, 0)}%` : '');
    const rows = [
        [t('stats.total'), d.total === null ? '--' : `${dec(d.total, 1)} U`],
        [t('stats.bolus'), d.bolus === null ? '--' : `${dec(d.bolus, 1)} U${share(d.bolus)}`],
        [t('stats.basal'), d.basal === null ? t('stats.noBasal') : `${dec(d.basal, 1)} U${share(d.basal)}`]
    ];
    if (d.scheduled !== null && d.scheduled !== undefined && d.basal !== null) {
        rows.push([t('stats.basalScheduled'), `${dec(d.scheduled, 1)} U`]);
        if (d.tempExtra >= 0.05) rows.push([t('stats.tempExtra'), `+${dec(d.tempExtra, 1)} U`]);
        if (d.tempCut >= 0.05) rows.push([t('stats.tempCut'), `−${dec(d.tempCut, 1)} U`]);
    }
    if (d.smb >= 0.05) rows.push([t('stats.smb'), `${dec(d.smb, 1)} U`]);
    return rows;
}

// Alimentação: carboidratos (com o número de registros), proteína e gordura quando registradas
export function foodRows(d) {
    if (!d) return [[t('stats.carbs'), '--']];
    const grams = d.carbs ? `${dec(d.carbs, 0)} g` : null;
    const hasMeals = d.meals !== undefined && d.meals !== null;
    const rows = [[t('stats.carbs'), !grams ? t('stats.noneRecorded')
        : hasMeals ? t('stats.carbsInMeals', { grams, count: d.meals, n: decAuto(d.meals) }) : grams]];
    if (d.protein >= 0.5) rows.push([t('stats.protein'), `${dec(d.protein, 0)} g`]);
    if (d.fat >= 0.5) rows.push([t('stats.fat'), `${dec(d.fat, 0)} g`]);
    return rows;
}

// Barra das faixas do dia (do muito baixo ao muito alto)
export function renderRanges(bar, s) {
    bar.replaceChildren(...(s.pct ? RANGE_KEYS.map(k => h('span', { title: `${rangeLabel(k)}: ${dec(s.pct[k], 1)}%`, style: { width: `${s.pct[k]}%`, background: rangeFill(k) } })) : []));
}

// Barra bolus × basal (na ordem das linhas), como a pizza do Nightscout
export function renderSplit(bar, d) {
    const theme = chartTheme();
    const ok = d && d.total > 0 && d.basal !== null;
    bar.replaceChildren(...(ok ? [
        h('span', { title: t('stats.bolusShare', { pct: dec((d.bolus / d.total) * 100, 0) }), style: { width: `${(d.bolus / d.total) * 100}%`, background: theme.accent } }),
        h('span', { title: t('stats.basalShare', { pct: dec((d.basal / d.total) * 100, 0) }), style: { width: `${(d.basal / d.total) * 100}%`, background: theme.series2 } })
    ] : []));
    bar.classList.toggle('hidden', !ok);
}

// Os números ao lado do gráfico do dia
function renderDayStats(aside, s, insulinDay) {
    const ranges = h('div', { className: 'daily-ranges', 'aria-hidden': 'true' });
    renderRanges(ranges, s);
    const split = h('div', { className: 'split-bar mt', 'aria-hidden': 'true' });
    renderSplit(split, insulinDay);
    // Recolhido, cada dia fica da altura do gráfico: a faixa, os números da glicose (no celular, só os
    // 4 primeiros: no alvo, abaixo, acima, média) e uma linha de resumo da insulina e da alimentação.
    // O detalhe abre no botão "Mais números do dia". Na impressão, tudo aparece e o botão some
    // (CSS: .day-row__glucose-more, .day-row__more, .day-row__summary, .day-row__toggle).
    const glucose = glucoseRows(s);
    const glucoseMore = h('div', { className: 'kv day-row__glucose-more' }, kvRows(glucose.slice(4)));
    const summary = h('p', { className: 'day-row__summary' }, dayInsulinLine(insulinDay));
    const more = h('div', { className: 'day-row__more' },
        h('h4', {}, t('daily.insulin')), split,
        h('div', { className: 'kv' }, kvRows(insulinRows(insulinDay))),
        h('h4', {}, t('stats.food')),
        h('div', { className: 'kv' }, kvRows(foodRows(insulinDay))));
    const toggle = h('button', { type: 'button', className: 'btn-link day-row__toggle', 'aria-expanded': 'false' }, t('day.more'));
    toggle.addEventListener('click', () => {
        const open = aside.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? t('day.less') : t('day.more');
    });
    aside.replaceChildren(ranges, h('div', { className: 'kv mt' }, kvRows(glucose.slice(0, 4))), glucoseMore, summary, more, toggle);
}

// Um dia completo (cabeçalho, gráfico, números e registros), para o Diário e o anexo da impressão.
// `extra`: elemento opcional no cabeçalho (ex.: botão de marcar). Devolve { el, draw }: o gráfico e os
// números só são desenhados em draw(), para desenhar só os dias que aparecem na tela.
export function dayRow({ key, day, readings, ctx, title, note = '', extra = null }) {
    const canvas = h('canvas', { role: 'img', 'aria-label': t('day.ariaShort', { date: day.label }) });
    const aside = h('aside', { className: 'day-row__stats' });
    const events = h('div', { className: 'custom-table-wrap mt' });
    const details = h('details', { className: 'day-row__events' }, h('summary', {}, t('day.records')), events);
    const el = h('article', { className: 'card day-row', id: `day-${day.key}`, dataset: { day: day.key } },
        h('div', { className: 'day-row__head' },
            h('div', {}, h('h3', { className: 'card__title' }, title), note ? h('span', { className: 'muted' }, ` ${note}`) : ''),
            extra || ''),
        readings.length ? '' : h('p', { className: 'hint' }, t('day.noReadings')),
        h('div', { className: 'day-row__body' },
            // celular: a hora e os valores do ponto tocado nesta linha, e não por cima do gráfico
            h('div', {}, h('p', { className: 'chart-readout day-row__readout screen-only' }, t(DAY_READOUT_IDLE)), h('div', { className: 'chart chart--dayfull' }, canvas)),
            aside),
        details);
    let drawn = false;
    const draw = () => {
        if (drawn) return;
        drawn = true;
        drawDayChart(key, canvas, day, readings, ctx);
        renderDayStats(aside, daySummary({ readings, day }), ctx.insulin?.days.find(d => d.key === day.key) || null);
        renderEvents(events, day, readings, ctx.treatments);
    };
    return { el, draw, get drawn() { return drawn; } };
}

export function renderEvents(wrap, day, readings, treatments) {
    const rows = [];
    for (const tr of treatments) {
        const time = timeOf(tr);
        if (!(time >= day.start && time <= day.end)) continue;
        const smb = isSmb(tr);
        const insulin = tr.eventType === 'Combo Bolus' && num(tr.enteredinsulin) > 0 ? num(tr.enteredinsulin) : num(tr.insulin);
        if (insulin > 0) rows.push({ time, text: smb ? t('day.eventSmb', { units: dec(insulin, 2) }) : t('day.tipBolus', { units: dec(insulin, 2) }), smb, amount: insulin });
        if (num(tr.carbs) > 0) {
            const grams = dec(num(tr.carbs), 0);
            rows.push({ time, text: num(tr.fat) || num(tr.protein)
                ? t('day.eventCarbsMacros', { grams, fat: dec(num(tr.fat), 0), protein: dec(num(tr.protein), 0) }) : t('day.tipCarbs', { grams }) });
        }
    }
    for (const e of dayEvents(treatments, day.start, day.end)) {
        rows.push({ time: e.time, text: e.glucose !== null ? t('day.eventBg', { value: `${fmtBg(e.glucose)} ${unitLabel()}` }) : e.text, notes: e.notes });
    }
    rows.sort((a, b) => a.time - b.time);
    // SMBs são muitos: um resumo em vez de uma linha cada
    const smbs = rows.filter(r => r.smb);
    const list = rows.filter(r => !r.smb);
    if (!list.length && !smbs.length) {
        wrap.replaceChildren(h('p', { className: 'hint' }, readings.length ? t('day.noRecordsToday') : t('day.noRecords')));
        return;
    }
    const table = h('table', { className: 'custom-table' },
        h('thead', {}, h('tr', {}, h('th', {}, t('dist.hour')), h('th', {}, t('day.record')), h('th', {}, t('event.remark')))),
        h('tbody', {}, list.map(r => h('tr', {}, h('td', {}, state.clock.timeLabel(r.time)), h('td', {}, r.text), h('td', {}, r.notes || '')))));
    const smbTotal = smbs.reduce((sum, r) => sum + r.amount, 0);
    wrap.replaceChildren(table, smbs.length ? h('p', { className: 'hint mt' }, t('day.smbSummary', { count: smbs.length, units: dec(smbTotal, 2) })) : '');
}

// ---------- Grade de perfis diários ----------

// Um quadro por dia, em semanas do calendário que começam no dia de costume do idioma (domingo no
// Brasil, segunda na Espanha e na França). `summaries`: Map
// key → daySummary (calculado aqui quando falta). `onPick(key)`: clique num dia.
export function renderGrid(grid, { days, readings, selectedKey = null, onPick, summaries = null }) {
    // células vazias antes do primeiro dia, até o começo da semana
    const order = weekOrder();
    const lead = order.indexOf(days[0].weekday);
    const cells = [
        ...order.map(d => h('span', { className: 'daily-grid__head' }, t(WEEK_SHORT[d]))),
        ...Array.from({ length: lead }, () => h('span', {}))
    ];
    for (const day of days) {
        const values = readings.filter(r => r.timeMs >= day.start && r.timeMs <= day.end);
        const s = summaries?.get(day.key) || daySummary({ readings: values, day });
        const inRange = s.pct ? Math.round(s.pct.target) : null;
        const severe = s.hypoLevel2 > 0;
        const canvas = h('canvas', { width: 160, height: 50, 'aria-hidden': 'true' });
        const cell = h('button', {
            type: 'button', className: `daily-cell${values.length ? '' : ' daily-cell--empty'}${severe ? ' daily-cell--hypo' : ''}`,
            'aria-label': [t('daily.dayTitle', { weekday: weekdayName(day.weekday), date: day.label }),
                inRange === null ? t('stats.noReadings') : t('grid.inRange', { pct: inRange }),
                ...(s.mean !== null && s.mean !== undefined ? [t('grid.mean', { value: `${fmtBg(s.mean)} ${unitLabel()}` })] : []),
                ...(severe ? [t('grid.severe', { count: s.hypoLevel2, limit: fmtBg(RANGES.veryLow) })] : [])].join(', '),
            onClick: () => onPick?.(day.key)
        }, h('span', { className: 'daily-cell__date' }, day.shortLabel, severe ? h('span', { className: 'daily-cell__hypo', title: t('grid.hypoTitle', { limit: fmtBg(RANGES.veryLow) }) }, ` ▼${s.hypoLevel2}`) : ''), canvas,
        // % no alvo e média do dia: por extenso no computador; no celular (7 colunas estreitas), só os
        // números, um embaixo do outro (o subtítulo do cartão diz o que são)
        h('span', { className: 'daily-cell__tir' },
            h('span', { className: 'daily-cell__long' }, inRange === null ? t('stats.noReadings') : t('grid.inRange', { pct: inRange })),
            h('span', { className: 'daily-cell__short' }, inRange === null ? '—' : `${inRange}%`)),
        s.mean !== null && s.mean !== undefined ? h('span', { className: `daily-cell__mean r-${classify(s.mean)}` },
            h('span', { className: 'daily-cell__long' }, t('grid.mean', { value: fmtBg(s.mean) })),
            h('span', { className: 'daily-cell__short' }, fmtBg(s.mean))) : '');
        if (day.key === selectedKey) cell.setAttribute('aria-current', 'date');
        cells.push(cell);
        drawMini(canvas, day, values);
    }
    grid.replaceChildren(...cells);
}

// Perfil de um dia em miniatura: faixa-alvo, curva colorida pela faixa, escala fixa 40–350 mg/dL
function drawMini(canvas, day, readings) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const LOW = 40, HIGH = 350;
    const x = t => ((t - day.start) / (day.end + 1 - day.start)) * W;
    const y = v => H - ((Math.min(HIGH, Math.max(LOW, v)) - LOW) / (HIGH - LOW)) * H;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = withAlpha(RANGE_COLORS.target, 0.15);
    ctx.fillRect(0, y(RANGES.high), W, y(RANGES.low) - y(RANGES.high));
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    // a mesma regra dos gráficos grandes: leitura que falta abre um buraco
    const maxGap = gapLimit(readings.map(r => r.timeMs));
    for (let i = 1; i < readings.length; i++) {
        const a = readings[i - 1], b = readings[i];
        if (b.timeMs - a.timeMs > maxGap) continue;
        ctx.strokeStyle = RANGE_COLORS[classify(b.val)];
        ctx.beginPath();
        ctx.moveTo(x(a.timeMs), y(a.val));
        ctx.lineTo(x(b.timeMs), y(b.val));
        ctx.stroke();
    }
}
