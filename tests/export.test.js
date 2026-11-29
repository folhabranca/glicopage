// tests/export.test.js
import assert from 'node:assert/strict';
import { csvFormat, csvNumber, csvText, readingRows, treatmentRows, dayRows, exportFileName } from '../app/js/export.js';
import { makeClock } from '../app/js/clock.js';
import { normalizeEntries, groupByDay } from '../app/js/stats.js';

const SP = makeClock('America/Sao_Paulo');
const PT = csvFormat('pt-BR');
const EN = csvFormat('en');

Deno.test('exportar: formato da planilha pelo idioma (ponto e vírgula e vírgula decimal; em inglês, vírgula e ponto)', () => {
    assert.deepEqual(PT, { sep: ';', decimal: ',' });
    assert.deepEqual(csvFormat('fr'), { sep: ';', decimal: ',' });
    assert.deepEqual(csvFormat('pt-PT'), { sep: ';', decimal: ',' });
    assert.deepEqual(EN, { sep: ',', decimal: '.' });
    assert.equal(csvNumber(5.55, 1, PT), '5,6');
    assert.equal(csvNumber(5.55, 1, EN), '5.6');
    assert.equal(csvNumber(120, 0, PT), '120');
    assert.equal(csvNumber(null, 1, PT), '');
    assert.equal(csvNumber(NaN, 1, PT), '');
});

Deno.test('exportar: BOM, CRLF, aspas onde precisa e nenhuma fórmula vinda das anotações', () => {
    const text = csvText([['a', 'b;c', 'diz "oi"', 'linha\nnova', '=HYPERLINK("x")', '-2 U']], PT);
    assert.ok(text.startsWith('﻿'));
    assert.ok(text.endsWith('\r\n'));
    assert.equal(text.slice(1, -2), 'a;"b;c";"diz ""oi""";"linha\nnova";"\'=HYPERLINK(""x"")";\'-2 U');
    // número negativo continua número
    assert.equal(csvText([['-0,5']], PT).slice(1, -2), '-0,5');
    // em inglês, a vírgula é que pede aspas
    assert.equal(csvText([['1,5', 'x;y']], EN).slice(1, -2), '"1,5",x;y');
});

Deno.test('exportar: leituras com data e hora no fuso do paciente, UTC, mg/dL e mmol/L', () => {
    const readings = normalizeEntries([{ sgv: 100, date: Date.UTC(2026, 10, 2, 2, 30) }, { sgv: 180, date: Date.UTC(2026, 10, 2, 15, 0) }], SP);
    const rows = readingRows(readings, SP, PT, ['data', 'hora', 'utc', 'mgdl', 'mmol']);
    assert.deepEqual(rows[0], ['data', 'hora', 'utc', 'mgdl', 'mmol']);
    // 02:30 UTC é 23:30 do dia anterior em São Paulo
    assert.deepEqual(rows[1], ['2026-11-01', '23:30', '2026-11-02T02:30:00.000Z', '100', '5,5']);
    assert.deepEqual(rows[2], ['2026-11-02', '12:00', '2026-11-02T15:00:00.000Z', '180', '10']);
});

Deno.test('exportar: tratamentos só do período, em ordem, com os campos do Nightscout', () => {
    const at = ms => new Date(ms).toISOString();
    const start = Date.UTC(2026, 10, 1, 3, 0);
    const end = Date.UTC(2026, 10, 2, 3, 0) - 1;
    const list = [
        { eventType: 'Meal Bolus', insulin: '4.5', carbs: 40, created_at: at(start + 10 * 3600e3), notes: 'almoço; arroz', enteredBy: 'GlicoPage', injectionSite: 'abd-ll' },
        { eventType: 'BG Check', glucose: 95, units: 'mg/dl', created_at: at(start + 2 * 3600e3) },
        { eventType: 'Correction Bolus', insulin: 1, created_at: at(start - 3600e3) }, // antes do período
        { eventType: 'Temp Basal', duration: 30, absolute: 0.5, created_at: at(start + 5 * 3600e3) }
    ];
    const rows = treatmentRows(list, { startMs: start, endMs: end }, SP, PT, ['h']);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.slice(1).map(r => r[3]), ['BG Check', 'Temp Basal', 'Meal Bolus']);
    assert.deepEqual(rows[1].slice(0, 2), ['2026-11-01', '02:00']);
    assert.deepEqual(rows[1].slice(11, 13), ['95', 'mg/dl']);
    assert.equal(rows[2][10], '30');
    const meal = rows[3];
    assert.deepEqual(meal.slice(4, 8), ['4,5', '', '', '40']);
    assert.deepEqual(meal.slice(13), ['abd-ll', 'almoço; arroz', 'GlicoPage']);
    // vazios onde não há valor
    assert.equal(rows[1][4], '');
});

Deno.test('exportar: resumo por dia junta a glicose e a insulina pela chave do dia', () => {
    const readings = normalizeEntries([
        { sgv: 60, date: Date.UTC(2026, 10, 1, 12, 0) }, { sgv: 120, date: Date.UTC(2026, 10, 1, 13, 0) },
        { sgv: 200, date: Date.UTC(2026, 10, 2, 12, 0) }
    ], SP);
    const days = groupByDay(readings);
    const insulin = [{ key: '2026-11-01', basal: 12.4, bolus: 10, smb: 1.5, carbs: 150 }, { key: '2026-11-03', basal: 12, bolus: 0, smb: 0, carbs: 0 }];
    const rows = dayRows(days, insulin, PT, ['h']);
    assert.deepEqual(rows.slice(1).map(r => r[0]), ['2026-11-01', '2026-11-02', '2026-11-03']);
    const first = rows[1];
    assert.equal(first[1], '2');
    assert.equal(first[2], '90');
    assert.equal(first[6], '50'); // baixo (54–69)
    assert.equal(first[7], '50'); // no alvo
    assert.deepEqual(first.slice(10), ['12,4', '11,5', '150']);
    // dia só com glicose, e dia só com tratamentos
    assert.deepEqual(rows[2].slice(10), ['', '', '']);
    assert.deepEqual(rows[3].slice(1, 3), ['', '']);
});

Deno.test('exportar: nome do arquivo com o período no fuso do paciente', () => {
    const period = { start: Date.UTC(2026, 10, 16, 3, 0), end: Date.UTC(2026, 10, 30, 3, 0) - 1 };
    assert.equal(exportFileName('leituras', period, SP), 'glicopage-leituras-2026-11-16_2026-11-29.csv');
});
