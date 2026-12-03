// Estatística glicêmica pura (sem DOM): testada em tests/stats.test.js.
import { RANGES, RANGE_KEYS, EVENT_THRESHOLDS, classify } from './config.js';
import { localClock } from './clock.js';
import { t, K, formatDate } from './i18n.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export function mean(values) {
    if (!values.length) return NaN;
    let sum = 0;
    for (const v of values) sum += v;
    return sum / values.length;
}

// Desvio padrão populacional (mesma convenção do AGP)
export function sd(values) {
    if (values.length < 2) return values.length ? 0 : NaN;
    const m = mean(values);
    let acc = 0;
    for (const v of values) acc += (v - m) ** 2;
    return Math.sqrt(acc / values.length);
}

// Percentil com interpolação linear sobre um array JÁ ORDENADO
export function percentileSorted(sorted, p) {
    const n = sorted.length;
    if (!n) return null;
    const pos = (n - 1) * p / 100;   // posição fracionária entre dois vizinhos
    const i = Math.trunc(pos);
    return i + 1 < n ? sorted[i] * (1 - (pos - i)) + sorted[i + 1] * (pos - i) : sorted[i];
}

// Vários percentis com uma única ordenação
export function percentiles(values, ps) {
    const sorted = Float64Array.from(values).sort();
    return ps.map(p => percentileSorted(sorted, p));
}

// GMI (Bergenstal et al., 2018), média em mg/dL
export function gmi(meanMgdl) {
    return 3.31 + 0.02392 * meanMgdl;
}

// Acrescenta hora, dia da semana e dia civil no fuso do paciente (clock.js)
export function annotate(reading, clock = localClock) {
    const p = clock.parts(reading.timeMs);
    reading.hour = p.hour;
    reading.weekday = p.weekday;
    reading.dayKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    return reading;
}

// Entradas cruas do Nightscout → [{ val, timeMs, date, hour, weekday, dayKey }] ordenado por tempo
export function normalizeEntries(entries, clock = localClock) {
    const out = [];
    for (const e of entries || []) {
        if (!e) continue;
        const val = Number(e.sgv);
        const timeMs = Number(e.date) || Date.parse(e.dateString || '');
        if (!isFinite(val) || val <= 0 || !isFinite(timeMs)) continue;
        out.push(annotate({ val: Math.round(val), timeMs, date: new Date(timeMs) }, clock));
    }
    out.sort((a, b) => a.timeMs - b.timeMs);
    return out;
}

// Intervalo típico entre leituras (mediana), limitado a 1–15 min.
// Dexcom = 5 min, Libre 2/3 via xDrip = 1 ou 5 min, Libre 1 via leitor = 15 min.
export function detectInterval(readings) {
    const diffs = [];
    for (let i = 1; i < readings.length; i++) {
        const d = readings[i].timeMs - readings[i - 1].timeMs;
        if (d >= 30 * 1000 && d <= 20 * MIN) diffs.push(d);
    }
    if (!diffs.length) return 5 * MIN;
    const [median] = percentiles(diffs, [50]);
    const minutes = Math.min(15, Math.max(1, Math.round(median / MIN)));
    return minutes * MIN;
}

// Remove leituras duplicadas enviadas por mais de um uploader (horários quase iguais).
// A janela é proporcional ao intervalo do sensor: 2 min para leituras de 5 min, 24 s para 1 min.
// Sem `intervalMs`, o intervalo é o de cada dia: num período em que o xDrip mudou de 1–2 min para
// 4 min, o intervalo do período todo (4 min → janela de 96 s) apagava leituras reais dos dias rápidos.
export function dedupeReadings(readings, intervalMs = null) {
    const windowOf = list => Math.min(2 * MIN, (intervalMs ?? detectInterval(list)) * 0.4);
    const days = new Map();
    for (const r of readings) {
        const key = intervalMs ? 0 : dayOf(r);
        if (!days.has(key)) days.set(key, []);
        days.get(key).push(r);
    }
    const windows = new Map([...days].map(([key, list]) => [key, windowOf(list)]));
    const out = [];
    for (const r of readings) {
        const last = out[out.length - 1];
        // na virada de um dia rápido para um lento vale a janela menor dos dois
        const windowMs = last && Math.min(windows.get(intervalMs ? 0 : dayOf(r)), windows.get(intervalMs ? 0 : dayOf(last)));
        if (last && r.timeMs - last.timeMs < windowMs) continue;
        out.push(r);
    }
    return out;
}

