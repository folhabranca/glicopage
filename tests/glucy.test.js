// Registros do Glucy (antigo JugglucoNG) no formato que ele grava no Nightscout
// (JournalTreatmentTransfer.kt e NightscoutIobDeviceStatus.java, versão 1.3.4-Alpha)
import assert from 'node:assert/strict';
import { makeClock } from '../app/js/clock.js';
import { appLabel, normalizeTreatment, normalizeTreatments } from '../app/js/treatment.js';
import { insulinOnBoard, todaySummary } from '../app/js/today.js';
import { dailyInsulin, detectTherapy } from '../app/js/insulin.js';
import { dayEvents, dayMarks } from '../app/js/daily.js';
import { linkSites } from '../app/js/sites.js';
import { treatmentRows, csvFormat } from '../app/js/export.js';
import { extractMetabolic } from '../app/js/ui/status.js';

const SP = makeClock('America/Sao_Paulo');
const MIN = 60 * 1000, HOUR = 60 * MIN;
const D = SP.midnight(2026, 12, 24);
const END = D + 24 * HOUR - 1;
const iso = ms => new Date(ms).toISOString();
const glucy = (at, type, fields) => ({
    _id: `g-${at}`, identifier: `jng-j-${at.toString(16)}`, date: at, created_at: iso(at), utcOffset: 0, isValid: true,
    app: 'JugglucoNG', enteredBy: 'JugglucoNG', type, journalSource: 'manual', ...fields
});
const basal = (at, note = '') => glucy(at, 'insulin', {
    eventType: 'Note', isBasalInsulin: true, insulinType: 'Tresiba', amount: 14, notes: `Basal injection: Tresiba 14 U${note}`
});
const rapid = (at, note = '') => glucy(at, 'insulin', {
    eventType: 'Correction Bolus', isBasalInsulin: false, insulinType: 'Fiasp', insulin: 4, notes: `Rapid-Acting${note}`
});
const carbs = at => glucy(at, 'carbs', {
    eventType: 'Meal Bolus', carbs: 45, food: 'Pizza', duration: 180 * MIN, durationInMilliseconds: 180 * MIN, absorptionTime: 180, protein: 20, fat: 25
});
const walk = (at, intensity) => glucy(at, 'activity', { eventType: 'Exercise', duration: 40, intensity, notes: 'Caminhada' });
const status = at => ({ device: 'JugglucoNG', created_at: iso(at), openaps: { iob: { iob: 2.5, timestamp: iso(at) } }, jugglucong: { iob: 2.5, eiob: 2.1 } });

Deno.test('Glucy: a basal que vem como nota é dose de ação longa em todas as contas', () => {
    const list = normalizeTreatments([basal(D + 8 * HOUR), rapid(D + 12 * HOUR), carbs(D + 12 * HOUR)]);
    assert.equal(list[0].insulin, null);
    assert.equal(list[0].basalInjection, 14);
    assert.equal(list[0].basalInsulin, 'Tresiba');
    const now = D + 13 * HOUR;
    const day = todaySummary(list, D, now);
    assert.equal(day.lastBasal.insulin, 14);
    assert.equal(day.lastBolus.insulin, 4);
    const r = dailyInsulin({ treatments: list, profiles: [], startMs: D, endMs: END, clock: SP });
    assert.equal(r.days[0].bolus, 4);
    assert.equal(r.days[0].basal, 14);
    assert.deepEqual(linkSites(list).doses.map(d => d.insulin), [14, 4]);
    const therapy = detectTherapy(list);
    assert.equal(therapy.kind, 'pens');
    assert.deepEqual([...therapy.insulins].sort(), ['Fiasp', 'Tresiba']);
    const input = { fromServer: null, deviceStatus: [], dia: 5, now, curve: 'nightscout' };
    assert.equal(insulinOnBoard({ ...input, treatments: list }).iob, insulinOnBoard({ ...input, treatments: [list[1]] }).iob);
});

Deno.test('Glucy: o texto automático sai das notas e a observação da pessoa fica', () => {
    assert.equal(normalizeTreatment(rapid(D)).notes, '');
    assert.equal(normalizeTreatment(rapid(D, ' | almoço | pizza')).notes, 'almoço | pizza');
    assert.equal(normalizeTreatment(basal(D)).notes, '');
    assert.equal(normalizeTreatment(basal(D, ' | perna')).notes, 'perna');
    // no Diário, a dose aparece com ou sem observação
    const [plain, noted] = dayMarks(normalizeTreatments([basal(D + HOUR), basal(D + 2 * HOUR, ' | perna')]), D, END).marks;
    assert.match(plain.text, /14 U.*Tresiba/);
    assert.match(noted.text, /14 U.*Tresiba.*perna/);
    // uma nota comum continua nota
    const note = glucy(D, 'note', { eventType: 'Note', notes: 'troquei o sensor' });
    assert.deepEqual(normalizeTreatment(note), note);
});

Deno.test('Glucy: duração dos carboidratos em minutos na exportação; a do exercício já vem em minutos', () => {
    const rows = treatmentRows(normalizeTreatments([carbs(D + HOUR), walk(D + 2 * HOUR, 'moderate')]), { startMs: D, endMs: END }, SP, csvFormat('en'), ['h']);
    assert.equal(rows[1][10], '180');
    assert.equal(rows[2][10], '40');
    // um registro já em minutos não é dividido
    assert.equal(normalizeTreatment({ ...carbs(D), duration: 180 }).duration, 180);
});

