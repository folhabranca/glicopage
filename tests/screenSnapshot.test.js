import assert from 'node:assert/strict';
import { packScreen, usableScreen, R, SCREEN_MAX_AGE_MS } from '../app/js/screenSnapshot.js';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const entry = (min, sgv) => ({ _id: `e${min}`, date: NOW - min * 60000, dateString: new Date(NOW - min * 60000).toISOString(), sgv, direction: 'Flat', device: 'xDrip', noise: 1, filtered: 1, unfiltered: 1, rssi: 100 });
const results = () => {
    const r = Array.from({ length: 11 }, () => ({ ok: true, value: {} }));
    r[R.status] = { ok: true, value: { version: '15.0.3', settings: { units: 'mg/dl' } } };
    r[R.auth] = { ok: true, value: { message: { canRead: true } } };
    r[R.entries] = { ok: true, value: [entry(0, 120), entry(5, 118)] };
    r[R.db] = { ok: true, value: { dbsize: { dataPercentage: 40 } } };
    r[R.day] = { ok: true, value: [entry(60, 100)] };
    r[R.cob] = { ok: false, error: new Error('sem') };
    r[R.treatments] = { ok: true, value: [{ insulin: 2, created_at: new Date(NOW).toISOString() }] };
    return r;
};

Deno.test('packScreen: guarda as respostas da tela, sem credencial nem banco, e só o que a tela usa das leituras', () => {
    const snap = packScreen(results(), NOW);
    assert.equal(snap.v, 1);
    assert.equal(snap.at, NOW);
    assert.equal(snap.results.length, 11);
    assert.deepEqual(snap.results[R.auth], { ok: false });
    assert.deepEqual(snap.results[R.db], { ok: false });
    assert.deepEqual(snap.results[R.cob], { ok: false }); // sem o objeto de erro
    assert.deepEqual(Object.keys(snap.results[R.entries].value[0]).sort(), ['date', 'dateString', 'direction', 'sgv']);
    assert.equal(snap.results[R.day].value[0].sgv, 100);
    assert.deepEqual(snap.results[R.treatments], results()[R.treatments]);
    assert.equal(snap.results[R.status].value.settings.units, 'mg/dl');
});

Deno.test('packScreen: sem status ou sem leituras, não há foto', () => {
    const noStatus = results(); noStatus[R.status] = { ok: false };
    const noEntries = results(); noEntries[R.entries] = { ok: true, value: [] };
    const failed = results(); failed[R.entries] = { ok: false };
    for (const r of [noStatus, noEntries, failed, null]) assert.equal(packScreen(r, NOW), null);
});

Deno.test('usableScreen: até 12 h, no formato de agora e não do futuro', () => {
    const snap = packScreen(results(), NOW);
    assert.equal(usableScreen(snap, NOW + 60000), true);
    assert.equal(usableScreen(snap, NOW + SCREEN_MAX_AGE_MS), true);
    assert.equal(usableScreen(snap, NOW + SCREEN_MAX_AGE_MS + 1), false);
    assert.equal(usableScreen(snap, NOW - 60000), false); // relógio voltou
    assert.equal(usableScreen({ ...snap, v: 0 }, NOW), false);
    assert.equal(usableScreen({ ...snap, results: snap.results.slice(1) }, NOW), false);
    assert.equal(usableScreen(null, NOW), false);
});
