import assert from 'node:assert/strict';
import { isEntryId, dayRange, shiftDay, normalizeRaw, findLowEpisodes, backupJson, deletedCount } from '../app/js/cleanup.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const SP = makeClock('America/Sao_Paulo');
const id = n => n.toString(16).padStart(24, '0');
const series = (start, values, stepMin = 5) => normalizeRaw(values.map((sgv, i) => ({ _id: id(i + 1), sgv, date: start + i * stepMin * MIN })), SP);

Deno.test('limpeza: só ids do MongoDB podem ir para o DELETE (nunca "sgv" ou vazio)', () => {
    assert.equal(isEntryId('65a1b2c3d4e5f60718293a4b'), true);
    for (const bad of ['sgv', '', null, undefined, '65a1b2c3d4e5f60718293a4', '../treatments', '65a1b2c3d4e5f60718293a4g']) {
        assert.equal(isEntryId(bad), false, String(bad));
    }
    const list = normalizeRaw([{ _id: 'sgv', sgv: 50, date: 1 }, { sgv: 50, date: 2 }, { _id: id(3), sgv: 50, date: 3 }], SP);
    assert.deepEqual(list.map(r => r.id), [id(3)]);
});

Deno.test('limpeza: dia civil no fuso do paciente e navegação ◀ ▶', () => {
    const r = dayRange(SP, '2026-10-12');
    assert.equal(SP.dateTimeLabel(r.start), '12/10/2026 00:00');
    assert.equal(SP.dateTimeLabel(r.end), '12/10/2026 23:59');
    assert.equal(dayRange(SP, 'x'), null);
    assert.equal(shiftDay('2026-10-01', -1), '2026-09-30');
    assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
});

Deno.test('limpeza: episódios abaixo do limite sem limite de duração, separados por leitura alta ou lacuna', () => {
    const start = SP.midnight(2026, 10, 12) + 14 * 60 * MIN; // 14:00 (fora da janela de compressão)
    const long = Array(24).fill(60); // 2 h abaixo de 70
    const values = [120, 100, 80, ...long, 75, 66, 64, 90, 110];
    const readings = series(start, values);
    const eps = findLowEpisodes(readings, { threshold: 70 });
    assert.equal(eps.length, 2);
    assert.equal(eps[0].ids.length, 24);
    assert.equal(eps[0].durationMin, 115);
    assert.equal(eps[0].min, 60);
    assert.deepEqual(eps[1].ids.length, 2);
    // vizinhas: até 20 min antes e depois, nunca leituras de outro episódio
    const byId = new Map(readings.map(r => [r.id, r.val]));
    assert.deepEqual(eps[0].neighbors.map(i => byId.get(i)), [120, 100, 80, 75, 90]); // 90: 20 min depois do fim
    assert.ok(eps[1].neighbors.every(i => !eps[0].ids.includes(i)));
    // limite configurável
    assert.equal(findLowEpisodes(readings, { threshold: 65 }).length, 2);
    assert.equal(findLowEpisodes(readings, { threshold: 65 })[1].ids.length, 1);

    // lacuna > 15 min sem leitura divide o episódio
    const gap = normalizeRaw([
        { _id: id(1), sgv: 60, date: start },
        { _id: id(2), sgv: 60, date: start + 5 * MIN },
        { _id: id(3), sgv: 60, date: start + 25 * MIN }
    ], SP);
    assert.equal(findLowEpisodes(gap).length, 2);
});

Deno.test('limpeza: leituras duplicadas (dois uploaders) entram no episódio e vão para o backup sem _id', () => {
    const start = SP.midnight(2026, 10, 12) + 14 * 60 * MIN;
    const readings = normalizeRaw([
        { _id: id(1), sgv: 100, date: start },
        { _id: id(2), sgv: 55, date: start + 5 * MIN, device: 'xDrip' },
        { _id: id(3), sgv: 55, date: start + 5 * MIN + 30000, device: 'AAPS' },
        { _id: id(4), sgv: 100, date: start + 10 * MIN }
    ], SP);
    const [ep] = findLowEpisodes(readings);
    assert.deepEqual(ep.ids, [id(2), id(3)]);
    const backup = JSON.parse(backupJson(readings.filter(r => ep.ids.includes(r.id))));
    assert.deepEqual(backup, [
        { sgv: 55, date: start + 5 * MIN, device: 'xDrip', _deletedId: id(2) },
        { sgv: 55, date: start + 5 * MIN + 30000, device: 'AAPS', _deletedId: id(3) }
    ]);
});

Deno.test('limpeza: episódio noturno com queda abrupta e volta rápida marcado como possível compressão', () => {
    const night = SP.midnight(2026, 10, 12) + 2 * 60 * MIN; // 02:00
    const comp = series(night, [140, 140, 60, 55, 55, 58, 135, 140]);
    assert.equal(findLowEpisodes(comp)[0].compression, true);
    // hipoglicemia gradual (real) não é marcada
    const real = series(night, [140, 125, 110, 95, 82, 72, 66, 62, 60, 62, 66, 72, 80]);
    assert.equal(findLowEpisodes(real)[0].compression, false);
});

Deno.test('limpeza: contagem de apagados nas respostas de cada versão do Nightscout', () => {
    assert.equal(deletedCount({ n: 1, deletedCount: 1, acknowledged: true }), 1); // 15.0.9+
    assert.equal(deletedCount({ n: 0, ok: 1 }), 0);                               // MongoDB antigo: nada encontrado
    assert.equal(deletedCount({ result: { n: 1, ok: 1 } }), 1);
    assert.equal(deletedCount({}), null);
    assert.equal(deletedCount(null), null);
    assert.equal(deletedCount('ok'), null);
});
