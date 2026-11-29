import assert from 'node:assert/strict';
import { annotate, weeklyDistribution, hourlyStats, summarize, percentiles } from '../app/js/stats.js';
import { setRanges } from '../app/js/config.js';
import { PROFILES } from '../app/js/profiles.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SP = makeClock('America/Sao_Paulo');
const at = (ms, val) => annotate({ val, timeMs: ms, date: new Date(ms) }, SP);

Deno.test('distribuição semanal: semanas de segunda a domingo, com início, fim e semanas parciais', () => {
    // 01/10/2026 é quinta-feira; período de 01/10 a 20/10 (terça)
    const start = SP.midnight(2026, 10, 1);
    const end = SP.midnight(2026, 10, 21) - 1;
    const readings = [];
    for (let t = start; t <= end; t += HOUR) readings.push(at(t, 120));
    const r = weeklyDistribution(readings, { start, end }, SP);
    assert.deepEqual(r.weeks.map(w => [w.startLabel, w.endLabel, w.partial]), [
        ['01/10/2026', '04/10/2026', true],   // quinta a domingo
        ['05/10/2026', '11/10/2026', false],
        ['12/10/2026', '18/10/2026', false],
        ['19/10/2026', '20/10/2026', true]    // segunda e terça
    ]);
    assert.deepEqual(r.weeks.map(w => w.count), [4 * 24, 7 * 24, 7 * 24, 2 * 24]);
    assert.equal(r.all.count, readings.length);
});

Deno.test('distribuição semanal: % hipo/alvo/hiper pelo perfil, DP, quartis e média', () => {
    const start = SP.midnight(2026, 10, 5); // segunda
    const end = start + 7 * DAY - 1;
    const values = [50, 60, 100, 120, 150, 170, 200, 260];
    const readings = values.map((v, i) => at(start + i * HOUR, v));
    try {
        setRanges(PROFILES.adult.ranges);
        const w = weeklyDistribution(readings, { start, end }, SP).weeks[0];
        const s = summarize(values);
        assert.equal(w.hypo, 25);   // 50 e 60 (< 70, inclui < 54)
        assert.equal(w.target, 50); // 100, 120, 150, 170
        assert.equal(w.hyper, 25);  // 200 e 260 (> 180, inclui > 250)
        assert.equal(w.mean, s.mean);
        assert.equal(w.sd, s.sd);
        assert.deepEqual([w.q25, w.q75], percentiles(values, [25, 75]));
        setRanges(PROFILES.pregnancyT1.ranges);
        const p = weeklyDistribution(readings, { start, end }, SP).weeks[0];
        assert.equal(p.hypo, 25);   // < 63
        assert.equal(p.hyper, 50);  // > 140: 150, 170, 200, 260
    } finally {
        setRanges(PROFILES.adult.ranges);
    }
});

Deno.test('estatísticas por hora: leituras, média, mín, quartis, mediana, máx e DP', () => {
    const start = SP.midnight(2026, 10, 5);
    const values = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210];
    const readings = values.map((v, i) => at(start + 3 * HOUR + i * 5 * MIN, v)); // 03:00–03:55
    const hours = hourlyStats(readings);
    assert.equal(hours.length, 24);
    const h3 = hours[3];
    const s = summarize(values);
    assert.equal(h3.hour, 3);
    assert.equal(h3.count, 12);
    assert.equal(h3.mean, s.mean);
    assert.equal(h3.min, 100);
    assert.equal(h3.max, 210);
    assert.equal(h3.median, 155);
    assert.deepEqual([h3.q25, h3.q75], percentiles(values, [25, 75]));
    assert.equal(h3.sd, s.sd);
    assert.equal(hours[0].count, 0);
    assert.equal(hours[0].mean, null);
    assert.equal(hours[0].median, null);
});

Deno.test('distribuição semanal: com a semana começando no domingo (pt-BR), de domingo a sábado', () => {
    const start = SP.midnight(2026, 10, 1); // quinta
    const end = SP.midnight(2026, 10, 21) - 1; // terça, 20/10
    const readings = [];
    for (let t = start; t <= end; t += HOUR) readings.push(at(t, 120));
    const r = weeklyDistribution(readings, { start, end }, SP, 0);
    assert.deepEqual(r.weeks.map(w => [w.startLabel, w.endLabel, w.partial]), [
        ['01/10/2026', '03/10/2026', true],   // quinta a sábado
        ['04/10/2026', '10/10/2026', false],
        ['11/10/2026', '17/10/2026', false],
        ['18/10/2026', '20/10/2026', true]    // domingo a terça
    ]);
});
