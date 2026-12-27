// Aba "Tempo real" (leitura atual, loop, hoje, perfil e previsão) e o status do servidor, que fica no
// painel de conexão do cabeçalho e acende a luz dele.
import { classify, RANGES, LIMITS } from '../config.js';
import { normalizeEntries, dedupeReadings } from '../stats.js';
import { activeProfile } from '../forecast.js';
import { fmtBg, fmtDelta, unitLabel, dec, plainNumber, isMmol, MGDL_PER_MMOL } from '../units.js';
import { isoParam, isGlucyName } from '../treatment.js';
import { $, h, setText, setClass, show, local } from '../dom.js';
import { state, onRedraw, onReset, sequencer } from '../state.js';
import { replaceChart } from './charts.js';
import { todaySummary, ago, readingFreshness, insulinOnBoard, carbsOnBoard, sensorCarbsOnBoard, glucoseToday, elapsed } from '../today.js';
import { setConnHealth } from './connStatus.js';
import { readingGap, refreshPlan, checkInterval } from '../alarm.js';
import { AGE_EVENTS } from '../ages.js';
import { historyStart, fetchHours } from '../liveChart.js';
import { curveOptions, cobMode, cobReady, onCobModeChange, showIobSource, showCobSource } from './insulinCurve.js';
import { createOccasional, treatmentWindows, isNewTreatment } from '../occasional.js';
import { renderForecast, renderBasalChart, initLiveCharts, selectedLiveHours } from './liveCharts.js';
import { note, batteryRow, renderDevices, renderLoop, renderAges } from './devices.js';
import { fetchEntries } from '../entries.js';
import { computeTrend, trendChange } from '../trend.js';
import { paintGlance, clearGlance, initTabGlance } from './tabGlance.js';
import { t, K } from '../i18n.js';
import { onDataChanged } from '../changes.js';
import { saveScreen } from '../historyStore.js';
import { packScreen } from '../screenSnapshot.js';

// Seta de tendência: [símbolo, texto, tom]. Calculada pela página com as leituras mais recentes
// (trend.js); sem leituras suficientes, a que o uploader manda em `direction`.
const DIRECTIONS = {
    DoubleUp: ['⇈', K('trend.doubleUp'), 'tone-bad'],
    SingleUp: ['↑', K('trend.singleUp'), 'tone-warn'],
    FortyFiveUp: ['↗', K('trend.fortyFiveUp'), 'tone-ok'],
    Flat: ['→', K('trend.flat'), 'tone-ok'],
    FortyFiveDown: ['↘', K('trend.fortyFiveDown'), 'tone-ok'],
    SingleDown: ['↓', K('trend.singleDown'), 'tone-warn'],
    DoubleDown: ['⇊', K('trend.doubleDown'), 'tone-bad'],
    NotComputable: ['·', K('trend.none'), 'tone-muted'],
    RateOutOfRange: ['·', K('trend.outOfRange'), 'tone-muted']
};
const NO_DIRECTION = ['·', K('trend.none'), 'tone-muted'];
// Ritmo da tendência por minuto, na unidade da página (mmol/L: duas casas, 1 mg/dL/min ≈ 0,06)
const fmtRate = mgdl => `${mgdl >= 0 ? '+' : '−'}${dec(Math.abs(isMmol() ? mgdl / MGDL_PER_MMOL : mgdl), isMmol() ? 2 : 1)} ${unitLabel()}`;

// Último conjunto de dados para redesenhar gráficos (tema/unidade)
// `preview`: o que está na tela é a foto guardada da última vez (screenSnapshot.js), até a busca chegar
const last = { entries: null, direction: null, iob: null, cob: null, profile: null, deviceStatus: null, treatments: null, history: null, preview: false };

// "Detalhes" do painel: o que o servidor informou, na cor do estado
function fact(id, text, tone = '') {
    setText(id, text);
    setClass(id, tone ? `kv__val ${tone}` : 'kv__val');
}

const FACTS = ['fact-reading', 'fact-db'];


function renderDiagnosis(lines, { down = false } = {}) {
    renderHealth(lines, down);
    $('check-summary')?.replaceChildren(...lines.map(l => h('div', { className: `diag-line ${l.tone}` }, l.text)));
}

function renderHealth(lines, down = false) {
    if (!state.connected) return;
    setConnHealth({ bad: lines.filter(l => l.tone === 'bad').length, warn: lines.filter(l => l.tone === 'warn').length, down });
}

