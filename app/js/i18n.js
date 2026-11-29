// Tradução (puro, sem DOM: testado em tests/i18n.test.js).
//
// Todo texto que a pessoa vê vem de um catálogo por idioma (app/js/locales/<código>.js), com chaves
// por significado ("live.staleBadge"). O pt-BR é a referência: os outros idiomas têm exatamente as
// mesmas chaves e os mesmos marcadores (teste). Regras para quem escreve texto novo:
//   - frase inteira numa chave, com marcadores ({min}); nunca pedaços colados com +;
//   - plural: o valor é { one, other } e a chamada passa { count };
//   - números já formatados pelo chamador (dec, fmtBg, fmtInt), para o idioma dar a vírgula ou o ponto.
import ptBR from './locales/pt-BR.js';

export const SOURCE_LOCALE = 'pt-BR';

// Idiomas que o app oferece, com o nome de cada um na própria língua
export const LOCALE_NAMES = { 'pt-BR': 'Português (Brasil)', 'pt-PT': 'Português (Portugal)', es: 'Español', fr: 'Français', en: 'English' };

// Plural: só "one" e "other" (o que os textos curtos dos cinco idiomas previstos usam). Escritas
// aqui, e não pelo Intl.PluralRules, porque o CLDR do português conta o 0 como "one" ("0 dia"),
// diferente do que o app sempre escreveu ("0 dias").
const ONE_IS_ONE = n => (n === 1 ? 'one' : 'other');
const PLURAL = { 'pt-BR': ONE_IS_ONE, 'pt-PT': ONE_IS_ONE, es: ONE_IS_ONE, en: ONE_IS_ONE, fr: n => (Math.abs(n) < 2 ? 'one' : 'other') };

const catalogs = new Map([[SOURCE_LOCALE, ptBR]]);
let current = SOURCE_LOCALE;

export const locale = () => current;

// Primeiro dia da semana no idioma da tela (0 = domingo, 1 = segunda), pelos dados de localidade do
// navegador (CLDR): pt-BR, pt-PT e en, domingo; es e fr, segunda. Sem a informação, segunda (ISO 8601).
export function firstDayOfWeek(code = current) {
    try {
        const loc = new Intl.Locale(code);
        const info = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
        const day = Number(info?.firstDay);
        // só os começos de semana com texto ("de segunda a domingo"): domingo, segunda e sábado
        if ([1, 6, 7].includes(day)) return day % 7;
    } catch {
        // idioma de teste (pseudo) ou navegador sem Intl.Locale
    }
    return 1;
}

// Dias da semana na ordem do idioma (0 = domingo)
export const weekOrder = (first = firstDayOfWeek()) => Array.from({ length: 7 }, (_, i) => (first + i) % 7);

// Catálogo de um idioma (carregado pela interface). O pt-PT traz só o que muda do pt-BR.
export function registerCatalog(code, entries) {
    catalogs.set(code, entries);
}

export function setLocale(code) {
    if (!catalogs.has(code)) throw new Error(`idioma sem catálogo: ${code}`);
    current = code;
}

export function pluralCategory(n, code = current) {
    return (PLURAL[code] ?? ONE_IS_ONE)(Number(n));
}

function lookup(key) {
    const own = catalogs.get(current)?.[key];
    if (own !== undefined) return own;
    // pt-PT: o que não muda vem do pt-BR; nos outros, uma chave faltando é erro de teste
    return ptBR[key];
}

export function has(key) {
    return lookup(key) !== undefined;
}

// Texto da chave, com os marcadores trocados pelos valores. Chave desconhecida: devolve a própria
// chave (aparece na tela e o teste de catálogo acusa).
export function t(key, params) {
    let value = lookup(key);
    if (value === undefined) return key;
    if (typeof value === 'object') value = value[pluralCategory(params?.count)] ?? value.other;
    if (!params) return value;
    return value.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

// Marca uma chave guardada numa lista ou constante, para traduzir só na hora de mostrar (com t).
// Nada é traduzido quando o módulo carrega: o idioma ainda não foi escolhido.
export const K = key => key;

const WEEK_SPANS = { 0: K('week.span.0'), 1: K('week.span.1'), 6: K('week.span.6') };
// "de segunda a domingo", "de domingo a sábado"... conforme o começo da semana no idioma
export const weekSpan = () => t(WEEK_SPANS[firstDayOfWeek()]);

// Pseudo-idioma de teste (?lang=pseudo): cada texto do pt-BR entre ⟦ ⟧, com os marcadores intactos.
// Na tela, o que aparecer sem ⟦ ⟧ não veio do catálogo (o e2e confere). Código en-XA: a convenção
// de pseudo-idioma, que o Intl aceita (formata como inglês).
export const PSEUDO_LOCALE = 'en-XA';
export function pseudoCatalog(source = ptBR) {
    const wrap = text => `⟦${text}⟧`;
    return Object.fromEntries(Object.entries(source).map(([key, value]) => [key,
        typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wrap(v)])) : wrap(value)]));
}

// Formatos que dependem do idioma
export const decimalSeparator = () => (current === 'en' ? '.' : ',');
export const fmtInt = n => Number(n).toLocaleString(current);

const MONTHS = [K('month.1'), K('month.2'), K('month.3'), K('month.4'), K('month.5'), K('month.6'),
    K('month.7'), K('month.8'), K('month.9'), K('month.10'), K('month.11'), K('month.12')];

// Data de um dia civil ({ year, month 1-12, day }) no formato do idioma: format.date ou, curta
// (dia e mês), format.dateShort. Marcadores: {dd} {mm} dia e mês com dois dígitos, {d} dia, {yyyy}
// ano, {mon} mês abreviado (month.N).
export function formatDate({ year, month, day }, short = false) {
    const pad = n => String(n).padStart(2, '0');
    const parts = { dd: pad(day), mm: pad(month), d: day, yyyy: year, mon: t(MONTHS[month - 1]) };
    return short ? t('format.dateShort', parts) : t('format.date', parts);
}
