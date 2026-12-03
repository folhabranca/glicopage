import assert from 'node:assert/strict';
import { scheduleValueAt, activeProfile, basalByHour, devicePrediction, localForecast, carbsUnlogged, forecastBand, dailyPattern, habitForecast, HABIT_BAND, habitSkill, devicePredictionNear, situationSkill } from '../app/js/forecast.js';
import { setUnits, fmtBg, fromDisplay, toDisplay, rangeLabel, fmtDelta, normalizeUnits, parseDecimal } from '../app/js/units.js';

const MIN = 60 * 1000;

Deno.test('scheduleValueAt escolhe o bloco do horário', () => {
    const sens = [{ time: '00:00', value: 40 }, { time: '06:30', value: 55 }, { time: '18:00', value: 45 }];
    assert.equal(scheduleValueAt(sens, new Date(2026, 0, 1, 3, 0)), 40);
    assert.equal(scheduleValueAt(sens, new Date(2026, 0, 1, 6, 29)), 40);
    assert.equal(scheduleValueAt(sens, new Date(2026, 0, 1, 6, 30)), 55);
    assert.equal(scheduleValueAt(sens, new Date(2026, 0, 1, 23, 0)), 45);
    assert.equal(scheduleValueAt([], new Date()), null);
});

Deno.test('activeProfile converte ISF de mmol/L para mg/dL', () => {
    const docs = [{ defaultProfile: 'P', store: { P: { units: 'mmol', sens: [{ time: '00:00', value: 2.5 }], carbratio: [{ time: '00:00', value: 12 }], dia: 5 } } }];
    const p = activeProfile(docs, new Date(2026, 0, 1, 12).getTime());
    assert.equal(p.isf, 45);
    assert.equal(p.cr, 12);
    assert.equal(p.dia, 5);
    assert.equal(activeProfile([]), null);
});

Deno.test('basalByHour respeita blocos de meia hora', () => {
    const b = basalByHour([{ time: '00:00', value: 0.8 }, { time: '05:30', value: 1.2 }]);
    assert.equal(b[5], 0.8);
    assert.equal(b[6], 1.2);
});

Deno.test('devicePrediction usa previsão do Loop/AAPS quando recente', () => {
    const now = Date.parse('2026-10-12T12:00:00Z');
    const aaps = [{ openaps: { suggested: { deliverAt: '2026-10-12T11:58:00Z', predBGs: { IOB: [120, 118, 115] } } } }];
    const p = devicePrediction(aaps, now);
    assert.equal(p.source, 'AAPS/OpenAPS (IOB)');
    assert.equal(p.points.length, 3);
    assert.equal(p.points[1].timeMs - p.points[0].timeMs, 5 * MIN);

    const loop = [{ loop: { predicted: { startDate: '2026-10-12T11:59:00Z', values: [100, 102, 104] } } }];
    assert.equal(devicePrediction(loop, now).source, 'Loop');

    const old = [{ loop: { predicted: { startDate: '2026-10-12T10:00:00Z', values: [100, 102] } } }];
    assert.equal(devicePrediction(old, now), null);
});

Deno.test('localForecast sem perfil: só tendência, no máximo 30 min', () => {
    const t0 = Date.now();
    const readings = [100, 104, 108, 112].map((val, i) => ({ val, timeMs: t0 + i * 5 * MIN }));
    const f = localForecast({ readings, iob: 3, cob: 40 });
    assert.equal(f.usesProfile, false);
    assert.equal(f.points.at(-1).timeMs - readings.at(-1).timeMs, 30 * MIN);
    // momento se estabiliza em 15 min: 0,8 mg/dL/min × 7,5 min de efeito equivalente = +6
    assert.equal(f.points.at(-1).val, 118);
});

Deno.test('localForecast com perfil aplica IOB e COB', () => {
    const t0 = Date.now();
    const flat = [120, 120, 120, 120].map((val, i) => ({ val, timeMs: t0 + i * 5 * MIN }));
    const insulinOnly = localForecast({ readings: flat, iob: 2, cob: 0, isf: 50, cr: 10 });
    assert.ok(insulinOnly.points.at(-1).val < 120);
    const carbsOnly = localForecast({ readings: flat, iob: 0, cob: 30, isf: 50, cr: 10 });
    assert.ok(carbsOnly.points.at(-1).val > 120);
    assert.equal(insulinOnly.points.length, 19); // 0..90 min em passos de 5
});