// IOB, COB e basal das propriedades v2; null quando o Nightscout não informa (não é zero)
export function extractMetabolic(props) {
    const num = v => (v === undefined || v === null || isNaN(parseFloat(v)) ? null : parseFloat(v));
    const p = props || {};
    // com "Enviar insulina ativa" ligado no Glucy, o Nightscout repassa a conta dele: a página faz a sua
    const iob = isGlucyName(p.iob?.device) ? null : num(p.iob?.iob) ?? num(p.bwp?.iob) ?? num(p.iob?.display) ?? num(p.bwp?.displayIOB);
    const cob = num(p.cob?.cob) ?? num(p.bwp?.cob) ?? num(p.cob?.display) ?? num(p.bwp?.displayCOB);
    let basalText = null;
    const b = p.basal?.current ? num(p.basal.current.totalbasal) ?? num(p.basal.current.basal) : null;
    if (b !== null) basalText = `${dec(b, 2)} U/h`;
    else if (p.basal?.display !== undefined && p.basal.display !== null && p.basal.display !== '') basalText = String(p.basal.display);
    return { iob, cob, basalText };
}

// Espaço do banco segundo o plugin dbsize do Nightscout: o status dele (current, warn, urgent) segue
// os limites configurados lá (DBSIZE_WARN_PERCENTAGE e DBSIZE_URGENT_PERCENTAGE, padrão 60 e 75 %).
// Sem status (Nightscout antigo), usa os mesmos padrões. 100 % é cheio, seja qual for o status.
export function dbSpace(dbsize) {
    const pct = parseInt(dbsize?.dataPercentage, 10);
    if (!Number.isFinite(pct)) return null;
    if (pct >= 100) return { pct, level: 'full' };
    const level = ['current', 'warn', 'urgent'].includes(dbsize.status) ? dbsize.status
        : pct >= 75 ? 'urgent' : pct >= 60 ? 'warn' : 'current';
    return { pct, level };
}

const DB_SPACE = {
    current: { label: pct => t('db.used', { pct }), tone: 'tone-ok' },
    warn: { label: pct => t('db.used', { pct }), tone: 'tone-warn', severity: 'warn', note: pct => t('db.warn', { pct }) },
    // aviso (amarelo) como a linha do diagnóstico e a luz do botão; vermelho só quando enche
    urgent: { label: pct => t('db.used', { pct }), tone: 'tone-warn', severity: 'warn', note: pct => t('db.urgent', { pct }) },
    full: { label: pct => t('db.full', { pct }), tone: 'tone-bad', severity: 'bad', note: () => t('db.fullNote') }
};

const settle = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, error }));

const runs = sequencer();
const HOUR_MS = 60 * 60 * 1000;
const SENSOR_COB_MS = (6 * 60 + 10) * 60 * 1000;
let lastResults = null; // respostas do último diagnóstico, para redesenhar sem nova busca
// O que muda pouco não acompanha cada leitura: o status do servidor a cada 10 min; permissões da
// credencial e tamanho do banco ao abrir a página e a cada 3 h
const occasional = createOccasional();
// Horas de histórico da última busca (fetchHours do período escolhido)
let fetchedHours = 12;