function dayOf(r) {
    return r.dayKey ?? Math.floor(r.timeMs / DAY);
}

// Percentual do período com o sensor ativo, pelo tempo coberto: duas leituras seguidas a até
// `joinMs` uma da outra cobrem o intervalo entre elas; uma leitura sozinha (antes de um buraco ou no
// fim) cobre `ownMs`. Contar leituras ÷ leituras esperadas erra quando o intervalo muda no período
// (xDrip passou de 2 em 2 min para 4 em 4 min: os dias de 4 min pareciam ter o sensor pela metade).
export function sensorCoverage(readings, startMs, endMs, intervalMs = detectInterval(readings)) {
    const span = endMs - startMs;
    if (!readings.length || span <= 0) return 0;
    const ownMs = Math.max(5 * MIN, intervalMs);
    const joinMs = Math.max(6 * MIN, 1.2 * intervalMs);
    let covered = 0;
    for (let i = 0; i < readings.length; i++) {
        const t = readings[i].timeMs;
        const next = i + 1 < readings.length ? readings[i + 1].timeMs : null;
        const gap = next === null ? Infinity : next - t;
        covered += gap <= joinMs ? gap : Math.min(ownMs, Math.max(0, endMs - t));
    }
    return Math.min(100, (covered / span) * 100);
}

function countRanges(values) {
    const counts = { veryLow: 0, low: 0, target: 0, high: 0, veryHigh: 0, tight: 0 };
    for (const v of values) {
        counts[classify(v)]++;
        if (v >= RANGES.tightLow && v <= RANGES.tightHigh) counts.tight++;
    }
    return counts;
}

function rangePercents(values) {
    const counts = countRanges(values);
    const n = values.length || 1;
    const pct = {};
    for (const key of [...RANGE_KEYS, 'tight']) pct[key] = (counts[key] / n) * 100;
    return pct;
}

// Percentuais nos cortes FIXOS 54/70/180/250 (o GRI é definido com eles, qualquer que seja o perfil)
function fixedRangePercents(values) {
    const T = EVENT_THRESHOLDS;
    const pct = { veryLow: 0, low: 0, target: 0, high: 0, veryHigh: 0 };
    for (const v of values) {
        if (v < T.veryLow) pct.veryLow++;
        else if (v < T.hypo) pct.low++;
        else if (v <= T.high) pct.target++;
        else if (v <= T.veryHigh) pct.high++;
        else pct.veryHigh++;
    }
    const n = values.length || 1;
    for (const key of RANGE_KEYS) pct[key] = (pct[key] / n) * 100;
    return pct;
}

// Resumo completo de um conjunto de valores (mg/dL)
export function summarize(values) {
    const m = mean(values);
    const s = sd(values);
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
        if (v < min) min = v;
        if (v > max) max = v;
    }
    const pct = rangePercents(values);
    return {
        count: values.length,
        mean: m,
        sd: s,
        cv: m ? (s / m) * 100 : NaN,
        min: values.length ? min : NaN,
        max: values.length ? max : NaN,
        gmi: gmi(m),
        pct,
        gri: gri(fixedRangePercents(values))
    };
}

const GRI_LABELS = [K('gri.veryLow'), K('gri.low'), K('gri.moderate'), K('gri.high'), K('gri.veryHigh')];

// Glycemia Risk Index (Klonoff et al., 2023): 0 (melhor) a 100, zonas A–E de 20 em 20.
// `label`: o nível de risco da zona em palavras; `hypoShare`: % do índice que vem das hipoglicemias.
export function gri(pct) {
    const hypo = pct.veryLow + 0.8 * pct.low;
    const hyper = pct.veryHigh + 0.5 * pct.high;
    const raw = 3 * hypo + 1.6 * hyper;
    const value = Math.min(100, raw);
    const idx = Math.min(4, Math.floor(value / 20));
    return { value, hypo, hyper, zone: 'ABCDE'[idx], label: t(GRI_LABELS[idx]), hypoShare: raw ? (3 * hypo / raw) * 100 : 0 };
}

// Data local no formato AAAA-MM-DD (sem passar por UTC)
export function localISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// "AAAA-MM-DD" → [ano, mês, dia] ou null
function parseISODate(str) {
    const [y, m, d] = String(str || '').split('-').map(Number);
    return y && m && d ? [y, m, d] : null;
}

