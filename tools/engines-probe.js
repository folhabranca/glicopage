// Sonda que roda dentro da página, igual nos três motores (Blink, Gecko, WebKit): percorre as abas
// e o painel de conexão e mede o que costuma quebrar de um motor para outro. Devolve um JSON (texto).
// Corpo de função assíncrona: tools/engines.js e tools/webkit-probe.py o embrulham do jeito de cada motor.
const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
addEventListener('error', e => errors.push(`erro: ${e.message}`));
addEventListener('unhandledrejection', e => errors.push(`promessa: ${e.reason?.message ?? e.reason}`));
document.addEventListener('securitypolicyviolation', e => errors.push(`CSP: ${e.violatedDirective} ${e.blockedURI}`));

const visible = el => {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
};
const name = el => el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`;
// dentro de algo que rola de lado (tabelas largas no celular): passar da tela ali é de propósito
const inScroller = el => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true;
    }
    return false;
};
// canvas com algo desenhado (não vazio)
const drawn = c => {
    try {
        const ctx = c.getContext('2d');
        if (!c.width || !c.height || !ctx) return false;
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; i < data.length; i += 4 * 97) if (data[i]) return true;
        return false;
    } catch { return false; }
};

function measure(root) {
    const width = document.documentElement.clientWidth;
    const all = [...root.querySelectorAll('*')].filter(visible);
    // a página rola de lado: procura o culpado em toda a página (pode estar fora da aba)
    const scope = document.documentElement.scrollWidth > width ? [...document.body.querySelectorAll('*')].filter(visible) : all;
    const wide = scope.filter(el => el.getBoundingClientRect().right > width + 1 && !inScroller(el)).map(name);
    // texto cortado: botões, abas e valores mais largos que a própria caixa
    const clipped = all.filter(el => el.matches('button, .tab, .chip, .metric__value, .strong, label, .field__label, h1, h2, h3')
        && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible').map(name);
    const canvases = [...root.querySelectorAll('canvas')].filter(visible);
    return {
        overflowX: document.documentElement.scrollWidth - width,
        wide: [...new Set(wide)].slice(0, 6),
        clipped: [...new Set(clipped)].slice(0, 6),
        charts: canvases.length,
        blankCharts: canvases.filter(c => !drawn(c)).map(name)
    };
}

for (let i = 0; i < 150 && !/^(Conectado|Connected)/.test($('conn-label')?.textContent ?? ''); i++) await wait(100);
const out = {
    engine: navigator.userAgent,
    viewport: `${innerWidth}x${innerHeight}`,
    connected: $('conn-label')?.textContent.trim(),
    supports: {
        has: CSS.supports('selector(:has(a))'),
        colorMix: CSS.supports('color', 'color-mix(in srgb, red 50%, blue)'),
        dvh: CSS.supports('height', '100dvh'),
        container: CSS.supports('container-type', 'inline-size'),
        layer: typeof CSSLayerBlockRule !== 'undefined',
        dialog: typeof HTMLDialogElement === 'function' && 'showModal' in HTMLDialogElement.prototype,
        structuredClone: typeof structuredClone === 'function',
        notification: 'Notification' in window,
        wakeLock: 'wakeLock' in navigator,
        serviceWorker: 'serviceWorker' in navigator
    },
    // as camadas (@layer) do CSS foram aplicadas: sem elas a página fica sem estilo
    styled: getComputedStyle(document.body).display === 'flex',
    fonts: document.fonts?.status,
    tabs: {}
};

const ready = {
    'nav-live': () => $('bg-value') && $('bg-value').textContent.trim() !== '--',
    'nav-daily': () => document.querySelector('#page-daily canvas'),
    'nav-report': () => document.body.classList.contains('report-drawn'),
    'nav-careportal': () => $('food-pick')?.options.length
};
for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
    $(tab).click();
    for (let i = 0; i < 80 && !ready[tab]?.(); i++) await wait(100);
    await wait(1200);
    const page = $(tab.replace('nav-', 'page-'));
    // desce pelos gráficos (o Diário desenha cada um ao aparecer na tela), volta ao topo e mede
    for (const c of page.querySelectorAll('canvas')) { c.scrollIntoView({ block: 'center' }); await wait(250); }
    scrollTo(0, 0);
    await wait(400);
    out.tabs[tab.replace('nav-', '')] = { ready: Boolean(ready[tab]?.()), ...measure(page) };
}

// Painel de conexão: cabe na tela ou rola até o fim (no celular ocupa a largura)
$('nav-live').click();
await wait(500);
$('conn-toggle').click();
await wait(400);
const form = document.querySelector('#conn-panel details');
if (form) form.open = true;
await wait(300);
const panel = $('conn-panel');
const rect = panel.getBoundingClientRect();
out.connPanel = {
    visible: visible(panel),
    bottom: Math.round(rect.bottom), height: innerHeight,
    fits: rect.bottom <= innerHeight + 1 || panel.scrollHeight > panel.clientHeight,
    ...measure(panel)
};
// campos: no toque, 16 px ou mais (com menos, o Safari do iPhone amplia a página ao focar)
out.inputFont = [...document.querySelectorAll('#conn-panel input:not([type=checkbox]), #conn-panel select')]
    .filter(visible).map(el => [name(el), parseFloat(getComputedStyle(el).fontSize)]);
$('conn-toggle').click();
await wait(300);
out.errors = errors;
return JSON.stringify(out);
