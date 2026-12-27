// tests/live_chart.test.js
import assert from 'node:assert/strict';
import { chartWindow, windowStart, liveWindow, liveRange, treatmentMarkers, markerGroups, tickStepMinutes, liveHours, historyStart, fetchHours, gapLimit, withGaps } from '../app/js/liveChart.js';

const MIN = 60 * 1000;
const NOW = Date.UTC(2026, 10, 1, 15, 0);
const at = ms => new Date(ms).toISOString();
const every = (stepMin, fromMin) => Array.from({ length: fromMin / stepMin + 1 }, (_, i) => ({ timeMs: NOW - fromMin * MIN + i * stepMin * MIN, val: 150 }));

Deno.test('gráfico ao vivo: 3 horas de leituras, seja o sensor de 1 ou de 5 min', () => {
    const oneMin = chartWindow(every(1, 300));
    assert.equal(oneMin.length, 181);
    assert.equal(oneMin[0].timeMs, NOW - 180 * MIN);
    assert.equal(chartWindow(every(5, 300)).length, 37);
    assert.deepEqual(chartWindow([]), []);
});

Deno.test('gráfico ao vivo: escala segue a glicose e sempre mostra a faixa-alvo', () => {
    const ranges = { low: 70, high: 180 };
    // glicose entre 160 e 185: de 40 a 220, não mais 40 a 350
    assert.deepEqual(liveRange([160, 185], ranges), { min: 40, max: 220 });
    // alta: acompanha (300 → 340)
    assert.deepEqual(liveRange([120, 300], ranges), { min: 40, max: 340 });
    // baixa: o piso é 40
    assert.deepEqual(liveRange([45, 120], ranges), { min: 40, max: 220 });
    // teto de 400
    assert.deepEqual(liveRange([390, 420], ranges), { min: 40, max: 400 });
    assert.deepEqual(liveRange([], ranges), { min: 40, max: 220 });
    // alvo mais alto (gestação não; ex.: 100–250): o piso sobe
    assert.deepEqual(liveRange([150], { low: 100, high: 250 }), { min: 80, max: 280 });
});

Deno.test('gráfico ao vivo: bolus e carboidratos da janela, em cima da curva, sem microbolus', () => {
    const readings = [{ timeMs: NOW - 60 * MIN, val: 100 }, { timeMs: NOW - 50 * MIN, val: 120 }, { timeMs: NOW, val: 180 }];
    const treatments = [
        { eventType: 'Meal Bolus', insulin: 4, carbs: 40, created_at: at(NOW - 55 * MIN) },
        { eventType: 'Correction Bolus', insulin: 0.3, isSMB: true, created_at: at(NOW - 20 * MIN) },
        { eventType: 'Correction Bolus', insulin: 1.5, created_at: at(NOW - 4 * 60 * MIN) }, // fora da janela
        { eventType: 'Carb Correction', carbs: 15, created_at: at(NOW - 10 * MIN) },
        { eventType: 'Note', notes: 'x', created_at: at(NOW - 5 * MIN) }
    ];
    assert.deepEqual(treatmentMarkers(treatments, readings, NOW - 180 * MIN, NOW), [
        { kind: 'bolus', amount: 4, timeMs: NOW - 55 * MIN, y: 110 },
        { kind: 'carbs', amount: 40, timeMs: NOW - 55 * MIN, y: 110 },
        { kind: 'carbs', amount: 15, timeMs: NOW - 10 * MIN, y: 168 }
    ]);
});