// Período do relatório no fuso do paciente. `days` = atalho (3, 7, 14...) ou null para datas personalizadas.
export function reportPeriod({ days, customStart, customEnd, now = Date.now(), maxDays = 90, clock = localClock }) {
    let start;
    let end;
    if (days) {
        const bucket = 5 * MIN;
        end = Math.floor(now / bucket) * bucket;
        start = clock.startOfDay(end, days - 1);
    } else {
        if (!customStart || !customEnd) {
            throw new Error(t('period.needDates'));
        }
        const a = parseISODate(customStart);
        const b = parseISODate(customEnd);
        start = a ? clock.midnight(...a) : NaN;
        end = b ? clock.midnight(b[0], b[1], b[2] + 1) - 1 : NaN;
        if (!isFinite(start) || !isFinite(end)) throw new Error(t('period.invalidDate'));
        if (start > end) throw new Error(t('period.startAfterEnd'));
    }
    if (end - start > maxDays * DAY) {
        throw new Error(t('period.tooLong', { max: maxDays }));
    }
    return { start, end, days: Math.max(1, Math.ceil((end - start) / DAY)) };
}

// Datas (AAAA-MM-DD, fuso do paciente) do atalho de `days` dias: ao trocar para "Outro", o seletor
// começa no mesmo intervalo que está na tela
export function periodDates(days, { now = Date.now(), clock = localClock } = {}) {
    const p = reportPeriod({ days, now, clock });
    return { start: clock.dayKey(p.start), end: clock.dayKey(p.end) };
}

// Agrupa pelo dia civil do paciente, preservando a ordem cronológica
export function groupByDay(readings) {
    const days = new Map();
    for (const r of readings) {
        const key = r.dayKey;
        if (!days.has(key)) {
            const [year, month, day] = key.split('-').map(Number);
            days.set(key, { key, label: formatDate({ year, month, day }), shortLabel: formatDate({ year, month, day }, true), values: [] });
        }
        days.get(key).values.push(r.val);
    }
    return [...days.values()].map(d => ({ ...d, ...summarize(d.values) }));
}

// Estatística por hora do dia (perfil 24h / AGP)
export function hourlyProfile(readings) {
    const buckets = Array.from({ length: 24 }, () => []);
    for (const r of readings) buckets[r.hour].push(r.val);
    return buckets.map(values => {
        if (!values.length) return { values, count: 0, mean: null, p5: null, p25: null, p50: null, p75: null, p95: null, pct: null };
        const [p5, p25, p50, p75, p95] = percentiles(values, [5, 25, 50, 75, 95]);
        return { values, count: values.length, mean: mean(values), p5, p25, p50, p75, p95, pct: rangePercents(values) };
    });
}

// Estatística descritiva de um grupo de leituras: quartis pelo mesmo método dos percentis do
// AGP (interpolação linear) e desvio padrão populacional
function describe(values) {
    if (!values.length) return { count: 0, mean: null, sd: null, min: null, q25: null, median: null, q75: null, max: null };
    const [min, q25, median, q75, max] = percentiles(values, [0, 25, 50, 75, 100]);
    return { count: values.length, mean: mean(values), sd: sd(values), min, q25, median, q75, max };
}

// Estatísticas por hora do dia (fuso do paciente): leituras, média, mín, quartis, mediana, máx, DP
export function hourlyStats(readings) {
    const buckets = Array.from({ length: 24 }, () => []);
    for (const r of readings) buckets[r.hour].push(r.val);
    return buckets.map((values, hour) => ({ hour, ...describe(values) }));
}

// Distribuição por semana do calendário (começando em `firstDay`, 0 = domingo, 1 = segunda; fuso do
// paciente), com as datas
// realmente cobertas pelo período; semanas incompletas nas pontas ficam marcadas `partial`.
// Hipo/hiper seguem a faixa-alvo do perfil ativo (abaixo de RANGES.low / acima de RANGES.high).
export function weeklyDistribution(readings, period, clock = localClock, firstDay = 1) {
    const weeks = new Map();
    for (const r of readings) {
        const weekStart = clock.startOfDay(r.timeMs, (r.weekday - firstDay + 7) % 7);
        if (!weeks.has(weekStart)) weeks.set(weekStart, []);
        weeks.get(weekStart).push(r.val);
    }
    const row = values => {
        const pct = rangePercents(values);
        return { ...describe(values), hypo: pct.veryLow + pct.low, target: pct.target, hyper: pct.high + pct.veryHigh };
    };
    const list = [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([weekStart, values]) => {
        const p = clock.parts(weekStart);
        const weekEnd = clock.midnight(p.year, p.month, p.day + 7) - 1;
        const from = Math.max(weekStart, period.start);
        const to = Math.min(weekEnd, period.end);
        return {
            start: from, end: to,
            startLabel: clock.dayLabel(from), endLabel: clock.dayLabel(to),
            startShort: clock.shortDayLabel(from), endShort: clock.shortDayLabel(to),
            partial: from > weekStart || to < weekEnd,
            ...row(values)
        };
    });
    return { weeks: list, all: row(readings.map(r => r.val)) };
}

