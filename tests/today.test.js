// tests/today.test.js
import assert from 'node:assert/strict';
import { todaySummary, ago, readingFreshness, insulinOnBoard, carbsOnBoard, sensorCarbsOnBoard, sensorCobCurve, cobCurve, glucoseToday, bolusSeries, insulinActedFraction, peakOf, currentActionWindow, pendingActionWindows, attentionWindows, attentionSpan, ATTENTION_START_MIN, doseActionWindows, mergeSpans, carbEffect } from '../app/js/today.js';

const MIN = 60 * 1000;
const NOW = Date.UTC(2026, 10, 1, 15, 0);
const START = Date.UTC(2026, 10, 1, 3, 0); // 00:00 do paciente (UTC-3)
const at = ms => new Date(ms).toISOString();

Deno.test('hoje: somas desde a meia-noite; último bolus e carboidrato nas últimas 24 h', () => {
    const list = [
        { eventType: 'Correction Bolus', insulin: 0.3, isSMB: true, created_at: at(NOW - 5 * MIN) },
        { eventType: 'SMB', insulin: 0.2, type: 'SMB', created_at: at(NOW - 10 * MIN) },
        { eventType: 'Meal Bolus', insulin: 4, carbs: 40, created_at: at(NOW - 80 * MIN) },
        { eventType: 'Correction Bolus', insulin: 1.5, created_at: at(NOW - 3 * 60 * MIN) },
        { eventType: 'Meal Bolus', insulin: 5, carbs: 50, created_at: at(START - 2 * 60 * MIN) } // ontem
    ];
    const s = todaySummary(list, START, NOW);
    assert.equal(s.carbs, 40);
    assert.equal(s.insulin, 6);           // 0,3 + 0,2 + 4 + 1,5: os microbolus contam na soma do dia
    assert.equal(s.count, 4);
    assert.deepEqual(s.lastBolus, { insulin: 4, at: NOW - 80 * MIN });   // microbolus automáticos não contam
    assert.deepEqual(s.lastCarbs, { carbs: 40, at: NOW - 80 * MIN });
});

Deno.test('hoje: sem nada nas últimas 24 h', () => {
    const s = todaySummary([], START, NOW);
    assert.deepEqual([s.carbs, s.insulin, s.count, s.lastBolus, s.lastCarbs], [0, 0, 0, null, null]);
});

Deno.test('hoje: o último vale mesmo se veio de ontem', () => {
    const s = todaySummary([{ eventType: 'Meal Bolus', insulin: 5, carbs: 50, created_at: at(START - 60 * MIN) }], START, NOW);
    assert.equal(s.count, 0);
    assert.deepEqual(s.lastBolus, { insulin: 5, at: START - 60 * MIN });
});

Deno.test('hoje: o último bolus e os últimos carboidratos são só das últimas 24 h', () => {
    const s = todaySummary([{ eventType: 'Meal Bolus', insulin: 5, carbs: 50, created_at: at(NOW - 25 * 60 * MIN) }], START, NOW);
    assert.deepEqual([s.lastBolus, s.lastCarbs], [null, null]);
});

Deno.test('readingFreshness: atual até 15 min, antiga até 60, depois o valor some', () => {
    assert.equal(readingFreshness(0), 'fresh');
    assert.equal(readingFreshness(15), 'fresh');
    assert.equal(readingFreshness(15.5), 'old');
    assert.equal(readingFreshness(60), 'old');
    assert.equal(readingFreshness(61), 'gone');
    assert.equal(readingFreshness(Infinity), 'gone');
    assert.equal(readingFreshness(NaN), 'gone');
    assert.equal(readingFreshness(20, { staleMinutes: 30 }), 'fresh');
    assert.equal(readingFreshness(40, { hideMinutes: 30 }), 'gone');
});

Deno.test('ago: minutos e horas', () => {
    assert.equal(ago(NOW - 30 * 1000, NOW), 'agora');
    assert.equal(ago(NOW - 35 * MIN, NOW), 'há 35 min');
    assert.equal(ago(NOW - 80 * MIN, NOW), 'há 1 h 20 min');
    assert.equal(ago(NOW - 120 * MIN, NOW), 'há 2 h');
    assert.equal(ago(NOW - (24 * 60 - 1) * MIN, NOW), 'há 23 h 59 min');
    assert.equal(ago(NOW - 24 * 60 * MIN, NOW), 'há 1 dia');
    assert.equal(ago(NOW - (53 * 60 + 3) * MIN, NOW), 'há 2 dias e 5 horas');
    assert.equal(ago(NOW - (47 * 60 + 59) * MIN, NOW), 'há 1 dia e 23 horas');
});

Deno.test('insulina ativa: o valor do Nightscout vale primeiro', () => {
    const r = insulinOnBoard({ fromServer: 1.25, deviceStatus: [], treatments: [{ insulin: 5, created_at: at(NOW) }], dia: 3, now: NOW });
    assert.deepEqual(r, { iob: 1.25, source: 'nightscout' });
});

Deno.test('insulina ativa: sem o plugin iob, usa a do loop dos últimos 30 min', () => {
    const deviceStatus = [
        { device: 'loop://iPhone', created_at: at(NOW - 2 * MIN), loop: { iob: { iob: 2.345, timestamp: at(NOW - 2 * MIN) } } },
        { device: 'openaps://x', created_at: at(NOW - 40 * MIN), openaps: { iob: { iob: 9, timestamp: at(NOW - 40 * MIN) } } }
    ];
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus, treatments: [], dia: 3, now: NOW }), { iob: 2.345, source: 'loop' });
    // só o registro antigo: não serve, calcula pelos bolus
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus: deviceStatus.slice(1), treatments: [], dia: 3, now: NOW }), { iob: 0, source: 'registros', dia: 3 });
});

