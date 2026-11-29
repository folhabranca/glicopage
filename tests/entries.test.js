import assert from 'node:assert/strict';
import { fetchEntries, combineProgress } from '../app/js/entries.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const T0 = Date.UTC(2026, 6, 1);

// Servidor falso: uma leitura a cada `stepMs`, respeitando `count` como o Nightscout
// (devolve as MAIS RECENTES quando corta)
function server({ stepMs = 5 * MIN, fail = () => false } = {}) {
    const calls = [];
    const getChunk = (s, e, count) => {
        calls.push([s, e]);
        const err = fail(s, e, calls.length);
        if (err) return Promise.reject(err);
        const out = [];
        for (let t = Math.ceil(s / stepMs) * stepMs; t <= e; t += stepMs) out.push({ date: t, sgv: 100 });
        return Promise.resolve(out.slice(-count));
    };
    return { getChunk, calls };
}

Deno.test('90 dias = 13 requisições de 7 dias', async () => {
    const { getChunk, calls } = server();
    const r = await fetchEntries(getChunk, T0, T0 + 90 * DAY - 1);
    assert.equal(calls.length, 13);
    assert.equal(r.entries.length, 90 * 288);
    assert.deepEqual(r.failed, []);
});

Deno.test('resposta cheia é dividida: nada se perde com sensor de 1 min', async () => {
    const { getChunk } = server({ stepMs: 30 * 1000 }); // 2 uploaders × 1 min = 1 registro a cada 30 s
    const r = await fetchEntries(getChunk, T0, T0 + 7 * DAY - 1);
    assert.equal(r.entries.length, 7 * 2880);
    assert.deepEqual(r.truncated, []);
    const times = r.entries.map(e => e.date);
    assert.equal(new Set(times).size, times.length);
    assert.equal(Math.min(...times), T0); // o começo do período não foi cortado
});

Deno.test('falha temporária é repetida', async () => {
    const { getChunk, calls } = server({ fail: (_s, _e, n) => (n === 1 ? new Error('timeout') : null) });
    const r = await fetchEntries(getChunk, T0, T0 + DAY - 1, { retryDelayMs: 1 });
    assert.equal(r.entries.length, 288);
    assert.equal(calls.length, 2);
    assert.deepEqual(r.failed, []);
});

Deno.test('falha persistente vira lacuna informada, o resto é usado', async () => {
    const bad = T0 + 7 * DAY;
    const { getChunk } = server({ fail: s => (s === bad ? new Error('HTTP 502') : null) });
    const r = await fetchEntries(getChunk, T0, T0 + 14 * DAY - 1, { retryDelayMs: 1 });
    assert.equal(r.entries.length, 7 * 288);
    assert.equal(r.failed.length, 1);
    assert.equal(r.failed[0].start, bad);
});

Deno.test('credencial inválida interrompe tudo', async () => {
    const { getChunk } = server({ fail: () => Object.assign(new Error('401'), { status: 401 }) });
    await assert.rejects(fetchEntries(getChunk, T0, T0 + 14 * DAY - 1, { retryDelayMs: 1 }), /401/);
});

Deno.test('cancelamento interrompe e não faz novas requisições', async () => {
    const controller = new AbortController();
    const { getChunk, calls } = server();
    const slow = (...args) => new Promise(r => setTimeout(() => r(getChunk(...args)), 20));
    const p = fetchEntries(slow, T0, T0 + 90 * DAY - 1, { signal: controller.signal, concurrency: 1 });
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(p, /cancelada/);
    assert.ok(calls.length < 13);
});

Deno.test('progresso: sobe sempre, conta a parte do período já baixada e termina em 1, mesmo com divisões', async () => {
    const { getChunk } = server({ stepMs: MIN }); // 1 min: 7 dias passam de 5000 e são divididos
    const seen = [];
    await fetchEntries(getChunk, T0, T0 + 20 * DAY - 1, { onProgress: f => seen.push(f), concurrency: 1 });
    assert.ok(seen.length > 3);
    assert.ok(seen.every((f, i) => f > 0 && f <= 1 && (i === 0 || f >= seen[i - 1])));
    assert.equal(seen[seen.length - 1], 1);
});

Deno.test('progresso: partes com pesos diferentes viram uma fração só', () => {
    const seen = [];
    const parts = combineProgress({ entries: 3, treatments: 1 }, f => seen.push(f));
    parts.entries(0.5);
    parts.treatments(1);
    parts.entries(1);
    assert.deepEqual(seen, [0.375, 0.625, 1]);
});