// Busca tudo em paralelo; só o diagnóstico MAIS RECENTE desenha na tela
export async function runDiagnosis() {
    const c = state.client;
    if (!c) return;
    const id = runs.next();
    // Rede de segurança: se esta busca não terminar (cada requisição tem tempo limite, então não
    // deveria), outra começa sozinha em vez de o Tempo real parar até a aba ser escondida e mostrada
    armRefresh(runDiagnosis, STUCK_MS);
    if (!lastResults) {
        FACTS.forEach(id => fact(id, '…'));
        setText('health-text', t('ui.health-text'));
    }
    // Hoje e as últimas 24 h (o último bolus pode ser de ontem à noite): o trecho até 2 h atrás vem
    // do cache da API (renovado a cada meia hora ou ao gravar pelo app); as últimas 2 h, frescas
    fetchedHours = fetchHours(selectedLiveHours());
    const windows = treatmentWindows(Date.now(), state.clock.startOfDay(Date.now()), fetchedHours);
    // fresh: é um status, precisa do estado de agora (o cache serve ao relatório)
    const fresh = { fresh: true };

    const results = await Promise.all([
        occasional(c, 'status', 10 * 60 * 1000, () => c.getJson('/api/v1/status.json', fresh)),
        occasional(c, 'auth', 3 * HOUR_MS, () => c.request('/api/v1/verifyauth', fresh).then(r => (r.ok ? r.json() : Promise.reject(r.status)))),
        settle(c.getJson('/api/v1/entries/sgv.json?count=200', fresh)), // 3 h do gráfico, mesmo com sensor de 1 min
        occasional(c, 'dbsize', 3 * HOUR_MS, () => c.request('/api/v2/properties/dbsize', fresh).then(r => (r.ok ? r.json() : Promise.reject(r.status)))),
        // 12: a previsão do loop de 30 min atrás (para comparar com agora), mesmo com 2 registros a cada 5 min
        settle(c.getJson('/api/v1/devicestatus.json?count=12', fresh)),
        settle(c.getJson('/api/v2/properties', fresh)),
        settle(c.getJson('/api/v1/profile.json')),
        settle(Promise.all([
            c.getJson(`/api/v1/treatments.json?find[created_at][$gte]=${isoParam(windows.boundary)}&count=1000`, fresh),
            c.getJson(`/api/v1/treatments.json?find[created_at][$gte]=${isoParam(windows.since)}&find[created_at][$lt]=${isoParam(windows.boundary)}&count=1000`)
        ]).then(([recent, older]) => [...recent, ...older])),
        // COB pelo sensor: leituras desde a refeição mais antiga que ainda conta (6 h)
        settle(fetchChanges(c)),
        settle(fetchDayHistory(c, fetchedHours)),
        cobMode() === 'sensor'
            ? settle(c.getJson(`/api/v1/entries/sgv.json?count=2000&find[date][$gte]=${Date.now() - SENSOR_COB_MS}`, fresh))
            : Promise.resolve({ ok: false })
    ]);
    if (!runs.isCurrent(id) || c !== state.client) return;
    lastResults = results;
    lastFullAt = Date.now();
    catchingUpUntil = 0;
    last.preview = false;
    document.body.classList.remove('live-snapshot');
    try {
        renderStatus(results);
    } catch (err) {
        // Um dado inesperado não pode parar as atualizações: a próxima busca é agendada mesmo assim
        console.error('Tempo real: falha ao desenhar', err);
    } finally {
        scheduleRefresh();
    }
    keepScreen(false);
}

// Foto da tela para a próxima abertura (screenSnapshot.js): no máximo uma por minuto, e sempre ao
// esconder a página (o navegador pode descartá-la depois). Só com a conexão lembrada.
const SCREEN_EVERY_MS = 60 * 1000;
let screenSavedAt = 0;
function keepScreen(now) {
    const c = state.client;
    if (!c || !lastResults || local.get('glc.url') !== c.baseUrl) return;
    if (!now && Date.now() - screenSavedAt < SCREEN_EVERY_MS) return;
    const snap = packScreen(lastResults, lastFullAt);
    if (!snap) return;
    screenSavedAt = Date.now();
    saveScreen(c.baseUrl, snap);
}

// Abertura com a conexão lembrada: desenha a foto guardada enquanto a busca não chega. Sem alarmes,
// sem diagnóstico e sem o título da aba; a glicose aparece como antiga ("Glicose às HH:MM",
// "Atualizando…") e o gráfico sem projeção. A busca de verdade (runDiagnosis) desenha por cima.
export function paintSnapshot(results) {
    if (lastResults || !results) return false;
    last.preview = true;
    try {
        renderStatus(results, { preview: true });
    } catch (err) {
        console.warn('Tempo real: foto guardada não desenhada', err);
        return false;
    }
    // a faixa de "Loop parado" contaria o tempo desde a foto como se o loop tivesse parado
    show('loop-alert', false);
    document.body.classList.add('live-snapshot');
    return true;
}

// Trocas de sensor, cânula e bateria dos últimos 30 dias (a mais recente de cada evento), para o
// tempo de uso sem os plugins do Nightscout. O início arredondado na hora deixa o cache valer.
async function fetchChanges(c) {
    const since = isoParam(Math.floor((Date.now() - 30 * 24 * HOUR_MS) / HOUR_MS) * HOUR_MS);
    const out = {};
    await Promise.all(Object.entries(AGE_EVENTS).map(async ([key, events]) => {
        const lists = await Promise.all(events.map(event =>
            c.getJson(`/api/v1/treatments.json?find[eventType]=${encodeURIComponent(event)}&find[created_at][$gte]=${since}&count=1`)));
        out[key] = lists.flat();
    }));
    return out;
}