Deno.test('insulina ativa: sem loop, calcula pelos bolus com a curva do Nightscout', () => {
    const treatments = [
        { eventType: 'Correction Bolus', insulin: 2, created_at: at(NOW - 60 * MIN) },
        { eventType: 'Meal Bolus', insulin: 4, created_at: at(NOW - 4 * 60 * MIN) },  // passou da DIA
        { eventType: 'Meal Bolus', insulin: 3, created_at: at(NOW + 10 * MIN) },      // no futuro
        { eventType: 'Carb Correction', carbs: 15, created_at: at(NOW - 10 * MIN) }
    ];
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus: [], treatments, dia: 3, now: NOW }), { iob: 1.422, source: 'registros', dia: 3 });
    // DIA 6 h: 120 min valem o mesmo que 60 min com DIA 3 h
    const later = [{ insulin: 2, created_at: at(NOW - 120 * MIN) }];
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus: [], treatments: later, dia: 6, now: NOW }), { iob: 1.422, source: 'registros', dia: 6 });
    // sem DIA no perfil: 3 h, como o Nightscout
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus: [], treatments, dia: null, now: NOW }), { iob: 1.422, source: 'registros', dia: 3 });
});

Deno.test('insulina ativa: sem nenhuma fonte, não inventa zero', () => {
    assert.deepEqual(insulinOnBoard({ fromServer: null, deviceStatus: null, treatments: null, dia: 3, now: NOW }), { iob: null, source: null });
});

// Curva exponencial do AAPS/Trio (oref), com o pico em 75 min nas duas (na ultrarrápida, o AAPS usa 55)
Deno.test('insulina ativa: ultrarrápida, 4 U há 2 h com DIA 5 h deixam ~1,64 U', () => {
    const treatments = [{ insulin: 4, created_at: at(NOW - 120 * MIN) }];
    const r = insulinOnBoard({ fromServer: 3.06, deviceStatus: [], treatments, dia: 5, curve: 'ultra', now: NOW });
    assert.equal(r.source, 'ultra');
    assert.equal(r.dia, 5);
    assert.ok(Math.abs(r.iob - 1.64) < 0.02, `iob ${r.iob}`);
});

Deno.test('insulina ativa: o pico padrão da ultrarrápida é 75 min; com 55 (o do AAPS), a insulina acaba mais cedo', () => {
    const treatments = [{ insulin: 4, created_at: at(NOW - 120 * MIN) }];
    const iob = (curve, peak) => insulinOnBoard({ fromServer: null, treatments, dia: 5, curve, peak, now: NOW }).iob;
    assert.equal(peakOf('ultra'), 75);
    assert.equal(iob('ultra'), iob('ultra', 75));
    assert.ok(Math.abs(iob('ultra', 55) - 1.152) < 0.02);
    assert.ok(iob('ultra') > iob('ultra', 55));
});

Deno.test('insulina ativa: curva exponencial começa cheia e zera na DIA; DIA menor que 5 h vira 5 h', () => {
    const now = [{ insulin: 2, created_at: at(NOW) }];
    assert.equal(insulinOnBoard({ fromServer: null, treatments: now, dia: 5, curve: 'ultra', now: NOW }).iob, 2);
    const old = [{ insulin: 2, created_at: at(NOW - 5 * 60 * MIN) }];
    assert.equal(insulinOnBoard({ fromServer: null, treatments: old, dia: 5, curve: 'ultra', now: NOW }).iob, 0);
    const short = insulinOnBoard({ fromServer: null, treatments: old.slice(0, 0), dia: 3, curve: 'ultra', now: NOW });
    assert.equal(short.dia, 5);
});

Deno.test('insulina ativa: o loop continua valendo com a curva escolhida', () => {
    const deviceStatus = [{ created_at: at(NOW - MIN), openaps: { iob: { iob: 1.5, timestamp: at(NOW - MIN) } } }];
    const r = insulinOnBoard({ fromServer: 2, deviceStatus, treatments: [{ insulin: 4, created_at: at(NOW) }], dia: 5, curve: 'ultra', now: NOW });
    assert.deepEqual(r, { iob: 1.5, source: 'loop' });
});

// COB: mesmas fontes do Nightscout (plugin cob). Perfil com ISF, relação e absorção (g/h)
const PROFILE = { isf: 45, cr: 12, carbsHr: 30, dia: 5 };

Deno.test('carboidratos ativos: o valor do Nightscout vale primeiro', () => {
    assert.deepEqual(carbsOnBoard({ fromServer: 12, treatments: [], profile: PROFILE, now: NOW }), { cob: 12, source: 'nightscout' });
});

