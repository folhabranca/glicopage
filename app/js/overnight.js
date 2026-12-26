// Madrugada e basal (puro: testado em tests/dose_reports.test.js).
//
// Só as noites "limpas", cada uma com a sua janela: começa 3 h depois do último carboidrato ou bolus
// (os microbolus do loop não contam), nunca antes de 00:00, e vai até 06:00. Em 3 h sobram de 9% a
// 16% do bolus (curvas rápida e ultrarrápida) e a refeição já foi quase toda absorvida: o que muda na
// glicose vem da basal (e do fígado: o fenômeno do alvorecer, no fim da madrugada). Com carboidrato ou
// bolus de 00:00 a 04:59 a noite fica de fora; a partir das 05:00 é o café da manhã: a janela termina
// nele, e a noite vale. O sensor precisa cobrir 80% da janela.
// A manhã das noites limpas: das 03:00 até o primeiro carboidrato ou bolus, no máximo 10:00. Como as janelas têm tamanhos diferentes, a variação é por hora.
// Mostra se a glicose sobe ou cai de forma consistente; quem decide a basal é a equipe de saúde.
import { timeOf, num, isSmb } from './treatment.js';
import { between, readingNear, coverage, median, average, slopePerHour } from './series.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
export const QUIET_MS = 3 * HOUR;   // sem carboidrato nem bolus antes de a janela começar
export const BREAKFAST_H = 5;       // a partir desta hora, comida ou bolus é o café: encerra a janela
export const MORNING_END_H = 10;    // sem registro, a manhã vai até aqui
export const MORNING_RISE = 20;     // subida (mg/dL) que conta como "subiu" de manhã
export const DRIFT_MGDL_H = 5;      // variação por hora que conta como "subiu" ou "caiu" (30 em 6 h)

// Variação das 03:00 até `until`; null quando a manhã ainda não acabou ou o sensor não a cobriu
function morningOf(readings, day, until, endMs, stepMs) {
    const start = day + 3 * HOUR;
    if (until > endMs || coverage(readings, start, until, stepMs) < 0.8) return null;
    const first = readingNear(readings, start, 15 * MIN);
    const last = readingNear(readings, until, 15 * MIN);
    return first && last ? { until, rise: last.val - first.val } : null;
}

