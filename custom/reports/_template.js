/*
 * MODELO de relatório customizado.
 *
 * Copie para um nome sem "_" no início (ex.: 30-meu-relatorio.js) e rebuilde o
 * container. Arquivos são carregados em ordem alfabética: use prefixos numéricos.
 *
 * render(el, ctx) recebe:
 *   el                 <div> vazio dentro do card do relatório
 *   ctx.glucose        [{ val, timeMs, date, hour, weekday, dayKey }] leituras em mg/dL, ordenadas e sem
 *                      duplicatas. hour/weekday/dayKey já estão no FUSO DO PACIENTE: use-os em vez de date.getHours()
 *   ctx.clock          fuso do paciente: clock.parts(ms) → { hour, minute, weekday, ... }, clock.dayLabel(ms)
 *   ctx.period         { start, end, days } do período selecionado (ms)
 *   ctx.summary        resumo do período: mean, sd, cv, gmi, min, max, pct.{veryLow,low,target,high,veryHigh,tight}
 *   ctx.intervalMs     intervalo típico entre leituras (1, 5 ou 15 min)
 *   ctx.ranges         faixas do PERFIL ATIVO em mg/dL: { veryLow, low, high, veryHigh, tightLow, tightHigh }
 *                      (adulto: 54/70/180/250, alvo estrito 70–140; gestação: alvo 63–140)
 *   ctx.profile        perfil de metas: { label, source, targets, notes } (js/profiles.js)
 *   ctx.colors         cores das faixas (veryLow, low, target, high, veryHigh, accent)
 *   ctx.theme          { isLight, grid, label } — cores para eixos/textos do tema atual
 *   ctx.stats          funções de js/stats.js (summarize, percentiles, cgmEvents, dayNightSummary, groupByDay...)
 *   ctx.units          fmtBg(mgdl), unitLabel(), toDisplay(mgdl), rangeLabel(key), rangeText(key), isMmol()
 *                      → SEMPRE formate glicose com ctx.units.fmtBg (o usuário pode usar mmol/L)
 *   ctx.util           mean, sd, pct, fmt, fmtDate, fmtTime (Date ou ms, no fuso do paciente), fmtDuration, table(columns, rows), stats(items), safeHtml
 *   ctx.t(chave, valores)  textos do catálogo do app (app/js/locales/), no idioma da tela. Para textos
 *                      próprios em mais de um idioma, ponha as chaves no catálogo; title e subtitle
 *                      também aceitam uma função: title: () => GlicoPage.t(chave)
 *   ctx.chart(canvas, config)  cria um Chart.js destruído automaticamente no re-render
 *
 * O relatório é refeito a cada carregamento e também ao trocar tema ou unidade.
 * Opcional: print: false para esconder o card na impressão.
 * Opcional: after: 'daily' (ou outra seção do relatório, o data-print-section do card) para pôr o
 * card logo depois dela; sem after, ele vai para o fim da aba.
 */
GlicoPage.register({
    id: 'meu-relatorio',
    title: 'Meu Relatório',
    subtitle: 'Descrição curta',

    render(el, { glucose, summary, units, util }) {
        el.innerHTML = util.stats([
            { label: 'Leituras', value: util.fmt(glucose.length) },
            { label: 'Média', value: `${units.fmtBg(summary.mean)} ${units.unitLabel()}` }
        ]);
    }
});
