// Local de aplicação da insulina (app/js/sites.js)
import assert from 'node:assert/strict';
import {
    SITES, isDose, isSiteLink, buildSiteLink, withSite, linkSites, pendingDoses, lastUse, suggestNext, recentUse,
    todaySites, DAY_MS, REPEAT_DAYS, buildSensorMark, isSensorMark, sensorPlace, blockedSite, SENSOR_ELSEWHERE, SENSOR_MARK_DAYS
} from '../app/js/sites.js';

const NOW = Date.parse('2026-11-20T15:00:00Z');
const at = minutesAgo => new Date(NOW - minutesAgo * 60000).toISOString();
const dose = (id, minutesAgo, insulin = 4, extra = {}) => ({ _id: id, eventType: 'Correction Bolus', insulin, enteredBy: 'xdrip', uuid: `u-${id}`, created_at: at(minutesAgo), ...extra });

Deno.test('locais: dose é insulina aplicada pela pessoa, sem microbolus nem basal temporária', () => {
    assert.ok(isDose(dose('a', 10)));
    assert.ok(isDose({ insulin: '2.5', created_at: at(5) }), 'insulina como texto');
    assert.ok(!isDose(dose('b', 10, 0.3, { isSMB: true })), 'SMB do loop');
    assert.ok(!isDose({ eventType: 'Temp Basal', insulin: 1, created_at: at(5) }));
    assert.ok(!isDose({ eventType: 'Note', notes: 'x', created_at: at(5) }));
    assert.ok(!isDose({ insulin: 2 }), 'sem horário');
});

Deno.test('locais: registro à parte guarda o local, a hora e os identificadores da dose, sem alterá-la', () => {
    const d = dose('x1', 30);
    const before = JSON.stringify(d);
    const link = buildSiteLink(d, 'thigh-l', 'Local da aplicação: Coxa esquerda');
    assert.deepEqual(JSON.stringify(d), before);
    assert.deepEqual(link.eventType, 'Note');
    assert.deepEqual(link.injectionSite, 'thigh-l');
    assert.deepEqual(link.siteFor, 'x1');
    assert.deepEqual(link.siteForUuid, 'u-x1');
    assert.deepEqual(link.siteForTime, d.created_at);
    assert.deepEqual(link.created_at, d.created_at, 'na hora da dose');
    assert.deepEqual(link.enteredBy, 'GlicoPage');
    assert.ok(isSiteLink(link));
    assert.ok(!isSiteLink({ eventType: 'Note', injectionSite: 'nariz', siteFor: 'x' }), 'região desconhecida');
});

Deno.test('locais: dose do GlicoPage leva o local no registro e nas notas', () => {
    const payload = { eventType: 'Meal Bolus', insulin: 5, carbs: 50, notes: 'almoço' };
    assert.deepEqual(withSite(payload, 'abd-ul', 'Local: Abdômen').notes, 'Local: Abdômen · almoço');
    assert.deepEqual(withSite(payload, 'abd-ul', 'Local: Abdômen').injectionSite, 'abd-ul');
    assert.deepEqual(withSite({ insulin: 1 }, 'arm-r', 'Local: Braço direito').notes, 'Local: Braço direito');
    assert.deepEqual(withSite(payload, 'nariz', 'x'), payload, 'região desconhecida não entra');
    assert.deepEqual(withSite(null, 'arm-r', 'x'), null);
});

Deno.test('locais: vínculo pelo _id, pelo uuid ou pela hora (o xDrip reenviou a dose com outro _id)', () => {
    const d1 = dose('d1', 300);
    const d2 = dose('d2', 200);
    const d3 = dose('d3', 100);
    const links = [
        buildSiteLink(d1, 'abd-ul', ''),
        { ...buildSiteLink(d2, 'thigh-r', ''), siteFor: 'velho' }, // _id mudou; o uuid casa
        { ...buildSiteLink(d3, 'arm-l', ''), siteFor: 'velho', siteForUuid: undefined } // só a hora
    ].map((l, i) => ({ ...l, _id: `l${i}` }));
    const { doses, orphans } = linkSites([d3, ...links, d1, d2, d1]); // d1 repetido (cache + histórico)
    assert.deepEqual(doses.map(d => [d.dose._id, d.site]), [['d1', 'abd-ul'], ['d2', 'thigh-r'], ['d3', 'arm-l']]);
    assert.deepEqual(orphans, []);
});

