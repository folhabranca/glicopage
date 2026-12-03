// Glicose no título e no ícone da aba (puro: testado em tests/tab_glance.test.js).
//
// No computador, com o GlicoPage numa aba de fundo, a glicose aparece no título ("128 → · GlicoPage")
// e no ícone (o número na cor da faixa). Leitura mais antiga que LIMITS.staleMinutes: "—" e ícone
// cinza, nunca um número velho com cara de atual. Sem leitura: o título e o ícone de sempre.
// Não há número no ícone do app instalado: com o app fechado nada roda, e ele ficaria parado.

import { computeTrend } from './trend.js';

export const ARROWS = Object.freeze({
    DoubleUp: '⇈', SingleUp: '↑', FortyFiveUp: '↗', Flat: '→',
    FortyFiveDown: '↘', SingleDown: '↓', DoubleDown: '⇊'
});

// readings: [{ timeMs, val }] em ordem; direction: a seta do uploader (quando a página não calcula).
// Devolve { state: 'fresh' | 'stale' | 'none', value, arrow, val }
export function glanceOf(readings, now, { staleMinutes, direction = null, format = v => String(Math.round(v)) } = {}) {
    const cur = readings?.at(-1);
    if (!cur || !isFinite(cur.val) || !isFinite(cur.timeMs)) return { state: 'none' };
    if (now - cur.timeMs > staleMinutes * 60 * 1000) return { state: 'stale', val: cur.val };
    const dir = computeTrend(readings)?.direction ?? direction;
    return { state: 'fresh', val: cur.val, value: format(cur.val), arrow: ARROWS[dir] ?? '' };
}

// Título da aba: o número e a seta antes do nome, para aparecer mesmo com a aba estreita
export function glanceTitle(g, base) {
    if (g.state === 'fresh') return `${g.value}${g.arrow ? ` ${g.arrow}` : ''} · ${base}`;
    if (g.state === 'stale') return `— · ${base}`;
    return base;
}

// Texto escuro sobre cor clara (amarelo), branco sobre as escuras
function textOn(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return '#ffffff';
    const n = parseInt(m[1], 16);
    const lin = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    const l = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return l > 0.4 ? '#111111' : '#ffffff';
}

export const STALE_COLOR = '#6b7280';

// Ícone da aba em SVG: uma gota (a do logo) na cor da faixa com o número no corpo dela (ou "—" quando
// antiga). A gota ocupa o quadrado todo e o corpo redondo tem 28 de largura em 32: o número perde pouco
// para o quadrado de antes. A fonte diminui com o número de caracteres (mmol/L tem vírgula: "10,4").
export const DROP_PATH = 'M16 0S2 11.6 2 18a14 14 0 0 0 28 0C30 11.6 16 0 16 0Z';
export function glanceIcon(g, color) {
    const fill = g.state === 'fresh' ? color : STALE_COLOR;
    const text = g.state === 'fresh' ? g.value : '—';
    const size = text.length <= 2 ? 19 : text.length === 3 ? 15.5 : 12;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
        + `<path d="${DROP_PATH}" fill="${fill}"/>`
        + `<text x="16" y="19.5" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif" font-size="${size}" font-weight="800" `
        + `letter-spacing="-0.8" text-anchor="middle" dominant-baseline="central" fill="${textOn(fill)}">${text.replace(/[<&]/g, '')}</text></svg>`;
}

export const iconHref = svg => `data:image/svg+xml,${encodeURIComponent(svg)}`;
