// Gráfico do Tempo real (puro: testado em tests/live_chart.test.js): janela de 3, 6, 12 ou 24 h pelo
// tempo, escala que acompanha a glicose e marcas de bolus e carboidratos em cima da curva.
import { num, isSmb, timeOf } from './treatment.js';

const MIN = 60 * 1000;
const FLOOR = 40;
const CEILING = 400;
const HALF_HOUR = 30 * MIN;
const LIVE_HOURS = [3, 6, 12, 24];

// Período salvo no navegador (texto ou null): 3, 6, 12 ou 24; qualquer outra coisa vira 3
export function liveHours(saved) {
    const hours = Number(saved);
    return LIVE_HOURS.includes(hours) ? hours : 3;
}

// Minutos entre as marcas do eixo de tempo, em horas redondas; mais espaçadas em tela estreita
export function tickStepMinutes(hours, narrow) {
    const [wide, small] = { 3: [30, 60], 6: [60, 120], 12: [120, 180], 24: [180, 360] }[hours] ?? [60, 120];
    return narrow ? small : wide;
}

// Início do histórico buscado: 00:00 do paciente (o "Hoje") ou `hours` atrás, o que vier antes,
// arredondado à meia hora para o endereço da busca ficar estável no cache. `hours`: 12 (cobre os
// gráficos de 3, 6 e 12 h sem nova busca) ou 24, só com o gráfico de 24 h escolhido (fetchHours).
export function historyStart(now, dayStart, hours = 12) {
    return Math.min(dayStart, Math.floor((now - hours * 60 * MIN) / HALF_HOUR) * HALF_HOUR);
}

// Horas de histórico a buscar para o período escolhido: 12 para 3, 6 e 12 h; 24 para 24 h. A busca
// maior só acontece com o 24 h escolhido, para não deixar mais lenta a abertura de quem não o usa.
export const fetchHours = hours => Math.max(12, hours);

// Leituras das últimas `hours` horas, contadas da mais recente (sensor de 1 ou de 5 min) ou de `now`
export function chartWindow(readings, hours = 3, now = null) {
    if (!readings?.length) return [];
    const from = now === null ? windowStart(readings, hours) : now - hours * 60 * MIN;
    return readings.filter(r => r.timeMs >= from);
}

// Eixo do gráfico: do período escolhido até agora, com uma folga à direita, ou até o fim da projeção
// (`end`). Conta do horário atual, e não da leitura mais nova: com o sensor sem enviar, o eixo parava
// nela e o que veio depois (um bolus, a insulina agindo) ficava de fora. O vazio mostra há quanto
// tempo não chega leitura.
export const liveWindow = ({ hours, now, end = 0 }) => ({ min: now - hours * 60 * MIN, max: Math.max(end, now + HALF_HOUR) });

// Começo do período contado da leitura mais nova, e não da primeira leitura dele
export function windowStart(readings, hours = 3) {
    return readings?.length ? readings[readings.length - 1].timeMs - hours * 60 * MIN : NaN;
}

// Maior intervalo entre leituras que a linha da glicose atravessa (ms): até 10 min a linha liga as
// leituras; acima disso, abre um buraco, em vez de uma reta que nunca foi medida. Com o sensor de 5
// min, uma leitura perdida (10 min) continua ligada e duas já abrem o buraco; com o de 1 min, até 9
// leituras. Sensor mais espaçado (Libre 1 pelo leitor, de 15 em 15 min): 1,5 vez o intervalo dele,
// senão nenhuma leitura se ligaria. O intervalo típico é a mediana, sem as duplicadas de dois uploaders.
export const MAX_LINK_MS = 10 * MIN;
export function gapLimit(times) {
    const steps = [];
    for (let i = 1; i < times.length; i++) {
        const d = Math.abs(times[i] - times[i - 1]);
        if (d >= 30 * 1000) steps.push(d);
    }
    if (!steps.length) return MAX_LINK_MS;
    steps.sort((a, b) => a - b);
    const typical = steps[Math.floor(steps.length / 2)];
    return Math.min(45 * MIN, Math.max(MAX_LINK_MS, typical * 1.5));
}

// Pontos { x, y } da linha da glicose com um ponto vazio ({ x, y: null }) em cada buraco maior que
// `limit`: o Chart.js interrompe a linha ali. O `spanGaps` numérico não serve: com cores por trecho
// (`segment`), o Chart.js 4 emenda os trechos de novo ao desenhar e a reta volta.
export function withGaps(points, limit) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
        if (i > 0 && points[i].x - points[i - 1].x > limit) out.push({ x: (points[i - 1].x + points[i].x) / 2, y: null });
        out.push(points[i]);
    }
    return out;
}

// Escala em mg/dL: as leituras e a projeção, sempre com a faixa-alvo e uma margem, de 40 a 400
export function liveRange(values, ranges) {
    const finite = values.filter(v => typeof v === 'number' && Number.isFinite(v));
    const low = Math.min(ranges.low, ...finite);
    const high = Math.max(ranges.high, ...finite);
    return {
        // múltiplos de 20, como as marcas do eixo: nenhuma marca fica colada na borda
        min: Math.max(FLOOR, Math.floor((low - 20) / 20) * 20),
        max: Math.min(CEILING, Math.ceil((high + 25) / 20) * 20)
    };
}

function glucoseAt(readings, t) {
    const i = readings.findIndex(r => r.timeMs >= t);
    if (i < 0) return readings[readings.length - 1].val;
    if (i === 0 || readings[i].timeMs === t) return readings[i].val;
    const a = readings[i - 1];
    const b = readings[i];
    return Math.round(a.val + (b.val - a.val) * (t - a.timeMs) / (b.timeMs - a.timeMs));
}


// Bolus (sem os microbolus automáticos do loop) e carboidratos entre `from` e `to`
export function treatmentMarkers(treatments, readings, from, to) {
    if (!readings?.length) return [];
    const out = [];
    for (const t of treatments || []) {
        const timeMs = timeOf(t);
        if (!(timeMs >= from && timeMs <= to)) continue;
        const y = glucoseAt(readings, timeMs);
        if (num(t.insulin) > 0 && !isSmb(t)) out.push({ kind: 'bolus', amount: num(t.insulin), timeMs, y });
        if (num(t.carbs) > 0) out.push({ kind: 'carbs', amount: num(t.carbs), timeMs, y });
    }
    return out.sort((a, b) => a.timeMs - b.timeMs);
}

// Rótulos das marcas: bolus e carboidratos a menos de `windowMin` do primeiro do grupo viram um
// rótulo só ("40 g · 4 U"), no meio do grupo e acima da marca mais alta
export function markerGroups(markers, windowMin = 10) {
    const groups = [];
    for (const m of markers) {
        const group = groups[groups.length - 1];
        if (group && m.timeMs - group[0].timeMs <= windowMin * MIN) group.push(m);
        else groups.push([m]);
    }
    const amount = m => String(m.amount).replace('.', ',');
    return groups.map(g => ({
        text: [...g.filter(m => m.kind === 'carbs').map(m => `${amount(m)} g`), ...g.filter(m => m.kind === 'bolus').map(m => `${amount(m)} U`)].join(' · '),
        timeMs: g.reduce((sum, m) => sum + m.timeMs, 0) / g.length,
        y: Math.max(...g.map(m => m.y))
    }));
}