Deno.test('carboidratos ativos: depois, o do loop dos últimos 10 min', () => {
    const recent = [{ created_at: at(NOW - 3 * MIN), openaps: { suggested: { COB: 30 } } }];
    assert.deepEqual(carbsOnBoard({ fromServer: null, deviceStatus: recent, treatments: [], profile: PROFILE, now: NOW }), { cob: 30, source: 'loop' });
    const loop = [{ created_at: at(NOW - 2 * MIN), loop: { cob: { cob: 18.4, timestamp: at(NOW - 2 * MIN) } } }];
    assert.deepEqual(carbsOnBoard({ fromServer: null, deviceStatus: loop, treatments: [], profile: PROFILE, now: NOW }), { cob: 18.4, source: 'loop' });
    const old = [{ created_at: at(NOW - 15 * MIN), openaps: { suggested: { COB: 30 } } }];
    assert.equal(carbsOnBoard({ fromServer: null, deviceStatus: old, treatments: [], profile: PROFILE, now: NOW }).source, 'registros');
});

Deno.test('carboidratos ativos: 30 g há 30 min a 30 g/h, sem insulina, restam 25 g', () => {
    // começa a ser absorvido 20 min depois e leva 60 min: termina 80 min depois, faltam 50 min × 0,5 g/min
    const treatments = [{ carbs: 30, created_at: at(NOW - 30 * MIN) }];
    assert.deepEqual(carbsOnBoard({ fromServer: null, treatments, profile: PROFILE, now: NOW }), { cob: 25, source: 'registros', carbsHr: 30 });
    const gone = [{ carbs: 30, created_at: at(NOW - 90 * MIN) }];
    assert.equal(carbsOnBoard({ fromServer: null, treatments: gone, profile: PROFILE, now: NOW }).cob, 0);
});

Deno.test('carboidratos ativos: uma refeição só começa a ser descontada quando a anterior termina', () => {
    // 1ª termina 20 min no futuro (10 g); a 2ª começa aí e termina 80 min no futuro (40 g, limitado a 30)
    const treatments = [{ carbs: 30, created_at: at(NOW - 30 * MIN) }, { carbs: 30, created_at: at(NOW - 60 * MIN) }];
    assert.equal(carbsOnBoard({ fromServer: null, treatments, profile: PROFILE, now: NOW }).cob, 40);
});

Deno.test('carboidratos ativos: insulina agindo atrasa a absorção, conforme a curva escolhida', () => {
    const treatments = [{ carbs: 30, created_at: at(NOW - 30 * MIN) }, { insulin: 3, created_at: at(NOW - 30 * MIN) }];
    const ns = carbsOnBoard({ fromServer: 99, treatments, profile: PROFILE, now: NOW, curve: 'nightscout' });
    const ultra = carbsOnBoard({ fromServer: 99, treatments, profile: PROFILE, now: NOW, curve: 'ultra' });
    assert.equal(ns.cob, 99);                 // com a curva do Nightscout, vale o valor dele
    assert.equal(ultra.source, 'ultra');      // com outra curva, recalcula
    assert.ok(ultra.cob > 25 && ultra.cob <= 30, `ultra ${ultra.cob}`);
    const local = carbsOnBoard({ fromServer: null, treatments, profile: PROFILE, now: NOW });
    assert.ok(local.cob > 25 && local.cob !== ultra.cob, `nightscout ${local.cob}, ultra ${ultra.cob}`);
});

Deno.test('carboidratos ativos: sem ISF ou relação no perfil, não calcula; sem absorção, usa 20 g/h', () => {
    const treatments = [{ carbs: 30, created_at: at(NOW - 30 * MIN) }];
    assert.deepEqual(carbsOnBoard({ fromServer: null, treatments, profile: { ...PROFILE, cr: null }, now: NOW }), { cob: null, source: null });
    assert.deepEqual(carbsOnBoard({ fromServer: null, treatments, profile: null, now: NOW }), { cob: null, source: null });
    // 20 g/h: termina 20 + 90 = 110 min depois; faltam 80 min × 1/3 g/min
    const r = carbsOnBoard({ fromServer: null, treatments, profile: { ...PROFILE, carbsHr: null }, now: NOW });
    assert.equal(r.carbsHr, 20);
    assert.equal(r.cob, 26.7); // 80 / 3, com uma casa
});

// COB pelo sensor, como o AAPS (oref1): a cada 5 min, desvio = variação da glicose − efeito da
// insulina; absorvido = max(desvio, 8 mg/dL) × relação ÷ ISF. ISF 45 e relação 12: 1 mg/dL = 0,267 g
const T0 = NOW - 30 * MIN;
const series = (from, to, f) => {
    const out = [];
    for (let t = from; t <= to; t += 5 * MIN) out.push({ timeMs: t, val: f(t) });
    return out;
};

Deno.test('COB pelo sensor: glicose subindo 10 mg/dL a cada 5 min absorve 2,67 g por leitura', () => {
    const readings = series(T0 - 10 * MIN, NOW, t => (t <= T0 ? 120 : 120 + (t - T0) / MIN * 2));
    const treatments = [{ carbs: 30, created_at: at(T0) }];
    // 6 leituras depois da refeição × 10 × 12 / 45 = 16 g absorvidos
    assert.deepEqual(sensorCarbsOnBoard({ readings, treatments, profile: PROFILE, now: NOW }), { cob: 14, source: 'sensor' });
});

Deno.test('COB pelo sensor: glicose parada absorve o mínimo (8 mg/dL a cada 5 min)', () => {
    const readings = series(T0 - 10 * MIN, NOW, () => 120);
    const treatments = [{ carbs: 30, created_at: at(T0) }];
    // 6 × 8 × 12 / 45 = 12,8 g
    assert.deepEqual(sensorCarbsOnBoard({ readings, treatments, profile: PROFILE, now: NOW }), { cob: 17.2, source: 'sensor' });
    // sem uma parte das leituras (buraco de 20 min), a reta entre elas dá o mesmo
    const holed = readings.filter(r => r.timeMs < T0 + 5 * MIN || r.timeMs > T0 + 20 * MIN);
    assert.equal(sensorCarbsOnBoard({ readings: holed, treatments, profile: PROFILE, now: NOW }).cob, 17.2);
});

