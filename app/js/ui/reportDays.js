// Dias no relatório: a grade de perfis diários do período inteiro (tela e papel) e os "dias em
// detalhe" anexados à impressão, os marcados no Diário e os sugeridos (hipoglicemia grave, pior dia; até 4).
// Escolhas só neste navegador: { marked, skipped } em glc.printDays.
import { RANGES } from '../config.js';
import { dailyInsulin } from '../insulin.js';
import { daysInRange, daySummary, suggestDays, printDayList, applyDayChoices, annexText } from '../daily.js';
import { fmtBg, unitLabel } from '../units.js';
import { $, local, setText, show } from '../dom.js';
import { state } from '../state.js';
import { destroyCharts } from './charts.js';
import { weekdayName, dayRow, renderGrid } from './dayView.js';
import { activeProfile } from '../forecast.js';
import { docAt } from '../profileHistory.js';
import { t, weekSpan } from '../i18n.js';

const KEY = 'glc.printDays';
const KEEP = 60; // marcas guardadas, as mais recentes

const openDay = key => document.dispatchEvent(new CustomEvent('glicopage:open-day', { detail: { key } }));

// ---------- Marcas ----------

const isKey = k => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);
function loadChoices() {
    const saved = local.getJson(KEY, {});
    const list = v => (Array.isArray(v) ? v.filter(isKey) : []);
    return { marked: list(saved.marked), skipped: list(saved.skipped) };
}
function saveChoices({ marked, skipped }) {
    const trim = list => [...new Set(list)].sort().slice(-KEEP);
    local.setJson(KEY, { marked: trim(marked), skipped: trim(skipped) });
}

export const isMarked = key => loadChoices().marked.includes(key);

export function toggleMarked(key) {
    const c = loadChoices();
    const on = c.marked.includes(key);
    c.marked = on ? c.marked.filter(k => k !== key) : [...c.marked, key];
    // marcar de novo um dia sugerido que tinha sido tirado volta a incluí-lo
    if (!on) c.skipped = c.skipped.filter(k => k !== key);
    saveChoices(c);
    renderAnnexInfo();
    return !on;
}

// DIA do perfil que vale em `ms` (para a insulina ativa dos bolus); sem `ms`, o de agora
export function profileDia(profiles, ms = Date.now()) {
    const doc = docAt(profiles, ms);
    const profile = doc && (doc.store[doc.defaultProfile] || Object.values(doc.store)[0]);
    const dia = Number(profile?.dia);
    return dia > 0 ? dia : null;
}

// ---------- Dias do período ----------

let cache = null; // { readings, days, summaries }

function periodDays() {
    const readings = state.lastReadings;
    const period = state.lastPeriod;
    if (!readings || !period) return null;
    if (cache?.readings === readings) return cache;
    const days = daysInRange(period.start, period.end, state.clock);
    const summaries = new Map();
    for (const day of days) {
        const values = readings.filter(r => r.timeMs >= day.start && r.timeMs <= day.end);
        summaries.set(day.key, daySummary({ readings: values, day }));
    }
    cache = { readings, days, summaries };
    return cache;
}

// Grade de perfis diários do relatório (chamada a cada desenho do relatório)
export function renderReportGrid() {
    const p = periodDays();
    if (!p || !$('report-grid')) return;
    renderGrid($('report-grid'), { days: p.days, readings: p.readings, summaries: p.summaries, onPick: openDay });
    renderAnnexInfo();
    setText('report-grid-subtitle', t('reportDays.gridSubtitle', { count: p.days.length, limit: fmtBg(RANGES.veryLow), span: weekSpan(), unit: unitLabel() }));
}

// Por que o dia está na lista
function reasonText(row) {
    const s = row.suggestion;
    const parts = [];
    if (row.marked) parts.push(t('reportDays.marked'));
    if (s?.kind === 'hypo2') parts.push(t('grid.severe', { count: s.count, limit: fmtBg(RANGES.veryLow) }));
    if (s?.kind === 'lowTir') parts.push(t('reportDays.worstDay', { pct: s.tir }));
    if (s?.kind === 'hypo') parts.push(t('reportDays.hypos', { count: s.count }));
    return parts.join('; ');
}

// Dias candidatos do período atual, com o rótulo e a escolha guardada
export function printDayRows() {
    const p = periodDays();
    if (!p) return [];
    const list = p.days.map(d => ({ key: d.key, s: p.summaries.get(d.key) }));
    const rows = printDayList({ keys: p.days.map(d => d.key), suggestions: suggestDays(list), ...loadChoices() });
    return rows.map(r => {
        const day = p.days.find(d => d.key === r.key);
        return { ...r, label: t('daily.dayTitle', { weekday: weekdayName(day.weekday), date: day.label }), reason: reasonText(r) };
    });
}

export function savePrintDays(rows) {
    saveChoices(applyDayChoices(loadChoices(), rows));
    renderAnnexInfo();
}

// Ao lado de "Imprimir": quantos dias vão no anexo (os marcados no Diário e os sugeridos)
export function renderAnnexInfo() {
    const rows = printDayRows();
    setText('print-annex', annexText(rows));
    show('print-annex', rows.length > 0);
}

// ---------- Dias em detalhe (anexo da impressão) ----------

const isReportTab = () => $('nav-report')?.getAttribute('aria-selected') === 'true';

// Desenha os dias incluídos no anexo. Os gráficos são criados fora da tela, já com largura de papel
// (.paper-offscreen), para que a impressão os encontre desenhados.
export function renderPrintDays() {
    const wrap = $('print-days');
    if (!wrap) return;
    destroyCharts('printDay');
    const p = periodDays();
    const rows = p && isReportTab() ? printDayRows().filter(r => r.checked) : [];
    wrap.classList.toggle('hidden', !rows.length);
    const list = $('print-days-list');
    list.replaceChildren();
    if (!rows.length) return;
    const treatments = state.lastTreatments || [];
    const ctxBase = { treatments, dia: profileDia(state.lastProfiles), profile: activeProfile(state.lastProfiles), profiles: state.lastProfiles, available: Boolean(state.lastTreatments), cobReadings: p.readings };
    rows.forEach((row, i) => {
        const day = p.days.find(d => d.key === row.key);
        const readings = p.readings.filter(r => r.timeMs >= day.start && r.timeMs <= day.end);
        // basal desde 10 h antes do dia: a insulina ativa que vem do dia anterior
        const insulin = state.lastTreatments
            ? dailyInsulin({ treatments, profiles: state.lastProfiles, startMs: day.start - 10 * 60 * 60 * 1000, endMs: day.end, clock: state.clock, timelineStepMin: 5 })
            : null;
        const item = dayRow({ key: `printDay${i}`, day, readings, ctx: { ...ctxBase, insulin }, title: row.label, note: row.reason ? `— ${row.reason}` : '' });
        list.append(item.el);
        item.draw();
    });
}

globalThis.document?.addEventListener('glicopage:reset', () => {
    cache = null;
    destroyCharts('printDay');
    $('report-grid')?.replaceChildren();
    $('print-days-list')?.replaceChildren();
    $('print-days')?.classList.add('hidden');
});
