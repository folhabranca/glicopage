// Utilitários de DOM e armazenamento.

export const $ = id => document.getElementById(id);

const ENTITY = new Map([['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;']]);
export const safeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ENTITY.get(ch));

// Cria elemento: h('span', { className: 'x', title: 'y' }, 'texto', outroEl)
export function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
        if (value === undefined || value === null) continue;
        if (key === 'dataset') Object.assign(el.dataset, value);
        else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
        else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
        else if (key in el) el[key] = value;
        else el.setAttribute(key, value);
    }
    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
}

export function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
    return el;
}

export function setClass(id, className) {
    const el = $(id);
    if (el) el.className = className;
    return el;
}

export function show(el, visible = true) {
    const node = typeof el === 'string' ? $(el) : el;
    if (node) node.classList.toggle('hidden', !visible);
}

export function themeIsLight() {
    return document.body.dataset.theme === 'light';
}

export function chartTheme() {
    const css = name => getComputedStyle(document.body).getPropertyValue(`--${name}`).trim();
    return {
        light: themeIsLight(),
        grid: css('border'),
        label: css('text-muted'),
        text: css('text'),
        faint: css('text-faint'),
        accent: css('accent'),
        surface: css('surface'),
        series2: css('series-2'),
        warn: css('warn'),
        bad: css('bad'),
        ok: css('ok')
    };
}

// localStorage/sessionStorage podem lançar exceção (modo privado, bloqueio de cookies)
function safeStore(kind) {
    const get = () => {
        try { return window[kind]; } catch { return null; }
    };
    return {
        get(key, fallback = null) {
            try { const v = get()?.getItem(key); return v === null || v === undefined ? fallback : v; } catch { return fallback; }
        },
        set(key, value) {
            try { get()?.setItem(key, String(value)); } catch { /* armazenamento indisponível */ }
        },
        remove(key) {
            try { get()?.removeItem(key); } catch { /* armazenamento indisponível */ }
        },
        getJson(key, fallback) {
            try { return JSON.parse(this.get(key)) ?? fallback; } catch { return fallback; }
        },
        setJson(key, value) {
            this.set(key, JSON.stringify(value));
        }
    };
}

export const local = safeStore('localStorage');
export const session = safeStore('sessionStorage');
