import assert from 'node:assert/strict';
import { dailyInsulin, detectLoop } from '../app/js/insulin.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SP = makeClock('America/Sao_Paulo'); // UTC-3, sem horário de verão
const D1 = SP.midnight(2026, 10, 1);        // 01/10/2026 00:00 em São Paulo
const iso = ms => new Date(ms).toISOString();
const close = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg ?? ''} esperado ${expected}, obtido ${actual}`);

// 0,8 U/h 00:00–06:30 (5,2) + 1,1 U/h 06:30–22:00 (17,05) + 0,7 U/h 22:00–24:00 (1,4) = 23,65 U/dia
const BASAL = [{ time: '00:00', value: 0.8 }, { time: '06:30', value: 1.1 }, { time: '22:00', value: 0.7 }];
const profileDoc = (basal = BASAL, startDate = '2026-01-01T00:00:00Z', name = 'Padrão', extra = {}) => ({
    defaultProfile: name, startDate, store: { [name]: { basal, timezone: 'America/Sao_Paulo' }, ...extra }
});
const run = (treatments, { profiles = [profileDoc()], start = D1, end = D1 + DAY - 1, clock = SP } = {}) =>
    dailyInsulin({ treatments, profiles, startMs: start, endMs: end, clock });

Deno.test('insulina: basal programada do perfil soma 24 h', () => {
    const r = run([]);
    assert.equal(r.days.length, 1);
    close(r.days[0].basal, 23.65);
    assert.equal(r.basalSource, 'profile');
    assert.equal(r.hasInsulin, true);
});

Deno.test('insulina: histórico de perfis troca no meio do período', () => {
    const later = profileDoc([{ time: '00:00', value: 2 }], iso(D1 + 12 * HOUR));
    const r = run([], { profiles: [later, profileDoc()] });
    // 00:00–12:00 do perfil antigo (5,2 + 5,5 h × 1,1 = 11,25) + 12 h × 2
    close(r.days[0].basal, 5.2 + 5.5 * 1.1 + 24);
});

Deno.test('insulina: troca de perfil com percentual, deslocamento, temporária e profileJson', () => {
    const flat = [{ time: '00:00', value: 1 }];
    const docs = [profileDoc(flat, '2026-01-01T00:00:00Z', 'Padrão', { Alto: { basal: [{ time: '00:00', value: 3 }] } })];
    // permanente 150% a partir das 12:00
    let r = run([{ eventType: 'Profile Switch', profile: 'Padrão', percentage: 150, duration: 0, created_at: iso(D1 + 12 * HOUR) }], { profiles: docs });
    close(r.days[0].basal, 12 + 12 * 1.5);
    // temporária de 2 h para o perfil "Alto": depois volta ao padrão
    r = run([{ eventType: 'Profile Switch', profile: 'Alto', duration: 120, created_at: iso(D1 + 6 * HOUR) }], { profiles: docs });
    close(r.days[0].basal, 22 + 2 * 3);
    // deslocamento de +2 h: às 08:30 vale a taxa das 06:30
    r = run([{ eventType: 'Profile Switch', profile: 'Padrão', timeshift: 2, duration: 0, created_at: iso(D1 - HOUR) }]);
    close(r.days[0].basal, 23.65); // a soma do dia não muda
    const shifted = run([{ eventType: 'Profile Switch', profile: 'Padrão', timeshift: 2, duration: 0, created_at: iso(D1 - HOUR) }], { end: D1 + 8 * HOUR - 1 });
    close(shifted.days[0].basal, 2 * 0.7 + 6 * 0.8); // 00:00–02:00 = 22:00–24:00 do perfil; 02:00–08:00 = 00:00–06:00
    // profileJson do AAPS é usado diretamente
    r = run([{ eventType: 'Profile Switch', profile: 'Outro', profileJson: JSON.stringify({ basal: [{ time: '00:00', value: 0.5 }] }), duration: 0, created_at: iso(D1 - HOUR) }]);
    close(r.days[0].basal, 12);
});

Deno.test('insulina: basal temporária absoluta, percentual, cancelamento e sobreposição', () => {
    const flat = { profiles: [profileDoc([{ time: '00:00', value: 1 }])] };
    // absoluta 0 U/h por 60 min
    let r = run([{ eventType: 'Temp Basal', absolute: 0, duration: 60, created_at: iso(D1 + HOUR) }], flat);
    close(r.days[0].basal, 23);
    assert.equal(r.basalSource, 'profile+temp');
    // percentual +50% por 2 h
    r = run([{ eventType: 'Temp Basal', percent: 50, duration: 120, created_at: iso(D1 + HOUR) }], flat);
    close(r.days[0].basal, 25);
    // cancelada após 30 min (duração 0)
    r = run([
        { eventType: 'Temp Basal', absolute: 3, duration: 120, created_at: iso(D1 + HOUR) },
        { eventType: 'Temp Basal', duration: 0, created_at: iso(D1 + HOUR + 30 * MIN) }
    ], flat);
    close(r.days[0].basal, 24 + 0.5 * 2);
    // uma nova temporária encerra a anterior
    r = run([
        { eventType: 'Temp Basal', absolute: 2, duration: 120, created_at: iso(D1 + HOUR) },
        { eventType: 'Temp Basal', absolute: 0, duration: 30, created_at: iso(D1 + 2 * HOUR) }
    ], flat);
    close(r.days[0].basal, 24 + 1 * 1 - 0.5 * 1); // 1 h a 2 U/h, 30 min a 0, depois volta a 1
    // temporária iniciada antes do período continua valendo
    r = run([{ eventType: 'Temp Basal', absolute: 0, duration: 120, created_at: iso(D1 - HOUR) }], flat);
    close(r.days[0].basal, 23);
});

Deno.test('insulina: suspensão até a retomada conta como zero', () => {
    const r = run([
        { eventType: 'Suspend Pump', created_at: iso(D1 + 10 * HOUR) },
        { eventType: 'Resume Pump', created_at: iso(D1 + 13 * HOUR) }
    ], { profiles: [profileDoc([{ time: '00:00', value: 1 }])] });
    close(r.days[0].basal, 21);
});

Deno.test('insulina: bolus, Combo Bolus, SMB e duplicatas', () => {
    const at = h => iso(D1 + h * HOUR);
    const r = run([
        { eventType: 'Meal Bolus', insulin: 5, carbs: 50, created_at: at(8) },
        { eventType: 'Meal Bolus', insulin: 5, carbs: 50, created_at: iso(D1 + 8 * HOUR + 20 * 1000) }, // 2º uploader
        { eventType: 'Correction Bolus', insulin: 1.5, created_at: at(15) },
        { eventType: 'Correction Bolus', insulin: 0.4, isSMB: true, created_at: at(16) },
        { eventType: 'Correction Bolus', insulin: 0.2, type: 'SMB', created_at: at(17) },
        { eventType: 'Combo Bolus', insulin: 2, enteredinsulin: 6, created_at: at(19) },
        { eventType: 'Carb Correction', carbs: 15, created_at: at(21) },
        { eventType: 'Note', insulin: 'abc', carbs: -3, created_at: at(22) }
    ]);
    const d = r.days[0];
    close(d.bolus, 5 + 1.5 + 0.4 + 0.2 + 6);
    close(d.smb, 0.6);
    assert.equal(d.carbs, 65);
    assert.equal(d.meals, 2);
    close(d.total, 23.65 + 13.1);
    close(d.basalPct, (23.65 / 36.75) * 100);
    assert.equal(r.hasCarbs, true);
});

Deno.test('insulina: dias no fuso do paciente, inclusive com horário de verão', () => {
    const ny = makeClock('America/New_York');
    const start = ny.midnight(2026, 11, 1); // 01/11/2026: o relógio volta 1 h (dia de 25 h)
    const r = dailyInsulin({
        treatments: [{ eventType: 'Meal Bolus', insulin: 3, created_at: iso(start + 24.5 * HOUR) }], // 23:30 local
        profiles: [profileDoc([{ time: '00:00', value: 1 }])],
        startMs: start, endMs: ny.midnight(2026, 11, 3) - 1, clock: ny
    });
    assert.deepEqual(r.days.map(d => d.key), ['2026-11-01', '2026-11-02']);
    close(r.days[0].basal, 25);
    close(r.days[0].bolus, 3);
    close(r.days[1].basal, 24);
});

Deno.test('insulina: dia parcial e dias sem registros ficam fora das médias', () => {
    const bolus = (day, u, carbs) => ({ eventType: 'Meal Bolus', insulin: u, carbs, created_at: iso(D1 + day * DAY + 12 * HOUR) });
    const r = run([bolus(0, 10, 100), bolus(2, 20), bolus(3, 40, 60)], { end: D1 + 3 * DAY + 14 * HOUR }); // dia 4 até 14:00
    assert.deepEqual(r.days.map(d => [d.hasRecords, d.partial]), [[true, false], [false, false], [true, false], [true, true]]);
    assert.equal(r.average.days, 2);
    close(r.average.bolus, 15);
    close(r.average.basal, 23.65);
    close(r.average.total, 38.65);
    assert.equal(r.average.carbs, 100); // só dias completos com carboidrato
    assert.equal(r.average.meals, 1);
    close(r.days[1].basal, 23.65); // dia sem registros ainda mostra a basal do perfil
});

Deno.test('insulina: sem basal no perfil nem temporárias, basal não disponível', () => {
    const r = run([{ eventType: 'Correction Bolus', insulin: 2, created_at: iso(D1 + HOUR) }], { profiles: [] });
    assert.equal(r.basalSource, null);
    assert.equal(r.days[0].basal, null);
    assert.equal(r.days[0].total, null);
    assert.equal(r.average.basal, null);
    close(r.average.bolus, 2);
    assert.equal(r.hasInsulin, true);
    const none = run([], { profiles: [] });
    assert.equal(none.hasInsulin, false);
    assert.equal(none.hasCarbs, false);
});

Deno.test('loop: identificado pelo uploader, com basais temporárias e SMB; sem sinais, null', () => {
    assert.deepEqual(detectLoop([
        { eventType: 'Temp Basal', enteredBy: 'openaps://AndroidAPS' },
        { eventType: 'Correction Bolus', isSMB: true, enteredBy: 'openaps://AndroidAPS' },
        { eventType: 'Meal Bolus', enteredBy: 'GlicoPage' }
    ]), { name: 'AAPS', tempBasals: 1, smb: 1 });
    assert.equal(detectLoop([{ eventType: 'Temp Basal', enteredBy: 'loop://iPhone' }]).name, 'Loop');
    assert.equal(detectLoop([{ eventType: 'Temp Basal', enteredBy: 'Trio' }]).name, 'Trio');
    assert.equal(detectLoop([{ eventType: 'Temp Basal', enteredBy: 'openaps://rig' }]).name, 'OpenAPS');
    assert.deepEqual(detectLoop([{ eventType: 'Temp Basal' }]), { name: null, tempBasals: 1, smb: 0 });
    assert.equal(detectLoop([{ eventType: 'Meal Bolus', insulin: 4, enteredBy: 'xDrip' }]), null);
    assert.equal(detectLoop(null), null);
});
