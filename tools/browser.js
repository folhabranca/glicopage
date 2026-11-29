// O que tools/e2e.js, tools/validate.js e tools/engines.js usam para rodar processos e controlar
// um navegador de verdade (Chromium pelo CDP; o WebDriver BiDi do Firefox fala do mesmo jeito).

export const ROOT = new URL('..', import.meta.url).pathname;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Roda um comando na raiz do projeto; falhou, lança erro com a saída de erro
export async function run(cmd, args, opts = {}) {
    const out = await new Deno.Command(cmd, { args, cwd: ROOT, ...opts }).output();
    if (!out.success) throw new Error(`${cmd} falhou: ${new TextDecoder().decode(out.stderr)}`);
}

// Espera um servidor responder
export async function waitFor(url, tries = 50, every = 200) {
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetch(url);
            await r.body?.cancel();
            return;
        } catch { await sleep(every); }
    }
    throw new Error(`não respondeu: ${url}`);
}

// O Nightscout simulado (tools/mock-nightscout.py), servindo o dist/
export const startMock = (env = {}) => new Deno.Command('python3', {
    args: ['-I', 'tools/mock-nightscout.py', 'dist'], cwd: ROOT, env, stdout: 'null', stderr: 'null'
}).spawn();

// Encerra um processo (se ainda estiver rodando) e espera ele sair
export async function stop(proc) {
    try { proc?.kill(); } catch { /* já encerrado */ }
    await proc?.status.catch(() => {});
}

// Chromium sem janela, controlável pelo CDP na porta `port`
export function startChromium({ port, profile, env = {} }) {
    return new Deno.Command(Deno.env.get('CHROMIUM') || 'chromium', {
        args: ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
        env, stdout: 'null', stderr: 'null'
    }).spawn();
}

// Um WebSocket com pedidos numerados (CDP e WebDriver BiDi falam assim). O que não é resposta de
// um pedido vai para `onEvent`.
export async function socket(url, onEvent = () => {}) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
    let id = 0;
    const pending = new Map();
    ws.addEventListener('message', e => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else onEvent(m);
    });
    const send = (method, params = {}, extra = {}) => new Promise((res, rej) => {
        const i = ++id;
        pending.set(i, m => (m.error ? rej(new Error(`${method}: ${m.error.message ?? m.error} ${m.message ?? ''}`.trim())) : res(m.result)));
        ws.send(JSON.stringify({ id: i, method, params, ...extra }));
    });
    return { send, close: () => ws.close() };
}

// Uma aba nova do Chromium da porta `port`. `eval(corpo)` roda um corpo de função assíncrona na
// página, com $ (getElementById) e wait(ms) à mão, e devolve o valor. `init`: script que roda antes
// de cada página carregar; `onEvent`: eventos do CDP (console, erros).
// Aba do GlicoPage pronta depois do clique: no lugar de uma espera fixa, espera o sinal de cada uma
// (Tempo real com a fonte da IOB e o gráfico; Diário e Relatório sem o cartão de carregamento;
// Careportal com a lista de alimentos), até 6 s
const TAB_READY = `const tabReady = async tab => {
    const ready = {
        'nav-live': () => $('iob-source').textContent !== '--' && Chart.getChart($('forecast-chart')),
        'nav-daily': () => $('page-daily').getAttribute('aria-busy') !== 'true' && $('daily-days').children.length > 0,
        'nav-report': () => $('page-report').getAttribute('aria-busy') !== 'true',
        'nav-careportal': () => $('food-pick').options.length > 0
    }[tab] ?? (() => true);
    await wait(100); await until(ready, 6000); await wait(200);
};`;

export async function openPage(port, { init = null, onEvent } = {}) {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const { send, close } = await socket(target.webSocketDebuggerUrl, onEvent);
    await send('Page.enable');
    if (onEvent) {
        await send('Runtime.enable');
        await send('Log.enable');
    }
    if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init });
    return {
        send,
        close,
        async eval(body) {
            const r = await send('Runtime.evaluate', { expression: `(async () => { const $ = id => document.getElementById(id); const wait = ms => new Promise(r => setTimeout(r, ms)); const until = async (fn, ms = 8000, step = 50) => { const end = performance.now() + ms; while (performance.now() < end) { try { if (await fn()) return true; } catch { /* ainda não */ } await wait(step); } return false; }; ${TAB_READY} ${body} })()`, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
            return r.result.value;
        },
        // Navega e espera a página nova carregar (o app marca body.app-ready), em vez de um tempo fixo.
        // Só trocar o fragmento (#...) não recarrega: aí basta um instante para o app reagir.
        async goto(url) {
            const ask = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
            const current = await ask('location.href').catch(() => '');
            const sameDoc = current && current.split('#')[0] === url.split('#')[0] && url.includes('#');
            if (!sameDoc) await ask('window.__e2eOld = true').catch(() => {});
            await send('Page.navigate', { url });
            if (sameDoc) return sleep(400);
            const end = Date.now() + 10000;
            await sleep(150);
            while (Date.now() < end) {
                const ok = await ask(`!window.__e2eOld && document.readyState === 'complete' && (document.body?.classList.contains('app-ready') || !document.getElementById('nav-live'))`).catch(() => false);
                if (ok) return sleep(200);
                await sleep(50);
            }
        },
        viewport: (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
    };
}
