import assert from 'node:assert/strict';
import {
    mean, sd, percentiles, gmi, normalizeEntries, detectInterval, dedupeReadings,
    sensorCoverage, summarize, localISODate, reportPeriod, periodDates, groupByDay,
    hourlyProfile, recentSlope, annotate, gri
} from '../app/js/stats.js';
import { makeClock, isValidTimeZone } from '../app/js/clock.js';

const MIN = 60 * 1000;
const T0 = new Date(2026, 9, 1, 0, 0, 0).getTime(); // 01/10/2026 00:00 local

// Série a cada `step` minutos com os valores dados
function series(values, step = 5, start = T0) {
    return values.map((val, i) => annotate({ val, timeMs: start + i * step * MIN, date: new Date(start + i * step * MIN) }));
}

Deno.test('mean, sd e percentis', () => {
    assert.equal(mean([1, 2, 3, 4]), 2.5);
    assert.ok(Number.isNaN(mean([])));
    assert.equal(sd([2, 4, 4, 4, 5, 5, 7, 9]), 2);
    assert.deepEqual(percentiles([10, 20, 30, 40, 50], [0, 25, 50, 100]), [10, 20, 30, 50]);
    assert.deepEqual(percentiles([3, 1, 2], [50]), [2]); // ordena numericamente
    assert.deepEqual(percentiles([100, 9, 20], [50]), [20]);
});

Deno.test('GMI pela fórmula de Bergenstal', () => {
    assert.equal(gmi(154).toFixed(2), '6.99');
});

Deno.test('normalizeEntries filtra inválidos e ordena', () => {
    const out = normalizeEntries([
        { sgv: 120, date: T0 + 10 * MIN },
        { sgv: 'abc', date: T0 },
        { sgv: 100, date: T0 },
        { mbg: 90, date: T0 },
        null
    ]);
    assert.deepEqual(out.map(r => r.val), [100, 120]);
});

Deno.test('detectInterval reconhece 1, 5 e 15 minutos', () => {
    assert.equal(detectInterval(series([1, 2, 3, 4, 5], 1)), 1 * MIN);
    assert.equal(detectInterval(series([1, 2, 3, 4, 5], 5)), 5 * MIN);
    assert.equal(detectInterval(series([1, 2, 3, 4, 5], 15)), 15 * MIN);
});

Deno.test('dedupeReadings remove envios duplicados de dois uploaders', () => {
    const base = series([100, 105, 110, 115], 5);
    const dup = [...base, annotate({ val: 101, timeMs: base[0].timeMs + 40 * 1000, date: new Date(base[0].timeMs + 40 * 1000) })]
        .sort((a, b) => a.timeMs - b.timeMs);
    assert.equal(dedupeReadings(dup).length, 4);
    // leituras de 1 minuto legítimas são preservadas
    assert.equal(dedupeReadings(series([1, 2, 3, 4, 5, 6], 1)).length, 6);
});

Deno.test('dedupeReadings: intervalo que muda no período (1 min num dia, 4 min nos outros) preserva as leituras reais', () => {
    const DAY = 24 * 60 * MIN;
    const fast = series(new Array(24 * 60).fill(100), 1);                   // dia 1: a cada 1 min
    const slow = series(new Array(6 * 24 * 15).fill(100), 4, T0 + DAY);     // dias 2–7: a cada 4 min
    const dup = annotate({ val: 101, timeMs: slow[10].timeMs + 40 * 1000, date: new Date(slow[10].timeMs + 40 * 1000) });
    const all = [...fast, ...slow, dup].sort((a, b) => a.timeMs - b.timeMs);
    // no período todo o intervalo típico é 4 min; antes a janela de 96 s apagava os dias de 1 min
    assert.equal(dedupeReadings(all).length, fast.length + slow.length);
});

Deno.test('sensorCoverage respeita o intervalo do sensor', () => {
    const day5 = series(new Array(288).fill(100), 5);
    assert.ok(sensorCoverage(day5, T0, T0 + 24 * 60 * MIN - 1) > 99);
    const day15 = series(new Array(96).fill(100), 15);
    assert.ok(sensorCoverage(day15, T0, T0 + 24 * 60 * MIN - 1) > 99); // antes daria ~33%
    const half = series(new Array(144).fill(100), 5);
    assert.equal(Math.round(sensorCoverage(half, T0, T0 + 24 * 60 * MIN - 1, 5 * MIN)), 50);
});

