// Testes de ponta a ponta num Chromium real (headless), contra o Nightscout simulado.
//
//   deno run -A tools/e2e.js            (precisa de chromium e python3 instalados)
//   CHROMIUM=/caminho/do/chrome deno run -A tools/e2e.js
//
// Monta dist/, sobe tools/mock-nightscout.py e o Chromium, roda as verificações e encerra tudo.

import { FILL_ALPHA } from '../app/js/palette.js';
import { sleep, run, waitFor, startMock, stop, startChromium, openPage, ROOT } from './browser.js';

const SITE = 'http://127.0.0.1:8787/';
const NS = 'http://localhost:8788';
const NS_EMPTY = 'http://localhost:8789';
const TOKEN = 'leitura-1a2b3c4d5e6f7a8b';
const CARE_TOKEN = 'careportal-9f8e7d6c5b4a3f2e'; // papéis readable e careportal
const SECRET = 'segredo-de-teste-123'; // API secret do mock: o único com permissão de apagar
const CDP_PORT = 9333;

// Relógio fixo: os testes rodam sempre às 15:00 de hoje no fuso do paciente (America/Sao_Paulo,
// UTC-3, sem horário de verão), com as refeições das 07:00 e 12:00 já feitas e a das 19:00 por vir.
// O Nightscout de teste e a página andam com o mesmo deslocamento do relógio real.
const TZ = 'America/Sao_Paulo';
const [Y, M, D] = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()).split('-').map(Number);
const OFFSET_MS = Date.UTC(Y, M - 1, D, 18, 0) - Date.now();
const clockNow = () => Date.now() + OFFSET_MS;
const FAKE_CLOCK = `(() => {
    const Real = Date, OFFSET = ${OFFSET_MS};
    class ShiftedDate extends Real {
        constructor(...args) { if (args.length) super(...args); else super(Real.now() + OFFSET); }
        static now() { return Real.now() + OFFSET; }
    }
    globalThis.Date = new Proxy(ShiftedDate, { apply: () => new ShiftedDate().toString() });
})();`;

const results = [];
// Tempo de cada verificação (desde a anterior): no fim, as mais lentas, para saber onde o tempo vai
const started = performance.now();
let lastAt = started;
function check(name, ok, detail = '') {
    const now = performance.now();
    results.push({ name, ok, ms: now - lastAt });
    lastAt = now;
    console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
}

// Aba do Chromium com o relógio deslocado e os erros da página guardados
async function e2ePage() {
    const errors = [];
    const page = await openPage(CDP_PORT, {
        init: FAKE_CLOCK,
        onEvent: m => {
            if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
            if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
            if (m.method === 'Log.entryAdded' && /Content Security Policy|Refused/.test(m.params.entry.text)) errors.push(m.params.entry.text);
        }
    });
    return { ...page, errors };
}

// `choose`: já deixa escolhidos os cálculos de IOB e COB deste Nightscout (a página não tem padrão
// para eles); o teste que confere a falta da escolha conecta com false
const CONNECT = (ns, remember = false, credential = TOKEN, choose = true) => `
    for (let i = 0; i < 50 && !$('conn-url'); i++) await wait(100);
    ${choose ? `localStorage.setItem('glc.insulin:${ns}', 'nightscout'); localStorage.setItem('glc.cob:${ns}', 'time');` : ''}
    $('nav-report').click();
    $('conn-url').value = '${ns}'; $('conn-credential').value = '${credential}'; $('conn-remember').checked = ${remember};
    $('conn-submit').click();
    for (let i = 0; i < 100 && !(document.body.classList.contains('report-drawn') || $('page-report').classList.contains('no-data')); i++) await wait(100);
    await wait(300);
`;

// ---------- testes ----------

