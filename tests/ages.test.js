// tests/ages.test.js
import assert from 'node:assert/strict';
import { deviceAges, AGE_EVENTS, ageText } from '../app/js/ages.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 1, 15, 0);
const at = ms => new Date(ms).toISOString();

Deno.test('tempo de uso: o do Nightscout vale primeiro (plugins sage, cage, bage)', () => {
    // as idades dos plugins vêm em horas (bage também)
    const props = { sage: { min: 'Sensor Start', 'Sensor Start': { found: true, age: 36 } }, cage: { found: true, age: 50 }, bage: { found: true, age: 12 } };
    assert.deepEqual(deviceAges({ props, changes: {}, now: NOW }), {
        sensor: { days: 1.5, source: 'nightscout' }, cannula: { days: 50 / 24, source: 'nightscout' }, battery: { days: 0.5, source: 'nightscout' }
    });
});

Deno.test('tempo de uso: sem os plugins, pela troca mais recente registrada', () => {
    const changes = {
        sensor: [{ eventType: 'Sensor Start', created_at: at(NOW - 72 * HOUR) }, { eventType: 'Sensor Change', created_at: at(NOW - 12 * HOUR) }],
        cannula: [{ eventType: 'Site Change', created_at: at(NOW - 48 * HOUR) }],
        battery: []
    };
    assert.deepEqual(deviceAges({ props: {}, changes, now: NOW }), {
        sensor: { days: 0.5, source: 'registro' }, cannula: { days: 2, source: 'registro' }, battery: null
    });
});

Deno.test('tempo de uso: sem plugin e sem registro, nada (a linha some)', () => {
    assert.deepEqual(deviceAges({ props: { cage: { found: false } }, changes: {}, now: NOW }), { sensor: null, cannula: null, battery: null });
});

Deno.test('tempo de uso: eventos procurados, como nos plugins do Nightscout', () => {
    assert.deepEqual(AGE_EVENTS, { sensor: ['Sensor Start', 'Sensor Change'], cannula: ['Site Change'], battery: ['Pump Battery Change'] });
});

Deno.test('tempo de uso em dias e horas: "10 dias e 15 horas", singular, só dias e só horas', () => {
    assert.equal(ageText(10 + 15 / 24), '10 dias e 15 horas');
    assert.equal(ageText(1 + 1 / 24), '1 dia e 1 hora');
    assert.equal(ageText(2), '2 dias');
    assert.equal(ageText(5 / 24), '5 horas');
    assert.equal(ageText(23.6 / 24), '1 dia'); // 23,6 h arredonda para 24 h
    assert.equal(ageText(0), '0 horas');
});
