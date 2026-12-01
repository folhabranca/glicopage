// Glicose no título e no ícone da aba (regras em ../tabGlance.js).
// Com a aba à vista, quem pinta é o card "Glicose agora" (status.js chama paintGlance a cada
// atualização e a cada minuto). Com a aba em segundo plano, a atualização do Tempo real para (poupa
// bateria e dados); aqui, só no computador, uma consulta pequena por minuto mantém o título em dia.
// No celular as abas não aparecem: nada é buscado em segundo plano.
import { LIMITS, classify, RANGE_COLORS } from '../config.js';
import { normalizeEntries } from '../stats.js';
import { fmtBg } from '../units.js';
import { state, onReset, onRedraw } from '../state.js';
import { isHandheld } from '../alarm.js';
import { glanceOf, glanceTitle, glanceIcon, iconHref } from '../tabGlance.js';

const POLL_MS = 60 * 1000;
let baseTitle = null;
let baseIcon = null;
let lastReadings = null;
let lastDirection = null;
let printing = false;
let pollTimer = null;

const iconLink = () => document.querySelector('link[rel="icon"]');
const handheld = () => isHandheld({ uaData: navigator.userAgentData, ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });

function remember() {
    if (baseTitle === null) baseTitle = document.title;
    if (baseIcon === null) baseIcon = iconLink()?.getAttribute('href') ?? null;
}

function apply(g) {
    if (printing) return;
    remember();
    const title = glanceTitle(g, baseTitle);
    if (document.title !== title) document.title = title;
    const link = iconLink();
    if (!link) return;
    const href = g.state === 'none' ? baseIcon : iconHref(glanceIcon(g, RANGE_COLORS[classify(g.val)]));
    if (href && link.getAttribute('href') !== href) {
        link.setAttribute('href', href);
        link.setAttribute('type', 'image/svg+xml');
    }
}

// Pinta com as leituras do Tempo real ([{ timeMs, val }] em ordem) e a seta do uploader
export function paintGlance(readings, direction = null) {
    lastReadings = readings;
    lastDirection = direction;
    apply(glanceOf(readings, Date.now(), { staleMinutes: LIMITS.staleMinutes, direction, format: fmtBg }));
}

export function clearGlance() {
    lastReadings = null;
    lastDirection = null;
    apply({ state: 'none' });
}

// Uma consulta em segundo plano: as leituras dos últimos ~20 min (a seta precisa de 3 ou mais)
async function poll() {
    pollTimer = null;
    if (!document.hidden || !state.client || !state.connected) return;
    try {
        const raw = await state.client.getJson('/api/v1/entries/sgv.json?count=24', { fresh: true });
        const list = normalizeEntries(raw, state.clock);
        const newest = (Array.isArray(raw) ? raw : []).find(e => Number(e?.date) === list.at(-1)?.timeMs);
        if (document.hidden && state.client) paintGlance(list, newest?.direction ?? null);
    } catch {
        // sem rede: o título fica, e vira "—" quando a última leitura passar do limite
        if (lastReadings) paintGlance(lastReadings, lastDirection);
    }
    schedule();
}

function schedule() {
    clearTimeout(pollTimer);
    pollTimer = document.hidden && state.client && !handheld() ? setTimeout(poll, POLL_MS) : null;
}

export function initTabGlance() {
    remember();
    document.addEventListener('visibilitychange', schedule);
    // a impressão usa o título como nome do arquivo (printOptions.js): não mexe enquanto imprime
    window.addEventListener('beforeprint', () => { printing = true; });
    window.addEventListener('afterprint', () => {
        printing = false;
        if (lastReadings) paintGlance(lastReadings, lastDirection);
    });
    onReset(clearGlance);
    // unidade e tema (cores da faixa)
    onRedraw(() => { if (lastReadings) paintGlance(lastReadings, lastDirection); });
}