Deno.test('COB pelo sensor: com insulina agindo, glicose parada quer dizer carboidrato sendo absorvido', () => {
    const readings = series(T0 - 10 * MIN, NOW, () => 120);
    // 4 U há pouco: efeito de ~6 mg/dL a cada 5 min, abaixo do mínimo — continua o mínimo
    const small = [{ carbs: 30, created_at: at(T0) }, { insulin: 4, created_at: at(T0 - 15 * MIN) }];
    assert.equal(sensorCarbsOnBoard({ readings, treatments: small, profile: PROFILE, now: NOW, curve: 'ultra' }).cob, 17.2);
    // 10 U perto do pico da Fiasp: ~17 mg/dL a cada 5 min, acima do mínimo — absorve mais
    const treatments = [{ carbs: 30, created_at: at(T0) }, { insulin: 10, created_at: at(T0 - 45 * MIN) }];
    const r = sensorCarbsOnBoard({ readings, treatments, profile: PROFILE, now: NOW, curve: 'ultra' });
    assert.equal(r.source, 'sensor');
    assert.ok(r.cob < 10, `cob ${r.cob}`);
});

Deno.test('COB pelo sensor: o que sobra depois de 6 h é descartado; refeição depois da última leitura conta inteira', () => {
    const start = NOW - 7 * 60 * MIN;
    const readings = series(start - 10 * MIN, NOW, () => 120);
    assert.equal(sensorCarbsOnBoard({ readings, treatments: [{ carbs: 500, created_at: at(start) }], profile: PROFILE, now: NOW }).cob, 0);
    const late = series(T0 - 10 * MIN, NOW - 3 * MIN, () => 120);
    assert.equal(sensorCarbsOnBoard({ readings: late, treatments: [{ carbs: 20, created_at: at(NOW - MIN) }], profile: PROFILE, now: NOW }).cob, 20);
});

Deno.test('COB pelo sensor: sem ISF/relação ou sem leituras desde a refeição, não calcula', () => {
    const readings = series(T0 - 10 * MIN, NOW, () => 120);
    const treatments = [{ carbs: 30, created_at: at(T0) }];
    assert.deepEqual(sensorCarbsOnBoard({ readings, treatments, profile: { ...PROFILE, isf: null }, now: NOW }), { cob: null, source: null });
    assert.deepEqual(sensorCarbsOnBoard({ readings: [], treatments, profile: PROFILE, now: NOW }), { cob: null, source: null });
    // leituras só da última meia hora não cobrem uma refeição de 2 h atrás
    const old = [{ carbs: 30, created_at: at(NOW - 120 * MIN) }];
    assert.deepEqual(sensorCarbsOnBoard({ readings, treatments: old, profile: PROFILE, now: NOW }), { cob: null, source: null });
    // sem refeição nas últimas 6 h: zero, sem precisar de leituras
    assert.deepEqual(sensorCarbsOnBoard({ readings: [], treatments: [], profile: PROFILE, now: NOW }), { cob: 0, source: 'sensor' });
});

Deno.test('COB pelo sensor: com loop, vale o COB que ele envia (ele já calcula assim, com autosens)', () => {
    const deviceStatus = [{ created_at: at(NOW - 2 * MIN), openaps: { suggested: { COB: 22 } } }];
    const readings = series(T0 - 10 * MIN, NOW, () => 120);
    assert.deepEqual(sensorCarbsOnBoard({ readings, deviceStatus, treatments: [{ carbs: 30, created_at: at(T0) }], profile: PROFILE, now: NOW }), { cob: 22, source: 'loop' });
});

Deno.test('glicose de hoje: tempo no alvo e média desde a meia-noite, sem leituras repetidas', () => {
    const readings = [
        { timeMs: START - 10 * MIN, val: 300 },                         // ontem: fora
        { timeMs: START + 5 * MIN, val: 100 }, { timeMs: START + 5 * MIN + 20 * 1000, val: 100 }, // repetida (2º uploader)
        { timeMs: START + 10 * MIN, val: 200 },
        { timeMs: START + 15 * MIN, val: 150 },
        { timeMs: START + 20 * MIN, val: 60 }
    ];
    const r = glucoseToday(readings, START);
    assert.equal(r.count, 4);
    assert.equal(r.inRange, 50);   // 100 e 150 de 4
    assert.equal(r.mean, 127.5);
    assert.equal(glucoseToday([], START), null);
    assert.equal(glucoseToday(readings.slice(0, 1), START), null);
});

Deno.test('hoje: sem o histórico do dia, só calcula se as leituras recentes cobrem desde 00:00', () => {
    const every5 = (from, to) => Array.from({ length: (to - from) / (5 * MIN) + 1 }, (_, i) => ({ timeMs: from + i * 5 * MIN, val: 120 }));
    // 12:00: as leituras recentes (3 h) não cobrem a manhã → não dá para dizer "hoje"
    assert.equal(glucoseToday(every5(NOW - 180 * MIN, NOW), START, { historyOk: false }), null);
    // 01:30: as recentes começam antes de 00:00 → cobrem o dia todo
    const early = START + 90 * MIN;
    assert.equal(glucoseToday(every5(early - 180 * MIN, early), START, { historyOk: false }).count, 19);
    // com o histórico, vale como antes
    assert.equal(glucoseToday(every5(NOW - 180 * MIN, NOW), START).count, 37);
});

