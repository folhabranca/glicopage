import assert from 'node:assert/strict';

// Convenções do código servido: CSS próprio (sem classes utilitárias do Tailwind) e chaves do
// navegador sempre com o prefixo do app, "glc." (localStorage e sessionStorage)
const ROOT = new URL('../', import.meta.url);

function files(dir, exts) {
    const out = [];
    for (const entry of Deno.readDirSync(new URL(dir, ROOT))) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory) out.push(...files(path, exts));
        else if (exts.some(ext => entry.name.endsWith(ext))) out.push(path);
    }
    return out;
}

const SOURCES = [...files('app', ['.html', '.js', '.css', '.webmanifest']), ...files('custom', ['.js', '.css'])]
    .filter(path => !path.startsWith('app/vendor/'));
const read = path => Deno.readTextFileSync(new URL(path, ROOT));

const UTILITY_CLASSES = /\b(?:bg|text|border)-(?:slate|indigo|violet|emerald|teal|amber|red|purple)-\d|rounded-(?:lg|xl|2xl)\b|grid-cols-\d|text-\[\d+px\]|shadow-\[/;

Deno.test('convenções: CSS próprio, sem classes utilitárias do Tailwind', () => {
    assert.deepEqual(SOURCES.filter(path => UTILITY_CLASSES.test(read(path))), []);
});

Deno.test('convenções: chaves do navegador com o prefixo glc.', () => {
    const bad = [];
    for (const path of SOURCES.filter(p => p.endsWith('.js') || p.endsWith('.html'))) {
        for (const m of read(path).matchAll(/\b(?:local|session)(?:Storage)?\.(?:get|set|getJson|setJson|remove|getItem|setItem|removeItem)\(\s*['"`]([^'"`]+)['"`]/g)) {
            if (!m[1].startsWith('glc.')) bad.push(`${path}: ${m[1]}`);
        }
    }
    assert.deepEqual(bad, []);
});
