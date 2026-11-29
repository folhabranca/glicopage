import { t } from './i18n.js';
// Busca de leituras de um período longo, em pedaços (puro: testado em tests/entries.test.js).
//
// - Pedaços de 7 dias: 90 dias = 13 requisições (antes eram 90, uma por dia).
// - Resposta "cheia" (== count) significa que o Nightscout cortou registros: o pedaço é
//   dividido ao meio até caber. Sem isso, um Libre de 1 min enviado por dois uploaders
//   (2880 registros/dia) perdia o começo de cada dia em silêncio.
// - Falhas temporárias (rede, timeout, 5xx) são repetidas; se persistirem, o resto do
//   período é usado e os intervalos que faltaram são devolvidos em `failed`.
// - Erro de credencial (401/403) ou cancelamento interrompem tudo.

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const DEFAULTS = Object.freeze({
    sliceMs: 7 * DAY,
    count: 5000,
    minSplitMs: 30 * MIN,
    retries: 2,
    retryDelayMs: 600,
    concurrency: 3
});

function isFatal(err, signal) {
    return signal?.aborted || err?.aborted || err?.status === 401 || err?.status === 403;
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error(t('api.canceled')), { aborted: true })); }, { once: true });
});

// Várias buscas ao mesmo tempo, uma barra só: `weights` { nome: peso } → { nome: f(fração 0–1) };
// `onChange` recebe a média ponderada sempre que uma parte avança
export function combineProgress(weights, onChange) {
    const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
    const now = Object.fromEntries(Object.keys(weights).map(k => [k, 0]));
    return Object.fromEntries(Object.keys(weights).map(k => [k, fraction => {
        now[k] = Math.max(now[k], Math.min(1, fraction));
        onChange(Object.keys(weights).reduce((sum, n) => sum + now[n] * weights[n], 0) / total);
    }]));
}

// getChunk(start, end, count, signal) → Promise<Array> com as entradas de [start, end].
// `options.onProgress(fração)`: chamado a cada trecho baixado (ou dado como perdido)
export async function fetchEntries(getChunk, start, end, options = {}) {
    const o = { ...DEFAULTS, ...options };
    const failed = [];
    const truncated = [];
    let requests = 0;
    // Progresso: a fração do período já baixada (um pedaço dividido conta quando as metades chegam)
    const totalMs = Math.max(1, end - start + 1);
    let doneMs = 0;
    const done = (s, e) => {
        doneMs += e - s + 1;
        o.onProgress?.(Math.min(1, doneMs / totalMs));
    };

    async function fetchRange(s, e) {
        let data = null;
        for (let attempt = 0; attempt <= o.retries; attempt++) {
            if (o.signal?.aborted) throw Object.assign(new Error(t('api.canceled')), { aborted: true });
            try {
                requests++;
                data = await getChunk(s, e, o.count, o.signal);
                break;
            } catch (err) {
                if (isFatal(err, o.signal)) throw err;
                if (attempt === o.retries) {
                    failed.push({ start: s, end: e, error: err?.message || String(err) });
                    done(s, e);
                    return [];
                }
                await sleep(o.retryDelayMs * 2 ** attempt, o.signal);
            }
        }
        const list = Array.isArray(data) ? data : [];
        if (list.length >= o.count) {
            if (e - s > o.minSplitMs) {
                const mid = s + Math.floor((e - s) / 2);
                const left = await fetchRange(s, mid);
                const right = await fetchRange(mid + 1, e);
                return left.concat(right);
            }
            truncated.push({ start: s, end: e });
        }
        done(s, e);
        return list;
    }

    const chunks = [];
    for (let s = start; s <= end; s += o.sliceMs) chunks.push([s, Math.min(s + o.sliceMs - 1, end)]);

    // Até o.concurrency buscas ao mesmo tempo: cada uma tira o próximo pedaço do mesmo iterador, e o
    // resultado fica na posição do pedaço (a ordem das leituras não depende de qual terminou antes)
    const results = [];
    const pending = chunks.entries();
    const drain = async () => {
        for (const [i, [s, e]] of pending) results[i] = await fetchRange(s, e);
    };
    await Promise.all(Array.from({ length: Math.min(o.concurrency, chunks.length) }, drain));

    return { entries: results.flat(), failed, truncated, requests };
}
