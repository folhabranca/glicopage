// Página escondida limpeza.html: escolhe um dia, lista os episódios abaixo do limite e apaga
// do Nightscout as leituras selecionadas, baixando antes um backup JSON. Cálculo em cleanup.js.
import { createClient } from '../api.js';
import { clockFromProfiles, localClock } from '../clock.js';
import { fetchEntries } from '../entries.js';
import { dayRange, shiftDay, normalizeRaw, findLowEpisodes, backupJson, isEntryId, deletedCount } from '../cleanup.js';
import { setUnits, normalizeUnits, unitLabel, fmtBg, toDisplay, fromDisplay, isMmol, dec } from '../units.js';
import { $, h, show, local, session, chartTheme } from '../dom.js';
import { replaceChart, glucoseAxis } from './charts.js';
import { refreshColors } from '../palette.js';
import { initI18n } from './i18nDom.js';
import { t } from '../i18n.js';
import { forgetHistory } from '../historyStore.js';
import { announceChange } from '../changes.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const DEFAULT_THRESHOLD = 70;

const page = {
    client: null,
    clock: localClock,
    canWrite: false,
    version: '',
    busy: false,
    day: null,          // "AAAA-MM-DD" carregado
    range: null,
    readings: [],
    episodes: [],
    selected: new Set(),
    open: new Set(),    // episódios expandidos (índice)
    seq: 0
};

function status(id, text, kind = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = `cleanup-status ${kind}`;
}

const today = () => page.clock.dayKey(Date.now());
const time = ms => page.clock.timeLabel(ms);

async function connect() {
    const btn = $('clean-connect');
    btn.disabled = true;
    status('clean-conn-status', t('cleanup.connecting'));
    show('clean-day-section', false);
    page.client = null;
    try {
        const client = createClient({ baseUrl: $('clean-url').value, credential: $('clean-credential').value });
        const st = await client.getJson('/api/v1/status.json');
        const pref = local.get('glc.units', 'auto');
        setUnits(pref === 'auto' ? normalizeUnits(st.settings?.units) : pref);
        page.clock = clockFromProfiles(await client.getJson('/api/v1/profile.json').catch(() => null));
        const auth = await client.getJson('/api/v1/verifyauth').catch(() => null);
        page.canWrite = auth?.message?.canWrite === true || auth?.message?.isAdmin === true;
        page.client = client;
        page.version = String(st.version || '');
        const where = page.version ? t('cleanup.whereVersion', { url: client.baseUrl, version: page.version }) : client.baseUrl;
        if (page.canWrite) status('clean-conn-status', t('cleanup.connected', { where }), 'ok');
        else status('clean-conn-status', t('cleanup.readOnly'), 'warn');
        $('clean-unit').textContent = unitLabel();
        $('clean-threshold').value = String(toDisplay(DEFAULT_THRESHOLD));
        $('clean-date').max = today();
        $('clean-date').value = today();
        $('clean-tz').textContent = page.clock.timeZone ? t('cleanup.dayTz', { tz: page.clock.timeZone }) : t('cleanup.dayBrowserTz');
        show('clean-day-section', true);
        await loadDay();
    } catch (err) {
        console.error(err);
        status('clean-conn-status', t('connection.failed', { reason: err.message }), 'error');
    } finally {
        btn.disabled = false;
    }
}

function thresholdMgdl() {
    const v = fromDisplay($('clean-threshold').value);
    return isFinite(v) && v > 0 ? v : DEFAULT_THRESHOLD;
}