Deno.test('unidades: mg/dL e mmol/L', () => {
    assert.equal(normalizeUnits('mmol'), 'mmol/L');
    assert.equal(normalizeUnits(undefined), 'mg/dL');
    setUnits('mg/dL');
    assert.equal(fmtBg(123.4), '123');
    assert.equal(fromDisplay('70'), 70);
    assert.equal(rangeLabel('high'), 'Alto (181-250)');
    setUnits('mmol/L');
    assert.equal(fmtBg(180), '10,0');
    assert.equal(toDisplay(72), 4);
    assert.equal(fromDisplay('3,9'), 70);
    assert.equal(fmtDelta(-9), '-0,5');
    assert.equal(rangeLabel('target'), 'No alvo (3,9-10,0)');
    setUnits('mg/dL');
});

Deno.test('activeProfile lê ISF no horário do fuso do paciente', () => {
    const docs = [{ defaultProfile: 'P', store: { P: { timezone: 'Asia/Tokyo', sens: [{ time: '00:00', value: 40 }, { time: '12:00', value: 60 }], carbratio: [{ time: '00:00', value: 10 }] } } }];
    // 03:00 UTC = 12:00 em Tóquio → bloco das 12h
    const p = activeProfile(docs, Date.UTC(2026, 0, 1, 3, 0));
    assert.equal(p.isf, 60);
    assert.equal(p.timeZone, 'Asia/Tokyo');
});

Deno.test('localForecast usa a fração de ação da insulina recebida', () => {
    const t0 = Date.now();
    const flat = [120, 120, 120, 120].map((val, i) => ({ val, timeMs: t0 + i * 5 * MIN }));
    const half = localForecast({ readings: flat, iob: 2, cob: 0, isf: 50, cr: 10, insulinActed: () => 0.5 });
    assert.equal(half.insulinCurve, true);
    assert.equal(half.points.at(-1).val, 70); // 120 − 2 U × 50 × 0,5
    const approx = localForecast({ readings: flat, iob: 2, cob: 0, isf: 50, cr: 10 });
    assert.equal(approx.insulinCurve, false);
});

Deno.test('parseDecimal: vírgula ou ponto, do teclado decimal do celular', () => {
    assert.equal(parseDecimal('3,5'), 3.5);
    assert.equal(parseDecimal(' 3.5 '), 3.5);
    assert.equal(parseDecimal('45'), 45);
    assert.equal(parseDecimal(',5'), 0.5);
    assert.ok(Number.isNaN(parseDecimal('')));
    assert.ok(Number.isNaN(parseDecimal('3,5,1')));
    assert.ok(Number.isNaN(parseDecimal('abc')));
    assert.ok(Number.isNaN(parseDecimal('1e3')));
});

const HOUR = 60 * MIN;
const iso = ms => new Date(ms).toISOString();

Deno.test('refeições sem registro: bolus sem carboidrato perto na maioria das doses do dia', () => {
    const now = Date.UTC(2026, 10, 28, 20);
    const bolus = (h, u) => ({ insulin: u, created_at: iso(now - h * HOUR) });
    const carbs = (h, g) => ({ carbs: g, created_at: iso(now - h * HOUR) });
    assert.equal(carbsUnlogged([bolus(13, 4), bolus(8, 5), bolus(2, 4)], { now }), true);
    assert.equal(carbsUnlogged([bolus(13, 4), carbs(13, 40), bolus(8, 5), carbs(8.2, 60), bolus(2, 4)], { now }), false);
    // uma dose só não basta para concluir; microbolus do loop não contam
    assert.equal(carbsUnlogged([bolus(2, 4)], { now }), false);
    assert.equal(carbsUnlogged([{ ...bolus(3, 0.3), isSMB: true }, { ...bolus(2, 0.3), isSMB: true }], { now }), false);
});

Deno.test('faixa da estimativa: percentis da variação em cada intervalo', () => {
    const t0 = Date.UTC(2026, 10, 28);
    // sobe e desce 30 mg/dL a cada 2 h: em 60 min a glicose muda entre −30 e +30
    const readings = Array.from({ length: 300 }, (_, i) => ({ timeMs: t0 + i * 5 * MIN, val: 120 + 15 * Math.sin((i * 5) / 120 * 2 * Math.PI) }));
    const band = forecastBand(readings);
    assert.ok(band[60].lo < -20 && band[60].hi > 20);
    assert.ok(band[5].hi < band[60].hi);
    assert.equal(forecastBand(readings.slice(0, 30)), null);
});

