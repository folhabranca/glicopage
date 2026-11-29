// Cores dos gráficos lidas dos tokens CSS (app/css/app.css): tela, tema claro e impressão usam a
// mesma paleta. Chart.js recebe cores em JavaScript, então refreshColors() copia os tokens do tema
// atual para RANGE_COLORS (config.js) antes de cada redesenho.
import { RANGE_COLORS, RANGE_KEYS } from './config.js';

// Opacidade do preenchimento de barras e fatias: deixa ver a grade sem apagar a cor da faixa
export const FILL_ALPHA = 0.8;

export function withAlpha(hex, alpha) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function token(name) {
    if (!globalThis.document?.body) return '';
    return getComputedStyle(document.body).getPropertyValue(`--${name}`).trim();
}

// Cor escurecida (f de 0 a 1: quanto de preto entra): o alvo estrito, dentro da faixa-alvo
export function shade(hex, f) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const c = v => Math.round(v * (1 - f)).toString(16).padStart(2, '0');
    return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`;
}
export const TIGHT_SHADE = 0.35;

// Preenchimento de uma faixa (veryLow ... veryHigh) ou do destaque (accent)
export const rangeFill = key => withAlpha(RANGE_COLORS[key], FILL_ALPHA);

// Todos os preenchimentos, para os relatórios customizados (ctx.colors)
export const rangeFills = () => Object.fromEntries(Object.keys(RANGE_COLORS).map(key => [key, rangeFill(key)]));

export function refreshColors() {
    for (const [key, name] of [...RANGE_KEYS.map(k => [k, `range-${k}`]), ['accent', 'accent']]) {
        const color = token(name);
        if (color) RANGE_COLORS[key] = color;
    }
    if (globalThis.Chart && globalThis.document?.body) {
        // Todo gráfico ocupa a altura do seu contêiner e é redesenhado sem animação
        Chart.defaults.maintainAspectRatio = false;
        Chart.defaults.animation = false;
        Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
        Chart.defaults.color = token('text-muted');
    }
}