// Carrega o dia escolhido. Trocar de dia (ou de limite) sempre limpa a seleção.
async function loadDay({ keepFeedback = false } = {}) {
    if (!page.client) return;
    const seq = ++page.seq;
    const day = $('clean-date').value;
    const range = dayRange(page.clock, day);
    page.selected.clear();
    page.open.clear();
    if (!keepFeedback) status('clean-feedback', '');
    if (!range) {
        status('clean-feedback', t('cleanup.badDate'), 'error');
        return;
    }
    $('clean-next').disabled = day >= today();
    $('clean-summary').textContent = t('careportal.loading');
    try {
        const client = page.client;
        const result = await fetchEntries(
            (s, e, count) => client.getJson(`/api/v1/entries/sgv.json?find[date][$gte]=${s}&find[date][$lte]=${e}&count=${count}`, { fresh: true }),
            range.start, range.end, { sliceMs: DAY });
        if (seq !== page.seq) return;
        page.day = day;
        page.range = range;
        page.readings = normalizeRaw(result.entries, page.clock);
        page.episodes = findLowEpisodes(page.readings, { threshold: thresholdMgdl() });
        const ignored = result.entries.length - page.readings.length;
        if (result.failed.length || result.truncated.length) status('clean-feedback', t('cleanup.partialDay'), 'warn');
        else if (ignored > 0) status('clean-feedback', t('cleanup.ignored', { count: ignored }), 'warn');
        render();
    } catch (err) {
        if (seq !== page.seq) return;
        console.error(err);
        page.readings = [];
        page.episodes = [];
        render();
        status('clean-feedback', t('cleanup.loadFailed', { reason: err.message }), 'error');
    }
}

function render() {
    const below = page.episodes.reduce((n, e) => n + e.ids.length, 0);
    $('clean-summary').textContent = page.readings.length
        ? t('cleanup.summary', {
            readings: t('day.ariaReadings', { count: page.readings.length }), date: page.clock.dayLabel(page.range.start),
            episodes: t('cleanup.episodes', { count: page.episodes.length }), limit: `${fmtBg(thresholdMgdl())} ${unitLabel()}`, below: t('day.ariaReadings', { count: below })
        })
        : t('cleanup.noReadings');
    renderTable();
    renderChart();
    updateDeleteButton();
}

function toggle(ids, on) {
    for (const id of ids) {
        if (on) page.selected.add(id);
        else page.selected.delete(id);
    }
    render();
}

function checkbox(checked, onchange, label, indeterminate = false) {
    const box = h('input', { type: 'checkbox', checked, disabled: page.busy, onchange: e => onchange(e.target.checked) });
    box.indeterminate = indeterminate;
    box.setAttribute('aria-label', label);
    return box;
}

function renderTable() {
    const wrap = $('clean-episodes');
    if (!page.episodes.length) {
        wrap.replaceChildren();
        return;
    }
    const allIds = page.episodes.flatMap(e => e.ids);
    const allOn = allIds.every(id => page.selected.has(id));
    const td = (text, props = {}) => h('td', props, text);
    const byId = new Map(page.readings.map(r => [r.id, r]));
    const rows = [];
    page.episodes.forEach((ep, i) => {
        const n = ep.ids.filter(id => page.selected.has(id)).length;
        const open = page.open.has(i);
        rows.push(h('tr', { className: 'cleanup-episode', dataset: { episode: String(i) } },
            td(checkbox(n === ep.ids.length, on => toggle(ep.ids, on), t('cleanup.episodeAt', { time: time(ep.start) }), n > 0 && n < ep.ids.length)),
            td(time(ep.start)), td(time(ep.end)),
            td(ep.durationMin ? t('time.minutes', { min: ep.durationMin }) : t('cleanup.under5'), { className: 'num' }),
            td(fmtBg(ep.min), { className: 'num' }),
            td(String(ep.ids.length), { className: 'num' }),
            td(ep.compression ? h('span', { className: 'cleanup-tag', title: t('cleanup.compressionTitle') }, t('cleanup.compression')) : ''),
            td(h('button', {
                type: 'button', className: 'cleanup-toggle', 'aria-expanded': String(open),
                onclick: () => { if (open) page.open.delete(i); else page.open.add(i); renderTable(); }
            }, open ? t('cleanup.hide') : t('cleanup.show')))));
        if (!open) return;
        const inEp = new Set(ep.ids);
        const items = [...ep.ids, ...ep.neighbors].map(id => byId.get(id)).sort((a, b) => a.timeMs - b.timeMs);
        for (const r of items) {
            const neighbor = !inEp.has(r.id);
            rows.push(h('tr', { className: `cleanup-reading${neighbor ? ' cleanup-neighbor' : ''}`, dataset: { id: r.id } },
                td(checkbox(page.selected.has(r.id), on => toggle([r.id], on), t('cleanup.readingAt', { time: time(r.timeMs) }))),
                td(time(r.timeMs)),
                td(neighbor ? (r.timeMs < ep.start ? t('cleanup.neighborBefore') : t('cleanup.neighborAfter')) : '', { colSpan: 2 }),
                td(fmtBg(r.val), { className: 'num' }),
                td(String(r.raw.device || ''), { colSpan: 3 })));
        }
    });
    const head = [t('events.start'), t('cleanup.end'), t('events.duration'), t('events.minimum', { unit: unitLabel() }), t('dist.readings'), t('event.remark'), ''];
    wrap.replaceChildren(h('div', { className: 'custom-table-wrap' }, h('table', { className: 'custom-table cleanup-table' },
        h('thead', {}, h('tr', {},
            h('th', {}, checkbox(allOn, on => toggle(allIds, on), t('cleanup.selectAll'), !allOn && allIds.some(id => page.selected.has(id)))),
            ...head.map((title, i) => h('th', { className: i >= 2 && i <= 4 ? 'num' : '' }, title)))),
        h('tbody', {}, ...rows))));
}

