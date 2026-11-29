// tests/occasional.test.js
import assert from 'node:assert/strict';
import { createOccasional, treatmentWindows, isNewTreatment } from '../app/js/occasional.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

Deno.test('ocasional: guarda a resposta por cliente até vencer; falha não fica guardada', async () => {
    let now = 0;
    const occasional = createOccasional(() => now);
    const clientA = {};
    const clientB = {};
    let calls = 0;
    const load = () => { calls++; return Promise.resolve(calls); };

    assert.deepEqual(await occasional(clientA, 'db', 3 * HOUR, load), { ok: true, value: 1 });
    now = 2 * HOUR;
    assert.deepEqual(await occasional(clientA, 'db', 3 * HOUR, load), { ok: true, value: 1 });
    // outro Nightscout: busca de novo
    assert.deepEqual(await occasional(clientB, 'db', 3 * HOUR, load), { ok: true, value: 2 });
    now = 3 * HOUR + 1;
    assert.deepEqual(await occasional(clientA, 'db', 3 * HOUR, load), { ok: true, value: 3 });

    // falha: a próxima chamada tenta de novo, sem esperar as 3 h
    const fail = () => Promise.reject(new Error('rede'));
    assert.equal((await occasional(clientA, 'auth', 3 * HOUR, fail)).ok, false);
    assert.deepEqual(await occasional(clientA, 'auth', 3 * HOUR, () => Promise.resolve('ok')), { ok: true, value: 'ok' });

    // esquecer: tudo é buscado de novo (troca de Nightscout, recarregar)
    occasional.forget();
    assert.deepEqual(await occasional(clientA, 'db', 3 * HOUR, load), { ok: true, value: 4 });
});

Deno.test('ocasional: chamadas em paralelo esperam a mesma busca', async () => {
    const occasional = createOccasional(() => 0);
    const client = {};
    let calls = 0;
    const load = () => { calls++; return new Promise(r => setTimeout(() => r('x'), 5)); };
    await Promise.all([occasional(client, 'k', HOUR, load), occasional(client, 'k', HOUR, load)]);
    assert.equal(calls, 1);
});

Deno.test('tratamentos ao vivo: trecho antigo em meias horas redondas (cache) e as últimas 2 h frescas', () => {
    const dayStart = Date.UTC(2026, 10, 2, 3, 0); // 00:00 em São Paulo
    // 10:47 local (13:47 UTC): 24 h atrás é ontem 10:47 → 10:30; as 2 h frescas começam 08:30
    const now = Date.UTC(2026, 10, 2, 13, 47);
    assert.deepEqual(treatmentWindows(now, dayStart), { since: Date.UTC(2026, 10, 1, 13, 30), boundary: Date.UTC(2026, 10, 2, 11, 30) });
    // 23:50 local: 24 h atrás (ontem 23:50 → 23:30) ainda vem antes de 00:00 de hoje
    const late = Date.UTC(2026, 10, 3, 2, 50);
    assert.equal(treatmentWindows(late, dayStart).since, Date.UTC(2026, 10, 2, 2, 30));
    // com o gráfico de 24 h: 30 h atrás (ontem 04:47 → 04:30), para a insulina que ainda age no começo dele
    assert.equal(treatmentWindows(now, dayStart, 24).since, Date.UTC(2026, 10, 1, 7, 30));
    // o endereço do trecho antigo fica igual durante a meia hora
    assert.deepEqual(treatmentWindows(now + 10 * MIN, dayStart), treatmentWindows(now, dayStart));
});

Deno.test('isNewTreatment: o tratamento mais novo do Nightscout ainda não está na tela', () => {
    const known = [{ _id: 'a', eventType: 'Meal Bolus', created_at: '2026-11-17T12:00:00Z' }, { eventType: 'Note', created_at: '2026-11-17T11:00:00Z' }];
    assert.equal(isNewTreatment({ _id: 'b', eventType: 'Correction Bolus', created_at: '2026-11-17T12:05:00Z' }, known), true);
    assert.equal(isNewTreatment({ _id: 'a', eventType: 'Meal Bolus', created_at: '2026-11-17T12:00:00Z' }, known), false);
    // sem _id: pelo horário e tipo
    assert.equal(isNewTreatment({ eventType: 'Note', created_at: '2026-11-17T11:00:00Z' }, known), false);
    assert.equal(isNewTreatment({ eventType: 'Note', created_at: '2026-11-17T11:30:00Z' }, known), true);
    // nada no Nightscout, ou a busca completa falhou: nada a comparar
    assert.equal(isNewTreatment(null, known), false);
    assert.equal(isNewTreatment({ _id: 'b' }, null), false);
    // a tela ainda sem tratamentos: o primeiro é novo
    assert.equal(isNewTreatment({ _id: 'b' }, []), true);
});
