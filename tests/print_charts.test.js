// tests/print_charts.test.js
import assert from 'node:assert/strict';
import { printRulesCss, PAPER_WIDTH_MM } from '../app/js/ui/printCharts.js';

const rule = cssText => ({ cssText });
const media = (mediaText, rules) => ({ media: { mediaText }, cssRules: rules });
const layer = (name, rules) => ({ name, cssRules: rules });

Deno.test('regras de impressão: tira o @media print e mantém as @layer em volta', () => {
    const css = printRulesCss([[
        rule('.a { color: red; }'),
        layer('glc-print', [media('print', [rule('.chart { height: 125px; }'), rule('html { font-size: 12px; }')])]),
        layer('glc-components', [layer('inner', [media('print', [rule('.b { display: none; }')])])]),
        media('screen', [rule('.c { color: blue; }')]),
        media('screen, print', [rule('.d { color: green; }')]),
        media('(max-width: 600px)', [rule('.e { color: pink; }')])
    ]]);
    assert.equal(css, [
        '@layer glc-print {\n.chart { height: 125px; }\nhtml { font-size: 12px; }\n}',
        '@layer glc-components {\n@layer inner {\n.b { display: none; }\n}\n}'
    ].join('\n'));
});

Deno.test('regras de impressão: várias folhas, @media print fora de layer', () => {
    assert.equal(printRulesCss([[media('print', [rule('.x {}')])], [media('only print', [rule('.y {}')])]]), '.x {}\n.y {}');
});

Deno.test('largura do papel bate com o @page de app.css (A4 retrato menos as margens laterais)', () => {
    const css = Deno.readTextFileSync(new URL('../app/css/app.css', import.meta.url));
    const page = css.match(/@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*([\d.]+)mm\s+([\d.]+)mm(?:\s+([\d.]+)mm)?(?:\s+([\d.]+)mm)?\s*;/);
    assert.ok(page, '@page A4 portrait com margens em mm');
    const right = Number(page[2]);
    const left = Number(page[4] ?? page[2]);
    assert.equal(PAPER_WIDTH_MM, 210 - right - left);
});
