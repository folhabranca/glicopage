// Relatórios de ajuste: comparação, refeições, madrugada, correções e rodízio dos locais
import assert from 'node:assert/strict';
import { makeClock } from '../app/js/clock.js';
import { findMeals, mealReport, mealGroupOf } from '../app/js/meals.js';
import { overnightReport } from '../app/js/overnight.js';
import { correctionReport } from '../app/js/corrections.js';
import { previousPeriod, compareRows, periodSummary } from '../app/js/compare.js';
import { siteReport, buildSiteLink } from '../app/js/sites.js';
import { readingNear, slopePerHour, median } from '../app/js/series.js';

const clock = makeClock('America/Sao_Paulo');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY0 = clock.midnight(2026, 11, 10); // 10/11/2026 00:00 em São Paulo
const at = (day, h, m = 0) => DAY0 + day * 24 * HOUR + h * HOUR + m * MIN;
const iso = ms => new Date(ms).toISOString();
// Leituras de 5 em 5 min, de `from` a `to`, com o valor de f(ms)
const series = (from, to, f) => {
    const out = [];
    for (let t = from; t <= to; t += 5 * MIN) out.push({ timeMs: t, val: Math.round(f(t)) });
    return out;
};

Deno.test('relatórios: leitura mais perto, inclinação e mediana', () => {
    const r = series(at(0, 0), at(0, 1), t => 100 + (t - at(0, 0)) / HOUR * 30);
    assert.equal(readingNear(r, at(0, 0, 12), 5 * MIN).timeMs, at(0, 0, 10));
    assert.equal(readingNear(r, at(0, 3), 5 * MIN), null);
    assert.ok(Math.abs(slopePerHour(r) - 30) < 1);
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([]), null);
});

Deno.test('refeições: registros a até 30 min viram uma; menos de 10 g fica de fora; bolus de perto entra', () => {
    const tr = [
        { carbs: 40, created_at: iso(at(0, 12)) },
        { carbs: 20, created_at: iso(at(0, 12, 20)) },
        { insulin: 6, created_at: iso(at(0, 11, 50)) },
        { insulin: 0.3, isSMB: true, created_at: iso(at(0, 12, 5)) },
        { carbs: 5, created_at: iso(at(0, 16)) },
        { carbs: 50, created_at: iso(at(0, 19)) }
    ];
    const meals = findMeals(tr, { clock });
    assert.deepEqual(meals.map(m => [m.carbs, m.bolus, m.group]), [[60, 6, 'lunch'], [50, 0, 'dinner']]);
    assert.equal(mealGroupOf(7), 'breakfast');
    assert.equal(mealGroupOf(10), 'morningSnack');
    assert.equal(mealGroupOf(10, new Set()), 'breakfast'); // sem café antes, é o café
    assert.equal(mealGroupOf(16, new Set(['breakfast'])), 'lunch');
    assert.equal(mealGroupOf(16, new Set(['lunch'])), 'snack');
    assert.equal(mealGroupOf(2), 'late');
    assert.equal(mealGroupOf(23), 'late');
    assert.equal(mealGroupOf(22), 'supper');
    assert.equal(mealGroupOf(22, new Set(['lunch'])), 'dinner');
});

