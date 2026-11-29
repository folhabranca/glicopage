// Validação dos números do relatório contra um oráculo independente (tools/validate.py).
//
//   deno task validate                (precisa de chromium e python3 instalados)
//   CHROMIUM=/caminho/do/chrome deno task validate
//
// Para cada cenário, abre o relatório num Chromium real contra o Nightscout simulado, extrai da tela
// todos os números (cartões, faixas, gráficos, tabelas, eventos, sensor, insulina...) e o oráculo os
// recalcula a partir dos dados crus. Cenários: 14 e 30 dias, mg/dL e mmol/L, e o paciente num fuso
// diferente do navegador (Asia/Tokyo).

import { ROOT, run, waitFor, startMock, stop, startChromium, openPage } from './browser.js';

const SITE = 'http://127.0.0.1:8787/';
const NS = 'http://localhost:8788';
const TOKEN = 'leitura-1a2b3c4d5e6f7a8b';
const CDP_PORT = 9334;
const SCENARIOS = [
    { days: 14, units: 'mg/dL', tz: 'America/Sao_Paulo' },
    { days: 30, units: 'mg/dL', tz: 'America/Sao_Paulo' },
    { days: 14, units: 'mmol/L', tz: 'America/Sao_Paulo' },
    { days: 14, units: 'mg/dL', tz: 'Asia/Tokyo' },
    { days: 30, units: 'mg/dL', tz: 'Asia/Tokyo' }
];

const logLength = async () => (await (await fetch(`${NS}/__log`)).json()).length;

// Abre o relatório do cenário e devolve tudo o que a tela mostra (mais as consultas do período)
async function scrape(page, { days, units }) {
    await page.goto(SITE);
    await page.eval(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('glc.units', '${units}');`);
    await page.goto(SITE);
    let start = await logLength();
    await page.eval(`$('nav-report').click(); $('conn-url').value = '${NS}'; $('conn-credential').value = '${TOKEN}'; $('conn-submit').click();
        for (let i = 0; i < 150 && !document.body.classList.contains('report-drawn'); i++) await wait(100);
        await wait(800);`);
    if (days !== 14) { // 14 dias é o padrão: os outros períodos recarregam
        start = await logLength();
        await page.eval(`document.querySelector('#period-buttons [data-days="${days}"]').click(); await wait(300);
            for (let i = 0; i < 300 && !$('report-loading').classList.contains('hidden'); i++) await wait(100);
            await wait(1500);`);
    }
    const log = (await (await fetch(`${NS}/__log`)).json()).slice(start);
    const data = await page.eval(`
        const txt = id => $(id)?.textContent.trim() ?? null;
        const rows = el => el ? [...el.querySelectorAll('tr')].map(tr => [...tr.children].map(c => c.textContent.trim())) : null;
        const chart = id => { const c = Chart.getChart($(id)); return c ? { labels: c.data.labels, datasets: c.data.datasets.map(d => ({ label: d.label, data: d.data })) } : null; };
        const stats = id => [...($(id)?.querySelectorAll('.custom-stat') || [])];
        return {
            cards: { avg: txt('avg-value'), gmi: txt('gmi-value'), cv: txt('cv-value'), tir: txt('tir-value') },
            tir: Object.fromEntries([['VeryLow', 'very-low'], ['Low', 'low'], ['Target', 'target'], ['High', 'high'], ['VeryHigh', 'very-high']].map(([k, id]) => [k, txt('share-' + id)])),
            info: { total: txt('sum-readings'), active: txt('sum-coverage'), gri: txt('sum-gri'), days: txt('sum-days'), sd: txt('sum-sd'), max: txt('sum-max'), min: txt('sum-min') },
            // a 1ª célula traz o nome (em <strong>) e, para o celular, o critério embaixo dele
            events: [...($('events-rows')?.querySelectorAll('tr') || [])].map(tr => [...tr.children].map((c, i) => (i === 0 ? c.querySelector('strong')?.textContent ?? c.textContent : c.textContent).trim())),
            dayNight: rows($('day-night-rows')),
            hypoList: rows($('hypo-episodes')),
            compressionSummary: stats('compression-summary').map(s => s.textContent.trim()),
            compressionEpisodes: rows($('compression-episodes')),
            wear: rows($('wear-days')),
            meter: stats('meter-summary').map(s => [s.querySelector('.custom-stat-label').textContent.trim(), s.querySelector('.custom-stat-value').textContent.trim()]),
            details: rows($('days-rows')),
            heatmap: [...$('heatmap').children].map(r => [...r.querySelectorAll('.heat')].map(c => ({ text: c.textContent.trim(), title: c.title }))),
            weekly: rows($('weekly-rows')),
            hourly: rows($('hourly-rows')),
            insulin: rows($('insulin-days')),
            custom: rows(document.querySelector('#custom-report-periodos-do-dia')),
            insights: { pos: [...$('findings-good').children].map(l => l.textContent.trim()), warn: [...$('findings-attention').children].map(l => l.textContent.trim()) },
            charts: { tir: chart('ranges-donut'), profile: chart('agp-chart'), dailyTir: chart('days-chart'), hourlyTir: chart('hours-chart'), hypoHours: chart('hypo-hours-chart') }
        };`);
    data.entryQueries = log.filter(e => e.path.startsWith('/api/v1/entries/sgv') && e.query.includes('find[date]')).map(e => e.query);
    if (!data.entryQueries.length) throw new Error('o relatório não buscou leituras');
    return data;
}

const tmp = await Deno.makeTempDir({ prefix: 'glc-validate-' });
const summary = [];
let mock, chrome, page, mockTz;
try {
    await run('sh', ['build.sh', 'dist']);
    chrome = startChromium({ port: CDP_PORT, profile: `${tmp}/profile` });
    await waitFor(`http://127.0.0.1:${CDP_PORT}/json/version`);
    page = await openPage(CDP_PORT);
    await page.viewport(1280, 900);
    for (const sc of SCENARIOS) {
        if (sc.tz !== mockTz) {
            await stop(mock);
            mock = startMock({ MOCK_TZ: sc.tz });
            mockTz = sc.tz;
            await waitFor(SITE);
        }
        const name = `${sc.days} dias, ${sc.units}, paciente em ${sc.tz}`;
        console.log(`\n=== ${name} ===`);
        const file = `${tmp}/${summary.length}.json`;
        await Deno.writeTextFile(file, JSON.stringify(await scrape(page, sc)));
        const out = await new Deno.Command('python3', { args: ['-I', 'tools/validate.py', file, sc.units === 'mmol/L' ? 'mmol' : 'mg/dl'], cwd: ROOT, stdout: 'inherit', stderr: 'inherit' }).output();
        summary.push({ name, ok: out.success });
    }
} catch (err) {
    summary.push({ name: `execução: ${err.message}`, ok: false });
} finally {
    page?.close();
    await stop(chrome);
    await stop(mock);
    await Deno.remove(tmp, { recursive: true }).catch(() => {});
}

console.log('\n=== Resumo ===');
for (const s of summary) console.log(`${s.ok ? '✅' : '❌'} ${s.name}`);
const failed = summary.filter(s => !s.ok).length;
Deno.exit(failed ? 1 : 0);
