// Leituras dos últimos 30 dias guardadas neste navegador (IndexedDB), para o Tempo real não baixar o
// histórico inteiro a cada vez que a página abre. Com sensor de 1 a 2 min, 30 dias são ~22 mil
// leituras: ~7,5 MB de JSON do Nightscout (16 campos por leitura), contra ~350 KB guardados aqui (só a
// hora e o valor). Ao abrir, busca só das últimas 12 h para cá (o que chegou atrasado também entra) e
// junta com o que estava guardado. Uma vez por dia busca os 30 dias inteiros de novo: uma leitura
// apagada em outro aparelho (ou por outro programa) não deixa rastro no Nightscout, e só assim sai daqui.
//  - Só com a conexão lembrada neste navegador; sem ela (computador compartilhado), nada fica salvo.
//  - Um registro por Nightscout (o endereço); "Esquecer conexão" e conectar sem lembrar apagam todos.
//  - No mesmo banco, a foto da última tela do Tempo real (screenSnapshot.js), apagada junto.
//  - Excluir leituras por este navegador (Careportal ou limpeza) apaga o guardado: o próximo
//    carregamento busca os 30 dias.
// Os bolus e os carboidratos continuam vindo inteiros a cada carregamento: são poucos, e assim uma
// exclusão feita no Nightscout aparece logo.

const DB_NAME = 'glc.history';
const STORE = 'readings';
const SCREEN = 'screen';         // a foto da última tela do Tempo real (screenSnapshot.js)
const DB_VERSION = 2;            // do banco: a 2 acrescentou a foto da tela
const VERSION = 1;               // do formato guardado: outro número, busca tudo de novo
export const REFETCH_MS = 12 * 60 * 60 * 1000;
export const FULL_EVERY_MS = 24 * 60 * 60 * 1000;   // de quanto em quanto tempo busca tudo de novo

// O que buscar: tudo (sem nada guardado, formato antigo, guardado antes do início do período ou a
// última busca inteira tem mais de um dia) ou só das últimas 12 h do guardado para cá
export function planFetch(stored, start, end) {
    const usable = stored && stored.v === VERSION && stored.to > start && stored.to <= end && stored.from <= start + REFETCH_MS
        && stored.times?.length === stored.vals?.length
        && stored.fullAt <= end && stored.fullAt > end - FULL_EVERY_MS;
    if (!usable) return { full: true, from: start };
    return { full: false, from: Math.max(start, stored.to - REFETCH_MS) };
}

// Junta o guardado com o que acabou de chegar: o trecho buscado de novo (a partir de `from`) vem só
// das leituras novas; fora do período (antes de `start`), sai. Devolve { times, vals } em ordem.
export function mergeReadings(stored, fresh, from, start) {
    const times = [], vals = [];
    if (stored) {
        for (let i = 0; i < stored.times.length; i++) {
            const t = stored.times[i];
            if (t >= start && t < from) {
                times.push(t);
                vals.push(stored.vals[i]);
            }
        }
    }
    const extra = fresh.filter(r => r.timeMs >= from).sort((a, b) => a.timeMs - b.timeMs);
    let last = times.length ? times[times.length - 1] : -Infinity;
    for (const r of extra) {
        if (r.timeMs <= last) continue; // repetida (mesma hora)
        times.push(r.timeMs);
        vals.push(r.val);
        last = r.timeMs;
    }
    return { times, vals };
}

// O formato guardado: tipado e compacto. `fullAt`: quando os 30 dias foram buscados inteiros.
export function packHistory({ times, vals }, from, to, fullAt = to) {
    return { v: VERSION, from, to, fullAt, times: Float64Array.from(times), vals: Uint16Array.from(vals) };
}

function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise(resolve => {
        let req;
        try {
            req = indexedDB.open(DB_NAME, DB_VERSION);
        } catch {
            resolve(null);
            return;
        }
        req.onupgradeneeded = () => {
            for (const name of [STORE, SCREEN]) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
        };
        req.onsuccess = () => resolve(req.result);
        // navegação privada ou armazenamento bloqueado: segue sem guardar
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
    });
}

async function run(mode, fn, store = STORE) {
    const db = await openDb();
    if (!db) return null;
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(store, mode);
            const req = fn(tx.objectStore(store));
            tx.oncomplete = () => resolve(req?.result ?? null);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

export async function loadHistory(baseUrl) {
    try {
        return await run('readonly', store => store.get(baseUrl));
    } catch {
        return null;
    }
}

export async function saveHistory(baseUrl, value) {
    try {
        await run('readwrite', store => store.put(value, baseUrl));
    } catch (err) {
        console.warn('[GlicoPage] histórico não guardado:', err?.message || err);
    }
}

// Apaga as leituras guardadas e a foto da tela (de todos os Nightscouts)
export async function forgetHistory() {
    try {
        await run('readwrite', store => store.clear());
        await run('readwrite', store => store.clear(), SCREEN);
    } catch (err) {
        console.warn('[GlicoPage] histórico guardado não apagado:', err?.message || err);
    }
}

export async function loadScreen(baseUrl) {
    try {
        return await run('readonly', store => store.get(baseUrl), SCREEN);
    } catch {
        return null;
    }
}

export async function saveScreen(baseUrl, value) {
    try {
        await run('readwrite', store => store.put(value, baseUrl), SCREEN);
    } catch (err) {
        console.warn('[GlicoPage] foto da tela não guardada:', err?.message || err);
    }
}
