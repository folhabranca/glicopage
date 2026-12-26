import assert from 'node:assert/strict';
import { dailyInsulin } from '../app/js/insulin.js';
import { dayMarks, dayEvents, dayInsulinSeries, dayCobSeries } from '../app/js/daily.js';
import { buildSiteLink, buildSensorMark, withSite } from '../app/js/sites.js';
import { iobCurve } from '../app/js/today.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SP = makeClock('America/Sao_Paulo');
const D1 = SP.midnight(2026, 10, 1);
const iso = ms => new Date(ms).toISOString();
const close = (actual, expected, eps = 1e-6) => assert.ok(Math.abs(actual - expected) < eps, `esperado ${expected}, obtido ${actual}`);
const profiles = [{ defaultProfile: 'P', startDate: '2026-01-01T00:00:00Z', store: { P: { basal: [{ time: '00:00', value: 1 }], timezone: 'America/Sao_Paulo' } } }];

Deno.test('insulina do dia: basal programada, o que as temporárias acrescentaram e cortaram, proteína e gordura', () => {
    const t = [
        { eventType: 'Temp Basal', absolute: 2, duration: 60, created_at: iso(D1 + 2 * HOUR) },   // +1 U
        { eventType: 'Temp Basal', absolute: 0, duration: 120, created_at: iso(D1 + 10 * HOUR) }, // −2 U
        { eventType: 'Suspend Pump', created_at: iso(D1 + 20 * HOUR) },
        { eventType: 'Resume Pump', created_at: iso(D1 + 20 * HOUR + 30 * MIN) },                 // −0,5 U
        { eventType: 'Meal Bolus', insulin: 4, carbs: 40, protein: 20, fat: 10, created_at: iso(D1 + 12 * HOUR) },
        { eventType: 'Note', protein: 15, created_at: iso(D1 + 18 * HOUR) }
    ];
    const d = dailyInsulin({ treatments: t, profiles, startMs: D1, endMs: D1 + DAY - 1, clock: SP }).days[0];
    close(d.scheduled, 24);
    close(d.tempExtra, 1);
    close(d.tempCut, 2.5);
    close(d.basal, 22.5);
    close(d.basal, d.scheduled + d.tempExtra - d.tempCut);
    assert.equal(d.protein, 35);
    assert.equal(d.fat, 10);
    // sem basal no perfil: nada a dividir
    const none = dailyInsulin({ treatments: t, profiles: [], startMs: D1, endMs: D1 + DAY - 1, clock: SP });
    assert.equal(none.days[0].scheduled, null);
    assert.equal(none.average.tempExtra, null);
});

Deno.test('iobCurve: soma as doses pela curva, aceita doses negativas e ignora as que já acabaram', () => {
    const times = [0, 30, 60, 6 * 60].map(m => D1 + m * MIN);
    const one = iobCurve({ doses: [{ at: D1, insulin: 2 }], times, dia: 5, curve: 'ultra' });
    close(one[0], 2);
    assert.ok(one[1] < 2 && one[1] > one[2]);
    close(one[3], 0);
    const net = iobCurve({ doses: [{ at: D1, insulin: 2 }, { at: D1, insulin: -0.5 }], times, dia: 5, curve: 'ultra' });
    close(net[0], 1.5);
    close(net[2], one[2] * 0.75);
});

Deno.test('dayInsulinSeries: bolus à parte; basal líquida da linha do tempo e SMB juntos', () => {
    const t = [
        { eventType: 'Meal Bolus', insulin: 4, created_at: iso(D1 + 8 * HOUR) },
        { eventType: 'Correction Bolus', insulin: 0.5, isSMB: true, created_at: iso(D1 + 8 * HOUR) },
        { eventType: 'Temp Basal', absolute: 0, duration: 60, created_at: iso(D1 + 8 * HOUR) }
    ];
    const ins = dailyInsulin({ treatments: t, profiles, startMs: D1, endMs: D1 + DAY - 1, clock: SP, timelineStepMin: 5 });
    const s = dayInsulinSeries({ treatments: t, timeline: ins.timeline, from: D1, to: D1 + DAY - 1, dia: 5, curve: 'ultra' });
    assert.equal(s.times.length, 288);
    const at = h => s.times.findIndex(x => x >= D1 + h * HOUR);
    close(s.bolus[at(8)], 4);
    close(s.bolus[at(7)], 0);
    // 1 h sem basal (−1 U) e 0,5 U de SMB: logo depois, a basal líquida fica negativa
    assert.ok(s.basal[at(9)] < 0);
    close(s.total[at(9)], s.bolus[at(9)] + s.basal[at(9)]);
    close(s.basal[at(23)], 0, 1e-3);
});