Deno.test('curva dos bolus: uma camada por dose (microbolus juntos), a soma é a IOB e a ação soma a dose', () => {
    const treatments = [
        { eventType: 'Meal Bolus', insulin: 4, created_at: at(NOW - 120 * MIN) },
        { eventType: 'Correction Bolus', insulin: 2, created_at: at(NOW - 50 * MIN) },
        { eventType: 'SMB', insulin: 0.3, isSMB: true, created_at: at(NOW - 30 * MIN) },
        { eventType: 'SMB', insulin: 0.2, isSMB: true, created_at: at(NOW - 20 * MIN) },
        { eventType: 'Meal Bolus', insulin: 5, created_at: at(NOW - 10 * 60 * MIN) }, // acabou antes da janela
        { eventType: 'Note', notes: 'sem insulina', created_at: at(NOW - 60 * MIN) }
    ];
    for (const curve of ['nightscout', 'rapid', 'ultra']) {
        const s = bolusSeries({ treatments, from: NOW - 180 * MIN, to: NOW + 90 * MIN, dia: 5, curve });
        assert.equal(s.times.length, 55, curve);   // de 5 em 5 min
        assert.deepEqual(s.layers.map(l => [l.kind, l.insulin, l.at]),
            [['bolus', 4, NOW - 120 * MIN], ['bolus', 2, NOW - 50 * MIN], ['smb', 0.5, NOW - 30 * MIN]], curve);
        // a soma das camadas agora é a IOB calculada pelos registros
        const i = s.times.indexOf(NOW);
        const sum = s.layers.reduce((acc, l) => acc + l.iob[i], 0);
        const iob = insulinOnBoard({ fromServer: null, deviceStatus: null, treatments, dia: 5, curve: curve === 'nightscout' ? 'nightscout' : curve, now: NOW }).iob;
        assert.ok(Math.abs(sum - iob) < 0.01, `${curve}: ${sum} × ${iob}`);
        // antes da dose não há nada; na hora, a dose inteira
        const first = s.layers[0];
        assert.equal(first.iob[0], 0);
        assert.equal(first.iob[s.times.indexOf(NOW - 120 * MIN)], 4);
    }
    assert.equal(bolusSeries({ treatments, from: NOW - 180 * MIN, to: NOW, dia: 5, curve: 'ultra' }).dia, 5);
    assert.equal(bolusSeries({ treatments, from: NOW - 180 * MIN, to: NOW, dia: null, curve: 'nightscout' }).dia, 3);
});

Deno.test('curva dos bolus: a ação de uma dose tem pico na hora certa e soma a dose ao longo da DIA', () => {
    const one = [{ eventType: 'Correction Bolus', insulin: 4, created_at: at(NOW) }];
    for (const [curve, peak] of [['ultra', 75], ['rapid', 75], ['nightscout', 125]]) {
        const s = bolusSeries({ treatments: one, from: NOW, to: NOW + 5 * 60 * MIN, dia: 5, curve, stepMin: 1 });
        const act = s.layers[0].activity; // U/h
        const peakAt = (s.times[act.indexOf(Math.max(...act))] - NOW) / MIN;
        assert.ok(Math.abs(peakAt - peak) <= 2, `${curve}: pico em ${peakAt} min`);
        const total = act.reduce((acc, v) => acc + v / 60, 0); // U/h × 1 min
        assert.ok(Math.abs(total - 4) < 0.05, `${curve}: ${total} U`);
        assert.equal(s.layers[0].iob[s.layers[0].iob.length - 1], 0);
    }
});

Deno.test('curva dos bolus: nunca negativa (no fim da DIA a curva do Nightscout passa um pouco de zero e desempilharia a faixa)', () => {
    const one = [{ eventType: 'Correction Bolus', insulin: 4, created_at: at(NOW) }];
    for (const curve of ['nightscout', 'rapid', 'ultra']) {
        const s = bolusSeries({ treatments: one, from: NOW, to: NOW + 6 * 60 * MIN, dia: 5, curve, stepMin: 1 });
        const negatives = [...s.layers[0].iob, ...s.layers[0].activity].filter(v => v < 0);
        assert.deepEqual(negatives, [], curve);
    }
});

Deno.test('insulinActedFraction segue a curva e a DIA dos bolus do gráfico', () => {
    const now = Date.parse('2026-11-08T12:00:00Z');
    const at = minutesAgo => new Date(now - minutesAgo * 60000).toISOString();
    const treatments = [{ insulin: 4, created_at: at(30) }];
    for (const curve of ['nightscout', 'rapid', 'ultra']) {
        const acted = insulinActedFraction({ treatments, dia: 4, curve, now });
        const series = bolusSeries({ treatments, from: now, to: now + 90 * 60000, dia: 4, curve });
        const iob = series.layers[0].iob;
        assert.equal(acted(0), 0);
        assert.ok(Math.abs(acted(60) - (1 - iob[12] / iob[0])) < 1e-9, curve);
        assert.ok(acted(30) < acted(60) && acted(60) < acted(90), curve);
    }
    // com o pico mais cedo, age mais cedo
    const ultra = insulinActedFraction({ treatments, dia: 5, curve: 'ultra', now });
    const early = insulinActedFraction({ treatments, dia: 5, curve: 'ultra', peak: 55, now });
    assert.ok(early(60) > ultra(60));
    // sem bolus agindo agora: não há curva para dar
    assert.equal(insulinActedFraction({ treatments: [], dia: 4, now }), null);
    assert.equal(insulinActedFraction({ treatments: [{ insulin: 2, created_at: at(600) }], dia: 4, now }), null);
});