// Média por dia da semana × hora (mapa de calor 7×24)
export function heatmapMatrix(readings) {
    const sums = Array.from({ length: 7 }, () => new Array(24).fill(0));
    const counts = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const r of readings) {
        const d = r.weekday;
        const h = r.hour;
        sums[d][h] += r.val;
        counts[d][h]++;
    }
    return sums.map((row, d) => row.map((sum, h) => ({
        count: counts[d][h],
        mean: counts[d][h] ? sum / counts[d][h] : null
    })));
}

// Inclinação (mg/dL por minuto) por regressão linear dos pontos dentro da janela
export function recentSlope(readings, windowMs = 15 * MIN) {
    if (readings.length < 2) return 0;
    const lastT = readings[readings.length - 1].timeMs;
    const pts = readings.filter(r => lastT - r.timeMs <= windowMs);
    if (pts.length < 2) return 0;
    const xs = pts.map(p => (p.timeMs - lastT) / MIN);
    const ys = pts.map(p => p.val);
    const mx = mean(xs);
    const my = mean(ys);
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) ** 2;
    }
    return den ? num / den : 0;
}

// ---------- Eventos do Consenso 2023 (Battelino et al., Lancet Diabetes Endocrinol 2023, tabela 4) ----------
//  Hipoglicemia (< 70, inclui < 54)  ≥ 15 min seguidos; termina com ≥ 15 min seguidos em ≥ 70
//  Hipoglicemia nível 2 (< 54)       ≥ 15 min seguidos; termina com ≥ 15 min seguidos em ≥ 54
//  Hipoglicemia prolongada (< 70)    > 120 min seguidos
//  Glicose alta (> 180)              ≥ 15 min seguidos; termina com ≥ 15 min seguidos em ≤ 180
//  Glicose muito alta (> 250)        ≥ 15 min seguidos; termina com ≥ 15 min seguidos em ≤ 250
//  Hiperglicemia prolongada (> 250)  ≥ 90 min acumulados dentro de uma janela de 120 min
// Os limiares são fixos (não mudam com o perfil). Hipoglicemia grave (nível 3) é diagnóstico
// clínico e não pode ser identificada pelo CGM.

// Eventos de "dentro da condição" com duração mínima para começar e para terminar
function runEvents(readings, inside, { minMs, endMs, intervalMs, maxGapMs = 30 * MIN, lowIsWorse = true }) {
    const events = [];
    let cur = null;
    let exitSince = null;
    let prev = null;

    const close = () => {
        if (cur && cur.confirmed) {
            cur.durationMin = (cur.last - cur.start + intervalMs) / MIN;
            events.push(cur);
        }
        cur = null;
        exitSince = null;
    };

    for (const r of readings) {
        if (prev && r.timeMs - prev.timeMs > maxGapMs) close();
        prev = r;
        if (inside(r.val)) {
            if (!cur) cur = { start: r.timeMs, last: r.timeMs, extreme: r.val, confirmed: false };
            cur.last = r.timeMs;
            if (lowIsWorse ? r.val < cur.extreme : r.val > cur.extreme) cur.extreme = r.val;
            if (r.timeMs - cur.start + intervalMs >= minMs) cur.confirmed = true;
            exitSince = null;
        } else if (cur) {
            if (!cur.confirmed) {
                cur = null; // não durou o mínimo: não é evento
                continue;
            }
            if (exitSince === null) exitSince = r.timeMs;
            if (r.timeMs - exitSince + intervalMs >= endMs) close();
        }
    }
    close();
    return events;
}

