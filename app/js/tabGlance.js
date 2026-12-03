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

// Ícone da aba em SVG: uma gota na cor da faixa com o número no corpo dela (ou "—" quando antiga).
// O corpo é um círculo quase do tamanho do ícone (raio 15 em 32) e a ponta é curta: sobra espaço
// para o número. Dígitos são mais altos que largos, então a altura é o que mais ajuda a ler na aba:
// a fonte é grande e comprimida (textLength) na largura que cabe dentro do círculo, sem passar da gota.
export const DROP_PATH = 'M16 0S1 10.5 1 17a15 15 0 0 0 30 0C31 10.5 16 0 16 0Z';
const TEXT_FIT = { 1: [21, 12], 2: [21, 19], 3: [19.5, 24], 4: [16.5, 25] }; // caracteres: [fonte, largura]
export function glanceIcon(g, color) {
    const fill = g.state === 'fresh' ? color : STALE_COLOR;
    const text = (g.state === 'fresh' ? g.value : '—').replace(/[<&]/g, '');
    const [size, width] = TEXT_FIT[Math.min(4, Math.max(1, text.length))];
    // o "—" fica na largura natural (esticado viraria uma barra)
    const fit = g.state === 'fresh' ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
        + `<path d="${DROP_PATH}" fill="${fill}"/>`
        + `<text x="16" y="18.5" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif" font-size="${size}" font-weight="800"${fit} `
        + `text-anchor="middle" dominant-baseline="central" fill="${textOn(fill)}">${text}</text></svg>`;
}

export const iconHref = svg => `data:image/svg+xml,${encodeURIComponent(svg)}`;
