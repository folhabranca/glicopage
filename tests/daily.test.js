import assert from 'node:assert/strict';
import { dayEvents, daySummary, dedupeTreatments, daysInRange, suggestDays, printDayList, applyDayChoices, dayInsulinLine, annexText } from '../app/js/daily.js';
import { dailyInsulin } from '../app/js/insulin.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const SP = makeClock('America/Sao_Paulo'); // UTC-3, sem horário de verão
const D = (d, h = 0, m = 0) => SP.midnight(2026, 10, d) + h * HOUR + m * MIN;
const iso = ms => new Date(ms).toISOString();

Deno.test('diário: eventos do dia com texto em português; bolus e carboidratos ficam de fora', () => {
    const t = [
        { eventType: 'Sensor Change', created_at: iso(D(3, 8)) },
        { eventType: 'Note', notes: 'jantar fora', created_at: iso(D(3, 21)) },
        { eventType: 'Profile Switch', profile: 'Treino', percentage: 80, duration: 120, created_at: iso(D(3, 17)) },
        { eventType: 'Temporary Target', targetBottom: 140, targetTop: 140, duration: 60, created_at: iso(D(3, 16)) },
        { eventType: 'BG Check', glucose: 5.5, units: 'mmol', created_at: iso(D(3, 7)) },
        { eventType: 'Meal Bolus', insulin: 4, carbs: 40, created_at: iso(D(3, 12)) },
        { eventType: 'Correction Bolus', insulin: 1, notes: 'pizza', created_at: iso(D(3, 13)) },
        { eventType: 'Note', notes: 'outro dia', created_at: iso(D(4, 1)) }
    ];
    const out = dayEvents(t, D(3), D(4) - 1);
    assert.deepEqual(out.map(e => e.text), [
        'Glicemia de dedo', 'Troca de sensor', 'Observação', 'Alvo temporário 140 por 60 min',
        'Troca de perfil: Treino (80%) por 120 min', 'Anotação'
    ]);
    assert.equal(out[0].glucose, 99); // 5,5 mmol/L em mg/dL
    assert.equal(out[2].notes, 'pizza');
    assert.equal(out[5].notes, 'jantar fora');
});

Deno.test('diário: resumo do dia com faixas, média, hipoglicemias e insulina', () => {
    const day = { start: D(3), end: D(4) - 1 };
    const readings = [];
    for (let t = D(3); t < D(4); t += 5 * MIN) readings.push({ timeMs: t, val: t >= D(3, 3) && t < D(3, 3, 30) ? 60 : 120 });
    const s = daySummary({ readings, day, insulinDay: { total: 40 }, now: D(10) });
    assert.equal(s.readings, 288);
    assert.equal(Math.round(s.coverage), 100);
    assert.equal(s.hypo, 1);
    assert.equal(s.hypoLevel2, 0);
    assert.equal(s.min, 60);
    assert.ok(s.pct.low > 2 && s.pct.low < 3);
    assert.deepEqual(s.insulin, { total: 40 });
    const empty = daySummary({ readings: [], day });
    assert.equal(empty.mean, null);
    assert.equal(empty.pct, null);
    assert.equal(empty.hypo, 0);
});

Deno.test('diário: linha do tempo da basal (programada e entregue) a cada 5 min', () => {
    const profiles = [{ startDate: iso(D(1)), defaultProfile: 'P', store: { P: { basal: [{ timeAsSeconds: 0, value: 1 }] } } }];
    const treatments = [{ eventType: 'Temp Basal', absolute: 0, duration: 30, created_at: iso(D(3, 10)) }];
    const r = dailyInsulin({ treatments, profiles, startMs: D(3), endMs: D(4) - 1, clock: SP, timelineStepMin: 5 });
    assert.equal(r.timeline.length, 288);
    const at = ms => r.timeline.find(p => p.t === ms);
    assert.deepEqual(at(D(3, 9, 55)), { t: D(3, 9, 55), scheduled: 1, rate: 1, temp: false, suspended: false });
    assert.deepEqual(at(D(3, 10, 5)), { t: D(3, 10, 5), scheduled: 1, rate: 0, temp: true, suspended: false });
    assert.equal(at(D(3, 10, 30)).rate, 1);
    // sem pedir, não devolve a linha do tempo
    assert.equal('timeline' in dailyInsulin({ treatments, profiles, startMs: D(3), endMs: D(4) - 1, clock: SP }), false);
});

Deno.test('diário: hoje, o uso do sensor conta só até agora; tratamentos repetidos contam uma vez', () => {
    const day = { start: D(3), end: D(4) - 1 };
    const readings = [];
    for (let t = D(3); t < D(3, 12); t += 5 * MIN) readings.push({ timeMs: t, val: 120 });
    assert.equal(Math.round(daySummary({ readings, day, now: D(3, 11, 55) }).coverage), 100);
    const bolus = { eventType: 'Meal Bolus', insulin: 6, carbs: 60, created_at: iso(D(3, 12)) };
    const t = [bolus, { ...bolus, created_at: iso(D(3, 12) + 20 * 1000) }, { ...bolus, created_at: iso(D(3, 13)) }, { eventType: 'Correction Bolus', insulin: 6, created_at: iso(D(3, 12)) }];
    assert.equal(dedupeTreatments(t).length, 3);
});

