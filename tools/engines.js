// A interface nos três motores de navegador, contra o Nightscout simulado:
//   Blink  (Chromium)  → Chrome, Edge, Samsung Internet, navegador e WebView do Android
//   Gecko  (Firefox)   → Firefox no computador e no Android
//   WebKit (WebKitGTK) → Safari no Mac e todo navegador do iPhone e do iPad (a Apple exige o WebKit)
//
//   deno run -A tools/engines.js           (precisa de chromium, firefox, python3 e WebKitGTK 4.1)
//
// Em cada motor, no computador (1280×900) e no celular (390×844), roda tools/engines-probe.js:
// percorre as quatro abas e o painel de conexão, e acusa erro de JavaScript ou de CSP, página
// que rola de lado, texto cortado, gráfico em branco e campo com fonte menor que 16 px no celular.
// As capturas de tela ficam em dist-engines/ (para olhar; não entram no site).

import { ROOT, sleep, waitFor, socket, startMock, stop, startChromium } from './browser.js';

const SITE = 'http://127.0.0.1:8787/';
const LINK = `${SITE}#ns=http://localhost:8788&token=leitura-1a2b3c4d5e6f7a8b`;
const PROBE = await Deno.readTextFile(`${ROOT}tools/engines-probe.js`);
const SHOTS = `${ROOT}dist-engines`;
const SIZES = { computador: [1280, 900, false], celular: [390, 844, true] };
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36';

// ---------- Blink (Chromium, via CDP) ----------
async function blink(size) {
    const [width, height, mobile] = SIZES[size];
    const profile = await Deno.makeTempDir();
    const proc = startChromium({ port: 9341, profile });
    try {
        await waitFor('http://127.0.0.1:9341/json/version', 60, 250);
        const target = await (await fetch('http://127.0.0.1:9341/json/new?about:blank', { method: 'PUT' })).json();
        const console = [];
        const cdp = await socket(target.webSocketDebuggerUrl, m => {
            if (m.method === 'Runtime.exceptionThrown') console.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
            if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.push(m.params.args.map(a => a.value ?? a.description).join(' '));
            if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') console.push(m.params.entry.text);
        });
        await cdp.send('Runtime.enable');
        await cdp.send('Log.enable');
        await cdp.send('Page.enable');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
        if (mobile) {
            await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
            await cdp.send('Emulation.setUserAgentOverride', { userAgent: ANDROID_UA });
        }
        await cdp.send('Page.navigate', { url: LINK });
        await sleep(2000);
        const r = await cdp.send('Runtime.evaluate', { expression: `(async () => { ${PROBE} })()`, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        await Deno.writeFile(`${SHOTS}/blink-${size}.png`, Uint8Array.from(atob(shot.data), c => c.charCodeAt(0)));
        cdp.close();
        return { ...JSON.parse(r.result.value), console };
    } finally {
        await stop(proc);
        await Deno.remove(profile, { recursive: true }).catch(() => {});
    }
}

// ---------- Gecko (Firefox, via WebDriver BiDi, sem geckodriver) ----------
async function gecko(size) {
    const [width, height, mobile] = SIZES[size];
    const profile = await Deno.makeTempDir();
    // perfil novo, sem tela de boas-vindas nem atualização; no celular, toque e o user agent do Firefox do Android
    await Deno.writeTextFile(`${profile}/user.js`, [
        'user_pref("browser.shell.checkDefaultBrowser", false);',
        'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
        'user_pref("app.update.disabledForTesting", true);',
        'user_pref("browser.aboutwelcome.enabled", false);',
        mobile ? 'user_pref("general.useragent.override", "Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0");' : '',
        mobile ? 'user_pref("dom.w3c_touch_events.enabled", 1);' : ''
    ].join('\n'));
    const proc = new Deno.Command(Deno.env.get('FIREFOX') || 'firefox', {
        args: ['--headless', '--no-remote', '--remote-debugging-port=9342', '--profile', profile, 'about:blank'],
        stdout: 'null', stderr: 'null'
    }).spawn();
    try {
        await waitFor('http://127.0.0.1:9342/json', 60, 250);
        const console = [];
        const bidi = await socket('ws://127.0.0.1:9342/session', m => {
            if (m.method === 'log.entryAdded' && m.params.level === 'error') console.push(m.params.text);
        });
        await bidi.send('session.new', { capabilities: {} });
        await bidi.send('session.subscribe', { events: ['log.entryAdded'] });
        const context = (await bidi.send('browsingContext.getTree', {})).contexts[0].context;
        await bidi.send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: mobile ? 2 : 1 });
        await bidi.send('browsingContext.navigate', { context, url: LINK, wait: 'complete' });
        await sleep(2000);
        const r = await bidi.send('script.callFunction', {
            functionDeclaration: `async () => { ${PROBE} }`, awaitPromise: true, target: { context }, resultOwnership: 'none'
        });
        if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
        const shot = await bidi.send('browsingContext.captureScreenshot', { context });
        await Deno.writeFile(`${SHOTS}/gecko-${size}.png`, Uint8Array.from(atob(shot.data), c => c.charCodeAt(0)));
        await bidi.send('session.end', {}).catch(() => {});
        bidi.close();
        return { ...JSON.parse(r.result.value), console };
    } finally {
        await stop(proc);
        await Deno.remove(profile, { recursive: true }).catch(() => {});
    }
}

