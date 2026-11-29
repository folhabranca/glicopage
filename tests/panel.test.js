// tests/panel.test.js
import assert from 'node:assert/strict';
import { panelView, withoutPanel, burnInOffset } from '../app/js/panel.js';

Deno.test('painel: o endereço escolhe o que aparece', () => {
    assert.equal(panelView(''), null);
    assert.equal(panelView('?periodo=14'), null);
    assert.equal(panelView('?painel'), 'tudo');
    assert.equal(panelView('?painel='), 'tudo');
    assert.equal(panelView('?painel=glicose'), 'glicose');
    assert.equal(panelView('?painel=graficos'), 'graficos');
    assert.equal(panelView('?painel=Gr%C3%A1ficos'), 'graficos');
    assert.equal(panelView('?painel=qualquer'), 'tudo');
    assert.equal(panelView(undefined), null);
});

Deno.test('painel: "Sair do painel" tira só o parâmetro dele', () => {
    assert.equal(withoutPanel('https://glicopage.exemplo/?painel=glicose'), 'https://glicopage.exemplo/');
    assert.equal(withoutPanel('https://glicopage.exemplo/?a=1&painel#x'), 'https://glicopage.exemplo/?a=1');
});

Deno.test('painel: o deslocamento contra marcas passa por 9 posições e volta ao centro', () => {
    const seen = new Set(Array.from({ length: 9 }, (_, i) => JSON.stringify(burnInOffset(i))));
    assert.equal(seen.size, 9);
    assert.deepEqual(burnInOffset(0), { x: 0, y: 0 });
    assert.deepEqual(burnInOffset(9), { x: 0, y: 0 });
    assert.deepEqual(burnInOffset(-1), burnInOffset(8));
    for (let i = 0; i < 9; i++) {
        const { x, y } = burnInOffset(i, 6);
        assert.ok(Math.abs(x) <= 6 && Math.abs(y) <= 6);
    }
});