// Leituras desde 00:00 (o "Hoje") ou `hours` atrás (12, ou 24 com o gráfico de 24 h), o que vier antes, até meia
// hora atrás: o fim arredondado deixa o endereço igual por 30 min, e o cache guarda por 1 h
// intervalos que terminaram há mais de 10 min (api.js). As recentes vêm da busca de sempre.
// Como no relatório, a busca se divide quando o Nightscout corta o resultado (sensor de 1 min com
// dois uploaders passa de 2.000 leituras num dia); se ainda faltar um pedaço, falha inteira.
async function fetchDayHistory(c, hours) {
    const end = Math.floor((Date.now() - 10 * 60 * 1000) / (30 * 60 * 1000)) * 30 * 60 * 1000;
    const start = historyStart(Date.now(), state.clock.startOfDay(Date.now()), hours);
    if (end <= start) return [];
    const result = await fetchEntries(
        (s, e, count) => c.getJson(`/api/v1/entries/sgv.json?count=${count}&find[date][$gte]=${s}&find[date][$lte]=${e}`),
        start, end, { sliceMs: end - start + 1, count: 2000, concurrency: 1 });
    if (result.failed.length || result.truncated.length) throw new Error(t('status.historyIncomplete'));
    return result.entries;
}

// Ao vivo: busca tudo de novo logo depois da próxima leitura esperada (o mesmo ritmo dos alarmes).
// Até lá, a cada 1 min, confere a leitura e o tratamento mais novos: um bolus registrado no celular
// logo depois da última busca aparece em até 1 min, sem esperar a leitura seguinte. Se a leitura
// atrasa (o uploader leva de segundos a minutos para mandar), a conferência é a cada 20 s, e tudo é
// buscado assim que ela chega: o valor aparece aqui quase junto com
// o Nightscout, sem repetir a busca completa a cada poucos segundos (o ritmo está em refreshPlan, em
// alarm.js). Para com a página escondida e volta ao aparecer. O "há N min" anda a cada minuto.
const STUCK_MS = 2 * 60 * 1000;
let refreshTimer = null;
let lastFullAt = 0;

function armRefresh(fn, ms) {
    clearTimeout(refreshTimer);
    refreshTimer = state.client && !document.hidden ? setTimeout(fn, ms) : null;
}

const newestReading = () => last.entries?.[last.entries.length - 1]?.timeMs ?? null;

function scheduleRefresh() {
    const plan = refreshPlan({ newestMs: newestReading(), gapMs: readingGap(last.entries), lastFullAt,
        checkMs: checkInterval(navigator.connection, navigator.userAgentData) });
    armRefresh(plan.action === 'probe' ? probe : runDiagnosis, plan.wait);
}

// Só a leitura e o tratamento mais novos: chegou uma leitura depois da que está na tela, ou um
// bolus/carboidrato que ela ainda não mostra? Então busca tudo. São duas respostas de um item.
async function probe() {
    const c = state.client;
    if (!c) return;
    const since = isoParam(treatmentWindows(Date.now(), state.clock.startOfDay(Date.now()), fetchedHours).since);
    const [entry, treatment] = await Promise.all([
        c.getJson('/api/v1/entries/sgv.json?count=1', { fresh: true })
            .then(list => normalizeEntries(list, state.clock)[0])
            .catch(err => { console.warn('Tempo real: falha ao conferir a leitura mais nova', err); return null; }),
        c.getJson(`/api/v1/treatments.json?find[created_at][$gte]=${since}&count=1`, { fresh: true })
            .then(list => (Array.isArray(list) ? list[0] : null))
            .catch(err => { console.warn('Tempo real: falha ao conferir o tratamento mais novo', err); return null; })
    ]);
    if (c !== state.client) return;
    const newer = (Boolean(entry) && entry.timeMs > (newestReading() ?? 0)) || isNewTreatment(treatment, last.treatments);
    if (newer) runDiagnosis();
    else scheduleRefresh();
}

