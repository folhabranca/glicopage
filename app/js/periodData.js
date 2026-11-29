// Busca de um período no Nightscout, comum ao Relatório e ao Diário: leituras do sensor (em pedaços,
// entries.js), tratamentos e perfis, em paralelo, com uma barra de progresso só (leituras pesam 3,
// tratamentos 1). Tratamentos e perfis que falham não impedem as leituras: voltam null.
import { LIMITS } from './config.js';
import { fetchEntries, combineProgress } from './entries.js';
import { fetchTreatments } from './sensorContext.js';

// `treatmentsFrom`: início dos tratamentos (o Diário pega 24 h antes, pela insulina que vem do dia
// anterior). `afterTreatments(treatments)`: busca extra que depende dos tratamentos e corre junto
// com as leituras (ex.: o contexto do sensor do relatório); o resultado volta em `extra`.
export async function fetchPeriodData(client, { start, end, treatmentsFrom = start, signal, onProgress, afterTreatments }) {
    const progress = combineProgress({ entries: 3, treatments: 1 }, f => onProgress?.(f));
    const options = { signal, concurrency: LIMITS.requestConcurrency };
    const treatmentsPromise = fetchTreatments(client, treatmentsFrom, end, { ...options, onProgress: progress.treatments })
        .catch(err => {
            if (err?.aborted) throw err;
            progress.treatments(1);
            return null;
        });
    const profilesPromise = client.getJson('/api/v1/profile.json', { signal }).catch(() => null);
    // Se as leituras falharem (ou forem canceladas) antes, a falha dos tratamentos não fica solta
    treatmentsPromise.catch(() => {});
    const extraPromise = afterTreatments ? treatmentsPromise.then(afterTreatments).catch(() => null) : Promise.resolve(null);
    const entries = await fetchEntries(
        (s, e, count, sig) => client.getJson(`/api/v1/entries/sgv.json?find[date][$gte]=${s}&find[date][$lte]=${e}&count=${count}`, { signal: sig }),
        start, end, { ...options, onProgress: progress.entries }
    );
    const [treatments, profiles, extra] = await Promise.all([treatmentsPromise, profilesPromise, extraPromise]);
    return { entries, treatments, profiles, extra };
}
