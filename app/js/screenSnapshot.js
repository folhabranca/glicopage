// Foto da última tela do Tempo real, guardada neste navegador (historyStore.js, IndexedDB): ao abrir a
// página com a conexão lembrada, ela aparece na hora, marcada como antiga ("Glicose às HH:MM",
// "Atualizando…", anel cinza, sem projeção), e é trocada pelas respostas do Nightscout quando elas
// chegam. Os alarmes não a usam (monitor.js busca por conta própria), e nada nela vale como agora.
//  - São as respostas da última busca do Tempo real (runDiagnosis, em ui/status.js), só com o que a
//    tela usa das leituras; sem as permissões da credencial nem o espaço do banco (o painel de
//    conexão espera a resposta de agora).
//  - Só com a conexão lembrada; desconectar e conectar sem lembrar apagam (forgetHistory).
//  - Mais velha que 12 h, não aparece: seria mais confusão do que ajuda.

export const SCREEN_VERSION = 1;
export const SCREEN_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// Posições das respostas em runDiagnosis (ui/status.js)
export const R = Object.freeze({ status: 0, auth: 1, entries: 2, db: 3, devices: 4, props: 5, profile: 6, treatments: 7, changes: 8, day: 9, cob: 10 });
const SKIP = new Set([R.auth, R.db]);
const ENTRY_LISTS = new Set([R.entries, R.day, R.cob]);

// Só o que a tela usa de cada leitura
const slim = list => (Array.isArray(list) ? list.map(e => ({ date: e?.date, dateString: e?.dateString, sgv: e?.sgv, direction: e?.direction })) : list);

// A foto, ou null se a busca não serve (o Nightscout não respondeu ou não mandou leituras)
export function packScreen(results, at) {
    const ok = i => results?.[i]?.ok === true;
    if (!ok(R.status) || !ok(R.entries) || !Array.isArray(results[R.entries].value) || !results[R.entries].value.length) return null;
    return {
        v: SCREEN_VERSION,
        at,
        results: results.map((r, i) => (SKIP.has(i) || !r?.ok ? { ok: false } : { ok: true, value: ENTRY_LISTS.has(i) ? slim(r.value) : r.value }))
    };
}

// A foto guardada ainda serve para mostrar agora?
export function usableScreen(snap, now) {
    return Boolean(snap && snap.v === SCREEN_VERSION && Array.isArray(snap.results) && snap.results.length === Object.keys(R).length
        && snap.at <= now && now - snap.at <= SCREEN_MAX_AGE_MS);
}