Deno.test('sensorCoverage: intervalo que muda no período (2 min e depois 4 min) conta o sensor inteiro', () => {
    const first = series(new Array(360).fill(100), 2); // 12 h de 2 em 2 min
    const second = series(new Array(180).fill(100), 4, T0 + 12 * 60 * MIN); // 12 h de 4 em 4 min
    const all = [...first, ...second];
    // o intervalo detectado é 2 min (mediana): contar leituras daria 540 ÷ 720 = 75%
    assert.ok(sensorCoverage(all, T0, T0 + 24 * 60 * MIN - 1) > 99);
    // um buraco de 1 h no meio aparece
    const hole = all.filter(r => r.timeMs < T0 + 6 * 60 * MIN || r.timeMs >= T0 + 7 * 60 * MIN);
    assert.equal(Math.round(sensorCoverage(hole, T0, T0 + 24 * 60 * MIN - 1)), 96);
    // sensor de 1 min com leituras faltando aqui e ali continua ativo
    const sparse = series(new Array(1440).fill(100), 1).filter((_, i) => i % 3 !== 0);
    assert.ok(sensorCoverage(sparse, T0, T0 + 24 * 60 * MIN - 1) > 99);
});

Deno.test('summarize calcula faixas do consenso', () => {
    const s = summarize([50, 60, 100, 150, 200, 300]);
    assert.equal(s.count, 6);
    assert.equal(Math.round(s.pct.veryLow * 6 / 100), 1);
    assert.equal(Math.round(s.pct.low * 6 / 100), 1);
    assert.equal(Math.round(s.pct.target * 6 / 100), 2);
    assert.equal(Math.round(s.pct.high * 6 / 100), 1);
    assert.equal(Math.round(s.pct.veryHigh * 6 / 100), 1);
    assert.equal(Math.round(s.pct.tight * 6 / 100), 1); // só 100 está em 70–140
    assert.equal(s.min, 50);
    assert.equal(s.max, 300);
});

