// Insulina de ação longa (basal da caneta) registrada pelo xDrip: sai do bolus e vira basal
import assert from 'node:assert/strict';
import { normalizeTreatment, normalizeTreatments, isLongActing } from '../app/js/treatment.js';
import { createClient } from '../app/js/api.js';
import { dailyInsulin, detectTherapy } from '../app/js/insulin.js';
import { todaySummary, insulinOnBoard } from '../app/js/today.js';
import { dayEvents } from '../app/js/daily.js';
import { linkSites } from '../app/js/sites.js';
import { treatmentRows, csvFormat } from '../app/js/export.js';
import { treatmentMarkers } from '../app/js/liveChart.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const SP = makeClock('America/Sao_Paulo');
const D1 = SP.midnight(2026, 11, 2);
const iso = ms => new Date(ms).toISOString();

// Como o xDrip manda: `insulin` com o total e a lista das canetas em texto JSON, eventType vazio
const xdrip = (at, doses, extra = {}) => ({
    _id: `id-${at}`, uuid: `u-${at}`, eventType: '', enteredBy: 'xdrip', created_at: iso(at),
    insulin: doses.reduce((a, [, u]) => a + u, 0),
    insulinInjections: JSON.stringify(doses.map(([insulin, units]) => ({ insulin, units }))),
    ...extra
});

Deno.test('ação longa: nomes comerciais e genéricos; misturas com rápida e as rápidas ficam de fora', () => {
    for (const name of ['Tresiba', 'tresiba', 'Degludeca', 'Lantus', 'Toujeo', 'Basaglar', 'Semglee', 'Glargina U300', 'Levemir', 'detemir', 'NPH', 'Humulin N', 'Insulatard', 'Awiqli']) {
        assert.ok(isLongActing(name), name);
    }
    for (const name of ['FIASP', 'Novorapid', 'Humalog', 'Lyumjev', 'Apidra', 'Regular', 'Humulin R', 'Ryzodeg', 'Humulin 70/30', 'NovoMix 30', '', null]) {
        assert.ok(!isLongActing(name), String(name));
    }
});

Deno.test('normalizeTreatment: a Tresiba sai de insulin e vai para basalInjection; a Fiasp fica como estava', () => {
    const tresiba = normalizeTreatment(xdrip(D1 + 14 * HOUR, [['Tresiba', 13]]));
    assert.equal(tresiba.insulin, null);
    assert.equal(tresiba.basalInjection, 13);
    assert.equal(tresiba.basalInsulin, 'Tresiba');
    assert.equal(tresiba.insulinName, 'Tresiba');
    assert.equal(tresiba.uuid, `u-${D1 + 14 * HOUR}`);

    const fiasp = normalizeTreatment(xdrip(D1 + 15 * HOUR, [['FIASP', 3]]));
    assert.equal(fiasp.insulin, 3);
    assert.equal(fiasp.basalInjection, undefined);
    assert.equal(fiasp.insulinName, 'FIASP');

    // as duas no mesmo registro: a rápida continua bolus, a longa vira basal
    const both = normalizeTreatment(xdrip(D1 + 8 * HOUR, [['FIASP', 4.5], ['Lantus', 20]]));
    assert.equal(both.insulin, 4.5);
    assert.equal(both.basalInjection, 20);
    assert.equal(both.insulinName, 'FIASP + Lantus');

    // outro uploader, com o nome em insulinType
    const typed = normalizeTreatment({ eventType: 'Correction Bolus', insulin: '18', insulinType: 'Toujeo', created_at: iso(D1) });
    assert.equal(typed.insulin, null);
    assert.equal(typed.basalInjection, 18);

    // sem nome, texto inválido ou outra coisa: o registro volta igual
    const plain = { eventType: 'Meal Bolus', insulin: 5, carbs: 40, created_at: iso(D1) };
    assert.equal(normalizeTreatment(plain), plain);
    const broken = { insulin: 5, insulinInjections: '[{', created_at: iso(D1) };
    assert.equal(normalizeTreatment(broken), broken);
    assert.equal(normalizeTreatments(null), null);
    // o original não muda
    const original = xdrip(D1, [['Tresiba', 13]]);
    normalizeTreatment(original);
    assert.equal(original.insulin, 13);
});