Deno.test('gráfico ao vivo: bolus e carboidratos a menos de 10 min viram um rótulo só', () => {
    const groups = markerGroups([
        { kind: 'bolus', amount: 4, timeMs: NOW - 120 * MIN, y: 130 },
        { kind: 'carbs', amount: 40, timeMs: NOW - 115 * MIN, y: 135 },
        { kind: 'bolus', amount: 1.5, timeMs: NOW - 30 * MIN, y: 160 }
    ]);
    assert.equal(groups.length, 2);
    // carboidratos primeiro, como se diz: "40 g · 4 U"; fica acima da marca mais alta
    assert.deepEqual(groups[0], { text: '40 g · 4 U', timeMs: NOW - 117.5 * MIN, y: 135 });
    assert.deepEqual(groups[1], { text: '1,5 U', timeMs: NOW - 30 * MIN, y: 160 });
    // a janela conta a partir do primeiro do grupo: uma sequência longa não vira um rótulo só
    const chain = markerGroups([0, 8, 16].map(m => ({ kind: 'carbs', amount: 10, timeMs: NOW + m * MIN, y: 100 })));
    assert.deepEqual(chain.map(g => g.text), ['10 g · 10 g', '10 g']);
    assert.deepEqual(markerGroups([]), []);
});

Deno.test('gráfico ao vivo: marcas do eixo de tempo acompanham o período', () => {
    assert.equal(tickStepMinutes(3, false), 30);
    assert.equal(tickStepMinutes(3, true), 60);
    assert.equal(tickStepMinutes(6, false), 60);
    assert.equal(tickStepMinutes(6, true), 120);
    assert.equal(tickStepMinutes(12, false), 120);
    assert.equal(tickStepMinutes(12, true), 180);
    assert.equal(tickStepMinutes(24, false), 180);
    assert.equal(tickStepMinutes(24, true), 360);
});

Deno.test('gráfico ao vivo: período salvo é 3, 6, 12 ou 24 h; qualquer outra coisa vira 3', () => {
    assert.equal(liveHours('6'), 6);
    assert.equal(liveHours('12'), 12);
    assert.equal(liveHours('24'), 24);
    for (const bad of [null, '', '48', 'abc', '3.5']) assert.equal(liveHours(bad), 3);
});

Deno.test('gráfico ao vivo: histórico desde 00:00 ou 12 h atrás, o que vier antes, em meias horas', () => {
    const dayStart = Date.UTC(2026, 10, 1, 3, 0); // 00:00 em São Paulo
    // às 12:00 (15:00 UTC): 12 h atrás é exatamente 00:00
    assert.equal(historyStart(NOW, dayStart), dayStart);
    // às 08:10: 12 h atrás é 20:10 de ontem → 20:00 (meia hora redonda, endereço estável para o cache)
    const morning = Date.UTC(2026, 10, 1, 11, 10);
    assert.equal(historyStart(morning, dayStart), Date.UTC(2026, 10, 0, 23, 0));
    // às 22:00: 00:00 vem antes
    assert.equal(historyStart(Date.UTC(2026, 10, 2, 1, 0), dayStart), dayStart);
    // com o gráfico de 24 h: 24 h atrás (08:10 de ontem → 08:00)
    assert.equal(historyStart(morning, dayStart, 24), Date.UTC(2026, 9, 31, 11, 0));
});

Deno.test('gráfico ao vivo: só o período de 24 h busca mais do que 12 h de histórico', () => {
    assert.deepEqual([3, 6, 12, 24].map(fetchHours), [12, 12, 12, 24]);
});

Deno.test('linha da glicose: liga leituras a até 10 min; mais que isso, buraco (sensor de 1, 5 ou 15 min)', () => {
    const times = (step, n) => Array.from({ length: n }, (_, i) => i * step * MIN);
    assert.equal(gapLimit(times(5, 40)), 10 * MIN, '5 min: uma leitura perdida liga, duas não');
    assert.equal(gapLimit(times(1, 100)), 10 * MIN);
    assert.equal(gapLimit(times(15, 20)), 22.5 * MIN, '15 min: 1,5 vez o intervalo, senão nada se ligaria');
    assert.equal(gapLimit(times(60, 20)), 45 * MIN, 'no máximo 45 min');
    // um buraco grande e as duplicadas de um segundo uploader (30 s depois) não mudam o típico
    const mixed = [...times(5, 30), 30 * 5 * MIN + 60 * MIN, 0.5 * MIN, 60.5 * MIN].sort((a, b) => a - b);
    assert.equal(gapLimit(mixed), 10 * MIN);
    assert.equal(gapLimit([]), 10 * MIN);
    assert.equal(gapLimit([0]), 10 * MIN);
});