async function tests(page) {
    await page.viewport(1280, 900);
    await page.goto(SITE);
    await page.eval(`localStorage.clear(); sessionStorage.clear();`);
    await page.goto(SITE);

    // Tempo real é a primeira aba e a que abre; sem conexão, mostra as boas-vindas
    const first = await page.eval(`return { order: [...document.querySelectorAll('[role=tab]')].map(b => b.id).join(), first: document.querySelector('[role=tab]').id, selected: document.querySelector('[role=tab][aria-selected=true]').id,
        welcome: getComputedStyle($('welcome')).display !== 'none', live: getComputedStyle($('page-live')).display !== 'none',
        counterLine: $('welcome-counter').checkVisibility(), connect: $('welcome-connect').checkVisibility() };`);
    check('abas na ordem Tempo real, Diário, Relatório, Careportal; Tempo real abre por padrão (sem conexão: boas-vindas)', first.order === 'nav-live,nav-daily,nav-report,nav-careportal' && first.first === 'nav-live' && first.selected === 'nav-live' && first.welcome && !first.live && first.connect && !first.counterLine, JSON.stringify(first));
    const arrows = await page.eval(`const list = document.querySelector('[role=tablist]'); const seen = [];
        for (let i = 0; i < 4; i++) { list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await wait(50); seen.push(document.querySelector('[role=tab][aria-selected=true]').id); }
        return seen.join();`);
    check('setas percorrem as abas na ordem da tela', arrows === 'nav-daily,nav-report,nav-careportal,nav-live', arrows);
    // Careportal sem conexão: o mesmo card de boas-vindas das outras abas, menor, e o contador de
    // carboidratos (funciona sem o Nightscout); "Conectar" abre o painel. Conectado, o registro volta
    const offline = await page.eval(`const liveHeight = $('welcome').getBoundingClientRect().height;
        $('nav-careportal').click(); await wait(300);
        const seen = id => $(id).checkVisibility();
        const before = { welcome: seen('welcome'), counterLine: seen('welcome-counter'), form: seen('treat-card'), recent: seen('recent-card'), toRecord: seen('meal-to-treatment'), counter: seen('food-add'),
            compact: $('welcome').getBoundingClientRect().height < liveHeight };
        $('welcome-connect').click(); await wait(200);
        const panel = seen('conn-panel'), focused = document.activeElement?.id;
        $('conn-toggle').click(); await wait(100);
        $('nav-live').click(); await wait(200);
        return { ...before, panel, focused };`);
    check('Careportal sem conexão: card de boas-vindas (o mesmo das outras abas) e o contador; "Conectar" abre o painel de conexão',
        offline.welcome && offline.counterLine && offline.compact && !offline.form && !offline.recent && !offline.toRecord && offline.counter && offline.panel && offline.focused === 'conn-url',
        JSON.stringify(offline));

    // Contador: a busca filtra a lista de alimentos (sem acento, todas as palavras), já escolhe o
    // primeiro e as medidas dele; sem resultado, nada a adicionar; apagar a busca volta à lista toda
    const foods = await page.eval(`
        $('nav-careportal').click(); await wait(300);
        const search = $('food-search'), pick = $('food-pick');
        const total = pick.querySelectorAll('option').length;
        const type = async v => { search.value = v; search.dispatchEvent(new Event('input')); await wait(50); };
        await type('PÃO de queijo');
        const found = { options: [...pick.options].map(o => o.textContent), value: pick.value, count: $('food-search-count').textContent,
            measures: $('food-measure').options.length, unit: $('food-unit').textContent };
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        found.focus = document.activeElement?.id;
        $('food-add').click(); await wait(50);
        found.meal = $('meal-items').textContent;
        await type('pizza calabresa');
        found.ibge = { value: pick.value, unit: $('food-unit').textContent, measures: [...$('food-measure').options].map(o => o.value) };
        await type('xyzwq');
        const none = { count: $('food-search-count').textContent, disabled: $('food-add').disabled, option: pick.options[0]?.textContent };
        await type('');
        const back = { total: pick.querySelectorAll('option').length, groups: pick.querySelectorAll('optgroup').length, count: $('food-search-count').textContent, disabled: $('food-add').disabled };
        $('meal-clear').click(); $('nav-live').click(); await wait(200);
        return { total, found, none, back };`);
    check('contador: a busca filtra os alimentos da TACO e os pratos do IBGE (sem acento, todas as palavras), escolhe o primeiro, mostra a fonte e Enter vai para a quantidade; sem resultado, nada a adicionar',
        foods.total > 100 && foods.found.options.length === 1 && /^Pão de queijo/.test(foods.found.options[0]) && foods.found.value === 'pao_queijo'
        && foods.found.count === '(1 encontrado)' && foods.found.measures >= 1 && /^\d+(,\d)? g de carboidratos · TACO \(NEPA\/Unicamp\)$/.test(foods.found.unit)
        && foods.found.focus === 'food-qty' && /Pão de queijo/.test(foods.found.meal)
        && foods.found.ibge.value === 'pizza_calabresa' && /g de carboidratos · IBGE \(POF 2008-2009\)$/.test(foods.found.ibge.unit) && foods.found.ibge.measures.join() === 'g'
        && foods.none.count === '(nenhum encontrado)' && foods.none.disabled && foods.none.option === 'Nenhum alimento encontrado'
        && foods.back.total === foods.total && foods.back.groups > 3 && foods.back.count === '' && !foods.back.disabled, JSON.stringify(foods));

    // Conexão por token, sem credencial na URL. O endereço vai sem protocolo, como muita gente digita:
    // o app completa (http:// só para este computador; os outros, https://) e mostra no campo
    const conn = await page.eval(`${CONNECT(NS.replace(/^https?:\/\//, ''), false, TOKEN, false)} return { led: $('conn-label').textContent, url: $('conn-url').value, avg: $('avg-value').textContent, gri: $('sum-gri').textContent,
        griOneLine: $('sum-gri').getBoundingClientRect().height < 2 * parseFloat(getComputedStyle($('sum-gri')).lineHeight),
        griAnalysis: [...document.querySelectorAll('#findings-good > *, #findings-attention > *')].map(e => e.textContent).find(t => t.includes('Índice de Risco Glicêmico')) || '',
        hourLists: [...document.querySelectorAll('#findings-attention > *')].map(e => e.textContent).filter(t => t.includes('Horários com mais tempo'))
            .map(t => [...t.split(':').slice(1).join(':').split('(')[0].matchAll(/(\\d{2})h/g)].map(m => Number(m[1]))),
        days: $('sum-days').textContent, active: document.querySelector('#period-buttons [aria-pressed="true"]')?.dataset.days,
        insufficient: $('findings-attention').textContent.includes('Dados insuficientes'), custom: [$('period-start').value, $('period-end').value] };`);
    check('conecta com token e desenha o relatório; endereço sem protocolo é completado no campo', conn.led.startsWith('Conectado') && conn.avg !== '--' && conn.url === NS, JSON.stringify(conn));
    // IOB e COB sem padrão: até a pessoa escolher o cálculo, a página não mostra número calculado por
    // ela (só o que o loop envia), o gráfico da insulina pede a escolha e as Correções também
    const unchosen = await page.eval(`
        const r = { corrections: $('corrections-body').textContent };
        $('nav-live').click(); await wait(1500);
        Object.assign(r, { iob: $('iob').textContent, source: $('iob-source').textContent, toggle: $('iob-curve-toggle').textContent,
            cob: $('cob').textContent, cobSource: $('cob-source').textContent, cobToggle: $('cob-mode-toggle').textContent,
            picked: document.querySelector('input[name="iob-curve"]:checked')?.value ?? null, cobPicked: document.querySelector('input[name="cob-mode"]:checked')?.value ?? null,
            chart: $('live-insulin-chart').getAttribute('aria-label') });
        $('iob-curve-toggle').click(); await wait(200); r.hint = $('iob-curve-hint').checkVisibility();
        document.querySelector('input[name="iob-curve"][value="nightscout"]').click(); await wait(300);
        $('cob-mode-toggle').click(); await wait(200); r.cobHint = $('cob-mode-hint').checkVisibility();
        document.querySelector('input[name="cob-mode"][value="time"]').click(); await wait(1500);
        r.after = { iob: $('iob').textContent, source: $('iob-source').textContent, toggle: $('iob-curve-toggle').textContent, cob: $('cob').textContent,
            cobToggle: $('cob-mode-toggle').textContent, hintGone: !$('iob-curve-hint').checkVisibility() && !$('cob-mode-hint').checkVisibility(),
            chart: $('live-insulin-chart').getAttribute('aria-label') };
        $('nav-report').click(); await wait(500);
        r.after.corrections = $('corrections-body').textContent;
        return r;`);
    check('IOB e COB sem cálculo padrão: só o valor do loop ou "--", "escolher", aviso de que nenhum é mais certo, gráfico da insulina e Correções pedem a escolha; escolhidos, voltam os números',
        ((unchosen.iob === '--' && unchosen.source === 'cálculo não escolhido') || unchosen.source === 'enviada pelo loop')
        && ((unchosen.cob === '--' && unchosen.cobSource === 'cálculo não escolhido') || unchosen.cobSource === 'enviados pelo loop')
        && unchosen.toggle === 'escolher' && unchosen.cobToggle === 'escolher' && unchosen.picked === null && unchosen.cobPicked === null
        && unchosen.hint && unchosen.cobHint && /^Escolha como calcular a insulina ativa/.test(unchosen.chart) && /^Escolha no Tempo real como calcular a insulina ativa/.test(unchosen.corrections)
        && unchosen.after.source === 'calculada pelo Nightscout' && unchosen.after.iob === '1,25 U' && unchosen.after.toggle === 'alterar' && unchosen.after.cobToggle === 'alterar'
        && unchosen.after.hintGone && !/^Escolha/.test(unchosen.after.chart) && !/^Escolha no Tempo real/.test(unchosen.after.corrections),
        JSON.stringify(unchosen));
    // Exportar dados: os três CSVs do período, montados no navegador (o link de download é capturado)
    const exported = await page.eval(`
        const files = [], blobs = new Map();
        const realClick = HTMLAnchorElement.prototype.click, realUrl = URL.createObjectURL;
        URL.createObjectURL = blob => { const url = realUrl(blob); blobs.set(url, blob); return url; };
        HTMLAnchorElement.prototype.click = function () { if (this.download) files.push({ name: this.download, blob: blobs.get(this.href) }); else realClick.call(this); };
        $('nav-report').click(); await wait(300);
        const enabled = !$('export-toggle').disabled;
        $('export-toggle').click(); await wait(100);
        const open = $('export-panel').checkVisibility();
        for (const kind of ['readings', 'treatments', 'days']) {
            if (!$('export-panel').checkVisibility()) { $('export-toggle').click(); await wait(100); }
            document.querySelector('#export-panel [data-export="' + kind + '"]').click(); await wait(100);
        }
        HTMLAnchorElement.prototype.click = realClick; URL.createObjectURL = realUrl;
        const out = [];
        for (const f of files) {
            const bytes = new Uint8Array(await f.blob.arrayBuffer());
            const text = new TextDecoder().decode(bytes);
            const lines = text.split(String.fromCharCode(13, 10));
            out.push({ name: f.name, bom: bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF, head: lines[0], first: lines[1], rows: lines.filter(Boolean).length - 1 });
        }
        return { enabled, open, closed: !$('export-panel').checkVisibility(), files: out };`);
    const [expR, expT, expD] = exported.files;
    check('exportar dados: leituras, tratamentos e resumo por dia em CSV (ponto e vírgula, vírgula decimal, BOM), com o período no nome',
        exported.enabled && exported.open && exported.closed && exported.files.length === 3
        && /^glicopage-leituras-\d{4}-\d\d-\d\d_\d{4}-\d\d-\d\d\.csv$/.test(expR.name) && expR.bom && expR.head === 'Data;Hora;Data e hora (UTC);Glicose (mg/dL);Glicose (mmol/L)'
        && /^\d{4}-\d\d-\d\d;\d\d:\d\d;\d{4}-\d\d-\d\dT[\d:.]+Z;\d+;\d+(,\d)?$/.test(expR.first) && expR.rows > 1000
        && /^glicopage-tratamentos-/.test(expT.name) && expT.head.startsWith('Data;Hora;Data e hora (UTC);Tipo;Insulina (U);Basal da caneta (U);Insulina usada;Carboidratos (g)') && expT.rows > 10
        && /^glicopage-resumo-diario-/.test(expD.name) && expD.head.startsWith('Data;Leituras;Média (mg/dL)') && expD.rows >= 14,
        JSON.stringify(exported));
    const build = await page.eval(`const a = $('build-info').querySelector('a'); const res = await fetch(a.href);
        return { text: $('build-info').textContent, visible: $('build-info').checkVisibility(), title: $('build-info').title,
            source: $('build-info').querySelectorAll('a')[1]?.href.replace(/\\/$/, ''),
            license: { href: a.href, status: res.status, head: (await res.text()).slice(0, 80) } };`);
    check('rodapé mostra a versão (arquivo VERSION), a data e hora do build, a licença, com o texto dela, e o link do código-fonte', build.visible && new RegExp(`^Versão ${Deno.readTextFileSync(`${ROOT}VERSION`).trim().replaceAll('.', '\\.')} · \\d\\d/\\d\\d/\\d{4} \\d\\d:\\d\\d · Licença AGPL-3\\.0 · Código-fonte$`).test(build.text) && build.source === 'https://github.com/folhabranca/glicopage'
        && build.license.href.endsWith('/LICENSE.txt') && build.license.status === 200 && /GNU AFFERO GENERAL PUBLIC LICENSE/.test(build.license.head) && /^Build \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(build.title), JSON.stringify(build));
    const brand = await page.eval(`const manifest = await (await fetch('manifest.webmanifest')).json();
        return { title: document.title, h1: document.querySelector('.brand__name').textContent, tagline: document.querySelector('.brand__tagline').textContent,
            app: document.querySelector('meta[name="apple-mobile-web-app-title"]').content, manifest: [manifest.name, manifest.short_name],
            footer: document.querySelector('.app-footer p').textContent.startsWith('GlicoPage ·'), api: typeof window.GlicoPage?.register === 'function' };`);
    check('nome GlicoPage e o mote "Sua glicose. Sua jornada." no título, no cabeçalho, no rodapé e no app instalado; a API dos relatórios extras atende pelos três nomes',
        // conectado, o título leva a glicose na frente (tabGlance.js): "143 → · GlicoPage"
        /^(?:[\d,.]+(?: \S)? · )?GlicoPage$/.test(brand.title) && brand.h1 === 'GlicoPage' && brand.tagline === 'Sua glicose. Sua jornada.' && brand.app === 'GlicoPage'
        && brand.manifest.join() === 'GlicoPage,GlicoPage' && brand.footer && brand.api, JSON.stringify(brand));
    // Token: preenchido pelo app, escondido; digitado ou colado, aparece e só se esconde 5 s depois da última tecla
    const reveal = await page.eval(`const f = $('conn-credential'); const saved = f.value; const start = f.type;
        const type = v => { f.value = v; f.dispatchEvent(new Event('input', { bubbles: true })); };
        type('leitura-1a2b'); const typing = f.type;
        await wait(3000); type('leitura-1a2b3c'); await wait(3500); const after = f.type;
        await wait(2000); const end = f.type;
        f.value = saved;
        return { start, typing, after, end };`);
    check('token: escondido ao vir salvo; aparece ao digitar e se esconde 5 s depois da última tecla',
        reveal.start === 'password' && reveal.typing === 'text' && reveal.after === 'text' && reveal.end === 'password', JSON.stringify(reveal));
    // Cores dos tons vencem as classes de texto (dica de segurança em amarelo, erro de tabela em vermelho)
    const tones = await page.eval(`
        const css = n => getComputedStyle(document.body).getPropertyValue('--' + n).trim();
        const rgb = hex => { const n = parseInt(hex.slice(1), 16); return 'rgb(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; };
        const probe = (tag, cls) => { const el = document.createElement(tag); el.className = cls; el.textContent = 'x'; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; };
        return { hint: probe('p', 'hint tone-warn'), warn: rgb(css('warn')), cell: probe('td', 'empty-cell tone-bad'), bad: rgb(css('bad')) };`);
    check('avisos mantêm a cor do tom (dica de segurança em amarelo, erro em vermelho)', tones.hint === tones.warn && tones.cell === tones.bad, JSON.stringify(tones));
    const palette = await page.eval(`
        const css = n => getComputedStyle(document.body).getPropertyValue('--' + n).trim();
        const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ', ' + a + ')'; };
        const target = () => Chart.getChart($('days-chart')).data.datasets[2].backgroundColor;
        const dark = { chart: target(), token: rgba(css('range-target'), ${FILL_ALPHA}) };
        $('theme-toggle').click(); await wait(400);
        const light = { chart: target(), token: rgba(css('range-target'), ${FILL_ALPHA}) };
        $('theme-toggle').click(); await wait(400);
        return { dark, light };`);
    check('gráficos seguem o tema (cores das faixas vêm dos tokens CSS)',
        palette.dark.chart === palette.dark.token && palette.light.chart === palette.light.token && palette.dark.token !== palette.light.token, JSON.stringify(palette));
    // Barras empilhadas na ordem da glicose: a 1ª série (base da coluna) é "muito baixo", a última (topo) "muito alto"
    const stacks = await page.eval(`return ['days-chart', 'hours-chart'].map(id => {
        const sets = Chart.getChart($(id)).data.datasets;
        return [sets[0].label, sets.at(-1).label];
    });`);
    check('tempo nas faixas por dia e por hora: muito baixo na base da coluna e muito alto no topo',
        stacks.every(([bottom, top]) => /^Muito baixo/.test(bottom) && /^Muito alto/.test(top)), JSON.stringify(stacks));
    const log = await (await fetch(`${NS}/__log`)).json();
    check('nenhuma credencial na URL das leituras', log.filter(e => e.path.includes('entries')).every(e => !/secret=|token=/.test(e.query)));
    check('GRI em linguagem simples, numa linha só, e explicado na análise', /^\d+ de 100 · risco (muito baixo|baixo|moderado|alto|muito alto)$/.test(conn.gri) && conn.griOneLine
        && /de 100, risco .* zona [A-E], numa escala que vai de A \(a melhor\) a E\..* quanto menor, melhor\. Desses? (\d+) pontos?, \d+ vêm? das baixas e \d+ das altas\./.test(conn.griAnalysis), `${conn.gri} | ${conn.griAnalysis}`);
    check('análise: horários fora da meta em ordem crescente', conn.hourLists.length > 0
        && conn.hourLists.every(list => list.length > 0 && list.every((h, i) => i === 0 || list[i - 1] < h)), JSON.stringify(conn.hourLists));
    const customDays = (Date.parse(conn.custom[1]) - Date.parse(conn.custom[0])) / 86400000 + 1;
    check('período padrão de 14 dias, sem aviso de dados insuficientes', conn.days === '14' && conn.active === '14' && !conn.insufficient && customDays === 14,
        JSON.stringify({ days: conn.days, active: conn.active, insufficient: conn.insufficient, custom: conn.custom }));

    // 90 dias em poucas requisições
    const before = (await (await fetch(`${NS}/__log`)).json()).length;
    const d90 = await page.eval(`
        document.querySelector('#period-buttons [data-days="90"]').click();
        for (let i = 0; i < 200 && $('sum-days').textContent !== '90'; i++) await wait(100);
        return $('sum-days').textContent;`);
    const reqs = (await (await fetch(`${NS}/__log`)).json()).slice(before).filter(e => e.path.includes('entries/sgv') && e.query.includes('gte')).length;
    check('90 dias em pedaços de 7 dias', d90 === '90' && reqs <= 14, `${reqs} requisições`);

    // Cliques rápidos: vale o último
    await fetch(`${NS}/__control?slow=0.3`);
    const race = await page.eval(`
        document.querySelector('#period-buttons [data-days="30"]').click(); await wait(200);
        document.querySelector('#period-buttons [data-days="7"]').click();
        for (let i = 0; i < 100 && $('sum-days').textContent !== '7'; i++) await wait(100);
        await wait(4000);
        return { shown: $('sum-days').textContent, selected: document.querySelector('#period-buttons [aria-pressed="true"]').dataset.days };`);
    await fetch(`${NS}/__control?slow=0`);
    check('cliques rápidos: mostra o período selecionado por último', race.shown === race.selected, JSON.stringify(race));

    // Tema/impressão não mudam o período
    const theme = await page.eval(`$('theme-toggle').click(); await wait(300); const d = $('sum-days').textContent; $('theme-toggle').click(); return d;`);
    check('trocar o tema mantém o período', theme === '7');

    // "Outro" mostra as datas do atalho anterior e não busca as leituras de novo
    const other = await page.eval(`
        const sgv = () => performance.getEntriesByType('resource').filter(e => e.name.includes('/entries/sgv')).length;
        const before = sgv();
        $('period-custom').click(); await wait(800);
        const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
        const r = { dates: [$('period-start').value, $('period-end').value], expected: [day(6), day(0)], fetched: sgv() - before, days: $('sum-days').textContent };
        document.querySelector('#period-buttons [data-days="7"]').click(); await wait(1500);
        return r;`);
    check('"Outro" começa nas datas do período anterior, sem recarregar', other.dates.join() === other.expected.join() && other.fetched === 0 && other.days === '7', JSON.stringify(other));

    // Erro de período visível
    const err = await page.eval(`
        $('period-custom').click(); $('period-start').value = '2026-01-01'; $('period-end').value = '2026-12-01';
        $('period-end').dispatchEvent(new Event('change')); await wait(400);
        const r = { visible: !$('notice').classList.contains('hidden'), text: $('notice-text').textContent };
        document.querySelector('#period-buttons [data-days="7"]').click(); await wait(1500);
        return r;`);
    check('erro de período aparece para o usuário', err.visible && /90 dias/.test(err.text));

    // Injeção de HTML
    const xss = await page.eval(`
        $('nav-live').click(); await tabReady('nav-live');
        const dev = !!document.querySelector('#batteries b, #check-summary b');
        $('nav-careportal').click(); await wait(1500);
        return { dev, careportal: !!document.querySelector('#recent-treatments img') };`);
    check('dados do Nightscout não injetam HTML', !xss.dev && !xss.careportal, JSON.stringify(xss));

    // Cabeçalho: status do servidor no botão de conexão; alarmes no sino; Tempo real só com a glicose e o dia
    const header = await page.eval(`
        $('nav-live').click(); await tabReady('nav-live');
        const inPanel = id => $('conn-panel').contains($(id));
        $('conn-toggle').click(); await wait(1500);
        const simple = { health: $('health-text').textContent, lines: [...$('check-summary').children].map(l => l.textContent),
            meta: $('conn-meta').textContent, detailsClosed: !$('fact-reading').checkVisibility(), facts: [$('fact-reading').textContent, $('fact-db').textContent, $('batteries').textContent], button: !!$('check-run'),
            forgetInForm: $('conn-form').contains($('conn-forget')) };
        document.body.click();
        return { simple, checks: ['fact-reading', 'fact-db', 'check-summary', 'batteries', 'server-version'].every(inPanel),
            nsAlarmsGone: !/Alarme de (alta|baixa)|Faixa-alvo/.test($('conn-panel').textContent), alarmLimits: $('alarm-limits').textContent,
            led: $('conn-led').className, label: $('conn-label').textContent,
            alarmInHeader: !!document.querySelector('.app-header #alarm-toggle') && $('alarm-panel').contains($('monitor-on')),
            liveClean: !$('page-live').querySelector('#monitor-on, #check-summary, #batteries, #fact-reading'),
            iob: $('page-live').contains($('iob')), lastBolus: $('today-last-bolus').textContent, lastCarbs: $('today-last-carbs').textContent };`);
    check('status enxuto: manchete, só as linhas com problema, endereço/versão/credencial numa linha e o resto em Detalhes',
        header.simple.health === '1 aviso' && header.simple.lines.length === 1 && /Pixel<\/b> está com 18% de bateria\.$/.test(header.simple.lines[0])
        && /^(agora|há \d+ min) \(\d\d:\d\d\)$/.test(header.simple.facts[0]) && /% ocupado$/.test(header.simple.facts[1]) && /18% · (agora|há)/.test(header.simple.facts[2])
        && /localhost:8788 ↗ · v15\.0\.3 · token só de leitura/.test(header.simple.meta) && header.simple.detailsClosed && !header.simple.button
        && header.simple.forgetInForm, JSON.stringify(header.simple));
    check('limites do Nightscout saem do status; o sino diz quando os alarmes tocam', header.nsAlarmsGone
        && header.alarmLimits === 'Tocam abaixo de 80 e acima de 180 mg/dL (faixa-alvo do Nightscout).', JSON.stringify(header));
    check('status do servidor fica no botão de conexão, e a luz mostra a saúde', header.checks && /^led (on|warn|bad)$/.test(header.led) && header.label.startsWith('Conectado'), JSON.stringify(header));
    check('alarmes no sino do cabeçalho; Tempo real com glicose, IOB e último bolus e carboidrato', header.alarmInHeader && header.liveClean && header.iob
        && /\d U · há/.test(header.lastBolus) && /\d g · há/.test(header.lastCarbs), JSON.stringify(header));
    // O Glucy assina "JugglucoNG": a página mostra o nome atual e diz que a bateria é a do celular
    const glucy = await page.eval(`
        const { renderDevices } = await import('/js/ui/devices.js');
        const before = [...$('batteries').children], lines = [];
        renderDevices([{ device: 'JugglucoNG', created_at: new Date().toISOString(), uploader: { battery: 17 } }], lines);
        const list = $('batteries').textContent;
        $('batteries').replaceChildren(...before);
        return { list, lines: lines.map(l => l.text) };`);
    check('bateria do celular com o Glucy: nome atual do app na lista e no aviso', /^Glucy \(celular\)17% · agora$/.test(glucy.list)
        && glucy.lines.join() === 'O celular com o Glucy está com 17% de bateria.', JSON.stringify(glucy));
    // Perde a comunicação no meio (o Nightscout para de responder, a internet continua): o botão diz
    // "Sem comunicação" com a luz vermelha, e a mensagem não fala de CORS. Volta sozinho
    await page.send('Network.enable');
    await page.send('Network.setBlockedURLs', { urls: [`${NS}/*`] });
    const lost = await page.eval(`
        window.dispatchEvent(new Event('online'));
        await until(() => $('conn-label').textContent === 'Sem comunicação', 15000);
        return { label: $('conn-label').textContent, led: $('conn-led').className, health: $('health-text').textContent, summary: $('check-summary').textContent };`);
    await page.send('Network.setBlockedURLs', { urls: [] });
    const back = await page.eval(`
        window.dispatchEvent(new Event('online'));
        await until(() => $('conn-label').textContent.startsWith('Conectado'), 15000);
        return $('conn-label').textContent;`);
    check('perde a comunicação no meio: "Sem comunicação" com a luz vermelha, sem falar de CORS; volta a "Conectado" sozinho',
        lost.label === 'Sem comunicação' && lost.led === 'led bad' && lost.health === 'Sem comunicação com o Nightscout'
        && /parou de responder/.test(lost.summary) && !/cors/i.test(lost.summary) && back.startsWith('Conectado'), JSON.stringify({ lost, back }));
    await fetch(`${NS}/__control?stale=1`);
    // Abrir o painel verifica de novo
    const stale = await page.eval(`
        $('conn-toggle').click();
        for (let i = 0; i < 50 && $('conn-led').className !== 'led bad'; i++) await wait(100);
        const r = { led: $('conn-led').className, label: $('conn-label').textContent, health: $('health-text').textContent,
            lines: [...$('check-summary').children].map(l => l.textContent) };
        document.body.click();
        $('nav-live').click();
        for (let i = 0; i < 50 && !/^Glicose às/.test($('bg-title').textContent); i++) await wait(100);
        const card = () => ({ title: $('bg-title').textContent, value: $('bg-value').textContent, ring: $('bg-ring').className,
            struck: getComputedStyle($('bg-value')).textDecorationLine,
            trend: $('bg-trend').textContent, arrow: $('bg-arrow').textContent, delta: $('bg-delta').textContent,
            age: $('bg-age').textContent, ageClass: $('bg-age').className, last: $('bg-last').checkVisibility() ? $('bg-last').textContent : null,
            advice: $('bg-advice').textContent, forecast: $('forecast-note').textContent,
            projection: Chart.getChart($('forecast-chart'))?.data.datasets.find(d => d.label === 'Projeção')?.data.length });
        r.old = card();
        await fetch('${NS}/__control?stale=90');
        $('conn-toggle').click();
        for (let i = 0; i < 50 && $('bg-title').textContent !== 'Sem leituras recentes'; i++) await wait(100);
        document.body.click();
        r.gone = card();
        await fetch('${NS}/__control?stale=1');
        return r;`);
    // Sem tocar na página e com os alarmes desligados, o Tempo real busca de novo sozinho: com a
    // leitura atrasada há mais de 10 min (sensor parado), confere a mais nova a cada 1 min
    await fetch(`${NS}/__control?stale=0`);
    const auto = await page.eval(`
        const t0 = Date.now();
        const age = () => ($('bg-age').textContent === 'Agora' ? 0 : Number(/Há (\\d+) min/.exec($('bg-age').textContent)?.[1] ?? 99));
        for (let i = 0; i < 90 && age() > 10; i++) await wait(1000);
        return { age: $('bg-age').textContent, led: $('conn-led').className, secs: Math.round((Date.now() - t0) / 1000), alarms: $('monitor-on').checked };`);
    check('Tempo real se atualiza sozinho, sem alarmes: sensor parado há muito, confere de novo em 1 min',
        !auto.alarms && /^(Agora|Há [0-9] min)$/.test(auto.age) && auto.secs <= 75 && auto.led !== 'led bad', JSON.stringify(auto));
    // Bolus que chega ao Nightscout entre duas leituras (o app do celular manda depois): a conferência
    // de 1 min acha o tratamento novo e busca tudo, sem esperar a próxima leitura
    const bolusCount = () => page.eval(`return Number(/(\\d+) bolus/.exec($('forecast-chart').getAttribute('aria-label'))?.[1] ?? -1);`);
    const bolusBefore = await bolusCount();
    await fetch(`${NS}/__control?lateBolus=1`);
    const lateBolus = await page.eval(`
        const t0 = Date.now();
        const count = () => Number(/(\\d+) bolus/.exec($('forecast-chart').getAttribute('aria-label'))?.[1] ?? -1);
        for (let i = 0; i < 80 && count() <= ${bolusBefore}; i++) await wait(1000);
        // computador (Chrome diz que não é móvel): conferência a cada 30 s; celular sem Wi-Fi: 1 min
        const fast = navigator.userAgentData?.mobile === false && !navigator.connection?.saveData;
        return { before: ${bolusBefore}, after: count(), secs: Math.round((Date.now() - t0) / 1000), fast };`);
    const probes = (await (await fetch(`${NS}/__log`)).json())
        .filter(r => r.path === '/api/v1/treatments.json' && !r.query.includes('eventType') && /count=1$/.test(r.query)).length;
    await fetch(`${NS}/__control?lateBolus=0`);
    check('Tempo real: bolus que chega entre duas leituras aparece logo (confere o tratamento mais novo a cada 30 s no computador e no Wi-Fi, 1 min nos dados móveis)',
        lateBolus.after === lateBolus.before + 1 && lateBolus.secs <= (lateBolus.fast ? 40 : 75) && probes > 0, JSON.stringify({ lateBolus, probes }));
    check('abrir o painel verifica de novo; sensor parado deixa a luz vermelha e diz o que houve', stale.led === 'led bad' && /problema/.test(stale.label)
        && /problema/.test(stale.health) && stale.lines.some(l => /^Nenhuma leitura nova há \d+ min\.$/.test(l)), JSON.stringify(stale));
    check('leitura antiga: card "Glicose às HH:MM" apagado e riscado, sem tendência nem projeção, selo vermelho; depois de 1 h o valor some',
        /^Glicose às \d\d:\d\d$/.test(stale.old.title) && /^\d+$/.test(stale.old.value) && stale.old.ring === 'sgv-ring sgv-ring--old' && stale.old.struck === 'line-through'
        && stale.old.trend === 'Tendência indisponível' && stale.old.arrow === '' && stale.old.delta === ''
        && /^Sem leitura há 4\d min$/.test(stale.old.age) && stale.old.ageClass === 'badge bad' && stale.old.last === null
        && /^Esta leitura é antiga/.test(stale.old.advice) && /^Sem projeção: a leitura mais nova é das \d\d:\d\d \(há \d+ min\)\.$/.test(stale.old.forecast) && stale.old.projection === 0
        && stale.gone.title === 'Sem leituras recentes' && stale.gone.value === '--' && /^Última: \d+ mg\/dL às \d\d:\d\d$/.test(stale.gone.last)
        && /^Sem leitura há 1 h 3\d min$/.test(stale.gone.age),
        JSON.stringify({ old: stale.old, gone: stale.gone }));
    const bell = await page.eval(`
        $('alarm-toggle').click(); await wait(100);
        const open = !$('alarm-panel').classList.contains('hidden');
        $('monitor-on').click(); await wait(1500);
        const on = $('alarm-toggle').className;
        $('monitor-own-limits').click(); await wait(100);
        const own = $('alarm-limits').textContent;
        $('monitor-own-limits').click(); await wait(100);
        $('monitor-on').click(); await wait(300);
        const off = $('alarm-toggle').className;
        document.body.click(); await wait(100);
        return { open, on, own, off, closed: $('alarm-panel').classList.contains('hidden') };`);
    check('sino abre o painel de alarmes e mostra quando estão ligados', bell.open && /alarm--on/.test(bell.on) && !/alarm--on/.test(bell.off) && bell.closed, JSON.stringify(bell));
    check('com limites próprios, o sino diz que tocam pelos seus limites', bell.own === 'Tocam abaixo de 70 e acima de 180 mg/dL (seus limites).', bell.own);

    // Unidades na aba Status
    const units = await page.eval(`
        $('nav-live').click(); await tabReady('nav-live');
        $('conn-units').value = 'mmol/L'; $('conn-units').dispatchEvent(new Event('change')); await wait(300);
        const r = [$('alarm-limits').textContent, $('profile-isf').textContent, $('avg-value').textContent];
        const y = Chart.getChart($('forecast-chart')).scales.y;
        const live = { bg: $('bg-value').textContent, mean: $('today-mean').textContent, delta: $('bg-delta').textContent, yMax: y.max };
        $('nav-report').click(); await wait(300);
        const cells = [...document.querySelectorAll('#heatmap .heat')];
        const heat = { cells: cells.length, overflow: cells.filter(c => c.scrollWidth > c.clientWidth).length };
        // textos de explicação do relatório com valores de glicose (madrugada, correções, eventos, sensor)
        const hints = [...document.querySelectorAll('#page-report .hint')].map(el => el.textContent).filter(t => /mg\\/dL|mmol\\/L/.test(t) && !/GMI/.test(t));
        $('conn-units').value = 'auto'; $('conn-units').dispatchEvent(new Event('change')); await wait(300);
        return { texts: r, heat, live, hints };`);
    check('mmol/L em todas as telas', units.texts.every(t => !/mg\/dL/.test(t)) && units.texts[2].includes(','), JSON.stringify(units.texts));
    check('tempo real em mmol/L: glicose, média, variação e escala do gráfico',
        /^\d+,\d$/.test(units.live.bg) && /^\d+,\d mmol\/L$/.test(units.live.mean) && /mmol\/L/.test(units.live.delta) && units.live.yMax <= 22.3, JSON.stringify(units.live));
    check('relatório em mmol/L: os textos de explicação (madrugada, correções, eventos, sensor) convertem os valores',
        units.hints.length >= 5 && units.hints.every(t => !/mg\/dL/.test(t)) && units.hints.some(t => /0,14 mmol\/L por minuto/.test(t)) && units.hints.some(t => /150|8,3 mmol/.test(t)),
        JSON.stringify(units.hints.map(t => t.slice(0, 80))));
    check('mapa de calor em mmol/L: os valores cabem nas células', units.heat.cells === 168 && units.heat.overflow === 0, JSON.stringify(units.heat));

    // Perfis de metas
    const prof = await page.eval(`
        const pick = async id => { $('targets-profile').value = id; $('targets-profile').dispatchEvent(new Event('change')); await wait(300); };
        await pick('pregnancyT1');
        const r = {
            legend: document.querySelector('[data-range-label="target"]').textContent,
            tirGoal: $('tir-goal').textContent,
            saved: Object.keys(localStorage).some(k => k.startsWith('glc.targets:') && localStorage.getItem(k) === 'pregnancyT1'),
            print: $('paper-targets').textContent,
            pregnancyTightRow: $('share-tight-row').classList.contains('hidden'),
            pregnancyRings: Chart.getChart($('ranges-donut')).data.datasets.length
        };
        await pick('olderVeryComplex');
        r.noTargetBadgeHidden = $('tir-badge').classList.contains('hidden');
        r.noTargetNote = $('tir-goal').textContent;
        await pick('pediatric');
        r.tight = $('findings-good').textContent + $('findings-attention').textContent;
        r.pedTight = { label: document.querySelector('[data-range-label="tight"]').textContent, share: $('share-tight').textContent, goals: $('ranges-note').textContent };
        await pick('adult');
        const donut = Chart.getChart($('ranges-donut')).data.datasets;
        const inner = donut[2]?.data || [];
        r.adultTight = {
            shown: !$('share-tight-row').classList.contains('hidden'), card: $('tir-goal').parentElement.parentElement.textContent, rings: donut.length,
            innerSum: inner.reduce((a, b) => a + b, 0), outerSum: donut[0].data.reduce((a, b) => a + b, 0),
            colored: donut[2]?.backgroundColor.filter(c => c !== 'transparent').length
        };
        r.events = $('events-rows').children.length;
        r.dayNight = $('day-night-rows').children.length;
        r.insufficient = $('findings-attention').textContent.includes('Dados insuficientes');
        r.firstWarning = $('findings-attention').firstElementChild?.textContent || '';
        r.tirTime = $('share-target').textContent;
        return r;`);
    check('perfil gestação: faixa-alvo 63–140, salvo para o Nightscout e no cabeçalho impresso', prof.legend.includes('63-140') && prof.saved && /Gestação com DM1/.test(prof.print), JSON.stringify({ legend: prof.legend, saved: prof.saved }));
    check('cartão de tempo no alvo mostra a faixa (limites inferior e superior) junto da meta', prof.tirGoal === 'Tempo em 63-140 mg/dL · meta: > 70% do dia', prof.tirGoal);
    check('perfil sem metas (idoso muito complexo): sem selo de meta', prof.noTargetBadgeHidden && prof.noTargetNote === 'Tempo em 70-180 mg/dL · sem meta definida para este perfil', prof.noTargetNote);
    check('perfil pediátrico: alvo estrito 70–144 com meta > 50%', /70-144/.test(prof.tight) && /> 50%/.test(prof.tight));
    check('alvo estrito (TITR) junto das faixas: linha recuada e anel de dentro na rosca, fora do cartão de tempo no alvo; some na gestação (igual à faixa-alvo)',
        prof.pregnancyTightRow && prof.pregnancyRings === 1
        && /^Alvo estrito \(70-144\)$/.test(prof.pedTight.label) && /% · /.test(prof.pedTight.share) && /alvo estrito \(70-144 mg\/dL\) > 50%/.test(prof.pedTight.goals)
        && prof.adultTight.shown && !/estrito/i.test(prof.adultTight.card) && prof.adultTight.rings === 3
        && Math.abs(prof.adultTight.innerSum - prof.adultTight.outerSum) < 0.01 && prof.adultTight.colored === 1,
        JSON.stringify({ ped: prof.pedTight, adult: prof.adultTight }));
    check('eventos do consenso e madrugada × dia', prof.events === 6 && prof.dayNight === 2);
    check('aviso de dados insuficientes aparece primeiro (7 dias < 14)', prof.insufficient && prof.firstWarning.startsWith('•Dados insuficientes'), prof.firstWarning.slice(0, 60));
    check('tempo por dia junto do percentual', /% · /.test(prof.tirTime), prof.tirTime);

    // Padrões e uso do loop (o simulador tem loop: basais temporárias e SMB, e status do loop a cada
    // 5 min pela API v3, menos de 1 h por dia)
    const v3Before = (await (await fetch(`${NS}/__log`)).json()).length;
    const pl = await page.eval(`
        const loopCard = $('loop-usage');
        const stats = [...loopCard.querySelectorAll('.custom-stat')].map(el => [el.querySelector('.custom-stat-label').textContent, el.querySelector('.custom-stat-value').textContent]);
        const items = [...document.querySelectorAll('#patterns-list .pattern')];
        const first = items[0]?.querySelector('.link-btn');
        let opened = null;
        if (first) {
            first.click(); await wait(600);
            opened = $('nav-daily').getAttribute('aria-selected') === 'true';
            $('nav-report').click(); await wait(300);
        }
        return {
            loopShown: !loopCard.classList.contains('hidden'), stats, name: $('loop-usage-name').textContent,
            patterns: items.map(el => el.querySelector('strong').textContent + ' ' + el.querySelector('.pattern__count').textContent),
            none: $('patterns-list').textContent, hint: $('patterns-hint').textContent, opened,
            nav: [...document.querySelectorAll('.report-nav__link')].map(b => b.textContent)
        };`);
    const v3 = (await (await fetch(`${NS}/__log`)).json()).filter(e => e.path === '/api/v3/devicestatus');
    // E2E_SHOTS=<pasta>: foto dos dois cartões, para conferir a olho
    const shots = Deno.env.get('E2E_SHOTS');
    if (shots) {
        for (const id of ['patterns', 'loop-usage', 'profile-settings']) {
            const box = await page.eval(`$('${id}').scrollIntoView({ block: 'start' }); await wait(200); const r = $('${id}').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };`);
            const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
            await Deno.writeFile(`${shots}/${id}.png`, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
        }
    }
    const active = parseFloat((pl.stats.find(([l]) => l === 'Loop ativo')?.[1] || '').replace(',', '.'));
    check('uso do loop: aparece com loop, % ativo pelo status da API v3 (só data e aparelho), paradas, basais temporárias e SMB por dia',
        pl.loopShown && active > 94 && active < 97.5 && pl.stats.some(([l, v]) => /^Paradas/.test(l) && Number(v) >= 6)
        && pl.stats.some(([l, v]) => l === 'Basais temporárias por dia' && parseFloat(v.replace(',', '.')) >= 1.8) && pl.stats.some(([l, v]) => l === 'Microbolus (SMB) por dia' && parseFloat(v.replace(',', '.')) >= 1.8)
        && v3.length > 0 && v3.every(e => e.query.includes('fields=created_at,date,device')) && pl.nav.includes('Loop'),
        JSON.stringify({ stats: pl.stats, v3: v3.length, since: v3Before }));
    const therapy = await page.eval(`return { screen: $('report-therapy').textContent, paper: $('paper-treatment').textContent, title: $('report-therapy').title, shown: !$('report-therapy').classList.contains('hidden') };`);
    check('cabeçalho do relatório: tipo de tratamento deduzido dos registros (o simulador tem basais temporárias e SMB: bomba com loop), na tela e no papel',
        therapy.shown && therapy.screen === 'Tratamento: bomba com loop.' && therapy.paper === therapy.screen && /Deduzido dos registros/.test(therapy.title), JSON.stringify(therapy));
    const ps = await page.eval(`
        const card = $('profile-settings');
        const segs = [...card.querySelectorAll('.profile-seg')];
        return {
            count: segs.length, nav: [...document.querySelectorAll('.report-nav__link')].map(b => b.textContent),
            heads: segs.map(s => s.querySelector('.profile-seg__head').textContent),
            changes: segs[0]?.querySelector('.profile-seg__changes')?.textContent ?? '',
            basal: [...(segs[0]?.querySelectorAll('.profile-table')[0]?.querySelectorAll('tbody tr') ?? [])].map(r => r.textContent),
            sens: segs[0]?.querySelectorAll('.profile-table')[1]?.querySelector('th:last-child')?.textContent ?? '',
            stats: [...(segs[0]?.querySelectorAll('.custom-stat') ?? [])].map(el => el.textContent),
            valid: segs[0]?.querySelector('.hint')?.textContent ?? '',
            notes: [...card.querySelectorAll(':scope > div > p.hint')].map(p => p.textContent),
            print: card.dataset.printSection
        };`);
    check('configurações do perfil: o perfil de cada parte do período (o mais recente primeiro), o que mudou, basal por horário com o total do dia, e no índice; o Diário e as Correções usam o perfil de cada data',
        ps.count === 2 && /^Padrão/.test(ps.heads[0]) && ps.changes === 'Mudou em relação ao perfil anterior: Sensibilidade: 1 U : 50 mg/dL → 1 U : 45 mg/dL.'
        && ps.basal.join('|') === '00:000,80|06:301,10|22:000,70' && ps.sens === 'Sensibilidade1 U : mg/dL'
        && ps.stats.some(s => /Basal programada23,\d U por dia/.test(s)) && /^Vale desde .+; salvo no Nightscout em /.test(ps.valid)
        && ps.notes.some(n => /usam o perfil que valia em cada data, entre os 2 acima/.test(n)) && ps.nav.includes('Perfil') && ps.print === 'profileSettings',
        JSON.stringify(ps));
    check('padrões: cartão com os padrões (ou nenhum) e o critério; o dia abre no Diário',
        (pl.patterns.length ? pl.patterns.every(p => /em \d+ de \d+ dias · \d+ eventos?/.test(p)) && pl.opened : /Nenhum padrão/.test(pl.none))
        && /abaixo de 70 mg\/dL/.test(pl.hint) && /precisa de 3 dias ou mais/.test(pl.hint) && pl.nav.includes('Padrões'),
        JSON.stringify({ patterns: pl.patterns, none: pl.none.slice(0, 80), opened: pl.opened }));

    // Qualidade do sensor (o simulador tem compressões noturnas e sensor lendo baixo no dia 1 e após o 7)
    const sq = await page.eval(`
        document.querySelector('#period-buttons [data-days="30"]').click();
        for (let i = 0; i < 100 && $('sum-days').textContent !== '30'; i++) await wait(100);
        await wait(500);
        const num = t => parseFloat(String(t).replace(/[^0-9.,+−-]/g, '').replace('−', '-').replace(',', '.'));
        return {
            compressions: num(document.querySelector('#compression-summary .custom-stat-value').textContent),
            compressionRows: document.querySelectorAll('#compression-episodes tbody tr').length,
            wearGone: !$('wear-days') && !document.querySelector('#sensor').textContent.includes('Por dia de uso'),
            meter: {
                current: /^Sensor atual: desde .+ \\(dia \\d+\\)$/.test(document.querySelector('#meter-summary .custom-section-title')?.textContent || ''),
                summary: [...document.querySelectorAll('#meter-summary > p')].map(p => p.textContent).find(t => /^Neste sensor|^Só 1 comparação|^Nenhuma ponta/.test(t)) || '',
                previous: [...document.querySelectorAll('#meter-summary .custom-section-title')].some(t => t.textContent === 'Sensores anteriores no período'),
                sensorRows: [...document.querySelectorAll('#meter-summary .custom-table-wrap')].at(-1)?.querySelectorAll('tbody tr').length ?? 0,
                mard: [...([...document.querySelectorAll('#meter-summary .custom-table-wrap')].at(-1)?.querySelectorAll('tbody td:last-child') ?? [])].map(td => td.textContent),
                hint: /O MARD aparece só com 10 ou mais/.test($('meter-summary').textContent)
            },
            insight: $('findings-attention').textContent.includes('compressão')
        };`);
    const weekly = await page.eval(`
        const rows = [...document.querySelectorAll('#weekly-rows tbody tr')].map(tr => [...tr.children].map(td => td.textContent));
        const all = [...document.querySelectorAll('#weekly-rows tfoot td')].map(td => td.textContent);
        return { visible: !$('weekly').classList.contains('hidden'), rows, all, avg: $('avg-value').textContent,
                 head: [...document.querySelectorAll('#weekly-rows thead th')].map(th => th.textContent) };`);
    const days = r => r[0].match(/(\d\d)\/(\d\d) a (\d\d)\/(\d\d)/);
    check('distribuição semanal (30 dias): semanas do calendário com início e fim, linha "Todas" igual à média do topo',
        weekly.visible && weekly.rows.length >= 5 && weekly.rows.every(days) && weekly.all[0] === 'Todas' && weekly.all[7] === weekly.avg
            && weekly.head[2].includes('< 70') && weekly.head[4].includes('> 180') && /parcial/.test(weekly.rows.at(-1)[0]),
        JSON.stringify({ n: weekly.rows.length, first: weekly.rows[0]?.[0], last: weekly.rows.at(-1)?.[0], media: [weekly.all[7], weekly.avg] }));
    check('compressões noturnas sinalizadas (sem remover dados)', sq.compressions > 0 && sq.compressionRows > 0 && sq.insight, JSON.stringify({ c: sq.compressions, rows: sq.compressionRows }));
    const merged = await page.eval(`
        return {
            hypoChart: !!Chart.getChart($('hypo-hours-chart')),
            hypoRows: document.querySelectorAll('#hypo-episodes tbody tr').length,
            oldCard: !!$('custom-report-hipoglicemias'),
            badge: document.body.textContent.includes('extra') && !!document.querySelector('.custom-report-badge')
        };`);
    check('hipoglicemias no cartão de eventos (sem cartão duplicado nem selo "extra")', merged.hypoChart && merged.hypoRows > 0 && !merged.oldCard && !merged.badge, JSON.stringify(merged));
    check('glicosímetro × sensor por sensor: o atual em destaque, os anteriores do período em linhas, MARD só com 10+ comparações; sem a tabela por dia de uso',
        sq.wearGone && sq.meter.current && sq.meter.summary && sq.meter.previous && sq.meter.sensorRows >= 2
            && sq.meter.mard.every(v => v === '—' || /^\d+,\d%$/.test(v)) && sq.meter.hint, JSON.stringify({ wearGone: sq.wearGone, ...sq.meter }));
    await page.eval(`document.querySelector('#period-buttons [data-days="7"]').click(); for (let i = 0; i < 100 && $('sum-days').textContent !== '7'; i++) await wait(100);`);

    // Insulina e carboidratos (o simulador tem totais conhecidos: basal 23,2, bolus 17,1 com 0,6 de SMB, 150 g)
    const ins = await page.eval(`
        await wait(300);
        const rows = [...document.querySelectorAll('#insulin-days tbody tr')].map(tr => ({ muted: tr.classList.contains('insulin-muted'), cells: [...tr.children].map(td => td.textContent) }));
        const full = rows.filter(r => !r.muted);
        return {
            visible: !$('insulin-body').classList.contains('hidden'),
            rows: rows.length,
            partial: rows.some(r => r.cells[0].includes('parcial')),
            full: full.map(r => r.cells.slice(1).join('|')),
            avg: [...document.querySelectorAll('#insulin-days tfoot td')].map(td => td.textContent).join('|'),
            total: document.querySelector('#insulin-summary .custom-stat-value')?.textContent,
            chart: !!Chart.getChart($('insulin-chart'))
        };`);
    const hourly = await page.eval(`
        const rows = [...document.querySelectorAll('#hourly-rows tbody tr')].map(tr => [...tr.children].map(td => Number(td.textContent.replace(/\\./g, '').replace(',', '.'))));
        const ordered = rows.every(r => r[1] === 0 || (r[3] <= r[4] && r[4] <= r[5] && r[5] <= r[6] && r[6] <= r[7]));
        return { weeklyHidden: $('weekly').classList.contains('hidden'), rows: rows.length, ordered,
                 total: rows.reduce((a, r) => a + r[1], 0), readings: Number($('sum-readings').textContent.replace(/\\./g, '')),
                 chart: Chart.getChart($('hourly-chart'))?.data.datasets.length };`);
    check('estatísticas por hora: candle e 24 linhas (mín ≤ Q25 ≤ mediana ≤ Q75 ≤ máx); semanal oculta em 7 dias',
        hourly.weeklyHidden && hourly.rows === 24 && hourly.ordered && hourly.total === hourly.readings && hourly.chart === 4, JSON.stringify(hourly));
    const expected = '23,2 U|17,1 U (0,6)|40,3 U|58%|150 g|3';
    check('insulina e carboidratos: totais por dia, média e dia parcial', ins.visible && ins.chart && ins.rows === 7 && ins.partial
        && ins.full.length === 6 && ins.full.every(r => r === expected) && ins.avg === `Média por dia|${expected},0` && ins.total === '40,3 U/dia',
        JSON.stringify({ rows: ins.rows, partial: ins.partial, first: ins.full[0], avg: ins.avg, total: ins.total }));

    // Carregamento: o aviso mostra quanto já foi baixado, subindo até o fim
    const prog = await page.eval(`
        const seen = [];
        const obs = new MutationObserver(() => seen.push($('report-loading-text').textContent + '|' + $('report-loading-progress').value));
        obs.observe($('report-loading-text'), { childList: true, characterData: true, subtree: true });
        $('period-reload').click();
        // o mesmo cartão do Diário: no alto da aba, com o relatório anterior apagado por baixo
        const during = { card: $('report-loading').checkVisibility(), title: $('report-loading-title').textContent,
            busy: $('page-report').getAttribute('aria-busy'), dim: getComputedStyle(document.querySelector('[data-print-section="summary"]')).opacity,
            bar: getComputedStyle($('period-bar')).opacity, sameCard: $('report-loading').className === $('daily-loading').className.replace(' hidden', '') + ($('report-loading').classList.contains('hidden') ? ' hidden' : '') };
        await wait(3000);
        obs.disconnect();
        return { seen, during, hidden: !$('report-loading').checkVisibility(), busyAfter: $('page-report').getAttribute('aria-busy') };`);
    const pcts = prog.seen.map(t => Number(t.split('|')[1]));
    check('carregamento: o cartão (o mesmo do Diário) mostra o percentual baixado, só subindo, e termina calculando; o relatório anterior fica apagado',
        prog.hidden && prog.busyAfter === 'false' && prog.during.card && /^Carregando o relatório de \d+ dias$/.test(prog.during.title) && prog.during.busy === 'true'
        && Number(prog.during.dim) < 0.5 && prog.during.bar === '1' && prog.during.sameCard && prog.seen.some(t => /^Baixando os dados do Nightscout: \d+%\|/.test(t)) && pcts.length >= 2 && pcts.every((v, i) => i === 0 || v >= pcts[i - 1])
        && /^Calculando o relatório…\|100$/.test(prog.seen[prog.seen.length - 1]), JSON.stringify(prog));

    // Cabeçalho impresso: faixas, curva da insulina ativa e o loop visto nos registros
    const head = await page.eval(`return { ranges: $('paper-ranges').textContent, therapy: $('paper-therapy').textContent };`);
    check('impressão: cabeçalho com as faixas, a curva da insulina ativa e o loop dos registros',
        /^Faixas \(mg\/dL\): Muito baixo <54 · Baixo 54-69 · No alvo 70-180 · Alto 181-250 · Muito alto >250\.$/i.test(head.ranges)
        && /^Insulina ativa calculada com a curva do Nightscout, DIA 5 h\. Loop: sistema não identificado pelo uploader \(\d+ basais temporárias e \d+ microbolus automáticos no período\)\.$/.test(head.therapy),
        JSON.stringify(head));

    // Perfis diários do período e dias em detalhe sugeridos, desenhados para o anexo da impressão
    const pdays = await page.eval(`
        $('print-open').click(); await wait(100);
        const rows = [...$('print-days-choices').querySelectorAll('label')].map(l => l.textContent);
        const checked = $('print-days-choices').querySelectorAll('input:checked').length;
        $('print-cancel').click();
        window.dispatchEvent(new Event('beforeprint')); await wait(300);
        const cards = [...document.querySelectorAll('#print-days .day-row')];
        const r = { rows, checked, cards: cards.length, grid: document.querySelectorAll('#report-grid .daily-cell').length,
            dayRows: document.querySelectorAll('#days-rows tr').length, hypoCells: document.querySelectorAll('#report-grid .daily-cell--hypo').length,
            sets: cards.map(c => [...c.querySelectorAll('canvas')].map(cv => (Chart.getChart(cv)?.data.datasets.length || 0) + ':' + (cv.width > 300)).join()),
            events: cards.map(c => c.querySelectorAll('tbody tr').length),
            head: [...document.querySelectorAll('#report-grid .daily-grid__head')].map(e => e.textContent).join(),
            heat: [...document.querySelectorAll('#heatmap .heatmap__day')].map(e => e.textContent).join(),
            mean: document.querySelector('#report-grid .daily-cell .daily-cell__mean')?.innerText.trim(),
            meanAria: document.querySelector('#report-grid .daily-cell:not(.daily-cell--empty)')?.getAttribute('aria-label'),
            subtitle: $('report-grid-subtitle').textContent, weekly: document.querySelector('[data-i18n="ui.weekly.semanas-do-calendario-segunda"]').textContent };
        window.dispatchEvent(new Event('afterprint'));
        return r;`);
    check('relatório: perfis diários com um quadro por dia; impressão anexa os dias sugeridos com gráficos, resumo e registros',
        pdays.grid === pdays.dayRows && pdays.grid >= 7 && pdays.rows.length >= 1 && pdays.rows.length <= 4 && pdays.checked === pdays.rows.length
        && pdays.cards === pdays.rows.length && pdays.sets.every(x => /^\d+:true$/.test(x) && parseInt(x, 10) >= 5) && pdays.events.every(n => n > 0)
        && pdays.rows.every(t => /^[a-zçá-]+-?\w*, \d\d\/\d\d\/\d{4} · /.test(t)), JSON.stringify(pdays));

    check('perfis diários: média do dia embaixo do % no alvo, na cor da faixa, também no texto para leitor de tela',
        /^média \d+$/.test(pdays.mean || '') && /média \d+ mg\/dL/.test(pdays.meanAria || '') && /a média \(mg\/dL\)/.test(pdays.subtitle),
        JSON.stringify({ mean: pdays.mean, aria: pdays.meanAria, subtitle: pdays.subtitle.slice(0, 160) }));
    check('semana pelo idioma (pt-BR, domingo): grade dos perfis diários, mapa de calor e textos de domingo a sábado',
        pdays.head === 'dom,seg,ter,qua,qui,sex,sáb' && pdays.heat === pdays.head && /de domingo a sábado/.test(pdays.subtitle) && /\(de domingo a sábado\)/.test(pdays.weekly),
        JSON.stringify({ head: pdays.head, heat: pdays.heat, subtitle: pdays.subtitle.slice(0, 60), weekly: pdays.weekly.slice(0, 50) }));
    // Impressão: gráficos desenhados no tamanho do papel já no beforeprint. O Firefox imprime uma cópia
    // feita logo depois dele, ainda com o layout da tela, e não redesenha: aqui o beforeprint roda na
    // largura da tela e só depois a página passa para a largura útil do A4 (194 mm ≈ 733 px) e para a
    // mídia de impressão. Cada canvas tem de ter a proporção da caixa no papel e 3× os pixels.
    await page.eval(`window.dispatchEvent(new Event('beforeprint')); await wait(500);`);
    await page.viewport(733, 900);
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    const paper = await page.eval(`await wait(300);
        return Object.values(Chart.instances).filter(c => c.canvas.isConnected && c.canvas.getBoundingClientRect().width > 0).map(c => {
            const r = c.canvas.getBoundingClientRect();
            return { id: c.canvas.id || c.canvas.closest('[id]')?.id, cssW: Math.round(r.width), cssH: Math.round(r.height),
                squash: Math.round(Math.abs((c.canvas.width / c.canvas.height) / (r.width / r.height) - 1) * 100) / 100, ratio: Math.round(c.canvas.width / r.width * 10) / 10 }; });`);
    await page.eval(`window.dispatchEvent(new Event('afterprint'));`);
    await page.send('Emulation.setEmulatedMedia', { media: '' });
    await page.viewport(1280, 900);
    const agp = paper.find(c => c.id === 'agp-chart');
    const bad = paper.filter(c => c.squash > 0.03 || c.ratio < 2.5);
    check('impressão: gráficos no tamanho do papel desde o beforeprint (Firefox), sem distorção e nítidos; AGP legível',
        paper.length >= 8 && agp?.cssH >= 200 && !bad.length, JSON.stringify(bad.length ? bad : { charts: paper.length, agp }));
    // Relatório principal em 3 páginas; depois os relatórios extras e, por último, a folha de anotações
    const layout = await page.eval(`
        // ordem no documento (a folha de anotações só aparece na impressão)
        return { extrasBeforeNotes: Boolean($('extra-reports').compareDocumentPosition($('paper-notes')) & Node.DOCUMENT_POSITION_FOLLOWING) };`);
    const pdf = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    const pages = (atob(pdf.data).match(/\/Type\s*\/Page[^s]/g) || []).length;
    if (Deno.env.get('E2E_PDF')) Deno.writeFileSync(Deno.env.get('E2E_PDF'), Uint8Array.from(atob(pdf.data), c => c.charCodeAt(0)));
    check('impressão: até 13 páginas A4 (relatório, extras, anotações e o anexo com até 4 dias em detalhe), anotações antes do anexo', pages > 0 && pages <= 13 && layout.extrasBeforeNotes, `${pages} páginas`);

    // Opções de impressão: nome do paciente e seções escolhidas, lembrados neste navegador
    const popt = await page.eval(`
        window.print = () => { window.__printed = (window.__printed || 0) + 1; };
        $('print-open').click(); await wait(100);
        const keys = () => [...$('print-sections').querySelectorAll('input')].map(b => b.value);
        const listed = keys();
        $('print-patient').value = '  Maria da Silva  ';
        for (const k of ['sensor', 'insulin', 'events', 'hourly', 'tir']) $('print-sections').querySelector('input[value="' + k + '"]').checked = false;
        $('print-go').click(); await wait(200);
        return { open: $('print-options').open, listed, printed: window.__printed, saved: JSON.parse(localStorage.getItem('glc.print')) };`);
    check('impressão: janela lista as seções do relatório (semanal só com 30+ dias) e imprime ao confirmar',
        !popt.open && popt.printed === 1 && popt.listed.length === 23 && !popt.listed.includes('weekly') && popt.listed.includes('patterns') && popt.listed.includes('loopUsage') && popt.listed.includes('profileSettings') && popt.listed.includes('notes')
        && popt.saved.name === 'Maria da Silva' && popt.saved.exclude.join() === 'tir,hourly,insulin,events,sensor', JSON.stringify(popt));
    // tema escuro na tela: o papel tem de sair claro mesmo assim
    await page.eval(`if (!document.body.dataset.theme === 'light') return; $('theme-toggle').click();`);
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    await page.eval(`window.dispatchEvent(new Event('beforeprint')); await wait(500);`);
    const printed = await page.eval(`
        const d = id => getComputedStyle($(id)).display;
        const agpCard = $('agp-chart').closest('[data-print-section]');
        return { sensor: d('sensor'), insulin: d('insulin'), notes: d('paper-notes'), patient: $('paper-patient').textContent, patientShown: d('paper-patient') !== 'none',
            agpFull: Math.abs(agpCard.getBoundingClientRect().width - agpCard.parentElement.getBoundingClientRect().width) < 2, title: document.title,
            heatBg: getComputedStyle(document.querySelector('#heatmap .heat:not(.heat--none)')).backgroundColor,
            paper: getComputedStyle(document.body).backgroundColor };`);
    const pdfShort = await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
    const pagesShort = (atob(pdfShort.data).match(/\/Type\s*\/Page[^s]/g) || []).length;
    await page.eval(`window.dispatchEvent(new Event('afterprint'));`);
    await page.send('Emulation.setEmulatedMedia', { media: '' });
    const screen = await page.eval(`return { sensor: getComputedStyle($('sensor')).display, title: document.title };`);
    check('impressão: seções desmarcadas saem só do papel, AGP ocupa a linha sozinho e o nome vai no cabeçalho',
        printed.sensor === 'none' && printed.insulin === 'none' && printed.notes !== 'none' && printed.patient === 'Paciente: Maria da Silva' && printed.patientShown
        && printed.agpFull && /Maria da Silva/.test(printed.title) && screen.sensor !== 'none' && !/Maria/.test(screen.title) && pagesShort < pages
        && printed.heatBg !== 'rgba(0, 0, 0, 0)' && printed.paper === 'rgb(255, 255, 255)',
        JSON.stringify({ ...printed, screen, pagesShort, pages }));
    // Relatório na ordem do AGP: resumo, faixas e curva de 24 h, dados e análise, comparação, padrões
    // por horário, dia a dia, insulina, ajuste (refeições, madrugada, correções, locais), eventos, sensor e anotações
    const order = await page.eval(`return [...$('page-report').querySelectorAll('[data-print-section]')].map(el => el.dataset.printSection);`);
    check('relatório: cards na ordem do AGP (padrões por horário juntos, depois o dia a dia, eventos logo antes do sensor)',
        order.join() === 'summary,tir,agp,details,insights,patterns,dataCheck,compare,hourlyTir,heatmap,hourly,daily,profiles,weekly,insulin,profileSettings,loopUsage,meals,overnight,corrections,siteRotation,events,sensor,notes', order.join());

    // Relatórios de ajuste: comparação com o período anterior (buscado depois do relatório), resposta às
    // refeições, madrugada, correções e rodízio; só descrevem (nenhum texto sugere dose)
    // a comparação só busca o outro período quando o cartão aparece na tela
    const adjust = await page.eval(`$('compare').scrollIntoView(); for (let i = 0; i < 80 && !$('compare-body').querySelector('tbody tr'); i++) await wait(100);
        const rows = id => [...$(id).querySelectorAll('tbody tr')].map(tr => tr.firstElementChild.textContent);
        return { status: $('compare-status').textContent, subtitle: $('compare-subtitle').textContent, compare: rows('compare-body'),
            trends: [...$('compare-body').querySelectorAll('tbody td:last-child')].map(td => td.textContent),
            meals: rows('meals-body'), mealsChart: Boolean(Chart.getChart($('meals-chart'))),
            overnight: $('overnight-body').textContent, overnightChart: Boolean(Chart.getChart($('overnight-chart'))),
            corrections: $('corrections-body').textContent, sites: $('site-rotation-body').textContent,
            data: [...$('data-check-body').querySelectorAll('tbody tr')].map(tr => [tr.children[0].textContent, tr.children[2].textContent]),
            mealsNeeds: $('meals-needs').textContent, sitesNeeds: $('site-rotation-needs').textContent,
            sitesOut: $('site-rotation').classList.contains('is-insufficient'), mealsOut: $('meals').classList.contains('is-insufficient'),
            nav: [...document.querySelectorAll('#report-nav .report-nav__link')].map(l => l.textContent) };`);
    check('relatório: registros do período, comparação e os cartões de refeições, madrugada, correções e locais, cada um dizendo de que depende',
        /^Métricas que melhoraram: \d+ · que pioraram: \d+\.$/.test(adjust.status) && /comparado com/.test(adjust.subtitle)
        && adjust.compare.includes('Tempo no alvo') && adjust.compare.includes('Insulina por dia') && adjust.trends.every(v => ['melhorou', 'piorou', 'igual', 'mudou'].includes(v))
        && adjust.meals.includes('Café da manhã (05–09h)') && adjust.meals.includes('Almoço (11–15h)') && adjust.mealsChart
        && /Noites usadas/.test(adjust.overnight) && /Subida da manhã\d+ de \d+/.test(adjust.overnight) && /Ver cada madrugada e o motivo/.test(adjust.overnight) && adjust.overnightChart
        && /Fora: \d+ com comida perto/.test(adjust.corrections) && /Nenhuma dose com o local registrado/.test(adjust.sites)
        && JSON.stringify(adjust.data) === JSON.stringify([['Leituras do sensor', 'suficiente'], ['Carboidratos', 'suficiente'], ['Bolus', 'suficiente'], ['Basal', 'suficiente'],
            ['Glicemia de dedo', 'suficiente'], ['Trocas de sensor', 'suficiente'], ['Locais de aplicação', 'ausente']])
        && /^Usa: carboidratos e bolus registrados · \d+ refeições com leituras em volta \(mínimo 5\) · ✓ dados suficientes$/.test(adjust.mealsNeeds)
        && /✕ falta registro/.test(adjust.sitesNeeds) && adjust.sitesOut && !adjust.mealsOut
        && ['Registros', 'Comparação', 'Refeições', 'Madrugada', 'Correções', 'Locais'].every(n => adjust.nav.includes(n))
        && !/aumente|reduza|diminua a dose/i.test(adjust.overnight + adjust.corrections), JSON.stringify(adjust).slice(0, 1500));

    // Relatório extra com posição própria: "Controle por Período do Dia" logo depois do dia a dia
    const extraPlace = await page.eval(`const card = $('custom-report-periodos-do-dia');
        return { prev: card?.previousElementSibling?.dataset.printSection, chart: !!Chart.getChart(card?.querySelector('canvas')) };`);
    check('relatório: "Controle por Período do Dia" logo depois de "Tempo nas faixas, dia a dia"',
        extraPlace.prev === 'daily' && extraPlace.chart, JSON.stringify(extraPlace));

    // Relatório no computador: índice das seções fixo abaixo das abas, que leva à seção e marca onde
    // se está; tabelas longas recolhidas na tela (abertas no papel); hipoglicemias por horário baixo;
    // quantos dias vão no anexo ao lado de "Imprimir"
    const reportUx = await page.eval(`$('nav-report').click(); await wait(500);
        const links = [...document.querySelectorAll('#report-nav .report-nav__link')].filter(l => !l.hidden);
        const heat = links.find(l => l.textContent === 'Mapa de calor');
        heat.click(); await wait(1500);
        const nav = $('report-nav').getBoundingClientRect(), tabs = document.querySelector('.tabs').getBoundingClientRect();
        const section = document.querySelector('[data-print-section="heatmap"]').getBoundingClientRect();
        const toggles = [...document.querySelectorAll('#page-report details.table-toggle')];
        const r = { links: links.length, navTop: Math.round(nav.top), tabsBottom: Math.round(tabs.bottom),
            gap: Math.round(section.top - nav.bottom), current: document.querySelector('#report-nav [aria-current="true"]')?.textContent,
            toggles: toggles.length, closed: toggles.filter(d => !d.open).length, hourlyShown: $('hourly-rows').checkVisibility(),
            hypoH: Math.round($('hypo-hours-chart').parentElement.getBoundingClientRect().height), annex: $('print-annex').textContent };
        window.dispatchEvent(new Event('beforeprint')); r.openPrint = toggles.filter(d => d.open).length;
        window.dispatchEvent(new Event('afterprint')); r.closedAfter = toggles.filter(d => !d.open).length;
        scrollTo(0, 0); await wait(300);
        return r;`);
    check('relatório: índice das seções fixo abaixo das abas leva à seção e marca a atual; tabelas longas recolhidas (abertas no papel); hipoglicemias por horário baixo; anexo ao lado de "Imprimir"',
        reportUx.links >= 10 && Math.abs(reportUx.navTop - reportUx.tabsBottom) <= 1 && reportUx.gap >= 0 && reportUx.gap <= 30 && reportUx.current === 'Mapa de calor'
        && reportUx.toggles === 4 && reportUx.closed === 4 && !reportUx.hourlyShown && reportUx.openPrint === 4 && reportUx.closedAfter === 4
        && reportUx.hypoH <= 160 && /^Anexo da impressão: (\d+ dias?|nenhum dia)/.test(reportUx.annex), JSON.stringify(reportUx));

    // Diário: os dias do período (7 por padrão), mais recentes primeiro, com a média do período; cada
    // dia com um gráfico (glicose, marcas, insulina e carboidratos ativos, basal embaixo), os números e
    // os registros; só os dias perto da tela são desenhados, e todos antes de imprimir
    const daily = await page.eval(`
        $('nav-daily').click(); await tabReady('nav-daily');
        const rows = () => [...document.querySelectorAll('#daily-days .day-row')];
        const chartOf = row => Chart.getChart(row.querySelector('canvas'));
        const first = rows()[0];
        const glu = chartOf(first);
        const r = { shown: $('page-daily').checkVisibility() && !$('page-report').checkVisibility(),
            rows: rows().length, title: first.querySelector('.day-row__head').textContent,
            subtitle: $('daily-period-subtitle').textContent, period: $('daily-period').textContent,
            sets: glu?.data.datasets.map(d => d.label), readings: glu?.data.datasets[0].data.length,
            stacked: glu ? Math.round(glu.scales.yBasal.top) >= Math.round(glu.scales.y.bottom) : false,
            stats: first.querySelector('.day-row__stats').textContent, events: first.querySelectorAll('tbody tr').length,
            drawnBefore: rows().filter(row => chartOf(row)).length };
        // no computador, os números recolhidos ficam perto da altura do gráfico; o detalhe abre no botão
        const aside = first.querySelector('.day-row__stats');
        const vis = sel => Boolean(aside.querySelector(sel)?.checkVisibility());
        r.compact = { chartH: Math.round(first.querySelector('.chart--dayfull').getBoundingClientRect().height),
            statsH: Math.round(aside.getBoundingClientRect().height), cv: vis('.day-row__glucose-more'),
            summary: aside.querySelector('.day-row__summary').checkVisibility() ? aside.querySelector('.day-row__summary').textContent : null,
            detail: vis('.day-row__more') };
        aside.querySelector('.day-row__toggle').click();
        r.compact.opened = { detail: vis('.day-row__more'), summary: vis('.day-row__summary') };
        aside.querySelector('.day-row__toggle').click();
        window.dispatchEvent(new Event('beforeprint')); await wait(300);
        r.drawnPrint = rows().filter(row => chartOf(row)).length;
        window.dispatchEvent(new Event('afterprint'));
        // trocar de período: cartão de progresso no alto e os dias antigos apagados até chegarem os novos,
        // que já aparecem desenhados (sem cartões vazios piscando)
        let swapped = null;
        const mo = new MutationObserver(() => { const row = rows()[0]; swapped ??= { rows: rows().length, drawn: !!(row && chartOf(row)) }; });
        mo.observe($('daily-days'), { childList: true });
        document.querySelector('#daily-period-buttons [data-days="14"]').click();
        r.loading = { card: $('daily-loading').checkVisibility(), title: $('daily-loading-title').textContent,
            dim: Number(getComputedStyle($('daily-body')).opacity) < 0.5, busy: $('page-daily').getAttribute('aria-busy') };
        await wait(2500);
        mo.disconnect();
        r.swapped = swapped;
        r.loaded = { card: $('daily-loading').checkVisibility(), dim: Number(getComputedStyle($('daily-body')).opacity) < 0.5 };
        r.rows14 = rows().length;
        // voltar à aba sem mudança não refaz os cartões
        const before = rows()[0];
        $('nav-report').click(); await wait(500); $('nav-daily').click(); await wait(500);
        r.kept = rows()[0] === before && !!chartOf(before);
        $('daily-order').value = 'oldest'; $('daily-order').dispatchEvent(new Event('change')); await wait(300);
        r.oldestFirst = rows()[0].dataset.day < rows()[1].dataset.day;
        $('daily-order').value = 'newest'; $('daily-order').dispatchEvent(new Event('change')); await wait(300);
        r.newestFirst = rows()[0].dataset.day > rows()[1].dataset.day;
        for (const v of ['iob', 'basal']) { const b = document.querySelector('#daily-layers input[value="' + v + '"]'); b.click(); }
        await wait(300);
        r.layersOff = chartOf(rows()[0]).data.datasets.map(d => d.label);
        r.savedLayers = JSON.parse(localStorage.getItem('glc.dailyLayers'));
        for (const v of ['iob', 'basal']) document.querySelector('#daily-layers input[value="' + v + '"]').click();
        await wait(300);
        r.layersOn = chartOf(rows()[0]).data.datasets.map(d => d.label);
        return r;`);
    check('diário: 7 dias, mais recentes primeiro, com a média do período; o dia com glicose, marcas, insulina e carboidratos ativos, basal embaixo, números e registros',
        daily.shown && daily.rows === 7 && /\(hoje, até agora\)/.test(daily.title) && /\(7 dias\)/.test(daily.subtitle)
        && /No alvo\d+%/.test(daily.period) && /Total[\d,]+ U/.test(daily.period) && /Carboidratos\d+ g/.test(daily.period)
        && ['Glicose', 'Insulina ativa', 'Bolus', 'Carboidratos', 'Basal entregue', 'Basal programada'].every(l => daily.sets.includes(l))
        && daily.readings > 150 && daily.stacked
        && /No alvo\d+%/.test(daily.stats) && /Bolus[\d,]+ U · \d+%/.test(daily.stats) && /Basal programada[\d,]+ U/.test(daily.stats) && daily.events > 0,
        JSON.stringify(daily));
    check('diário no computador: números do dia da altura do gráfico (glicose inteira e resumo da insulina e da alimentação); o detalhe abre em "Mais números do dia"',
        daily.compact.statsH <= daily.compact.chartH + 40 && daily.compact.cv && !daily.compact.detail
        && /^Insulina [\d,]+ U \(bolus \d+%, basal \d+%\) · Carboidratos \d+ g$/.test(daily.compact.summary)
        && daily.compact.opened.detail && !daily.compact.opened.summary, JSON.stringify(daily.compact));
    check('diário: só os dias perto da tela são desenhados, e todos antes de imprimir; trocar de período mostra o progresso e os dias novos chegam já desenhados; voltar à aba não redesenha; ordem e camadas (salvas) mudam a lista e o gráfico',
        daily.drawnBefore >= 1 && daily.drawnBefore < 7 && daily.drawnPrint === 7 && daily.rows14 === 14
        && daily.loading.card && daily.loading.title === 'Carregando o Diário de 14 dias' && daily.loading.dim && daily.loading.busy === 'true'
        && daily.swapped?.rows === 14 && daily.swapped.drawn && !daily.loaded.card && !daily.loaded.dim && daily.kept && daily.oldestFirst && daily.newestFirst
        && !daily.layersOff.some(l => /Insulina ativa|Basal/.test(l)) && daily.savedLayers.length === 5 && daily.layersOn.join() === daily.sets.join(),
        JSON.stringify({ drawnBefore: daily.drawnBefore, drawnPrint: daily.drawnPrint, rows14: daily.rows14, loading: daily.loading, swapped: daily.swapped, loaded: daily.loaded, kept: daily.kept, layersOff: daily.layersOff, layersOn: daily.layersOn }));
    // A data na tabela do relatório abre o Diário no período do relatório, rolado até aquele dia
    const opened = await page.eval(`
        $('nav-report').click(); await wait(1500);
        const link = document.querySelectorAll('#days-rows .link-btn')[2];
        const wanted = link.textContent;
        link.click(); await tabReady('nav-daily');
        const rows = [...document.querySelectorAll('#daily-days .day-row')];
        const target = rows.find(row => row.querySelector('h3').textContent.endsWith(wanted));
        return { wanted, tab: $('nav-daily').getAttribute('aria-selected'), rows: rows.length, reportDays: document.querySelectorAll('#days-rows tr').length,
            top: target ? Math.round(target.getBoundingClientRect().top) : null, view: innerHeight, scrolled: Math.round(scrollY), drawn: target ? !!Chart.getChart(target.querySelector('canvas')) : false };`);
    check('diário: a data na tabela do relatório abre o Diário no período do relatório, rolado até aquele dia (na tela)',
        opened.tab === 'true' && opened.rows === opened.reportDays && opened.top !== null && opened.top >= 0 && opened.top < opened.view - 200 && opened.scrolled > 0 && opened.drawn, JSON.stringify(opened));
    // "Incluir na impressão do relatório": o dia aparece no diálogo como marcado; desmarcar lá tira a marca
    const mark = await page.eval(`
        const row = document.querySelectorAll('#daily-days .day-row')[1];
        const btn = row.querySelector('.day-row__mark');
        btn.click();
        const r = { pressed: btn.getAttribute('aria-pressed'), key: row.dataset.day };
        $('nav-report').click(); await wait(500);
        $('print-open').click(); await wait(100);
        const label = [...$('print-days-choices').querySelectorAll('label')].find(l => l.querySelector('input').value === r.key);
        r.text = label?.textContent; r.checked = label?.querySelector('input').checked;
        if (label) label.querySelector('input').checked = false;
        window.print = () => {}; $('print-go').click(); await wait(100);
        r.after = JSON.parse(localStorage.getItem('glc.printDays'));
        $('nav-daily').click(); await wait(800);
        r.pressedAfter = document.getElementById('day-' + r.key)?.querySelector('.day-row__mark').getAttribute('aria-pressed');
        localStorage.removeItem('glc.printDays');
        localStorage.removeItem('glc.dailyLayers');
        return r;`);
    check('diário: "Incluir na impressão do relatório" põe o dia no anexo; desmarcar no diálogo tira a marca',
        mark.pressed === 'true' && /marcado no Diário/.test(mark.text || '') && mark.checked && !mark.after.marked.includes(mark.key)
        && mark.pressedAfter === 'false', JSON.stringify(mark));

    // Diário no papel: cada dia em um cartão baixo (até quatro por página), números ao lado do gráfico,
    // sem a barra de período, as camadas e os registros
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    const dprint = await page.eval(`
        window.dispatchEvent(new Event('beforeprint')); await wait(600);
        const row = document.querySelectorAll('#daily-days .day-row')[0];
        const r = row.getBoundingClientRect(), c = row.querySelector('canvas').getBoundingClientRect(), a = row.querySelector('.day-row__stats').getBoundingClientRect();
        const shown = el => getComputedStyle(el).display !== 'none';
        return { h: Math.round(r.height), side: a.left >= c.right - 1, chartW: Math.round(c.width), chartH: Math.round(c.height),
            bar: shown($('daily-period-bar')), events: shown(row.querySelector('.day-row__events')), head: shown(document.querySelector('#page-daily .report-print-head')),
            drawn: [...document.querySelectorAll('#daily-days .day-row canvas')].every(cv => Chart.getChart(cv)) };`);
    await page.send('Emulation.setEmulatedMedia', { media: '' });
    await page.eval(`window.dispatchEvent(new Event('afterprint')); await wait(300);`);
    check('diário no papel: um cartão baixo por dia (números ao lado do gráfico), todos desenhados, sem barra de período nem registros',
        dprint.h < 380 && dprint.side && dprint.chartW > 350 && dprint.chartH >= 150 && !dprint.bar && !dprint.events && dprint.head && dprint.drawn, JSON.stringify(dprint));

    await page.goto(SITE);
    await sleep(2500);
    const remembered = await page.eval(`${CONNECT(NS)}
        $('print-open').click(); await wait(100);
        const box = k => $('print-sections').querySelector('input[value="' + k + '"]').checked;
        const r = { name: $('print-patient').value, sensor: box('sensor'), agp: box('agp') };
        $('print-none').click(); $('print-go').click(); await wait(100);
        r.error = $('print-error').textContent; r.stillOpen = $('print-options').open;
        $('print-cancel').click(); localStorage.removeItem('glc.print');
        return r;`);
    check('impressão: escolhas lembradas ao recarregar; sem nenhuma seção não imprime',
        remembered.name === 'Maria da Silva' && !remembered.sensor && remembered.agp && remembered.stillOpen && /pelo menos uma/.test(remembered.error), JSON.stringify(remembered));

    // Conexão salva: as abas continuam mandando
    await page.eval(`${CONNECT(NS, true)}`);
    await page.goto(SITE);
    await sleep(2500);
    const saved = await page.eval(`
        $('nav-live').click(); await wait(800);
        const vis = id => getComputedStyle($(id)).display !== 'none';
        return { report: vis('page-report'), status: vis('page-live'), token: !!localStorage.getItem('glc.token') };`);
    check('conexão salva: aba Status não mostra o relatório', !saved.report && saved.status, JSON.stringify(saved));

    // Alarmes ligados continuam ligados ao recarregar (interruptor, texto e sino iguais); desligados, também
    const alarmState = `
        for (let i = 0; i < 50 && !document.body.classList.contains('app-ready'); i++) await wait(100);
        await wait(1500);
        return { checked: $('monitor-on').checked, text: $('monitor-state-text').textContent, bell: /alarm--on/.test($('alarm-toggle').className) };`;
    await page.eval(`$('alarm-toggle').click(); $('monitor-on').click(); await wait(500); document.body.click();`);
    await page.send('Page.reload');
    await sleep(500);
    const reloadedOn = await page.eval(alarmState);
    await page.eval(`$('alarm-toggle').click(); $('monitor-on').click(); await wait(300); document.body.click();`);
    await page.send('Page.reload');
    await sleep(500);
    const reloadedOff = await page.eval(alarmState);
    check('alarmes: ao recarregar, voltam como estavam, com interruptor, texto e sino de acordo',
        reloadedOn.checked && reloadedOn.bell && /^Ligados/.test(reloadedOn.text)
        && !reloadedOff.checked && !reloadedOff.bell && reloadedOff.text === 'Desligados', JSON.stringify({ reloadedOn, reloadedOff }));

    // Insulina ativa: a curva escolhida no Tempo real muda o número e a fonte, e fica ao recarregar
    const iobState = `
        for (let i = 0; i < 50 && !document.body.classList.contains('app-ready'); i++) await wait(100);
        $('nav-live').click(); await tabReady('nav-live');
        return { iob: $('iob').textContent, source: $('iob-source').textContent, open: $('iob-curve').checkVisibility(),
            picked: document.querySelector('input[name="iob-curve"]:checked')?.value, cob: $('cob').textContent, cobSource: $('cob-source').textContent };`;
    const iobBefore = await page.eval(iobState);
    await page.eval(`$('iob-curve-toggle').click(); await wait(200); document.querySelector('input[name="iob-curve"][value="ultra"]').click(); await wait(500);`);
    const iobUltra = await page.eval(`return { iob: $('iob').textContent, source: $('iob-source').textContent, open: $('iob-curve').checkVisibility(), expanded: $('iob-curve-toggle').getAttribute('aria-expanded'), note: $('iob-curve-note').textContent,
        cob: $('cob').textContent, cobSource: $('cob-source').textContent };`);
    await page.send('Page.reload');
    await sleep(500);
    const iobReloaded = await page.eval(iobState);
    // Pico da ação: só nas curvas exponenciais, muda IOB e o gráfico, fica ao recarregar; o padrão apaga a escolha
    const peak = await page.eval(`
        $('iob-curve-toggle').click(); await wait(200);
        const input = $('iob-peak');
        const r = { shown: $('iob-peak-field').checkVisibility(), initial: input.value };
        input.value = '90'; input.dispatchEvent(new Event('change')); await wait(800);
        r.source = $('iob-source').textContent; r.iob = $('iob').textContent; r.stillOpen = $('iob-curve').checkVisibility();
        r.note = $('live-insulin-chart').getAttribute('aria-label');
        r.bands = Chart.getChart($('live-insulin-chart'))?.config.plugins.some(p => p.id === 'actionBands');
        r.glucoseBands = Chart.getChart($('forecast-chart'))?.config.plugins.some(p => p.id === 'glucoseActionMarks');
        // o período de atenção: a linha acima do gráfico, e o começo escolhido pela pessoa
        const line = () => ($('attention-line').checkVisibility() ? $('attention-text').textContent : null);
        const start = $('attention-start');
        r.attention = line(); r.start = start.value;
        start.value = '80'; start.dispatchEvent(new Event('change')); await wait(800);
        r.attentionLater = line(); r.iobLater = $('iob').textContent;
        return r;`);
    await page.send('Page.reload');
    await sleep(500);
    const peakReloaded = await page.eval(`${iobState.replace(/return [\s\S]*$/, '')}
        const r = { source: $('iob-source').textContent, value: $('iob-peak').value, start: $('attention-start').value };
        $('iob-curve-toggle').click(); await wait(200);
        $('attention-start').value = '45'; $('attention-start').dispatchEvent(new Event('change')); await wait(300);
        $('iob-peak').value = '75'; $('iob-peak').dispatchEvent(new Event('change')); await wait(800);
        r.back = $('iob-source').textContent; r.saved = Object.keys(localStorage).filter(k => k.startsWith('glc.peak:') || k.startsWith('glc.attention:')).length;
        $('iob-curve-toggle').click(); await wait(200);
        return r;`);
    check('pico da ação: campo nas curvas rápidas (padrão 75 min na Fiasp), muda a IOB, fase forte no gráfico da insulina, e na glicose a faixa e a linha "Fique atento", com o começo ajustável (que não muda a IOB); fica ao recarregar; voltar ao padrão apaga',
        peak.shown && peak.initial === '75' && peak.source === 'Fiasp/Lyumjev · pico 90 min · DIA 5 h' && peak.iob !== iobReloaded.iob && peak.stillOpen
        && peak.bands && peak.glucoseBands
        // às 15:00 com pico 90, só o bolus de 1 U das 14:00: de 45 min (já começou) ou 80 min depois até o fim da ação forte (170 min)
        && peak.start === '45' && peak.attention === 'Fique atento até 16:50' && peak.attentionLater === 'Fique atento das 15:20 às 16:50' && peak.iobLater === peak.iob && /Ação forte (agora|prevista|terminou)/.test(peak.note) && /pico (às|foi às) \d\d:\d\d/.test(peak.note)
        && peakReloaded.source === peak.source && peakReloaded.value === '90' && peakReloaded.start === '80' && peakReloaded.back === iobUltra.source && peakReloaded.saved === 0,
        JSON.stringify({ peak, peakReloaded }));
    await page.eval(`$('iob-curve-toggle').click(); await wait(200); document.querySelector('input[name="iob-curve"][value="nightscout"]').click(); await wait(500);`);
    const iobBack = await page.eval(`return { iob: $('iob').textContent, source: $('iob-source').textContent, cob: $('cob').textContent, cobSource: $('cob-source').textContent };`);
    check('IOB e COB: escolher Fiasp/Lyumjev fecha o painel, recalcula os dois e mostra a fonte, fica ao recarregar e volta ao Nightscout',
        iobBefore.iob === '1,25 U' && iobBefore.source === 'calculada pelo Nightscout' && !iobBefore.open && iobBefore.picked === 'nightscout'
        && !iobUltra.open && iobUltra.expanded === 'false' && /^Fiasp\/Lyumjev · DIA 5 h$/.test(iobUltra.source) && iobUltra.iob !== '1,25 U' && /: 5 h\./.test(iobUltra.note)
        && iobReloaded.picked === 'ultra' && iobReloaded.source === iobUltra.source && !iobReloaded.open
        && iobBack.iob === '1,25 U' && iobBack.source === 'calculada pelo Nightscout'
        && iobBefore.cob === '12 g' && iobBefore.cobSource === 'calculados pelo Nightscout'
        && /^\d+ g$/.test(iobUltra.cob) && iobUltra.cobSource === 'pelo tempo · 20 g/h (padrão)'
        && iobReloaded.cobSource === iobUltra.cobSource && iobBack.cob === '12 g' && iobBack.cobSource === 'calculados pelo Nightscout', JSON.stringify({ iobBefore, iobUltra, iobReloaded, iobBack }));
    // Abrir e fechar a escolha não deixa o card mais alto: o gráfico da glicose, ao lado, cresce junto
    // com a linha e precisa voltar (antes o canvas ficava com a altura maior e segurava o card)
    const cardHeight = await page.eval(`
        const card = $('iob-curve').closest('.card'), chart = Chart.getChart($('forecast-chart'));
        const height = () => Math.round(card.getBoundingClientRect().height);
        const before = height();
        $('iob-curve-toggle').click(); await wait(300); chart.resize(); await wait(300);
        const open = height();
        $('iob-curve-toggle').click(); await wait(300); chart.resize(); await wait(300);
        const closed = height();
        $('cob-mode-toggle').click(); await wait(300);
        document.querySelector('input[name="cob-mode"]:checked').click(); await wait(300); chart.resize(); await wait(300);
        return { before, open, closed, samePick: height(), cobOpen: $('cob-mode').checkVisibility() };`);
    check('IOB e COB: o card volta à altura original ao fechar a escolha (pelo botão ou clicando na opção já marcada)',
        cardHeight.open > cardHeight.before && cardHeight.closed === cardHeight.before && cardHeight.samePick === cardHeight.before && !cardHeight.cobOpen,
        JSON.stringify(cardHeight));

    // Gráfico das últimas 3 horas: eixo pelo tempo (3 h de leituras + projeção), escala que segue a
    // glicose (o mock fica entre ~140 e ~190, então não é mais 40–350) e marcas de bolus/carboidratos
    const live = await page.eval(`$('nav-live').click(); await wait(1500);
        const chart = Chart.getChart($('forecast-chart'));
        const x = chart.scales.x, y = chart.scales.y;
        const readings = chart.data.datasets[0].data;
        return { spanMin: Math.round((readings[readings.length - 1].x - readings[0].x) / 60000), xType: x.type,
            yMin: y.min, yMax: y.max, sets: chart.data.datasets.map(d => d.label),
            label: $('forecast-chart').getAttribute('aria-label') };`);
    check('gráfico ao vivo: 3 h pelo tempo, escala que segue a glicose, bolus e carboidratos marcados',
        live.xType === 'linear' && live.spanMin >= 175 && live.spanMin <= 180 && live.yMin >= 40 && live.yMax <= 260 && live.yMax >= 200 && live.yMin % 20 === 0
        && live.sets.join() === 'Leituras,Faixa da estimativa,Faixa da estimativa,Projeção,Estimativa de 30 min atrás,Bolus,Carboidratos' && /bolus e \d+ registros de carboidratos/.test(live.label), JSON.stringify(live));

    // Insulina dos bolus: num gráfico só, embaixo da glicose e no mesmo eixo de tempo, a ativa (U, eixo
    // à esquerda) e a ação (U/h, eixo à direita), cada eixo na cor da sua curva; os dois gráficos
    // alinhados dos dois lados; com o mouse no gráfico, a legenda mostra a hora e os dois valores
    const insulin = await page.eval(`const canvas = $('live-insulin-chart');
        const ins = Chart.getChart(canvas), glu = Chart.getChart($('forecast-chart'));
        const [iob, act] = ins.data.datasets;
        const r = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + (ins.chartArea.left + ins.chartArea.right) / 2, clientY: r.top + 30, bubbles: true }));
        await wait(300);
        const legendText = () => document.querySelector('.insulin-legend')?.textContent.replace(/\\s+/g, ' ').trim();
        const reading = legendText();
        canvas.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        await wait(100);
        return { reading, floating: ins.options.plugins.tooltip.enabled, shown: $('insulin-panel').checkVisibility(), labels: ins.data.datasets.map(d => d.label), axes: [iob.yAxisID, act.yAxisID],
            sides: [ins.scales.y.position, ins.scales.y2.position], mins: [ins.scales.y.min, ins.scales.y2.min],
            tickColors: [ins.options.scales.y.ticks.color === iob.borderColor, ins.options.scales.y2.ticks.color === act.borderColor, iob.borderColor !== act.borderColor],
            sameX: ins.scales.x.min === glu.scales.x.min && ins.scales.x.max === glu.scales.x.max,
            alignedLeft: ins.chartArea.left === glu.chartArea.left, alignedRight: ins.chartArea.right === glu.chartArea.right,
            filled: iob.fill === 'origin' && !act.fill, differ: iob.data.some((p, j) => p.y !== act.data[j].y),
            noToggle: !document.querySelector('#insulin-panel [data-view]'), title: $('insulin-title').textContent, legend: legendText() };`);
    check('insulina dos bolus: ativa (U, à esquerda) e ação (U/h, à direita) num gráfico só, alinhado com o da glicose; com o mouse, a legenda mostra a hora e os dois valores (sem caixa por cima do gráfico)',
        insulin.shown && insulin.labels.join() === 'Insulina ativa,Ação da insulina' && insulin.axes.join() === 'y,y2' && insulin.sides.join() === 'left,right'
        && insulin.mins.every(m => m === 0) && insulin.tickColors.every(Boolean) && insulin.sameX && insulin.alignedLeft && insulin.alignedRight
        && insulin.filled && insulin.differ && insulin.noToggle && insulin.title === 'Insulina dos bolus'
        && insulin.legend === 'Ativa (U, à esquerda) Ação (U/h, à direita)'
        && insulin.floating === false && /^\d\d:\d\d( \(previsto\))? Ativa \d+,\d{2} U Ação \d+,\d{2} U\/h$/.test(insulin.reading),
        JSON.stringify(insulin));

    // A leitura da insulina fica fora do gráfico (na legenda, acima dele) e é a do ponto sob o mouse,
    // nas duas metades: o gráfico é baixo demais para uma caixa por cima dele
    const insulinTip = await page.eval(`const canvas = $('live-insulin-chart');
        const ins = Chart.getChart(canvas), r = canvas.getBoundingClientRect(), a = ins.chartArea;
        const out = [];
        for (const f of [0.25, 0.75]) {
            canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + a.left + (a.right - a.left) * f, clientY: r.top + 30, bubbles: true }));
            await wait(300);
            const point = ins.tooltip.dataPoints?.[0];
            const legend = document.querySelector('.insulin-legend').getBoundingClientRect();
            out.push({ f, time: $('insulin-read-time').textContent, want: point ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: '${TZ}' }).format(point.raw.x) : null,
                above: legend.bottom <= r.top + a.top, iob: $('insulin-read-iob').textContent });
        }
        canvas.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        return out;`);
    check('insulina dos bolus: a leitura fica acima do gráfico, sem cobri-lo, e é a do ponto sob o mouse',
        insulinTip.length === 2 && insulinTip.every(t => t.above && t.want && t.time.startsWith(t.want) && /^Ativa \d+,\d{2} U$/.test(t.iob)), JSON.stringify(insulinTip));

    // Computador: glicose e gráfico lado a lado; o tempo de uso fica na lista principal
    const sideBySide = await page.eval(`const now = $('bg-ring').closest('.card').getBoundingClientRect(), chart = $('forecast-chart').closest('.card').getBoundingClientRect();
        // altura natural de cada card: o do gráfico (glicose + insulina, que é só auxiliar) não pode
        // esticar a linha além do card da glicose
        const cards = [$('bg-ring').closest('.card'), $('forecast-chart').closest('.card')];
        cards.forEach(c => { c.style.alignSelf = 'start'; });
        await wait(200);
        const [nowH, chartH] = cards.map(c => Math.round(c.getBoundingClientRect().height));
        // com o card do loop embaixo da glicose, a coluna da esquerda é a soma dos dois
        const loop = $('loop-card'), leftH = nowH + (loop.checkVisibility() ? Math.round(loop.getBoundingClientRect().height) + 20 : 0);
        const loopLeft = !loop.checkVisibility() || Math.abs(loop.getBoundingClientRect().left - now.left) < 2;
        cards.forEach(c => { c.style.alignSelf = ''; });
        await wait(200);
        const glu = Chart.getChart($('forecast-chart'));
        return { sameRow: Math.abs(now.top - chart.top) < 2, chartRight: chart.left > now.right, ageInNow: $('bg-ring').closest('.card').contains($('age-sensor')),
            nowH, leftH, loopLeft, chartH, insulinH: Math.round($('live-insulin-chart').getBoundingClientRect().height),
            bolusLine: glu.config.plugins.some(p => p.id === 'bolusLines'), bolusHalo: glu.data.datasets.find(d => d.label === 'Bolus').borderWidth >= 2 };`);
    check('computador: glicose e gráfico lado a lado, sensor no card da glicose e o do loop embaixo dela; o gráfico não estica a linha, e o bolus tem linha até o eixo',
        sideBySide.sameRow && sideBySide.chartRight && sideBySide.ageInNow && sideBySide.loopLeft && sideBySide.chartH <= sideBySide.leftH && sideBySide.insulinH <= 70
        && sideBySide.bolusLine && sideBySide.bolusHalo, JSON.stringify(sideBySide));

    // Período do gráfico: 12 h com o histórico já buscado (nenhuma busca nova), salvo no navegador
    const periodBefore = (await (await fetch(`${NS}/__log`)).json()).length;
    const period = await page.eval(`$('live-hours').querySelector('[data-hours="12"]').click(); await wait(500);
        const readings = Chart.getChart($('forecast-chart')).data.datasets[0].data;
        return { title: $('forecast-title').textContent, spanMin: Math.round((readings[readings.length - 1].x - readings[0].x) / 60000),
            pressed: [...$('live-hours').querySelectorAll('button')].map(b => b.getAttribute('aria-pressed')).join(), saved: localStorage.getItem('glc.liveHours') };`);
    const periodReqs = (await (await fetch(`${NS}/__log`)).json()).slice(periodBefore).filter(e => e.path.includes('entries')).length;
    const day = await page.eval(`$('live-hours').querySelector('[data-hours="24"]').click();
        for (let i = 0; i < 40; i++) { const d = Chart.getChart($('forecast-chart')).data.datasets[0].data; if (d.length && d[d.length - 1].x - d[0].x > 23 * 3600000) break; await wait(200); }
        const readings = Chart.getChart($('forecast-chart')).data.datasets[0].data;
        return { title: $('forecast-title').textContent, spanMin: Math.round((readings[readings.length - 1].x - readings[0].x) / 60000),
            pressed: [...$('live-hours').querySelectorAll('button')].map(b => b.getAttribute('aria-pressed')).join(), saved: localStorage.getItem('glc.liveHours'),
            insulin: Boolean(Chart.getChart($('live-insulin-chart'))) };`);
    const dayReqs = (await (await fetch(`${NS}/__log`)).json()).slice(periodBefore).filter(e => e.path.includes('entries')).length;
    check('gráfico ao vivo: 24 h busca o histórico que falta (só então), com o gráfico da insulina',
        day.title === 'Últimas 24 horas' && day.spanMin >= 1380 && day.spanMin <= 1440 && day.pressed === 'false,false,false,true'
        && day.saved === '24' && day.insulin && dayReqs > 0, JSON.stringify({ ...day, dayReqs }));
    await page.eval(`$('live-hours').querySelector('[data-hours="3"]').click(); await wait(300);`);
    check('gráfico ao vivo: 12 h pelo histórico já buscado, botão marcado e escolha salva',
        period.title === 'Últimas 12 horas' && period.spanMin >= 700 && period.spanMin <= 720 && period.pressed === 'false,false,true,false'
        && period.saved === '12' && periodReqs === 0, JSON.stringify({ ...period, periodReqs }));

    // Aviso da tela bloqueada nos alarmes: só no celular e no tablet (o Chrome sem tela aqui é de computador)
    const lockedHint = await page.eval(`return $('alarm-locked-hint').classList.contains('hidden');`);
    check('alarmes: aviso da tela bloqueada escondido no computador', lockedHint === true, String(lockedHint));

    // Tela desbloqueada depois de 40 min: até a nova busca chegar, "Atualizando…" (sem o aviso vermelho)
    const resume = await page.eval(`const realNow = Date.now; const shift = 40 * 60000; Date.now = () => realNow() + shift;
        const slow = window.fetch; window.fetch = (...a) => new Promise(r => setTimeout(r, 1500)).then(() => slow(...a));
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
        const during = { age: $('bg-age').textContent, cls: $('bg-age').className, advice: $('bg-advice').textContent };
        for (let i = 0; i < 50 && $('bg-age').textContent === during.age; i++) await wait(200);
        const after = { age: $('bg-age').textContent, cls: $('bg-age').className };
        Date.now = realNow; window.fetch = slow; delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange')); await wait(1500);
        return { during, after, back: $('bg-age').className };`);
    check('tela desbloqueada: "Atualizando…" até a busca chegar; depois, o estado de verdade',
        resume.during.age === 'Atualizando…' && resume.during.cls === 'badge' && resume.during.advice === ''
        && /^Sem leitura há/.test(resume.after.age) && resume.after.cls === 'badge bad' && resume.back === 'badge', JSON.stringify(resume));

    // Hoje: tempo no alvo e média desde 00:00 (histórico do dia + leituras recentes)
    const today = await page.eval(`return { inRange: $('today-in-range').textContent, mean: $('today-mean').textContent, tone: $('today-in-range').className };`);
    check('hoje: tempo no alvo e média do dia no lugar da contagem de registros',
        /^\d{1,3}%$/.test(today.inRange) && /^\d+ mg\/dL$/.test(today.mean) && /tone-(ok|warn|bad)/.test(today.tone), JSON.stringify(today));

    // Tempo de uso: sensor pela troca registrada (o mock não tem o plugin sage), cânula pelo plugin,
    // bateria da bomba some sem informação; o loop aparece porque o mock manda dados de loop
    const ages = await page.eval(`$('nav-live').click(); await wait(1500);
        return { sensor: $('age-sensor').textContent, sensorTitle: $('age-sensor').title, cannula: $('age-cannula').textContent,
            cannulaShown: $('age-cannula-row').checkVisibility(), batteryShown: $('age-pump-battery-row').checkVisibility(),
            loopShown: $('loop-row').checkVisibility() && $('loop-reason-row').checkVisibility(),
            card: $('loop-card').checkVisibility(), cardTitle: $('loop-card-title').textContent,
            sensorInNow: $('bg-ring').closest('.card').contains($('age-sensor')) && $('age-sensor').checkVisibility() };`);
    check('tempo de uso: sensor pela troca registrada, cânula pelo Nightscout, bateria sem informação some; loop aparece com dados',
        /^\d+ dias?( e \d+ horas?)?$|^\d+ horas?$/.test(ages.sensor) && /troca registrada/.test(ages.sensorTitle) && ages.cannula === '2 dias e 2 horas' && ages.cannulaShown
        && !ages.batteryShown && ages.loopShown && ages.card && ages.cardTitle === 'Loop e bomba' && ages.sensorInNow, JSON.stringify(ages));

    // Atualização enxuta: abrir o painel de conexão roda o diagnóstico de novo. Permissões e tamanho
    // do banco (3 h) e status (10 min) não se repetem; dos tratamentos, só as últimas 2 h vão fresco
    // (o trecho antigo, já fechado, vem do cache)
    const slimBefore = (await (await fetch(`${NS}/__log`)).json()).length;
    await page.eval(`$('conn-toggle').click(); await wait(1500); document.body.click(); await wait(200);`);
    const slimLog = (await (await fetch(`${NS}/__log`)).json()).slice(slimBefore);
    const slim = {
        auth: slimLog.filter(e => e.path.includes('verifyauth')).length,
        dbsize: slimLog.filter(e => e.path.includes('dbsize')).length,
        status: slimLog.filter(e => e.path === '/api/v1/status.json').length,
        entries: slimLog.filter(e => e.path.includes('entries/sgv')).length,
        treatments: slimLog.filter(e => e.path.includes('treatments') && !e.query.includes('eventType')).map(e => decodeURIComponent(e.query))
    };
    check('tempo real: a cada atualização, sem permissões, tamanho do banco e status; tratamentos só das últimas 2 h',
        slim.auth === 0 && slim.dbsize === 0 && slim.status === 0 && slim.entries >= 1
        && slim.treatments.length === 1 && !slim.treatments[0].includes('$lt'), JSON.stringify(slim));

    // Sem loop: as linhas do loop e da basal temporária somem, e a projeção é a estimativa do app
    await fetch(`${NS}/__control?noLoop=1`);
    const noLoop = await page.eval(`$('conn-toggle').click(); await wait(1500); document.body.click(); await wait(200);
        return { loop: $('loop-row').checkVisibility(), reason: $('loop-reason-row').checkVisibility(), temp: $('temp-basal-row').checkVisibility(),
            card: $('loop-card').checkVisibility(), sensor: $('age-sensor').checkVisibility(), note: $('forecast-note').textContent };`);
    // Sem loop: a estimativa pelas curvas parecidas, com o histórico de 30 dias buscado em segundo plano
    const analog = await page.eval(`for (let i = 0; i < 150 && !/curvas parecidas/.test($('forecast-note').textContent); i++) await wait(100);
        await wait(300);
        const chart = Chart.getChart($('forecast-chart'));
        return { note: $('forecast-note').textContent, detail: $('forecast-detail').textContent,
            low: $('forecast-low').classList.contains('hidden') ? null : $('forecast-low').textContent,
            band: chart.data.datasets.filter(d => /Faixa/.test(d.label)).map(d => d.data.length), projection: chart.data.datasets.find(d => d.label === 'Projeção')?.data.length };`);
    const lowCount = Number(analog.detail.match(/Chance de baixa: em (\d+) dos 40 momentos parecidos, a glicose ficou abaixo de 70 mg\/dL nos 30 min seguintes; a partir de 8,/)?.[1] ?? NaN);
    // (a busca dos 30 dias pode ter começado antes, ao abrir o Tempo real: conta o registro inteiro)
    const analogLog = (await (await fetch(`${NS}/__log`)).json()).filter(e => e.path.includes('entries/sgv') && e.query.includes('find[date][$gte]'));
    const analogOldest = Math.min(...analogLog.map(e => Number(new URLSearchParams(e.query).get('find[date][$gte]'))));
    await fetch(`${NS}/__control?noLoop=0`);
    await page.eval(`$('conn-toggle').click(); await wait(1500); document.body.click(); await wait(200);`);
    check('tempo real sem loop: o card do loop some, o sensor fica no card da glicose e a projeção é a do app',
        !noLoop.loop && !noLoop.reason && !noLoop.temp && !noLoop.card && noLoop.sensor && !/AAPS|OpenAPS/.test(noLoop.note) && /em \d+ min/.test(noLoop.note), JSON.stringify(noLoop));

    check('tempo real sem loop: estimativa pelas curvas parecidas (30 dias buscados à parte), com a faixa dos momentos parecidos, a chance de baixa e a de 30 min atrás em "Como ler o gráfico", sem IOB/COB',
        /^Estimativa pelas curvas parecidas — em 90 min: \d+ mg\/dL \(faixa \d+–\d+\)$/.test(analog.note)
        && /^A estimativa é o que a glicose fez depois dos 40 momentos dos últimos (29|30|31) dias mais parecidos com agora/.test(analog.detail)
        && /Faixa: em 90 min, 8 em cada 10 desses momentos ficaram de \d+ abaixo a \d+ acima da estimativa/.test(analog.detail)
        && /Há 30 min, a estimativa para agora era \d+ mg\/dL/.test(analog.detail) && !/IOB|COB|Os carboidratos/.test(analog.detail)
        && Number.isFinite(lowCount) && /O alarme de glicose baixa continua sendo pela leitura/.test(analog.detail)
        && (lowCount >= 8 ? new RegExp(`^Chance de baixa: em ${lowCount} dos 40 momentos parecidos com agora`).test(analog.low) : analog.low === null)
        && analog.band.every(n => n > 10) && analog.projection > 10 && Date.now() - analogOldest > 29.5 * 86400000,
        JSON.stringify({ ...analog, requests: analogLog.length, days: (Date.now() - analogOldest) / 86400000 }));

    // Sem loop e sem histórico para as curvas parecidas (2 dias de leituras): estimativa pelo hábito
    await fetch(`${NS}/__control?noLoop=1&history=2`);
    await page.goto(SITE);
    // (lembrando a conexão, como estava: os testes seguintes abrem a página já conectada)
    const habit = await page.eval(`${CONNECT(NS, true)} $('nav-live').click();
        for (let i = 0; i < 100 && !/Há 30 min/.test($('forecast-detail').textContent); i++) await wait(100);
        await wait(1500);
        const chart = Chart.getChart($('forecast-chart'));
        return { note: $('forecast-note').textContent, detail: $('forecast-detail').textContent, detailShown: !$('forecast-detail').classList.contains('hidden'), noteH: $('forecast-note').getBoundingClientRect().height, band: chart.data.datasets.filter(d => /Faixa/.test(d.label)).map(d => d.data.length),
            projection: chart.data.datasets.find(d => d.label === 'Projeção')?.data.length };`);
    // Página aberta com o sensor já parado: o eixo dos dois gráficos segue o horário atual, com o vazio
    // desde a última leitura; parado há mais tempo que as 3 h do gráfico, só o eixo e as marcas
    const silent = [];
    for (const minutes of [90, 240]) {
        await fetch(`${NS}/__control?stale=${minutes}`);
        await page.goto(SITE);
        silent.push(await page.eval(`${CONNECT(NS, true)} $('nav-live').click();
            const chart = () => Chart.getChart($('forecast-chart'));
            for (let i = 0; i < 100 && !(/^Sem projeção/.test($('forecast-note').textContent) && chart()); i++) await wait(100);
            await wait(500);
            const min = ms => Math.round((ms - Date.now()) / 60000);
            const data = chart().data.datasets.find(d => d.id === 'readings').data.filter(p => p.y !== null);
            return { from: min(chart().scales.x.min), to: min(chart().scales.x.max), last: data.length ? min(data[data.length - 1].x) : null,
                insulin: min(Chart.getChart($('live-insulin-chart')).scales.x.max) };`));
    }
    await fetch(`${NS}/__control?stale=0`);
    check('sensor parado: o gráfico vai até o horário atual e mostra o vazio, mesmo sem nenhuma leitura no período',
        silent.every(a => Math.abs(a.from + 180) <= 1 && Math.abs(a.to - 30) <= 1 && a.insulin === a.to)
        && silent[0].last <= -90 && silent[0].last >= -97 && silent[1].last === null, JSON.stringify(silent));
    await fetch(`${NS}/__control?noLoop=0&history=0`);
    await page.goto(SITE);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(1500);`);
    check('tempo real sem histórico para as curvas parecidas: estimativa pelo hábito, numa linha só com a faixa, e a de 30 min atrás em "Como ler o gráfico"',
        /^Estimativa pelo hábito — em 90 min: \d+ mg\/dL \(faixa \d+–\d+\)$/.test(habit.note) && habit.noteH < 30
        && habit.detailShown && /^Ainda sem histórico para as curvas parecidas, a estimativa (segue o que a glicose costuma fazer neste horário|puxa a glicose para a mediana)/.test(habit.detail)
        && !/IOB/.test(habit.detail) && /Há 30 min, a estimativa para agora era \d+ mg\/dL/.test(habit.detail)
        && habit.band.every(n => n > 10) && habit.projection > 10, JSON.stringify(habit));

    // Leituras guardadas neste navegador (conexão lembrada): ao abrir de novo, busca só as últimas 12 h
    // (sem loop, que é quando a página monta as curvas parecidas)
    await fetch(`${NS}/__control?noLoop=1`);
    const savedHistory = await page.eval(`$('conn-toggle').click(); await wait(1500); document.body.click(); $('nav-live').click();
        const read = () => new Promise(res => { const r = indexedDB.open('glc.history'); r.onerror = () => res(null);
            r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('readings')) { db.close(); res(null); return; }
                const g = db.transaction('readings').objectStore('readings').get('${NS}'); g.onsuccess = () => { db.close(); res(g.result ? { n: g.result.times.length, days: (g.result.to - g.result.from) / 86400000 } : null); }; g.onerror = () => { db.close(); res(null); }; }; });
        let h = null; for (let i = 0; i < 100 && !(h = await read()); i++) await wait(100);
        return h;`);
    const reopenBefore = (await (await fetch(`${NS}/__log`)).json()).length;
    await page.goto(SITE);
    const reopen = await page.eval(`for (let i = 0; i < 50 && !document.body.classList.contains('conn-remembered'); i++) await wait(100);
        $('nav-live').click();
        for (let i = 0; i < 150 && !/curvas parecidas/.test($('forecast-note').textContent); i++) await wait(100);
        return { note: $('forecast-note').textContent, detail: $('forecast-detail').textContent.match(/dos últimos \\d+ dias/)?.[0] };`);
    await fetch(`${NS}/__control?noLoop=0`);
    const reopenLog = (await (await fetch(`${NS}/__log`)).json()).slice(reopenBefore).filter(e => e.path.includes('entries/sgv') && e.query.includes('find[date][$gte]'));
    const reopenOldest = Math.min(...reopenLog.map(e => Number(new URLSearchParams(e.query).get('find[date][$gte]'))));
    check('tempo real: as leituras dos 30 dias ficam guardadas com a conexão lembrada; ao abrir de novo, só as últimas 12 h (e o dia, como sempre) são buscadas, e as curvas parecidas usam os 30 dias',
        savedHistory?.n > 5000 && savedHistory.days === 30 && reopenLog.length >= 1 && reopenLog.length <= 3
        && (Date.now() - reopenOldest) < 25 * 3600000 && /^Estimativa pelas curvas parecidas/.test(reopen.note) && /dos últimos (29|30|31) dias/.test(reopen.detail ?? ''),
        JSON.stringify({ savedHistory, reopen, requests: reopenLog.map(e => e.query.slice(0, 80)), hours: (Date.now() - reopenOldest) / 3600000 }));

    // Foto da última tela: com a conexão lembrada e o Nightscout lento, a página abre já com os dados da
    // última vez, marcados como antigos, e troca pelos de agora quando a busca chega
    await fetch(`${NS}/__control?slow=1.5`);
    await page.goto(SITE);
    const snap = await page.eval(`let i = 0; for (; i < 30 && !document.body.classList.contains('live-snapshot'); i++) await wait(50);
        const shown = { snapshot: document.body.classList.contains('live-snapshot'), title: $('bg-title').textContent, value: $('bg-value').textContent,
            age: $('bg-age').textContent, ring: $('bg-ring').className, loopAlert: !$('loop-alert').classList.contains('hidden'), diag: $('check-summary').textContent,
            projection: Chart.getChart($('forecast-chart'))?.data.datasets.find(d => d.id === 'projection')?.data.length ?? null,
            pulse: getComputedStyle(document.querySelector('#page-live .card')).animationName, ms: i * 50 };
        for (let k = 0; k < 200 && document.body.classList.contains('live-snapshot'); k++) await wait(100);
        return { shown, after: { snapshot: document.body.classList.contains('live-snapshot'), title: $('bg-title').textContent, age: $('bg-age').textContent } };`);
    await fetch(`${NS}/__control?slow=0`);
    check('tempo real: abre com a foto da última tela (antiga, "Atualizando…", sem projeção, alarme do loop nem diagnóstico) e troca pelos dados de agora',
        snap.shown.snapshot && /^Glicose às \d\d:\d\d$/.test(snap.shown.title) && /^\d+$/.test(snap.shown.value) && snap.shown.age === 'Atualizando…'
        && /sgv-ring--old/.test(snap.shown.ring) && !snap.shown.loopAlert && !snap.shown.diag && !snap.shown.projection && snap.shown.pulse === 'none'
        && !snap.after.snapshot && snap.after.title === 'Glicose agora' && snap.after.age !== 'Atualizando…', JSON.stringify(snap));

    // Careportal: insulina negativa não grava; dose grande pede confirmação (aqui, recusada)
    const postsBefore = (await (await fetch(`${NS}/__log`)).json()).filter(e => e.method === 'POST').length;
    // (com o papel careportal: com o token só de leitura, o formulário fica desativado)
    const care = await page.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-careportal').click(); await wait(800);
        let asked = null;
        const realConfirm = window.confirm;
        window.confirm = msg => { asked = msg; return false; };
        $('treat-insulin').value = '-3'; $('treat-submit').click(); await wait(300);
        const negative = $('treat-feedback').textContent;
        // vírgula decimal, como no teclado do celular: 35,5 U é lido como dose grande
        $('treat-insulin').value = '35,5'; $('treat-submit').click(); await wait(300);
        $('treat-insulin').value = '';
        window.confirm = realConfirm;
        $('nav-live').click(); await wait(300);
        return { negative, asked };`);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(300);`);
    const postsAfter = (await (await fetch(`${NS}/__log`)).json()).filter(e => e.method === 'POST').length;
    check('careportal: insulina negativa não grava; 35 U pede confirmação e, recusada, não grava',
        /maior que zero/.test(care.negative) && /35,5 U/.test(care.asked || '') && postsAfter === postsBefore, JSON.stringify({ ...care, posts: postsAfter - postsBefore }));

    // Careportal e permissões do token: só leitura avisa e não deixa apagar; com o papel careportal
    // grava (e avisa que não apaga) e não fica salvo no navegador; o API secret não tem aviso
    const carePermissions = `$('nav-careportal').click();
        for (let i = 0; i < 30 && $('recent-treatments').textContent.includes('Carregando'); i++) await wait(100);
        const buttons = [...document.querySelectorAll('#recent-treatments button')];
        const fields = [...document.querySelectorAll('#treat-form input, #treat-form button, #meal-to-treatment')];
        return { notice: $('treat-permission').checkVisibility() ? $('treat-permission').textContent : '', buttons: buttons.length, disabled: buttons.filter(b => b.disabled).length,
            formOff: fields.filter(f => f.disabled).length, fields: fields.length };`;
    const readOnly = await page.eval(carePermissions.replace('return {', "return { offline: $('welcome').checkVisibility(), form: $('treat-card').checkVisibility(), toRecord: $('meal-to-treatment').checkVisibility(),"));
    const careToken = await page.eval(`${CONNECT(NS, true, CARE_TOKEN)} ${carePermissions.replace('return {', `
        $('treat-notes').value = 'teste de permissão'; $('treat-submit').click();
        for (let i = 0; i < 30 && !$('treat-feedback').textContent; i++) await wait(100);
        return { saved: $('treat-feedback').textContent, stored: localStorage.getItem('glc.token'),`)}`);
    const secret = await page.eval(`${CONNECT(NS, false, SECRET)} ${carePermissions}`);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(300);`); // os testes seguintes recarregam a página
    check('Careportal: token só de leitura avisa, desativa o formulário e não apaga; papel careportal grava e fica salvo; API secret sem aviso',
        !readOnly.offline && readOnly.form && readOnly.toRecord && /só lê/.test(readOnly.notice) && /papel careportal/.test(readOnly.notice) && readOnly.buttons > 0 && readOnly.disabled === readOnly.buttons && readOnly.formOff === readOnly.fields && readOnly.fields > 4
        && /Gravado/.test(careToken.saved) && /não apaga/.test(careToken.notice) && careToken.disabled === careToken.buttons && careToken.stored === CARE_TOKEN && careToken.formOff === 0
        && secret.notice === '' && secret.buttons > 0 && secret.disabled === 0, JSON.stringify({ readOnly, careToken, secret }));

    // Local de aplicação (aba Careportal): dose do xDrip sem local aparece em "Locais de hoje"; o local
    // vai num registro à parte (a dose não muda) e passa a aparecer no mapa. A dose lançada pelo app
    // leva o local no próprio registro e nas notas. Com o token só de leitura, não dá para gravar.
    const posted = async () => (await (await fetch(`${NS}/api/v1/treatments.json`, { headers: { Authorization: 'Bearer JWT-CARE' } })).json());
    const sites = await page.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-careportal').click();
        for (let i = 0; i < 80 && !document.querySelector('#sites-pending-list button'); i++) await wait(100);
        const card = $('sites-card').checkVisibility() && $('sites-card').closest('#page-careportal') !== null;
        // o simulador é de bomba com loop: o card vem recolhido, e "mostrar os locais" abre
        const collapsed = { body: $('sites-body').checkVisibility(), note: $('sites-pump-text').textContent, toggle: $('sites-toggle').textContent };
        $('sites-toggle').click(); await wait(100);
        Object.assign(collapsed, { opened: $('sites-body').checkVisibility(), toggleAfter: $('sites-toggle').textContent, expanded: $('sites-toggle').getAttribute('aria-expanded') });
        const suggest = $('sites-suggest').textContent;
        const pendingBefore = document.querySelectorAll('#sites-pending-list button').length;
        const title = $('sites-pending-title').textContent;
        document.querySelector('#sites-pending-list button').click(); await wait(200);
        const open = $('site-dialog').open;
        const saveOff = $('site-dialog-save').disabled;
        const dose = $('site-dialog-dose').textContent;
        const region = $('site-dialog-map').querySelector('[data-site="thigh-r"]');
        region.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(100);
        const choice = $('site-dialog-choice').textContent;
        const pressed = $('site-dialog-map').querySelector('[data-site="thigh-r"]').getAttribute('aria-pressed');
        $('site-dialog-save').click();
        for (let i = 0; i < 50 && $('site-dialog').open; i++) await wait(100);
        for (let i = 0; i < 50 && !$('sites-list').children.length; i++) await wait(100);
        await wait(300);
        const marked = [...$('sites-map').querySelectorAll('.is-marked')].map(g => g.dataset.site);
        const list = $('sites-list').textContent;
        const pendingAfter = document.querySelectorAll('#sites-pending-list button').length;
        // Local do sensor: marcado no mapa, a região fica bloqueada e fora da sugestão
        const sensorAsk = $('sites-sensor-text').textContent;
        $('sites-sensor-edit').click(); await wait(200);
        const sensorOff = $('sensor-dialog-save').disabled;
        $('sensor-dialog-map').querySelector('[data-site="abd-ul"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(100);
        $('sensor-dialog-save').click();
        for (let i = 0; i < 50 && !$('sites-map').querySelector('.is-sensor'); i++) await wait(100);
        const sensor = { ask: sensorAsk, off: sensorOff, closed: !$('sensor-dialog').open, text: $('sites-sensor-text').textContent, suggest: $('sites-suggest').textContent,
            shown: [...$('sites-map').querySelectorAll('.is-sensor')].map(g => g.dataset.site) };
        $('treat-insulin').value = '1'; $('treat-insulin').dispatchEvent(new Event('input'));
        const sensorRegion = $('treat-site-map').querySelector('[data-site="abd-ul"]');
        sensorRegion.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(100);
        Object.assign(sensor, { disabled: sensorRegion.getAttribute('aria-disabled'), picked: Boolean($('treat-site-map').querySelector('.is-selected')), hint: $('treat-site-sensor').textContent });
        $('treat-insulin').value = ''; $('treat-insulin').dispatchEvent(new Event('input'));
        // O campo do local no formulário só aparece com insulina; a dose leva o local
        const hiddenEmpty = !$('treat-site-field').checkVisibility();
        $('treat-insulin').value = '2'; $('treat-insulin').dispatchEvent(new Event('input'));
        const shown = $('treat-site-field').checkVisibility();
        $('treat-site-map').querySelector('[data-site="abd-ll"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(100);
        $('treat-notes').value = 'teste do local';
        $('treat-submit').click();
        for (let i = 0; i < 30 && !/Gravado/.test($('treat-feedback').textContent); i++) await wait(100);
        const careSaved = $('treat-feedback').textContent;
        const cleared = !$('treat-site-field').checkVisibility() && !$('treat-site-map').querySelector('.is-selected');
        $('nav-live').click(); await wait(300);
        return { card, collapsed, suggest, pendingBefore, title, open, saveOff, dose, choice, pressed, marked, list, pendingAfter, hiddenEmpty, shown, careSaved, cleared, sensor };`);
    const sitesPosted = await posted();
    check('Locais de hoje: com bomba e loop nos registros das últimas 24 h, vem recolhido com o motivo; "mostrar os locais" abre',
        !sites.collapsed.body && /bomba e loop/.test(sites.collapsed.note) && sites.collapsed.toggle === 'mostrar os locais'
        && sites.collapsed.opened && sites.collapsed.toggleAfter === 'esconder' && sites.collapsed.expanded === 'true', JSON.stringify(sites.collapsed));
    const link = sitesPosted.find(t => t.injectionSite === 'thigh-r');
    const own = sitesPosted.find(t => t.injectionSite === 'abd-ll');
    const sensorMark = sitesPosted.find(t => t.sensorSite);
    check('local de aplicação: dose do xDrip sem local → registro à parte; aparece no mapa de hoje do Careportal',
        sites.card && /^Próximo local sugerido: /.test(sites.suggest) && sites.pendingBefore > 0 && /sem local/.test(sites.title) && sites.open && sites.saveOff && /U às/.test(sites.dose) && /xdrip/.test(sites.dose)
        && /Coxa direita/.test(sites.choice) && sites.pressed === 'true' && sites.marked.includes('thigh-r') && /Coxa direita/.test(sites.list) && sites.pendingAfter === sites.pendingBefore - 1
        && link?.eventType === 'Note' && link.siteFor && link.siteForTime && /^Local da aplicação: Coxa direita/.test(link.notes) && link.insulin === undefined,
        JSON.stringify({ sites, link }));
    check('local de aplicação: no Careportal, o campo aparece com insulina e a dose leva o local no registro e nas notas',
        sites.hiddenEmpty && sites.shown && /Gravado/.test(sites.careSaved) && sites.cleared
        && own?.insulin === 2 && own.notes === 'Local da aplicação: Abdômen, esquerda, abaixo do umbigo · teste do local', JSON.stringify({ own, careSaved: sites.careSaved }));
    check('local do sensor: marcado no mapa, vai numa nota, sai da sugestão e não pode ser escolhido para a dose',
        /Onde/.test(sites.sensor.ask) && sites.sensor.off && sites.sensor.closed && /^Sensor: Abdômen, esquerda, acima do umbigo · /.test(sites.sensor.text)
        && sites.sensor.shown.join() === 'abd-ul' && !/esquerda, acima/.test(sites.sensor.suggest) && sites.sensor.disabled === 'true' && !sites.sensor.picked && /O sensor está aqui/.test(sites.sensor.hint)
        && sensorMark?.sensorSite === 'abd-ul' && sensorMark.eventType === 'Note' && sensorMark.notes === 'Local do sensor: Abdômen, esquerda, acima do umbigo', JSON.stringify({ sensor: sites.sensor, sensorMark }));
    // Horário do registro: acompanha o relógio; "−30 min" grava meia hora atrás; futuro não grava
    const past = await page.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-careportal').click(); await wait(800);
        const follows = $('treat-time').value.length === 16 && !$('treat-time-hint').checkVisibility();
        $('treat-time').value = '2099-01-01T10:00'; $('treat-time').dispatchEvent(new Event('input'));
        $('treat-notes').value = 'futuro'; $('treat-submit').click(); await wait(300);
        const future = $('treat-feedback').textContent;
        document.querySelector('[data-time-back="30"]').click();
        $('treat-insulin').value = '1'; $('treat-insulin').dispatchEvent(new Event('input'));
        const hint = $('treat-time-hint').textContent;
        $('treat-notes').value = 'esqueci de registrar'; const asked = Date.now(); $('treat-submit').click();
        for (let i = 0; i < 30 && !/Gravado/.test($('treat-feedback').textContent); i++) await wait(100);
        const saved = $('treat-feedback').textContent;
        const reset = !$('treat-time-hint').checkVisibility() || !/Horário do registro/.test($('treat-time-hint').textContent);
        $('nav-live').click(); await wait(300);
        return { follows, future, hint, saved, reset, asked };`);
    const pastPosted = (await posted()).find(t => t.notes === 'esqueci de registrar');
    const pastAgo = pastPosted ? (past.asked - Date.parse(pastPosted.created_at)) / 60000 : null;
    check('Careportal: horário passado ("−30 min") grava meia hora atrás e avisa da insulina ativa; horário no futuro não grava',
        past.follows && /futuro/.test(past.future) && !(await posted()).some(t => t.notes === 'futuro') && /há 30 min/.test(past.hint) && /insulina ativa/.test(past.hint)
        && /com o horário/.test(past.saved) && past.reset && pastAgo > 29 && pastAgo < 31.5, JSON.stringify({ past, pastPosted, pastAgo }));
    // Registro gravado: o Tempo real busca na hora (mesmo com o Careportal aberto), e o Diário e o
    // Relatório, já carregados, buscam de novo ao voltar a eles
    await page.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-daily').click(); await wait(1500); $('nav-careportal').click(); await wait(800);`);
    const nsLog = async () => (await (await fetch(`${NS}/__log`)).json());
    const beforeSave = (await nsLog()).length;
    const saveFlow = await page.eval(`$('treat-notes').value = 'atualiza tudo'; $('treat-submit').click();
        for (let i = 0; i < 30 && !/Gravado/.test($('treat-feedback').textContent); i++) await wait(100);
        await wait(1200);
        return { saved: $('treat-feedback').textContent };`);
    const afterSave = await nsLog();
    const liveRefetch = afterSave.slice(beforeSave).some(e => e.path === '/api/v1/treatments.json' && decodeURIComponent(e.query).includes('count=1000'));
    await page.eval(`$('nav-daily').click(); await wait(1500);`);
    const afterDaily = await nsLog();
    const dailyRefetch = afterDaily.slice(afterSave.length).some(e => e.path.includes('entries'));
    await page.eval(`$('nav-report').click(); for (let i = 0; i < 100 && !document.body.classList.contains('report-drawn'); i++) await wait(100); await wait(1000);`);
    const reportRefetch = (await nsLog()).slice(afterDaily.length).some(e => e.path.includes('entries'));
    await page.eval(`$('nav-live').click(); await wait(300);`);
    check('Careportal: um registro gravado atualiza na hora o Tempo real e faz o Diário e o Relatório buscarem de novo',
        /Gravado/.test(saveFlow.saved) && liveRefetch && dailyRefetch && reportRefetch, JSON.stringify({ saveFlow, liveRefetch, dailyRefetch, reportRefetch }));
    // Outra aba do mesmo aparelho conectada ao mesmo Nightscout (o painel, outra janela): busca na hora também
    const otherPage = await e2ePage();
    let otherTab = null;
    try {
        await otherPage.goto(SITE);
        await otherPage.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-live').click(); await wait(1500);`);
        const mark = await otherPage.eval('return performance.now();');
        await page.eval(`$('nav-careportal').click(); await wait(800); $('treat-notes').value = 'outra aba'; $('treat-submit').click();
            for (let i = 0; i < 30 && !/Gravado/.test($('treat-feedback').textContent); i++) await wait(100);
            await wait(1200); $('nav-live').click(); await wait(300);`);
        otherTab = await otherPage.eval(`return { hidden: document.hidden, fetched: performance.getEntriesByType('resource')
            .filter(e => e.startTime > ${mark} && e.name.includes('treatments.json') && decodeURIComponent(e.name).includes('count=1000')).length };`);
    } finally {
        await otherPage.send('Page.close').catch(() => {});
        otherPage.close();
    }
    check('Careportal: outra aba do mesmo Nightscout neste aparelho também busca na hora (BroadcastChannel)', otherTab?.fetched > 0, JSON.stringify(otherTab));
    // Contador de carboidratos: o horário da refeição vai com os carboidratos para o formulário
    const mealTime = await page.eval(`${CONNECT(NS, false, CARE_TOKEN)} $('nav-careportal').click(); await wait(800);
        const shown = $('meal-time-field').checkVisibility();
        $('food-add').click(); await wait(100);
        $('meal-time-field').querySelector('[data-time-back="60"]').click();
        $('meal-to-treatment').click(); await wait(200);
        const hint = $('treat-time-hint').textContent, carbs = $('treat-carbs').value;
        const counterReset = $('meal-time').value === $('treat-time').max;
        $('meal-clear').click(); $('treat-carbs').value = ''; $('treat-notes').value = '';
        document.querySelector('#treat-form [data-time-back="0"]').click();
        $('nav-live').click(); await wait(300);
        return { shown, hint, carbs, counterReset };`);
    check('contador de carboidratos: "−1 h" no horário da refeição leva a hora para o formulário com os carboidratos',
        mealTime.shown && Number(mealTime.carbs) > 0 && /há 1 h/.test(mealTime.hint) && mealTime.counterReset, JSON.stringify(mealTime));
    // apaga o que o teste gravou: o servidor simulado devolve as gravações nas consultas por período
    const secretHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(SECRET))), b => b.toString(16).padStart(2, '0')).join('');
    for (const t of [link, own, sensorMark].filter(Boolean)) await fetch(`${NS}/api/v1/treatments/${t._id}`, { method: 'DELETE', headers: { 'api-secret': secretHash } });
    const sitesReadOnly = await page.eval(`${CONNECT(NS, false)} $('nav-careportal').click();
        for (let i = 0; i < 80 && !document.querySelector('#sites-pending-list button'); i++) await wait(100);
        const buttons = [...document.querySelectorAll('#sites-pending-list button')];
        $('nav-live').click(); await wait(500);
        return { buttons: buttons.length, disabled: buttons.filter(b => b.disabled).length,
            live: Boolean(document.querySelector('#page-live #sites-card, #page-live .body-map')) };`);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(300);`);
    check('local de aplicação: token só de leitura não grava; o Tempo real não mostra os locais',
        sitesReadOnly.buttons > 0 && sitesReadOnly.disabled === sitesReadOnly.buttons && !sitesReadOnly.live,
        JSON.stringify(sitesReadOnly));

    // Leituras apagadas (erradas): a linha da glicose se interrompe no Tempo real e no Diário, também no
    // desenho (com cores por trecho, o spanGaps numérico do Chart.js emendava a linha de novo)
    const goneAt = Math.floor(clockNow() / (5 * 60000)) * 5 * 60000 - 50 * 60000;
    // duas leituras seguidas (buraco de 15 min): até 10 min a linha ainda liga
    for (const t of [goneAt, goneAt - 5 * 60000]) await fetch(`${NS}/api/v1/entries/${t.toString(16).padStart(23, '0')}0`, { method: 'DELETE', headers: { 'api-secret': secretHash } }).then(r => r.text());
    const brokenLine = `(() => { const c = Chart.getChart(CANVAS); if (!c) return null; const i = c.data.datasets.findIndex(d => d.id === 'readings' || d.id === 'glucose');
        const m = c.getDatasetMeta(i); const holes = m.data.map((p, k) => (p.skip ? k : -1)).filter(k => k >= 0);
        const drawnOver = holes.filter(k => m.dataset.segments.some(s => s.start < k && s.end > k));
        return { holes: holes.length, drawnOver: drawnOver.length }; })()`;
    const gapLive = await page.eval(`${CONNECT(NS, false)} $('nav-live').click(); for (let i = 0; i < 50 && !Chart.getChart($('forecast-chart')); i++) await wait(100); await wait(800);
        return ${brokenLine.replace('CANVAS', "$('forecast-chart')")};`);
    const gapDaily = await page.eval(`$('nav-daily').click(); for (let i = 0; i < 80 && !document.querySelector('#page-daily canvas'); i++) await wait(100); await wait(1500);
        const cv = document.querySelector('#page-daily canvas'); cv.scrollIntoView(); await wait(1200);
        const found = [...document.querySelectorAll('#page-daily canvas')].find(c => Chart.getChart(c)?.data.datasets.some(d => d.id === 'glucose'));
        return found ? ${brokenLine.replace('CANVAS', 'found')} : null;`);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(300);`);
    check('leituras apagadas: buraco de mais de 10 min interrompe a linha da glicose no desenho (Tempo real e Diário)',
        gapLive?.holes >= 1 && gapLive.drawnOver === 0 && gapDaily?.holes >= 1 && gapDaily.drawnOver === 0, JSON.stringify({ gapLive, gapDaily }));

    // Alarmes: limites próprios com a baixa colada na alta não são salvos e explicam o porquê
    const limits = await page.eval(`const own = $('monitor-own-limits'); const wasOwn = own.checked;
        if (!wasOwn) { own.click(); await wait(100); }
        const set = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('change')); };
        set('monitor-high', '120'); await wait(100);
        set('monitor-low', '110'); await wait(100);
        const r = { error: $('monitor-limits-error').textContent, shown: !$('monitor-limits-error').classList.contains('hidden'),
            saved: localStorage.getItem('glc.monitor.low'), low: $('monitor-low').value };
        set('monitor-high', '180'); await wait(100);
        r.cleared = $('monitor-limits-error').classList.contains('hidden');
        if (!wasOwn) { own.click(); await wait(100); }
        return r;`);
    check('alarmes: baixa a menos de 20 da alta não é salva e o aviso explica',
        limits.shown && /pelo menos 20 mg\/dL abaixo da alta/.test(limits.error) && limits.saved !== '110' && limits.low !== '110' && limits.cleared, JSON.stringify(limits));

    // COB pelo sensor, como o AAPS: busca as leituras das últimas 6 h, diz a fonte e fica ao recarregar
    const cobRead = `return { cob: $('cob').textContent, source: $('cob-source').textContent, open: $('cob-mode').checkVisibility(), expanded: $('cob-mode-toggle').getAttribute('aria-expanded'),
        picked: document.querySelector('input[name="cob-mode"]:checked')?.value, note: $('cob-mode-note').textContent };`;
    await page.eval(`$('cob-mode-toggle').click(); await wait(200); document.querySelector('input[name="cob-mode"][value="sensor"]').click(); await until(() => $('cob-source').textContent === 'pelo sensor, como o AAPS', 6000); await wait(300);`);
    const cobSensor = await page.eval(cobRead);
    await page.send('Page.reload');
    await sleep(500);
    await page.eval(iobState);
    const cobReloaded = await page.eval(cobRead);
    // Diário: a curva de carboidratos ativos segue o modo (pelo sensor, como o AAPS, zera antes)
    const dayCobSensor = await page.eval(`$('nav-daily').click(); for (let i = 0; i < 100 && !document.querySelector('#days-rows canvas, .day-row canvas'); i++) await wait(100); await wait(1500);
        for (const row of document.querySelectorAll('.day-row')) row.scrollIntoView(); await wait(1500);
        const sets = Object.values(Chart.instances).map(c => c.data.datasets.find(d => d.id === 'cob')).filter(Boolean);
        const r = { charts: sets.length, labels: [...new Set(sets.map(d => d.label))], points: sets.reduce((n, d) => n + d.data.filter(p => p.y > 0).length, 0) };
        $('nav-live').click(); await wait(800); return r;`);
    await page.eval(`$('cob-mode-toggle').click(); await wait(200); document.querySelector('input[name="cob-mode"][value="time"]').click(); await until(() => $('cob-source').textContent !== 'pelo sensor, como o AAPS', 6000); await wait(300);`);
    const cobBack = await page.eval(cobRead);
    const dayCobTime = await page.eval(`$('nav-daily').click(); for (let i = 0; i < 100 && !document.querySelector('#days-rows canvas, .day-row canvas'); i++) await wait(100); await wait(1500);
        for (const row of document.querySelectorAll('.day-row')) row.scrollIntoView(); await wait(1500);
        const sets = Object.values(Chart.instances).map(c => c.data.datasets.find(d => d.id === 'cob')).filter(Boolean);
        const r = { charts: sets.length, labels: [...new Set(sets.map(d => d.label))], points: sets.reduce((n, d) => n + d.data.filter(p => p.y > 0).length, 0) };
        $('nav-live').click(); await wait(800); return r;`);
    check('Diário: carboidratos ativos seguem o modo do COB (pelo sensor termina antes do que pelo tempo) e a legenda diz qual',
        dayCobSensor.charts > 0 && dayCobTime.charts > 0 && dayCobSensor.labels.join() === 'Carboidratos ativos (pelo sensor, como o AAPS)'
        && dayCobTime.labels.join() === 'Carboidratos ativos (pelo tempo)' && dayCobSensor.points / dayCobSensor.charts < dayCobTime.points / dayCobTime.charts, JSON.stringify({ dayCobSensor, dayCobTime }));
    check('COB: pelo sensor, como o AAPS, fecha o painel, diz a fonte e fica ao recarregar; volta para o Nightscout',
        !cobSensor.open && cobSensor.expanded === 'false' && cobSensor.picked === 'sensor' && cobSensor.source === 'pelo sensor, como o AAPS' && /^\d+ g$/.test(cobSensor.cob)
        && /curva do Nightscout/.test(cobSensor.note)
        && cobReloaded.picked === 'sensor' && cobReloaded.source === cobSensor.source && !cobReloaded.open
        && cobBack.picked === 'time' && cobBack.cob === '12 g' && cobBack.source === 'calculados pelo Nightscout', JSON.stringify({ cobSensor, cobReloaded, cobBack }));

    // Link que já conecta: endereço e token no fragmento, que sai do endereço depois de lido
    await page.eval(`localStorage.clear(); sessionStorage.clear();`);
    await page.goto('about:blank'); // sem isso, mudar só o fragmento não recarrega a página
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const linked = await page.eval(`
        for (let i = 0; i < 100 && $('conn-label').textContent.indexOf('Conectado') !== 0; i++) await wait(100);
        return { label: $('conn-label').textContent, url: $('conn-url').value, address: location.href };`);
    check('link #ns=…&token=… conecta e some do endereço', linked.label.startsWith('Conectado') && linked.url === NS
        && linked.address === SITE, JSON.stringify(linked));
    await page.eval(`${CONNECT(NS, true)}`); // os testes seguintes partem da conexão salva

    // Modo painel (?painel): só o Tempo real, ocupando a tela, no escuro; ?painel=glicose, só o número
    const PANEL = `
        for (let i = 0; i < 100 && !document.body.classList.contains('panel-on'); i++) await wait(100);
        for (let i = 0; i < 50 && !Chart.getChart($('forecast-chart')); i++) await wait(100);
        await wait(400);
        const vis = sel => Boolean(document.querySelector(sel)?.checkVisibility());
        return { on: document.body.classList.contains('panel-on'), theme: document.body.dataset.theme,
            header: vis('.app-header'), tabs: vis('.tabs'), footer: vis('.app-footer'), today: vis('#page-live > .cols'),
            now: vis('.live-now'), chart: vis('#forecast-chart'), loop: vis('#loop-card'), sensor: vis('#age-sensor'), iob: vis('#iob'), basal: vis('#basal-now'),
            fits: document.documentElement.scrollHeight <= innerHeight + 1, chartH: Math.round($('forecast-chart').getBoundingClientRect().height),
            ring: Math.round($('bg-ring').getBoundingClientRect().width), value: $('bg-value').textContent,
            bar: vis('#panel-bar'), links: vis('#panel-links'), exit: $('panel-exit').getAttribute('href'), address: location.href };`;
    await page.goto('about:blank');
    await page.goto(`${SITE}?painel#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const panelAll = await page.eval(PANEL);
    // Loop parado há mais de 20 min: uma faixa no card da glicose, no painel (onde o card do loop e os
    // avisos da conexão ficam escondidos) e fora dele (no celular, o card do loop fica longe)
    await fetch(`${NS}/__control?loopStopped=1`);
    await page.goto('about:blank');
    await page.goto(`${SITE}?painel#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const loopAlert = await page.eval(`${PANEL.replace('return {', "return { alert: $('loop-alert').checkVisibility() ? $('loop-alert').textContent : '',")}`);
    await page.goto(SITE);
    const loopAlertOff = await page.eval(`for (let i = 0; i < 100 && !$('loop-state')?.textContent.startsWith('Parado'); i++) await wait(100);
        return { alert: $('loop-alert').checkVisibility() ? $('loop-alert').textContent : '', inNow: $('bg-ring').closest('.card').contains($('loop-alert')), row: $('loop-state').textContent };`);
    await fetch(`${NS}/__control?loopStopped=0`);
    check('loop parado há mais de 20 min: faixa no card da glicose, no painel e fora dele, e "Parado há" no card do loop',
        /^Loop parado há (4[5-9]|50) min \(última decisão às \d\d:\d\d\)$/.test(loopAlert.alert) && loopAlert.fits && /^Loop parado há/.test(loopAlertOff.alert) && loopAlertOff.inNow && /^Parado há/.test(loopAlertOff.row),
        JSON.stringify({ loopAlert, loopAlertOff }));
    // Aviso de projeto em desenvolvimento: aparece, o rodapé repete, fechar esconde e continua fechado ao
    // recarregar (até o próximo build); no painel, nunca (conferido abaixo, com o aviso não fechado)
    await page.goto(SITE);
    const dev = await page.eval(`for (let i = 0; i < 50 && !$('conn-url'); i++) await wait(100);
        const first = $('dev-banner').checkVisibility();
        const footer = document.querySelector('[data-i18n="ui.page.em-desenvolvimento"]').checkVisibility();
        $('dev-banner-close').click();
        return { first, footer, closed: !$('dev-banner').checkVisibility(), saved: localStorage.getItem('glc.devBanner') };`);
    await page.goto(SITE);
    dev.afterReload = await page.eval(`for (let i = 0; i < 50 && !$('conn-url'); i++) await wait(100);
        const hidden = !$('dev-banner').checkVisibility(); localStorage.removeItem('glc.devBanner'); return hidden;`);
    // começa escondido no HTML: depois de fechado, não pisca ao recarregar
    dev.startsHidden = await page.eval(`return /id="dev-banner" class="[^"]*\\bhidden\\b/.test(await (await fetch('index.html')).text());`);
    check('aviso de desenvolvimento: aparece e está no rodapé; fechar esconde até o próximo build, sem piscar ao recarregar',
        dev.first && dev.footer && dev.closed && Boolean(dev.saved) && dev.afterReload && dev.startsHidden, JSON.stringify(dev));
    // Build novo publicado (version.json diferente do <meta> da página): na tela normal, a faixa com
    // "Atualizar"; no painel, com os alarmes desligados, recarrega sozinho
    const versionFile = `${ROOT}dist/version.json`;
    const versionBefore = Deno.readTextFileSync(versionFile);
    await page.goto(SITE);
    const updateNormal = await page.eval(`for (let i = 0; i < 50 && !$('conn-url'); i++) await wait(100);
        const before = $('update-banner').checkVisibility();
        return { before, build: document.querySelector('meta[name="glicopage-build"]').content };`);
    Deno.writeFileSync(versionFile, new TextEncoder().encode('{"build":"2099-01-01T00:00:00Z"}\n'));
    const updateShown = await page.eval(`window.dispatchEvent(new Event('online'));
        for (let i = 0; i < 30 && !$('update-banner').checkVisibility(); i++) await wait(100);
        return { shown: $('update-banner').checkVisibility(), text: $('update-banner').textContent.replace(/\\s+/g, ' ').trim() };`);
    await page.goto(`${SITE}?painel#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    // o carregamento acima já viu o build novo? Não: só confere ao voltar para a aba, com a rede ou a cada 30 min
    await page.eval(`for (let i = 0; i < 100 && !document.body.classList.contains('panel-on'); i++) await wait(100);
        window.__antes = true; setTimeout(() => window.dispatchEvent(new Event('online')), 50); return 1;`);
    await sleep(2500);
    const updatePanel = await page.eval(`for (let i = 0; i < 100 && !document.body.classList.contains('panel-on'); i++) await wait(100);
        return { reloaded: window.__antes !== true, panel: document.body.classList.contains('panel-on'), devBanner: $('dev-banner').checkVisibility() };`);
    Deno.writeFileSync(versionFile, new TextEncoder().encode(versionBefore));
    check('build novo: faixa "Atualizar" na tela normal; no painel, com os alarmes desligados, recarrega sozinho (e sem o aviso de desenvolvimento)',
        !updateNormal.before && /\d{4}-/.test(updateNormal.build) && updateShown.shown && /versão nova/.test(updateShown.text) && /Atualizar/.test(updateShown.text)
        && updatePanel.reloaded && updatePanel.panel && !updatePanel.devBanner, JSON.stringify({ updateNormal, updateShown, updatePanel }));
    // Na tela normal, o rodapé do gráfico do Tempo real abre os três modos
    await page.goto(SITE);
    const panelLinks = await page.eval(`
        for (let i = 0; i < 100 && !$('page-live').checkVisibility(); i++) await wait(100);
        return { shown: $('panel-links').checkVisibility(),
            links: [...$('panel-links').querySelectorAll('a')].map(a => [a.textContent, a.href]) };`);
    check('Tempo real: o rodapé do gráfico abre o modo painel (glicose e gráficos, só a glicose, só os gráficos)',
        panelLinks.shown && JSON.stringify(panelLinks.links) === JSON.stringify([['Glicose e gráficos', `${SITE}?painel`],
            ['Só a glicose', `${SITE}?painel=glicose`], ['Só os gráficos', `${SITE}?painel=graficos`]]), JSON.stringify(panelLinks));
    await page.goto(panelLinks.links[1][1]);
    const panelBg = await page.eval(PANEL);
    check('modo painel (?painel): só a glicose e os gráficos, na tela inteira e no escuro, sem cabeçalho, abas nem rodapé; o link que conecta também serve',
        panelAll.on && panelAll.theme === 'dark' && !panelAll.header && !panelAll.tabs && !panelAll.footer && !panelAll.today && !panelAll.loop && !panelAll.sensor && !panelAll.basal
        && panelAll.now && panelAll.iob && !panelAll.links && panelAll.chart && panelAll.chartH > 400 && panelAll.fits && /^\d+$/.test(panelAll.value) && panelAll.bar
        && panelAll.exit === SITE && panelAll.address === `${SITE}?painel`, JSON.stringify(panelAll));
    check('modo painel (?painel=glicose): só o número, grande',
        panelBg.on && panelBg.now && !panelBg.chart && panelBg.fits && panelBg.ring > panelAll.ring * 1.4, JSON.stringify(panelBg));
    await page.goto(SITE);
    await page.eval(`${CONNECT(NS, true)}`);

    // Conexão salva: abre no Tempo real já com a glicose; o relatório só é buscado ao abrir a aba dele
    // (as buscas do Tempo real começam por "?count=", as do relatório por "?find")
    await page.goto(SITE);
    const opening = await page.eval(`
        for (let i = 0; i < 100 && $('bg-value').textContent === '--'; i++) await wait(100);
        await wait(500);
        const paged = () => performance.getEntriesByType('resource').filter(e => e.name.includes('/entries/sgv.json?find')).length;
        const r = { selected: document.querySelector('[role=tab][aria-selected=true]').id, live: getComputedStyle($('page-live')).display !== 'none',
            bg: $('bg-value').textContent, reportRequests: paged() };
        $('nav-report').click();
        for (let i = 0; i < 100 && !document.body.classList.contains('report-drawn'); i++) await wait(100);
        r.afterClick = paged(); r.avg = $('avg-value').textContent;
        return r;`);
    check('conexão salva: abre no Tempo real com a glicose, e o relatório só carrega ao abrir a aba', opening.selected === 'nav-live' && opening.live && opening.bg !== '--'
        && opening.reportRequests === 0 && opening.afterClick > 0 && opening.avg !== '--', JSON.stringify(opening));
    check('token só de leitura fica lembrado', saved.token);

    // Conexão salva, Nightscout lento: a primeira abertura do Relatório já mostra o cartão de
    // carregamento (o mesmo das outras vezes), sem cartões pulsando, e ele some quando o relatório chega
    await fetch(`${NS}/__control?slow=1.5`);
    await page.goto(SITE);
    const firstOpen = await page.eval(`
        for (let i = 0; i < 100 && $('conn-label').textContent !== 'Conectado'; i++) await wait(100);
        $('nav-report').click();
        const pulsing = () => [...document.querySelectorAll('#page-report .card')].filter(c => c.checkVisibility() && getComputedStyle(c).animationName !== 'none').length;
        await wait(200);
        const during = { card: $('report-loading').checkVisibility(), title: $('report-loading-title').textContent, text: $('report-loading-text').textContent,
            period: $('period-bar').checkVisibility(), pulsing: pulsing() };
        for (let i = 0; i < 150 && !document.body.classList.contains('report-drawn'); i++) await wait(100);
        await wait(300);
        return { during, after: { card: $('report-loading').checkVisibility(), pulsing: pulsing() } };`);
    await fetch(`${NS}/__control?slow=0`);
    check('conexão salva: a primeira abertura do Relatório mostra o cartão de carregamento, sem cartões pulsando, e ele some quando o relatório chega',
        firstOpen.during.card && /^Carregando o relatório de \d+ dias$/.test(firstOpen.during.title) && /^Baixando os dados do Nightscout: \d+%$/.test(firstOpen.during.text)
        && firstOpen.during.period && firstOpen.during.pulsing === 0 && !firstOpen.after.card && firstOpen.after.pulsing === 0, JSON.stringify(firstOpen));
    // ...e para também quando o Nightscout lembrado não tem leituras no período
    await page.eval(`$('nav-report').click(); ${CONNECT(NS_EMPTY, true)}`);
    await page.goto(SITE);
    const emptySkeleton = await page.eval(`
        for (let i = 0; i < 100 && $('conn-label').textContent !== 'Conectado'; i++) await wait(100);
        $('nav-report').click();
        for (let i = 0; i < 100 && !$('page-report').classList.contains('no-data'); i++) await wait(100);
        await wait(300);
        return [...document.querySelectorAll('#page-report .card')].filter(c => c.checkVisibility() && getComputedStyle(c).animationName !== 'none').length;`);
    check('conexão salva sem leituras: nada fica pulsando', emptySkeleton === 0, String(emptySkeleton));
    await page.eval(`${CONNECT(NS, true)}`);
    await page.goto(SITE);
    await sleep(2500);

    // Troca para Nightscout sem dados: nada do anterior
    const sw = await page.eval(`
        $('nav-report').click();
        ${CONNECT(NS_EMPTY)}
        return { noData: $('page-report').classList.contains('no-data'), source: $('paper-source').textContent };`);
    check('trocar de servidor apaga os dados do anterior', sw.noData, JSON.stringify(sw));

    // Desconectar apaga tudo
    const disc = await page.eval(`
        $('conn-forget').click(); await wait(300);
        const history = await new Promise(res => { const r = indexedDB.open('glc.history'); r.onerror = () => res(-1);
            r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('readings')) { db.close(); res(0); return; }
                const c = db.transaction('readings').objectStore('readings').count(); c.onsuccess = () => { db.close(); res(c.result); }; }; });
        return { url: localStorage.getItem('glc.url'), token: localStorage.getItem('glc.token'), led: $('conn-label').textContent, input: $('conn-url').value, history };`);
    check('desconectar apaga URL, credencial e as leituras guardadas', !disc.url && !disc.token && !disc.input && disc.led === 'Desconectado' && disc.history === 0, JSON.stringify(disc));

    // Celular: sem rolagem horizontal da página
    await page.viewport(390, 844, true);
    await page.goto(SITE);
    const mobile = await page.eval(`${CONNECT(NS)} return { sw: document.documentElement.scrollWidth, iw: innerWidth, h1: $('conn-label').closest('header').querySelector('h1').getBoundingClientRect().top };`);
    // a janela do celular tem 390 px: se algo for mais largo, o navegador reduz o zoom e innerWidth cresce junto
    check('celular: sem rolagem horizontal', mobile.iw === 390 && mobile.sw <= 390, JSON.stringify(mobile));
    const tabsFit = await page.eval(`const bar = document.querySelector('.tabs__inner');
        return { sw: bar.scrollWidth, cw: bar.clientWidth, right: Math.max(...[...bar.querySelectorAll('.tab')].map(t => t.getBoundingClientRect().right)) };`);
    check('celular: as quatro abas cabem sem rolar', tabsFit.sw <= tabsFit.cw && tabsFit.right <= 390, JSON.stringify(tabsFit));
    check('celular: título do cabeçalho visível', mobile.h1 >= 0);
    // Celular: deslizar o dedo de lado troca de aba; rolar, arrastar num gráfico ou sair da borda, não
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const swipeOn = async (x1, y1, x2, y2, ms = 200) => {
        const steps = 8;
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] });
        for (let i = 1; i <= steps; i++) {
            await new Promise(r => setTimeout(r, ms / steps));
            await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / steps, y: y1 + (y2 - y1) * i / steps }] });
        }
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await new Promise(r => setTimeout(r, 900));
    };
    const activeTab = () => page.eval(`return document.querySelector('[role="tab"][aria-selected="true"]').id;`);
    const centerOf = sel => page.eval(`
        // a rolagem de um gesto anterior pode continuar por inércia: espera parar antes de medir
        const el = document.querySelector('${sel}');
        for (let i = 0, y = -1; i < 20 && y !== scrollY; i++) { y = scrollY; el.scrollIntoView({ block: 'center', behavior: 'instant' }); await wait(150); }
        const r = el.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
        return { x, y, hit: document.elementFromPoint(x, y)?.tagName };`);
    await page.eval(`$('nav-live').click(); await wait(1500);`);
    const swp = { coarse: await page.eval(`return matchMedia('(pointer: coarse)').matches;`) };
    const bg = await centerOf('#bg-value');
    await swipeOn(320, bg.y, 120, bg.y + 10);
    swp.left = await activeTab();
    await swipeOn(80, 300, 300, 305);
    swp.right = await activeTab();
    await swipeOn(200, 650, 210, 200);
    swp.vertical = await activeTab();
    const chart = await centerOf('#forecast-chart');
    await swipeOn(330, chart.y, 100, chart.y);
    swp.chart = await activeTab();
    swp.chartHit = chart.hit;
    await swipeOn(8, bg.y, 250, bg.y);
    swp.edge = await activeTab();
    await page.eval(`$('nav-careportal').click(); await wait(800); window.scrollTo(0, 0);`);
    swp.beforeLast = await activeTab();
    swp.lastTarget = await page.eval(`window.__swipeMark = 1; const el = document.elementFromPoint(320, 400); return (el.id || el.getAttribute('class') || el.tagName) + ' < ' + (el.closest('[id]')?.id || '') + ' form:' + Boolean(el.closest('form'));`);
    await swipeOn(320, 400, 100, 400);
    swp.last = await activeTab();
    swp.reloaded = await page.eval(`return window.__swipeMark !== 1;`);
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.eval(`$('nav-live').click(); await wait(500);`);
    check('celular: deslizar de lado troca de aba (Tempo real ↔ Diário); rolar, gráfico, borda da tela e a última aba não trocam, e o navegador não volta no histórico',
        swp.coarse && swp.left === 'nav-daily' && swp.right === 'nav-live' && swp.vertical === 'nav-live' && swp.chart === 'nav-live' && swp.chartHit === 'CANVAS' && swp.edge === 'nav-live' && swp.last === 'nav-careportal' && !swp.reloaded,
        JSON.stringify(swp));
    // Celular: relatório, Diário e Careportal mais curtos e sem rolar para o lado
    const phoneUx = await page.eval(`$('nav-report').click(); await wait(800);
        const fits = el => el && el.scrollWidth <= el.clientWidth + 1;
        const cards = [...document.querySelectorAll('[data-print-section="summary"] > .card')].map(c => Math.round(c.getBoundingClientRect().top));
        const r = { kpi2x2: cards.length === 4 && cards[0] === cards[1] && cards[2] === cards[3] && cards[2] > cards[0],
            eventsFit: fits($('events-rows').closest('.custom-table-wrap')), dayNightFit: fits($('day-night-rows').closest('.custom-table-wrap')),
            crit: document.querySelector('#events-rows .events-crit-inline')?.checkVisibility(),
            printSmall: Math.round($('print-open').getBoundingClientRect().height), printTop: Math.round($('print-open').getBoundingClientRect().top - $('export-toggle').getBoundingClientRect().top),
            titleWide: document.querySelector('#page-report .report-head > :first-child').getBoundingClientRect().width >= document.querySelector('#page-report .report-head').getBoundingClientRect().width - 2,
            buttonsBelow: $('export-toggle').getBoundingClientRect().top >= document.querySelector('#page-report .report-head > :first-child').getBoundingClientRect().bottom - 1 };
        // rolando para baixo, o cabeçalho some e o índice continua logo abaixo das abas
        scrollTo(0, 400); await wait(200); scrollTo(0, 3000); await wait(700);
        r.navStick = Math.abs($('report-nav').getBoundingClientRect().top - document.querySelector('.tabs').getBoundingClientRect().bottom) <= 1
            && document.body.classList.contains('header-hidden');
        scrollTo(0, 0); await wait(300);
        $('nav-daily').click();
        for (let i = 0; i < 100 && !$('daily-body').checkVisibility(); i++) await wait(100);
        r.layersHidden = !$('daily-layers').checkVisibility(); r.layersLabel = $('daily-layers-toggle').textContent;
        $('daily-layers-toggle').click(); r.layersOpen = $('daily-layers').checkVisibility(); $('daily-layers-toggle').click();
        r.periodMore = document.querySelector('#daily-period .daily-period__more').checkVisibility();
        r.periodSummary = $('daily-period-summary').checkVisibility() ? $('daily-period-summary').textContent : null;
        $('daily-period-toggle').click(); r.periodOpened = document.querySelector('#daily-period .daily-period__more').checkVisibility(); $('daily-period-toggle').click();
        $('nav-careportal').click();
        for (let i = 0; i < 30 && $('recent-treatments').textContent.includes('Carregando'); i++) await wait(100);
        const c = $('treat-carbs').getBoundingClientRect(), ins = $('treat-insulin').getBoundingClientRect();
        r.formTwoCols = Math.round(c.top) === Math.round(ins.top);
        r.recentFit = fits($('recent-treatments').closest('.custom-table-wrap'));
        const del = document.querySelector('#recent-treatments .recent-del button');
        r.delVisible = !!del && del.getBoundingClientRect().right <= innerWidth;
        r.labelFoodClosed = !document.querySelector('details.label-food').open;
        $('nav-live').click(); await wait(300);
        return r;`);
    check('celular: relatório com média, GMI, CV e tempo no alvo em 2 × 2, eventos sem rolar para o lado e "Exportar dados" e "Imprimir" discretos, numa linha abaixo do título; Diário com camadas e insulina do período recolhidas; Careportal com dois campos por linha e registros que cabem na tela',
        phoneUx.kpi2x2 && phoneUx.eventsFit && phoneUx.dayNightFit && phoneUx.crit && phoneUx.printSmall <= 40 && phoneUx.printTop === 0 && phoneUx.titleWide && phoneUx.buttonsBelow && phoneUx.navStick
        && phoneUx.layersHidden && phoneUx.layersLabel === 'Camadas do gráfico (7 de 7)' && phoneUx.layersOpen
        && !phoneUx.periodMore && /^Insulina por dia [\d,]+ U/.test(phoneUx.periodSummary || '') && phoneUx.periodOpened
        && phoneUx.formTwoCols && phoneUx.recentFit && phoneUx.delVisible && phoneUx.labelFoodClosed, JSON.stringify(phoneUx));
    // Celular: título do gráfico e período na mesma linha; o gráfico começa na primeira tela
    const phoneChart = await page.eval(`$('nav-live').click(); await wait(1500);
        const title = $('forecast-title').getBoundingClientRect(), hours = $('live-hours').getBoundingClientRect();
        const field = $('treat-insulin');
        return { oneLine: hours.top < title.bottom && title.top < hours.bottom, chartTop: Math.round($('forecast-chart').getBoundingClientRect().top + scrollY),
            moreAfterChart: $('bg-ring').closest('.card').contains($('age-sensor')) && $('age-sensor').checkVisibility() && $('loop-card').checkVisibility()
                && $('loop-card').getBoundingClientRect().top > $('forecast-chart').getBoundingClientRect().bottom,
            fieldFont: getComputedStyle(field).fontSize, fieldKeyboard: field.inputMode, safeArea: document.querySelector('meta[name=viewport]').content.includes('viewport-fit=cover') };`);
    await page.eval(`$('nav-report').click();`);
    check('celular: título e período do gráfico na mesma linha, gráfico na primeira tela', phoneChart.oneLine && phoneChart.chartTop < 844, JSON.stringify(phoneChart));
    check('celular: sensor no card da glicose e o card do loop depois do gráfico; campos com 16 px (sem zoom no iPhone) e teclado decimal; área segura do iPhone',
        phoneChart.moreAfterChart && phoneChart.fieldFont === '16px' && phoneChart.fieldKeyboard === 'decimal' && phoneChart.safeArea, JSON.stringify(phoneChart));
    // Celular: nome do app inteiro (a conexão mostra só a luz); o cabeçalho some ao rolar para baixo e
    // volta ao subir; cada dia do Diário mostra só os primeiros números, o resto abre no botão
    const phoneMore = await page.eval(`
        const name = document.querySelector('.brand__name');
        const out = { nameFits: name.scrollWidth <= name.clientWidth, labelText: $('conn-label').textContent.length > 0, labelHidden: $('conn-label').getBoundingClientRect().width <= 1 };
        $('nav-daily').click();
        // os dias são desenhados quando aparecem na tela: rola até a lista
        for (let i = 0; i < 100 && $('daily-body').classList.contains('hidden'); i++) await wait(100);
        // espera o Diário terminar de carregar: os dias que estavam na tela são trocados pelos novos
        for (let i = 0; i < 150 && $('page-daily').getAttribute('aria-busy') === 'true'; i++) await wait(100);
        $('daily-days').scrollIntoView();
        for (let i = 0; i < 100 && !document.querySelector('.day-row .day-row__toggle'); i++) await wait(100);
        const toggle = document.querySelector('.day-row .day-row__toggle');
        if (!toggle) return { ...out, error: 'Diário sem dias desenhados', daily: $('daily-empty')?.checkVisibility(), body: $('daily-body')?.className };
        const day = toggle.closest('.day-row');
        out.closedH = Math.round(day.getBoundingClientRect().height);
        toggle.click(); await wait(100);
        out.openH = Math.round(day.getBoundingClientRect().height);
        out.expanded = toggle.getAttribute('aria-expanded');
        toggle.click(); await wait(100);
        window.scrollTo(0, 300); await wait(150); window.scrollTo(0, 900); await wait(400);
        out.hidden = document.body.classList.contains('header-hidden'); out.tabsTop = Math.round(document.querySelector('.tabs').getBoundingClientRect().top);
        window.scrollTo(0, 820); await wait(400);
        out.smallUpHidden = document.body.classList.contains('header-hidden');
        window.scrollTo(0, 600); await wait(400);
        out.back = !document.body.classList.contains('header-hidden');
        window.scrollTo(0, 0); await wait(300);
        $('nav-report').click();
        return out;`);
    check('celular: nome do app inteiro; cabeçalho some ao rolar para baixo, fica numa subida curta e volta numa subida longa; números do dia no Diário abrem no botão',
        phoneMore.nameFits && phoneMore.labelText && phoneMore.labelHidden && phoneMore.hidden && phoneMore.tabsTop <= 1 && phoneMore.smallUpHidden && phoneMore.back
        && phoneMore.openH > phoneMore.closedH + 100 && phoneMore.expanded === 'true', JSON.stringify(phoneMore));
    // Leituras que faltam (sensor sem sinal): a linha da glicose abre um buraco em vez de uma reta
    // falsa. Sem as de 70 e 65 min atrás, um intervalo de 15 min (antes, até 15 min ficava ligado)
    await fetch(`${NS}/__control?gap=1`);
    await page.goto(SITE);
    const gap = await page.eval(`${CONNECT(NS)}
        $('nav-live').click();
        let meta;
        for (let i = 0; i < 50; i++) { meta = Chart.getChart($('forecast-chart'))?.getDatasetMeta(0); if (meta?.data?.length) break; await wait(100); }
        // ponto vazio (y null): a linha se interrompe ali; nenhum trecho desenhado passa por cima dele
        const pts = Chart.getChart($('forecast-chart')).data.datasets[0].data;
        const holes = pts.map((p, i) => (p.y === null ? Math.round((pts[i + 1].x - pts[i - 1].x) / 60000) : null)).filter(v => v !== null);
        const drawnOver = meta.data.filter((el, i) => el.skip && meta.dataset.segments.some(s => s.start < i && s.end > i)).length;
        const real = pts.filter(p => p.y !== null);
        const longest = Math.max(...real.slice(1).map((p, i) => Math.round((p.x - real[i].x) / 60000)));
        return { holes, longest, drawnOver };`);
    // Dica dos gráficos de glicose: passar o mouse na hora de cada leitura, acima ou abaixo da linha,
    // mostra a hora e o valor daquela leitura (no Tempo real, antes só a 1 px da linha)
    const tips = await page.eval(`
        const probe = async canvas => {
            canvas.scrollIntoView({ block: 'center' }); await wait(400);
            const ch = Chart.getChart(canvas), r = canvas.getBoundingClientRect();
            const els = ch.getDatasetMeta(0).data, data = ch.data.datasets[0].data;
            let ok = 0, wrong = 0, total = 0;
            for (let i = 0; i < els.length; i += 3) {
                if (els[i].skip) continue;
                total++;
                const y = Math.max(ch.chartArea.top + 2, Math.min(ch.chartArea.bottom - 2, els[i].y + (i % 2 ? 25 : -25)));
                canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + els[i].x, clientY: r.top + y, bubbles: true }));
                await wait(15);
                const item = ch.tooltip.opacity > 0 ? ch.tooltip.dataPoints?.find(d => d.datasetIndex === 0) : null;
                // com menos de 2 px por leitura (o dia inteiro no celular), o pixel do mouse cai na vizinha
                const dense = (ch.chartArea.right - ch.chartArea.left) / els.length < 2;
                if (item && (item.raw.x === data[i].x || (dense && Math.abs(item.raw.x - data[i].x) <= 5 * 60000))) ok++; else if (item) wrong++;
            }
            return { total, ok, wrong };
        };
        const live = await probe($('forecast-chart'));
        // celular: sem a dica por cima do gráfico; a hora e o valor numa linha acima dele
        const move = (canvas, frac) => { const r = canvas.getBoundingClientRect(); const ch = Chart.getChart(canvas);
            canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + ch.chartArea.left + (ch.chartArea.right - ch.chartArea.left) * frac, clientY: r.top + ch.chartArea.top + 5, bubbles: true })); };
        move($('forecast-chart'), 0.4); await wait(50);
        live.readout = $('forecast-readout').textContent; live.floating = Chart.getChart($('forecast-chart')).options.plugins.tooltip.enabled;
        // insulina: a legenda vira a leitura e volta ao sair do gráfico
        move($('live-insulin-chart'), 0.3); await wait(50);
        live.insulin = [$('insulin-read-time').textContent, $('insulin-read-iob').textContent, $('insulin-read-act').textContent];
        $('live-insulin-chart').dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); await wait(50);
        live.insulinBack = $('insulin-read-iob').textContent;
        $('nav-daily').click();
        for (let i = 0; i < 80 && !document.querySelector('#daily-days .day-row canvas'); i++) { await wait(100); scrollBy(0, 300); }
        await wait(800);
        const dayCanvas = [...document.querySelectorAll('#daily-days .day-row canvas')].find(c => Chart.getChart(c));
        const day = await probe(dayCanvas);
        move(dayCanvas, 0.5); await wait(50);
        day.readout = dayCanvas.closest('.day-row').querySelector('.day-row__readout').textContent;
        $('nav-live').click(); scrollTo(0, 0); await wait(300);
        return { live, day };`);
    check('gráficos de glicose: passar o mouse na hora de cada leitura, acima ou abaixo da linha, mostra a hora e o valor dela (Tempo real e Diário)',
        tips.live.total > 5 && tips.live.ok === tips.live.total && tips.day.total > 20 && tips.day.ok === tips.day.total, JSON.stringify(tips));
    check('celular: a hora e o valor aparecem numa linha acima do gráfico da glicose (Tempo real e Diário), sem cobrir a curva; no da insulina, na legenda, que volta ao sair',
        tips.live.floating === false && /^\d\d:\d\d · Glicose \d+ mg\/dL/.test(tips.live.readout)
        && /^\d\d:\d\d/.test(tips.live.insulin[0]) && /^Ativa [\d,]+ U$/.test(tips.live.insulin[1]) && /^Ação [\d,]+ U\/h$/.test(tips.live.insulin[2])
        && tips.live.insulinBack === 'Ativa (U, à esquerda)' && /^\d\d:\d\d · \d+ mg\/dL/.test(tips.day.readout), JSON.stringify(tips));
    await fetch(`${NS}/__control?gap=0`);
    check('Tempo real: leituras que faltam deixam um buraco na linha da glicose, sem reta ligando as pontas',
        // (o 15 do controle gap=1; as duas leituras apagadas no teste "leituras apagadas" podem cair
        // coladas nele, conforme quanto tempo passou entre os dois testes: aí o buraco é de 25)
        gap.holes.length > 0 && gap.holes.every(h => h === 15 || h === 25) && gap.longest === Math.max(...gap.holes) && gap.drawnOver === 0, JSON.stringify(gap));
    // logo depois de 'celular: título do cabeçalho visível' (viewport ainda em 390 × 844)
    // Sem seletor próprio de fonte: o app segue o tamanho do navegador (html em 100%); com a fonte
    // do navegador em 20 px (125%), nenhuma aba rola na horizontal
    await page.goto(SITE);
    const big = await page.eval(`${CONNECT(NS)}
        const out = { noSelector: !document.querySelector('#text-smaller, #text-larger, #text-size'),
            base: getComputedStyle(document.documentElement).fontSize };
        document.documentElement.style.fontSize = '125%';
        for (const tab of ['nav-report', 'nav-live', 'nav-careportal']) {
            $(tab).click(); await wait(500);
            out[tab] = innerWidth === 390 && document.documentElement.scrollWidth <= 390;
        }
        document.documentElement.style.fontSize = ''; $('nav-report').click();
        return out;`);
    check('fonte: sem seletor A−/A+, texto segue o navegador (100% = 16 px)', big.noSelector && big.base === '16px', JSON.stringify(big));
    check('fonte do navegador em 125% no celular: nenhuma aba com rolagem horizontal', ['nav-report', 'nav-live', 'nav-careportal'].every(t => big[t]), JSON.stringify(big));

    // Tempo real se atualiza sozinho quando a leitura chega atrasada (o uploader leva de segundos a
    // minutos): sem esconder e mostrar a aba, todos os valores mudam, em até ~20 s depois de ela
    // chegar, e enquanto ela não chega o app confere só a leitura mais nova (count=1)
    await page.viewport(1280, 900);
    await page.goto(SITE);
    await page.eval(`${CONNECT(NS, true)} $('nav-live').click(); await wait(1500);`);
    const LIVE = `const text = id => $(id)?.textContent.trim();
        const sets = id => Chart.getChart($(id))?.data.datasets || [];
        const byLabel = (id, label) => sets(id).find(d => d.label === label)?.data || [];
        return { value: text('bg-value'), delta: text('bg-delta'), arrow: text('bg-arrow'), trend: text('bg-trend'), age: text('bg-age'),
            reading: text('fact-reading'), iob: text('iob'), cob: text('cob'), basal: text('basal-now'),
            carbs: text('today-carbs'), insulin: text('today-insulin'), lastBolus: text('today-last-bolus'), lastCarbs: text('today-last-carbs'),
            mean: text('today-mean'), loop: text('loop-reason'), batteries: text('batteries'), note: text('forecast-note'),
            chartLast: byLabel('forecast-chart', 'Leituras').at(-1)?.y, projection: byLabel('forecast-chart', 'Projeção').map(p => p.y).join(','),
            // insulina ativa de agora (o máximo da janela depende da hora do dia no mock)
            insulinNow: ((sets('live-insulin-chart')[0]?.data || []).filter(p => p.x <= Date.now()).at(-1)?.y ?? 0).toFixed(2) };`;
    // relógio do mock parado numa leitura que já devia ter chegado há mais de 30 s
    const frozen = Math.floor((clockNow() - 31 * 1000) / (5 * 60 * 1000)) * 5 * 60 * 1000;
    await fetch(`${NS}/__control?late=1&at=${frozen}`);
    await page.eval(`document.dispatchEvent(new Event('visibilitychange')); await wait(2500);`); // busca com a leitura atrasada
    const lateLive = await page.eval(LIVE);
    const logFrom = (await (await fetch(`${NS}/__log`)).json()).length;
    await fetch(`${NS}/__control?bump=1&at=${frozen}`); // chegou, e com tudo diferente
    const arrivedAt = Date.now();
    const fresh = await page.eval(`for (let i = 0; i < 400 && $('bg-value').textContent === ${JSON.stringify(lateLive.value)}; i++) await wait(100);
        await wait(1500); ${LIVE}`);
    const tookMs = Date.now() - arrivedAt;
    const between = (await (await fetch(`${NS}/__log`)).json()).slice(logFrom).filter(r => r.path === '/api/v1/entries/sgv.json');
    await fetch(`${NS}/__control`);
    const changed = Object.keys(lateLive).filter(k => k !== 'mean' && lateLive[k] !== fresh[k]);
    const same = Object.keys(lateLive).filter(k => k !== 'mean' && lateLive[k] === fresh[k]);
    check('Tempo real: leitura atrasada aparece sozinha em até 30 s e atualiza todos os valores', tookMs < 30 * 1000 && same.length === 0
        && fresh.arrow !== '' && fresh.lastBolus.startsWith('3 U') && fresh.lastCarbs.startsWith('40 g') && /1,4/.test(fresh.basal)
        && fresh.iob.startsWith('3,5') && fresh.cob === '40 g' && /temp 1.4/.test(fresh.loop) && /55/.test(fresh.batteries)
        && Number(fresh.chartLast) === Number(fresh.value),
        JSON.stringify({ tookMs, same, changed, before: lateLive, after: fresh }));
    check('Tempo real: enquanto a leitura não chega, confere só a mais nova (sem refazer a busca completa)',
        between.some(r => /count=1(&|$)/.test(r.query)) && between.filter(r => /count=200/.test(r.query)).length === 1,
        JSON.stringify(between.map(r => r.query)));

    // Avisos do topo: vermelho para o que não funcionou (inclusive a reconexão automática), amarelo
    // para dados incompletos, azul só para informar
    await page.viewport(1280, 900);
    await page.goto(SITE);
    const notices = await page.eval(`
        const box = $('notice'), color = () => getComputedStyle(box).borderTopColor;
        const css = name => getComputedStyle(document.body).getPropertyValue('--' + name).trim();
        const rgb = hex => { const n = parseInt(hex.slice(1), 16); return 'rgb(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; };
        const { showNotice } = await import('./js/ui/notice.js');
        const seen = {};
        for (const type of ['error', 'warn', 'info']) {
            showNotice('teste', type);
            seen[type] = { color: color(), role: box.getAttribute('role'), icon: $('notice-icon').textContent };
        }
        return { seen, want: { error: rgb(css('bad')), warn: rgb(css('warn')), info: rgb(css('accent')) } };`);
    // conexão salva que não responde mais: ao abrir, o aviso é de erro (os erros de rede e de CSP
    // desse endereço de propósito saem da conta da verificação final)
    const errorsBefore = page.errors.length;
    await page.eval(`localStorage.setItem('glc.url', 'http://localhost:8799'); localStorage.setItem('glc.token', '${TOKEN}');`);
    await page.goto(SITE);
    const reconnect = await page.eval(`
        for (let i = 0; i < 150 && $('notice').classList.contains('hidden'); i++) await wait(100);
        return { text: $('notice-text').textContent, info: $('notice').classList.contains('info'), warn: $('notice').classList.contains('warn'), role: $('notice').getAttribute('role') };`);
    await page.eval(`localStorage.removeItem('glc.url'); localStorage.removeItem('glc.token');`);
    page.errors.splice(errorsBefore);
    check('avisos do topo: erro em vermelho, dados incompletos em amarelo, informação em azul; reconexão automática que falha é erro',
        ['error', 'warn', 'info'].every(t => notices.seen[t].color === notices.want[t]) && notices.seen.error.role === 'alert' && notices.seen.warn.icon === '⚠️' && notices.seen.info.icon === 'ℹ️'
        && /^Não foi possível reconectar automaticamente ao Nightscout salvo: /.test(reconnect.text) && !reconnect.info && !reconnect.warn && reconnect.role === 'alert',
        JSON.stringify({ notices, reconnect }));

    // Tradução: no pseudo-idioma (?lang=pseudo), cada texto do catálogo aparece entre ⟦ ⟧. Em todas as
    // abas e no painel de conexão, nada visível pode ficar sem a marca: seria texto fora do catálogo.
    // Ficam de fora a marca, a sigla MARD e os nomes dos alimentos (dados das tabelas brasileiras).
    await page.goto(`${SITE}?lang=pseudo#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const pseudo = await page.eval(`
        for (let i = 0; i < 100 && !document.body.classList.contains('report-drawn') && !$('conn-led').className.includes('on'); i++) await wait(100);
        const strip = text => { let prev; do { prev = text; text = text.replace(/⟦[^⟦⟧]*⟧/g, ' '); } while (text !== prev); return text; };
        const ALLOWED = /^(GlicoPage|MARD|[<>]\\s?\\d+[\\s\\d<>]*MARD|[\\d,.]+ kcal)$/;
        // dados, não textos da interface: alimentos e medidas das tabelas, registros do Careportal,
        // endereço e versão do servidor; os nomes dos idiomas (cada um na própria língua)
        const DATA = '#food-pick, #food-measure, #meal-items, #recent-treatments, #conn-host, #server-version, #conn-lang, .ns-data';
        const hideData = on => { for (const el of document.querySelectorAll(DATA)) el.style.visibility = on ? 'hidden' : ''; };
        const loose = new Set();
        const scan = where => {
            for (const line of strip(document.body.innerText).split('\\n')) {
                const text = line.replace(/\\s+/g, ' ').trim();
                if (/[A-Za-zÀ-ÿ]{3,}/.test(text) && !ALLOWED.test(text)) loose.add(where + ': ' + text.slice(0, 90));
            }
            for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
                if (!el.checkVisibility({ visibilityProperty: true })) continue;
                for (const a of ['title', 'aria-label', 'placeholder']) {
                    const v = strip(el.getAttribute(a) || '').replace(/\\s+/g, ' ').trim();
                    if (/[A-Za-zÀ-ÿ]{3,}/.test(v) && !ALLOWED.test(v)) loose.add(where + ' @' + a + ': ' + v.slice(0, 90));
                }
            }
        };
        for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
            $(tab).click(); await tabReady(tab);
            for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await wait(30); }
            await wait(250);
            hideData(true); scan(tab); hideData(false);
        }
        $('conn-toggle').click(); await wait(1500); hideData(true); scan('conexão'); hideData(false); document.body.click();
        $('alarm-toggle').click(); await wait(300); hideData(true); scan('alarmes'); hideData(false); document.body.click();
        scrollTo(0, 0);
        return { loose: [...loose], marked: document.querySelectorAll('.tab')[0].textContent.includes('⟦') };`);
    check('tradução: no pseudo-idioma, todo texto visível das abas, da conexão e dos alarmes vem do catálogo (nada fora dele)',
        pseudo.marked && pseudo.loose.length === 0, JSON.stringify(pseudo.loose.slice(0, 15)));

    // Inglês, escolhido no seletor do painel de conexão (recarrega a página): nada visível em
    // português nas abas, na conexão e nos alarmes, fora os dados (alimentos das tabelas brasileiras,
    // registros, servidor); datas por extenso ("Nov 5")
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const langOptions = await page.eval(`
        for (let i = 0; i < 100 && !$('conn-led').className.includes('on'); i++) await wait(100);
        const options = [...$('conn-lang').options].map(o => o.value + '=' + o.textContent);
        setTimeout(() => { $('conn-lang').value = 'en'; $('conn-lang').dispatchEvent(new Event('change')); }, 50);
        return options;`);
    await new Promise(resolve => setTimeout(resolve, 1500));
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const english = await page.eval(`
        for (let i = 0; i < 100 && !$('conn-led').className.includes('on'); i++) await wait(100);
        const PT = /[ãõçáéíóúâêôàÁÉÍÓÚÇ]|\\b(?:[Dd]e|[Dd][ao]s?|com|para|em|uma?|[Ll]eituras?|[Gg]licose|dias?|[Aa]gora|[Ss]em|[Hh]oje)\\b/;
        const DATA = '#food-pick, #food-measure, #meal-items, #recent-treatments, #conn-host, #server-version, #food-unit, #conn-lang, #profile-name, .ns-data';
        const hideData = on => { for (const el of document.querySelectorAll(DATA)) el.style.visibility = on ? 'hidden' : ''; };
        const found = new Set();
        const scan = where => {
            for (const line of document.body.innerText.split('\\n')) {
                const text = line.replace(/\\s+/g, ' ').trim();
                if (PT.test(text)) found.add(where + ': ' + text.slice(0, 90));
            }
            for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
                if (!el.checkVisibility({ visibilityProperty: true })) continue;
                for (const a of ['title', 'aria-label', 'placeholder']) {
                    const v = el.getAttribute(a) || '';
                    if (PT.test(v) && !(el.id === 'food-search')) found.add(where + ' @' + a + ': ' + v.slice(0, 90));
                }
            }
        };
        for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
            $(tab).click(); await tabReady(tab);
            for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await wait(30); }
            await wait(250);
            hideData(true); scan(tab); hideData(false);
        }
        $('nav-daily').click(); await wait(500);
        const dayTitle = document.querySelector('.day-row__title, .day-row h3')?.textContent || '';
        $('conn-toggle').click(); await wait(1500); hideData(true); scan('connection'); hideData(false); document.body.click();
        $('alarm-toggle').click(); await wait(300); hideData(true); scan('alarms'); hideData(false); document.body.click();
        // contador de carboidratos: categorias, nomes e medidas em inglês; a busca acha pelos dois nomes
        $('nav-careportal').click(); await wait(300);
        const pick = $('food-pick'), search = $('food-search');
        const groups = [...pick.querySelectorAll('optgroup')].map(g => g.label);
        pick.value = 'pao_frances'; pick.dispatchEvent(new Event('change')); await wait(50);
        const bread = { name: pick.selectedOptions[0].textContent, measure: $('food-measure').selectedOptions[0].textContent };
        const findOne = async q => { search.value = q; search.dispatchEvent(new Event('input')); await wait(50); return pick.value; };
        const food = { groups, bread, byEnglish: await findOne('cheese bread'), byPortuguese: await findOne('pao de queijo'), option: pick.selectedOptions[0].textContent };
        search.value = ''; search.dispatchEvent(new Event('input'));
        scrollTo(0, 0);
        localStorage.removeItem('glc.lang');
        return { found: [...found], lang: document.documentElement.lang, tab: $('nav-live').textContent.trim(), dayTitle, food };`);
    check('idioma: o seletor oferece pt-BR e English; em inglês, nada visível em português fora dos dados, e datas por extenso',
        langOptions.includes('pt-BR=Português (Brasil)') && langOptions.includes('en=English') && english.lang === 'en' && english.tab === 'Live'
        && /^[A-Z][a-z]+day, [A-Z][a-z]{2} \d{1,2}, \d{4}/.test(english.dayTitle) && english.found.length === 0,
        JSON.stringify({ langOptions, ...english, found: english.found.slice(0, 15) }));
    check('idioma: em inglês, o contador mostra categorias, nomes e medidas traduzidos e acha pelo nome em português também',
        english.food.groups.includes('Grains, breads and pasta') && english.food.groups.includes('Soups and broths') && !english.food.groups.includes('Frutas')
        && english.food.bread.name === 'French roll (pão francês)' && /^unit \(≈ 50 g\)$/.test(english.food.bread.measure)
        && english.food.byEnglish === 'pao_queijo' && english.food.byPortuguese === 'pao_queijo' && /^Cheese bread \(pão de queijo\), baked — Grains, breads and pasta$/.test(english.food.option),
        JSON.stringify(english.food));

    // Português de Portugal (só o que muda do pt-BR): nenhum termo do Brasil visível
    await page.eval(`localStorage.setItem('glc.lang', 'pt-PT'); return true;`);
    await page.goto(SITE);
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const ptPT = await page.eval(`
        for (let i = 0; i < 100 && !$('conn-led').className.includes('on'); i++) await wait(100);
        const BR = /\\b(?:[Rr]egistr\\w*|[Cc]arboidrat\\w*|[Cc]elular|[Tt]ela|[Cc]onectad\\w*|[Dd]esconectad\\w*|[Cc]onectar|[Cc]arregando|[Bb]aixando|[Vv]ocê|[Ss]alv[oa]s?|[Ss]alvar|banco de dados|[Gg]licosímetro|[Ee]quipe)\\b/;
        const DATA = '#food-pick, #food-measure, #meal-items, #recent-treatments, #conn-host, #server-version, #food-unit, #conn-lang, #profile-name, .ns-data';
        const hideData = on => { for (const el of document.querySelectorAll(DATA)) el.style.visibility = on ? 'hidden' : ''; };
        const found = new Set();
        const scan = where => {
            for (const line of document.body.innerText.split('\\n')) if (BR.test(line)) found.add(where + ': ' + line.trim().slice(0, 90));
            for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
                if (!el.checkVisibility({ visibilityProperty: true })) continue;
                for (const a of ['title', 'aria-label', 'placeholder']) if (BR.test(el.getAttribute(a) || '')) found.add(where + ' @' + a + ': ' + el.getAttribute(a).slice(0, 90));
            }
        };
        for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
            $(tab).click(); await tabReady(tab);
            for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await wait(30); }
            await wait(250);
            hideData(true); scan(tab); hideData(false);
        }
        $('conn-toggle').click(); await wait(1500); hideData(true); scan('ligação'); hideData(false); document.body.click();
        $('alarm-toggle').click(); await wait(300); hideData(true); scan('alarmes'); hideData(false); document.body.click();
        scrollTo(0, 0);
        localStorage.removeItem('glc.lang');
        return { found: [...found], lang: document.documentElement.lang, conn: $('conn-label').textContent.trim(), carbs: $('treat-form')?.textContent.includes('Hidratos de carbono') };`);
    check('idioma: pt-PT oferecido no seletor; nenhum termo do Brasil visível (registo, hidratos de carbono, ligado, ecrã...)',
        langOptions.includes('pt-PT=Português (Portugal)') && ptPT.lang === 'pt-PT' && /^Ligado/.test(ptPT.conn) && ptPT.carbs && ptPT.found.length === 0,
        JSON.stringify({ ...ptPT, found: ptPT.found.slice(0, 15) }));

    // Espanhol: nada visível em português fora dos dados (alimentos das tabelas brasileiras etc.)
    await page.eval(`localStorage.setItem('glc.lang', 'es'); return true;`);
    await page.goto(SITE);
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const esES = await page.eval(`
        for (let i = 0; i < 100 && !$('conn-led').className.includes('on'); i++) await wait(100);
        const PT = /[ãõç]|\\b(?:não|[Ll]eituras?|[Gg]licose|você|[Hh]oje|[Aa]gora|[Ss]em|com|uma|dias|[Cc]arboidrat\\w*|ativa|[Aa]lvo|[Rr]elatório|[Dd]iário)\\b/;
        const DATA = '#food-pick, #food-measure, #meal-items, #recent-treatments, #conn-host, #server-version, #food-unit, #conn-lang, #profile-name, .ns-data';
        const hideData = on => { for (const el of document.querySelectorAll(DATA)) el.style.visibility = on ? 'hidden' : ''; };
        const found = new Set();
        const scan = where => {
            for (const line of document.body.innerText.split('\\n')) if (PT.test(line)) found.add(where + ': ' + line.trim().slice(0, 90));
            for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
                if (!el.checkVisibility({ visibilityProperty: true }) || el.id === 'food-search') continue;
                for (const a of ['title', 'aria-label', 'placeholder']) if (PT.test(el.getAttribute(a) || '')) found.add(where + ' @' + a + ': ' + el.getAttribute(a).slice(0, 90));
            }
        };
        for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
            $(tab).click(); await tabReady(tab);
            for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await wait(30); }
            await wait(250);
            hideData(true); scan(tab); hideData(false);
        }
        $('conn-toggle').click(); await wait(1500); hideData(true); scan('conexión'); hideData(false); document.body.click();
        $('alarm-toggle').click(); await wait(300); hideData(true); scan('alarmas'); hideData(false); document.body.click();
        scrollTo(0, 0);
        localStorage.removeItem('glc.lang');
        return { found: [...found], lang: document.documentElement.lang, tab: $('nav-live').textContent.trim(), conn: $('conn-label').textContent.trim() };`);
    check('idioma: espanhol oferecido no seletor; nada visível em português fora dos dados',
        langOptions.includes('es=Español') && esES.lang === 'es' && esES.tab === 'Tiempo real' && /^Conectado/.test(esES.conn) && esES.found.length === 0,
        JSON.stringify({ ...esES, found: esES.found.slice(0, 15) }));
    // Francês: nada visível em português fora dos dados
    await page.eval(`localStorage.setItem('glc.lang', 'fr'); return true;`);
    await page.goto(SITE);
    await page.goto(`${SITE}#ns=${encodeURIComponent(NS)}&token=${TOKEN}`);
    const frFR = await page.eval(`
        for (let i = 0; i < 100 && !$('conn-led').className.includes('on'); i++) await wait(100);
        const PT = /[ãõ]|\\b(?:não|[Ll]eituras?|[Gg]licose|você|[Hh]oje|[Aa]gora|[Ss]em|com|uma|dias|[Cc]arboidrat\\w*|ativa|[Aa]lvo|[Rr]elatório|[Dd]iário)\\b/;
        const DATA = '#food-pick, #food-measure, #meal-items, #recent-treatments, #conn-host, #server-version, #food-unit, #conn-lang, #profile-name, .ns-data';
        const hideData = on => { for (const el of document.querySelectorAll(DATA)) el.style.visibility = on ? 'hidden' : ''; };
        const found = new Set();
        const scan = where => {
            for (const line of document.body.innerText.split('\\n')) if (PT.test(line)) found.add(where + ': ' + line.trim().slice(0, 90));
            for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
                if (!el.checkVisibility({ visibilityProperty: true }) || el.id === 'food-search') continue;
                for (const a of ['title', 'aria-label', 'placeholder']) if (PT.test(el.getAttribute(a) || '')) found.add(where + ' @' + a + ': ' + el.getAttribute(a).slice(0, 90));
            }
        };
        for (const tab of ['nav-live', 'nav-daily', 'nav-report', 'nav-careportal']) {
            $(tab).click(); await tabReady(tab);
            for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await wait(30); }
            await wait(250);
            hideData(true); scan(tab); hideData(false);
        }
        $('conn-toggle').click(); await wait(1500); hideData(true); scan('connexion'); hideData(false); document.body.click();
        $('alarm-toggle').click(); await wait(300); hideData(true); scan('alarmes'); hideData(false); document.body.click();
        scrollTo(0, 0);
        localStorage.removeItem('glc.lang');
        return { found: [...found], lang: document.documentElement.lang, tab: $('nav-live').textContent.trim(), conn: $('conn-label').textContent.trim() };`);
    check('idioma: francês oferecido no seletor; nada visível em português fora dos dados',
        langOptions.includes('fr=Français') && frFR.lang === 'fr' && frFR.tab === 'Temps réel' && /^Connecté/.test(frFR.conn) && frFR.found.length === 0,
        JSON.stringify({ ...frFR, found: frFR.found.slice(0, 15) }));
    await page.goto(SITE);

    // Página escondida de limpeza: fica por último (apaga leituras do Nightscout simulado)
    await page.viewport(1280, 900);
    const downloads = await Deno.makeTempDir({ prefix: 'glc-dl-' });
    await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await page.goto(`${SITE}limpeza.html`);
    const LOADED = `for (let i = 0; i < 100 && /Carregando/.test($('clean-summary').textContent); i++) await wait(100);`;
    const CLEAN_CONNECT = cred => `
        localStorage.setItem('glc.units', 'auto');
        $('clean-url').value = '${NS}'; $('clean-credential').value = '${cred}'; $('clean-connect').click();
        for (let i = 0; i < 100 && !/Conectado|Falha/.test($('clean-conn-status').textContent); i++) await wait(100);
        await wait(100); ${LOADED}`;
    const ro = await page.eval(`${CLEAN_CONNECT(TOKEN)}
        return { status: $('clean-conn-status').textContent, disabled: $('clean-delete').disabled, visible: !$('clean-day-section').classList.contains('hidden'),
            day: $('clean-date').value, linked: [...document.querySelectorAll('a')].some(a => /limpeza/.test(a.href)) };`);
    const linkedFromApp = (await (await fetch(SITE)).text()).includes('limpeza');
    check('limpeza: página sem link no app; token só de leitura vê o dia mas não apaga', ro.visible && ro.disabled && /não tem permissão de escrita/.test(ro.status) && !linkedFromApp,
        JSON.stringify({ ...ro, linkedFromApp }));

    const delBefore = (await (await fetch(`${NS}/__log`)).json()).length;
    const cl = await page.eval(`${CLEAN_CONNECT(SECRET)}
        for (let k = 0; k < 8 && !document.querySelector('.cleanup-episode'); k++) { $('clean-prev').click(); await wait(100); ${LOADED} }
        const first = () => document.querySelector('.cleanup-episode');
        if (!first()) return { found: false };
        const count = () => parseInt($('clean-summary').textContent, 10);
        const selected = () => parseInt($('clean-delete').textContent.replace(/\\D/g, ''), 10);
        const before = count();
        const episodeReadings = parseInt(first().children[5].textContent, 10);
        first().querySelector('.cleanup-toggle').click(); await wait(50);
        const rows = document.querySelectorAll('.cleanup-reading').length;
        const neighbors = document.querySelectorAll('.cleanup-neighbor').length;
        first().querySelector('input').click(); await wait(50);
        const picked = selected();
        const neighborsOff = [...document.querySelectorAll('.cleanup-neighbor input')].every(b => !b.checked);
        $('clean-prev').click(); await wait(100); ${LOADED}
        const cleared = selected() === 0;
        $('clean-next').click(); await wait(100); ${LOADED}
        first().querySelector('input').click(); await wait(50);
        // leituras guardadas para o Tempo real e uma aba do app ouvindo: a limpeza descarta e avisa
        const idb = (fn) => new Promise(res => { const r = indexedDB.open('glc.history'); r.onupgradeneeded = () => r.result.createObjectStore('readings');
            r.onsuccess = () => { const db = r.result; const tx = db.transaction('readings', 'readwrite'); const q = fn(tx.objectStore('readings')); tx.oncomplete = () => { db.close(); res(q.result); }; }; r.onerror = () => res(-1); });
        await idb(st => st.put({ v: 1 }, '${NS}'));
        const heard = []; const bc = new BroadcastChannel('glicopage'); bc.onmessage = e => heard.push(e.data);
        window.confirm = () => true;
        $('clean-delete').click();
        for (let i = 0; i < 200 && !/apagada|falharam|permissão/.test($('clean-feedback').textContent); i++) await wait(100);
        await wait(100); ${LOADED}
        const stored = await idb(st => st.count()); bc.close();
        return { found: true, before, after: count(), episodeReadings, rows, neighbors, picked, neighborsOff, cleared, feedback: $('clean-feedback').textContent, stored, heard };`);
    const dels = (await (await fetch(`${NS}/__log`)).json()).slice(delBefore).filter(e => e.method === 'DELETE');
    check('limpeza: episódio com leituras e vizinhas; marcar o episódio seleciona só as abaixo do limite; trocar de dia limpa a seleção',
        cl.found && cl.picked === cl.episodeReadings && cl.rows === cl.episodeReadings + cl.neighbors && cl.neighborsOff && cl.cleared, JSON.stringify(cl));
    check('limpeza: apaga por _id só as selecionadas e recarrega o dia', cl.found && dels.length === cl.picked && dels.every(e => /^\/api\/v1\/entries\/[0-9a-f]{24}$/.test(e.path))
        && cl.after === cl.before - cl.picked && /✓ .* conferidas?/.test(cl.feedback), `${dels.length} DELETE · ${cl.before} → ${cl.after} · ${cl.feedback}`);
    check('limpeza: descarta as leituras guardadas para o Tempo real e avisa as abas abertas do app',
        cl.found && cl.stored === 0 && cl.heard.some(m => m.type === 'glicopage:data-changed' && m.entries === true && m.ns === NS), JSON.stringify({ stored: cl.stored, heard: cl.heard }));
    await sleep(500);
    let backup = null;
    for await (const f of Deno.readDir(downloads)) {
        if (/^nightscout-leituras-apagadas-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(f.name)) backup = JSON.parse(await Deno.readTextFile(`${downloads}/${f.name}`));
    }
    await Deno.remove(downloads, { recursive: true }).catch(() => {});
    check('limpeza: backup JSON baixado antes, com as leituras apagadas (sem _id, reenviáveis)',
        Array.isArray(backup) && backup.length === cl.picked && backup.every(d => d._deletedId && !d._id && d.sgv && d.date), backup ? `${backup.length} leituras` : 'sem arquivo');

    // Nightscout antigo: responde OK sem apagar. A página confere e não diz que apagou.
    await fetch(`${NS}/__control?oldDelete=1`);
    // Volta dias se o anterior apagou o único episódio do dia (o simulador não tem episódio todo dia)
    const old = await page.eval(`
        for (let k = 0; k < 8 && !document.querySelector('.cleanup-episode'); k++) { $('clean-prev').click(); await wait(100); ${LOADED} }
        document.querySelector('.cleanup-episode input').click(); await wait(50);
        const picked = parseInt($('clean-delete').textContent.replace(/\\D/g, ''), 10);
        $('clean-delete').click();
        for (let i = 0; i < 200 && !/continuam|apagada|permissão/.test($('clean-feedback').textContent); i++) await wait(100);
        return { picked, feedback: $('clean-feedback').textContent, conn: $('clean-conn-status').textContent };`);
    await fetch(`${NS}/__control?oldDelete=0`);
    check('limpeza: Nightscout que responde OK sem apagar é detectado (confere no servidor e aponta a versão)',
        old.picked > 0 && (old.picked === 1 ? /A leitura continua/.test(old.feedback) : old.feedback.includes(`${old.picked} de ${old.picked} leituras continuam`)) && /15\.0\.8/.test(old.feedback) && /Nightscout 15\.0\.3/.test(old.conn), old.feedback);

    // Conexão lembrada: o "esqueleto pulsante" do Tempo real é só do app, não da página de limpeza
    await page.eval(`localStorage.setItem('glc.url', '${NS}');`);
    await page.goto(`${SITE}limpeza.html`);
    const pulse = await page.eval(`await wait(300); return { saved: document.body.classList.contains('conn-remembered'),
        anim: [...document.querySelectorAll('.card')].map(c => getComputedStyle(c).animationName) };`);
    check('limpeza: cartões sem o pulso de carregamento do relatório quando a conexão está lembrada',
        !pulse.saved && pulse.anim.every(a => a === 'none'), JSON.stringify(pulse));

    await page.viewport(390, 844, true);
    await page.goto(`${SITE}limpeza.html`);
    const cleanMobile = await page.eval(`${CLEAN_CONNECT(TOKEN)} return { sw: document.documentElement.scrollWidth, iw: innerWidth };`);
    check('limpeza no celular: sem rolagem horizontal', cleanMobile.iw === 390 && cleanMobile.sw <= 390, JSON.stringify(cleanMobile));

    const appErrors = page.errors.filter(e => !/401|Failed to load resource/.test(e));
    check('sem erros de JavaScript nem de CSP', appErrors.length === 0, appErrors.slice(0, 3).join(' | '));
}