// Noites cujo 00:00 cai em [startMs, endMs]; `stepMs`: intervalo do sensor
export function overnightReport({ treatments, readings, startMs, endMs, clock, stepMs = 5 * MIN }) {
    const list = Array.isArray(treatments) ? treatments : [];
    const food = list.filter(t => num(t.carbs) > 0).map(t => ({ at: timeOf(t), carbs: num(t.carbs) })).sort((a, b) => a.at - b.at);
    const bolus = list.filter(t => num(t.insulin) > 0 && !isSmb(t)).map(t => ({ at: timeOf(t), insulin: num(t.insulin) })).sort((a, b) => a.at - b.at);
    const nights = [];
    // 00:00 de cada dia do período (o primeiro pode ser o próprio início)
    for (let day = clock.startOfDay(startMs); day <= endMs; day = clock.startOfDay(day + 36 * HOUR)) {
        if (day < startMs || day + 6 * HOUR > endMs) continue;
        const dawn = day + BREAKFAST_H * HOUR;
        // o primeiro registro da manhã (café) encerra a janela da madrugada, se vier antes das 06:00
        const wake = Math.min(...[food, bolus].map(l => l.find(x => x.at >= dawn && x.at < day + MORNING_END_H * HOUR)?.at ?? Infinity));
        const to = Math.min(day + 6 * HOUR, wake);
        // de 00:00 a 04:59, qualquer carboidrato ou bolus tira a noite: o primeiro é o motivo
        const meal = food.find(x => x.at > day && x.at < dawn) ?? null;
        const dose = bolus.find(x => x.at > day && x.at < dawn) ?? null;
        // o último antes de 00:00 (até 3 h antes) adia o começo da janela
        const lastBefore = [...food, ...bolus].filter(x => x.at > day - QUIET_MS && x.at <= day).reduce((m, x) => Math.max(m, x.at), -Infinity);
        const from = Math.max(day, lastBefore + QUIET_MS);
        const ate = Boolean(meal);
        const dosed = Boolean(dose);
        const covered = coverage(readings, from, to, stepMs);
        const night = { day, key: clock.dayKey(day), from, to, ate, dosed, meal, dose, coverage: covered, clean: !ate && !dosed && covered >= 0.8 };
        if (night.clean) {
            const window = between(readings, from, to);
            const first = readingNear(readings, from, 15 * MIN);
            const mid = readingNear(readings, day + 3 * HOUR, 15 * MIN);
            const last = readingNear(readings, to, 15 * MIN);
            const low = window.reduce((m, r) => (r.val < m.val ? r : m), window[0]);
            const hours = (to - from) / HOUR;
            Object.assign(night, {
                start: first?.val ?? null,
                end: last?.val ?? null,
                change: first && last ? last.val - first.val : null,
                perHour: first && last ? (last.val - first.val) / hours : null,
                // 00–03h só nas noites que começam às 00:00; 03–06h em todas (a janela começa até 03:00)
                firstHalf: from === day && first && mid ? mid.val - first.val : null,
                secondHalf: mid && last ? last.val - mid.val : null,
                min: low.val,
                minAt: Math.round((low.timeMs - day) / MIN),
                slope: slopePerHour(window),
                low: window.some(r => r.val < 70),
                high: window.some(r => r.val > 180),
                morning: morningOf(readings, day, Math.min(day + MORNING_END_H * HOUR, wake), endMs, stepMs)
            });
        }
        nights.push(night);
    }
    const clean = nights.filter(n => n.clean);
    const rates = clean.map(n => n.perHour).filter(v => v !== null);
    const mornings = clean.map(n => n.morning).filter(Boolean);
    // Curva típica: mediana e quartis de 15 em 15 min, de 00:00 a 10:00. Depois das 06:00, só enquanto
    // restar pelo menos metade das noites: com poucas, a linha mudaria por causa de quem saiu
    const curve = [];
    for (let m = 0; m <= MORNING_END_H * 60; m += 15) {
        // cada noite só a partir do começo da sua janela, e até o primeiro registro da manhã
        const vals = clean.filter(n => n.day + m * MIN >= n.from && n.day + m * MIN <= (n.morning?.until ?? n.to)).map(n => readingNear(readings, n.day + m * MIN, 7.5 * MIN)?.val).filter(v => v !== undefined).sort((a, b) => a - b);
        const enough = m <= 360 || vals.length * 2 >= clean.length;
        const q = p => (enough && vals.length ? vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] : null);
        curve.push({ min: m, median: enough ? median(vals) : null, q25: q(0.25), q75: q(0.75), n: vals.length });
    }
    return {
        nights: nights.length,
        clean: clean.length,
        skipped: { food: nights.filter(n => n.ate).length, bolus: nights.filter(n => !n.ate && n.dosed).length, sensor: nights.filter(n => !n.ate && !n.dosed && !n.clean).length },
        medianPerHour: median(rates),
        lateStarts: clean.filter(n => n.from > n.day).length,
        earlyEnds: clean.filter(n => n.to < n.day + 6 * HOUR).length,
        morning: {
            count: mornings.length,
            rose: mornings.filter(m => m.rise >= MORNING_RISE).length,
            median: median(mornings.map(m => m.rise))
        },
        firstHalf: median(clean.map(n => n.firstHalf)),
        secondHalf: median(clean.map(n => n.secondHalf)),
        rising: rates.length ? (rates.filter(c => c >= DRIFT_MGDL_H).length / rates.length) * 100 : null,
        falling: rates.length ? (rates.filter(c => c <= -DRIFT_MGDL_H).length / rates.length) * 100 : null,
        lowNights: clean.length ? (clean.filter(n => n.low).length / clean.length) * 100 : null,
        // início e fim das mesmas noites (as que têm as duas leituras), como a variação
        meanStart: average(clean.filter(n => n.change !== null).map(n => n.start)),
        meanEnd: average(clean.filter(n => n.change !== null).map(n => n.end)),
        list: clean,
        all: nights,
        curve
    };
}