Deno.test('padrão do dia: mediana do mesmo horário em vários dias, no fuso do paciente', async () => {
    const { makeClock } = await import('../app/js/clock.js');
    const clock = makeClock('America/Recife'); // UTC−3
    const day0 = Date.UTC(2026, 10, 1, 3); // 00:00 no Recife
    const readings = [];
    for (let d = 0; d < 5; d++) {
        for (let m = 0; m < 1440; m += 5) {
            // 100 de madrugada, 200 das 12:00 às 14:00
            readings.push({ timeMs: day0 + d * 1440 * MIN + m * MIN, val: m >= 720 && m < 840 ? 200 : 100 });
        }
    }
    const at = dailyPattern(readings, { clock });
    assert.equal(at(day0 + 10 * 1440 * MIN + 3 * 60 * MIN), 100);
    assert.equal(at(day0 + 10 * 1440 * MIN + 13 * 60 * MIN), 200);
    // menos de 3 dias: sem padrão
    assert.equal(dailyPattern(readings.slice(0, 2 * 288), { clock }), null);
    assert.equal(dailyPattern([], { clock }), null);
});

Deno.test('estimativa pelo hábito: volta aos poucos ao padrão do horário, sem padrão vai à mediana', () => {
    const t0 = Date.UTC(2026, 10, 28, 12);
    const flat = Array.from({ length: 12 }, (_, i) => ({ timeMs: t0 + i * 5 * MIN, val: 200 }));
    const now = flat.at(-1).timeMs;
    const f = habitForecast({ readings: flat, pattern: () => 100 });
    assert.equal(f.habit, true);
    assert.equal(f.usedPattern, true);
    assert.equal(f.usesProfile, false);
    const at = m => f.points.find(p => p.timeMs === now + m * MIN).val;
    // 1 − e^(−90/130) ≈ 0,50: metade do caminho de 200 até 100 em 90 min
    assert.equal(at(90), 150);
    assert.ok(at(30) > at(60) && at(60) > at(90));
    // sem padrão: a mediana das leituras do dia
    const history = [...Array.from({ length: 20 }, (_, i) => ({ timeMs: t0 - (i + 1) * 30 * MIN, val: 120 })), ...flat];
    const g = habitForecast({ readings: flat, history, pattern: () => null });
    assert.equal(g.usedPattern, false);
    assert.ok(g.points.at(-1).val < 200 && g.points.at(-1).val > 120);
    assert.equal(habitForecast({ readings: [] }), null);
});

Deno.test('faixa da estimativa pelo hábito: do 10º ao 90º percentil (mais estreita que a padrão)', () => {
    const t0 = Date.UTC(2026, 10, 28);
    const readings = Array.from({ length: 300 }, (_, i) => ({ timeMs: t0 + i * 5 * MIN, val: 120 + 15 * Math.sin((i * 5) / 120 * 2 * Math.PI) }));
    const wide = forecastBand(readings);
    const narrow = forecastBand(readings, HABIT_BAND);
    assert.ok(narrow[60].hi <= wide[60].hi && narrow[60].lo >= wide[60].lo);
});

Deno.test('habitSkill: erro e faixa pelos dias desta pessoa, cada dia testado sem ele mesmo', async () => {
    const { makeClock } = await import('../app/js/clock.js');
    const clock = makeClock('America/Recife');
    const start = Date.UTC(2026, 10, 1, 3); // 00:00 em Recife
    // 14 dias iguais: uma onda de 100 a 180 por dia, de 5 em 5 min; o hábito prevê quase perfeito
    const wave = ms => 140 + 40 * Math.sin((2 * Math.PI * ((ms - start) % (24 * 60 * MIN))) / (24 * 60 * MIN));
    const same = Array.from({ length: 14 * 288 }, (_, i) => ({ timeMs: start + i * 5 * MIN, val: Math.round(wave(start + i * 5 * MIN)) }));
    const s = habitSkill(same, { clock });
    assert.ok(s && s.origins > 500, `instantes: ${s?.origins}`);
    assert.ok(s.mae[30] < 5 && s.mae[90] < 10, JSON.stringify([s.mae[30], s.mae[90]]));
    // com ruído de ±30 dia a dia, o erro cresce com o horizonte e a faixa abre
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
    const offsets = Array.from({ length: 14 }, () => rand() * 60);
    const noisy = same.map((r, i) => ({ ...r, val: Math.round(r.val + offsets[Math.floor(i / 288)]) }));
    const n = habitSkill(noisy, { clock });
    assert.ok(n.mae[90] > n.mae[15], JSON.stringify([n.mae[15], n.mae[90]]));
    assert.ok(n.band[90].lo < 0 && n.band[90].hi > 0 && n.band[90].hi - n.band[90].lo > n.band[15].hi - n.band[15].lo);
    // poucos dias: sem padrão, sem conta
    assert.equal(habitSkill(same.slice(0, 2 * 288), { clock }), null);
    assert.equal(habitSkill([], { clock }), null);
});