Deno.test('refeições: lanche só depois da refeição principal do mesmo dia; sem ela, a janela da principal se estende', () => {
    const tr = [
        // dia 0: café às 7h, lanche às 10h; sem almoço, a refeição das 16h é o almoço e a das 17h30, o lanche
        { carbs: 30, created_at: iso(at(0, 7)) },
        { carbs: 15, created_at: iso(at(0, 10)) },
        { carbs: 50, created_at: iso(at(0, 16)) },
        { carbs: 20, created_at: iso(at(0, 17, 30)) },
        // dia 1: sem café, a das 10h é o café; almoço às 12h e lanche às 15h30
        { carbs: 40, created_at: iso(at(1, 10)) },
        { carbs: 60, created_at: iso(at(1, 12)) },
        { carbs: 15, created_at: iso(at(1, 15, 30)) },
        // dia 2: o café de ontem não conta; menos de 10 g não é café
        { carbs: 5, created_at: iso(at(2, 7)) },
        { carbs: 25, created_at: iso(at(2, 9, 30)) },
        // dia 2: sem jantar, a das 22h é o jantar; dia 3: jantar às 19h, ceia às 22h, madrugada às 23h30
        { carbs: 45, created_at: iso(at(2, 22)) },
        { carbs: 50, created_at: iso(at(3, 19)) },
        { carbs: 15, created_at: iso(at(3, 22)) },
        { carbs: 15, created_at: iso(at(3, 23, 30)) }
    ];
    assert.deepEqual(findMeals(tr, { clock }).map(m => m.group),
        ['breakfast', 'morningSnack', 'lunch', 'snack', 'breakfast', 'lunch', 'snack', 'breakfast', 'dinner', 'dinner', 'supper', 'late']);
    // o período começa no meio do dia: o café das 7h, de fora do período, ainda faz do das 10h um lanche
    assert.deepEqual(findMeals(tr, { clock, startMs: at(0, 9), endMs: at(0, 11) }).map(m => m.group), ['morningSnack']);
});

