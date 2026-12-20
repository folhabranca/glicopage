// Histórico das estimativas do Tempo real sem o loop: as leituras e os bolus e carboidratos dos
// últimos 30 dias (as curvas parecidas usam só os bolus; o hábito, os dois), buscados em segundo plano
// e refeitos a cada 6 h. Com a conexão lembrada, as leituras ficam guardadas neste navegador
// (historyStore.js) e cada carregamento busca só das últimas 12 h para cá (uma vez por dia, os 30 dias
// inteiros); os bolus vêm inteiros.
//  - curvas parecidas (forecast.js, analogForecast): os momentos desses 30 dias e o que a glicose fez
//    depois deles (analogLibrary);
//  - pelo hábito (habitForecast), enquanto não há histórico para as curvas parecidas: o padrão do dia
//    dos últimos 14 dias; até ele chegar, a mediana das leituras do dia. Com as mesmas leituras, quanto
//    ela acertou nesses dias (habitSkill), e os bolus e carboidratos dizem quais instantes estavam sem
//    nada agindo, para a faixa usar os parecidos com agora (situationSkill).
import { fetchEntries } from '../entries.js';
import { normalizeEntries } from '../stats.js';
import { timeOf, isoParam, isSmb } from '../treatment.js';
import { dailyPattern, habitSkill, HABIT_DAYS, analogDoses, analogLibrary, ANALOG_DAYS } from '../forecast.js';
import { onReset } from '../state.js';
import { onDataChanged } from '../changes.js';
import { local } from '../dom.js';
import { planFetch, mergeReadings, packHistory, loadHistory, saveHistory } from '../historyStore.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const MAX_AGE = 6 * 60 * MIN;

let cache = null;   // { client, clock, at, pattern, skill, library }
let loading = null; // client da busca em andamento

// O padrão já calculado (ou null); começa a busca quando falta ou passou de 6 h, e chama `onReady`
// quando ela termina com um padrão novo
export function livePattern(client, clock, onReady) {
    if (!client) return null;
    const fresh = cache && cache.client === client && cache.clock === clock;
    if ((!fresh || Date.now() - cache.at > MAX_AGE) && loading !== client) load(client, clock, onReady);
    return fresh ? cache.pattern : null;
}

// Bolus e carboidratos do período (o cliente já separa a insulina de ação longa); null se a busca falha
async function doseRecords(client, start, end) {
    const range = `find[created_at][$gte]=${isoParam(start - 4 * 60 * MIN)}&find[created_at][$lte]=${isoParam(end)}&count=5000`;
    try {
        const [bolus, carbs] = await Promise.all([
            client.getJson(`/api/v1/treatments.json?find[insulin][$gt]=0&${range}`),
            client.getJson(`/api/v1/treatments.json?find[carbs][$gt]=0&${range}`)
        ]);
        if (!Array.isArray(bolus) || !Array.isArray(carbs)) return null;
        // um registro com insulina e carboidrato vem nas duas listas
        const seen = new Set();
        return [...bolus.filter(t => !isSmb(t)), ...carbs].filter(t => {
            const key = t._id ?? `${timeOf(t)}|${t.insulin}|${t.carbs}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    } catch {
        return null;
    }
}

// As curvas parecidas (analogLibrary) já montadas, ou null: só depois de livePattern carregar
export function liveLibrary(client, clock) {
    return cache && cache.client === client && cache.clock === clock ? cache.library ?? null : null;
}

// Quanto a estimativa pelo hábito acertou nos últimos 14 dias (ou null): só depois de livePattern carregar
export function liveSkill(client, clock) {
    return cache && cache.client === client && cache.clock === clock ? cache.skill ?? null : null;
}

async function load(client, clock, onReady) {
    loading = client;
    // fim arredondado a 30 min: o endereço não muda a cada leitura (api.js guarda as respostas)
    const end = Math.floor((Date.now() - 10 * MIN) / (30 * MIN)) * 30 * MIN;
    const start = end - ANALOG_DAYS * DAY;
    try {
        // conexão lembrada: o que já está guardado, e a busca só do que falta
        const persist = local.get('glc.url') === client.baseUrl;
        const stored = persist ? await loadHistory(client.baseUrl) : null;
        const plan = planFetch(stored, start, end);
        const result = await fetchEntries(
            (s, e, count) => client.getJson(`/api/v1/entries/sgv.json?count=${count}&find[date][$gte]=${s}&find[date][$lte]=${e}`),
            plan.from, end, { sliceMs: 2 * DAY, count: 2000, concurrency: 2 });
        if (loading !== client) return;
        const fresh = normalizeEntries(result.entries, clock);
        const merged = mergeReadings(plan.full ? null : stored, fresh, plan.from, start);
        const readings = plan.full ? fresh : normalizeEntries(merged.times.map((date, i) => ({ date, sgv: merged.vals[i] })), clock);
        // com algum pedaço faltando, não guarda: o próximo carregamento tenta de novo
        if (persist && !result.failed?.length && !result.truncated?.length) saveHistory(client.baseUrl, packHistory(merged, start, end, plan.full ? end : stored.fullAt));
        const records = await doseRecords(client, start, end);
        if (loading !== client) return;
        // o hábito usa só os últimos 14 dias
        const habitFrom = end - HABIT_DAYS * DAY;
        const recent = readings.filter(r => r.timeMs >= habitFrom);
        const events = records ? records.map(timeOf).filter(ms => isFinite(ms) && ms >= habitFrom - 3 * 60 * MIN) : null;
        const library = records ? analogLibrary(readings, analogDoses(records), { clock }) : null;
        cache = { client, clock, at: Date.now(), pattern: dailyPattern(recent, { clock }), skill: habitSkill(recent, { clock, events }), library };
        onReady?.();
    } catch (err) {
        // sem o histórico, fica o que havia (ou a mediana do dia); tenta de novo em 6 h
        if (loading === client) cache = { client, clock, at: Date.now(), pattern: cache?.client === client ? cache.pattern : null, skill: cache?.client === client ? cache.skill : null, library: cache?.client === client ? cache.library : null };
        console.warn('[GlicoPage] padrão do dia indisponível:', err?.message || err);
    } finally {
        if (loading === client) loading = null;
    }
}

onReset(() => {
    cache = null;
    loading = null;
});

// Leituras gravadas ou apagadas (Careportal, limpeza, outra aba): o histórico guardado já foi
// descartado; a próxima estimativa busca os 30 dias de novo
onDataChanged(({ entries }) => {
    if (entries && cache) cache.at = 0;
});
