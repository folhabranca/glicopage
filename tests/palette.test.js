// tests/palette.test.js
import assert from 'node:assert/strict';
import { withAlpha } from '../app/js/palette.js';

Deno.test('paleta: hex vira rgba com transparência; outros formatos passam direto', () => {
    assert.equal(withAlpha('#3fa66b', 0.85), 'rgba(63, 166, 107, 0.85)');
    assert.equal(withAlpha(' #C0392B ', 1), 'rgba(192, 57, 43, 1)');
    assert.equal(withAlpha('rgb(1, 2, 3)', 0.5), 'rgb(1, 2, 3)');
    assert.equal(withAlpha('', 0.5), '');
});
