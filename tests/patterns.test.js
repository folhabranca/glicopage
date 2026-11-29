// tests/patterns.test.js
import assert from 'node:assert/strict';
import { glucosePatterns } from '../app/js/patterns.js';
import { makeClock } from '../app/js/clock.js';

const SP = makeClock('America/Sao_Paulo'); // UTC-3
// dia d de novembro de 2026, hora local h
const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h + 3, m);
const days = n => Array.from({ length: n }, (_, i) => {
    const key = `2026-11-${String(i + 1).padStart(2, '0')}`;
    return { key, label: `${String(i + 1).padStart(2, '0')}/11/2026`, shortLabel: `${String(i + 1).padStart(2, '0')}/11` };
});
const ev = start => ({ start, last: start + 20 * 60000, durationMin: 25 });

Deno.test('padrões: baixas de madrugada em 4 de 14 dias, com os dias e os eventos de cada um', () => {
    const hypo = [ev(at(2, 3)), ev(at(2, 4, 30)), ev(at(5, 2)), ev(at(9, 5)), ev(at(12, 1)), ev(at(7, 14))];
    const { patterns, more, need } = glucosePatterns({ events: { hypo, veryHigh: [] }, days: days(14), clock: SP });
    assert.equal(need, 4); // 25% de 14 = 3,5 → 4 dias
    assert.equal(patterns.length, 1);
    assert.equal(more, 0);
    const [p] = patterns;
    assert.deepEqual([p.kind, p.period, p.dayCount, p.totalDays, p.events], ['low', 'night', 4, 14, 5]);
    assert.deepEqual(p.days.map(d => [d.key, d.events]), [['2026-11-02', 2], ['2026-11-05', 1], ['2026-11-09', 1], ['2026-11-12', 1]]);
    assert.equal(p.days[0].label, '02/11/2026');
});

Deno.test('padrões: pelo menos 3 dias, mesmo em período curto; o evento conta no pedaço do dia em que começou', () => {
    // 7 dias: 25% = 1,75 → o mínimo é 3 dias. Às 11:50 é manhã, mesmo terminando à tarde.
    const veryHigh = [ev(at(1, 11, 50)), ev(at(3, 9)), ev(at(4, 7))];
    const two = glucosePatterns({ events: { hypo: [], veryHigh: veryHigh.slice(0, 2) }, days: days(7), clock: SP });
    assert.equal(two.patterns.length, 0);
    const three = glucosePatterns({ events: { hypo: [], veryHigh }, days: days(7), clock: SP });
    assert.deepEqual(three.patterns.map(p => [p.kind, p.period, p.dayCount]), [['high', 'morning', 3]]);
});

Deno.test('padrões: baixas primeiro, depois mais dias; no máximo 4, com quantos ficaram de fora', () => {
    const spread = (h, n) => Array.from({ length: n }, (_, i) => ev(at(i + 1, h)));
    const events = {
        hypo: [...spread(3, 3), ...spread(16, 4)],
        veryHigh: [...spread(8, 6), ...spread(20, 5), ...spread(13, 3)]
    };
    const { patterns, more } = glucosePatterns({ events, days: days(10), clock: SP });
    assert.deepEqual(patterns.map(p => `${p.kind}:${p.period}:${p.dayCount}`), ['low:afternoon:4', 'low:night:3', 'high:morning:6', 'high:evening:5']);
    assert.equal(more, 1);
});

Deno.test('padrões: evento num dia sem leituras na lista é ignorado', () => {
    const hypo = [ev(at(20, 3)), ev(at(21, 3)), ev(at(22, 3))];
    assert.equal(glucosePatterns({ events: { hypo, veryHigh: [] }, days: days(7), clock: SP }).patterns.length, 0);
});

Deno.test('padrões: em período longo, a exigência não passa de um quarto de 30 dias, e depois é 10% dos dias', () => {
    const need = n => glucosePatterns({ events: { hypo: [], veryHigh: [] }, days: days(n), clock: SP }).need;
    assert.deepEqual([7, 14, 30, 31, 60, 90].map(need), [3, 4, 8, 8, 8, 9]);
});
