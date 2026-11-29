// tests/loop_usage.test.js
import assert from 'node:assert/strict';
import { loopUsage, isLoopStatus, fetchLoopStatus, LOOP_STOP_MS } from '../app/js/loopUsage.js';

const MIN = 60000;
const T0 = Date.UTC(2026, 10, 1);
const iso = ms => new Date(ms).toISOString();
const loopTreatments = [
    { eventType: 'Temp Basal', created_at: iso(T0 + 60 * MIN), duration: 30, rate: 0 },
    { eventType: 'Temp Basal', created_at: iso(T0 + 600 * MIN), duration: 30, rate: 1 },
    { eventType: 'Correction Bolus', insulin: 0.2, isSMB: true, created_at: iso(T0 + 700 * MIN) },
    { eventType: 'OpenAPS Offline', duration: 60, created_at: iso(T0 + 120 * MIN) },
    { eventType: 'OpenAPS Offline', duration: 60, created_at: iso(T0 + 150 * MIN) }, // sobrepõe: 90 min no total
    { eventType: 'Suspend Pump', created_at: iso(T0 + 300 * MIN) },
    { eventType: 'Resume Pump', created_at: iso(T0 + 345 * MIN) }
];

Deno.test('loop: status do AAPS, do Loop e do Trio contam; o do celular com o app do sensor, não', () => {
    assert.ok(isLoopStatus({ device: 'openaps://samsung SM-A515F' }));
    assert.ok(isLoopStatus({ device: 'loop://iPhone' }));
    assert.ok(isLoopStatus({ device: 'Trio' }));
    assert.ok(!isLoopStatus({ device: 'xDrip-DexcomG6' }));
    assert.ok(!isLoopStatus({ device: 'Juggluco' }));
    assert.ok(!isLoopStatus({}));
});

Deno.test('loop: sem loop nos registros, nada', () => {
    assert.equal(loopUsage({ statusTimes: [], treatments: [{ eventType: 'Meal Bolus', insulin: 3, created_at: iso(T0) }], start: T0, end: T0 + 1440 * MIN }), null);
});

Deno.test('loop: tempo ativo, paradas (também no começo e no fim), loop desligado e bomba suspensa', () => {
    const start = T0, end = T0 + 1440 * MIN;
    // status a cada 5 min de 00:00 a 23:00, sem os das 06:00 às 07:00 (parada de 65 min)
    const statusTimes = [];
    for (let m = 0; m < 23 * 60; m += 5) if (m <= 360 || m >= 425) statusTimes.push(T0 + m * MIN);
    statusTimes.push(T0 + 100 * MIN); // repetido: conta uma vez
    const u = loopUsage({ statusTimes, treatments: loopTreatments, start, end });
    // paradas: 06:00 → 07:05 (65 min) e 22:55 → 24:00 (65 min)
    assert.equal(u.status.stops, 2);
    assert.equal(u.status.stoppedMin, 130);
    assert.equal(u.status.longest.minutes, 65);
    assert.ok(Math.abs(u.status.activePct - (100 - 130 / 1440 * 100)) < 1e-9);
    assert.deepEqual(u.offline, { count: 2, minutes: 90 });
    assert.deepEqual(u.suspend, { count: 1, minutes: 45 });
    assert.equal(u.tempBasalsPerDay, 2);
    assert.equal(u.smbPerDay, 1);
});

Deno.test('loop: sem os status (API v3 indisponível), o resto continua', () => {
    const u = loopUsage({ statusTimes: null, treatments: loopTreatments, start: T0, end: T0 + 1440 * MIN });
    assert.equal(u.status, null);
    assert.equal(u.offline.count, 2);
});

Deno.test('loop: intervalo de até 20 min entre status não é parada', () => {
    const times = [T0, T0 + LOOP_STOP_MS, T0 + 2 * LOOP_STOP_MS];
    const u = loopUsage({ statusTimes: times, treatments: loopTreatments, start: T0, end: T0 + 2 * LOOP_STOP_MS + 1 });
    assert.equal(u.status.stops, 0);
});

Deno.test('loop: busca pela API v3 só data e aparelho, um pedido por dia, continuando além de 1000', async () => {
    const calls = [];
    const day = 24 * 60 * MIN;
    const docs = Array.from({ length: 5 }, (_, i) => ({ created_at: iso(T0 + i * 5 * MIN), device: i % 2 ? 'xDrip' : 'openaps://Pixel' }));
    const client = {
        getJson: path => {
            calls.push(path);
            if (path.includes('created_at$gt=')) return Promise.resolve({ status: 200, result: docs.slice(3) });
            if (path.includes(`created_at$gte=${iso(T0)}`)) return Promise.resolve({ status: 200, result: docs.slice(0, 3) });
            return Promise.resolve([]);
        }
    };
    const times = await fetchLoopStatus(client, T0, T0 + 2 * day, { limit: 3 });
    assert.deepEqual(times, [T0, T0 + 10 * MIN, T0 + 20 * MIN]);
    assert.ok(calls.every(p => p.startsWith('/api/v3/devicestatus?') && p.includes('fields=created_at,date,device')));
    assert.equal(calls.length, 3); // dia 1 (2 páginas) e dia 2
    assert.ok(calls.some(p => p.includes(`created_at$gt=${docs[2].created_at}`)));
});