// ≥ 90 min acumulados acima do limiar dentro de qualquer janela de 120 min (janelas que se
// sobrepõem formam um único evento)
function windowEvents(readings, inside, { needMs, windowMs, intervalMs }) {
    const events = [];
    let left = 0;
    let insideCount = 0;
    let cur = null;
    for (let i = 0; i < readings.length; i++) {
        const r = readings[i];
        if (inside(r.val)) insideCount++;
        while (r.timeMs - readings[left].timeMs >= windowMs) {
            if (inside(readings[left].val)) insideCount--;
            left++;
        }
        const qualifies = insideCount * intervalMs >= needMs;
        if (qualifies) {
            const start = readings[left].timeMs;
            if (cur && start <= cur.end) {
                cur.end = r.timeMs;
                cur.extreme = Math.max(cur.extreme, r.val);
            } else {
                if (cur) events.push(cur);
                cur = { start, end: r.timeMs, extreme: r.val };
            }
        }
    }
    if (cur) events.push(cur);
    return events.map(e => ({ ...e, durationMin: (e.end - e.start + intervalMs) / MIN }));
}

export function cgmEvents(readings, intervalMs = detectInterval(readings)) {
    const T = EVENT_THRESHOLDS;
    const std = { minMs: 15 * MIN, endMs: 15 * MIN, intervalMs };
    return {
        hypo: runEvents(readings, v => v < T.hypo, std),
        hypoLevel2: runEvents(readings, v => v < T.veryLow, std),
        // "> 120 min seguidos": qualquer leitura ≥ 70 interrompe
        hypoExtended: runEvents(readings, v => v < T.hypo, { minMs: 120 * MIN + 1, endMs: intervalMs, intervalMs }),
        high: runEvents(readings, v => v > T.high, { ...std, lowIsWorse: false }),
        veryHigh: runEvents(readings, v => v > T.veryHigh, { ...std, lowIsWorse: false }),
        hyperExtended: windowEvents(readings, v => v > T.veryHigh, { needMs: 90 * MIN, windowMs: 120 * MIN, intervalMs })
    };
}

// Madrugada (00:00–05:59) × dia (06:00–23:59), como recomenda o Consenso 2023
export function dayNightSummary(readings) {
    const night = [];
    const day = [];
    for (const r of readings) (r.hour < 6 ? night : day).push(r.val);
    return { night: summarize(night), day: summarize(day) };
}

// Dados suficientes para interpretação confiável: 14 dias com ≥ 70% de uso (Consenso 2019/2023).
// Dias = dias civis do período: o atalho "14 dias" inclui o dia de hoje incompleto e conta 14;
// a falta de leituras nesse trecho já pesa no percentual de uso.
export function dataSufficiency(readings, startMs, endMs, intervalMs = detectInterval(readings)) {
    const days = Math.ceil((endMs - startMs) / DAY - 1e-6);
    const coverage = sensorCoverage(readings, startMs, endMs, intervalMs);
    return { days, coverage, enoughDays: days >= 14, enoughCoverage: coverage >= 70, ok: days >= 14 && coverage >= 70 };
}

// Frequência semanal de eventos, proporcional à duração real do período (3 em 3 dias = 7/semana)
export function eventsPerWeek(count, startMs, endMs) {
    const weeks = (endMs - startMs) / (7 * DAY);
    return weeks > 0 ? count / weeks : 0;
}

// ---------- Qualidade do sensor ----------