// Card "Glicose agora" pela idade da leitura mais nova. Roda a cada busca e a cada minuto: muda de
// estado no minuto em que a leitura fica antiga, sem esperar a próxima busca. Leitura antiga
// (readingFreshness): título com o horário dela, valor apagado e anel cinza, sem seta, tendência
// nem variação, selo vermelho e, sem projeção no gráfico; muito antiga: o valor some.
let shownFreshness = null;
// Voltando à página (tela desbloqueada, app reaberto): a leitura na tela é a de antes, e a nova
// busca ainda não chegou. Até ela chegar (no máximo CATCH_UP_MS), a leitura antiga aparece apagada
// com "Atualizando…", em vez de "Sem leitura há N min", que culparia o sensor por um atraso da página.
const CATCH_UP_MS = 60 * 1000;
let catchingUpUntil = 0;
function paintNow() {
    const readings = last.entries;
    if (!readings?.length) return;
    const cur = readings[readings.length - 1];
    const prev = readings[readings.length - 2];
    if (!last.preview) paintGlance(readings, last.direction); // título e ícone da aba
    const ageMin = (Date.now() - cur.timeMs) / 60000;
    const real = readingFreshness(ageMin, { staleMinutes: LIMITS.staleMinutes, hideMinutes: LIMITS.hideReadingMinutes });
    // a foto guardada nunca vale como agora, mesmo com a leitura de poucos minutos
    const catchingUp = last.preview || (real !== 'fresh' && Date.now() < catchingUpUntil);
    const fresh = catchingUp ? 'old' : real;
    const at = state.clock.timeLabel(cur.timeMs);
    const zone = classify(cur.val);
    setText('bg-title', fresh === 'fresh' ? t('ui.bg-title') : fresh === 'old' ? t('live.glucoseAt', { time: at }) : t('live.noRecent'));
    setText('bg-value', fresh === 'gone' ? '--' : fmtBg(cur.val));
    setClass('bg-ring', fresh === 'fresh' ? `sgv-ring range-${zone}` : 'sgv-ring sgv-ring--old');
    setText('bg-last', fresh === 'gone' ? t('live.lastReading', { value: `${fmtBg(cur.val)} ${unitLabel()}`, time: at }) : '');
    show('bg-last', fresh === 'gone');
    if (fresh === 'fresh') {
        const computed = computeTrend(readings);
        const direction = computed?.direction ?? last.direction;
        const [symbol, label, color] = DIRECTIONS[direction] || NO_DIRECTION;
        setText('bg-arrow', symbol);
        $('bg-trend')?.setAttribute('title', computed ? t('trend.computed', { count: computed.count, min: Math.round(computed.spanMs / 60000), rate: fmtRate(computed.rate) })
            : DIRECTIONS[direction] ? t('trend.fromUploader') : '');
        setClass('bg-arrow', `trend__arrow ${color}`);
        setText('bg-trend', t(label));
        // a variação usa as mesmas leituras da seta; sem cálculo (seta do uploader), as duas últimas
        const change = computed ? trendChange(computed)
            : prev ? { mgdl: cur.val - prev.val, min: Math.max(1, Math.round((cur.timeMs - prev.timeMs) / 60000)) } : null;
        setText('bg-delta', change ? t('live.delta', { delta: `${fmtDelta(change.mgdl)} ${unitLabel()}`, min: change.min }) : '');
    } else {
        setText('bg-arrow', '');
        setClass('bg-arrow', 'trend__arrow');
        setText('bg-trend', t('trend.unavailable'));
        setText('bg-delta', '');
    }
    const minutes = Math.floor(ageMin);
    setText('bg-age', catchingUp ? t('live.updating') : fresh !== 'fresh' ? t('live.noReadingFor', { elapsed: elapsed(cur.timeMs) }) : minutes < 1 ? t('live.now') : t('live.minutesAgo', { min: minutes }));
    setClass('bg-age', fresh === 'fresh' || catchingUp ? 'badge' : 'badge bad');
    let advice = '';
    if (catchingUp) advice = '';
    else if (fresh !== 'fresh') advice = t('live.oldAdvice');
    else if (zone === 'low' || zone === 'veryLow') advice = t('live.lowAdvice', { limit: fmtBg(RANGES.low) });
    else if (zone === 'veryHigh') advice = t('live.veryHighAdvice', { limit: fmtBg(RANGES.veryHigh) });
    setText('bg-advice', advice);
    // a projeção do gráfico também depende da idade: redesenha quando o estado muda
    const changed = shownFreshness !== null && (shownFreshness === 'fresh') !== (fresh === 'fresh');
    shownFreshness = fresh;
    if (changed) renderForecast(last);
}

