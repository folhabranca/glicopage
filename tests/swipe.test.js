// tests/swipe.test.js
import assert from 'node:assert/strict';
import { swipeDirection, swipeTarget } from '../app/js/swipe.js';

Deno.test('deslizar: dedo para a esquerda leva à próxima aba; para a direita, à anterior', () => {
    assert.equal(swipeDirection({ dx: -120, dy: 10, dt: 200 }), 'next');
    assert.equal(swipeDirection({ dx: 120, dy: -15, dt: 300 }), 'prev');
});

Deno.test('deslizar: rolagem vertical, gesto curto, diagonal ou lento não trocam de aba', () => {
    assert.equal(swipeDirection({ dx: -20, dy: 300, dt: 200 }), null);   // rolagem
    assert.equal(swipeDirection({ dx: -50, dy: 0, dt: 150 }), null);     // curto
    assert.equal(swipeDirection({ dx: -120, dy: 80, dt: 200 }), null);   // diagonal
    assert.equal(swipeDirection({ dx: -200, dy: 0, dt: 1500 }), null);   // arrasto lento
});

Deno.test('deslizar: aba de destino na ordem da barra, sem passar da primeira nem da última', () => {
    const order = ['status', 'daily', 'report', 'settings'];
    assert.equal(swipeTarget(order, 'status', 'next'), 'daily');
    assert.equal(swipeTarget(order, 'report', 'prev'), 'daily');
    assert.equal(swipeTarget(order, 'status', 'prev'), null);
    assert.equal(swipeTarget(order, 'settings', 'next'), null);
    assert.equal(swipeTarget(order, 'status', null), null);
});