Deno.test('locais: corrigir é gravar outro; vale o mais recente. Dose apagada: o local fica órfão', () => {
    const d = dose('d1', 120);
    const first = { ...buildSiteLink(d, 'abd-ul', ''), _id: 'l1' };
    const fix = { ...buildSiteLink(d, 'abd-ur', ''), _id: 'l2', created_at: new Date(Date.parse(d.created_at) + 1).toISOString() };
    assert.deepEqual(linkSites([d, fix, first]).doses[0].site, 'abd-ur');
    const gone = linkSites([first, fix]);
    assert.deepEqual(gone.doses, []);
    assert.deepEqual(gone.orphans.map(o => o.site), ['abd-ur'], 'uma vez só, o mais recente');
});

Deno.test('locais: dose do GlicoPage com local não é sobrescrita por um registro à parte na mesma hora', () => {
    const own = { _id: 'o1', eventType: 'Correction Bolus', insulin: 3, injectionSite: 'butt-l', enteredBy: 'GlicoPage', created_at: at(60) };
    const other = dose('x', 60);
    const link = { ...buildSiteLink(other, 'arm-r', ''), _id: 'l1' };
    const { doses } = linkSites([own, other, link]);
    assert.deepEqual(doses.find(d => d.dose._id === 'o1').site, 'butt-l');
    assert.deepEqual(doses.find(d => d.dose._id === 'x').site, 'arm-r');
});

Deno.test('locais: doses sem local das últimas 24 h, da mais recente', () => {
    const linked = linkSites([dose('velha', 25 * 60), dose('a', 300), dose('b', 30), { ...buildSiteLink(dose('a', 300), 'abd-ul', ''), _id: 'l' }, dose('c', 90)]);
    assert.deepEqual(pendingDoses(linked, NOW).map(d => d.dose._id), ['b', 'c']);
});

Deno.test('locais: último uso, sugestão e aviso de repetição', () => {
    const linked = linkSites([
        { ...dose('a', 3 * 24 * 60), injectionSite: 'abd-ul' },
        { ...dose('b', 2 * 24 * 60), injectionSite: 'abd-ur' },
        { ...dose('c', 60), injectionSite: 'abd-ul' }
    ]);
    const uses = lastUse(linked, NOW);
    assert.deepEqual(uses['abd-ul'], NOW - 60 * 60000, 'o uso mais recente');
    assert.deepEqual(suggestNext(uses), 'abd-ll', 'nunca usada, na ordem das regiões');
    assert.deepEqual(suggestNext(Object.fromEntries(SITES.map((s, i) => [s, NOW - i * 1000]))), 'butt-r', 'a mais antiga');
    assert.deepEqual(recentUse('abd-ul', uses, NOW), 0);
    assert.deepEqual(recentUse('abd-ur', uses, NOW), 2);
    assert.deepEqual(recentUse('abd-ur', uses, NOW + DAY_MS), null, `${REPEAT_DAYS} dias depois, sem aviso`);
    assert.deepEqual(recentUse('thigh-l', uses, NOW), null);
});

Deno.test('locais: órfão conta no rodízio só antes da janela em que as doses foram baixadas', () => {
    const old = { ...buildSiteLink(dose('sumiu', 5 * 24 * 60), 'arm-l', ''), _id: 'l1' };
    const recent = { ...buildSiteLink(dose('apagada', 120), 'arm-r', ''), _id: 'l2' };
    const linked = linkSites([old, recent]);
    const uses = lastUse(linked, NOW, NOW - DAY_MS);
    assert.ok('arm-l' in uses, 'fora da janela: a dose não foi baixada, o local vale');
    assert.ok(!('arm-r' in uses), 'dentro da janela: a dose foi apagada');
});

Deno.test('locais: hoje, na ordem do dia, com repetição e doses sem local', () => {
    const dayStart = NOW - 15 * 60 * 60000;
    const linked = linkSites([
        { ...dose('ontem', 16 * 60), injectionSite: 'arm-l' },
        { ...dose('a', 600), injectionSite: 'abd-ul' },
        { ...dose('b', 400), injectionSite: 'thigh-r' },
        dose('c', 200),
        { ...dose('d', 100), injectionSite: 'abd-ul' }
    ]);
    const today = todaySites(linked, dayStart, NOW);
    assert.deepEqual(today.bySite['abd-ul'].map(d => d.n), [1, 3]);
    assert.deepEqual(today.bySite['thigh-r'].map(d => d.n), [2]);
    assert.ok(!('arm-l' in today.bySite), 'ontem não entra');
    assert.deepEqual([today.placed, today.missing, today.doses], [3, 1, 4]);
});