export function initLive() {
    initTabGlance();
    // Trocar para um período maior do que o buscado (24 h depois de 12 h) busca de novo; até a
    // resposta chegar, o gráfico mostra o que já tem
    initLiveCharts(() => {
        renderForecast(last);
        if (state.client && state.connected && fetchHours(selectedLiveHours()) > fetchedHours) runDiagnosis();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            clearTimeout(refreshTimer);
            refreshTimer = null;
            keepScreen(true);
        } else if (state.client && state.connected) {
            if (Date.now() - lastFullAt > CATCH_UP_MS) {
                catchingUpUntil = Date.now() + CATCH_UP_MS;
                paintNow();
            }
            runDiagnosis();
        }
    });
    // A rede voltou (celular saiu do túnel, Wi-Fi reconectou): busca na hora
    window.addEventListener('online', () => { if (state.client && state.connected && !document.hidden) runDiagnosis(); });
    // Trocou entre Wi-Fi e dados móveis (Chrome do Android): a próxima conferência já usa o intervalo
    // da rede nova (checkInterval). Só reagenda o que estava esperando, sem buscar nada agora.
    navigator.connection?.addEventListener?.('change', () => { if (refreshTimer && lastResults) scheduleRefresh(); });
    setInterval(() => {
        if (document.hidden) return;
        paintNow();
        // sem leitura nova não há busca completa, que redesenha o gráfico: o eixo anda por aqui
        if (last.entries?.length && !last.preview && shownFreshness !== 'fresh') renderForecast(last);
    }, 60 * 1000);
}

