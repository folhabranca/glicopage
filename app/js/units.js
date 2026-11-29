// Conversão e formatação de glicose. Internamente tudo é mg/dL; a exibição
// segue a preferência do usuário ou a unidade configurada no Nightscout.
import { RANGES } from './config.js';
import { decimalSeparator, t, K } from './i18n.js';

const MGDL = 'mg/dL';
export const MMOL = 'mmol/L';
export const MGDL_PER_MMOL = 18;

let current = MGDL;

export function normalizeUnits(value) {
    return /mmol/i.test(String(value || '')) ? MMOL : MGDL;
}

export function setUnits(units) {
    current = normalizeUnits(units);
}

export function isMmol() {
    return current === MMOL;
}

export function unitLabel() {
    return current;
}

// mg/dL → número na unidade de exibição
export function toDisplay(mgdl) {
    if (mgdl === null || mgdl === undefined || !isFinite(mgdl)) return NaN;
    return isMmol() ? Math.round((mgdl / MGDL_PER_MMOL) * 10) / 10 : Math.round(mgdl);
}

// número na unidade de exibição → mg/dL
// Número digitado num campo de texto (teclado decimal do celular): aceita vírgula ou ponto; NaN se vazio ou inválido
export function parseDecimal(value) {
    const text = String(value ?? '').trim().replace(',', '.');
    return /^-?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
}

export function fromDisplay(value) {
    const n = parseDecimal(value);
    if (!isFinite(n)) return NaN;
    return isMmol() ? Math.round(n * MGDL_PER_MMOL) : Math.round(n);
}

export function mmolToMgdl(mmol) {
    return mmol * MGDL_PER_MMOL;
}

// Número com o separador decimal do idioma (1,25 em português; 1.25 em inglês)
export function dec(value, digits) {
    return Number(value).toFixed(digits).replace('.', decimalSeparator());
}

// Com as casas que o número tem (até 1): 3 → "3", 3.5 → "3,5"
export const decAuto = value => dec(value, value % 1 ? 1 : 0);

// O número como veio (do registro ou do perfil), só com o separador do idioma: 1.25 → "1,25"
export const plainNumber = value => String(value).replace('.', decimalSeparator());

export function fmtBg(mgdl, { withUnit = false } = {}) {
    const v = toDisplay(mgdl);
    if (!isFinite(v)) return '--';
    const text = isMmol() ? dec(v, 1) : String(v);
    return withUnit ? `${text} ${current}` : text;
}

// Variação (delta): em mmol mostra uma casa decimal e sinal
export function fmtDelta(mgdl) {
    if (!isFinite(mgdl)) return '--';
    const v = isMmol() ? dec(mgdl / MGDL_PER_MMOL, 1) : String(Math.round(mgdl));
    return (mgdl >= 0 ? '+' : '') + v;
}

// Textos das faixas do perfil ativo. Em mmol/L usa os cortes publicados nas diretrizes
// (3,0 / 3,5 / 3,9 / 7,8 / 8,0 / 10,0 / 13,9), não a conversão matemática exata.
const MMOL_CUTS = { 54: 3.0, 63: 3.5, 70: 3.9, 140: 7.8, 144: 8.0, 180: 10.0, 250: 13.9 };

function cut(mgdl, step = 0) {
    if (!isMmol()) return String(mgdl + step);
    const base = MMOL_CUTS[mgdl] ?? Math.round((mgdl / MGDL_PER_MMOL) * 10) / 10;
    return dec(base + step * 0.1, 1);
}

const RANGE_NAMES = {
    veryLow: K('range.veryLow'),
    low: K('range.low'),
    target: K('range.target'),
    high: K('range.high'),
    veryHigh: K('range.veryHigh'),
    tight: K('range.tight')
};

export function rangeText(key) {
    const r = RANGES;
    switch (key) {
        case 'veryLow': return `<${cut(r.veryLow)}`;
        case 'low': return `${cut(r.veryLow)}-${cut(r.low, -1)}`;
        case 'target': return `${cut(r.low)}-${cut(r.high)}`;
        case 'high': return `${cut(r.high, 1)}-${cut(r.veryHigh)}`;
        case 'veryHigh': return `>${cut(r.veryHigh)}`;
        case 'tight': return `${cut(r.tightLow)}-${cut(r.tightHigh)}`;
        default: return '';
    }
}

export function rangeLabel(key) {
    return t('range.label', { name: t(RANGE_NAMES[key]), range: rangeText(key) });
}

// Alvo estrito (TITR) é uma faixa à parte só quando não coincide com a faixa-alvo (na gestação, as duas
// são 63–140)
export function hasTightBand() {
    return RANGES.tightLow !== RANGES.low || RANGES.tightHigh !== RANGES.high;
}

export function zoneName(key) {
    return t(RANGE_NAMES[key]);
}

// Atualiza no HTML todos os elementos marcados com data-unit / data-range / data-bg
export function applyUnitLabels(root = document) {
    root.querySelectorAll('[data-unit]').forEach(el => { el.textContent = current; });
    root.querySelectorAll('[data-range]').forEach(el => {
        el.textContent = `${rangeText(el.dataset.range)} ${current}`;
    });
    root.querySelectorAll('[data-range-label]').forEach(el => {
        el.textContent = rangeLabel(el.dataset.rangeLabel);
    });
    // data-bg-digits: valores pequenos (ex.: 2,5 mg/dL por minuto) com casas decimais; em mmol/L, uma a mais
    root.querySelectorAll('[data-bg]').forEach(el => {
        const mgdl = Number(el.dataset.bg);
        const digits = el.dataset.bgDigits === undefined ? null : Number(el.dataset.bgDigits);
        el.textContent = digits === null ? fmtBg(mgdl) : isMmol() ? dec(mgdl / MGDL_PER_MMOL, digits + 1) : dec(mgdl, digits);
    });
}
