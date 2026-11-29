// Registros do período e de que cada cartão depende (app/js/dataCheck.js)
import assert from 'node:assert/strict';
import { dataInventory, cardStatus } from '../app/js/dataCheck.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 1);
const at = (day, h) => START + day * DAY + h * 3600 * 1000;
const iso = ms => new Date(ms).toISOString();
const dayKey = ms => new Date(ms).toISOString().slice(0, 10);
const base = { coverage: 90, profileBasal: true, sensorContext: { meters: [], sensorStarts: [] }, startMs: START, endMs: START + 10 * DAY - 1, days: 10, dayKey };
// Refeição com bolus em cada um dos `n` primeiros dias
const meals = n => Array.from({ length: n }, (_, d) => [
    { carbs: 50, created_at: iso(at(d, 12)) }, { insulin: 5, created_at: iso(at(d, 12)) }
]).flat();

Deno.test('registros: carboidratos e bolus de rotina são suficientes; poucos dias, incompletos; nenhum, ausentes', () => {
    assert.deepEqual(['carbs', 'bolus'].map(k => dataInventory({ ...base, treatments: meals(8) }).items[k].status), ['ok', 'ok']);
    const few = dataInventory({ ...base, treatments: meals(3) });
    assert.deepEqual([few.items.carbs.status, few.items.carbs.count, few.items.carbs.days], ['partial', 3, 3]);
    assert.equal(dataInventory({ ...base, treatments: [] }).items.carbs.status, 'missing');
});

Deno.test('registros: bolus sem carboidratos nos mesmos dias indica carboidratos não registrados', () => {
    const tr = [...meals(4), ...Array.from({ length: 6 }, (_, d) => ({ insulin: 4, created_at: iso(at(d + 4, 13)) }))];
    const inv = dataInventory({ ...base, treatments: tr });
    assert.equal(inv.items.carbs.status, 'partial');
    assert.equal(inv.items.carbs.gap, 6);
    assert.equal(inv.items.bolus.status, 'ok');
});

Deno.test('registros: refeições sem bolus indicam bolus não registrados (com loop, não)', () => {
    const tr = [...meals(8), ...Array.from({ length: 8 }, (_, d) => ({ carbs: 30, created_at: iso(at(d, 19)) })),
        ...Array.from({ length: 8 }, (_, d) => ({ carbs: 30, created_at: iso(at(d, 16)) }))];
    assert.equal(dataInventory({ ...base, treatments: tr }).items.bolus.status, 'partial');
    assert.equal(dataInventory({ ...base, treatments: tr, loop: true }).items.bolus.status, 'ok');
});

Deno.test('registros: microbolus do loop não contam como bolus; glicemia de dedo, trocas, basal e locais', () => {
    const inv = dataInventory({
        ...base, profileBasal: false, treatments: [{ insulin: 0.3, isSMB: true, created_at: iso(at(0, 3)) }],
        sensorContext: { meters: [1, 2], sensorStarts: [at(-3, 9)] }
    });
    assert.deepEqual([inv.items.bolus.status, inv.items.basal.status, inv.items.meters.status, inv.items.sensorChanges.status, inv.items.sites.status],
        ['missing', 'missing', 'partial', 'ok', 'missing']);
    assert.equal(dataInventory({ ...base, coverage: 40, treatments: [] }).items.readings.status, 'partial');
});

Deno.test('registros: sem os tratamentos (busca falhou), o que depende deles fica "não baixado"', () => {
    const inv = dataInventory({ ...base, treatments: null });
    assert.deepEqual(['carbs', 'bolus', 'sites'].map(k => inv.items[k].status), ['unknown', 'unknown', 'unknown']);
    assert.equal(inv.items.readings.status, 'ok');
});

Deno.test('cartões: falta o registro, poucos dados, registro incompleto ou suficiente', () => {
    const inventory = dataInventory({ ...base, treatments: meals(3) });
    assert.deepEqual(cardStatus({ count: 10, min: 5, needs: ['sites'], inventory }), { status: 'missing', lacking: 'sites' });
    assert.equal(cardStatus({ count: 2, min: 5, needs: ['carbs'], inventory }).status, 'few');
    assert.deepEqual(cardStatus({ count: 9, min: 5, needs: ['carbs'], inventory }), { status: 'unreliable', lacking: null, weak: ['carbs'] });
    const good = dataInventory({ ...base, treatments: meals(9) });
    assert.equal(cardStatus({ count: 9, min: 5, needs: ['carbs'], soft: ['bolus'], inventory: good }).status, 'ok');
    assert.equal(cardStatus({ count: 9, min: 5, needs: ['carbs'], soft: ['meters'], inventory: good }).status, 'unreliable');
});

Deno.test('cartões: o aviso de registro incompleto diz qual registro e o que falta', async () => {
    const { weakText } = await import('../app/js/ui/dataCheckCard.js');
    const tr = [...meals(4), ...Array.from({ length: 6 }, (_, d) => ({ insulin: 4, created_at: iso(at(d + 4, 13)) }))];
    const inventory = dataInventory({ ...base, profileBasal: false, treatments: tr, sensorContext: { meters: [1, 2], sensorStarts: [] } });
    assert.equal(weakText('carbs', inventory), '6 dias com bolus e sem carboidrato registrado');
    assert.equal(weakText('basal', inventory), 'sem basal no perfil');
    assert.equal(weakText('meters', inventory), 'só 2 glicemias de dedo (mínimo 5)');
    assert.equal(weakText('sensorChanges', inventory), 'nenhuma troca de sensor registrada');
    const few = dataInventory({ ...base, treatments: meals(3) });
    assert.equal(weakText('bolus', few), 'bolus registrados em só 3 de 10 dias');
});
