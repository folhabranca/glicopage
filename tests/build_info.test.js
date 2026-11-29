import assert from 'node:assert/strict';
import { buildLabel } from '../app/js/ui/buildInfo.js';

Deno.test('buildLabel: data e hora do build no formato do Brasil; sem data válida, nada', () => {
    assert.match(buildLabel('2026-11-16T21:21:41Z'), /^Versão de \d\d\/\d\d\/\d{4} \d\d:\d\d$/);
    assert.match(buildLabel('2026-11-16T21:21:41Z'), /(16|17)\/11\/2026/); // o dia depende do fuso de quem abre
    assert.equal(buildLabel(''), '');
    assert.equal(buildLabel(undefined), '');
    assert.equal(buildLabel('ontem'), '');
});

Deno.test('buildLabel: com o número da versão (arquivo VERSION), ele vem antes da data', () => {
    assert.match(buildLabel('2026-11-28T10:00:00Z', '0.001'), /^Versão 0\.001 · \d\d\/\d\d\/\d{4} \d\d:\d\d$/);
    assert.equal(buildLabel('', '0.001'), '', 'sem data (direto de app/): nada');
});

Deno.test('VERSION: só números separados por ponto', () => {
    const version = Deno.readTextFileSync(new URL('../VERSION', import.meta.url)).trim();
    assert.match(version, /^\d+(\.\d+)*$/);
});

Deno.test('build novo: só quando o publicado é outro e há data nos dois', async () => {
    const { isNewBuild } = await import('../app/js/ui/update.js');
    assert.equal(isNewBuild('2026-11-16T21:21:41Z', '2026-11-27T10:00:00Z'), true);
    assert.equal(isNewBuild('2026-11-16T21:21:41Z', '2026-11-16T21:21:41Z'), false);
    assert.equal(isNewBuild('', '2026-11-27T10:00:00Z'), false, 'sem build (direto de app/): não compara');
    assert.equal(isNewBuild('2026-11-16T21:21:41Z', ''), false);
    assert.equal(isNewBuild('2026-11-16T21:21:41Z', undefined), false);
});
