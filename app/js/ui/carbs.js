// Contador de carboidratos da refeição, com UGP (Unidade de Gordura e Proteína).
import { dec, decAuto, parseDecimal } from '../units.js';
import { TACO_FOODS } from '../data/foods.js';
import { IBGE_FOODS } from '../data/foods-ibge.js';
import { $, h, local } from '../dom.js';
import { t, locale } from '../i18n.js';
import { timeControl, setTreatmentTime } from './careportal.js';

const FAVORITES_KEY = 'glc.favorites';

// Os alimentos do contador: a TACO e, para pratos prontos, lanches e salgados que ela não tem, uma
// seleção do IBGE (POF 2008-2009). Cada um com a fonte, mostrada ao escolher.
export const FOODS = [...TACO_FOODS.map(f => ({ ...f, source: 'TACO' })), ...IBGE_FOODS.map(f => ({ ...f, source: 'IBGE' }))];
// Nos outros idiomas, o nome, a categoria e as medidas caseiras vêm de data/foods-text/<idioma>.js
// (os valores são os mesmos). `ptName` guarda o nome em português, para a busca achar pelos dois;
// `category` fica em português (é a chave da ordem) e `categoryText` é o que aparece.
export function localizeFoods(foods, text) {
    return foods.map(f => ({
        ...f,
        ptName: f.name,
        name: text?.names?.[f.id] ?? f.name,
        categoryText: text?.categories?.[f.category] ?? f.category,
        ...(f.portions ? { portions: f.portions.map(p => ({ ...p, label: text?.portions?.[p.label] ?? p.label })) } : {})
    }));
}
let foods = localizeFoods(FOODS, null);

// nomes das tabelas de alimentos (não se traduzem)
const SOURCE_TEXT = { TACO: 'TACO (NEPA/Unicamp)', IBGE: 'IBGE (POF 2008-2009)' };

// Ordem das categorias na lista: as da TACO, com as de pratos do IBGE logo depois dos salgados
function categoryOrder(foods) {
    const taco = [...new Set(foods.filter(f => f.source === 'TACO').map(f => f.category))];
    const extra = [...new Set(foods.map(f => f.category))].filter(c => !taco.includes(c));
    const at = taco.indexOf('Salgados e pratos prontos') + 1 || taco.length;
    return [...taco.slice(0, at), ...extra, ...taco.slice(at)];
}
let meal = [];

// Porção de um alimento da TACO: quantidade em gramas ou numa medida caseira ({ label, g })
export function portion(food, qty, measure = null) {
    const grams = measure ? qty * measure.g : qty;
    const carbs = food.per100g.carbs * grams / 100;
    const prot = food.per100g.prot * grams / 100;
    const fat = food.per100g.fat * grams / 100;
    const one = v => Math.round(v * 10) / 10;
    return {
        name: food.name, qty, unit: measure ? measure.label : 'g', grams: one(grams),
        carbs: one(carbs), prot: one(prot), fat: one(fat), kcal: Math.round(carbs * 4 + prot * 4 + fat * 9)
    };
}

// Totais e UGP: 1 UGP = 100 kcal de proteína + gordura (Pańkowska)
export function totals(items) {
    const t = items.reduce((acc, i) => ({
        carbs: acc.carbs + i.carbs, prot: acc.prot + i.prot, fat: acc.fat + i.fat, kcal: acc.kcal + i.kcal
    }), { carbs: 0, prot: 0, fat: 0, kcal: 0 });
    t.ugp = (t.prot * 4 + t.fat * 9) / 100;
    return t;
}

// Busca de alimento: sem acento nem diferença de maiúsculas, e cada palavra digitada precisa aparecer
// no nome (no idioma da página ou em português), no nome da TACO ou na categoria ("feijao preto", "pao queijo"). Vazio: todos. Os que
// começam com o que foi digitado vêm primeiro; o resto, na ordem da tabela.
const plain = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function searchFoods(foods, query) {
    const words = plain(query).split(/\s+/).filter(Boolean);
    if (!words.length) return foods;
    const hits = foods.filter(f => {
        const text = plain(`${f.name} ${f.ptName || ''} ${f.tacoName || f.ibgeName || ''} ${f.category} ${f.categoryText || ''}`);
        return words.every(w => text.includes(w));
    });
    const starts = plain(query).trim();
    return [...hits.filter(f => plain(f.name).startsWith(starts)), ...hits.filter(f => !plain(f.name).startsWith(starts))];
}