// ---------- execução ----------

const profile = await Deno.makeTempDir({ prefix: 'glc-e2e-' });
let mock, chrome, page;
try {
    await run('sh', ['build.sh', 'dist']);
    mock = startMock({ MOCK_OFFSET_MS: String(OFFSET_MS), TZ });
    chrome = startChromium({ port: CDP_PORT, profile, env: { TZ } });
    await waitFor(SITE);
    await waitFor(`http://127.0.0.1:${CDP_PORT}/json/version`);
    page = await e2ePage();
    await tests(page);
} catch (err) {
    check('execução', false, err.message);
} finally {
    page?.close();
    await stop(chrome);
    await stop(mock);
    await Deno.remove(profile, { recursive: true }).catch(() => {});
}

const failed = results.filter(r => !r.ok).length;
const slow = [...results].sort((a, b) => b.ms - a.ms).slice(0, 12);
console.log(`\nMais lentas:\n${slow.map(r => `  ${(r.ms / 1000).toFixed(1).padStart(5)} s  ${r.name.slice(0, 90)}`).join('\n')}`);
console.log(`Total: ${((performance.now() - started) / 1000).toFixed(0)} s`);
console.log(`\n${results.length - failed}/${results.length} verificações passaram`);
Deno.exit(failed ? 1 : 0);