Deno.test('impressão: dias do período, do primeiro ao último dia civil', () => {
    const days = daysInRange(D(3, 15), D(5, 9), SP);
    assert.deepEqual(days.map(d => d.key), ['2026-10-03', '2026-10-04', '2026-10-05']);
    assert.equal(days[0].start, D(3));
    assert.equal(days[2].end, D(6) - 1);
});

const summ = (key, { tir = 80, hypo = 0, hypoLevel2 = 0, coverage = 95, veryLow = 0 } = {}) =>
    ({ key, s: { readings: 200, coverage, hypo, hypoLevel2, pct: { target: tir, veryLow } } });

Deno.test('impressão: sugere os dias com hipoglicemia grave e o de menor tempo no alvo', () => {
    const list = [
        summ('2026-10-01', { tir: 75 }),
        summ('2026-10-02', { tir: 40 }),
        summ('2026-10-03', { tir: 20, coverage: 30 }), // pouco sensor: não conta como pior dia
        summ('2026-10-04', { hypo: 2, hypoLevel2: 1, veryLow: 1 }),
        summ('2026-10-05', { hypo: 3, hypoLevel2: 2, veryLow: 3 }),
        summ('2026-10-06', { hypo: 3 })
    ];
    assert.deepEqual(suggestDays(list), [
        { key: '2026-10-05', kind: 'hypo2', count: 2 },
        { key: '2026-10-04', kind: 'hypo2', count: 1 },
        { key: '2026-10-02', kind: 'lowTir', tir: 40 },
        { key: '2026-10-06', kind: 'hypo', count: 3 }
    ]);
    assert.equal(suggestDays(list, { max: 2 }).length, 2);
    // todos os dias bons: nada a sugerir
    assert.deepEqual(suggestDays([summ('2026-10-01'), summ('2026-10-02', { hypo: 1 })]), []);
});

Deno.test('impressão: lista de dias marcados e sugeridos, e o que muda ao desmarcar', () => {
    const rows = printDayList({
        keys: ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'],
        marked: ['2026-10-03', '2026-09-01'], // fora do período: não aparece
        suggestions: [{ key: '2026-10-04', kind: 'hypo2', count: 1 }, { key: '2026-10-01', kind: 'lowTir', tir: 30 }],
        skipped: ['2026-10-01']
    });
    assert.deepEqual(rows.map(r => [r.key, r.marked, r.checked]), [
        ['2026-10-01', false, false], ['2026-10-03', true, true], ['2026-10-04', false, true]
    ]);
    assert.equal(rows[2].suggestion.kind, 'hypo2');
    const next = applyDayChoices({ marked: ['2026-10-03', '2026-09-01'], skipped: ['2026-10-01'] },
        rows.map(r => ({ ...r, checked: r.key === '2026-10-01' })));
    assert.deepEqual(next, { marked: ['2026-09-01'], skipped: ['2026-10-04'] });
});

Deno.test('diário: resumo de uma linha da insulina e da alimentação do dia', () => {
    assert.equal(dayInsulinLine({ total: 40.3, bolus: 17.1, basal: 23.2, carbs: 150 }), 'Insulina 40,3 U (bolus 42%, basal 58%) · Carboidratos 150 g');
    assert.equal(dayInsulinLine({ total: 12, bolus: 12, basal: null, carbs: 0 }), 'Insulina 12,0 U · Carboidratos nenhum');
    assert.equal(dayInsulinLine({ total: null, bolus: null, basal: null, carbs: 30 }), 'Insulina -- · Carboidratos 30 g');
    assert.equal(dayInsulinLine(null), 'Insulina e alimentação: tratamentos não disponíveis');
});

Deno.test('diário: quantos dias vão no anexo da impressão, ao lado de "Imprimir"', () => {
    assert.equal(annexText([]), 'Anexo da impressão: nenhum dia');
    assert.equal(annexText([{ checked: false, marked: false }]), 'Anexo da impressão: nenhum dia');
    assert.equal(annexText([{ checked: true, marked: false }]), 'Anexo da impressão: 1 dia');
    assert.equal(annexText([{ checked: true, marked: true }, { checked: true, marked: false }, { checked: true, marked: false }]),
        'Anexo da impressão: 3 dias (1 marcado no Diário)');
    assert.equal(annexText([{ checked: true, marked: true }, { checked: true, marked: true }]), 'Anexo da impressão: 2 dias (2 marcados no Diário)');
});