const measureOf = (food, value) => (value === 'g' ? null : food?.portions?.[Number(value)] ?? null);
const currentFood = () => foods.find(f => f.id === $('food-pick')?.value);
// "2 colher de sopa cheia (50 g)" ou "150 g"; favoritos antigos (sem grams) mostram qty + unit
const n = v => decAuto(v); // vírgula decimal, como no resto do app
const describeQty = item => (item.grams !== undefined && item.unit !== 'g' ? `${n(item.qty)} ${item.unit} (${n(item.grams)} g)` : `${n(item.qty)} ${item.unit}`);

function valueWithUnit(id, value, unit) {
    $(id)?.replaceChildren(`${value} `, h('span', { className: 'metric__unit' }, unit));
}

function updateEquivalence() {
    const food = currentFood();
    const qty = parseDecimal($('food-qty').value);
    $('food-unit').textContent = food && qty > 0
        ? t('carbs.equivalence', { grams: dec(portion(food, qty, measureOf(food, $('food-measure').value)).carbs, 1), source: SOURCE_TEXT[food.source] || food.source })
        : '';
}

function updateQtyDefault() {
    const measure = measureOf(currentFood(), $('food-measure').value);
    const qty = $('food-qty');
    qty.value = measure ? 1 : 100;
    updateEquivalence();
}

function update() {
    const list = $('meal-items');
    if (list) {
        list.replaceChildren(...(meal.length ? meal.map((item, index) => h('li', { className: 'meal-item' },
            h('div', {},
                h('div', { className: 'strong' }, item.name),
                h('div', { className: 'list__sub' }, t('carbs.itemLine', { qty: describeQty(item), carbs: n(item.carbs), prot: n(item.prot), fat: n(item.fat) }))),
            h('div', { className: 'row' },
                h('span', { className: 'num muted' }, `${item.kcal} kcal`),
                h('button', {
                    type: 'button', className: 'btn btn--ghost tone-bad', title: t('carbs.remove'), 'aria-label': t('carbs.removeItem', { name: item.name }),
                    onclick: () => { meal.splice(index, 1); update(); }
                }, '✕'))
        // o mesmo texto que o HTML traz de início
        )) : [h('li', { className: 'meal-item hint' }, t('ui.meal-items.adicione-alimentos-para-somar'))]));
    }

    const sum = totals(meal);
    valueWithUnit('meal-carbs', dec(sum.carbs, 1), 'g');
    valueWithUnit('meal-protein', dec(sum.prot, 1), 'g');
    valueWithUnit('meal-fat', dec(sum.fat, 1), 'g');
    valueWithUnit('meal-kcal', Math.round(sum.kcal), 'kcal');
    const panel = $('meal-fpu-panel');
    if (sum.ugp >= 1) {
        $('meal-fpu').textContent = dec(sum.ugp, 1);
        panel?.classList.remove('hidden');
    } else {
        panel?.classList.add('hidden');
    }
}

function favorites() {
    const list = local.getJson(FAVORITES_KEY, []);
    return Array.isArray(list) ? list : [];
}

function renderFavorites() {
    const container = $('fav-list');
    if (!container) return;
    const list = favorites();
    // os mesmos textos que o HTML traz de início
    const label = h('span', { className: 'field__label' }, t('ui.fav-list.favoritos'));
    if (!list.length) {
        container.replaceChildren(label, h('span', { className: 'hint' }, t('ui.fav-list.voce-ainda-nao-salvou')));
        return;
    }
    container.replaceChildren(label, ...list.map((fav, index) => h('button', {
        type: 'button',
        className: 'chip',
        onclick: () => {
            meal = structuredClone(fav.items || []);
            update();
        }
    },
        h('span', {}, fav.name),
        h('span', {
            className: 'chip__remove', title: t('carbs.deleteDish'),
            onclick: event => {
                event.stopPropagation();
                const next = favorites();
                next.splice(index, 1);
                local.setJson(FAVORITES_KEY, next);
                renderFavorites();
            }
        }, '✕'))));
}

function fillMeasures() {
    const food = currentFood();
    if (!food) return;
    $('food-measure').replaceChildren(h('option', { value: 'g' }, t('carbs.grams')),
        ...(food.portions || []).map((p, i) => h('option', { value: String(i) }, `${p.label} (≈ ${p.g} g)`)));
    $('food-measure').value = food.portions?.length ? '0' : 'g';
    updateQtyDefault();
}