// Possíveis quedas por compressão (PISA: pressure-induced sensor attenuation).
// Critério de INÍCIO da literatura: queda mais rápida que os limites fisiológicos — taxa
// < −2,5 mg/dL/min (conjunto "Nominal" de Baysal et al., J Diabetes Sci Technol 2014;8:1091).
// O restante é um critério SIMPLIFICADO deste app (não validado clinicamente):
//  - só à noite (padrão 22:00–07:59 no fuso do paciente);
//  - queda relevante E súbita (um degrau): em até 10 min (duas leituras) a leitura fica ≥ 25% e
//    ≥ 30 mg/dL abaixo do valor anterior (evita confundir o ruído normal do sensor ou uma descida
//    gradual — mesmo rápida, como uma hipoglicemia de ~3 mg/dL/min — com compressão);
//  - a glicose vinha estável: se nos 15 min antes do degrau já caía mais de 1 mg/dL/min, é o
//    meio de uma descida contínua, não compressão;
//  - a queda é medida a partir do nível dos 15 min anteriores (a mediana das leituras), não de um
//    pico isolado para cima: com sensor ruidoso, 107 → 150 → 107 não é queda de 43 mg/dL;
//  - com a glicose já baixa, um degrau de uma leitura até o piso do sensor (≤ 40 mg/dL) que
//    perde ≥ 25% também conta, mesmo com menos de 30 mg/dL de queda (63 → 40);
//  - dura ≥ 15 min (o artigo: o fim "geralmente ocorre pelo menos 15 minutos depois"), o que
//    descarta picos de uma leitura só;
//  - em até 120 min a glicose volta a ≥ 90% do valor anterior à queda, ou volta num degrau (uma
//    leitura recupera ≥ 70% da queda) — recuperação típica de compressão; hipoglicemia real não se
//    desfaz assim, e o degrau cobre a glicose real que mudou enquanto o sensor estava comprimido.
// Uso: apenas SINALIZAR. Nunca remover dados nem silenciar alarmes.
export function detectCompressions(readings, { dropRate = -2.5, minDepthRatio = 0.25, minDepthMgdl = 30, fallMs = 10 * MIN, minDurationMs = 15 * MIN, recoverRatio = 0.9, maxMs = 120 * MIN, nightStart = 22, nightEnd = 8, minStepMs = 4 * MIN, stableMs = 15 * MIN, stableRate = -1, stepUpRatio = 0.7, sensorFloor = 40 } = {}) {
    const events = [];
    const isNight = r => r.hour >= nightStart || r.hour < nightEnd;
    let i = 1;
    while (i < readings.length) {
        // taxa entre leituras com pelo menos ~5 min de distância (evita ruído de leituras de 1 min)
        let j = i - 1;
        while (j > 0 && readings[i].timeMs - readings[j].timeMs < minStepMs) j--;
        const prev = readings[j];
        const cur = readings[i];
        const dt = (cur.timeMs - prev.timeMs) / MIN;
        const rate = dt > 0 ? (cur.val - prev.val) / dt : 0;
        if (!isNight(cur) || dt > 20 || rate >= dropRate) {
            i++;
            continue;
        }
        // já vinha caindo nos 15 min anteriores: meio de uma descida contínua
        let b = j - 1;
        while (b > 0 && prev.timeMs - readings[b].timeMs < stableMs) b--;
        const before = b >= 0 ? readings[b] : null;
        const beforeDt = before ? (prev.timeMs - before.timeMs) / MIN : 0;
        if (before && beforeDt >= minStepMs / MIN && beforeDt <= 2 * stableMs / MIN && (prev.val - before.val) / beforeDt < stableRate) {
            i++;
            continue;
        }
        // nível de antes: a leitura anterior, ou a mediana dos 15 min anteriores se ela for menor (a
        // leitura anterior era um pico de ruído para cima)
        const window = [];
        for (let w = j; w >= 0 && prev.timeMs - readings[w].timeMs <= stableMs; w--) window.push(readings[w].val);
        const level = window.length >= 3 ? percentiles(window, [50])[0] : prev.val;
        // queda rápida: precisa ficar profunda em até fallMs; depois procura a recuperação
        const baseline = Math.min(prev.val, level);
        const depth = Math.max(minDepthMgdl, baseline * minDepthRatio);
        let nadir = cur;
        // degrau de uma leitura até o piso do sensor, perdendo ≥ 25%
        let deep = cur.val <= sensorFloor && baseline - cur.val >= baseline * minDepthRatio;
        let end = -1;
        for (let k = i; k < readings.length && readings[k].timeMs - prev.timeMs <= maxMs; k++) {
            if (readings[k].val < nadir.val) nadir = readings[k];
            if (!deep) {
                if (baseline - nadir.val >= depth) deep = true;
                else if (readings[k].timeMs - prev.timeMs >= fallMs) break; // queda não foi súbita
            }
            const stepUp = k > i && readings[k].timeMs - readings[k - 1].timeMs <= 2 * minStepMs
                && readings[k].val - readings[k - 1].val >= stepUpRatio * (baseline - nadir.val);
            if (k > i && deep && (readings[k].val >= baseline * recoverRatio || stepUp)) {
                if (readings[k].timeMs - prev.timeMs < minDurationMs) break; // pico isolado, não compressão
                end = k;
                break;
            }
        }
        if (end > 0) {
            events.push({
                start: prev.timeMs,
                end: readings[end].timeMs,
                baseline,
                nadir: nadir.val,
                nadirAt: nadir.timeMs,
                dropRate: rate,
                durationMin: (readings[end].timeMs - prev.timeMs) / MIN
            });
            i = end + 1;
        } else {
            i++;
        }
    }
    return events;
}