function renderChart() {
    const theme = chartTheme();
    const start = page.range?.start ?? 0;
    const limit = thresholdMgdl();
    const points = page.readings.map(r => ({ x: (r.timeMs - start) / MIN, y: toDisplay(r.val), id: r.id }));
    const color = p => (page.selected.has(p.id) ? theme.bad : fromDisplay(p.y) < limit ? theme.warn : theme.accent);
    const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
    replaceChart('cleanDay', $('clean-chart'), {
        type: 'scatter',
        data: {
            datasets: [
                { label: t('dist.readings'), data: points, pointRadius: points.map(p => (page.selected.has(p.id) ? 4 : 2.5)), pointBackgroundColor: points.map(color), pointBorderColor: points.map(color) },
                { label: t('cleanup.limit'), type: 'line', data: [{ x: 0, y: toDisplay(limit) }, { x: 1440, y: toDisplay(limit) }], borderColor: theme.warn, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 }
            ]
        },
        options: {
            plugins: {
                legend: { display: false },
                tooltip: {
                    filter: c => c.datasetIndex === 0,
                    callbacks: {
                        label: c => {
                            const values = { time: hhmm(c.raw.x), value: `${isMmol() ? dec(c.raw.y, 1) : c.raw.y} ${unitLabel()}` };
                            return ` ${page.selected.has(c.raw.id) ? t('cleanup.tipSelected', values) : t('cleanup.tip', values)}`;
                        }
                    }
                }
            },
            scales: {
                x: { type: 'linear', min: 0, max: 1440, grid: { color: theme.grid }, ticks: { color: theme.label, stepSize: 120, callback: v => hhmm(v) } },
                y: glucoseAxis(theme, Math.max(0, ...page.readings.map(r => r.val)))
            },
            onClick: (_e, elements) => {
                const hit = elements.find(el => el.datasetIndex === 0);
                if (!hit || page.busy) return;
                const id = points[hit.index].id;
                toggle([id], !page.selected.has(id));
            }
        }
    });
}

function updateDeleteButton() {
    const btn = $('clean-delete');
    btn.textContent = t('cleanup.deleteSelected', { count: page.selected.size });
    btn.disabled = page.busy || !page.canWrite || page.selected.size === 0;
    btn.title = page.canWrite ? '' : t('cleanup.noWrite');
}

