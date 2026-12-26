// tests/i18n.test.js — tradução e consistência entre os idiomas
import assert from 'node:assert/strict';
import { t, setLocale, registerCatalog, pluralCategory, SOURCE_LOCALE, decimalSeparator, formatDate } from '../app/js/i18n.js';
import { pickLocale } from '../app/js/ui/i18nDom.js';
import en from '../app/js/locales/en.js';
import es from '../app/js/locales/es.js';
import fr from '../app/js/locales/fr.js';
import ptBR from '../app/js/locales/pt-BR.js';

const ROOT = new URL('../', import.meta.url);
const read = path => Deno.readTextFileSync(new URL(path, ROOT));
function files(dir, ext) {
    const out = [];
    for (const entry of Deno.readDirSync(new URL(dir, ROOT))) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory) out.push(...files(path, ext));
        else if (entry.name.endsWith(ext)) out.push(path);
    }
    return out;
}

// ---------- t() ----------

Deno.test('i18n: marcadores, plural e chave desconhecida', () => {
    registerCatalog('xx-test', { 'a.b': 'Sem leitura há {min} min', 'a.c': { one: '{count} aviso', other: '{count} avisos' } });
    registerCatalog('fr', {});
    setLocale('xx-test');
    try {
        assert.equal(t('a.b', { min: 5 }), 'Sem leitura há 5 min');
        assert.equal(t('a.b'), 'Sem leitura há {min} min');
        assert.equal(t('a.c', { count: 1 }), '1 aviso');
        assert.equal(t('a.c', { count: 0 }), '0 avisos');
        assert.equal(t('a.c', { count: 2 }), '2 avisos');
        assert.equal(t('nao.existe'), 'nao.existe');
    } finally {
        setLocale(SOURCE_LOCALE);
    }
    // francês: 0 e 1 são singular; português: só o 1
    assert.equal(pluralCategory(0, 'fr'), 'one');
    assert.equal(pluralCategory(1.5, 'fr'), 'one');
    assert.equal(pluralCategory(2, 'fr'), 'other');
    assert.equal(pluralCategory(0, 'pt-BR'), 'other');
    assert.equal(pluralCategory(1, 'pt-BR'), 'one');
    assert.equal(decimalSeparator(), ',');
});

Deno.test('i18n: inglês com datas por extenso, ponto decimal e plural', () => {
    assert.equal(formatDate({ year: 2026, month: 11, day: 5 }), '05/11/2026');
    assert.equal(formatDate({ year: 2026, month: 11, day: 5 }, true), '05/11');
    registerCatalog('en', en);
    setLocale('en');
    try {
        assert.equal(formatDate({ year: 2026, month: 11, day: 5 }), 'Nov 5, 2026');
        assert.equal(formatDate({ year: 2026, month: 11, day: 5 }, true), 'Nov 5');
        assert.equal(decimalSeparator(), '.');
        assert.equal(t('day.ariaBolus', { count: 1 }), '1 bolus');
        assert.equal(t('day.ariaBolus', { count: 3 }), '3 boluses');
        assert.equal(t('time.ago', { elapsed: '5 min' }), '5 min ago');
        registerCatalog('es', es);
        setLocale('es');
        assert.equal(formatDate({ year: 2026, month: 11, day: 5 }), '05/11/2026');
        assert.equal(decimalSeparator(), ',');
        assert.equal(t('day.ariaBolus', { count: 3 }), '3 bolos');
        registerCatalog('fr', fr);
        setLocale('fr');
        assert.equal(t('annex.days', { count: 0 }), 'Annexe de l’impression\u00a0: 0 jour');
        assert.equal(t('annex.days', { count: 2 }), 'Annexe de l’impression\u00a0: 2 jours');
    } finally {
        setLocale(SOURCE_LOCALE);
    }
});

