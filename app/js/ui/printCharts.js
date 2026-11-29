// Gráficos no tamanho do papel. O canvas é uma imagem de tamanho fixo: desenhado na largura da tela,
// ele seria espremido até a largura da folha (no papel, o CSS força width/height 100%), com o texto
// estreito e pequeno. O Firefox imprime uma cópia da página feita logo depois do beforeprint, ainda
// com o layout da tela, e não redesenha depois. Por isso, no beforeprint, as regras de @media print
// valem por um instante na tela, com a largura útil da folha, e cada gráfico é redesenhado no tamanho
// que terá no papel e com mais pixels (nítido na impressora). Até o afterprint, o tamanho fica travado:
// sem isso, o ResizeObserver do Chart.js volta o gráfico à largura da tela antes de o Firefox copiar a
// página (a caixa na tela não mudou). No afterprint, tudo volta.

// Largura útil da folha: A4 (210 mm) menos as margens laterais do @page de app.css (8 mm de cada lado).
// tests/print_charts.test.js confere que bate com o @page.
export const PAPER_WIDTH_MM = 194;
// Pixels por pixel CSS na impressão (~290 dpi)
export const PRINT_PIXEL_RATIO = 3;

// Texto das regras de `@media print` das folhas de estilo, sem o @media em volta e dentro das mesmas
// @layer (a ordem da cascata continua a do papel). Puro: recebe as listas de regras (CSSOM ou imitação).
export function printRulesCss(ruleLists) {
    const out = [];
    const walk = (rules, layers) => {
        for (const rule of rules) {
            if (rule.media) {
                const media = rule.media.mediaText || '';
                if (!/\bprint\b/.test(media) || /\bscreen\b/.test(media)) continue;
                const inner = [...rule.cssRules].map(r => r.cssText).join('\n');
                out.push(layers.reduceRight((css, name) => `@layer ${name} {\n${css}\n}`, inner));
            } else if (rule.cssRules && typeof rule.name === 'string' && rule.name) {
                walk(rule.cssRules, [...layers, rule.name]); // @layer nome { ... }
            }
        }
    };
    for (const rules of ruleLists) walk(rules, []);
    return out.join('\n');
}

function sheetRules() {
    const lists = [];
    for (const sheet of document.styleSheets) {
        try {
            lists.push(sheet.cssRules);
        } catch {
            // folha de outra origem: sem acesso às regras
        }
    }
    return lists;
}

const chartList = () => Object.values(window.Chart?.instances || {}).filter(c => c.canvas?.isConnected);
// valor original de options.devicePixelRatio de cada gráfico redesenhado para o papel
const saved = new Map();
// no lugar de chart.resize durante a impressão: ignora os pedidos do ResizeObserver
function lockedResize() {}

export function sizeChartsForPrint() {
    const charts = chartList();
    if (!charts.length) return;
    const style = document.createElement('style');
    style.textContent = printRulesCss(sheetRules());
    document.head.append(style);
    const root = document.documentElement.style;
    root.setProperty('width', PAPER_WIDTH_MM + 'mm', 'important');
    try {
        for (const chart of charts) {
            // sem animação pela metade (a troca para o tema claro acabou de recriar os gráficos)
            chart.stop();
            if (!saved.has(chart)) saved.set(chart, chart.options.devicePixelRatio);
            chart.options.devicePixelRatio = PRINT_PIXEL_RATIO;
            delete chart.resize; // repetido antes do afterprint: destrava para medir de novo
            chart.resize();
            chart.resize = lockedResize;
        }
    } finally {
        style.remove();
        root.removeProperty('width');
    }
}

export function restoreChartsAfterPrint() {
    for (const [chart, ratio] of saved) {
        delete chart.resize;
        if (!chart.canvas) continue; // destruído (ex.: redesenhado na volta ao tema escuro)
        chart.options.devicePixelRatio = ratio;
        chart.resize();
    }
    saved.clear();
}

// Registrar por último (main.js): roda depois dos outros beforeprint, que trocam o tema, aplicam as
// opções de impressão e desenham o anexo dos dias, todos recriando gráficos.
export function initPrintCharts() {
    window.addEventListener('beforeprint', sizeChartsForPrint);
    window.addEventListener('afterprint', restoreChartsAfterPrint);
}