function downloadBackup(targets) {
    const blob = new Blob([backupJson(targets)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const stamp = page.clock.timeLabel(Date.now()).replace(':', '');
    const a = h('a', { href: url, download: `nightscout-leituras-apagadas-${page.day}-${stamp}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30 * 1000);
}

function setBusy(busy) {
    page.busy = busy;
    for (const id of ['clean-prev', 'clean-next', 'clean-date', 'clean-load', 'clean-threshold', 'clean-connect']) $(id).disabled = busy;
    if (!busy) $('clean-next').disabled = $('clean-date').value >= today();
    render();
}

async function deleteSelected() {
    const targets = page.readings.filter(r => page.selected.has(r.id) && isEntryId(r.id));
    if (!targets.length || !page.canWrite || page.busy) return;
    const label = page.clock.dayLabel(targets[0].timeMs);
    if (!confirm(t('cleanup.confirm', { count: targets.length, date: label, from: time(targets[0].timeMs), to: time(targets[targets.length - 1].timeMs) }))) return;
    downloadBackup(targets);
    setBusy(true);
    let denied = false;
    let zero = 0;      // o Nightscout respondeu que apagou 0 registros
    const failed = [];
    try {
        for (const [i, r] of targets.entries()) {
            status('clean-feedback', t('cleanup.deleting', { n: i + 1, total: targets.length }));
            try {
                const res = await page.client.del(`/api/v1/entries/${r.id}`);
                if (res.ok) {
                    if (deletedCount(await res.json().catch(() => null)) === 0) zero++;
                } else {
                    failed.push(r);
                    if (res.status === 401 || res.status === 403) { denied = true; break; }
                }
            } catch (err) {
                console.error(err);
                failed.push(r);
            }
        }
    } finally {
        setBusy(false);
    }
    // As leituras guardadas neste navegador para o Tempo real (historyStore.js) ainda têm as apagadas:
    // descarta e avisa as abas abertas do app, que buscam os 30 dias de novo
    if (failed.length < targets.length) {
        await forgetHistory();
        announceChange(page.client.baseUrl, { entries: true });
    }
    // Confere no servidor: a resposta "OK" não garante que a leitura saiu
    status('clean-feedback', t('cleanup.checking'));
    await loadDay({ keepFeedback: true });
    const present = new Set(page.readings.map(r => r.id));
    const remaining = targets.filter(r => present.has(r.id)).length;
    const removed = targets.length - remaining;
    let msg;
    if (denied) msg = t('cleanup.denied', { count: removed });
    else if (remaining) {
        // frases inteiras, juntas
        const parts = [failed.length ? t('cleanup.remainingFailed', { remaining, count: targets.length, failed: failed.length }) : t('cleanup.remaining', { remaining, count: targets.length })];
        if (zero) parts.push(t('cleanup.notFound', { count: zero }), t('cleanup.serverVersion', { version: page.version || t('cleanup.unknownVersion') }));
        if (zero && isOldNightscout(page.version)) parts.push(t('cleanup.oldNightscout'));
        parts.push(t('cleanup.backupDone'));
        msg = parts.join(' ');
    } else msg = t('cleanup.deleted', { count: removed });
    status('clean-feedback', msg, denied || remaining ? 'error' : 'ok');
}

// Nightscout anterior a 15.0.9 (versão vazia ou fora do padrão: não dá para saber)
function isOldNightscout(version) {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version || '');
    if (!m) return false;
    const [a, b, c] = m.slice(1).map(Number);
    return a < 15 || (a === 15 && (b === 0 && c < 9));
}

function init() {
    refreshColors();
    $('clean-url').value = local.get('glc.url', '');
    $('clean-credential').value = session.get('glc.secret', '');
    $('clean-connect').addEventListener('click', connect);
    for (const id of ['clean-url', 'clean-credential']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter') connect(); });
    $('clean-date').addEventListener('change', () => loadDay());
    $('clean-load').addEventListener('click', () => loadDay());
    $('clean-threshold').addEventListener('change', () => loadDay());
    const step = delta => {
        const next = shiftDay($('clean-date').value || today(), delta);
        if (next > today()) return;
        $('clean-date').value = next;
        loadDay();
    };
    $('clean-prev').addEventListener('click', () => step(-1));
    $('clean-next').addEventListener('click', () => step(1));
    $('clean-delete').addEventListener('click', deleteSelected);
}

// idioma primeiro: o resto da página já escreve na língua escolhida
await initI18n();
init();