Deno.test('Glucy: exercício com a intensidade; sem ela (ou desconhecida), só exercício', () => {
    const text = intensity => dayEvents(normalizeTreatments([walk(D + HOUR, intensity)]), D, END)[0].text;
    assert.equal(new Set(['light', 'moderate', 'intense', ''].map(text)).size, 4);
    assert.equal(text('toString'), text(''));
    assert.equal(text(undefined), text(''));
    assert.equal(dayMarks(normalizeTreatments([walk(D + HOUR, 'light')]), D, END).spans.length, 1);
});

Deno.test('Glucy: a insulina ativa que ele envia não é do loop nem substitui a escolha da pessoa', () => {
    const now = D + 13 * HOUR;
    const treatments = normalizeTreatments([rapid(D + 12 * HOUR)]);
    const iob = (curve, deviceStatus) => insulinOnBoard({ fromServer: null, deviceStatus, treatments, dia: 5, curve, now });
    assert.equal(iob(null, [status(now)]).iob, null);
    for (const curve of ['nightscout', 'rapid', 'ultra']) assert.deepEqual(iob(curve, [status(now)]), iob(curve, []));
    // um loop de verdade junto com o Glucy continua valendo
    const aaps = { ...status(now), device: 'openaps://Pixel', openaps: { iob: { iob: 1.2, timestamp: iso(now) } } };
    assert.deepEqual(iob('rapid', [status(now), aaps]), { iob: 1.2, source: 'loop' });
    // pelo Nightscout (properties v2), que repassa o aparelho de origem
    assert.equal(extractMetabolic({ iob: { iob: 2.5, source: 'OpenAPS', device: 'JugglucoNG' }, bwp: { iob: 2.5 } }).iob, null);
    assert.equal(extractMetabolic({ iob: { iob: 1.2, source: 'OpenAPS', device: 'openaps://Pixel' } }).iob, 1.2);
    assert.equal(extractMetabolic({ iob: { iob: 3.1, source: 'Care Portal' } }).iob, 3.1);
});

Deno.test('Glucy: as regras dele não mexem nos registros do xDrip, do AAPS nem do Juggluco', () => {
    const same = [
        { _id: 'x1', eventType: 'Correction Bolus', enteredBy: 'xdrip', created_at: iso(D), insulin: 4, notes: 'Rapid-Acting | teste' },
        { _id: 'x2', eventType: 'Note', enteredBy: 'xdrip', created_at: iso(D), notes: 'Basal injection: Tresiba 14 U' },
        { _id: 'x3', eventType: 'Note', enteredBy: 'xdrip', created_at: iso(D), isBasalInsulin: true, amount: 14, notes: 'x' },
        { _id: 'a1', eventType: 'Carb Correction', app: 'AAPS', enteredBy: 'openaps://AndroidAPS', created_at: iso(D), carbs: 30, duration: 3600000, durationInMilliseconds: 3600000 }
    ];
    assert.deepEqual(normalizeTreatments(same), same);
    // a basal do xDrip continua vindo do nome da insulina
    const pen = normalizeTreatment({ _id: 'x4', eventType: '<none>', enteredBy: 'xdrip', created_at: iso(D), insulin: 13, insulinInjections: '[{"insulin":"Tresiba","units":13}]' });
    assert.equal(pen.basalInjection, 13);
    assert.equal(pen.eventType, '<none>');
    const jug = normalizeTreatment({ eventType: '<none>', enteredBy: 'Juggluco', created_at: iso(D), notes: 'Long-Acting', insulin: 10, insulinType: 'Basal' });
    assert.equal(jug.basalInjection, 10);
});

Deno.test('o nome do app aparece como Glucy; os outros, como vieram', () => {
    for (const name of ['JugglucoNG', 'jugglucong ', 'Glucy']) assert.equal(appLabel(name), 'Glucy');
    for (const name of ['Juggluco', 'xDrip-DexcomG5', 'openaps://Pixel', '', undefined]) assert.equal(appLabel(name), name);
});

Deno.test('carboidratos, proteína e gordura: no máximo uma casa decimal, de qualquer app', () => {
    // o Glucy manda 41,6 g como 41,599998474121094 (número de precisão simples)
    const meal = normalizeTreatment({ eventType: 'Meal Bolus', app: 'JugglucoNG', enteredBy: 'JugglucoNG', created_at: iso(D), carbs: 41.599998474121094, protein: 12.300000190734863, fat: '7.25' });
    assert.equal(meal.carbs, 41.6);
    assert.equal(meal.protein, 12.3);
    assert.equal(meal.fat, 7.3);
    assert.equal(normalizeTreatment({ enteredBy: 'xdrip', created_at: iso(D), carbs: 30.04 }).carbs, 30);
    // o que já tem até uma casa volta como veio, e o registro original não muda
    const plain = { enteredBy: 'xdrip', created_at: iso(D), carbs: 40.5, protein: null, fat: '' };
    assert.equal(normalizeTreatment(plain), plain);
    const raw = { enteredBy: 'xdrip', created_at: iso(D), carbs: 41.599998474121094 };
    normalizeTreatment(raw);
    assert.equal(raw.carbs, 41.599998474121094);
    // um resto minúsculo não vira refeição de 0 g nem some
    assert.equal(normalizeTreatment({ created_at: iso(D), carbs: 0.04 }).carbs, 0.1);
});
