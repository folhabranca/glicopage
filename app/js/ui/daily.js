// Aba "Diário": os dias de um período, um embaixo do outro, como o "Dia a dia" do Nightscout. No
// alto, o seletor de período (o mesmo do Relatório, com período próprio), a ordem dos dias e as
// camadas do gráfico; depois a média do período e um cartão por dia (gráfico, números e registros).
// Cálculos em ../daily.js, ../insulin.js e ../today.js; desenho em ./dayView.js. Só é buscada quando
// a aba é aberta, e só os dias que aparecem na tela são desenhados.
import { normalizeEntries, dedupeReadings } from '../stats.js';
import { fetchPeriodData } from '../periodData.js';
import { dailyInsulin } from '../insulin.js';
import { activeProfile } from '../forecast.js';
import { daysInRange, daySummary, dedupeTreatments, dayInsulinLine } from '../daily.js';
import { $, h, local, setText, show } from '../dom.js';
import { state, onRedraw, onReset, sequencer } from '../state.js';
import { showNotice } from './notice.js';
import { destroyCharts, resizeAllCharts } from './charts.js';
import { weekdayName, DAY_LAYERS, dayRow, renderRanges, renderSplit, glucoseRows, insulinRows, foodRows } from './dayView.js';
import { isMarked, toggleMarked, profileDia } from './reportDays.js';
import { wirePeriod, selectedPeriod } from './periodPicker.js';
import { loadingCard } from './loading.js';
import { onCobModeChange, insulinCurve, cobMode } from './insulinCurve.js';
import { t, K } from '../i18n.js';
import { onDataChanged } from '../changes.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const ORDER_KEY = 'glc.dailyOrder';
const LAYERS_KEY = 'glc.dailyLayers';

const loads = sequencer();
let inflight = null;
let periodDays = 7;     // atalho do Diário (null = "Outro")
let picker = null;
let data = null;        // { client, period, readings, treatments, profiles, insulin, dia, profile, available }
let rows = [];          // [{ el, draw }] dos dias na tela
let observer = null;
let pendingKey = null;  // dia pedido de fora (clique no relatório): rola até ele depois de carregar
let stale = false;     // o app gravou depois desta busca: a volta à aba busca de novo
let shown = null;       // o que está desenhado ({ data, look }): voltar à aba sem mudança não redesenha

const isDailyTab = () => $('nav-daily')?.getAttribute('aria-selected') === 'true';
const els = () => ({
    buttons: [...document.querySelectorAll('#daily-period-buttons .segmented__btn')], custom: $('daily-period-custom'),
    dates: $('daily-period-dates'), start: $('daily-period-start'), end: $('daily-period-end')
});

function clearDays() {
    observer?.disconnect();
    observer = null;
    rows = [];
    destroyCharts('dailyDay');
    $('daily-days')?.replaceChildren();
}

onReset(() => {
    loads.cancel();
    inflight?.abort();
    inflight = null;
    data = null;
    clearDays();
    shown = null;
    showLoading(false);
    show('daily-body', false);
});

const loading = loadingCard('daily', 'page-daily', K('loading.daily'));
const setProgress = loading.progress;
const showLoading = (on, days = null) => loading.show(on, days ? t('daily.loadingDays', { count: days }) : t('daily.loading'));

// Camadas ligadas (salvas neste navegador; todas por padrão)
function layers() {
    const saved = local.getJson(LAYERS_KEY, null);
    return Object.fromEntries(DAY_LAYERS.map(k => [k, !Array.isArray(saved) || saved.includes(k)]));
}

// Busca o período escolhido (só quando muda o período ou a conexão) e desenha
export async function loadDaily({ force = false } = {}) {
    const client = state.client;
    if (!client || !state.connected) return;
    const { start, end } = els();
    let period;
    try {
        period = selectedPeriod(periodDays, start, end);
    } catch (err) {
        showNotice(err.message);
        return;
    }
    if (!force && !stale && data && data.client === client && data.period.start === period.start && data.period.end === period.end) {
        render();
        return;
    }
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    stale = false;
    const id = loads.next();
    showLoading(true, period.days);
    try {
        // Tratamentos desde 24 h antes: a insulina ativa e a basal temporária que vêm do dia anterior
        const { entries: result, treatments, profiles } = await fetchPeriodData(client, {
            start: period.start, end: period.end, treatmentsFrom: period.start - 24 * HOUR, signal: controller.signal,
            onProgress: f => { if (loads.isCurrent(id)) setProgress(f); }
        });
        if (!loads.isCurrent(id) || client !== state.client) return;
        const readings = dedupeReadings(normalizeEntries(result.entries, state.clock));
        const list = treatments ? dedupeTreatments(treatments.treatments) : [];
        data = {
            client, period, readings, treatments: list, profiles, available: Boolean(treatments),
            // a basal começa 10 h antes do período (a insulina ativa do começo do primeiro dia); esse
            // pedaço de dia fica de fora das médias, que só contam dias completos
            insulin: treatments ? dailyInsulin({ treatments: list, profiles, startMs: period.start - 10 * HOUR, endMs: period.end, clock: state.clock, timelineStepMin: 5 }) : null,
            dia: profileDia(profiles),
            profile: activeProfile(profiles)
        };
        render();
        if (result.failed.length || treatments?.failed.length) showNotice(t('daily.partial'), 'warn');
    } catch (err) {
        if (!loads.isCurrent(id) || err?.aborted) return;
        console.error(err);
        showNotice(t('daily.loadFailed', { reason: err.message || t('daily.unknownError') }));
    } finally {
        if (loads.isCurrent(id)) {
            showLoading(false);
            inflight = null;
        }
    }
}

