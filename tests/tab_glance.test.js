// Glicose no título e no ícone da aba
import assert from 'node:assert/strict';
import { glanceOf, glanceTitle, glanceIcon, iconHref, STALE_COLOR, DROP_PATH } from '../app/js/tabGlance.js';

const MIN = 60 * 1000;
const NOW = Date.UTC(2026, 11, 1, 15, 0);
const series = vals => vals.map((val, i) => ({ timeMs: NOW - (vals.length - 1 - i) * 5 * MIN, val }));

Deno.test('aba: leitura recente mostra o número e a seta calculada pela página', () => {
    const g = glanceOf(series([120, 124, 128]), NOW, { staleMinutes: 15 });
    assert.equal(g.state, 'fresh');
    assert.equal(g.value, '128');
    assert.equal(g.arrow, '→');
    assert.equal(glanceTitle(g, 'GlicoPage'), '128 → · GlicoPage');
    // subindo 2,4 por minuto
    assert.equal(glanceOf(series([100, 112, 124]), NOW, { staleMinutes: 15 }).arrow, '↑');
});

Deno.test('aba: sem leituras para calcular, usa a seta do uploader; sem seta, só o número', () => {
    const one = [{ timeMs: NOW - MIN, val: 95 }];
    assert.equal(glanceOf(one, NOW, { staleMinutes: 15, direction: 'FortyFiveDown' }).arrow, '↘');
    const g = glanceOf(one, NOW, { staleMinutes: 15 });
    assert.equal(glanceTitle(g, 'GlicoPage'), '95 · GlicoPage');
});

Deno.test('aba: leitura antiga vira "—" e ícone cinza, nunca o número velho', () => {
    const g = glanceOf(series([120, 124, 128]), NOW + 16 * MIN, { staleMinutes: 15 });
    assert.equal(g.state, 'stale');
    assert.equal(glanceTitle(g, 'GlicoPage'), '— · GlicoPage');
    const svg = glanceIcon(g, '#22c55e');
    assert.ok(svg.includes(STALE_COLOR) && svg.includes('—') && !svg.includes('128'));
});

Deno.test('aba: sem leitura, título de sempre', () => {
    assert.equal(glanceTitle(glanceOf([], NOW, { staleMinutes: 15 }), 'GlicoPage'), 'GlicoPage');
    assert.equal(glanceOf(null, NOW, { staleMinutes: 15 }).state, 'none');
});

Deno.test('aba: mmol/L pelo formato da página; fonte menor com mais caracteres; texto legível na cor', () => {
    const g = glanceOf(series([180, 184, 187]), NOW, { staleMinutes: 15, format: v => (v / 18.0182).toFixed(1).replace('.', ',') });
    assert.equal(g.value, '10,4');
    const svg = glanceIcon(g, '#f59e0b');
    assert.ok(svg.includes('font-size="16.5"') && svg.includes('textLength="25"'), 'fonte alta comprimida na largura do círculo');
    // a gota do logo, não um quadrado; o número no corpo dela
    assert.ok(svg.includes(`d="${DROP_PATH}"`) && !svg.includes('<rect'));
    assert.ok(glanceIcon(glanceOf(series([120, 124, 128]), NOW, { staleMinutes: 15 }), '#22c55e').includes('font-size="19.5"'));
    assert.ok(svg.includes('fill="#111111"'), 'texto escuro no amarelo');
    assert.ok(glanceIcon(glanceOf(series([60, 58, 55]), NOW, { staleMinutes: 15 }), '#dc2626').includes('fill="#ffffff"'), 'texto branco no vermelho');
    assert.ok(iconHref(svg).startsWith('data:image/svg+xml,'));
});