Deno.test('API: os tratamentos já chegam normalizados; o resto não é tocado', async () => {
    const reply = body => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const impl = url => (String(url).includes('/treatments')
        ? reply([xdrip(D1, [['Tresiba', 13]])])
        : reply([{ insulinInjections: '[{"insulin":"Tresiba","units":13}]', insulin: 13 }]));
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    const [tr] = await client.getJson(`/api/v1/treatments.json?find[created_at][$gte]=${iso(D1)}&count=10`);
    assert.equal(tr.insulin, null);
    assert.equal(tr.basalInjection, 13);
    const [other] = await client.getJson('/api/v1/entries.json?count=1');
    assert.equal(other.insulin, 13);
});

// O dia da produção: Fiasp no almoço e à tarde, Tresiba 13 U às 14:20
const DAY = normalizeTreatments([
    xdrip(D1 + 13.5 * HOUR, [['FIASP', 5]]),
    xdrip(D1 + 14 * HOUR + 20 * MIN, [['Tresiba', 13]]),
    xdrip(D1 + 15 * HOUR + 5 * MIN, [['FIASP', 3]])
]);

Deno.test('insulina ativa e marcas do gráfico: só a Fiasp conta; a Tresiba não vira bolus', () => {
    const now = D1 + 15 * HOUR + 30 * MIN;
    const iob = insulinOnBoard({ fromServer: null, deviceStatus: [], treatments: DAY, dia: 5, now, curve: 'nightscout' });
    const onlyFast = insulinOnBoard({ fromServer: null, deviceStatus: [], treatments: [DAY[0], DAY[2]], dia: 5, now, curve: 'nightscout' });
    assert.ok(onlyFast.iob > 0);
    assert.equal(iob.iob, onlyFast.iob);
    const markers = treatmentMarkers(DAY, [{ timeMs: D1, val: 120 }, { timeMs: now, val: 140 }], D1, now);
    assert.deepEqual(markers.map(m => m.amount), [5, 3]);
});

Deno.test('insulina ativa "pelo Nightscout": com basal da caneta nas últimas 24 h, a página não usa o valor do servidor (que conta a Tresiba)', () => {
    const now = D1 + 15 * HOUR + 30 * MIN;
    const server = insulinOnBoard({ fromServer: 13.55, deviceStatus: [], treatments: DAY, dia: 5, now, curve: 'nightscout' });
    assert.equal(server.source, 'registros');
    // a mesma conta do Nightscout só com a Fiasp (5 U e 3 U): menos que os 8 U aplicados
    assert.ok(server.iob > 0 && server.iob < 8, String(server.iob));
    // sem basal da caneta, o valor do servidor vale como antes
    const plain = insulinOnBoard({ fromServer: 2.5, deviceStatus: [], treatments: [DAY[0], DAY[2]], dia: 5, now, curve: 'nightscout' });
    assert.deepEqual(plain, { iob: 2.5, source: 'nightscout' });
});

Deno.test('Tempo real: último bolus é a Fiasp; a última basal aparece à parte, com o nome', () => {
    const day = todaySummary(DAY, D1, D1 + 16 * HOUR);
    assert.equal(day.insulin, 8);
    assert.equal(day.lastBolus.insulin, 3);
    assert.deepEqual(day.lastBasal, { insulin: 13, name: 'Tresiba', at: D1 + 14 * HOUR + 20 * MIN });
    // a basal de ontem (mais de 24 h) ainda aparece: é uma dose por dia
    const yesterday = todaySummary(DAY, D1 + 24 * HOUR, D1 + 38.5 * HOUR);
    assert.equal(yesterday.lastBasal.insulin, 13);
    assert.equal(todaySummary([], D1, D1).lastBasal, null);
});