// Desenha a aba a partir das respostas (também usado ao trocar unidade/tema)
function renderStatus([status, auth, entries, db, devices, props, profile, treatments, changes, dayEntries, cobEntries], { preview = false } = {}) {
    const lines = [];
    setText('server-version', '--');

    // O servidor respondeu? O status fica guardado por 10 min: leituras e propriedades, buscadas a
    // cada vez, também dizem se ele caiu
    const down = !status.ok ? status : !entries.ok && !props.ok ? entries : null;
    if (down && preview) return;
    if (down) {
        // sem internet ou o Nightscout parou de responder: a mensagem já diz tudo
        const network = down.error?.network === 'offline' || down.error?.network === 'lost';
        lines.push(note('bad', network ? down.error.message
            : down.error?.message ? t('status.downReason', { reason: down.error.message }) : t('status.down')));
        FACTS.forEach(id => fact(id, '--'));
        $('batteries')?.replaceChildren();
        renderDiagnosis(lines, { down: true });
        return;
    }
    const settings = status.value.settings || {};
    state.serverSettings = settings;
    setText('server-version', status.value.version ? `v${status.value.version}` : t('status.unknownVersion'));

    // Credencial: aparece na linha do endereço; só leitura é o recomendado, sem aviso. Na foto
    // guardada, nada: o painel espera a resposta de agora
    if (preview) {
        // nada
    } else if (auth.ok) {
        const message = auth.value.message || {};
        if (message.canRead && message.canWrite) {
            setText('conn-kind', state.client.authMode === 'secret' ? t('status.kindSecret') : t('status.kindReadWrite'));
        } else if (message.canRead) {
            setText('conn-kind', t('status.kindReadOnly'));
        } else {
            setText('conn-kind', t('status.kindNoRead'));
            lines.push(note('bad', t('status.noReadAccess')));
        }
    } else {
        setText('conn-kind', t('status.kindUnchecked'));
        lines.push(note('bad', t('status.authUnchecked')));
    }
    if (!preview && state.client.secretInUrl) {
        lines.push(note('warn', t('status.secretInUrl')));
    }

    // Leituras
    if (entries.ok && Array.isArray(entries.value) && entries.value.length) {
        const readings = normalizeEntries(entries.value, state.clock);
        const cur = readings[readings.length - 1];
        const raw = entries.value.find(e => Number(e.date) === cur.timeMs) || {};
        const stale = (Date.now() - cur.timeMs) / 60000 > LIMITS.staleMinutes;
        fact('fact-reading', `${ago(cur.timeMs)} (${state.clock.timeLabel(cur.timeMs)})`, stale ? 'tone-bad' : 'tone-ok');
        if (stale) lines.push(note('bad', t('status.stale', { elapsed: elapsed(cur.timeMs) })));
        last.entries = readings;
        last.direction = raw.direction;
        shownFreshness = null;
        paintNow();
    } else if (entries.ok) {
        fact('fact-reading', t('status.readingNone'), 'tone-warn');
        lines.push(note('warn', t('status.noReadings')));
        clearGlance();
    } else {
        fact('fact-reading', t('status.readingFailed'), 'tone-bad');
        lines.push(note('bad', t('status.readingsFailed')));
    }
    if (!last.entries) setText('forecast-note', t('status.nothingToProject'));

    // Banco de dados (na foto guardada, só com a resposta de agora)
    const space = db.ok ? dbSpace(db.value?.dbsize) : null;
    if (preview) {
        // nada
    } else if (!space) {
        fact('fact-db', db.ok ? t('curve.unknown') : t('status.noPermission'), 'tone-muted');
        if (!db.ok) lines.push(note('warn', t('status.dbUnknown')));
    } else {
        const shown = DB_SPACE[space.level];
        fact('fact-db', shown.label(space.pct), shown.tone);
        if (shown.note) lines.push(note(shown.severity, shown.note(space.pct)));
    }

    // Baterias e loop
    if (devices.ok) {
        last.deviceStatus = devices.value;
        renderDevices(devices.value, lines);
        renderLoop(devices.value);
    } else {
        $('batteries')?.replaceChildren(batteryRow(t('curve.unknown')));
    }

    // Propriedades v2: basal e loop; tempo de uso pelos plugins ou pelas trocas registradas
    if (props.ok) setText('basal-now', extractMetabolic(props.value).basalText ?? '--');
    renderAges(props.ok ? props.value : {}, changes.ok ? changes.value : {}, lines);

    // Perfil
    if (profile.ok) {
        const p = activeProfile(profile.value, Date.now());
        last.profile = p;
        if (p) {
            setText('profile-name', p.name);
            if (p.dia !== null) setText('profile-dia', t('time.hours', { h: plainNumber(p.dia) }));
            if (p.cr !== null) setText('profile-cr', t('profile.cr', { g: plainNumber(p.cr) }));
            if (p.isf !== null) setText('profile-isf', t('profile.isf', { value: fmtBg(p.isf), unit: unitLabel() }));
            setText('profile-saved', t('profile.saved', { date: state.clock.dayLabel(p.syncedAt.getTime()) }));
            if (p.basal) renderBasalChart(p.basal);
        }
    }

    // Tratamentos das últimas 24 h (null quando a busca falhou) e o que o loop publicou
    last.treatments = treatments.ok && Array.isArray(treatments.value) ? treatments.value : null;
    const deviceStatus = devices.ok ? devices.value : null;
    const metabolic = props.ok ? extractMetabolic(props.value) : null;

    // Insulina ativa: do Nightscout, do loop ou calculada pelos bolus (precisa da DIA do perfil)
    const active = insulinOnBoard({
        ...curveOptions(),
        fromServer: metabolic ? metabolic.iob : null,
        deviceStatus,
        treatments: last.treatments,
        dia: last.profile?.dia
    });
    last.iob = active.iob;
    setText('iob', active.iob === null ? '--' : `${dec(active.iob, 2)} U`);
    showIobSource(active, last.profile?.dia ?? null);

    // Carboidratos ativos: do Nightscout, do loop ou calculados pelos registros (pelo tempo) ou
    // pelas leituras (pelo sensor), com a mesma curva de insulina
    const cobInput = {
        ...curveOptions(),
        deviceStatus,
        treatments: last.treatments,
        profile: last.profile
    };
    // sem as duas escolhas (o modo e a curva da insulina, que ele usa), só o valor do loop
    const carbs = !cobReady()
        ? carbsOnBoard({ ...cobInput, curve: null, fromServer: null })
        : cobMode() === 'sensor'
        ? sensorCarbsOnBoard({ ...cobInput, readings: cobEntries?.ok ? normalizeEntries(cobEntries.value, state.clock) : [] })
        : carbsOnBoard({ ...cobInput, fromServer: metabolic ? metabolic.cob : null });
    last.cob = carbs.cob;
    setText('cob', carbs.cob === null ? '--' : `${Math.round(carbs.cob)} g`);
    showCobSource(carbs, last.profile);

    // Hoje: glicose (no alvo e média) desde 00:00 do paciente, com as leituras recentes
    const dayStart = state.clock.startOfDay(Date.now());
    const dayReadings = [
        ...(dayEntries?.ok && Array.isArray(dayEntries.value) ? normalizeEntries(dayEntries.value, state.clock) : []),
        ...(last.entries || [])
    ];
    const glucose = glucoseToday(dayReadings, dayStart, { historyOk: dayEntries?.ok === true });
    last.history = dedupeReadings([...dayReadings].sort((a, b) => a.timeMs - b.timeMs));
    setText('today-in-range', glucose ? `${Math.round(glucose.inRange)}%` : '--');
    setClass('today-in-range', `tile__value ${!glucose ? '' : glucose.inRange >= 70 ? 'tone-ok' : glucose.inRange >= 50 ? 'tone-warn' : 'tone-bad'}`);
    setText('today-mean', glucose ? `${fmtBg(glucose.mean)} ${unitLabel()}` : '--');

    // Hoje: somas desde 00:00 do paciente; último bolus e carboidrato das últimas 24 h
    if (last.treatments) {
        const now = Date.now();
        const day = todaySummary(last.treatments, state.clock.startOfDay(now), now);
        const when = ms => t('today.when', { ago: ago(ms, now), time: state.clock.timeLabel(ms) });
        setText('today-carbs', t('unit.g', { v: Math.round(day.carbs) }));
        setText('today-insulin', t('unit.u', { v: dec(day.insulin, 1) }));
        setText('today-last-bolus', day.lastBolus ? t('today.lastBolus', { units: plainNumber(day.lastBolus.insulin), when: when(day.lastBolus.at) }) : t('today.none24h'));
        show('today-last-basal-row', Boolean(day.lastBasal));
        if (day.lastBasal) {
            const values = { units: plainNumber(day.lastBasal.insulin), name: day.lastBasal.name, when: when(day.lastBasal.at) };
            setText('today-last-basal', day.lastBasal.name ? t('today.lastBasalNamed', values) : t('today.lastBasal', values));
        }
        setText('today-last-carbs', day.lastCarbs ? t('today.lastCarbs', { grams: plainNumber(day.lastCarbs.carbs), when: when(day.lastCarbs.at) }) : t('today.none24h'));
    }

    if (!preview) renderDiagnosis(lines);
    renderForecast(last);
}