Deno.test('i18n: idioma do navegador, salvo ou o pt-BR', () => {
    assert.equal(pickLocale(null, ['en-US', 'pt-BR']), 'en');
    assert.equal(pickLocale(null, ['en-GB']), 'en');
    assert.equal(pickLocale(null, ['pt-PT', 'en']), 'pt-PT');
    assert.equal(pickLocale(null, ['pt']), 'pt-BR');
    assert.equal(pickLocale(null, ['de-DE']), 'pt-BR');
    assert.equal(pickLocale(null, ['es-AR', 'en']), 'es');
    assert.equal(pickLocale(null, ['fr-CA']), 'fr');
    assert.equal(pickLocale('en', ['pt-BR']), 'en');
    assert.equal(pickLocale('xx', ['pt-BR']), 'pt-BR');
});

// ---------- catálogos: as mesmas chaves e os mesmos marcadores em todos os idiomas ----------

const placeholders = value => {
    const texts = typeof value === 'object' ? Object.values(value) : [value];
    return [...new Set(texts.flatMap(v => [...v.matchAll(/\{(\w+)\}/g)].map(m => m[1])))].sort().join();
};

Deno.test('i18n: todos os valores do pt-BR são texto ou plural { one, other }', () => {
    for (const [key, value] of Object.entries(ptBR)) {
        if (typeof value === 'string') continue;
        assert.ok(value && typeof value.one === 'string' && typeof value.other === 'string', `${key}: plural precisa de one e other`);
    }
});

// Formatos de data: cada idioma escolhe a ordem e a forma (20/11/2026, Nov 20, 2026), com os
// marcadores da lista; precisa ter o dia, o mês e, na data inteira, o ano
const DATE_FORMATS = new Set(['format.date', 'format.dateShort']);
function checkDateFormat(key, value) {
    const used = placeholders(value).split(',');
    assert.deepEqual(used.filter(p => !['dd', 'mm', 'd', 'yyyy', 'mon'].includes(p)), [], `${key}: marcador desconhecido`);
    assert.ok(used.some(p => p === 'dd' || p === 'd'), `${key}: falta o dia`);
    assert.ok(used.some(p => p === 'mm' || p === 'mon'), `${key}: falta o mês`);
    assert.equal(used.includes('yyyy'), key === 'format.date', `${key}: o ano só na data inteira`);
}

for (const path of files('app/js/locales', '.js').filter(p => !p.endsWith('/pt-BR.js'))) {
    const code = path.split('/').pop().replace('.js', '');
    Deno.test(`i18n: ${code} tem as chaves e os marcadores do pt-BR`, async () => {
        const other = (await import(new URL(path, ROOT).href)).default;
        const extra = Object.keys(other).filter(k => !(k in ptBR));
        assert.deepEqual(extra, [], 'chaves que o pt-BR não tem');
        // o pt-PT traz só o que muda; os outros, tudo
        if (code !== 'pt-PT') assert.deepEqual(Object.keys(ptBR).filter(k => !(k in other)), [], 'chaves faltando');
        for (const [key, value] of Object.entries(other)) {
            assert.equal(typeof value, typeof ptBR[key], `${key}: texto num, plural no outro`);
            if (DATE_FORMATS.has(key)) checkDateFormat(key, value);
            else assert.equal(placeholders(value), placeholders(ptBR[key]), `${key}: marcadores diferentes`);
        }
    });
}

// ---------- HTML: o texto escrito em pt-BR é o do catálogo, e nada visível fica sem chave ----------

const VOID = new Set(['meta', 'link', 'img', 'input', 'br', 'hr', 'source', 'col', 'area', 'base', 'wbr']);
const RAW = new Set(['script', 'style', 'svg']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));
const norm = s => s.replace(/\s+/g, ' ').trim();
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const hasAttr = (tag, name) => new RegExp(`\\s${name}(=|\\s|>|/)`).test(tag);