// ---------- Desenho ----------

// O que muda o desenho além dos dados: ordem, camadas, unidade, tema e faixas (redesenho forçado)
const look = () => `${$('daily-order').value}|${JSON.stringify(layers())}`;

function render({ force = false } = {}) {
    if (!data || !isDailyTab()) return;
    if (!force && shown && shown.data === data && shown.look === look()) {
        // as marcas podem ter mudado no diálogo de impressão do relatório
        rows.forEach(r => r.paint?.());
        scrollToPending();
        return;
    }
    shown = { data, look: look() };
    const clock = state.clock;
    const { period } = data;
    const today = clock.dayKey(Date.now());
    const days = daysInRange(period.start, period.end, clock);
    if ($('daily-order').value === 'newest') days.reverse();
    const first = days.reduce((a, d) => (d.start < a.start ? d : a)), last = days.reduce((a, d) => (d.start > a.start ? d : a));
    const label = t('daily.periodLabel', { from: first.label, to: last.label, count: days.length });
    setText('daily-paper-period', label);
    setText('daily-paper-source', t('daily.source', { url: state.client?.baseUrl || '' }));

    const empty = !data.readings.length && !data.treatments.length;
    show('daily-empty', empty);
    show('daily-body', !empty);
    setText('daily-empty-text', empty ? t('daily.empty', { period: label }) : '');
    if (empty) {
        clearDays();
        return;
    }
    renderPeriod(label);

    observer?.disconnect();
    rows = [];
    // cobReadings: o COB pelo sensor precisa das leituras da véspera para as refeições da noite anterior
    show('daily-layers-unchosen', insulinCurve() === null || cobMode() === null);
    const ctx = { treatments: data.treatments, insulin: data.insulin, dia: data.dia, profile: data.profile, profiles: data.profiles, available: data.available, layers: layers(), cobReadings: data.readings };
    const fragment = document.createDocumentFragment();
    days.forEach((day, i) => {
        const readings = data.readings.filter(r => r.timeMs >= day.start && r.timeMs <= day.end);
        const btn = h('button', { type: 'button', className: 'btn btn--ghost screen-only day-row__mark', title: t('daily.markTitle') });
        const paint = () => {
            const on = isMarked(day.key);
            btn.setAttribute('aria-pressed', String(on));
            btn.textContent = on ? t('daily.marked') : t('daily.mark');
        };
        btn.addEventListener('click', () => { toggleMarked(day.key); paint(); });
        paint();
        const row = dayRow({
            key: `dailyDay${i}`, day, readings, ctx, extra: btn,
            title: t('daily.dayTitle', { weekday: weekdayName(day.weekday), date: day.label }), note: day.key === today ? t('daily.today') : ''
        });
        row.paint = paint;
        rows.push(row);
        fragment.append(row.el);
    });
    // Troca tudo de uma vez e desenha já os dias que aparecem na tela, antes de o navegador pintar:
    // sem cartões vazios piscando entre o fim da busca e os gráficos
    destroyCharts('dailyDay');
    $('daily-days').replaceChildren(fragment);
    const near = window.innerHeight + 600;
    for (const row of rows) {
        const box = row.el.getBoundingClientRect();
        if (box.bottom >= -600 && box.top <= near) row.draw();
    }
    // Só desenha os dias perto da tela (90 dias seriam 90 gráficos de uma vez)
    observer = new IntersectionObserver(entries => {
        for (const e of entries) {
            if (!e.isIntersecting) continue;
            rows.find(r => r.el === e.target)?.draw();
            observer?.unobserve(e.target);
        }
    }, { rootMargin: '600px 0px' });
    rows.filter(r => !r.drawn).forEach(r => observer.observe(r.el));
    scrollToPending();
}