Deno.test('insulina diária: com basal registrada pela caneta, a basal do dia é a dose injetada', () => {
    const r = dailyInsulin({ treatments: DAY, profiles: [], startMs: D1, endMs: D1 + 24 * HOUR - 1, clock: SP });
    assert.equal(r.basalSource, 'injections');
    assert.equal(r.days[0].bolus, 8);
    assert.equal(r.days[0].basal, 13);
    assert.equal(r.days[0].total, 21);
    assert.equal(r.average.basal, 13);
    assert.equal(r.average.bolus, 8);
    // um dia só com Fiasp, sem a Tresiba registrada: sem basal (e fora da média dela)
    const two = dailyInsulin({ treatments: [...DAY, ...normalizeTreatments([xdrip(D1 + 36 * HOUR, [['FIASP', 4]])])], profiles: [], startMs: D1, endMs: D1 + 48 * HOUR - 1, clock: SP });
    assert.equal(two.days[1].basal, null);
    assert.equal(two.days[1].total, null);
    assert.equal(two.average.basal, 13);
    assert.equal(two.average.bolus, 6);
    // tipo de tratamento: dias só com a basal também são de canetas
    assert.equal(detectTherapy(normalizeTreatments([xdrip(D1, [['Tresiba', 13]])])).kind, 'pens');
});

Deno.test('insulina diária: com perfil, o dia sem a dose registrada fica com a basal do perfil (registro que começou hoje)', () => {
    const profile = { defaultProfile: 'P', startDate: '2026-01-01T00:00:00Z', store: { P: { basal: [{ time: '00:00', value: 0.5 }], timezone: 'America/Sao_Paulo' } } };
    // ontem só Fiasp (sem Tresiba registrada); hoje a Tresiba de 13 U
    const yesterday = normalizeTreatments([xdrip(D1 - 10 * HOUR, [['FIASP', 4]])]);
    const r = dailyInsulin({ treatments: [...yesterday, ...DAY], profiles: [profile], startMs: D1 - 24 * HOUR, endMs: D1 + 24 * HOUR - 1, clock: SP });
    assert.equal(r.basalSource, 'profile+injections');
    assert.ok(Math.abs(r.days[0].basal - 12) < 1e-6, String(r.days[0].basal));
    assert.equal(r.days[1].basal, 13);
    assert.equal(r.days[1].total, 21);
});

Deno.test('Diário: a basal da caneta aparece na lista de eventos do dia', () => {
    const events = dayEvents(DAY, D1, D1 + 24 * HOUR);
    assert.equal(events.length, 1);
    assert.equal(events[0].text, 'Basal: 13 U de Tresiba');
    assert.equal(events[0].time, D1 + 14 * HOUR + 20 * MIN);
});

Deno.test('locais de aplicação: a dose da Tresiba também conta na rotação, com as unidades', () => {
    const { doses } = linkSites(DAY);
    assert.deepEqual(doses.map(d => d.insulin), [5, 13, 3]);
});

Deno.test('exportar: insulina rápida e basal da caneta em colunas separadas, com o nome registrado', () => {
    const rows = treatmentRows(DAY, { startMs: D1, endMs: D1 + 24 * HOUR }, SP, csvFormat('pt-BR'), ['h']);
    assert.deepEqual(rows[2].slice(4, 7), ['', '13', 'Tresiba']);
    assert.deepEqual(rows[1].slice(4, 7), ['5', '', 'FIASP']);
});

