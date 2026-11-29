// Tradução da página (o HTML vem escrito em pt-BR). Cada elemento com texto tem data-i18n="chave";
// quando a frase tem elementos dentro (um número, uma unidade, um link), eles têm
// data-i18n-slot="nome" e entram no lugar de {nome} na frase traduzida, sem innerHTML.
// Atributos: data-i18n-attr="placeholder:chave;title:chave".
// Trocar de idioma recarrega a página: a tradução acontece uma vez, antes de o app preencher a tela.
import { t, locale, weekSpan, setLocale, registerCatalog, SOURCE_LOCALE, LOCALE_NAMES, PSEUDO_LOCALE, pseudoCatalog } from '../i18n.js';
import { local } from '../dom.js';

const KEY = 'glc.lang';

function fill(el, text) {
    const slots = new Map([...el.children].filter(c => c.dataset.i18nSlot).map(c => [c.dataset.i18nSlot, c]));
    if (!slots.size) {
        // sem marcadores: troca só o texto, e um ícone (svg) ao lado fica onde está
        const texts = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && n.data.trim());
        if (!el.children.length || !texts.length) el.textContent = text;
        else {
            texts[0].data = texts[0].data.replace(texts[0].data.trim(), text);
            texts.slice(1).forEach(n => n.remove());
        }
        return;
    }
    const nodes = text.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? slots.get(part) ?? `{${part}}` : part)).filter(n => n !== '');
    el.replaceChildren(...nodes);
}

export function applyI18n(root = document) {
    for (const el of root.querySelectorAll('[data-i18n]')) fill(el, t(el.dataset.i18n));
    for (const el of root.querySelectorAll('[data-i18n-attr]')) {
        for (const pair of el.dataset.i18nAttr.split(';')) {
            const [attr, key] = pair.split(':');
            el.setAttribute(attr, t(key));
        }
    }
}

// Idioma escolhido (salvo) ou o primeiro do navegador que o app tem; senão, o pt-BR
export function pickLocale(saved, preferred) {
    const offered = Object.keys(LOCALE_NAMES);
    if (offered.includes(saved)) return saved;
    for (const lang of preferred ?? []) {
        const exact = offered.find(code => code.toLowerCase() === String(lang).toLowerCase());
        if (exact) return exact;
        const base = offered.find(code => code.split('-')[0] === String(lang).split('-')[0].toLowerCase());
        if (base) return base;
    }
    return SOURCE_LOCALE;
}

export async function initI18n() {
    // ?lang=pseudo: o pseudo-idioma de teste (não fica salvo)
    if (new URLSearchParams(location.search).get('lang') === 'pseudo') {
        registerCatalog(PSEUDO_LOCALE, pseudoCatalog());
        setLocale(PSEUDO_LOCALE);
        applyI18n();
        applyWeekSpans();
        document.documentElement.lang = 'pt-BR';
        return;
    }
    const code = pickLocale(local.get(KEY), globalThis.navigator?.languages);
    if (code !== SOURCE_LOCALE) {
        try {
            const mod = await import(`../locales/${code}.js`);
            registerCatalog(code, mod.default);
            setLocale(code);
            applyI18n();
        } catch (err) {
            console.error(`[GlicoPage] idioma ${code} indisponível:`, err);
        }
    }
    applyWeekSpans();
    document.documentElement.lang = locale();
}

// "de segunda a domingo" nos textos fixos: a semana começa no dia de costume do idioma
export function applyWeekSpans(root = document) {
    const span = weekSpan();
    root.querySelectorAll('.week-span').forEach(el => { el.textContent = span; });
}

export function chooseLocale(code) {
    local.set(KEY, code);
    location.reload();
}
