/*
 * GlicoPage — núcleo dos relatórios customizados (módulo ES).
 *
 * Escuta o evento `glicopage:report`, disparado pelo app sempre que o relatório é
 * desenhado (carregamento, troca de período, tema, fonte, unidade ou impressão), e
 * renderiza cada relatório registrado num card ao final da aba "Relatório" (ou depois de uma
 * seção do relatório, com a opção `after`).
 *
 * Os arquivos em custom/reports/ são scripts comuns que chamam GlicoPage.register().
 * Para criar um relatório veja custom/reports/_template.js.
 */
import { RANGES } from '../js/config.js';
import { rangeFills } from '../js/palette.js';
import * as stats from '../js/stats.js';
import { fmtBg, unitLabel, toDisplay, rangeLabel, rangeText, isMmol } from '../js/units.js';
import { state } from '../js/state.js';
import { getProfile } from '../js/profiles.js';
import { safeHtml, chartTheme } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';

const reports = [];
const charts = new Map(); // id do relatório -> [Chart]
let lastDetail = null;

function register(report) {
    if (!report || !report.id || typeof report.render !== 'function') {
        console.error('[GlicoPage] relatório inválido (precisa de id e render):', report);
        return;
    }
    if (reports.some(r => r.id === report.id)) {
        console.warn(`[GlicoPage] relatório "${report.id}" já registrado, ignorando duplicata`);
        return;
    }
    reports.push(report);
    if (lastDetail) renderOne(report, lastDetail);
}

function rootEl() {
    let root = document.getElementById('extra-reports');
    if (root) return root;
    const container = document.getElementById('page-report');
    if (!container) return null;
    root = document.createElement('div');
    root.id = 'extra-reports';
    root.className = 'stack';
    // Antes da folha de anotações médicas: na impressão, as anotações fecham o relatório
    container.insertBefore(root, document.getElementById('paper-notes'));
    return root;
}

// Título e subtítulo: texto, ou função que devolve o texto no idioma da tela (GlicoPage.t)
const textOf = value => (typeof value === 'function' ? value() : value);

function cardFor(report) {
    let card = document.getElementById(`custom-report-${report.id}`);
    if (card) return card;
    card = document.createElement('div');
    card.id = `custom-report-${report.id}`;
    card.className = 'card custom-report' + (report.print === false ? ' screen-only' : '');
    card.innerHTML = `
        <div class="custom-report-header">
            <h3 class="card__title">${safeHtml(textOf(report.title) || report.id)}</h3>
            ${report.subtitle ? `<p class="card__subtitle">${safeHtml(textOf(report.subtitle))}</p>` : ''}
        </div>
        <div class="custom-report-body mt"></div>`;
    // `after`: seção do relatório (data-print-section) depois da qual o card entra; sem ela, ou se a
    // seção não existir, vai para o fim, junto dos outros relatórios extras
    const anchor = report.after && document.querySelector(`#page-report [data-print-section="${CSS.escape(report.after)}"]`);
    if (anchor) anchor.after(card);
    else rootEl().appendChild(card);
    return card;
}

function destroyCharts(id) {
    (charts.get(id) || []).forEach(c => { try { c.destroy(); } catch { /* já destruído */ } });
    charts.set(id, []);
}

