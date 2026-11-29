// tests/contrast.test.js
import assert from 'node:assert/strict';

// Contraste WCAG 2.x dos tokens de cor, nos dois temas. Texto: AA (4,5:1). Cores das faixas
// glicêmicas: elementos gráficos (3:1, critério 1.4.11).
const css = Deno.readTextFileSync(new URL('../app/css/app.css', import.meta.url));

function block(selector) {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `bloco ${selector} não encontrado`);
    const body = css.slice(start, css.indexOf('}', start));
    return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2]]));
}

const dark = block(':root');
const light = { ...dark, ...block('[data-theme="light"]') };

function luminance(hex) {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

for (const [name, t] of [['escuro', dark], ['claro', light]]) {
    Deno.test(`contraste (${name}): textos ≥ 4,5:1 sobre os fundos`, () => {
        for (const fg of ['text', 'text-muted', 'text-faint', 'ok', 'warn', 'bad', 'accent']) {
            for (const bg of ['bg', 'surface', 'surface-2']) {
                assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${fg} sobre ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
            }
        }
        assert.ok(ratio(t['accent-text'], t.accent) >= 4.5, 'texto do botão principal');
    });
    Deno.test(`contraste (${name}): faixas glicêmicas ≥ 3:1 sobre o cartão`, () => {
        for (const k of ['veryLow', 'low', 'target', 'high', 'veryHigh']) {
            assert.ok(ratio(t[`range-${k}`], t.surface) >= 3, `${k}: ${ratio(t[`range-${k}`], t.surface).toFixed(2)}`);
        }
    });
}