// Árvore simples: { tag, open (texto da tag), children: [nó | texto] }
function parse(html) {
    const root = { tag: '#root', open: '', children: [] };
    const stack = [root];
    const re = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g;
    let last = 0;
    let m;
    while ((m = re.exec(html))) {
        const top = stack[stack.length - 1];
        if (m.index > last && !RAW.has(top.tag)) top.children.push(html.slice(last, m.index));
        last = re.lastIndex;
        if (m[0].startsWith('<!')) continue;
        const [, closing, name] = m;
        const tag = name.toLowerCase();
        if (RAW.has(top.tag) && !(closing && tag === top.tag)) continue;
        if (closing) {
            while (stack.length > 1 && stack.pop().tag !== tag) { /* fecha até a tag */ }
            continue;
        }
        const node = { tag, open: m[0], children: [] };
        top.children.push(node);
        if (!VOID.has(tag) && !m[0].endsWith('/>')) stack.push(node);
    }
    return root;
}

const textOf = node => norm(unescape(node.children.map(c => (typeof c === 'string' ? c
    : attr(c.open, 'data-i18n-slot') ? `{${attr(c.open, 'data-i18n-slot')}}` : RAW.has(c.tag) ? '' : textOf(c))).join('')));

for (const page of ['app/index.html', 'app/limpeza.html']) {
    const tree = parse(read(page));
    Deno.test(`i18n: ${page} diz o mesmo que o catálogo pt-BR`, () => {
        const wrong = [];
        const walk = node => {
            for (const c of node.children) {
                if (typeof c === 'string') continue;
                const key = attr(c.open, 'data-i18n');
                if (key && textOf(c) !== ptBR[key]) wrong.push(`${key}: HTML "${textOf(c)}" × catálogo "${ptBR[key]}"`);
                for (const pair of (attr(c.open, 'data-i18n-attr') ?? '').split(';').filter(Boolean)) {
                    const [name, k] = pair.split(':');
                    if (unescape(attr(c.open, name) ?? '') !== ptBR[k]) wrong.push(`${k}: atributo ${name} × catálogo`);
                }
                walk(c);
            }
        };
        walk(tree);
        assert.deepEqual(wrong, []);
    });
    Deno.test(`i18n: ${page} sem texto visível fora do catálogo`, () => {
        const loose = [];
        // dados que o JS preenche (unidade, faixa) e a marca não se traduzem
        const exempt = c => attr(c.open, 'data-i18n') || attr(c.open, 'data-i18n-slot') || hasAttr(c.open, 'data-unit')
            || attr(c.open, 'data-range') || attr(c.open, 'data-range-label') || c.tag === 'title';
        const walk = node => {
            for (const c of node.children) {
                if (typeof c === 'string') {
                    if (/[A-Za-zÀ-ÿ]{2,}/.test(c) && norm(c) !== 'GlicoPage') loose.push(norm(c));
                } else if (!exempt(c) && !RAW.has(c.tag)) walk(c);
            }
        };
        walk(tree);
        assert.deepEqual(loose, []);
    });
}

// ---------- chaves: toda chave usada existe, e toda chave do catálogo é usada ----------

// custom/reports/_*.js: modelos para quem escreve um relatório próprio (não são carregados)
const JS = [...files('app/js', '.js'), ...files('custom', '.js')]
    .filter(p => !p.includes('/locales/') && !p.includes('/data/') && !/\/_[^/]*\.js$/.test(p));
const HTML = ['app/index.html', 'app/limpeza.html'];

function usedKeys() {
    const keys = new Set();
    for (const page of HTML) {
        const html = read(page);
        for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) keys.add(m[1]);
        for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) m[1].split(';').forEach(p => keys.add(p.split(':')[1]));
    }
    // t('chave') e as chaves em listas (K('chave')), que o código traduz depois
    for (const path of JS) for (const m of read(path).matchAll(/\b[tK]\(\s*'([a-zA-Z][\w.-]*)'/g)) keys.add(m[1]);
    return keys;
}