Deno.test('linha da glicose: ponto vazio em cada buraco, para o Chart.js interromper a linha', () => {
    const p = m => ({ x: m * MIN, y: 100 + m });
    const line = withGaps([p(0), p(5), p(15), p(20), p(40)], 7.5 * MIN);
    assert.deepEqual(line.map(q => q.y), [100, 105, null, 115, 120, null, 140]);
    assert.equal(line[2].x, 10 * MIN, 'no meio do buraco');
    assert.deepEqual(withGaps([p(0), p(5), p(10)], 7.5 * MIN), [p(0), p(5), p(10)], 'sem buraco, igual');
    assert.deepEqual(withGaps([], 7.5 * MIN), []);
});

Deno.test('gráfico do Tempo real: o eixo começa no início do período, mesmo com o sensor parado por horas', () => {
    const H = 60 * 60 * 1000;
    const at = h => ({ timeMs: Date.UTC(2026, 11, 3, 0) + h * H, val: 120 });
    // leituras até 01:00, nada até 05:30, e de 05:30 às 07:30 (a mais nova)
    const readings = [0, 0.5, 1, 5.5, 6, 6.5, 7, 7.5].map(at);
    const newest = at(7.5).timeMs;
    for (const hours of [3, 6, 12, 24]) {
        assert.equal(windowStart(readings, hours), newest - hours * H, `${hours} h`);
        assert.ok(chartWindow(readings, hours).every(r => r.timeMs >= newest - hours * H));
    }
    // o de 6 h não tem leitura entre 01:30 e 04:30, mas começa às 01:30, não às 05:30 como o de 3 h
    assert.equal(chartWindow(readings, 6)[0].timeMs, chartWindow(readings, 3)[0].timeMs);
    assert.notEqual(windowStart(readings, 6), windowStart(readings, 3));
    assert.ok(Number.isNaN(windowStart([], 3)));
});

Deno.test('gráfico do Tempo real: sem leituras novas, o eixo segue o horário atual, e o vazio aparece', () => {
    const H = 60 * MIN;
    // leituras até 2h37 atrás (o sensor foi reiniciado e nada mais chegou)
    const readings = every(1, 600).map(r => ({ ...r, timeMs: r.timeMs - 157 * MIN }));
    for (const hours of [3, 6, 12, 24]) {
        assert.deepEqual(liveWindow({ hours, now: NOW }), { min: NOW - hours * H, max: NOW + 30 * MIN }, `${hours} h`);
    }
    const { min } = liveWindow({ hours: 3, now: NOW });
    assert.equal(chartWindow(readings, 3, NOW).length, 24); // só os 23 min que ainda cabem nas 3 h
    assert.ok(chartWindow(readings, 3, NOW).every(r => r.timeMs >= min));
    // com a projeção, vai até o fim dela
    assert.equal(liveWindow({ hours: 3, now: NOW, end: NOW + 88 * MIN }).max, NOW + 88 * MIN);
    // parado há mais tempo que o período: nenhuma leitura, mas o eixo continua o de agora
    assert.deepEqual(chartWindow(readings, 3, NOW + 5 * H), []);
});

Deno.test('marcas do gráfico: um bolus depois da última leitura aparece na altura dela', () => {
    const old = [{ timeMs: NOW - 200 * MIN, val: 148 }];
    const marks = treatmentMarkers([{ insulin: 6.5, carbs: 41.6, created_at: at(NOW - 40 * MIN) }], old, NOW - 180 * MIN, NOW);
    assert.deepEqual(marks.map(m => [m.kind, m.amount, m.y]), [['bolus', 6.5, 148], ['carbs', 41.6, 148]]);
});
