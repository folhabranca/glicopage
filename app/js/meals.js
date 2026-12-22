// Resposta às refeições (puro: testado em tests/dose_reports.test.js).
//
// Cada refeição registrada (carboidratos ≥ 10 g; registros a até 30 min um do outro viram uma
// refeição só) com a glicose antes, o pico nas 3 h seguintes (até a próxima refeição), a hora do
// pico e a glicose 2 h e 4 h depois. Agrupa pela hora do dia e tira a média de cada grupo.
// Descreve o que aconteceu: não sugere doses.
import { timeOf, num, isSmb } from './treatment.js';
import { readingNear, between, average, median } from './series.js';

const MIN = 60 * 1000;
export const MIN_MEAL_CARBS = 10;
const MERGE_MS = 30 * MIN;
const PEAK_MS = 3 * 60 * MIN;
const BOLUS_BEFORE_MS = 30 * MIN; // bolus da refeição: de 30 min antes a 30 min depois
const BOLUS_AFTER_MS = 30 * MIN;

// Grupos pela hora de início da refeição (fuso do paciente). Um lanche ou a ceia (`after`) só existe
// depois da refeição principal do mesmo dia: sem café da manhã antes, uma refeição às 10h é o café
// (atrasado); sem almoço, uma às 16h é o almoço; sem jantar, uma às 22h é o jantar.
export const MEAL_GROUPS = [
    { key: 'breakfast', from: 5, to: 9 },
    { key: 'morningSnack', from: 9, to: 11, after: 'breakfast' },
    { key: 'lunch', from: 11, to: 15 },
    { key: 'snack', from: 15, to: 18, after: 'lunch' },
    { key: 'dinner', from: 18, to: 21 },
    { key: 'supper', from: 21, to: 23, after: 'dinner' },
    { key: 'late', from: 23, to: 5 }
];
// O grupo pela hora; `seen`: os grupos das refeições anteriores do mesmo dia (sem ele, como se a
// refeição principal tivesse vindo)
export function mealGroupOf(hour, seen = null) {
    const g = MEAL_GROUPS.find(g => (g.from < g.to ? hour >= g.from && hour < g.to : hour >= g.from || hour < g.to));
    return g.after && seen && !seen.has(g.after) ? g.after : g.key;
}

// Refeições do período: [{ at, carbs, bolus, hour, group }]
export function findMeals(treatments, { startMs = -Infinity, endMs = Infinity, clock }) {
    const items = (Array.isArray(treatments) ? treatments : [])
        .map(t => ({ at: timeOf(t), carbs: num(t.carbs), insulin: isSmb(t) ? 0 : num(t.insulin) }))
        .filter(x => isFinite(x.at));
    const carbs = items.filter(x => x.carbs > 0).sort((a, b) => a.at - b.at);
    const meals = [];
    for (const c of carbs) {
        const last = meals[meals.length - 1];
        if (last && c.at - last.lastAt <= MERGE_MS) {
            last.carbs += c.carbs;
            last.lastAt = c.at;
        } else {
            meals.push({ at: c.at, lastAt: c.at, carbs: c.carbs });
        }
    }
    // o grupo olha as refeições anteriores do mesmo dia, também as de antes do início do período
    const seen = new Map(); // dia → grupos já vistos
    return meals
        .filter(m => m.carbs >= MIN_MEAL_CARBS)
        .map(m => {
            const hour = clock.parts(m.at).hour;
            const day = clock.dayKey(m.at);
            if (!seen.has(day)) seen.set(day, new Set());
            const group = mealGroupOf(hour, seen.get(day));
            seen.get(day).add(group);
            return { ...m, hour, group };
        })
        .filter(m => m.at >= startMs && m.at <= endMs)
        .map(m => {
            const bolus = items.filter(x => x.insulin > 0 && x.at >= m.at - BOLUS_BEFORE_MS && x.at <= m.lastAt + BOLUS_AFTER_MS)
                .reduce((sum, x) => sum + x.insulin, 0);
            return { at: m.at, carbs: Math.round(m.carbs), bolus: Math.round(bolus * 100) / 100, hour: m.hour, group: m.group };
        });
}

// A resposta de cada refeição: antes, pico, hora do pico, 2 h e 4 h depois, e se caiu abaixo de 70.
// Sem a leitura de antes ou com poucas leituras nas 3 h, a refeição fica de fora (null).
export function mealResponse(meal, readings, nextMealAt = Infinity) {
    const before = readingNear(readings, meal.at, 15 * MIN);
    if (!before) return null;
    const peakEnd = Math.min(meal.at + PEAK_MS, nextMealAt);
    const window = between(readings, meal.at, peakEnd);
    if (window.length < 6) return null;
    const peak = window.reduce((best, r) => (r.val > best.val ? r : best), window[0]);
    const at2h = nextMealAt > meal.at + 120 * MIN ? readingNear(readings, meal.at + 120 * MIN, 10 * MIN) : null;
    const at4h = nextMealAt > meal.at + 240 * MIN ? readingNear(readings, meal.at + 240 * MIN, 10 * MIN) : null;
    const low = between(readings, meal.at, Math.min(meal.at + 240 * MIN, nextMealAt)).some(r => r.val < 70);
    return {
        ...meal,
        before: before.val,
        peak: peak.val,
        rise: peak.val - before.val,
        peakMin: Math.round((peak.timeMs - meal.at) / MIN),
        at2h: at2h?.val ?? null,
        at4h: at4h?.val ?? null,
        low
    };
}

// Curva média (glicose menos a de antes) de 0 a 4 h, de 15 em 15 min, de um grupo de refeições
function meanCurve(list, readings) {
    const out = [];
    for (let m = 0; m <= 240; m += 15) {
        const deltas = list.map(r => readingNear(readings, r.at + m * MIN, 7.5 * MIN)).map((x, i) => (x ? x.val - list[i].before : null))
            .filter(v => v !== null);
        out.push({ min: m, delta: deltas.length >= Math.max(1, Math.ceil(list.length / 2)) ? average(deltas) : null });
    }
    return out;
}

// Tudo para o cartão: as refeições com resposta e o resumo de cada grupo com refeições
export function mealReport({ treatments, readings, startMs, endMs, clock }) {
    const meals = findMeals(treatments, { startMs, endMs, clock });
    const responses = meals.map((m, i) => mealResponse(m, readings, meals[i + 1]?.at ?? Infinity)).filter(Boolean);
    const groups = MEAL_GROUPS.map(g => {
        const list = responses.filter(r => r.group === g.key);
        if (!list.length) return null;
        const with2h = list.filter(r => r.at2h !== null);
        return {
            key: g.key,
            count: list.length,
            carbs: average(list.map(r => r.carbs)),
            bolus: average(list.map(r => r.bolus)),
            before: average(list.map(r => r.before)),
            rise: median(list.map(r => r.rise)),
            peakMin: median(list.map(r => r.peakMin)),
            at2h: average(with2h.map(r => r.at2h)),
            above180at2h: with2h.length ? (with2h.filter(r => r.at2h > 180).length / with2h.length) * 100 : null,
            lowPct: (list.filter(r => r.low).length / list.length) * 100,
            curve: meanCurve(list, readings)
        };
    }).filter(Boolean);
    return { meals: meals.length, responses, groups };
}
