import assert from 'node:assert/strict';

// Os ids são a interface entre o HTML e o JavaScript (e os testes e2e): uma mudança no HTML não
// pode perder nenhum. Id novo ou renomeado entra na lista (tests/fixtures/required-ids.txt).
const ROOT = new URL('../', import.meta.url);
const required = Deno.readTextFileSync(new URL('tests/fixtures/required-ids.txt', ROOT)).split('\n');
const groups = {};
let current = null;
for (const line of required) {
    if (line.startsWith('# ')) current = groups[line.slice(2)] = [];
    else if (line.trim()) current.push(line.trim());
}

function idsOf(file) {
    const html = Deno.readTextFileSync(new URL(file, ROOT));
    return [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
}

for (const [group, file] of [['index.html', 'app/index.html'], ['limpeza', 'app/limpeza.html']]) {
    Deno.test(`ids: ${file} mantém todos os ids usados pelo JavaScript`, () => {
        const ids = idsOf(file);
        const missing = groups[group].filter(id => !ids.includes(id));
        assert.deepEqual(missing, []);
    });
    Deno.test(`ids: ${file} sem ids repetidos`, () => {
        const ids = idsOf(file);
        assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    });
}
