import assert from 'node:assert/strict';
import { fetchPeriodData } from '../app/js/periodData.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 9, 1);

// Nightscout falso: leituras e tratamentos vazios, perfis fixos; `failTreatments` derruba os tratamentos
function client({ failTreatments = false } = {}) {
    const calls = [];
    return {
        calls,
        getJson(path) {
            calls.push(path);
            if (path.startsWith('/api/v1/treatments.json') && failTreatments) return Promise.reject(Object.assign(new Error('sem permissão'), { status: 403 }));
            if (path.startsWith('/api/v1/profile.json')) return Promise.resolve([{ defaultProfile: 'P' }]);
            return Promise.resolve([]);
        }
    };
}

Deno.test('período: leituras, tratamentos e perfis juntos, com o progresso indo até 100%', async () => {
    const c = client();
    const seen = [];
    let extraArg;
    const r = await fetchPeriodData(c, { start: T0, end: T0 + 14 * DAY - 1, onProgress: f => seen.push(f), afterTreatments: t => { extraArg = t; return Promise.resolve('ok'); } });
    assert.deepEqual(r.entries.entries, []);
    assert.deepEqual(r.treatments.treatments, []);
    assert.deepEqual(r.profiles, [{ defaultProfile: 'P' }]);
    assert.equal(r.extra, 'ok');
    assert.deepEqual(extraArg, r.treatments);
    assert.equal(seen[seen.length - 1], 1);
    assert.ok(c.calls.some(p => p.startsWith('/api/v1/entries/sgv.json')));
});

Deno.test('período: tratamentos negados (403) voltam null, sem impedir as leituras', async () => {
    const seen = [];
    const r = await fetchPeriodData(client({ failTreatments: true }), { start: T0, end: T0 + DAY - 1, onProgress: f => seen.push(f) });
    assert.equal(r.treatments, null);
    assert.deepEqual(r.entries.entries, []);
    assert.equal(seen[seen.length - 1], 1);
});
