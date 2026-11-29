// Madrugada e basal (puro: testado em tests/dose_reports.test.js).
//
// Só as noites "limpas": sem carboidratos nem bolus (os microbolus do loop não contam) das 21:00
// às 06:00, e com o sensor cobrindo pelo menos 80% de 00:00 a 06:00. Nelas, o que muda na glicose
// vem da basal (e do fígado: o fenômeno do alvorecer, no fim da madrugada). Mostra se a glicose
// sobe ou cai de forma consistente; quem decide a basal é a equipe de saúde.
import { timeOf, num, isSmb } from './treatment.js';
import { between, readingNear, coverage, median, average, slopePerHour } from './series.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
export const DRIFT_MGDL = 30; // variação entre 00:00 e 06:00 que conta como "subiu" ou "caiu"

// Noites cujo 00:00 cai em [startMs, endMs]; `stepMs`: intervalo do sensor
export function overnightReport({ treatments, readings, startMs, endMs, clock, stepMs = 5 * MIN }) {
    const list = Array.isArray(treatments) ? treatments : [];
    const food = list.filter(t => num(t.carbs) > 0).map(t => ({ at: timeOf(t), carbs: num(t.carbs) })).sort((a, b) => a.at - b.at);
    const bolus = list.filter(t => num(t.insulin) > 0 && !isSmb(t)).map(t => ({ at: timeOf(t), insulin: num(t.insulin) })).sort((a, b) => a.at - b.at);
    const nights = [];
    // 00:00 de cada dia do período (o primeiro pode ser o próprio início)
    for (let day = clock.startOfDay(startMs); day <= endMs; day = clock.startOfDay(day + 36 * HOUR)) {
        if (day < startMs || day + 6 * HOUR > endMs) continue;
        const from = day;
        const to = day + 6 * HOUR;
        const quietFrom = day - 3 * HOUR;
        // o primeiro carboidrato e o primeiro bolus da janela: o motivo de a noite ficar de fora
        const meal = food.find(x => x.at >= quietFrom && x.at <= to) ?? null;
        const dose = bolus.find(x => x.at >= quietFrom && x.at <= to) ?? null;
        const ate = Boolean(meal);
        const dosed = Boolean(dose);
        const covered = coverage(readings, from, to, stepMs);
        const night = { day, key: clock.dayKey(day), ate, dosed, meal, dose, coverage: covered, clean: !ate && !dosed && covered >= 0.8 };
        if (night.clean) {
            const window = between(readings, from, to);
            const first = readingNear(readings, from, 15 * MIN);
            const mid = readingNear(readings, day + 3 * HOUR, 15 * MIN);
            const last = readingNear(readings, to, 15 * MIN);
            const low = window.reduce((m, r) => (r.val < m.val ? r : m), window[0]);
            Object.assign(night, {
                start: first?.val ?? null,
                end: last?.val ?? null,
                change: first && last ? last.val - first.val : null,
                firstHalf: first && mid ? mid.val - first.val : null,
                secondHalf: mid && last ? last.val - mid.val : null,
                min: low.val,
                minAt: Math.round((low.timeMs - from) / MIN),
                slope: slopePerHour(window),
                low: window.some(r => r.val < 70),
                high: window.some(r => r.val > 180)
            });
        }
        nights.push(night);
    }
    const clean = nights.filter(n => n.clean);
    const changes = clean.map(n => n.change).filter(v => v !== null);
    // Curva típica: mediana e quartis de 15 em 15 min, de 00:00 a 06:00
    const curve = [];
    for (let m = 0; m <= 360; m += 15) {
        const vals = clean.map(n => readingNear(readings, n.day + m * MIN, 7.5 * MIN)?.val).filter(v => v !== undefined).sort((a, b) => a - b);
        const q = p => (vals.length ? vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] : null);
        curve.push({ min: m, median: median(vals), q25: q(0.25), q75: q(0.75), n: vals.length });
    }
    return {
        nights: nights.length,
        clean: clean.length,
        skipped: { food: nights.filter(n => n.ate).length, bolus: nights.filter(n => !n.ate && n.dosed).length, sensor: nights.filter(n => !n.ate && !n.dosed && !n.clean).length },
        medianChange: median(changes),
        firstHalf: median(clean.map(n => n.firstHalf)),
        secondHalf: median(clean.map(n => n.secondHalf)),
        rising: changes.length ? (changes.filter(c => c >= DRIFT_MGDL).length / changes.length) * 100 : null,
        falling: changes.length ? (changes.filter(c => c <= -DRIFT_MGDL).length / changes.length) * 100 : null,
        lowNights: clean.length ? (clean.filter(n => n.low).length / clean.length) * 100 : null,
        // início e fim das mesmas noites (as que têm as duas leituras), como a variação
        meanStart: average(clean.filter(n => n.change !== null).map(n => n.start)),
        meanEnd: average(clean.filter(n => n.change !== null).map(n => n.end)),
        list: clean,
        all: nights,
        curve
    };
}
