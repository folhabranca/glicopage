// Utilitários compartilhados de Chart.js.
import { RANGES, RANGE_COLORS, classify } from '../config.js';
import { toDisplay, fmtBg, unitLabel, isMmol, dec } from '../units.js';
import { chartTheme } from '../dom.js';
import { withAlpha } from '../palette.js';
import { t, locale } from '../i18n.js';

const instances = new Map();

// Cria (ou recria) o gráfico identificado por `key`, destruindo o anterior
export function replaceChart(key, canvas, config) {
    const old = instances.get(key);
    if (old) old.destroy();
    instances.delete(key);
    if (!canvas) return null;
    registerTimeMode();
    Chart.defaults.locale = locale();
    const chart = new Chart(canvas.getContext('2d'), config);
    instances.set(key, chart);
    return chart;
}

// Ponto mais perto de `x` (px) na horizontal, entre os que têm valor; -1 se nenhum até `limit` px.
// `points`: [{ x, skip }] na ordem do gráfico (puro: testado em tests/ui_logic.test.js)
export function nearestPoint(points, x, limit) {
    let best = -1;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (!p || p.skip || !Number.isFinite(p.x)) continue;
        const d = Math.abs(p.x - x);
        if (d < bestDistance) { bestDistance = d; best = i; }
    }
    return bestDistance <= limit ? best : -1;
}

// Dica pela hora sob o mouse (interaction.mode 'time'): de cada série visível, o ponto mais perto na
// horizontal, sem importar a altura do mouse. Curvas: até 12 px (num buraco sem leituras, nada);
// marcas soltas (bolus, carboidratos, glicemia de dedo): só bem em cima, até 8 px.
// Os modos do Chart.js não servem: 'nearest' mede em linha reta (com as leituras a ~3 px uma da
// outra, 4 px acima da linha já mostrava a vizinha) e só acerta a linha a 1 px; com o eixo x, uma
// curva de outra série mais perto na hora escondia a glicose.
function registerTimeMode() {
    const modes = globalThis.Chart?.Interaction?.modes;
    if (!modes || modes.time) return;
    modes.time = (chart, event) => {
        const pos = Chart.helpers.getRelativePosition(event, chart);
        const area = chart.chartArea;
        if (!area || pos.x < area.left - 4 || pos.x > area.right + 4 || pos.y < area.top || pos.y > area.bottom) return [];
        const items = [];
        chart.data.datasets.forEach((ds, datasetIndex) => {
            if (!chart.isDatasetVisible(datasetIndex)) return;
            const elements = chart.getDatasetMeta(datasetIndex).data;
            const values = ds.data;
            const points = elements.map((el, i) => ({ x: el.x, skip: el.skip || values[i]?.y === null || values[i]?.y === undefined }));
            const loose = (ds.type ?? chart.config.type) === 'scatter' || ds.showLine === false;
            const index = nearestPoint(points, pos.x, loose ? 8 : 12);
            if (index >= 0) items.push({ element: elements[index], datasetIndex, index });
        });
        return items;
    };
}

// Tela estreita (celular): os gráficos usam eixos menores e a leitura numa linha fora do gráfico
export const isNarrow = () => globalThis.matchMedia?.('(max-width: 767px)').matches ?? false;

// Leitura fora do gráfico: em vez da dica flutuante (que no celular cobre a curva sob o dedo e,
// num gráfico baixo, quase o gráfico todo), a hora e os valores do ponto tocado numa linha fixa
// (`el`). `title(items)` dá a hora; `label(item)`, cada valor (vazio: fica de fora); parado, `idle`.
// Marca solta (bolus, carboidrato, glicemia de dedo): pontos sem linha. As curvas têm grade própria
// de minutos e ficam sem a hora delas
const isLoose = item => item.dataset?.type === 'scatter' || item.dataset?.showLine === false;

// Uma marca solta (bolus, carboidrato, glicemia de dedo) pega pelo dedo pode estar minutos ao lado
// da hora da leitura: aí ela leva a própria hora ("bolus 2 U às 12:00").
export function readoutTooltip(el, { title, label, idle, time }) {
    return {
        enabled: false,
        external: ({ tooltip }) => {
            if (!el) return;
            const items = tooltip.opacity ? tooltip.dataPoints ?? [] : [];
            const at = items[0]?.raw?.x;
            const parts = items.map(item => {
                const text = label(item);
                return text && time && isLoose(item) && Math.abs(item.raw.x - at) >= 2 * 60000 ? t('chart.atTime', { text, time: time(item.raw.x) }) : text;
            }).filter(Boolean);
            el.classList.toggle('is-active', parts.length > 0);
            el.textContent = parts.length ? [title(items), ...parts].join(' · ') : idle;
        }
    };
}

// Dica flutuante (computador) com a mesma regra da leitura: a marca solta em outra hora leva a dela.
// O Chart.js monta o título antes das linhas: o título guarda a hora da primeira.
export function timedTooltip({ title, label, time }) {
    let at = null;
    return {
        callbacks: {
            title: items => { at = items[0]?.raw?.x ?? null; return title(items); },
            label: c => {
                const text = label(c);
                return at !== null && isLoose(c) && Math.abs(c.raw.x - at) >= 2 * 60000 ? t('chart.atTime', { text, time: time(c.raw.x) }) : text;
            }
        }
    };
}