const Util = {
    safeHtml,
    mean: stats.mean,
    sd: stats.sd,
    percentile: (sorted, p) => stats.percentileSorted(sorted, p * 100),
    pct: (n, total) => (total ? (n / total) * 100 : 0),
    fmt: (n, digits = 0) => (isFinite(n) ? n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—'),
    fmtBg: (mgdl, withUnit = false) => fmtBg(mgdl, { withUnit }),
    // Date ou ms, sempre no fuso do paciente (como o resto do relatório)
    fmtTime: d => state.clock.timeLabel(+d),
    fmtDate: d => state.clock.shortDayLabel(+d),
    fmtDuration(min) {
        min = Math.round(min);
        return min < 60 ? t('time.minutes', { min }) : t('custom.durationShort', { h: Math.floor(min / 60), min: String(min % 60).padStart(2, '0') });
    },
    // Tabela simples: columns = [{ label, align? }], rows = [[células HTML]]
    table(columns, rows) {
        const head = columns.map(c => `<th class="${c.align === 'right' ? 'num' : ''}">${safeHtml(c.label)}</th>`).join('');
        const body = rows.map(r => `<tr>${r.map((cell, i) => `<td class="${columns[i]?.align === 'right' ? 'num' : ''}">${cell}</td>`).join('')}</tr>`).join('');
        return `<div class="custom-table-wrap"><table class="custom-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    },
    // Indicadores: items = [{ label, value, hint?, tone? ('good'|'warn'|'bad') }]
    stats(items) {
        return `<div class="custom-stats">${items.map(i => `
            <div class="custom-stat ${i.tone ? `tone-${i.tone}` : ''}">
                <div class="custom-stat-label">${safeHtml(i.label)}</div>
                <div class="custom-stat-value">${i.value}</div>
                ${i.hint ? `<div class="custom-stat-hint">${safeHtml(i.hint)}</div>` : ''}
            </div>`).join('')}</div>`;
    }
};

function renderOne(report, detail) {
    if (!rootEl()) return;
    const card = cardFor(report);
    const body = card.querySelector('.custom-report-body');
    destroyCharts(report.id);
    body.innerHTML = '';
    const theme = chartTheme();
    const readings = detail.readings;
    const ctx = {
        glucose: readings,            // [{ val, timeMs, date, hour, weekday, dayKey }] mg/dL, ordenado, sem duplicatas;
                                      // hour/weekday/dayKey já no fuso do paciente (não use date.getHours())
        period: detail.period,        // { start, end, days } (ms)
        summary: detail.summary,      // média, sd, cv, gmi, pct por faixa...
        intervalMs: detail.intervalMs,
        clock: state.clock,           // fuso do paciente: clock.parts(ms).hour, clock.dayLabel(ms)
        start: readings[0].date,
        end: readings[readings.length - 1].date,
        ranges: { ...RANGES },        // faixas do PERFIL ATIVO (ex.: 63–140 na gestação)
        profile: getProfile(state.profileId), // { label, source, targets, notes }
        colors: rangeFills(),
        theme: { isLight: theme.light, grid: theme.grid, label: theme.label },
        stats,                        // todas as funções de js/stats.js
        units: { fmtBg, unitLabel, toDisplay, rangeLabel, rangeText, isMmol },
        util: Util,
        t,                            // textos do catálogo do app, no idioma da tela: t(chave, { valor })
        // Gráfico Chart.js destruído automaticamente no próximo render
        chart(canvas, config) {
            const c = new Chart(canvas.getContext('2d'), config);
            charts.get(report.id).push(c);
            return c;
        }
    };
    try {
        report.render(body, ctx);
    } catch (err) {
        console.error(`[GlicoPage] erro no relatório "${report.id}":`, err);
        body.innerHTML = `<p class="custom-report-error">${safeHtml(t('custom.error', { reason: err.message || String(err) }))}</p>`;
    }
}

function clearAll() {
    lastDetail = null;
    for (const id of charts.keys()) destroyCharts(id);
    document.getElementById('extra-reports')?.replaceChildren();
    document.querySelectorAll('#page-report .custom-report').forEach(card => card.remove());
}

function renderAll(detail) {
    if (!detail || !detail.readings || !detail.readings.length) return;
    lastDetail = detail;
    if (window.Chart) Chart.defaults.color = chartTheme().label;
    reports.forEach(report => renderOne(report, detail));
}

document.addEventListener('glicopage:report', event => renderAll(event.detail));
document.addEventListener('glicopage:reset', clearAll);
window.GlicoPage = { register, t, version: '2.0.0' };

// Caso o relatório já tenha sido desenhado antes deste módulo carregar
if (state.lastReadings && state.lastPeriod) {
    lastDetail = { readings: state.lastReadings, period: state.lastPeriod, summary: stats.summarize(state.lastReadings.map(r => r.val)), intervalMs: stats.detectInterval(state.lastReadings) };
}