Deno.test('i18n: toda chave usada existe no pt-BR, e toda chave do pt-BR é usada', () => {
    const used = usedKeys();
    assert.deepEqual([...used].filter(k => !(k in ptBR)).sort(), [], 'usadas e ausentes do catálogo');
    assert.deepEqual(Object.keys(ptBR).filter(k => !used.has(k)).sort(), [], 'no catálogo e sem uso');
});

// ---------- JS: nenhum texto para a pessoa fora do catálogo ----------



// Texto para a pessoa: tem letra acentuada, ou começa com maiúscula seguida de minúscula, ou tem
// pontuação de frase. Classes CSS, seletores, chaves e códigos não passam nisso.
const HUMAN = /[à-úÀ-Ú]|(^|\s)[A-Z][a-zà-ú]{2,}|[a-zà-ú]{3,}[.,:;!?]( |$)|\b(de|do|da|dos|das|em|no|na|com|sem|para|por|que|um|uma|ao|os|as) [a-z]{3,}/;
// Seletores CSS, consultas de mídia e chaves do navegador: só minúsculas e caracteres de código
const CODE = /^[a-z#.(\[][\w\s#.,:()\[\]="*>+~-]*$/;
// Parecem texto, mas não são para a pessoa: nomes de tecla, prefixos de chave, tipos de evento e
// valores que o Nightscout grava (em inglês, como no Nightscout) e nomes de cabeçalho HTTP
const NOT_TEXT = new Set(['Escape', 'Enter', 'nsr.', 'Notification', 'Band', 'GlicoPage', 'Salgados e pratos prontos', 'TACO (NEPA/Unicamp)', 'IBGE (POF 2008-2009)',
    'Sensor Start', 'Sensor Change', 'Site Change', 'Pump Battery Change', 'BG Check', 'Finger', 'Careportal', 'Default', 'Loop',
    'Note', 'Announcement', 'Question', 'Exercise', 'Insulin Change', 'Profile Switch', 'Temporary Target', 'Temporary Override',
    'Flat', 'FortyFiveUp', 'FortyFiveDown', 'SingleUp', 'SingleDown', 'DoubleUp', 'DoubleDown', 'data:image/svg+xml,',
    'OpenAPS Offline', 'Suspend Pump', 'Resume Pump', 'Temp Basal', 'Combo Bolus', 'Meal Bolus', 'Correction Bolus', 'Trio', 'OpenAPS', 'Glucy',
    'AbortError', 'Authorization', 'Accept', 'Content-Type', 'Bearer', 'http:', 'https:', '&amp;', '&lt;', '&gt;', '&quot;', '&#39;']);
// Tira os ${...} de um template, com chaves aninhadas (${t('x', { a: 1 })})
function stripInterpolations(text) {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '$' && text[i + 1] === '{') {
            let depth = 0;
            for (i += 1; i < text.length; i++) {
                if (text[i] === '{') depth++;
                else if (text[i] === '}' && --depth === 0) break;
            }
            out += ' ';
        } else out += text[i];
    }
    return out;
}

function looseStrings(src) {
    const code = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
        .replace(/console\.\w+\([^\n]*\n/g, '\n')
        .replace(/^import [^\n]*$/gm, '');
    const out = [];
    for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
        const text = stripInterpolations(m[1] ?? m[2]);
        if (HUMAN.test(text) && !NOT_TEXT.has(text.trim()) && !CODE.test(text.trim())) out.push(text.trim().slice(0, 70));
    }
    return out;
}

Deno.test('i18n: nenhum texto para a pessoa fora do catálogo', () => {
    const loose = JS.filter(p => !p.endsWith('/i18n.js')).flatMap(p => looseStrings(read(p)).map(s => `${p}: ${s}`));
    assert.deepEqual(loose, []);
});

// ---------- glossário: o mesmo termo clínico sempre traduzido do mesmo jeito ----------