let mealTime = null; // horário da refeição (campo do contador)
function exportToCareportal() {
    if (!meal.length) {
        alert(t('carbs.emptyMeal'));
        return;
    }
    const sum = totals(meal);
    const desc = meal.map(i => t('carbs.noteItem', { qty: describeQty(i), name: i.name, carbs: n(i.carbs) })).join(', ');
    $('treat-carbs').value = sum.carbs.toFixed(1);
    // horário da refeição escolhido no contador: vai para o campo Horário do formulário
    if (mealTime?.edited) setTreatmentTime(mealTime.chosen());
    mealTime?.reset();
    $('treat-notes').value = sum.ugp >= 1 ? t('carbs.noteMealUgp', { items: desc, ugp: dec(sum.ugp, 1) }) : t('carbs.noteMeal', { items: desc });
    const form = $('treat-form');
    if (form) {
        form.classList.add('flash');
        setTimeout(() => form.classList.remove('flash'), 1000);
    }
    $('treat-carbs').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// Lista de alimentos: todos, agrupados por categoria; com busca, só os encontrados, na ordem da
// busca, já com o primeiro escolhido
function fillFoods(query = '') {
    const select = $('food-pick');
    const found = searchFoods(foods, query);
    const searching = Boolean(plain(query).trim());
    $('food-add').disabled = !found.length;
    $('food-search-count').textContent = searching ? (found.length ? t('carbs.found', { count: found.length }) : t('carbs.noneFound')) : '';
    if (!found.length) {
        select.replaceChildren(h('option', { value: '' }, t('carbs.noFood')));
        $('food-measure').replaceChildren();
        $('food-unit').textContent = '';
        return;
    }
    if (searching) {
        select.replaceChildren(...found.map(food => h('option', { value: food.id }, `${food.name} — ${food.categoryText}`)));
    } else {
        const groups = new Map(categoryOrder(found).map(c => [c, h('optgroup', { label: found.find(f => f.category === c).categoryText })]));
        for (const food of found) groups.get(food.category).append(h('option', { value: food.id }, food.name));
        select.replaceChildren(...groups.values());
    }
    select.value = found[0].id;
    fillMeasures();
}

// Texto dos alimentos no idioma da página (o pt-BR é o da própria tabela; o pseudo-idioma de teste
// também fica com ele). Sem o arquivo, fica em português.
export const FOOD_TEXT_LOCALES = ['en', 'es', 'fr', 'pt-PT'];
async function loadFoodText(code) {
    if (!FOOD_TEXT_LOCALES.includes(code)) return null;
    try {
        return (await import(`../data/foods-text/${code}.js`)).default;
    } catch (err) {
        console.error(`[GlicoPage] alimentos em ${code} indisponíveis:`, err);
        return null;
    }
}

export function initMeal() {
    const select = $('food-pick');
    if (!select) return;
    const search = $('food-search');
    fillFoods();
    loadFoodText(locale()).then(text => {
        if (!text) return;
        foods = localizeFoods(FOODS, text);
        fillFoods(search?.value || '');
    });
    search?.addEventListener('input', () => fillFoods(search.value));
    // Enter na busca: vai para a quantidade, pronta para digitar
    search?.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if ($('food-add').disabled) return;
        $('food-qty').focus();
        $('food-qty').select();
    });
    select.addEventListener('change', fillMeasures);
    $('food-measure')?.addEventListener('change', updateQtyDefault);
    $('food-qty')?.addEventListener('input', updateEquivalence);

    $('food-add')?.addEventListener('click', () => {
        const qty = parseDecimal($('food-qty').value);
        const food = currentFood();
        if (!food || !(qty > 0)) {
            alert(t('carbs.badQty'));
            return;
        }
        meal.push(portion(food, qty, measureOf(food, $('food-measure').value)));
        update();
    });

    $('label-food-add')?.addEventListener('click', () => {
        const fields = ['label-food-name', 'label-food-carbs', 'label-food-protein', 'label-food-fat'].map($);
        const name = fields[0].value.trim();
        if (!name) {
            alert(t('carbs.nameFood'));
            return;
        }
        const [carbs, prot, fat] = fields.slice(1).map(f => parseDecimal(f.value) || 0);
        meal.push({ name: t('carbs.labelFood', { name }), qty: 1, unit: t('carbs.serving'), carbs, prot, fat, kcal: Math.round(carbs * 4 + prot * 4 + fat * 9) });
        fields.forEach(f => { f.value = ''; });
        update();
    });

    $('meal-clear')?.addEventListener('click', () => {
        mealTime?.reset();
        meal = [];
        update();
    });
    mealTime = timeControl('meal-time');
    $('meal-to-treatment')?.addEventListener('click', exportToCareportal);
    $('fav-save')?.addEventListener('click', () => {
        const input = $('fav-name');
        const name = input.value.trim();
        if (!name) return alert(t('carbs.nameDish'));
        if (!meal.length) return alert(t('carbs.emptyMeal'));
        local.setJson(FAVORITES_KEY, [...favorites(), { name, items: meal }]);
        input.value = '';
        renderFavorites();
    });

    renderFavorites();
    update();
}