Deno.test('locais: a mesma dose de dois uploaders (outro _id, mesma hora e insulina) conta uma vez', () => {
    const a = dose('a', 120, 6);
    const b = { ...dose('b', 120, 6), created_at: new Date(Date.parse(a.created_at) + 18000).toISOString(), uuid: undefined };
    const other = dose('c', 119, 2); // outra dose, 1 min depois
    const link = { ...buildSiteLink(b, 'arm-l', ''), _id: 'l', siteForTime: undefined, created_at: at(10) };
    const linked = linkSites([a, b, other, link]);
    assert.deepEqual(linked.doses.map(d => d.dose._id), ['a', 'c']);
    assert.equal(linked.doses[0].site, 'arm-l', 'o local dado à cópia vale para a dose');
    assert.equal(pendingDoses(linked, NOW).length, 1);
});

const mark = (site, minutesAgo) => buildSensorMark(site, 'Local do sensor', NOW - minutesAgo * 60000);
const start = (minutesAgo, eventType = 'Sensor Start') => ({ eventType, enteredBy: 'JugglucoNG', created_at: at(minutesAgo) });
const DAY_MIN = 24 * 60;

Deno.test('sensor: a marca é uma nota à parte, que não conta como dose nem como local de dose', () => {
    const m = mark('arm-l', 10);
    assert.ok(isSensorMark(m));
    assert.deepEqual([m.eventType, m.sensorSite, m.enteredBy, m.created_at], ['Note', 'arm-l', 'GlicoPage', at(10)]);
    assert.ok(!isDose(m) && !isSiteLink(m));
    assert.ok(!isSensorMark({ eventType: 'Note', sensorSite: 'nariz' }));
    assert.deepEqual(linkSites([m]), { doses: [], orphans: [] });
});

Deno.test('sensor: vale a marca mais recente, até o próximo início de sensor', () => {
    const marks = [mark('arm-l', 5 * DAY_MIN), mark('arm-r', 2 * DAY_MIN)];
    const started = NOW - 6 * DAY_MS;
    assert.deepEqual(sensorPlace(marks, [start(6 * DAY_MIN), start(20 * DAY_MIN)], NOW), { site: 'arm-r', startedAt: started, markedAt: NOW - 2 * DAY_MS, changed: false });
    const changed = sensorPlace(marks, [start(6 * DAY_MIN), start(60, 'Sensor Change')], NOW);
    assert.deepEqual([changed.site, changed.changed, changed.startedAt], [null, true, NOW - 60 * 60000]);
    assert.deepEqual(sensorPlace([...marks, mark('butt-l', 30)], [start(60)], NOW).site, 'butt-l', 'o novo foi marcado');
});

Deno.test('sensor: marcado ao colocar, antes de o app registrar o início, continua valendo', () => {
    assert.deepEqual(sensorPlace([mark('arm-l', 180)], [start(120)], NOW).site, 'arm-l');
    assert.deepEqual(sensorPlace([mark('arm-l', 300)], [start(120)], NOW).site, null, '3 h depois já é outro sensor');
});

Deno.test('sensor: sem marca, sem dados, marca antiga ou no futuro não bloqueiam nada', () => {
    for (const [marks, starts] of [[[], []], [null, null], [[mark('arm-l', (SENSOR_MARK_DAYS + 1) * DAY_MIN)], []], [[mark('arm-l', -60)], []]]) {
        const place = sensorPlace(marks, starts, NOW);
        assert.deepEqual([place.site, place.changed, blockedSite(place, NOW)], [null, false, null]);
    }
    assert.deepEqual(sensorPlace([mark('arm-l', 60)], [], NOW).site, 'arm-l', 'sem inícios registrados, vale a marca');
});

Deno.test('sensor: a região sai da sugestão e das doses de quando ele já estava lá', () => {
    const place = sensorPlace([mark('abd-ul', 60)], [start(120)], NOW);
    assert.deepEqual(blockedSite(place, NOW), 'abd-ul');
    assert.deepEqual(blockedSite(place, NOW - 90 * 60000), 'abd-ul', 'entre o início e a marca');
    assert.deepEqual(blockedSite(place, NOW - 180 * 60000), null, 'dose de antes do sensor');
    assert.deepEqual(blockedSite(sensorPlace([mark(SENSOR_ELSEWHERE, 60)], [], NOW), NOW), null, 'fora do mapa');
    assert.deepEqual(suggestNext({}), 'abd-ul');
    assert.deepEqual(suggestNext({}, 'abd-ul'), 'abd-ur');
});