// [termo no pt-BR, termo aprovado no idioma]: toda chave cujo texto em pt-BR tem o termo precisa
// ter o termo aprovado na tradução. Ao acrescentar um idioma, acrescente a lista dele.
const GLOSSARY = {
    en: [
        [/tempo no alvo(?! estrito)/i, /time in range/i],
        [/alvo estrito/i, /tight range/i],
        [/insulina ativa/i, /insulin on board/i],
        [/carboidratos ativos/i, /carbs on board/i],
        [/glicemia de dedo|glicemia capilar|glicemias de dedo/i, /fingerstick BG/i],
        [/glicosímetro/i, /meter/i],
        [/hipoglicemia/i, /hypoglycemia/i],
        [/hiperglicemia/i, /hyperglycemia/i],
        [/basa(?:l|is) tempor[áa]ria/i, /temp basal/i],
        [/basal programada/i, /scheduled basal/i],
        [/basal entregue/i, /delivered basal/i],
        [/\bUGP\b/, /\bFPU\b/],
        [/faixa-alvo/i, /target range/i],
        [/\bDiário\b/, /\bDaily\b/i],
        [/Tempo real/, /\bLive\b/],
        [/madrugada/i, /overnight/i],
        [/variabilidade/i, /variability/i],
        [/desvio padrão/i, /standard deviation/i],
        [/mediana/i, /median/i],
        [/sensibilidade/i, /sensitivity/i],
        [/relação de carboidratos/i, /carb ratio/i],
        [/microbolus/i, /microbolus/i],
        [/perfil de metas/i, /target profile/i],
        [/troca de sensor/i, /sensor change/i]
    ],
    es: [
        [/tempo no alvo(?! estrito)/i, /tiempo en rango/i],
        [/alvo estrito/i, /rango estrecho/i],
        [/insulina ativa/i, /insulina activa/i],
        [/carboidratos ativos/i, /carbohidratos activos/i],
        [/carboidrat/i, /carbohidrat|\bHC\b/i],
        [/glicemia de dedo|glicemia capilar|glicemias de dedo|ponta de dedo/i, /glucemias? capilar(es)?|medici[óo]n(es)? capilar(es)?/i],
        [/glicosímetro/i, /glucómetro/i],
        [/hipoglicemia/i, /hipoglucemia/i],
        [/hiperglicemia/i, /hiperglucemia/i],
        [/basa(?:l|is) tempor[áa]ria/i, /basal(?:es)? temporal(?:es)?/i],
        [/basal entregue/i, /basal administrada/i],
        [/\bUGP\b/, /\bUGP\b/],
        [/faixa-alvo/i, /rango objetivo/i],
        [/\bDiário\b/, /\bDiario\b/],
        [/Tempo real/, /Tiempo real/i],
        [/madrugada/i, /madrugada/i],
        [/variabilidade/i, /variabilidad/i],
        [/desvio padrão/i, /desviación estándar/i],
        [/sensibilidade/i, /sensibilidad/i],
        [/relação de carboidratos/i, /ratio de carbohidratos/i],
        [/microbolus/i, /microbolo/i],
        [/perfil de metas/i, /perfil de objetivos/i],
        [/troca de sensor/i, /cambio de sensor/i],
        [/glicose/i, /glucosa|glucemia/i]
    ],
    fr: [
        [/tempo no alvo(?! estrito)/i, /temps dans la cible/i],
        [/alvo estrito/i, /cible étroite/i],
        [/insulina ativa/i, /insuline active/i],
        [/carboidratos ativos/i, /glucides actifs/i],
        [/carboidrat|\bcarb(o)?\./i, /glucides?|\bgluc\./i],
        [/glicemia de dedo|glicemia capilar|glicemias de dedo|ponta de dedo/i, /capillaire/i],
        [/glicosímetro/i, /lecteur/i],
        [/hipoglicemia/i, /hypoglycémie/i],
        [/hiperglicemia/i, /hyperglycémie/i],
        [/basa(?:l|is) tempor[áa]ria/i, /basales? temporaires?/i],
        [/basal programada/i, /basale programmée/i],
        [/basal entregue/i, /basale délivrée/i],
        [/\bUGP\b/, /\bUGP\b/],
        [/faixa-alvo/i, /plage cible/i],
        [/\bDiário\b/, /\bJournal\b/],
        [/Tempo real/, /Temps réel/i],
        [/madrugada/i, /nuit/i],
        [/variabilidade/i, /variabilité/i],
        [/desvio padrão/i, /écart type/i],
        [/mediana/i, /médiane/i],
        [/sensibilidade/i, /sensibilité/i],
        [/relação de carboidratos/i, /ratio insuline\/glucides/i],
        [/microbolus/i, /microbolus/i],
        [/perfil de metas/i, /profil d’objectifs/i],
        [/troca de sensor/i, /changement de capteur/i],
        [/\b(?:o|do|seu|pelo) loop\b/i, /boucle/i]
    ],
    // pt-PT: o termo do Brasil não pode sobrar (uma chave que ficou de fora herdaria o do pt-BR)
    'pt-PT': [
        [/carboidrat|\bcarb(o)?\./i, /hidratos? de carbono|\bHC\b/i],
        [/\bregistr/i, /\bregist(?!r)/i],
        [/\bcelular/i, /telemóve/i],
        [/\btela\b/i, /ecrã/i],
        [/\bequipe\b/i, /\bequipa\b/i],
        [/\barquivo\b/i, /ficheiro/i],
        [/banco de dados/i, /base de dados/i],
        [/glicosímetro/i, /glucómetro/i],
        [/\bconect|\bconexão/i, /\blig/i],
        [/\bsalv[aoe]/i, /guard/i],
        [/\bbaix(?:ar|ado|ada|ados|adas|ando|ou)\b/i, /descarreg/i],
        [/\bexclu/i, /elimin/i],
        [/\bdedo\b/i, /capila/i],
        [/\bapp\b/i, /aplicação/i],
        [/\baba\b/i, /separador/i],
        [/gestação/i, /gravidez/i],
        [/\bvocê\b/i, /^(?![\s\S]*\bvocê\b)/i],
        [/(?<!\{)\bstatus\b/i, /estado/i]
    ]
};

const texts = value => (typeof value === 'object' ? Object.values(value) : [value]);
for (const [code, terms] of Object.entries(GLOSSARY)) {
    Deno.test(`i18n: ${code} usa os termos do glossário`, async () => {
        const other = (await import(new URL(`app/js/locales/${code}.js`, ROOT).href)).default;
        const misses = [];
        for (const [key, source] of Object.entries(ptBR)) {
            // pt-PT: chave ausente vem do pt-BR, e o termo do Brasil apareceria na tela
            if (!(key in other) && code !== 'pt-PT') continue;
            const value = other[key] ?? source;
            for (const [pt, approved] of terms) {
                if (texts(source).some(v => pt.test(v)) && !texts(value).some(v => approved.test(v))) misses.push(`${key}: ${pt} → ${approved}`);
            }
        }
        assert.deepEqual(misses, []);
    });
}

// ---------- francês: tipografia ----------

Deno.test('i18n: fr com apóstrofo tipográfico e espaço inseparável antes de : ; ? ! %', async () => {
    const fr = (await import(new URL('app/js/locales/fr.js', ROOT).href)).default;
    const bad = [];
    for (const [key, value] of Object.entries(fr)) {
        for (const v of texts(value)) {
            if (v.includes("'")) bad.push(`${key}: apóstrofo reto`);
            if (/ [:;?!%]/.test(v)) bad.push(`${key}: espaço comum antes de pontuação`);
            if (/[^\s\u00a0\u202f{(\d/<>≥≤±–-][;?!]/.test(v.replace(/https?:\S+/g, ''))) bad.push(`${key}: pontuação sem espaço antes`);
        }
    }
    assert.deepEqual(bad, []);
});

