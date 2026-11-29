// tests/week_start.test.js
import assert from 'node:assert/strict';
import { firstDayOfWeek, weekOrder } from '../app/js/i18n.js';

Deno.test('começo da semana pela localidade (CLDR): domingo no Brasil, em Portugal e nos EUA; segunda na Espanha e na França', () => {
    assert.equal(firstDayOfWeek('pt-BR'), 0);
    assert.equal(firstDayOfWeek('pt-PT'), 0);
    assert.equal(firstDayOfWeek('en'), 0);
    assert.equal(firstDayOfWeek('es'), 1);
    assert.equal(firstDayOfWeek('fr'), 1);
    assert.equal(firstDayOfWeek('pseudo'), 1); // sem informação: segunda (ISO 8601)
});

Deno.test('ordem dos dias da semana a partir do primeiro dia', () => {
    assert.deepEqual(weekOrder(0), [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(weekOrder(1), [1, 2, 3, 4, 5, 6, 0]);
    assert.deepEqual(weekOrder(6), [6, 0, 1, 2, 3, 4, 5]);
});
