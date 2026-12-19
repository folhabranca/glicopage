import assert from 'node:assert/strict';
import { planFetch, mergeReadings, packHistory, REFETCH_MS } from '../app/js/historyStore.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const END = Date.parse('2026-12-19T12:00:00Z');
const START = END - 30 * DAY;

const stored = (from, to, every = 5 * MIN) => {
    const times = [], vals = [];
    for (let t = from; t <= to; t += every) { times.push(t); vals.push(100 + (t / MIN) % 50); }
    return packHistory({ times, vals }, from, to);
};

Deno.test('planFetch: sem nada guardado, formato antigo ou guardado velho demais, busca os 30 dias', () => {
    assert.deepEqual(planFetch(null, START, END), { full: true, from: START });
    assert.deepEqual(planFetch({ ...stored(START - DAY, END - HOUR), v: 0 }, START, END), { full: true, from: START });
    // guardado há 31 dias: acaba antes do início do período
    assert.deepEqual(planFetch(stored(START - 2 * DAY, START - DAY), START, END), { full: true, from: START });
    // guardado no futuro (relógio mudou): não confia
    assert.equal(planFetch(stored(START, END + DAY), START, END).full, true);
});

Deno.test('planFetch: com o guardado de ontem, busca só das 12 h antes do fim dele para cá', () => {
    const s = stored(START - DAY, END - DAY);
    assert.deepEqual(planFetch(s, START, END), { full: false, from: END - DAY - REFETCH_MS });
    // guardado de há 30 min: as últimas 12 h
    assert.deepEqual(planFetch(stored(START - 30 * MIN, END - 30 * MIN), START, END), { full: false, from: END - 30 * MIN - REFETCH_MS });
});

Deno.test('mergeReadings: o trecho buscado de novo vem só das leituras novas; fora do período sai; sem repetidas', () => {
    const s = packHistory({ times: [START - HOUR, START + HOUR, START + 2 * HOUR, START + 3 * HOUR], vals: [90, 100, 110, 120] }, START - DAY, START + 3 * HOUR);
    const from = START + 2 * HOUR;
    const fresh = [
        { timeMs: START + 3 * HOUR, val: 125 }, // corrigida no Nightscout
        { timeMs: START + 2 * HOUR + 30 * MIN, val: 115 }, // chegou atrasada
        { timeMs: START + 4 * HOUR, val: 130 },
        { timeMs: START + 4 * HOUR, val: 130 }, // repetida
        { timeMs: START + HOUR, val: 999 } // antes de `from`: fica a guardada
    ];
    const m = mergeReadings(s, fresh, from, START);
    assert.deepEqual(m.times, [START + HOUR, START + 2 * HOUR + 30 * MIN, START + 3 * HOUR, START + 4 * HOUR]);
    assert.deepEqual(m.vals, [100, 115, 125, 130]);
});

Deno.test('mergeReadings sem guardado e packHistory: só o que chegou, em formato compacto', () => {
    const m = mergeReadings(null, [{ timeMs: START + 2 * MIN, val: 80 }, { timeMs: START + MIN, val: 70 }], START, START);
    assert.deepEqual(m, { times: [START + MIN, START + 2 * MIN], vals: [70, 80] });
    const p = packHistory(m, START, END);
    assert.ok(p.times instanceof Float64Array && p.vals instanceof Uint16Array);
    assert.equal(p.v, 1);
});
