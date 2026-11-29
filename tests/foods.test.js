// tests/foods.test.js
import assert from 'node:assert/strict';
import { TACO_FOODS, FOOD_SOURCE } from '../app/js/data/foods.js';

Deno.test('alimentos: todos da TACO, com id único e valores válidos', () => {
    assert.match(FOOD_SOURCE, /TACO/);
    assert.ok(TACO_FOODS.length >= 100);
    const ids = new Set();
    for (const f of TACO_FOODS) {
        assert.ok(Number.isInteger(f.taco) && f.taco >= 1 && f.taco <= 597, f.id);
        assert.ok(!ids.has(f.id), `id repetido: ${f.id}`);
        ids.add(f.id);
        assert.ok(f.name && f.tacoName && f.category, f.id);
        const { carbs, prot, fat, fiber } = f.per100g;
        for (const v of [carbs, prot, fat]) assert.ok(Number.isFinite(v) && v >= 0, f.id);
        assert.ok(fiber === null || (Number.isFinite(fiber) && fiber >= 0), f.id);
        assert.ok(carbs + prot + fat <= 100, f.id);
        for (const p of f.portions || []) assert.ok(p.label && p.g > 0, f.id);
    }
});

Deno.test('alimentos: valores conferidos à mão na TACO (4ª ed.)', () => {
    const per = n => TACO_FOODS.find(f => f.taco === n).per100g;
    assert.deepEqual(per(3), { prot: 2.5, fat: 0.2, carbs: 28.1, fiber: 1.6 });   // arroz tipo 1, cozido
    assert.deepEqual(per(561), { prot: 4.8, fat: 0.5, carbs: 13.6, fiber: 8.5 }); // feijão carioca, cozido
    assert.deepEqual(per(53), { prot: 8.0, fat: 3.1, carbs: 58.6, fiber: 2.3 });  // pão francês
});

Deno.test('alimentos: bebidas têm medida por volume (copo, lata ou garrafa)', () => {
    const drinks = TACO_FOODS.filter(f => f.category === 'Bebidas' || /^suco_|^leite_achocolatado$|^bebida_soja$/.test(f.id));
    assert.ok(drinks.length >= 9);
    for (const f of drinks) assert.ok((f.portions || []).some(p => /mL/.test(p.label)), f.id);
});

Deno.test('alimentos do IBGE: pratos prontos com código, nome e fonte, valores válidos e sem repetição', async () => {
    const { IBGE_FOODS, IBGE_SOURCE } = await import('../app/js/data/foods-ibge.js');
    assert.match(IBGE_SOURCE, /IBGE.*POF 2008-2009/);
    assert.ok(IBGE_FOODS.length >= 40);
    const plain = t => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const ids = new Set(TACO_FOODS.map(f => f.id));
    const names = new Set(TACO_FOODS.map(f => plain(f.name)));
    const values = new Set();
    for (const f of IBGE_FOODS) {
        assert.match(f.ibge, /^\d{7}$/, f.id);
        assert.ok(f.ibgeName && f.ibgeRef && f.name && f.category, f.id);
        // nenhum id nem nome repetido, nem com a TACO
        assert.ok(!ids.has(f.id), `id repetido: ${f.id}`);
        ids.add(f.id);
        assert.ok(!names.has(plain(f.name)), `nome repetido: ${f.name}`);
        names.add(plain(f.name));
        const { carbs, prot, fat, fiber } = f.per100g;
        for (const v of [carbs, prot, fat, fiber]) assert.ok(Number.isFinite(v) && v >= 0, f.id);
        assert.ok(carbs + prot + fat <= 100, f.id);
        // a curadoria junta os itens que o IBGE repete com outro nome (mesmos valores)
        const key = `${carbs}|${prot}|${fat}`;
        assert.ok(!values.has(key), `mesmos valores de outro item: ${f.id}`);
        values.add(key);
    }
    // conferidos à mão na Tabela 1 do IBGE
    const per = id => IBGE_FOODS.find(f => f.id === id).per100g;
    assert.deepEqual(per('pizza_calabresa'), { prot: 13.74, fat: 12.21, carbs: 29.51, fiber: 1.75 });
    assert.deepEqual(per('macarrao_tomate'), { prot: 3.5, fat: 1.92, carbs: 18.27, fiber: 1.46 });
});