Deno.test('devicePredictionNear: a previsão do loop feita perto do horário pedido', () => {
    const at = Date.UTC(2026, 11, 3, 12);
    const item = (min, first) => ({ openaps: { suggested: { deliverAt: new Date(at + min * MIN).toISOString(), predBGs: { IOB: [first, first + 5, first + 10] } } } });
    const ds = [item(30, 200), item(5, 150), item(-1, 120)];
    assert.equal(devicePredictionNear(ds, at).points[0].val, 120);
    assert.equal(devicePredictionNear(ds, at + 30 * MIN).points[0].val, 200);
    assert.equal(devicePredictionNear(ds, at + 15 * MIN), null);
});

Deno.test('situationSkill: faixa só com os instantes parecidos com agora, soltando filtros quando faltam', async () => {
    const { makeClock } = await import('../app/js/clock.js');
    const clock = makeClock('America/Recife');
    const start = Date.UTC(2026, 10, 1, 3); // 00:00 em Recife
    const DAY = 24 * 60 * MIN;
    // madrugada plana em 110; às 13:00 um almoço sem registro (sobe até ~200 e volta em 3 h), com bolus;
    // o horário do almoço varia de um dia para outro, então o hábito erra muito à tarde
    const meals = Array.from({ length: 14 }, (_, d) => start + d * DAY + (12 * 60 + (d % 5) * 30) * MIN);
    const valAt = ms => {
        const meal = meals.find(m => ms >= m && ms < m + 3 * 60 * MIN);
        return meal ? 110 + 90 * Math.sin(Math.PI * (ms - meal) / (3 * 60 * MIN)) : 110;
    };
    const readings = Array.from({ length: 14 * 288 }, (_, i) => ({ timeMs: start + i * 5 * MIN, val: Math.round(valAt(start + i * 5 * MIN)) }));
    const skill = habitSkill(readings, { clock, events: meals });
    assert.ok(skill?.records.length > 500);
    const night = situationSkill(skill, { quiet: true, minute: 3 * 60, slope: 0 });
    const afternoon = situationSkill(skill, { quiet: false, minute: 14 * 60, slope: 2 });
    assert.ok(night.filters.includes('quiet') && night.filters.includes('part'), JSON.stringify(night.filters));
    const w = r => r.band[90].hi - r.band[90].lo;
    assert.ok(w(night) < w(skill) / 2, `madrugada ${w(night)} × todos ${w(skill)}`);
    assert.ok(w(afternoon) > w(night), `tarde ${w(afternoon)} × madrugada ${w(night)}`);
    // sem os tratamentos, a insulina sai da comparação
    assert.ok(!situationSkill(skill, { quiet: null, minute: 3 * 60, slope: 0 }).filters.includes('quiet'));
    // poucos instantes parecidos: solta filtros até ter o mínimo
    assert.ok(situationSkill(skill, { quiet: true, minute: 3 * 60, slope: 0 }, { min: 600 }).filters.length < 2);
    assert.equal(situationSkill(null, { quiet: true, minute: 0, slope: 0 }), null);
});

Deno.test('localForecast usa o efeito dos carboidratos recebido; sem ele, 20 g/h a partir de agora', () => {
    const t0 = Date.now();
    const flat = [120, 120, 120, 120].map((val, i) => ({ val, timeMs: t0 + i * 5 * MIN }));
    const given = localForecast({ readings: flat, iob: 0, cob: 60, isf: 50, cr: 10, carbEffect: m => m });
    assert.equal(given.points.find(p => p.timeMs === flat[3].timeMs + 30 * MIN).val, 150);
    // sem a forma: 60 g a 20 g/h → em 15 min, 5 g × 5 = +25 (antes, a exponencial dava +118)
    const fallback = localForecast({ readings: flat, iob: 0, cob: 60, isf: 50, cr: 10 });
    assert.equal(fallback.points.find(p => p.timeMs === flat[3].timeMs + 15 * MIN).val, 145);
    // pelo sensor a tendência já está no efeito dos carboidratos: sem o momento
    const rising = [100, 105, 110, 115].map((val, i) => ({ val, timeMs: t0 + i * 5 * MIN }));
    const noMomentum = localForecast({ readings: rising, iob: 0, cob: 60, isf: 50, cr: 10, carbEffect: () => 0, momentum: false });
    assert.equal(noMomentum.points.at(-1).val, 115);
});