// Linha vertical na hora do ponto tocado, de cima a baixo do gráfico (acompanha a leitura de fora)
export const timeCursor = {
    id: 'timeCursor',
    afterDatasetsDraw(chart) {
        const point = chart.tooltip?.getActiveElements?.()[0]?.element;
        if (!point) return;
        const { ctx, chartArea: area } = chart;
        ctx.save();
        ctx.strokeStyle = withAlpha(chartTheme().label, 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(point.x) + 0.5, area.top);
        ctx.lineTo(Math.round(point.x) + 0.5, area.bottom);
        ctx.stroke();
        ctx.restore();
    }
};

// Destrói os gráficos cuja chave começa com `prefix` (ex.: os dias em detalhe da impressão)
export function destroyCharts(prefix) {
    for (const [key, chart] of instances) {
        if (!key.startsWith(prefix)) continue;
        chart.destroy();
        instances.delete(key);
    }
}

// Converte uma série em mg/dL para a unidade de exibição (null preservado)
// Redesenha todos os gráficos no tamanho atual do contêiner (ex.: layout de impressão)
export function resizeAllCharts() {
    for (const chart of Object.values(window.Chart?.instances || {})) chart.resize();
}

export function displaySeries(values) {
    return values.map(v => (v === null || v === undefined ? null : toDisplay(v)));
}

// Cor do ponto pela faixa (valor recebido já na unidade de exibição)
export function pointColor(displayValue, fallback = null) {
    if (displayValue === null || displayValue === undefined) return fallback ?? chartTheme().accent;
    const mgdl = isMmol() ? displayValue * 18 : displayValue;
    return RANGE_COLORS[classify(mgdl)];
}

// Título de eixo, igual em todos os gráficos
export function axisTitle(text, theme, size = 10) {
    return { display: true, text, color: theme.label, font: { size: size + 1, weight: 600 }, padding: { top: 2, bottom: 4 } };
}

// Rótulos das 24 horas do dia: "00h" ... "23h"
// "00h", no formato do idioma (calculado na hora: o idioma é escolhido depois de o módulo carregar)
export const hourLabel = hour => t('time.hourShort', { h: String(hour).padStart(2, '0') });
export const hourLabels = () => Array.from({ length: 24 }, (_, hour) => hourLabel(hour));

export function glucoseAxis(theme, maxMgdl) {
    const yMax = Math.ceil((Math.max(maxMgdl, 300) + 15) / 50) * 50;
    return {
        min: isMmol() ? Math.floor(toDisplay(40)) : 40,
        max: isMmol() ? Math.ceil(toDisplay(yMax)) : yMax,
        grid: { color: theme.grid },
        ticks: { color: theme.label, font: { size: 10 } },
        title: axisTitle(t('chart.glucoseAxis', { unit: unitLabel() }), theme)
    };
}

export function glucoseTooltip(prefix = '') {
    return {
        callbacks: {
            label: context => {
                const label = prefix || context.dataset.label;
                const v = context.raw;
                return ` ${label}: ${isMmol() ? dec(Number(v), 1) : Math.round(v)} ${unitLabel()}`;
            }
        }
    };
}

// Fundo com as zonas glicêmicas e as duas bordas do alvo, rotuladas por dentro da faixa, à direita
// `label: false` tira o "alvo 70–180" (gráfico estreito, onde ele cobre outros rótulos)
export function zonesPlugin(id, fontSize = 9, { label = true } = {}) {
    return {
        id,
        beforeDraw(chart) {
            const { ctx, scales: { x, y } } = chart;
            const theme = chartTheme();
            const at = mgdl => Math.min(y.bottom, Math.max(y.top, y.getPixelForValue(toDisplay(mgdl))));
            const top = at(RANGES.high), bottom = at(RANGES.low);
            // laterais no pixel inteiro, como as linhas da grade (o Chart.js arredonda as dele): com
            // largura fracionada ou zoom do sistema, a faixa ficaria meio pixel fora da borda do gráfico
            const left = Math.round(x.left), width = Math.round(x.right) - left;
            ctx.save();
            for (const [key, from, to] of [
                ['veryHigh', y.top, at(RANGES.veryHigh)], ['high', at(RANGES.veryHigh), top],
                ['target', top, bottom], ['low', bottom, y.bottom]
            ]) {
                ctx.fillStyle = withAlpha(RANGE_COLORS[key], key === 'target' ? 0.09 : 0.06);
                ctx.fillRect(left, from, width, to - from);
            }
            ctx.strokeStyle = withAlpha(RANGE_COLORS.target, 0.6);
            ctx.lineWidth = 1;
            ctx.strokeRect(left + 0.5, Math.round(top) + 0.5, width - 1, Math.round(bottom) - Math.round(top));
            if (label) {
                ctx.fillStyle = theme.label;
                ctx.font = `600 ${fontSize}px ${getComputedStyle(document.body).fontFamily}`;
                ctx.textAlign = 'right';
                ctx.textBaseline = 'top';
                ctx.fillText(t('chart.targetLabel', { low: fmtBg(RANGES.low), high: fmtBg(RANGES.high) }), x.right - 6, top + 3);
            }
            ctx.restore();
        }
    };
}

export { chartTheme };
