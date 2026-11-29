// Dados de apoio à análise de qualidade do sensor, lidos do Nightscout:
//  - trocas de sensor: tratamentos "Sensor Change" / "Sensor Start" (Careportal, xDrip, AAPS...);
//  - glicosímetro: tratamentos com glicose de ponta de dedo ("BG Check" ou glucoseType "Finger")
//    e entradas "mbg" enviadas por uploaders.
// Falhas aqui não impedem o relatório: a seção apenas fica sem esses dados.
import { mmolToMgdl } from './units.js';
import { fetchEntries } from './entries.js';
import { timeOf, isoParam } from './treatment.js';

const DAY = 24 * 60 * 60 * 1000;
const SENSOR_EVENTS = new Set(['Sensor Change', 'Sensor Start']);

const treatmentTime = timeOf;

// Converte os tratamentos/entradas brutos (puro: testado em tests/sensor_quality.test.js)
export function parseSensorContext(treatments, mbgEntries, startMs, endMs) {
    const sensorStarts = [];
    const meters = [];
    for (const t of Array.isArray(treatments) ? treatments : []) {
        const time = treatmentTime(t);
        if (!isFinite(time)) continue;
        if (SENSOR_EVENTS.has(t.eventType)) sensorStarts.push(time);
        const g = parseFloat(t.glucose);
        const isFinger = t.glucoseType === 'Finger' || t.eventType === 'BG Check';
        if (isFinger && g > 0 && time >= startMs && time <= endMs) {
            meters.push({ timeMs: time, val: /mmol/i.test(t.units || '') ? Math.round(mmolToMgdl(g)) : Math.round(g), source: 'Careportal' });
        }
    }
    for (const e of Array.isArray(mbgEntries) ? mbgEntries : []) {
        const v = Number(e.mbg);
        const time = Number(e.date);
        if (v > 0 && time >= startMs && time <= endMs) meters.push({ timeMs: time, val: Math.round(v), source: 'uploader' });
    }
    // a mesma medição pode chegar pelos dois caminhos: remove duplicatas (±2 min, mesmo valor)
    meters.sort((a, b) => a.timeMs - b.timeMs);
    const unique = meters.filter((m, i) => !meters.slice(0, i).some(o => Math.abs(o.timeMs - m.timeMs) < 2 * 60 * 1000 && o.val === m.val));
    return { sensorStarts: [...new Set(sensorStarts)].sort((a, b) => a - b), meters: unique };
}

// Tratamentos do período em pedaços de 7 dias (como as leituras): com loop são ~300 por dia
// (basais temporárias, SMB), e uma consulta única com count fixo cortaria em silêncio.
// Começa 24 h antes do início: uma basal temporária ou troca de perfil já ativa à meia-noite
// do primeiro dia entra no cálculo da insulina (insulin.js).
export async function fetchTreatments(client, startMs, endMs, { signal, count = 5000, concurrency, onProgress } = {}) {
    const getChunk = (s, e, n, sig) => client.getJson(
        `/api/v1/treatments.json?find[created_at][$gte]=${isoParam(s)}&find[created_at][$lte]=${isoParam(e)}&count=${n}`,
        { signal: sig });
    const r = await fetchEntries(getChunk, startMs - DAY, endMs, { signal, count, onProgress, ...(concurrency ? { concurrency } : {}) });
    return { treatments: r.entries, failed: r.failed, truncated: r.truncated };
}

// `periodTreatments`: tratamentos do período já baixados por fetchTreatments (null = falhou).
// Antes do período só interessam as trocas de sensor: duas consultas pequenas e filtradas.
export async function fetchSensorContext(client, startMs, endMs, signal, periodTreatments) {
    // trocas até 15 dias antes do período (o sensor em uso no início pode ter sido colocado antes)
    const from = isoParam(startMs - 15 * DAY);
    const to = isoParam(startMs);
    const before = type => client.getJson(`/api/v1/treatments.json?find[eventType]=${encodeURIComponent(type)}&find[created_at][$gte]=${from}&find[created_at][$lt]=${to}&count=100`, { signal }).catch(() => []);
    const [changes, starts, mbg] = await Promise.all([
        before('Sensor Change'),
        before('Sensor Start'),
        client.getJson(`/api/v1/entries/mbg.json?find[date][$gte]=${startMs}&find[date][$lte]=${endMs}&count=2000`, { signal }).catch(() => null)
    ]);
    const all = [...(Array.isArray(changes) ? changes : []), ...(Array.isArray(starts) ? starts : []), ...(periodTreatments || [])];
    return { ...parseSensorContext(all, mbg, startMs, endMs), available: periodTreatments !== null && periodTreatments !== undefined };
}