Deno.test('pico configurável: muda a curva exponencial, fica entre 35 e 120 min e não vale para a do Nightscout', () => {
    const treatments = [{ insulin: 4, created_at: at(NOW - 60 * MIN) }];
    const base = insulinOnBoard({ fromServer: null, treatments, dia: 5, curve: 'ultra', now: NOW });
    const later = insulinOnBoard({ fromServer: null, treatments, dia: 5, curve: 'ultra', peak: 90, now: NOW });
    assert.equal(base.peak, 75);
    assert.equal(later.peak, 90);
    assert.ok(later.iob > base.iob); // pico mais tarde: ainda falta mais insulina agir
    assert.equal(peakOf('ultra', 20), 75);
    assert.equal(peakOf('ultra', 200), 75);
    assert.equal(peakOf('ultra', '70'), 70);
    assert.equal(peakOf('nightscout', 70), undefined);
    const rapid75 = insulinOnBoard({ fromServer: null, treatments, dia: 5, curve: 'rapid', now: NOW });
    assert.equal(base.iob, rapid75.iob); // com o mesmo pico, a mesma curva
});

Deno.test('fases de ação forte: a atual, a próxima ou a última; só as que não terminaram', () => {
    const meals = [{ insulin: 4, created_at: at(NOW) }, { insulin: 5, created_at: at(NOW + 5 * 60 * MIN) }];
    const ws = doseActionWindows({ treatments: meals, from: NOW, to: NOW + 12 * 60 * MIN, dia: 5, curve: 'ultra' });
    assert.equal(ws.length, 2);
    assert.equal((ws[0].peakAt - NOW) / MIN, 75);
    assert.equal((ws[0].from - NOW) / MIN, 29);
    assert.equal((ws[0].to - NOW) / MIN, 147);
    assert.equal(currentActionWindow(ws, NOW + 30 * MIN), ws[0]);
    assert.equal(currentActionWindow(ws, NOW + 3 * 60 * MIN), ws[1]); // entre as duas: a próxima
    assert.equal(currentActionWindow(ws, NOW + 11 * 60 * MIN), ws[1]); // depois: a última
    // só as fases que ainda não terminaram: antes da primeira, as duas; entre elas, a segunda; depois, nenhuma
    assert.deepEqual(pendingActionWindows(ws, NOW), ws);
    assert.deepEqual(pendingActionWindows(ws, NOW + 3 * 60 * MIN), [ws[1]]);
    assert.deepEqual(pendingActionWindows(ws, ws[1].to), [ws[1]]);
    assert.deepEqual(pendingActionWindows(ws, ws[1].to + 1), []);
});

Deno.test('fases de ação forte: um bolus logo depois do pico do anterior não muda a fase dele e tem o próprio pico', () => {
    // almoço e, 2h13 depois, o lanche: pela soma das doses, a fase forte do almoço se esticava até o
    // fim do gráfico e o lanche ficava sem pico
    const lunch = [{ insulin: 5, created_at: at(NOW) }];
    const both = [...lunch, { insulin: 2, created_at: at(NOW + 133 * MIN) }];
    for (const curve of ['nightscout', 'rapid', 'ultra']) {
        const opts = { from: NOW - 60 * MIN, to: NOW + 6 * 60 * MIN, dia: 5, curve };
        const [alone] = doseActionWindows({ ...opts, treatments: lunch });
        const ws = doseActionWindows({ ...opts, treatments: both });
        assert.equal(ws.length, 2, curve);
        assert.deepEqual(ws[0], alone, curve);
        assert.equal(ws[1].peakAt - ws[1].at, alone.peakAt - alone.at, curve);
    }
});

Deno.test('doseActionWindows: uma fase forte por dose, a distâncias fixas do bolus; sem microbolus nem bolus automático', () => {
    const doses = [
        { insulin: 6, created_at: at(NOW) },
        { insulin: 1, created_at: at(NOW + 40 * MIN) },
        { insulin: 0.3, created_at: at(NOW + 50 * MIN), isSMB: true },
        { insulin: 0.5, created_at: at(NOW + 55 * MIN), automatic: true },
        { insulin: 2, created_at: at(NOW + 8 * 60 * MIN) }
    ];
    const ws = doseActionWindows({ treatments: doses, from: NOW, to: NOW + 12 * 60 * MIN, dia: 5, curve: 'ultra' });
    assert.equal(ws.length, 3);
    // a forma não depende das unidades: a mesma fase da dose isolada no teste de actionWindows (29–147, pico 75)
    for (const [i, start] of [[0, 0], [1, 40], [2, 480]]) {
        assert.equal((ws[i].peakAt - NOW) / MIN, start + 75);
        assert.equal((ws[i].from - NOW) / MIN, start + 29);
        assert.equal((ws[i].to - NOW) / MIN, start + 147);
    }
    assert.equal(ws[1].insulin, 1);
    // pico ajustável
    assert.equal((doseActionWindows({ treatments: doses.slice(0, 1), from: NOW, to: NOW + 6 * 60 * MIN, dia: 5, curve: 'ultra', peak: 90 })[0].peakAt - NOW) / MIN, 90);
    // fica enquanto a fase forte aparece no período, mesmo com o pico fora dele; sai quando a fase já terminou ou a dose é depois
    const one = (from, to) => doseActionWindows({ treatments: doses.slice(0, 1), from: NOW + from * MIN, to: NOW + to * MIN, dia: 5, curve: 'ultra' }).length;
    assert.equal(one(0, 30), 1); // pico (75 min) depois do fim
    assert.equal(one(80, 300), 1); // pico antes do começo, fase até 147 min
    assert.equal(one(148, 300), 0);
    assert.equal(one(-60, -1), 0);
    assert.deepEqual(doseActionWindows({ treatments: null, from: NOW, to: NOW + MIN, dia: 5 }), []);
    // as duas primeiras se sobrepõem: um retângulo só
    assert.deepEqual(mergeSpans(ws).map(sp => [(sp.from - NOW) / MIN, (sp.to - NOW) / MIN]), [[29, 187], [509, 627]]);
    assert.deepEqual(mergeSpans([]), []);
});