Deno.test('dayCobSeries: carboidratos ativos sobem na refeição e caem até zero; sem ISF/relação, null', () => {
    const t = [{ eventType: 'Meal Bolus', insulin: 4, carbs: 40, created_at: iso(D1 + 12 * HOUR) }];
    const profile = { isf: 50, cr: 10, dia: 5, carbsHr: 20 };
    const s = dayCobSeries({ treatments: t, profile, from: D1, to: D1 + DAY - 1 });
    const at = h => s.cob[s.times.findIndex(x => x >= D1 + h * HOUR)];
    assert.equal(at(11), 0);
    assert.ok(at(12.5) > 30 && at(12.5) <= 40);
    assert.equal(at(20), 0);
    assert.equal(dayCobSeries({ treatments: t, profile: { dia: 5 }, from: D1, to: D1 + DAY - 1 }), null);
});

Deno.test('dayMarks: eventos com duração viram faixas (cortadas no dia), os pontuais viram marcas, dedo à parte', () => {
    const t = [
        { eventType: 'Exercise', duration: 60, created_at: iso(D1 + 7 * HOUR) },
        { eventType: 'Temporary Target', targetBottom: 140, targetTop: 140, duration: 120, created_at: iso(D1 - HOUR) }, // começou ontem
        { eventType: 'Temporary Override', reason: 'Festa', duration: 90, created_at: iso(D1 + 22 * HOUR + 30 * MIN) },  // passa da meia-noite
        { eventType: 'Suspend Pump', created_at: iso(D1 + 15 * HOUR) },
        { eventType: 'Resume Pump', created_at: iso(D1 + 15 * HOUR + 20 * MIN) },
        { eventType: 'Site Change', created_at: iso(D1 + 9 * HOUR) },
        { eventType: 'Note', notes: 'Almoço fora', created_at: iso(D1 + 12 * HOUR) },
        { eventType: 'Meal Bolus', insulin: 3, notes: 'pizza', created_at: iso(D1 + 19 * HOUR) },
        { eventType: 'Profile Switch', profile: 'Doente', created_at: iso(D1 + 10 * HOUR) },
        { eventType: 'BG Check', glucose: 6, units: 'mmol', created_at: iso(D1 + 6 * HOUR) }
    ];
    const m = dayMarks(t, D1, D1 + DAY - 1);
    assert.deepEqual(m.spans.map(s => [s.kind, (s.from - D1) / MIN, (s.to - D1) / MIN, s.text]), [
        ['target', 0, 60, 'Alvo temporário 140'],
        ['exercise', 7 * 60, 8 * 60, 'Exercício'],
        ['suspend', 15 * 60, 15 * 60 + 20, 'Bomba suspensa'],
        ['override', 22 * 60 + 30, 24 * 60 - 1 / 60000, 'Override: Festa']
    ].sort((a, b) => a[1] - b[1]));
    assert.deepEqual(m.marks.map(x => x.text), ['Troca de cânula', 'Troca de perfil: Doente', 'Almoço fora', 'pizza']);
    assert.deepEqual(m.bg.map(b => b.glucose), [108]);
});

Deno.test('dayMarks: o local da aplicação e o do sensor não vão para o gráfico; a anotação da pessoa fica, e a lista do dia mostra tudo', () => {
    const at = D1 + 8 * 3600e3;
    const created_at = new Date(at).toISOString();
    const site = 'Local da aplicação: Abdômen, esquerda, acima do umbigo';
    const own = notes => withSite({ eventType: 'Correction Bolus', insulin: 2, enteredBy: 'GlicoPage', created_at, notes }, 'abd-ul', site);
    const list = [
        buildSiteLink({ _id: 'x', insulin: 3, created_at }, 'thigh-r', 'Local da aplicação: Coxa direita (3 U, 08:00)'),
        { ...buildSensorMark('arm-l', 'Local do sensor: Braço esquerdo', at), created_at },
        own(undefined),
        own('antes do treino · corrida'),
        { eventType: 'Note', notes: 'dor de cabeça', created_at }
    ];
    assert.deepEqual(dayMarks(list, D1, D1 + DAY - 1).marks.map(m => m.text), ['antes do treino · corrida', 'dor de cabeça']);
    assert.equal(dayEvents(list, D1, D1 + DAY - 1).length, 5);
});
