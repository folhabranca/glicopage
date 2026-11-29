import assert from 'node:assert/strict';
import { docAt, storeProfile, profileSettings, profileSegments, profileSwitches, basalTotal, settingChanges } from '../app/js/profileHistory.js';
import { activeProfile } from '../app/js/forecast.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 7, 1, 3);
const at = days => T0 + days * DAY;

const profile = (over = {}) => ({
    dia: 5, carbs_hr: 20, units: 'mg/dl', timezone: 'America/Recife',
    basal: [{ time: '00:00', value: 0.5416666667 }],
    sens: [{ time: '00:00', value: 60 }],
    carbratio: [{ time: '00:00', value: 8 }],
    target_low: [{ time: '00:00', value: 70 }],
    target_high: [{ time: '00:00', value: 180 }],
    ...over
});
const doc = (startDays, over = {}, created = startDays) => ({
    startDate: new Date(at(startDays)).toISOString(), created_at: new Date(at(created)).toISOString(),
    defaultProfile: 'Default', store: { Default: profile(over) }
});

// como o Nightscout devolve: o mais recente primeiro
const DOCS = [doc(105, { carbratio: [{ time: '00:00', value: 7 }, { time: '05:00', value: 4 }, { time: '10:00', value: 7 }], carbs_hr: 25 }, 119), doc(0)];

Deno.test('docAt: o registro que valia na data, pela data de início', () => {
    assert.equal(docAt(DOCS, at(50)), DOCS[1]);
    assert.equal(docAt(DOCS, at(105)), DOCS[0]);
    assert.equal(docAt(DOCS, at(200)), DOCS[0]);
    // antes do mais antigo vale o mais antigo
    assert.equal(docAt(DOCS, at(-10)), DOCS[1]);
    assert.equal(docAt([], at(0)), null);
    assert.equal(docAt(null, at(0)), null);
});

Deno.test('docAt: sem datas, o primeiro da lista (o mais recente, como o Nightscout ordena)', () => {
    const a = { defaultProfile: 'A', store: { A: profile() } };
    const b = { defaultProfile: 'B', store: { B: profile() } };
    assert.equal(docAt([a, b], at(0)), a);
});

Deno.test('activeProfile usa o perfil que valia na data', () => {
    // 06:00 no Recife (09:00 UTC): bloco das 05:00 do perfil novo
    const morning = Date.UTC(2026, 10, 20, 9);
    assert.equal(activeProfile(DOCS, morning).cr, 4);
    assert.equal(activeProfile(DOCS, Date.UTC(2026, 8, 20, 9)).cr, 8);
});

Deno.test('storeProfile: o nome pedido, senão o padrão, senão o primeiro', () => {
    const d = { defaultProfile: 'B', store: { A: { dia: 3 }, B: { dia: 4 } } };
    assert.equal(storeProfile(d, 'A').name, 'A');
    assert.equal(storeProfile(d, 'X').name, 'B');
    assert.equal(storeProfile({ defaultProfile: 'Z', store: { A: {} } }).name, 'A');
    assert.equal(storeProfile(null), null);
});

Deno.test('profileSettings: blocos ordenados, iguais seguidos juntos, mmol/L em mg/dL', () => {
    const s = profileSettings({
        units: 'mmol', dia: '4.5',
        basal: [{ time: '06:00', value: 1 }, { time: '00:00', value: 0.5 }, { time: '03:00', value: 0.5 }],
        sens: [{ time: '00:00', value: 2.5 }],
        carbratio: [{ time: '00:00', value: 'x' }],
        target_low: [{ time: '00:00', value: 5 }, { time: '12:00', value: 6 }],
        target_high: [{ time: '00:00', value: 8 }]
    });
    assert.deepEqual(s.basal, [{ secs: 0, value: 0.5 }, { secs: 6 * 3600, value: 1 }]);
    assert.deepEqual(s.sens, [{ secs: 0, value: 45 }]);
    assert.deepEqual(s.carbratio, []);
    assert.deepEqual(s.targets, [{ secs: 0, low: 90, high: 144 }, { secs: 12 * 3600, low: 108, high: 144 }]);
    assert.equal(s.dia, 4.5);
    assert.equal(s.carbsHr, null);
    assert.equal(s.basalTotal, 0.5 * 6 + 1 * 18);
});