// Curva do COB pelo sensor (gráfico do Diário): o mesmo cálculo do valor de agora, ponto a ponto
Deno.test('curva do COB pelo sensor: cada ponto igual ao cálculo de agora naquele instante', () => {
    const meal = NOW - 4 * 60 * MIN;
    // sobe 6 mg/dL a cada 5 min por 1 h depois da refeição e depois fica parada
    const readings = series(meal - 30 * MIN, NOW, t => (t <= meal ? 110 : 110 + Math.min(t - meal, 60 * MIN) / MIN * 1.2));
    const treatments = [{ carbs: 60, created_at: at(meal) }, { insulin: 5, created_at: at(meal) }];
    const times = series(meal - 20 * MIN, NOW, () => 0).map(r => r.timeMs);
    const curve = sensorCobCurve({ readings, treatments, profile: PROFILE, times });
    times.forEach((t, i) => {
        const single = sensorCarbsOnBoard({ readings: readings.filter(r => r.timeMs <= t), treatments, profile: PROFILE, now: t }).cob ?? 0;
        assert.equal(curve[i], single, `${(t - meal) / MIN} min`);
    });
    assert.equal(curve[0], 0);
    assert.equal(curve[times.indexOf(meal)], 60);
});

Deno.test('curva do COB pelo sensor: refeição da véspera entra pelos 6 h anteriores; sem perfil, null', () => {
    const meal = NOW - 2 * 60 * MIN;
    const readings = series(meal - 10 * MIN, NOW, () => 120);
    const times = series(NOW - 30 * MIN, NOW, () => 0).map(r => r.timeMs);
    const curve = sensorCobCurve({ readings, treatments: [{ carbs: 100, created_at: at(meal) }], profile: PROFILE, times });
    // 2 h no mínimo (8 mg/dL × 12 ÷ 45 = 2,13 g a cada 5 min): 100 − 24 × 2,13 = 48,8 g agora
    assert.equal(curve[curve.length - 1], 48.8);
    assert.equal(sensorCobCurve({ readings, treatments: [], profile: PROFILE, times }).every(v => v === 0), true);
    assert.equal(sensorCobCurve({ readings, treatments: [{ carbs: 10, created_at: at(meal) }], profile: { ...PROFILE, cr: null }, times }), null);
});

Deno.test('curva do COB: com a glicose subindo, o modo pelo sensor zera antes do modo pelo tempo', () => {
    const meal = NOW - 5 * 60 * MIN;
    const readings = series(meal - 30 * MIN, NOW, t => (t <= meal ? 110 : 110 + Math.min(t - meal, 90 * MIN) / MIN * 3));
    const treatments = [{ carbs: 50, created_at: at(meal) }];
    const times = series(meal, NOW, () => 0).map(r => r.timeMs);
    const zero = list => times[list.findIndex((v, i) => i > 0 && v === 0)] - meal;
    const sensor = zero(sensorCobCurve({ readings, treatments, profile: PROFILE, times }));
    const time = zero(cobCurve({ treatments, profile: PROFILE, times }));
    assert.ok(sensor < time - 30 * MIN, `sensor ${sensor / MIN} min, tempo ${time / MIN} min`);
});

Deno.test('IOB e COB sem cálculo escolhido: só o valor que o loop envia; sem loop, nada (nenhum padrão)', () => {
    const treatments = [{ eventType: 'Meal Bolus', insulin: 4, carbs: 40, created_at: at(NOW - 30 * MIN) }];
    const loop = [{ created_at: at(NOW - 2 * MIN), openaps: { iob: { iob: 1.7, timestamp: at(NOW - 2 * MIN) }, suggested: { COB: 22, timestamp: at(NOW - 2 * MIN) } } }];
    // sem loop: nem o valor do Nightscout nem a conta pelos registros
    assert.deepEqual(insulinOnBoard({ fromServer: 2.5, deviceStatus: [], treatments, dia: 4, curve: null, now: NOW }), { iob: null, source: null, unchosen: true });
    assert.deepEqual(carbsOnBoard({ fromServer: 30, deviceStatus: [], treatments, profile: PROFILE, curve: null, now: NOW }), { cob: null, source: null, unchosen: true });
    // com loop: o valor dele
    assert.deepEqual(insulinOnBoard({ fromServer: 2.5, deviceStatus: loop, treatments, dia: 4, curve: null, now: NOW }), { iob: 1.7, source: 'loop' });
    assert.deepEqual(carbsOnBoard({ fromServer: 30, deviceStatus: loop, treatments, profile: PROFILE, curve: null, now: NOW }), { cob: 22, source: 'loop' });
    // escolhido, volta a calcular
    assert.equal(insulinOnBoard({ fromServer: null, deviceStatus: [], treatments, dia: 4, curve: 'nightscout', now: NOW }).source, 'registros');
});