// Remove as leituras dentro das possíveis compressões (para a métrica "sem compressões")
export function withoutCompressions(readings, compressions) {
    if (!compressions.length) return readings;
    return readings.filter(r => !compressions.some(c => r.timeMs > c.start && r.timeMs < c.end));
}

// Dia de uso de cada leitura a partir dos registros de troca de sensor (ms, ordenados)
export function wearDayOf(timeMs, sensorStarts) {
    let startAt = null;
    for (const s of sensorStarts) {
        if (s <= timeMs) startAt = s;
        else break;
    }
    return startAt === null ? null : Math.floor((timeMs - startAt) / DAY) + 1;
}

// Glicosímetro × sensor: pareia cada medição na ponta do dedo com a leitura do sensor mais próxima
// (até ±10 min). Métricas usadas nos estudos de precisão de CGM:
//  - MARD: média de |sensor − glicosímetro| / glicosímetro;
//  - %15/15: sensor dentro de ±15 mg/dL (glicosímetro < 100) ou ±15% (≥ 100).
export function meterComparison(readings, meters, { maxMs = 10 * MIN, sensorStarts = [] } = {}) {
    const starts = [...sensorStarts].sort((a, b) => a - b);
    const pairs = [];
    let k = 0;
    for (const m of [...meters].sort((a, b) => a.timeMs - b.timeMs)) {
        while (k < readings.length - 1 && Math.abs(readings[k + 1].timeMs - m.timeMs) <= Math.abs(readings[k].timeMs - m.timeMs)) k++;
        const r = readings[k];
        if (!r || Math.abs(r.timeMs - m.timeMs) > maxMs || !(m.val > 0)) continue;
        const diff = r.val - m.val;
        pairs.push({
            timeMs: m.timeMs, meter: m.val, sensor: r.val, diff,
            ard: Math.abs(diff) / m.val * 100,
            within15: m.val < 100 ? Math.abs(diff) <= 15 : Math.abs(diff) <= 0.15 * m.val,
            wearDay: wearDayOf(m.timeMs, starts)
        });
    }
    const agg = list => ({
        count: list.length,
        mard: list.length ? mean(list.map(p => p.ard)) : NaN,
        bias: list.length ? mean(list.map(p => p.diff)) : NaN,
        pct1515: list.length ? (list.filter(p => p.within15).length / list.length) * 100 : NaN
    });
    return { pairs, overall: agg(pairs), agg };
}

// O MARD só com comparações suficientes: com 3 a 6, um número com decimais parece mais preciso do que é
export const MIN_MARD_PAIRS = 10;
// Sensor atual com sinal de atenção: 2 ou mais das últimas 3 comparações fora de ±15/15
export const RECENT_PAIRS = 3;
export const RECENT_OFF = 2;

// Sensores do período, um por troca registrada: do registro até a troca seguinte (ou até agora).
// Entram os que estiveram em uso em algum momento do período, também o que já estava no corpo no
// primeiro dia (os dias contam da troca, mas só as comparações de dentro do período). `pairs` vem de
// meterComparison. O último sem troca depois é o atual quando o período chega até hoje.
// (puro: testado em tests/sensor_quality.test.js)
export function sensorsInPeriod(sensorStarts, pairs, { startMs, endMs, now }) {
    const starts = [...new Set(sensorStarts)].filter(isFinite).sort((a, b) => a - b);
    const out = [];
    starts.forEach((start, i) => {
        const next = starts[i + 1] ?? null;
        if (start > endMs || (next !== null && next <= startMs)) return;
        const list = pairs.filter(p => p.timeMs >= start && (next === null || p.timeMs < next));
        const recent = list.slice(-RECENT_PAIRS);
        const off = recent.filter(p => !p.within15).length;
        out.push({
            start, end: next,
            days: (Math.min(next ?? now, now) - start) / DAY,
            current: next === null && now - endMs < DAY && start <= now,
            pairs: list,
            count: list.length,
            within: list.filter(p => p.within15).length,
            bias: list.length ? mean(list.map(p => p.diff)) : NaN,
            mard: list.length >= MIN_MARD_PAIRS ? mean(list.map(p => p.ard)) : NaN,
            recent: recent.length, recentOff: off,
            attention: off >= RECENT_OFF
        });
    });
    return out;
}