// ---------- WebKit (WebKitGTK, via tools/webkit-probe.py) ----------
async function webkit(size) {
    const [width, height, mobile] = SIZES[size];
    const out = await new Deno.Command('python3', {
        args: ['-I', `${ROOT}tools/webkit-probe.py`, LINK, String(width), String(height), `${ROOT}tools/engines-probe.js`, `${SHOTS}/webkit-${size}.png`, mobile ? 'mobile' : ''],
        // sem GPU: renderização por software, no X11 (o WebKitGTK sem tela no Wayland não cria contexto GL)
        env: { GDK_BACKEND: 'x11', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_DMABUF_RENDERER: '1' },
        stdout: 'piped', stderr: 'piped'
    }).output();
    const lines = new TextDecoder().decode(out.stdout).split('\n');
    const result = lines.find(l => l.startsWith('RESULT:'));
    if (!result) throw new Error(`WebKit não respondeu: ${new TextDecoder().decode(out.stderr).slice(0, 400)}`);
    const console = lines.filter(l => /^CONSOLE .*ERROR/.test(l)).map(l => l.replace(/^CONSOLE /, ''));
    return { ...JSON.parse(result.slice(7)), console };
}

// ---------- relatório ----------
const ENGINES = { blink: ['Blink (Chrome, Samsung, Android)', blink], gecko: ['Gecko (Firefox)', gecko], webkit: ['WebKit (Safari, iPhone, iPad)', webkit] };
const only = Deno.args.filter(a => a in ENGINES);
// Avisos que o motor dá sobre algo que ele não conhece e ignora (não são erro do app)
const HARMLESS = [/Unrecognized Content-Security-Policy directive 'manifest-src'/];

function problems(r, size) {
    const found = [];
    if (r.fatal) return [`falhou: ${r.fatal}`];
    if (!/^(Conectado|Connected)/.test(r.connected ?? '')) found.push(`não conectou (${r.connected})`);
    if (!r.styled) found.push('CSS não aplicado (camadas @layer?)');
    for (const [tab, m] of Object.entries(r.tabs ?? {})) {
        if (!m.ready) found.push(`${tab}: não terminou de carregar`);
        if (m.overflowX > 0) found.push(`${tab}: a página rola ${m.overflowX} px de lado (${m.wide.join(', ') || '?'})`);
        if (m.clipped.length) found.push(`${tab}: texto cortado em ${m.clipped.join(', ')}`);
        if (m.blankCharts.length) found.push(`${tab}: ${m.blankCharts.length} de ${m.charts} gráficos em branco`);
    }
    const p = r.connPanel ?? {};
    if (!p.visible) found.push('painel de conexão não abriu');
    else if (!p.fits) found.push(`painel de conexão passa da tela (${p.bottom} de ${p.height} px) sem rolar`);
    if (p.overflowX > 0 || p.wide?.length) found.push(`painel de conexão: rola de lado (${p.wide?.join(', ')})`);
    if (size === 'celular') {
        const small = (r.inputFont ?? []).filter(([, px]) => px < 16);
        if (small.length) found.push(`campos com menos de 16 px (o iPhone amplia a tela ao tocar): ${small.map(([n, px]) => `${n} ${px}px`).join(', ')}`);
    }
    const errs = [...(r.errors ?? []), ...(r.console ?? [])].filter(e => !HARMLESS.some(h => h.test(e)));
    if (errs.length) found.push(`erros: ${[...new Set(errs)].slice(0, 5).join(' | ')}`);
    return found;
}

await Deno.mkdir(SHOTS, { recursive: true });
await new Deno.Command('sh', { args: ['tools/pages-build.sh', 'dist'], cwd: ROOT, stdout: 'null' }).output();
const mock = startMock();
let failed = 0;
try {
    await waitFor(SITE);
    for (const [key, [label, run]] of Object.entries(ENGINES)) {
        if (only.length && !only.includes(key)) continue;
        for (const size of Object.keys(SIZES)) {
            let r;
            try { r = await run(size); } catch (err) { r = { fatal: err.message }; }
            const found = problems(r, size);
            failed += found.length ? 1 : 0;
            const support = r.supports ? Object.entries(r.supports).filter(([, v]) => !v).map(([k]) => k) : [];
            console.log(`${found.length ? '❌' : '✅'} ${label}, ${size}${support.length ? ` (sem: ${support.join(', ')})` : ''}`);
            for (const f of found) console.log(`     ${f}`);
            if (Deno.env.get('VERBOSE')) console.log(JSON.stringify(r, null, 1));
        }
    }
} finally {
    await stop(mock);
}
console.log(`\nCapturas em ${SHOTS}/`);
Deno.exit(failed ? 1 : 0);