// ---------- Efeito dos carboidratos na previsão, na forma escolhida para o COB ----------

Deno.test('carbEffect pelo tempo: nada nos 20 min depois da refeição, depois no ritmo do carbs_hr', () => {
    const treatments = [{ carbs: 60, created_at: at(NOW - 2 * MIN) }];
    const cob = carbsOnBoard({ fromServer: null, deviceStatus: [], treatments, profile: PROFILE, now: NOW }).cob;
    const f = carbEffect({ mode: 'time', cob, treatments, profile: PROFILE, curve: 'nightscout', now: NOW });
    assert.equal(f(0), 0);
    assert.equal(f(15), 0);                    // ainda na espera de 20 min
    // 30 g/h: refeição há 2 min; em 60 min, 42 min de absorção = 21 g → 21 × 45 / 12 ≈ 79 mg/dL
    assert.ok(Math.abs(f(60) - 21 * 45 / 12) < 1, String(f(60)));
    assert.ok(f(90) > f(60));
    assert.equal(carbEffect({ mode: 'time', cob: 0, treatments, profile: PROFILE, curve: 'nightscout', now: NOW }), null);
});

Deno.test('carbEffect pelo sensor (como o oref): glicose parada logo após comer → começa devagar', () => {
    const readings = series(NOW - 60 * MIN, NOW, () => 120);
    const treatments = [{ carbs: 60, created_at: at(NOW - 2 * MIN) }];
    const f = carbEffect({ mode: 'sensor', cob: 60, readings, treatments, profile: PROFILE, curve: 'nightscout', now: NOW });
    // nada observado ainda: tudo no triângulo de max(3 h, 60 g ÷ 20 g/h) que começa em zero
    assert.ok(f(15) < 0.05 * 60 * 45 / 12, String(f(15)));
    assert.ok(f(90) > f(60) && f(60) > f(30));
});

Deno.test('carbEffect pelo sensor: a subida que o sensor já mostra continua, diminuindo', () => {
    const rising = series(NOW - 60 * MIN, NOW, t => 120 + Math.max(0, (t - (NOW - 20 * MIN)) / (5 * MIN)) * 6); // +6 a cada 5 min
    const flat = series(NOW - 60 * MIN, NOW, () => 120);
    const treatments = [{ carbs: 60, created_at: at(NOW - 30 * MIN) }];
    const args = { mode: 'sensor', cob: 50, treatments, profile: PROFILE, curve: 'nightscout', now: NOW };
    const up = carbEffect({ ...args, readings: rising });
    const still = carbEffect({ ...args, readings: flat });
    assert.ok(up(5) > 4 && up(5) <= 6, String(up(5)));      // quase os 6 mg/dL dos últimos 5 min
    assert.ok(up(30) > still(30));
    assert.ok(up(10) - up(5) < up(5));                      // o ritmo diminui
});

Deno.test('fique atento: de quando a insulina começa a agir para a pessoa (45 min) até o fim da ação forte; doses próximas num período só', () => {
    const doses = [{ insulin: 4, created_at: at(NOW) }, { insulin: 2, created_at: at(NOW + 40 * MIN) }, { insulin: 3, created_at: at(NOW + 6 * 60 * MIN) }];
    const ws = doseActionWindows({ treatments: doses, from: NOW, to: NOW + 12 * 60 * MIN, dia: 5, curve: 'ultra' });
    const min = sp => sp && [(sp.from - NOW) / MIN, (sp.to - NOW) / MIN];
    assert.equal(ATTENTION_START_MIN, 45);
    const list = attentionWindows(ws);
    assert.deepEqual(list.map(min), [[45, 147], [85, 187], [405, 507]]);
    assert.equal(list[0].peakAt, ws[0].peakAt); // o começo não muda a curva nem o pico
    // antes, durante e entre os períodos; depois do último, nada
    assert.deepEqual(min(attentionSpan(list, NOW + 10 * MIN)), [45, 187]);
    assert.deepEqual(min(attentionSpan(list, NOW + 187 * MIN)), [45, 187]);
    assert.deepEqual(min(attentionSpan(list, NOW + 188 * MIN)), [405, 507]);
    assert.equal(attentionSpan(list, NOW + 508 * MIN), null);
    assert.equal(attentionSpan([], NOW), null);
    // começo escolhido pela pessoa; fora de 15 a 90 min, vale o padrão
    assert.deepEqual(min(attentionWindows(ws, 30)[0]), [30, 147]);
    assert.deepEqual(min(attentionWindows(ws, 5)[0]), [45, 147]);
    assert.deepEqual(min(attentionWindows(ws, null)[0]), [45, 147]);
    // nunca começa depois do fim (pico bem cedo e começo tarde)
    const early = doseActionWindows({ treatments: doses.slice(0, 1), from: NOW, to: NOW + MIN, dia: 5, curve: 'ultra', peak: 35 });
    const [w] = attentionWindows(early, 90);
    assert.ok(w.from <= w.to);
});
