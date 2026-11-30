// Seta de tendência calculada pela página: pelo menos 3 leituras cobrindo 4 min, nenhuma com mais de 15 min
import assert from 'node:assert/strict';
import { computeTrend, directionFromRate, trendChange } from '../app/js/trend.js';

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 10, 30, 18, 0);
// leituras a cada `step` min, terminando em T0, com o valor dado por f(minutos antes de T0)
const series = (step, count, f) => Array.from({ length: count }, (_, i) => {
    const ago = (count - 1 - i) * step;
    return { timeMs: T0 - ago * MIN, val: Math.round(f(ago)) };
});

Deno.test('faixas da seta: 1, 2 e 3 mg/dL por minuto, para cima e para baixo', () => {
    assert.equal(directionFromRate(0), 'Flat');
    assert.equal(directionFromRate(0.99), 'Flat');
    assert.equal(directionFromRate(-0.99), 'Flat');
    assert.equal(directionFromRate(1), 'FortyFiveUp');
    assert.equal(directionFromRate(-1.5), 'FortyFiveDown');
    assert.equal(directionFromRate(2.5), 'SingleUp');
    assert.equal(directionFromRate(-2), 'SingleDown');
    assert.equal(directionFromRate(3), 'DoubleUp');
    assert.equal(directionFromRate(-4), 'DoubleDown');
});

Deno.test('tendência: a queda de 126 para 91 em 20 min da produção (leituras de 4 em 4 min) é ↘, não →', () => {
    // 15:20 126 · 15:24 120 · 15:28 112 · 15:32 103 · 15:36 97 · 15:40 91
    const vals = [126, 120, 112, 103, 97, 91];
    const readings = vals.map((val, i) => ({ timeMs: T0 - (vals.length - 1 - i) * 4 * MIN, val }));
    const trend = computeTrend(readings);
    // as 3 últimas (103, 97, 91 em 8 min): 1,5 mg/dL por minuto, "desce devagar" (↘)
    assert.equal(trend.direction, 'FortyFiveDown');
    assert.equal(trend.count, 3);
    assert.ok(Math.abs(trend.rate + 1.5) < 0.01, String(trend.rate));
});

Deno.test('tendência: Dexcom de 5 em 5 min, subida constante de 1,5 mg/dL por minuto', () => {
    const trend = computeTrend(series(5, 6, ago => 150 - 1.5 * ago));
    assert.equal(trend.direction, 'FortyFiveUp');
    assert.ok(Math.abs(trend.rate - 1.5) < 0.1, String(trend.rate));
});

Deno.test('tendência: leituras de minuto em minuto com ruído não viram seta dupla', () => {
    // estável em 110, com ruído de ±6 alternado a cada minuto
    const trend = computeTrend(series(1, 30, ago => 110 + (ago % 2 ? 6 : -6)));
    assert.equal(trend.direction, 'Flat');
});

Deno.test('tendência: só as leituras recentes contam', () => {
    // subiu forte há meia hora e está parada nos últimos 15 min
    const readings = series(5, 10, ago => (ago > 15 ? 200 - 4 * (ago - 15) : 200));
    assert.equal(computeTrend(readings).direction, 'Flat');
});

Deno.test('tendência: sem leituras suficientes na janela, não calcula (vale a seta do uploader)', () => {
    assert.equal(computeTrend([]), null);
    assert.equal(computeTrend(null), null);
    // Libre 1 pelo leitor: de 15 em 15 min, só 2 leituras na janela
    assert.equal(computeTrend(series(15, 4, () => 120)), null);
    // 3 leituras, mas só 2 min de intervalo (o sensor voltou agora)
    assert.equal(computeTrend(series(1, 3, () => 120)), null);
    // buraco: a leitura de antes da falha está fora da janela
    assert.equal(computeTrend([{ timeMs: T0 - 40 * MIN, val: 100 }, { timeMs: T0 - 5 * MIN, val: 110 }, { timeMs: T0, val: 112 }]), null);
});

Deno.test('tendência: dois uploaders com leituras no mesmo minuto não atrapalham', () => {
    const one = series(5, 4, ago => 100 + 2.5 * ago);
    const both = [...one, ...one.map(r => ({ ...r, timeMs: r.timeMs - 30 * 1000 }))].sort((a, b) => a.timeMs - b.timeMs);
    assert.equal(computeTrend(both).direction, 'SingleDown');
});

Deno.test('tendência: a janela se ajusta à frequência do sensor', () => {
    const window = (step, count = 20) => {
        const tr = computeTrend(series(step, count, ago => 100 + ago));
        return tr && [tr.count, tr.spanMs / MIN];
    };
    assert.deepEqual(window(1), [5, 4]); // Libre 2 pelo Juggluco: 5 leituras, 4 min
    assert.deepEqual(window(2), [3, 4]); // Smart 2.0: 3 leituras, 4 min
    assert.deepEqual(window(4), [3, 8]); // Libre 2 pelo xDrip de 4 em 4 min
    assert.deepEqual(window(5), [3, 10]); // Sibionics, SmartGuide, Dexcom
    assert.equal(window(15), null); // Libre 1 por escaneamento: vale a seta do uploader
    // de 4,02 em 4,02 min, como chega da produção: 3 leituras
    const prod = Array.from({ length: 6 }, (_, i) => ({ timeMs: T0 - (5 - i) * 4.02 * MIN, val: 100 }));
    assert.equal(computeTrend(prod).count, 3);
});

Deno.test('tendência: sensor de 5 min com atraso ou uma leitura perdida ainda calcula (até 15 min)', () => {
    // atrasos de 1 min: 0, 6 e 12 min
    const late = [12, 6, 0].map(ago => ({ timeMs: T0 - ago * MIN, val: 150 - 2.5 * ago }));
    assert.equal(computeTrend(late).direction, 'SingleUp');
    // a de 10 min se perdeu: 0, 5 e 15 min
    const lost = [15, 5, 0].map(ago => ({ timeMs: T0 - ago * MIN, val: 150 + 2.5 * ago }));
    assert.equal(computeTrend(lost).direction, 'SingleDown');
    // duas perdidas: a de 20 min fica de fora
    assert.equal(computeTrend([20, 5, 0].map(ago => ({ timeMs: T0 - ago * MIN, val: 150 })))?.direction, undefined);
});

Deno.test('variação ao lado da seta: as mesmas leituras dela, e não as duas últimas', () => {
    // produção, 30/11: 126 às 18:03, pico de 148 às 18:07, 134 às 18:17 (a de 18:11 não chegou)
    const readings = [[14, 126], [10, 148], [0, 134]].map(([ago, val]) => ({ timeMs: T0 - ago * MIN, val }));
    const trend = computeTrend(readings);
    assert.equal(trend.direction, 'Flat');
    const change = trendChange(trend);
    assert.equal(change.min, 14);
    // estável e variação pequena e positiva (antes: "−14 em 10 min" ao lado de "Estável")
    assert.ok(change.mgdl > 0 && change.mgdl < 14, String(change.mgdl));
    // subida constante: a variação é a subida real do período
    const rising = trendChange(computeTrend(series(5, 6, ago => 150 - 2 * ago)));
    assert.deepEqual([Math.round(rising.mgdl), rising.min], [20, 10]);
});