Deno.test('refeições: antes, pico, hora do pico, 2 h e 4 h; a próxima refeição corta a janela', () => {
    const start = at(0, 12);
    const f = t => {
        const m = (t - start) / MIN;
        if (m <= 0) return 100;
        if (m <= 60) return 100 + m * (80 / 60);
        if (m <= 120) return 180 - (m - 60);
        if (m <= 240) return 120 - (m - 120) / 6;
        return 100;
    };
    const readings = series(at(0, 10), at(0, 18), f);
    const tr = [{ carbs: 60, created_at: iso(start) }, { insulin: 6, created_at: iso(start) }];
    const r = mealReport({ treatments: tr, readings, startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.equal(r.responses.length, 1);
    const m = r.responses[0];
    assert.deepEqual([m.before, m.peak, m.rise, m.peakMin, m.at2h, m.at4h, m.low], [100, 180, 80, 60, 120, 100, false]);
    assert.equal(r.groups[0].key, 'lunch');
    assert.equal(r.groups[0].curve.find(c => c.min === 60).delta, 80);
    // outra refeição 90 min depois: sem 2 h nem 4 h, e o pico só até ela
    const cut = mealReport({ treatments: [...tr, { carbs: 30, created_at: iso(start + 90 * MIN) }], readings, startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.deepEqual([cut.responses[0].at2h, cut.responses[0].at4h], [null, null]);
    // sem a leitura de antes, a refeição não entra
    assert.equal(mealReport({ treatments: tr, readings: readings.filter(x => x.timeMs > start + 20 * MIN), startMs: at(0, 0), endMs: at(1, 0), clock }).responses.length, 0);
});

Deno.test('madrugada: janela de cada noite 3 h depois do último carboidrato ou bolus; sobe, cai e alvorecer', () => {
    // noite 1 (dia 1): sobe de 100 para 160, quase tudo depois das 03:00; noite 2 (dia 2): jantar às 22:00,
    // então a janela começa à 01:00
    const readings = [
        ...series(at(0, 20), at(1, 8), t => (t < at(1, 3) ? 100 : 100 + ((t - at(1, 3)) / (3 * HOUR)) * 60)),
        ...series(at(1, 20), at(2, 8), () => 120)
    ];
    const tr = [{ carbs: 50, created_at: iso(at(1, 22)) }, { insulin: 0.4, isSMB: true, created_at: iso(at(1, 2)) }];
    const r = overnightReport({ treatments: tr, readings, startMs: at(1, 0), endMs: at(2, 8), clock });
    assert.equal(r.nights, 2);
    assert.equal(r.clean, 2);
    assert.equal(r.lateStarts, 1);
    assert.deepEqual(r.list.map(n => [n.from, n.perHour]), [[at(1, 0), 10], [at(2, 1), 0]]);
    assert.equal(r.medianPerHour, 5);
    // 00–03h só da noite que começa às 00:00; 03–06h das duas
    assert.equal(r.firstHalf, 0);
    assert.equal(r.secondHalf, 30);
    assert.equal(r.rising, 50);
    // a curva das 00:00 só tem a primeira noite; a das 01:00 em diante, as duas
    assert.deepEqual([r.curve[0].n, r.curve[4].n], [1, 2]);
    // jantar às 00:30 ou bolus às 02:00: sobram menos de 3 h, a noite fica de fora com o motivo
    const late = overnightReport({ treatments: [{ insulin: 2, created_at: iso(at(1, 2)) }, { insulin: 1, created_at: iso(at(1, 3)) }, { insulin: 4, created_at: iso(at(0, 22, 40)) }], readings, startMs: at(1, 0), endMs: at(1, 8), clock });
    assert.deepEqual([late.skipped.bolus, late.all[0].dose.insulin, late.all[0].dose.at], [1, 2, at(1, 2)]);
    const food = overnightReport({ treatments: [{ carbs: 30, created_at: iso(at(1, 0, 30)) }], readings, startMs: at(1, 0), endMs: at(1, 8), clock });
    assert.deepEqual([food.clean, food.skipped.food, food.all[0].meal.at], [0, 1, at(1, 0, 30)]);
    // bolus exatamente às 00:00: começa às 03:00 (3 h, o mínimo) e entra
    const midnight = overnightReport({ treatments: [{ insulin: 1, created_at: iso(at(1, 0)) }], readings, startMs: at(1, 0), endMs: at(1, 8), clock });
    assert.deepEqual([midnight.clean, midnight.all[0].from], [1, at(1, 3)]);
    // jantar às 20:30: 3 h antes de 00:00, a janela é a de sempre
    assert.equal(overnightReport({ treatments: [{ carbs: 60, created_at: iso(at(0, 20, 30)) }], readings, startMs: at(1, 0), endMs: at(1, 8), clock }).all[0].from, at(1, 0));
    // sem leituras numa noite: fica de fora pelo sensor
    const gap = overnightReport({ treatments: [], readings: readings.filter(x => x.timeMs < at(1, 1) || x.timeMs > at(1, 4)), startMs: at(1, 0), endMs: at(1, 8), clock });
    assert.deepEqual([gap.clean, gap.skipped.sensor], [0, 1]);
});

Deno.test('madrugada: noite com leituras de 4 em 4 min conta como coberta, mesmo com o intervalo detectado de 2 min', () => {
    const readings = [];
    for (let t = at(1, 0) - 3 * HOUR; t <= at(1, 7); t += 4 * MIN) readings.push({ timeMs: t, val: 110 });
    const r = overnightReport({ treatments: [], readings, startMs: at(1, 0), endMs: at(1, 8), clock, stepMs: 2 * MIN });
    assert.deepEqual([r.clean, r.skipped.sensor], [1, 0]);
});

Deno.test('correções: queda por unidade em 3 h comparada com o perfil; com comida ou outro bolus perto, fica de fora', () => {
    const b = at(0, 15);
    const readings = series(at(0, 12), at(0, 23), t => (t <= b ? 220 : t >= b + 3 * HOUR ? 120 : 220 - ((t - b) / (3 * HOUR)) * 100));
    const tr = [
        { insulin: 2, created_at: iso(b) },
        { insulin: 1, created_at: iso(at(0, 8)) }, { carbs: 30, created_at: iso(at(0, 8, 30)) }
    ];
    const r = correctionReport({ treatments: tr, readings, startMs: at(0, 0), endMs: at(1, 0), clock, isfAt: () => 40 });
    assert.equal(r.corrections.length, 1);
    const c = r.corrections[0];
    assert.deepEqual([c.start, c.end, c.drop, c.observed, c.ratio, c.part], [220, 120, 100, 50, 1.25, 'afternoon']);
    assert.equal(r.skipped.food, 1);
    // sempre as quatro faixas; sem correção, fica a sensibilidade do perfil daquela faixa
    assert.deepEqual(r.parts.map(p => [p.key, p.count]), [['night', 0], ['morning', 0], ['afternoon', 1], ['evening', 0]]);
    assert.equal(r.parts.find(p => p.key === 'afternoon').observed, 50);
    assert.deepEqual([r.parts[0].observed, r.parts[0].profile], [null, 40]);
    // outro bolus 1 h depois: empilhado
    const stacked = correctionReport({ treatments: [...tr, { insulin: 1, created_at: iso(b + HOUR) }], readings, startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.equal(stacked.corrections.length, 0);
    assert.equal(stacked.skipped.stacked, 2);
    // glicose abaixo de 150 no bolus: não é correção
    const low = correctionReport({ treatments: [{ insulin: 1, created_at: iso(at(0, 20)) }], readings: series(at(0, 19), at(1, 1), () => 130), startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.equal(low.skipped.low, 1);
});

Deno.test('correções: em 3 h, a queda é dividida pela parte da dose que já agiu', () => {
    // 1 U às 15:00 com 200 e 140 em 18:00: 60 mg/dL em 3 h; com 75% da dose agindo até lá, 80 por unidade
    const b = at(0, 15);
    const readings = series(at(0, 13), at(0, 23), t => (t <= b ? 200 : t <= b + 3 * HOUR ? 200 - ((t - b) / (3 * HOUR)) * 60 : 140));
    const tr = [{ insulin: 1, created_at: iso(b) }];
    const raw = correctionReport({ treatments: tr, readings, startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.deepEqual([raw.corrections[0].end, raw.corrections[0].observed, raw.acted], [140, 60, 1]);
    const scaled = correctionReport({ treatments: tr, readings, startMs: at(0, 0), endMs: at(1, 0), clock, acted: 0.75 });
    assert.deepEqual([scaled.corrections[0].observed, scaled.acted], [80, 0.75]);
    // valor sem sentido (curva quebrada): fica sem ajuste
    assert.equal(correctionReport({ treatments: tr, readings, startMs: at(0, 0), endMs: at(1, 0), clock, acted: 0 }).acted, 1);
});

Deno.test('correções: sem carboidrato registrado, bolus de refeição (glicose sobe depois) fica de fora', () => {
    // 6 U às 06:20 com 155: a glicose sobe a 195 (café da manhã sem registro) e volta a 100
    const b = at(0, 6, 20);
    const meal = t => (t <= b ? 155 : t <= b + 60 * MIN ? 155 + ((t - b) / (60 * MIN)) * 40 : t <= b + 4 * HOUR ? 195 - ((t - b - 60 * MIN) / (3 * HOUR)) * 95 : 100);
    const r = correctionReport({ treatments: [{ insulin: 6, created_at: iso(b) }], readings: series(at(0, 5), at(0, 13), meal), startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.equal(r.corrections.length, 0);
    assert.equal(r.skipped.rose, 1);
    // subida pequena (ruído do sensor, menos de 20): continua sendo correção
    const noisy = t => (t <= b ? 170 : t <= b + 20 * MIN ? 178 : 178 - ((t - b - 20 * MIN) / (4 * HOUR)) * 80);
    const ok = correctionReport({ treatments: [{ insulin: 1, created_at: iso(b) }], readings: series(at(0, 5), at(0, 13), noisy), startMs: at(0, 0), endMs: at(1, 0), clock });
    assert.equal(ok.corrections.length, 1);
});

Deno.test('comparação: período anterior do mesmo tamanho; melhor, pior, igual e só informativo', () => {
    const period = { start: at(14, 0), end: at(27, 12), days: 14 };
    const prev = previousPeriod(period, clock);
    assert.equal(prev.start, at(0, 0));
    assert.equal(prev.end, at(14, 0) - 1);
    const now = periodSummary(series(at(14, 0), at(14, 2), () => 120), { start: at(14, 0), end: at(14, 2) }, { total: 40, carbs: 150 });
    const before = periodSummary(series(at(0, 0), at(0, 2), t => (t < at(0, 1) ? 60 : 200)), { start: at(0, 0), end: at(0, 2) }, { total: 38, carbs: 150 });
    const rows = Object.fromEntries(compareRows(now, before).map(r => [r.key, r]));
    assert.equal(rows.tir.trend, 'better');
    assert.equal(rows.tbr.trend, 'better');
    assert.equal(rows.mean.trend, 'changed', 'média: só informa');
    assert.equal(rows.insulin.trend, 'changed');
    assert.equal(rows.carbs.trend, 'same');
    const worse = Object.fromEntries(compareRows(before, now).map(r => [r.key, r]));
    assert.equal(worse.tir.trend, 'worse');
    assert.equal(worse.tar.trend, 'worse');
});

Deno.test('rodízio: doses por região, parte do total e glicose de 1 a 4 h depois', () => {
    const d1 = { _id: 'a', insulin: 4, enteredBy: 'xdrip', created_at: iso(at(0, 8)) };
    const d2 = { _id: 'b', insulin: 6, enteredBy: 'xdrip', created_at: iso(at(0, 12)) };
    const d3 = { _id: 'c', insulin: 2, injectionSite: 'arm-l', enteredBy: 'GlicoPage', created_at: iso(at(0, 18)) };
    const tr = [d1, d2, d3, { ...buildSiteLink(d1, 'abd-ul', ''), _id: 'l1' }, { ...buildSiteLink(d2, 'abd-ul', ''), _id: 'l2' }];
    const readings = series(at(0, 6), at(0, 23), t => (t < at(0, 18) ? 150 : 200));
    const r = siteReport(tr, readings, { startMs: at(0, 0), endMs: at(1, 0) });
    assert.deepEqual([r.doses, r.placed], [3, 3]);
    const abd = r.sites.find(s => s.site === 'abd-ul');
    assert.deepEqual([abd.count, Math.round(abd.share), abd.mean, abd.above180], [2, 67, 150, 0]);
    const arm = r.sites.find(s => s.site === 'arm-l');
    assert.deepEqual([arm.count, arm.mean, arm.above180], [1, 200, 100]);
    assert.equal(r.sites.find(s => s.site === 'butt-r').count, 0);
});

Deno.test('tipo de tratamento: loop, bomba, canetas (com os nomes das insulinas) ou nenhum', async () => {
    const { detectTherapy } = await import('../app/js/insulin.js');
    const pens = [
        { eventType: '<none>', insulin: 5, insulinInjections: '[{"insulin":"FIASP","units":5.0}]' },
        { eventType: '<none>', insulin: 2, insulinInjections: '[{"insulin":"FIASP","units":2.0}]' },
        { eventType: '<none>', insulin: 12, insulinInjections: '[{"insulin":"Tresiba","units":12.0}]' }
    ];
    assert.deepEqual(detectTherapy(pens), { kind: 'pens', loopName: null, insulins: ['FIASP', 'Tresiba'] });
    assert.equal(detectTherapy([{ eventType: 'Correction Bolus', insulin: 2 }, { eventType: 'Site Change' }]).kind, 'pump');
    assert.equal(detectTherapy([{ eventType: 'Combo Bolus', insulin: 3, duration: 60 }]).kind, 'pump');
    const loop = detectTherapy([{ eventType: 'Temp Basal', rate: 0, duration: 30, enteredBy: 'openaps://AndroidAPS' }, { eventType: 'Meal Bolus', insulin: 4, insulinType: 'Lyumjev' }]);
    assert.deepEqual(loop, { kind: 'loop', loopName: 'AAPS', insulins: ['Lyumjev'] });
    assert.deepEqual(detectTherapy([{ eventType: 'Note', notes: 'oi' }]), { kind: null, loopName: null, insulins: [] });
});

Deno.test('mediana e média ignoram valores que faltam (null não vira zero)', () => {
    assert.equal(median([10, null, 20, undefined, NaN]), 15);
    assert.equal(median([null, null]), null);
});

Deno.test('madrugada: noite sem a leitura das 06:00 não puxa o "fim" para baixo; início e fim das mesmas noites', () => {
    const readings = [];
    // noite 1: 120 → 110; noite 2: 120 → (sem leituras depois das 05:40)
    for (let t = at(1, 0) - 3 * HOUR; t <= at(1, 7); t += 5 * MIN) readings.push({ timeMs: t, val: t <= at(1, 0) ? 120 : 120 - ((t - at(1, 0)) / (6 * HOUR)) * 10 });
    for (let t = at(2, 0) - 3 * HOUR; t <= at(2, 5, 40); t += 5 * MIN) readings.push({ timeMs: t, val: 120 });
    const r = overnightReport({ treatments: [], readings, startMs: at(1, 0), endMs: at(2, 8), clock });
    assert.equal(r.clean, 2);
    assert.deepEqual([Math.round(r.meanStart), Math.round(r.meanEnd), Math.round(r.medianPerHour * 6)], [120, 110, -10]);
});

Deno.test('madrugada: café da manhã a partir das 05:00 encerra a janela em vez de tirar a noite; antes disso, a noite fica de fora', () => {
    // sobe 10 por hora desde 00:00 e, com o café das 05:20, dispara
    const meal = at(1, 5, 20);
    const readings = series(at(0, 20), at(1, 11), t => (t <= at(1, 0) ? 100 : t <= meal ? 100 + ((t - at(1, 0)) / HOUR) * 10 : 250));
    const run = tr => overnightReport({ treatments: tr, readings, startMs: at(1, 0), endMs: at(1, 12), clock });
    const r = run([{ carbs: 40, created_at: iso(meal) }, { insulin: 5, created_at: iso(meal + 5 * MIN) }]);
    assert.deepEqual([r.clean, r.earlyEnds, r.list[0].to, r.list[0].end], [1, 1, meal, 153]);
    assert.ok(Math.abs(r.medianPerHour - 10) < 0.2);
    // a subida do café não entra na curva nem na conta de glicose alta
    assert.equal(r.list[0].high, false);
    assert.equal(r.curve.find(c => c.min === 315).n, 1);
    assert.equal(r.curve.find(c => c.min === 330).n, 0);
    // só o bolus (antes do café) também encerra; vale o que veio primeiro
    assert.equal(run([{ insulin: 5, created_at: iso(at(1, 5, 10)) }, { carbs: 40, created_at: iso(meal) }]).list[0].to, at(1, 5, 10));
    // exatamente às 05:00 já é café; às 04:59, não
    assert.deepEqual([run([{ carbs: 40, created_at: iso(at(1, 5)) }]).clean, run([{ carbs: 40, created_at: iso(at(1, 4, 59)) }]).clean], [1, 0]);
    // café depois das 06:00: a madrugada vai até 06:00, como sempre
    const usual = run([{ carbs: 40, created_at: iso(at(1, 7)) }]);
    assert.deepEqual([usual.list[0].to, usual.earlyEnds], [at(1, 6), 0]);
    // o microbolus do loop não é café
    assert.equal(run([{ insulin: 0.3, isSMB: true, created_at: iso(meal) }]).list[0].to, at(1, 6));
});

Deno.test('madrugada: subida da manhã, das 03:00 até o primeiro registro (no máximo 10:00)', () => {
    // plana até 05:00 e depois sobe 20 por hora
    const f = day => t => (t <= at(day, 5) ? 100 : 100 + ((t - at(day, 5)) / HOUR) * 20);
    const readings = [...series(at(0, 20), at(1, 11), f(1)), ...series(at(1, 20), at(2, 11), f(2)), ...series(at(2, 20), at(3, 11), f(3))];
    const tr = [{ carbs: 40, created_at: iso(at(1, 5, 30)) }, { insulin: 4, created_at: iso(at(2, 7)) }];
    const r = overnightReport({ treatments: tr, readings, startMs: at(1, 0), endMs: at(3, 12), clock });
    // dia 1: café às 05:30; dia 2: bolus às 07:00; dia 3: sem registro, até 10:00
    assert.deepEqual(r.list.map(n => [n.morning.until, n.morning.rise]), [[at(1, 5, 30), 10], [at(2, 7), 40], [at(3, 10), 100]]);
    assert.deepEqual([r.morning.count, r.morning.rose, r.morning.median], [3, 2, 40]);
    // manhã que ainda não acabou (período até 08:00, sem registro) não entra; a madrugada, sim
    const now = overnightReport({ treatments: [], readings, startMs: at(3, 0), endMs: at(3, 8), clock });
    assert.deepEqual([now.clean, now.list[0].morning, now.morning.count, now.morning.median], [1, null, 0, null]);
    // sensor parado depois das 06:00: a noite vale, a manhã não
    const gap = overnightReport({ treatments: [], readings: readings.filter(x => x.timeMs <= at(3, 6)), startMs: at(3, 0), endMs: at(3, 12), clock });
    assert.deepEqual([gap.clean, gap.morning.count], [1, 0]);
});
