// Capturas de tela do README (docs/screenshots/), sempre com o Nightscout simulado: nenhuma
// captura mostra dados de uma pessoa de verdade. Rode de novo numa versão nova para atualizá-las.
//
//   deno run -A tools/screenshots.js            (precisa de chromium e python3 instalados)
//   CHROMIUM=/caminho/do/chrome deno run -A tools/screenshots.js
//
// Como o e2e: monta dist/, sobe tools/mock-nightscout.py e um Chromium sem tela, com o relógio fixo
// às 15:00 de hoje em America/Sao_Paulo (as refeições das 07:00 e 12:00 já feitas). Tema escuro,
// em português (o idioma de origem). Grava em WebP, que o GitHub mostra e pesa pouco.

import { sleep, run, waitFor, startMock, stop, startChromium, openPage, ROOT } from './browser.js';

const SITE = 'http://127.0.0.1:8787/';
const NS = 'http://localhost:8788';
const TOKEN = 'leitura-1a2b3c4d5e6f7a8b';
const CDP_PORT = 9334;
const OUT = `${ROOT}docs/screenshots/`;

const TZ = 'America/Sao_Paulo';
const [Y, M, D] = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()).split('-').map(Number);
const OFFSET_MS = Date.UTC(Y, M - 1, D, 18, 0) - Date.now();
const FAKE_CLOCK = `(() => {
    const Real = Date, OFFSET = ${OFFSET_MS};
    class ShiftedDate extends Real {
        constructor(...args) { if (args.length) super(...args); else super(Real.now() + OFFSET); }
        static now() { return Real.now() + OFFSET; }
    }
    globalThis.Date = new Proxy(ShiftedDate, { apply: () => new ShiftedDate().toString() });
})();`;

// Tamanho da tela e densidade (2 no celular, para a imagem não sair borrada)
const screen = (page, width, height, { mobile = false, scale = 1 } = {}) =>
    page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });

// Salva a área visível (ou um recorte, em px da página) como WebP
async function shot(page, name, clip = null) {
    const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 86, ...(clip ? { clip: { ...clip, scale: 1 }, captureBeyondViewport: true } : {}) });
    await Deno.writeFile(`${OUT}${name}.webp`, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
    console.log(`  ${name}.webp`);
}

// Retângulo de um elemento na página (para recortar a captura)
const rectOf = (page, selector, { pad = 0, maxHeight = Infinity } = {}) => page.eval(`
    const r = document.querySelector('${selector}').getBoundingClientRect();
    return { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top + scrollY - ${pad}), width: r.width + 2 * ${pad}, height: Math.min(r.height + 2 * ${pad}, ${maxHeight}) };`);

async function capture(page) {
    await page.send('Emulation.setScrollbarsHidden', { hidden: true });
    await screen(page, 1280, 860);
    // Conecta lembrando a conexão, com os cálculos de IOB e COB escolhidos e o gráfico de 6 h
    await page.goto(SITE);
    await page.eval(`
        localStorage.setItem('glc.insulin:${NS}', 'nightscout'); localStorage.setItem('glc.cob:${NS}', 'time'); localStorage.setItem('glc.liveHours', '6');
        $('nav-report').click();
        $('conn-url').value = '${NS}'; $('conn-credential').value = '${TOKEN}'; $('conn-remember').checked = true;
        $('conn-submit').click();
        await until(() => document.body.classList.contains('report-drawn'), 20000);
        $('dev-banner-close')?.click();
        return true;`);

    // 1. Tempo real, no computador
    await page.eval(`$('nav-live').click(); await tabReady('nav-live'); scrollTo(0, 0); await wait(800); return true;`);
    await shot(page, 'tempo-real');

    // 2. Relatório: do cabeçalho até o AGP
    await page.eval(`$('nav-report').click(); await tabReady('nav-report'); scrollTo(0, 0); await wait(800); return true;`);
    const top = await rectOf(page, '#page-report .report-head', { pad: 16 });
    const agp = await rectOf(page, '#agp-chart');
    await shot(page, 'relatorio', { x: 0, y: top.y, width: 1280, height: Math.min(agp.y + agp.height + 24 - top.y, 1700) });

    // 3. Diário: o dia de ontem (completo), com o gráfico e os números
    await page.eval(`$('nav-daily').click(); await tabReady('nav-daily'); scrollTo(0, 0); await wait(1500); return true;`);
    const day = await rectOf(page, '#daily-days .day-row:nth-child(2)', { pad: 12, maxHeight: 1100 });
    await shot(page, 'diario', { x: 0, y: day.y, width: 1280, height: day.height });

    // 4. Tempo real no celular
    await screen(page, 390, 844, { mobile: true, scale: 2 });
    await page.eval(`$('nav-live').click(); await tabReady('nav-live'); scrollTo(0, 0); await wait(1200); return true;`);
    await shot(page, 'tempo-real-celular');
}

await Deno.mkdir(OUT, { recursive: true });
const profile = await Deno.makeTempDir({ prefix: 'glc-shots-' });
let mock, chrome, page;
try {
    await run('sh', ['build.sh', 'dist']);
    mock = startMock({ MOCK_OFFSET_MS: String(OFFSET_MS), TZ });
    chrome = startChromium({ port: CDP_PORT, profile, env: { TZ } });
    await waitFor(SITE);
    await waitFor(`http://127.0.0.1:${CDP_PORT}/json/version`);
    page = await openPage(CDP_PORT, { init: FAKE_CLOCK });
    console.log(`Capturas em ${OUT}:`);
    await capture(page);
    await sleep(100);
} finally {
    page?.close();
    await stop(chrome);
    await stop(mock);
    await Deno.remove(profile, { recursive: true }).catch(() => {});
}