onCobModeChange(() => runDiagnosis());

// Gravação pelo app (aqui ou noutra aba): busca na hora, em qualquer aba do app, sem esperar a
// conferência. Página escondida: a busca vem ao aparecer (visibilitychange)
onDataChanged(() => { if (state.client && state.connected && !document.hidden) runDiagnosis(); });

onRedraw(() => {
    if (lastResults) renderStatus(lastResults);
});

onReset(() => {
    runs.cancel();
    clearTimeout(refreshTimer);
    refreshTimer = null;
    lastResults = null;
    lastFullAt = 0;
    occasional.forget();
    shownFreshness = null;
    setClass('bg-ring', 'sgv-ring');
    setClass('bg-age', 'badge');
    show('bg-last', false);
    Object.assign(last, { entries: null, direction: null, iob: null, cob: null, profile: null, deviceStatus: null, treatments: null, history: null, preview: false });
    document.body.classList.remove('live-snapshot');
    replaceChart('forecast', null);
    replaceChart('basal', null);
    replaceChart('liveInsulin', null);
    FACTS.forEach(id => fact(id, '--'));
    for (const [elId, text] of [
        ['bg-title', t('ui.bg-title')], ['bg-last', ''], ['bg-value', '--'], ['bg-age', '--'], ['bg-delta', ''], ['bg-advice', ''],
        ['bg-arrow', ''], ['bg-trend', ''], ['server-version', '--'],
        ['iob', '--'], ['iob-source', '--'], ['cob', '--'], ['cob-source', '--'], ['basal-now', '--'],
        ['profile-name', '--'], ['profile-isf', '--'], ['profile-cr', '--'], ['profile-dia', '--'],
        ['today-carbs', '--'], ['today-insulin', '--'], ['today-in-range', '--'], ['today-mean', '--'], ['today-last-bolus', '--'], ['today-last-carbs', '--'],
        ['loop-state', '--'], ['loop-reason', '--'], ['forecast-note', t('ui.forecast-note')],
        ['check-summary', ''], ['health-text', t('ui.health-text')], ['conn-kind', '--'], ['age-sensor', '--']
    ]) setText(elId, text);
    ['loop-row', 'loop-reason-row', 'temp-basal-row', 'age-cannula-row', 'age-pump-battery-row', 'insulin-panel', 'loop-card', 'loop-alert', 'forecast-low'].forEach(id => show(id, false));
    $('batteries')?.replaceChildren();
});