Deno.test('basalTotal: antes do 1º bloco vale o último (virada do dia)', () => {
    assert.equal(basalTotal([{ secs: 6 * 3600, value: 1 }, { secs: 18 * 3600, value: 2 }]), 6 * 2 + 12 * 1 + 6 * 2);
    assert.equal(basalTotal([]), null);
});

Deno.test('profileSegments: um pedaço por perfil do período, com o que mudou', () => {
    const segs = profileSegments({ docs: DOCS, start: at(30), end: at(120) });
    assert.equal(segs.length, 2);
    assert.equal(segs[0].from, at(30));
    assert.equal(segs[0].to, at(105));
    assert.equal(segs[1].from, at(105));
    assert.equal(segs[1].to, at(120));
    assert.equal(segs[1].validFrom, at(105));
    assert.equal(segs[1].savedAt, at(119));
    assert.equal(segs[0].assumed, false);
    assert.deepEqual(segs[1].changes.map(c => c.field), ['carbratio', 'carbsHr']);
    assert.deepEqual(segs[0].changes, []);
    assert.ok(Math.abs(segs[0].settings.basalTotal - 13) < 0.01);
});

Deno.test('profileSegments: período só dentro de um perfil; antes do mais antigo é "assumido"', () => {
    assert.equal(profileSegments({ docs: DOCS, start: at(110), end: at(120) }).length, 1);
    const before = profileSegments({ docs: DOCS, start: at(-20), end: at(10) });
    assert.equal(before.length, 1);
    assert.equal(before[0].assumed, true);
    assert.equal(before[0].from, at(-20));
    assert.deepEqual(profileSegments({ docs: [], start: 0, end: 1 }), []);
});

Deno.test('profileSegments: registros seguidos iguais viram um pedaço só', () => {
    const segs = profileSegments({ docs: [doc(20), doc(10), doc(0)], start: at(0), end: at(30) });
    assert.equal(segs.length, 1);
    assert.equal(segs[0].to, at(30));
});

Deno.test('settingChanges: só os campos diferentes', () => {
    const a = profileSettings(profile());
    const b = profileSettings(profile({ dia: 4, sens: [{ time: '00:00', value: 50 }] }));
    assert.deepEqual(settingChanges(a, b).map(c => c.field), ['sens', 'dia']);
    assert.deepEqual(settingChanges(a, a), []);
    assert.deepEqual(settingChanges(null, a), []);
    // diferença só de arredondamento não é mudança
    const c = profileSettings(profile({ basal: [{ time: '00:00', value: 0.54166 }] }));
    assert.deepEqual(settingChanges(a, c), []);
});

Deno.test('profileSwitches: trocas de perfil do período, em ordem', () => {
    const list = profileSwitches([
        { eventType: 'Profile Switch', created_at: new Date(at(5)).toISOString(), profile: 'Exercício', percentage: 80, duration: 60 },
        { eventType: 'Profile Switch', created_at: new Date(at(2)).toISOString(), profile: 'Default', timeshift: 2 },
        { eventType: 'Profile Switch', created_at: new Date(at(50)).toISOString(), profile: 'Fora' },
        { eventType: 'Correction Bolus', created_at: new Date(at(3)).toISOString(), insulin: 1 }
    ], at(0), at(10));
    assert.deepEqual(list.map(s => s.name), ['Default', 'Exercício']);
    assert.deepEqual(list[0], { at: at(2), name: 'Default', pct: 100, shift: 2, minutes: 0 });
    assert.equal(list[1].pct, 80);
    assert.equal(list[1].minutes, 60);
});
