// Padrão do dia para a estimativa pelo hábito do Tempo real (forecast.js, habitForecast): as
// leituras dos últimos 14 dias, buscadas uma vez em segundo plano e refeitas a cada 6 h. Até
// chegarem, a estimativa usa a mediana das leituras do dia. Fica só na memória da página.
// Com as mesmas leituras, quanto a estimativa acertou nesses dias (habitSkill): o erro médio e a faixa.
// Os bolus e os carboidratos desses dias (só eles, duas consultas pequenas) dizem quais instantes
// estavam sem nada agindo, para a faixa usar os parecidos com agora (situationSkill).
import { fetchEntries } from '../entries.js';
import { normalizeEntries } from '../stats.js';
import { timeOf, isoParam, isSmb } from '../treatment.js';
import { dailyPattern, habitSkill, HABIT_DAYS } from '../forecast.js';
import { onReset } from '../state.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const MAX_AGE = 6 * 60 * MIN;

let cache = null;   // { client, clock, at, pattern, skill }
let loading = null; // client da busca em andamento

// O padrão já calculado (ou null); começa a busca quando falta ou passou de 6 h, e chama `onReady`
// quando ela termina com um padrão novo
export function livePattern(client, clock, onReady) {
    if (!client) return null;
    const fresh = cache && cache.client === client && cache.clock === clock;
    if ((!fresh || Date.now() - cache.at > MAX_AGE) && loading !== client) load(client, clock, onReady);
    return fresh ? cache.pattern : null;
}

// Horários dos bolus (sem os microbolus do loop) e dos carboidratos do período; null se a busca falha
async function doseEvents(client, start, end) {
    const range = `find[created_at][$gte]=${isoParam(start - 3 * 60 * MIN)}&find[created_at][$lte]=${isoParam(end)}&count=2000`;
    try {
        const [bolus, carbs] = await Promise.all([
            client.getJson(`/api/v1/treatments.json?find[insulin][$gt]=0&${range}`),
            client.getJson(`/api/v1/treatments.json?find[carbs][$gt]=0&${range}`)
        ]);
        if (!Array.isArray(bolus) || !Array.isArray(carbs)) return null;
        return [...bolus.filter(t => !isSmb(t)), ...carbs].map(timeOf).filter(isFinite);
    } catch {
        return null;
    }
}

// Quanto a estimativa pelo hábito acertou nos últimos 14 dias (ou null): só depois de livePattern carregar
export function liveSkill(client, clock) {
    return cache && cache.client === client && cache.clock === clock ? cache.skill ?? null : null;
}

async function load(client, clock, onReady) {
    loading = client;
    // fim arredondado a 30 min: o endereço não muda a cada leitura (api.js guarda as respostas)
    const end = Math.floor((Date.now() - 10 * MIN) / (30 * MIN)) * 30 * MIN;
    const start = end - HABIT_DAYS * DAY;
    try {
        const result = await fetchEntries(
            (s, e, count) => client.getJson(`/api/v1/entries/sgv.json?count=${count}&find[date][$gte]=${s}&find[date][$lte]=${e}`),
            start, end, { sliceMs: 2 * DAY, count: 2000, concurrency: 2 });
        if (loading !== client) return;
        const readings = normalizeEntries(result.entries, clock);
        const events = await doseEvents(client, start, end);
        if (loading !== client) return;
        cache = { client, clock, at: Date.now(), pattern: dailyPattern(readings, { clock }), skill: habitSkill(readings, { clock, events }) };
        onReady?.();
    } catch (err) {
        // sem o padrão, a estimativa continua pela mediana do dia; tenta de novo em 6 h
        if (loading === client) cache = { client, clock, at: Date.now(), pattern: cache?.client === client ? cache.pattern : null, skill: cache?.client === client ? cache.skill : null };
        console.warn('[GlicoPage] padrão do dia indisponível:', err?.message || err);
    } finally {
        if (loading === client) loading = null;
    }
}

onReset(() => {
    cache = null;
    loading = null;
});