// Como o Juggluco manda (uploadtreatment.cpp, API v1): eventType "<none>", o rótulo que a pessoa deu em
// `insulinType` e a marca do tipo em `notes`
const juggluco = (at, units, label, kind) => ({
    _id: `jg-${at}`, eventType: '<none>', enteredBy: 'Juggluco', created_at: iso(at),
    notes: kind === 'long' ? 'Long-Acting' : 'Rapid-Acting', carbs: null, insulin: units, insulinType: label
});
// Como o AAPS manda (TreatmentMapper, API v3): o bolus com `type` e `isBasalInsulin`
const aaps = (at, units, extra = {}) => ({
    identifier: `aa-${at}`, eventType: 'Meal Bolus', date: at, created_at: iso(at), utcOffset: -180,
    insulin: units, type: 'NORMAL', isBasalInsulin: false, isValid: true, ...extra
});

Deno.test('Juggluco: a dose marcada "Long-Acting" é basal, mesmo com um rótulo que não é nome de insulina', () => {
    const basal = normalizeTreatment(juggluco(D1 + 8 * HOUR, 18, 'Basal', 'long'));
    assert.equal(basal.insulin, null);
    assert.equal(basal.basalInjection, 18);
    assert.equal(basal.basalInsulin, 'Basal');
    assert.equal(basal.notes, '', 'a marca do Juggluco não aparece como observação');
    const rapid = normalizeTreatment(juggluco(D1 + 12 * HOUR, 4, 'Rápida', 'rapid'));
    assert.equal(rapid.insulin, 4);
    assert.equal(rapid.basalInjection, undefined);
    assert.equal(rapid.insulinName, 'Rápida');
    assert.equal(rapid.notes, '');
    // o rótulo padrão do Juggluco para a lenta é "Levemir": continua basal
    assert.equal(normalizeTreatment(juggluco(D1, 10, 'Levemir', 'long')).basalInjection, 10);
});

Deno.test('AAPS: isBasalInsulin vai para a basal; priming não é insulina aplicada; o resto fica igual', () => {
    const basal = normalizeTreatment(aaps(D1 + 22 * HOUR, 20, { isBasalInsulin: true }));
    assert.equal(basal.insulin, null);
    assert.equal(basal.basalInjection, 20);
    assert.equal(basal.basalInsulin, '');
    const prime = normalizeTreatment(aaps(D1 + 9 * HOUR, 12, { type: 'PRIMING' }));
    assert.equal(prime.insulin, null);
    assert.equal(prime.primingInsulin, 12);
    const normal = aaps(D1 + 13 * HOUR, 5);
    assert.deepEqual(normalizeTreatment(normal), normal);
    const smb = aaps(D1 + 13 * HOUR, 0.4, { type: 'SMB', eventType: 'Correction Bolus' });
    assert.deepEqual(normalizeTreatment(smb), smb);
});

Deno.test('Juggluco e AAPS no dia: insulina diária, insulina ativa e rodízio não contam a basal nem o priming', () => {
    const list = normalizeTreatments([
        juggluco(D1 + 8 * HOUR, 18, 'Basal', 'long'),
        juggluco(D1 + 12 * HOUR, 4, 'Rápida', 'rapid'),
        aaps(D1 + 9 * HOUR, 12, { type: 'PRIMING' }),
        aaps(D1 + 13 * HOUR, 5)
    ]);
    const now = D1 + 13 * HOUR + 30 * MIN;
    const r = dailyInsulin({ treatments: list, profiles: [], startMs: D1, endMs: D1 + 24 * HOUR - 1, clock: SP });
    assert.equal(r.days[0].bolus, 9);
    assert.equal(r.days[0].basal, 18);
    const iob = insulinOnBoard({ fromServer: null, deviceStatus: [], treatments: list, dia: 5, now, curve: 'nightscout' });
    const onlyFast = insulinOnBoard({ fromServer: null, deviceStatus: [], treatments: [list[1], list[3]], dia: 5, now, curve: 'nightscout' });
    assert.equal(iob.iob, onlyFast.iob);
    assert.deepEqual(linkSites(list).doses.map(d => d.insulin), [18, 4, 5], 'priming fora do rodízio');
});
