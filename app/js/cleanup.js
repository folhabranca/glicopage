// Limpeza de leituras falsas do sensor (página escondida limpeza.html).
// Funções puras: testadas em tests/cleanup.test.js.
import { annotate, detectCompressions } from './stats.js';

const MIN = 60 * 1000;

// _id do MongoDB (24 hex). O Nightscout trata DELETE /api/v1/entries/<spec> que NÃO é um id
// como tipo de registro (ex.: "sgv") e apagaria TODAS as leituras desse tipo: só ids passam.
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

export function isEntryId(id) {
    return typeof id === 'string' && OBJECT_ID_RE.test(id);
}

// Início e fim (ms, inclusivo) do dia civil "AAAA-MM-DD" no fuso do relógio
export function dayRange(clock, ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    if (!m) return null;
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return { start: clock.midnight(y, mo, d), end: clock.midnight(y, mo, d + 1) - 1 };
}

// "AAAA-MM-DD" deslocado `delta` dias (para os botões ◀ ▶)
export function shiftDay(ymd, delta) {
    const [y, m, d] = ymd.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + delta));
    return t.toISOString().slice(0, 10);
}

// Entradas cruas do Nightscout → [{ id, timeMs, val, hour, raw }] ordenado por horário.
// Mantém leituras repetidas (dois uploaders): cada documento é apagado separadamente.
export function normalizeRaw(entries, clock) {
    const out = [];
    for (const e of entries || []) {
        const val = Number(e?.sgv);
        const timeMs = Number(e?.date) || Date.parse(e?.dateString || '');
        if (!isEntryId(e?._id) || !isFinite(val) || val <= 0 || !isFinite(timeMs)) continue;
        out.push(annotate({ id: e._id, timeMs, val: Math.round(val), raw: e }, clock));
    }
    return out.sort((a, b) => a.timeMs - b.timeMs || a.id.localeCompare(b.id));
}

// Episódios abaixo do limite: trechos contínuos de leituras < threshold, sem limite de duração.
// Uma leitura ≥ limite ou mais de `maxGapMs` sem leitura encerram o episódio.
// `neighbors`: leituras até `neighborMs` antes e depois (a queda e a volta, acima do limite),
// oferecidas para seleção manual. `compression`: o trecho coincide com uma possível
// compressão do detector do relatório (stats.js).
export function findLowEpisodes(readings, { threshold = 70, maxGapMs = 15 * MIN, neighborMs = 20 * MIN } = {}) {
    const episodes = [];
    let cur = null;
    for (const r of readings) {
        if (r.val < threshold) {
            if (cur && r.timeMs - cur.end <= maxGapMs) {
                cur.readings.push(r);
                cur.end = r.timeMs;
            } else {
                cur = { start: r.timeMs, end: r.timeMs, readings: [r] };
                episodes.push(cur);
            }
        } else {
            cur = null;
        }
    }
    const inEpisode = new Set(episodes.flatMap(e => e.readings.map(r => r.id)));
    const compressions = detectCompressions(readings);
    return episodes.map(e => ({
        start: e.start,
        end: e.end,
        durationMin: Math.round((e.end - e.start) / MIN),
        min: Math.min(...e.readings.map(r => r.val)),
        ids: e.readings.map(r => r.id),
        neighbors: readings
            .filter(r => !inEpisode.has(r.id) && ((r.timeMs < e.start && e.start - r.timeMs <= neighborMs) || (r.timeMs > e.end && r.timeMs - e.end <= neighborMs)))
            .map(r => r.id),
        compression: compressions.some(c => c.start <= e.end && c.end >= e.start)
    }));
}

// Backup do que vai ser apagado: os documentos como vieram do Nightscout (sem o _id, para
// poderem ser reenviados com POST /api/v1/entries)
export function backupJson(readings) {
    return JSON.stringify(readings.map(r => {
        const { _id, ...doc } = r.raw;
        return { ...doc, _deletedId: _id };
    }), null, 2);
}

// Quantos registros o Nightscout diz ter apagado: 15.0.9+ responde { n, deletedCount };
// versões antigas, o resultado cru do MongoDB ({ n, ok } ou { result: { n } }).
// null quando a resposta não diz (aí vale só a conferência recarregando o dia).
export function deletedCount(body) {
    const n = body?.deletedCount ?? body?.n ?? body?.result?.n;
    return Number.isFinite(Number(n)) && n !== null ? Number(n) : null;
}
