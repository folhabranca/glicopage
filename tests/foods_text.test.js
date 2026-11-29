// tests/foods_text.test.js
import assert from 'node:assert/strict';
import { TACO_FOODS } from '../app/js/data/foods.js';
import { IBGE_FOODS } from '../app/js/data/foods-ibge.js';
import en from '../app/js/data/foods-text/en.js';
import es from '../app/js/data/foods-text/es.js';
import fr from '../app/js/data/foods-text/fr.js';
import ptPT from '../app/js/data/foods-text/pt-PT.js';
import { localizeFoods, searchFoods, FOODS, FOOD_TEXT_LOCALES } from '../app/js/ui/carbs.js';
import { LOCALE_NAMES, SOURCE_LOCALE } from '../app/js/i18n.js';

const ALL = [...TACO_FOODS, ...IBGE_FOODS];
const categories = new Set(ALL.map(f => f.category));
const labels = new Set(ALL.flatMap(f => (f.portions || []).map(p => p.label)));

for (const [code, text] of Object.entries({ en, es, fr })) {
    Deno.test(`alimentos em ${code}: todo nome, categoria e medida caseira traduzidos, e nada sobrando`, () => {
        for (const f of ALL) assert.ok(text.names[f.id]?.trim(), `${code}: sem nome para ${f.id}`);
        assert.deepEqual(Object.keys(text.names).sort(), ALL.map(f => f.id).sort());
        assert.deepEqual(Object.keys(text.categories).sort(), [...categories].sort());
        assert.deepEqual(Object.keys(text.portions).sort(), [...labels].sort());
        // dois alimentos com o mesmo nome confundiriam a escolha
        const names = Object.values(text.names);
        assert.equal(new Set(names).size, names.length, `${code}: nomes repetidos`);
    });
}

Deno.test('alimentos em francês: espaço fino inseparável antes de : ; ? ! %', () => {
    for (const v of [...Object.values(fr.names), ...Object.values(fr.categories), ...Object.values(fr.portions)]) {
        assert.ok(!/ [:;?!%]/.test(v), v);
    }
});

Deno.test('alimentos em pt-PT: só o que muda, com ids, categorias e medidas que existem', () => {
    for (const id of Object.keys(ptPT.names)) assert.ok(ALL.some(f => f.id === id), id);
    for (const c of Object.keys(ptPT.categories)) assert.ok(categories.has(c), c);
    for (const l of Object.keys(ptPT.portions)) assert.ok(labels.has(l), l);
    for (const [id, name] of Object.entries(ptPT.names)) assert.notEqual(name, ALL.find(f => f.id === id).name, id);
});

Deno.test('localizeFoods: nome, categoria e medida no idioma; valores e ordem iguais; sem texto, o original', () => {
    const list = localizeFoods(FOODS, en);
    const bread = list.find(f => f.id === 'pao_frances');
    assert.equal(bread.name, en.names.pao_frances);
    assert.equal(bread.ptName, 'Pão francês');
    assert.equal(bread.category, 'Cereais, pães e massas');
    assert.equal(bread.categoryText, 'Grains, breads and pasta');
    assert.equal(bread.portions[0].label, 'unit');
    assert.equal(bread.portions[0].g, 50);
    assert.deepEqual(bread.per100g, FOODS.find(f => f.id === 'pao_frances').per100g);
    assert.deepEqual(list.map(f => f.id), FOODS.map(f => f.id));
    const same = localizeFoods(FOODS, null).find(f => f.id === 'pao_frances');
    assert.equal(same.name, 'Pão francês');
    assert.equal(same.categoryText, same.category);
    // pt-PT: só os que mudam
    const pt = localizeFoods(FOODS, ptPT);
    assert.equal(pt.find(f => f.id === 'abacaxi').name, 'Ananás');
    assert.equal(pt.find(f => f.id === 'arroz_branco').name, 'Arroz branco, cozido');
});

Deno.test('busca de alimentos traduzidos: pelo nome no idioma e pelo nome em português', () => {
    const list = localizeFoods(FOODS, en);
    assert.equal(searchFoods(list, 'cheese bread')[0].id, 'pao_queijo');
    assert.equal(searchFoods(list, 'pao de queijo')[0].id, 'pao_queijo');
    assert.ok(searchFoods(list, 'pineapple').some(f => f.id === 'abacaxi'));
    assert.ok(searchFoods(list, 'abacaxi').some(f => f.id === 'abacaxi'));
    // pela categoria traduzida
    assert.ok(searchFoods(list, 'soups').some(f => f.id === 'canja'));
});

Deno.test('alimentos: todo idioma da página, menos o pt-BR, tem o arquivo de texto', () => {
    assert.deepEqual([...FOOD_TEXT_LOCALES].sort(), Object.keys(LOCALE_NAMES).filter(c => c !== SOURCE_LOCALE).sort());
});