Deno.test('localISODate não sofre com fuso horário (21h no Brasil)', () => {
    assert.equal(localISODate(new Date(2026, 9, 12, 23, 30)), '2026-10-12');
    assert.equal(localISODate(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
});

Deno.test('reportPeriod: atalhos e personalizado', () => {
    const now = new Date(2026, 9, 12, 22, 7).getTime();
    const p = reportPeriod({ days: 14, now });
    assert.equal(new Date(p.start).getDate(), 29);          // 29/09 00:00
    assert.equal(new Date(p.start).getHours(), 0);
    assert.equal(p.days, 14);
    const c = reportPeriod({ customStart: '2026-10-09', customEnd: '2026-10-12' });
    assert.equal(c.days, 4);
    assert.equal(new Date(c.start).getDate(), 9);
    assert.equal(new Date(c.end).getDate(), 12);
    assert.throws(() => reportPeriod({ customStart: '2026-10-12', customEnd: '2026-10-01' }), /depois da final/);
    assert.throws(() => reportPeriod({ customStart: '2026-01-01', customEnd: '2026-10-01' }), /90 dias/);
    assert.throws(() => reportPeriod({}), /data inicial e a final/);
});

Deno.test('periodDates: datas do atalho para o período personalizado (mesmo intervalo)', () => {
    const now = new Date(2026, 9, 12, 22, 7).getTime();
    assert.deepEqual(periodDates(14, { now }), { start: '2026-09-29', end: '2026-10-12' });
    assert.deepEqual(periodDates(1, { now }), { start: '2026-10-12', end: '2026-10-12' });
    const d = periodDates(7, { now });
    assert.equal(reportPeriod({ customStart: d.start, customEnd: d.end }).start, reportPeriod({ days: 7, now }).start);
    // No fuso do paciente: 02:30 UTC já é dia 12 em Tóquio
    assert.deepEqual(periodDates(3, { now: Date.UTC(2026, 9, 12, 2, 30), clock: makeClock('Asia/Tokyo') }), { start: '2026-10-10', end: '2026-10-12' });
});

Deno.test('groupByDay agrupa pelo dia local em ordem', () => {
    const r = series(new Array(300).fill(120), 5); // passa da meia-noite
    const days = groupByDay(r);
    assert.equal(days.length, 2);
    assert.equal(days[0].key, '2026-10-01');
    assert.equal(days[0].count, 288);
});

Deno.test('hourlyProfile calcula percentis por hora', () => {
    const r = series([100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210], 5);
    const hours = hourlyProfile(r);
    assert.equal(hours[0].count, 12);
    assert.equal(hours[0].p50, 155);
    assert.equal(hours[1].count, 0);
    assert.equal(hours[1].p50, null);
});

Deno.test('recentSlope por regressão linear', () => {
    const r = series([100, 110, 120, 130], 5); // +2 mg/dL/min
    assert.equal(recentSlope(r).toFixed(2), '2.00');
    assert.equal(recentSlope(series([100])), 0);
});

Deno.test('GRI: fórmula e zonas', () => {
    const perfect = gri({ veryLow: 0, low: 0, target: 100, high: 0, veryHigh: 0 });
    assert.equal(perfect.value, 0);
    assert.equal(perfect.zone, 'A');
    // 1% <54, 3% 54-69, 20% 181-250, 5% >250 → hipo 3,4; hiper 15 → GRI 34,2 (zona B)
    const g = gri({ veryLow: 1, low: 3, target: 71, high: 20, veryHigh: 5 });
    assert.equal(g.value.toFixed(1), '34.2');
    assert.equal(g.zone, 'B');
    // para leigos: nível em palavras e a parte do risco que vem das hipoglicemias
    assert.equal(g.label, 'baixo');
    assert.equal(g.hypoShare.toFixed(0), '30'); // 3 × 3,4 = 10,2 de 34,2
    assert.equal(perfect.label, 'muito baixo');
    assert.equal(perfect.hypoShare, 0);
    assert.equal(gri({ veryLow: 22, low: 0, target: 78, high: 0, veryHigh: 0 }).label, 'alto');
    assert.equal(gri({ veryLow: 40, low: 0, target: 0, high: 0, veryHigh: 60 }).value, 100);
});

Deno.test('fuso do paciente: horas e dias no fuso do perfil', () => {
    assert.equal(isValidTimeZone('America/Sao_Paulo'), true);
    assert.equal(isValidTimeZone('Marte/Olimpo'), false);
    const t = Date.UTC(2026, 9, 12, 2, 30); // 12/10 02:30 UTC
    const sp = makeClock('America/Sao_Paulo'); // UTC-3 → 11/10 23:30
    const tk = makeClock('Asia/Tokyo');        // UTC+9 → 12/10 11:30
    assert.equal(sp.parts(t).hour, 23);
    assert.equal(sp.dayKey(t), '2026-10-11');
    assert.equal(tk.parts(t).hour, 11);
    assert.equal(tk.dayKey(t), '2026-10-12');
    assert.equal(tk.timeLabel(t), '11:30');
    assert.equal(sp.dateTimeLabel(t), '11/10/2026 23:30');
    assert.equal(sp.midnight(2026, 10, 12), Date.UTC(2026, 9, 12, 3, 0));
    const r = normalizeEntries([{ sgv: 100, date: t }], tk)[0];
    assert.equal(r.hour, 11);
    assert.equal(r.weekday, 1); // segunda-feira em Tóquio
});

Deno.test('fuso com horário de verão (Nova York)', () => {
    const ny = makeClock('America/New_York');
    // 08/03/2026: relógio pula de 02:00 para 03:00; o dia tem 23 h
    assert.equal(ny.midnight(2026, 3, 9) - ny.midnight(2026, 3, 8), 23 * 60 * MIN);
    assert.equal(ny.parts(Date.UTC(2026, 2, 8, 7, 30)).hour, 3); // 07:30 UTC = 03:30 EDT
});

Deno.test('reportPeriod usa a meia-noite do fuso do paciente', () => {
    const tk = makeClock('Asia/Tokyo');
    const now = Date.UTC(2026, 9, 12, 2, 30);
    const p = reportPeriod({ days: 1, now, clock: tk });
    assert.equal(p.start, Date.UTC(2026, 9, 11, 15, 0)); // 12/10 00:00 em Tóquio
    const c = reportPeriod({ customStart: '2026-10-01', customEnd: '2026-10-01', clock: tk });
    assert.equal(c.end - c.start, 24 * 60 * MIN - 1);
});