// Rola até o dia pedido pelo relatório (desenhando-o já, para não chegar num cartão vazio)
function scrollToPending() {
    if (!pendingKey) return;
    const row = rows.find(r => r.el.dataset.day === pendingKey);
    pendingKey = null;
    if (!row) return;
    row.draw();
    row.el.scrollIntoView({ block: 'start' });
}

// Média do período: glicose de todas as leituras; insulina e alimentação dos dias completos com registros
function renderPeriod(label) {
    const { period } = data;
    const s = daySummary({ readings: data.readings, day: { start: period.start, end: period.end } });
    const avg = data.insulin?.average || null;
    setText('daily-period-subtitle', avg ? t('daily.subtitleAverage', { period: label, average: t('daily.averageOf', { count: avg.days }) }) : t('daily.subtitle', { period: label }));
    renderRanges($('daily-period-ranges'), s);
    const kv = (id, list) => $(id).replaceChildren(...list.map(([k, v]) => h('div', { className: 'kv__row' }, h('span', { className: 'kv__key' }, k), h('span', { className: 'kv__val' }, v))));
    kv('daily-period-glucose', glucoseRows(s));
    const perDay = avg && avg.days ? avg : null;
    renderSplit($('daily-period-split'), perDay);
    kv('daily-period-insulin', perDay ? insulinRows(perDay) : [[t('daily.insulin'), data.available ? t('insulinCard.noFullDay') : t('daily.noTreatments')]]);
    kv('daily-period-food', perDay ? foodRows(perDay) : []);
    setText('daily-period-summary', perDay ? dayInsulinLine(perDay, { perDay: true }) : data.available ? t('dayLine.noFullDay') : dayInsulinLine(null));
}

// Desenha todos os dias (para imprimir)
function drawAll() {
    rows.forEach(r => r.draw());
}

// ---------- Início ----------

export function initDaily() {
    const e = els();
    if (!e.start) return;
    picker = wirePeriod(e, { getDays: () => periodDays, setDays: d => { periodDays = d; }, load: () => loadDaily() });
    const order = $('daily-order');
    order.value = local.get(ORDER_KEY) === 'oldest' ? 'oldest' : 'newest';
    order.addEventListener('change', () => {
        local.set(ORDER_KEY, order.value);
        render({ force: true });
    });
    const saved = layers();
    const boxes = [...document.querySelectorAll('#daily-layers input[type="checkbox"]')];
    // Celular: as 7 camadas ficam recolhidas atrás de "Camadas do gráfico (N de 7)"
    const layersToggle = $('daily-layers-toggle');
    const countLayers = () => setText('daily-layers-toggle', t('daily.layersCount', { on: boxes.filter(b => b.checked).length, all: boxes.length }));
    layersToggle?.addEventListener('click', () => {
        const open = $('daily-layers').classList.toggle('is-open');
        layersToggle.setAttribute('aria-expanded', String(open));
    });
    for (const box of boxes) {
        box.checked = saved[box.value];
        box.addEventListener('change', () => {
            local.setJson(LAYERS_KEY, [...document.querySelectorAll('#daily-layers input:checked')].map(b => b.value));
            countLayers();
            render({ force: true });
        });
    }
    countLayers();
    // Celular: a média do período mostra a glicose e um resumo da insulina e da alimentação
    const periodToggle = $('daily-period-toggle');
    periodToggle?.addEventListener('click', () => {
        const open = $('daily-period').classList.toggle('is-open');
        periodToggle.setAttribute('aria-expanded', String(open));
        periodToggle.textContent = open ? t('daily.lessPeriod') : t('ui.daily-period-toggle');
    });
    $('daily-print')?.addEventListener('click', () => {
        drawAll();
        window.print();
    });
    window.addEventListener('beforeprint', () => {
        if (!isDailyTab()) return;
        drawAll();
        resizeAllCharts();
    });
    // Gravação pelo app (Careportal, aqui ou noutra aba): aberto, busca de novo na hora; escondido, ao voltar
    onDataChanged(() => {
        stale = true;
        if (isDailyTab() && state.connected) loadDaily();
    });
    // Clique num dia do relatório: o Diário passa a mostrar o período do relatório e rola até o dia
    document.addEventListener('glicopage:open-day', event => {
        pendingKey = event.detail?.key || null;
        const days = state.periodDays;
        picker.set(days, $('period-start')?.value, $('period-end')?.value);
        $('nav-daily')?.click();
    });
    // tema, unidade e faixas: redesenha (na volta à aba, se ela estiver escondida agora)
    onRedraw(() => {
        shown = null;
        render();
    });
    // COB pelo tempo × pelo sensor (escolha no Tempo real): a curva de carboidratos ativos muda
    onCobModeChange(() => {
        shown = null;
        render();
    });
}
