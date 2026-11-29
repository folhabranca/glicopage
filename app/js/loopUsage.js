// Uso do loop no período, como o tempo em modo automático do CareLink: quanto do tempo o loop
// mandou status ao Nightscout, as paradas, e o que ele registrou (loop desligado, bomba suspensa,
// basais temporárias, microbolus). Só faz sentido com loop: quem chama confere detectLoop antes.
import { LIMITS } from './config.js';
import { dayMarks } from './daily.js';
import { detectLoop } from './insulin.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
// Mesmo limite do aviso de loop parado (Tempo real): sem status por mais que isso, o loop parou
export const LOOP_STOP_MS = 20 * MIN;
// status do loop (AAPS: "openaps://<celular>"; Loop: "loop://<iPhone>"; Trio/iAPS pelo nome), não o do
// celular com o app do sensor (xDrip, Juggluco), que também manda devicestatus com a bateria
const LOOP_DEVICE = /^(?:openaps|loop):\/\/|\b(?:trio|iaps|freeaps|androidaps|aaps)\b/i;

export const isLoopStatus = doc => typeof doc?.device === 'string' && LOOP_DEVICE.test(doc.device);

const timeOf = doc => {
    const ms = Number.isFinite(doc?.date) ? doc.date : Date.parse(doc?.created_at);
    return Number.isFinite(ms) ? ms : NaN;
};

// Horários dos status do loop no período, pela API v3 só com os campos de data e aparelho (o
// devicestatus completo do AAPS tem as previsões: dezenas de MB em 90 dias). Um pedido por dia, em
// paralelo; um dia com mais de 1000 status continua de onde parou. Falha (Nightscout antigo, API
// secret, que a v3 não aceita) → null: o cartão fica sem o tempo com o loop ativo.
export async function fetchLoopStatus(client, start, end, { signal, limit = 1000 } = {}) {
    const days = [];
    for (let s = start; s < end; s += DAY) days.push([s, Math.min(end, s + DAY)]);
    const iso = ms => new Date(ms).toISOString();
    const one = async ([s, e]) => {
        const out = [];
        let from = `?created_at$gte=${iso(s)}`;
        for (;;) {
            const res = await client.getJson(`/api/v3/devicestatus${from}&created_at$lt=${iso(e)}&fields=created_at,date,device&sort=created_at&limit=${limit}`, { signal });
            const docs = Array.isArray(res) ? res : res?.result;
            if (!Array.isArray(docs)) throw new Error('devicestatus v3');
            out.push(...docs);
            if (docs.length < limit) return out;
            const last = docs[docs.length - 1]?.created_at;
            if (!last) return out;
            from = `?created_at$gt=${last}`;
        }
    };
    const results = new Array(days.length);
    let next = 0;
    const worker = async () => {
        while (next < days.length) {
            const i = next++;
            results[i] = await one(days[i]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(LIMITS.requestConcurrency, days.length) }, worker));
    return results.flat().filter(isLoopStatus).map(timeOf).filter(Number.isFinite);
}

// Junta intervalos que se sobrepõem e soma os minutos
function totalMinutes(spans) {
    const sorted = spans.map(s => [s.from, s.to]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    let total = 0, curA = null, curB = null;
    for (const [a, b] of sorted) {
        if (curB !== null && a <= curB) { curB = Math.max(curB, b); continue; }
        if (curB !== null) total += curB - curA;
        curA = a; curB = b;
    }
    if (curB !== null) total += curB - curA;
    return total / MIN;
}

// statusTimes: horários (ms) dos status do loop, ou null sem essa informação. `end` já limitado a agora.
// Ativo: entre dois status com até LOOP_STOP_MS de distância. Parada: intervalo maior que isso,
// também no começo e no fim do período.
export function loopUsage({ statusTimes, treatments, start, end }) {
    const loop = detectLoop(treatments);
    if (!loop) return null;
    const span = Math.max(0, end - start);
    // dias do calendário (o de hoje, pela metade, conta inteiro: os registros dele já vieram)
    const days = span > 0 ? Math.max(1, Math.round(span / DAY)) : 0;
    let status = null;
    if (Array.isArray(statusTimes) && span > 0) {
        const times = [...new Set(statusTimes.filter(ms => ms >= start && ms < end))].sort((a, b) => a - b);
        const stops = [];
        let prev = start;
        for (const ms of [...times, end]) {
            if (ms - prev > LOOP_STOP_MS) stops.push({ from: prev, to: ms, minutes: (ms - prev) / MIN });
            prev = ms;
        }
        const stoppedMin = stops.reduce((a, s) => a + s.minutes, 0);
        status = {
            count: times.length,
            activePct: times.length ? Math.max(0, 100 - (stoppedMin * MIN / span) * 100) : 0,
            stops: stops.length,
            stoppedMin,
            longest: stops.reduce((a, s) => (s.minutes > a.minutes ? s : a), { minutes: 0, from: null, to: null })
        };
    }
    const { spans } = dayMarks(treatments, start, end);
    const offline = spans.filter(s => s.kind === 'offline');
    const suspend = spans.filter(s => s.kind === 'suspend');
    return {
        name: loop.name,
        status,
        offline: { count: offline.length, minutes: totalMinutes(offline) },
        suspend: { count: suspend.length, minutes: totalMinutes(suspend) },
        tempBasalsPerDay: days ? loop.tempBasals / days : 0,
        smbPerDay: days ? loop.smb / days : 0
    };
}
