// Previsão de glicose de curto prazo (pura, testada em tests/forecast.test.js).
//
// 1º) Se o Loop / AAPS / OpenAPS publicou a própria previsão no devicestatus, ela é usada.
//     É calculada pelo algoritmo que de fato controla a bomba, com o perfil completo.
// 2º) Sem carboidratos registrados (ou sem ISF e relação no perfil), a estimativa pelo hábito
//     (habitForecast): a glicose volta, aos poucos, ao que costuma ser naquele horário.
// 3º) Com carboidratos registrados, estimativa local simplificada (localForecast):
//     - momento: inclinação dos últimos 25 min, aplicada de forma decrescente só nos
//       primeiros 15 min. A tendência já embute a ação atual de insulina e carboidratos, por
//       isso não é estendida além disso. 25/15 min em vez de 15/20: num backtest com 60 dias de um
//       sensor ruidoso (leituras de 2 e de 4 min), a inclinação de 15 min estendida por 20 min
//       errava mais do que repetir o valor atual;
//       Pelo sensor (como o AAPS), a tendência já está no efeito dos carboidratos: sem o momento;
//     - efeito restante de IOB e COB, SOMENTE se ISF e relação de carboidratos forem
//       conhecidos no perfil. Nada de valores padrão silenciosos. Quanto da IOB age até cada
//       instante vem de `insulinActed` (a curva e a DIA do gráfico da insulina ativa); sem ela,
//       uma aproximação exponencial com constante de 75 min. Quanto do COB sobe a glicose até cada
//       instante vem de `carbEffect`, na forma escolhida para o COB (today.js): pelo tempo, 20 min de
//       espera e o carbs_hr; pelo sensor, como o oref.
import { recentSlope } from './stats.js';
import { mmolToMgdl, normalizeUnits, MMOL } from './units.js';
import { localClock, makeClock } from './clock.js';
import { t } from './i18n.js';
import { docAt } from './profileHistory.js';

const MIN = 60 * 1000;

// ---------- Perfil ----------

function scheduleSeconds(item) {
    if (item.timeAsSeconds !== undefined) return Number(item.timeAsSeconds);
    const [h, m] = String(item.time || '00:00').split(':').map(Number);
    return (h || 0) * 3600 + (m || 0) * 60;
}

// Valor de uma programação do perfil (basal, sens, carbratio) num horário do dia,
// dado em segundos desde a meia-noite (ou como Date, no fuso do navegador)
export function scheduleValueAt(schedule, when) {
    if (!Array.isArray(schedule) || !schedule.length) return null;
    const secs = when instanceof Date ? when.getHours() * 3600 + when.getMinutes() * 60 + when.getSeconds() : Number(when);
    const sorted = [...schedule].sort((a, b) => scheduleSeconds(a) - scheduleSeconds(b));
    let value = sorted[sorted.length - 1].value; // antes do 1º bloco vale o último (virada do dia)
    for (const item of sorted) {
        if (scheduleSeconds(item) <= secs) value = item.value;
    }
    const n = parseFloat(value);
    return isFinite(n) ? n : null;
}

// Perfil que valia em `nowMs`, a partir de /api/v1/profile.json (o registro pela data de início,
// profileHistory.js), com ISF convertido para mg/dL. ISF e relação de carboidratos são lidos no
// horário de `nowMs` no fuso do paciente.
export function activeProfile(profileDocs, nowMs = Date.now()) {
    const doc = docAt(profileDocs, nowMs instanceof Date ? nowMs.getTime() : nowMs);
    if (!doc) return null;
    const name = doc.defaultProfile || Object.keys(doc.store || {})[0] || 'Default';
    const profile = (doc.store || {})[name];
    if (!profile) return null;

    const timeZone = profile.timezone || doc.timezone;
    const clock = timeZone ? makeClock(timeZone) : localClock;
    const p = clock.parts(nowMs instanceof Date ? nowMs.getTime() : nowMs);
    const secs = p.hour * 3600 + p.minute * 60;
    const units = normalizeUnits(profile.units || doc.units);
    let isf = scheduleValueAt(profile.sens, secs);
    if (isf !== null && units === MMOL) isf = mmolToMgdl(isf);

    return {
        name,
        units,
        timeZone: clock.timeZone || null,
        dia: profile.dia !== undefined ? Number(profile.dia) : null,
        isf,                                          // mg/dL por U
        cr: scheduleValueAt(profile.carbratio, secs), // g por U
        carbsHr: isFinite(parseFloat(profile.carbs_hr)) ? parseFloat(profile.carbs_hr) : null, // absorção, g/h
        basal: Array.isArray(profile.basal) ? profile.basal : null,
        syncedAt: new Date(doc.created_at || doc.startDate || doc.srvModified || Date.now())
    };
}

// Taxa basal programada hora a hora (24 valores), respeitando blocos de meia hora
export function basalByHour(basalSchedule) {
    return Array.from({ length: 24 }, (_, h) => scheduleValueAt(basalSchedule, h * 3600) ?? 0);
}

// ---------- Previsão do sistema de loop ----------

// A previsão de um registro do devicestatus: { source, start, points } ou null
function predictionOf(item) {
    // Loop (iOS)
    const loopPred = item?.loop && item.loop.predicted;
    if (loopPred && Array.isArray(loopPred.values) && loopPred.values.length > 1) {
        const start = Date.parse(loopPred.startDate);
        if (isFinite(start)) return { source: 'Loop', start, points: loopPred.values.map((v, i) => ({ timeMs: start + i * 5 * MIN, val: Math.round(v) })) };
    }
    // OpenAPS / AAPS / Trio
    const oa = item?.openaps && (item.openaps.suggested || item.openaps.enacted);
    const pred = oa && oa.predBGs;
    if (pred) {
        const series = pred.COB || pred.UAM || pred.IOB || pred.ZT;
        const start = Date.parse(oa.deliverAt || oa.timestamp || item.created_at);
        if (Array.isArray(series) && series.length > 1 && isFinite(start)) {
            return {
                source: pred.COB ? 'AAPS/OpenAPS (COB)' : pred.UAM ? 'AAPS/OpenAPS (UAM)' : 'AAPS/OpenAPS (IOB)',
                start, points: series.map((v, i) => ({ timeMs: start + i * 5 * MIN, val: Math.round(v) }))
            };
        }
    }
    return null;
}

// A previsão mais nova do loop, se tem menos de 30 min
export function devicePrediction(deviceStatus, nowMs = Date.now()) {
    for (const item of deviceStatus || []) {
        const p = predictionOf(item);
        if (p && nowMs - p.start < 30 * MIN) return { source: p.source, points: p.points };
    }
    return null;
}

// A previsão que o loop fez perto de `at` (até `tolMs` de diferença): a de 30 min atrás, para comparar
export function devicePredictionNear(deviceStatus, at, tolMs = 5 * MIN) {
    let best = null;
    for (const item of deviceStatus || []) {
        const p = predictionOf(item);
        if (p && Math.abs(p.start - at) <= tolMs && (!best || Math.abs(p.start - at) < Math.abs(best.start - at))) best = p;
    }
    return best && { source: best.source, points: best.points };
}

// ---------- Estimativa local ----------

export const SLOPE_WINDOW_MIN = 25;
export const MOMENTUM_BLEND_MIN = 15;

// Efeito do momento: inclinação decrescendo linearmente até zero em `blendMin` minutos
function momentumEffect(slope, t, blendMin = MOMENTUM_BLEND_MIN) {
    const tt = Math.min(t, blendMin);
    return slope * (tt - (tt * tt) / (2 * blendMin));
}

const approxInsulinActed = t => 1 - Math.exp(-t / 75);
const FALLBACK_CARBS_HR = 20;

export function localForecast({ readings, iob = 0, cob = 0, isf = null, cr = null, insulinActed = null, carbEffect = null, momentum = true, horizonMin = 90, stepMin = 5 }) {
    if (!readings || !readings.length) return null;
    const last = readings[readings.length - 1];
    const slope = recentSlope(readings, SLOPE_WINDOW_MIN * MIN);
    const hasProfile = isf > 0 && cr > 0;
    const horizon = hasProfile ? horizonMin : Math.min(horizonMin, 30);
    const acted = insulinActed || approxInsulinActed;

    const points = [{ timeMs: last.timeMs, val: last.val }];
    for (let t = stepMin; t <= horizon; t += stepMin) {
        let val = last.val + (momentum ? momentumEffect(slope, t) : 0);
        if (hasProfile) {
            // a forma escolhida para o COB (today.js, carbEffect); sem ela, 20 g/h a partir de agora
            val += carbEffect ? carbEffect(t) : Math.min(Math.max(0, cob), t * FALLBACK_CARBS_HR / 60) * (isf / cr);
            val -= Math.max(0, iob) * isf * acted(t); // fração da IOB que age até t
        }
        points.push({ timeMs: last.timeMs + t * MIN, val: Math.round(Math.max(39, Math.min(400, val))) });
    }
    return {
        source: hasProfile ? t('forecast.localFull') : t('forecast.localTrend'),
        usesProfile: hasProfile,
        insulinCurve: hasProfile && Boolean(insulinActed),
        slope,
        points
    };
}

// ---------- Refeições sem registro e incerteza ----------

const HOUR = 60 * MIN;
const DAY_MS = 24 * HOUR;
const doseTime = tr => Date.parse(tr?.created_at ?? tr?.timestamp) || Number(tr?.mills) || Number(tr?.date);
const bolusOf = tr => (Number(tr?.insulin) > 0 && !tr.isSMB && tr.type !== 'SMB' ? Number(tr.insulin) : 0);

// As refeições não são registradas: nas últimas `windowMs`, há pelo menos 2 bolus e menos da metade
// tem carboidrato a até 1 h. Aí a estimativa com IOB/COB veria a insulina agindo sem a comida e
// preveria uma queda que não vem; o Tempo real usa a estimativa pelo hábito (habitForecast).
export function carbsUnlogged(treatments, { now = Date.now(), windowMs = 24 * HOUR, nearMs = HOUR } = {}) {
    const list = (Array.isArray(treatments) ? treatments : []).map(tr => ({ at: doseTime(tr), insulin: bolusOf(tr), carbs: Number(tr?.carbs) > 0 }))
        .filter(x => isFinite(x.at) && x.at <= now && now - x.at <= windowMs);
    const boluses = list.filter(x => x.insulin > 0);
    if (boluses.length < 2) return false;
    const withCarbs = boluses.filter(b => list.some(x => x.carbs && Math.abs(x.at - b.at) <= nearMs)).length;
    return withCarbs < boluses.length / 2;
}

// ---------- Estimativa pelo hábito (sem carboidratos registrados) ----------
//
// Quando as refeições não são registradas, a insulina dos registros não explica a glicose (a comida
// que ela cobre não aparece). Num backtest com 9 meses de dados reais (canetas, sensor de 2 a 4 min,
// 9.238 instantes, um a cada 30 min), o que melhor previu a glicose foi o hábito: ela volta, aos
// poucos, para o que costuma ser naquele horário. Erro médio em 90 min de 35,9 → 26,1 mg/dL (viés
// de −12 → −1); em 30 min, 19,2 → 16,2; melhor em todos os meses, depois de correções (61 → 31),
// acima de 180 (46 → 31) e abaixo de 90 (42 → 28). A insulina das correções quase não acrescentou
// (peso de 0,05 a 0,1 numa regressão), por isso fica de fora. Os parâmetros quase não mudam o
// resultado (τ de 110 a 150 min, 7 a 28 dias, janela de ±15 a ±60 min: diferença ≤ 0,3 mg/dL).
export const HABIT_DAYS = 14;
export const HABIT_TAU_MIN = 130;
const HABIT_WINDOW_MIN = 30;
const HABIT_MIN_DAYS = 3;
const HABIT_MOMENTUM_GAIN = 3;
const HABIT_MOMENTUM_TAU = 10;

const medianOf = values => {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
};

// Padrão do dia: para cada horário (de `slotMin` em `slotMin` min, no fuso do paciente), a mediana
// das leituras a até ±`windowMin` min desse horário, em qualquer dia de `readings`; null onde há
// leituras de menos de `minDays` dias. Devolve `at(ms)`, o valor do padrão no horário de `ms`.
export function dailyPattern(readings, { clock, slotMin = 5, windowMin = HABIT_WINDOW_MIN, minDays = HABIT_MIN_DAYS } = {}) {
    const slots = Math.round(1440 / slotMin);
    const values = Array.from({ length: slots }, () => []);
    const days = Array.from({ length: slots }, () => new Set());
    for (const r of Array.isArray(readings) ? readings : []) {
        if (!(r?.val > 0) || !isFinite(r.timeMs)) continue;
        const p = clock.parts(r.timeMs);
        const s = Math.floor((p.hour * 60 + p.minute) / slotMin) % slots;
        values[s].push(r.val);
        days[s].add(`${p.year}-${p.month}-${p.day}`);
    }
    const reach = Math.round(windowMin / slotMin);
    const pattern = values.map((_, s) => {
        const vals = [];
        const seen = new Set();
        for (let k = -reach; k <= reach; k++) {
            const j = (s + k + slots) % slots;
            vals.push(...values[j]);
            for (const d of days[j]) seen.add(d);
        }
        return seen.size >= minDays ? medianOf(vals) : null;
    });
    if (!pattern.some(v => v !== null)) return null;
    return ms => {
        const p = clock.parts(ms);
        return pattern[Math.floor((p.hour * 60 + p.minute) / slotMin) % slots];
    };
}

// v(t) = v0 + (1 − e^(−t/τ))·(padrão(agora + t) − v0) + um pouco da tendência dos últimos 25 min.
// Sem padrão (menos de 3 dias de leituras naquele horário), o alvo é a mediana de `history`.
export function habitForecast({ readings, history = readings, pattern = null, horizonMin = 90, stepMin = 5 }) {
    if (!readings || !readings.length) return null;
    const last = readings[readings.length - 1];
    const slope = recentSlope(readings, SLOPE_WINDOW_MIN * MIN);
    const recentMedian = medianOf((history?.length ? history : readings).map(r => r.val));
    let usedPattern = false;
    const points = [{ timeMs: last.timeMs, val: last.val }];
    for (let t = stepMin; t <= horizonMin; t += stepMin) {
        const usual = pattern ? pattern(last.timeMs + t * MIN) : null;
        if (usual !== null && usual !== undefined) usedPattern = true;
        const target = usual ?? recentMedian ?? last.val;
        const val = last.val + (1 - Math.exp(-t / HABIT_TAU_MIN)) * (target - last.val)
            + slope * HABIT_MOMENTUM_GAIN * (1 - Math.exp(-t / HABIT_MOMENTUM_TAU));
        points.push({ timeMs: last.timeMs + t * MIN, val: Math.round(Math.max(39, Math.min(400, val))) });
    }
    return {
        source: t('forecast.habit'),
        usesProfile: false,
        habit: true,
        usedPattern,
        slope,
        points
    };
}

// Faixa de incerteza da estimativa: como a glicose desta pessoa costuma variar em cada intervalo
// (percentis da diferença entre uma leitura e a de `m` min depois, nas leituras recebidas), para a
// glicose real cair dentro dela 8 em cada 10 vezes, como a tela diz:
//  - em volta da estimativa pelo hábito, do 10º ao 90º (HABIT_BAND): 80 a 81% no backtest de 9 meses;
//  - em volta da estimativa com IOB/COB, que erra mais, do 5º ao 95º (o padrão): 78 a 85% num
//    backtest de 60 dias.
// Puro. { [m]: { lo, hi } } de `stepMin` em `stepMin`, ou null com poucos pares.
export const HABIT_BAND = { lowQ: 0.1, highQ: 0.9 };
export function forecastBand(readings, { horizonMin = 90, stepMin = 5, minPairs = 60, tolMs = 2.5 * MIN, lowQ = 0.05, highQ = 0.95 } = {}) {
    const rd = Array.isArray(readings) ? readings : [];
    if (rd.length < minPairs) return null;
    const out = {};
    for (let m = stepMin; m <= horizonMin; m += stepMin) {
        const diffs = [];
        let j = 0;
        for (const r of rd) {
            const target = r.timeMs + m * MIN;
            while (j < rd.length && rd[j].timeMs < target - tolMs) j++;
            if (j < rd.length && Math.abs(rd[j].timeMs - target) <= tolMs) diffs.push(rd[j].val - r.val);
        }
        if (diffs.length < minPairs) return null;
        diffs.sort((a, b) => a - b);
        const q = p => diffs[Math.min(diffs.length - 1, Math.floor(p * diffs.length))];
        out[m] = { lo: Math.min(0, q(lowQ)), hi: Math.max(0, q(highQ)) };
    }
    return out;
}

// ---------- Quanto a estimativa pelo hábito acerta com os dados desta pessoa ----------
//
// Roda a estimativa em instantes passados (um a cada `everyMin` min dos últimos dias) e compara com o
// que a glicose fez de fato. Cada dia é testado com o padrão dos outros dias, para a resposta não
// entrar na pergunta. Daí saem o erro médio em cada horizonte e a faixa em que a glicose real ficou
// 8 em cada 10 vezes (do 10º ao 90º percentil do erro), no lugar da faixa genérica de forecastBand.
// Puro. { origins, mae: { [m]: mg/dL }, band: { [m]: { lo, hi } } } ou null com poucos instantes.
export function habitSkill(readings, { clock, events = null, everyMin = 30, horizonMin = 90, stepMin = 5, tolMs = 2.5 * MIN, minOrigins = 60, lowQ = HABIT_BAND.lowQ, highQ = HABIT_BAND.highQ } = {}) {
    const rd = (Array.isArray(readings) ? readings : []).filter(r => r?.val > 0 && isFinite(r.timeMs)).sort((a, b) => a.timeMs - b.timeMs);
    if (rd.length < 3 || !clock) return null;
    const times = rd.map(r => r.timeMs);
    // índice da leitura mais perto de `ms` (até tolMs), ou -1
    const near = ms => {
        let lo = 0, hi = rd.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (times[mid] < ms) lo = mid + 1;
            else hi = mid;
        }
        const best = [lo - 1, lo].filter(k => k >= 0 && k < rd.length).sort((a, b) => Math.abs(times[a] - ms) - Math.abs(times[b] - ms))[0];
        return best !== undefined && Math.abs(times[best] - ms) <= tolMs ? best : -1;
    };
    // O padrão do dia (como dailyPattern: mediana a ±30 min do horário, com 3 dias ou mais), sem o dia
    // do instante previsto. Contagem por valor em cada faixa de 5 min: tirar um dia da conta é
    // descontar as leituras dele, sem refazer as medianas (com sensor de 1 min, 14 dias em ~50 ms).
    const SLOT = 5, SLOTS = 1440 / SLOT, REACH = Math.round(HABIT_WINDOW_MIN / SLOT), VMAX = 600;
    let offsetAt = null; // hora local = UTC + deslocamento do fuso (do 1º horário; o horário de verão muda pouco a conta)
    const localOf = ms => {
        if (offsetAt === null) {
            const p = clock.parts(ms);
            offsetAt = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / MIN) * MIN;
        }
        return ms + offsetAt;
    };
    const dayOf = ms => Math.floor(localOf(ms) / (24 * 60 * MIN));
    const slotOf = ms => Math.floor((((localOf(ms) % (24 * 60 * MIN)) + 24 * 60 * MIN) % (24 * 60 * MIN)) / (SLOT * MIN));
    const bySlot = Array.from({ length: SLOTS }, () => []); // [{ day, v }]
    for (const r of rd) bySlot[slotOf(r.timeMs)].push({ day: dayOf(r.timeMs), v: Math.max(0, Math.min(VMAX, Math.round(r.val))) });
    const windowOf = s => Array.from({ length: 2 * REACH + 1 }, (_, k) => bySlot[(s + k - REACH + SLOTS) % SLOTS]);
    const totals = [], dayCount = [];
    for (let s = 0; s < SLOTS; s++) {
        const hist = new Uint32Array(VMAX + 1);
        const days = new Map();
        for (const list of windowOf(s)) for (const x of list) { hist[x.v]++; days.set(x.day, (days.get(x.day) ?? 0) + 1); }
        totals.push(hist);
        dayCount.push(days);
    }
    const cache = new Map();
    const leaveOut = (day, s) => {
        const key = day * SLOTS + s;
        if (cache.has(key)) return cache.get(key);
        const days = dayCount[s];
        let value = null;
        if (days.size - (days.has(day) ? 1 : 0) >= HABIT_MIN_DAYS) {
            const hist = totals[s].slice();
            let n = 0;
            for (const c of hist) n += c;
            for (const list of windowOf(s)) for (const x of list) if (x.day === day) { hist[x.v]--; n--; }
            const k = Math.floor(n / 2); // como medianOf: o elemento do meio da lista ordenada
            for (let v = 0, acc = 0; v <= VMAX; v++) { acc += hist[v]; if (acc > k) { value = v; break; } }
        }
        cache.set(key, value);
        return value;
    };
    const pattern = ms => leaveOut(dayOf(ms), slotOf(ms));
    const errors = {};
    for (let m = stepMin; m <= horizonMin; m += stepMin) errors[m] = [];
    let origins = 0;
    // a situação de cada instante testado, para a faixa só com os parecidos com agora (situationSkill)
    const records = [];
    const evs = Array.isArray(events) ? [...events].filter(isFinite).sort((a, b) => a - b) : null;
    const quietAt = at => {
        if (!evs) return null;
        let lo = 0, hi = evs.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (evs[mid] <= at) lo = mid + 1; else hi = mid; }
        return lo === 0 || at - evs[lo - 1] > QUIET_MS;
    };
    const first = times[0] + SLOPE_WINDOW_MIN * MIN;
    const end = times[times.length - 1] - horizonMin * MIN;
    for (let at = Math.ceil(first / (everyMin * MIN)) * everyMin * MIN; at <= end; at += everyMin * MIN) {
        const k = near(at);
        if (k < 0) continue;
        let from = k;
        while (from > 0 && times[from - 1] >= times[k] - SLOPE_WINDOW_MIN * MIN) from--;
        const window = rd.slice(from, k + 1);
        if (window.length < 3) continue;
        const f = habitForecast({ readings: window, pattern });
        // sem padrão naquele horário (menos de 3 dias), a estimativa é outra: não entra na conta
        if (!f?.usedPattern) continue;
        origins++;
        const rec = { minute: Math.floor((((localOf(times[k]) % DAY_MS) + DAY_MS) % DAY_MS) / MIN), quiet: quietAt(times[k]), slope: f.slope, err: {} };
        for (const p of f.points.slice(1)) {
            const m = Math.round((p.timeMs - times[k]) / MIN);
            const j = errors[m] ? near(p.timeMs) : -1;
            if (j >= 0) {
                errors[m].push(rd[j].val - p.val);
                rec.err[m] = rd[j].val - p.val;
            }
        }
        records.push(rec);
    }
    if (origins < minOrigins) return null;
    const summary = errorSummary(errors, { min: minOrigins / 2, lowQ, highQ });
    return summary && { origins, ...summary, records };
}

// Erro médio e faixa (percentis) de listas de erros por horizonte; null se algum horizonte tem menos de `min`
function errorSummary(errors, { min, lowQ, highQ }) {
    const mae = {}, band = {};
    for (const [m, raw] of Object.entries(errors)) {
        if (raw.length < min) return null;
        const list = [...raw].sort((a, b) => a - b);
        const q = x => list[Math.min(list.length - 1, Math.floor(x * list.length))];
        mae[m] = list.reduce((a, e) => a + Math.abs(e), 0) / list.length;
        band[m] = { lo: Math.min(0, q(lowQ)), hi: Math.max(0, q(highQ)) };
    }
    return { mae, band };
}

// Faixa só com os instantes dos 14 dias parecidos com agora: sem bolus nem carboidrato nas 3 h antes
// (como agora, ou com, como agora), na mesma parte do dia (±3 h) e com a glicose estável (como agora,
// ou mexendo). A faixa de todos os instantes juntos mistura as horas depois de comer: larga demais
// quando não há nada agindo e estreita demais logo depois de um bolus. No teste com 90 dias reais
// (canetas, quase sem carboidrato registrado), em 90 min, sem nada agindo: de 80 para 69 mg/dL, na
// madrugada de 80 para 61, e com bolus nas 3 h antes de 80 para 89, sempre com a glicose dentro 8 em
// cada 10 vezes (antes, 85 a 91% num caso e 76% no outro). `now`: { quiet, minute, slope }.
// Puro. { origins, mae, band, filters: ['quiet'|'part'|'stable'] } ou null.
export const QUIET_MS = 3 * 60 * MIN;
export const PART_MIN = 3 * 60;
export const STABLE_SLOPE = 1; // mg/dL por minuto, como a seta "estável"
export const SITUATION_MIN = 40;
export function situationSkill(skill, now, { min = SITUATION_MIN, lowQ = HABIT_BAND.lowQ, highQ = HABIT_BAND.highQ } = {}) {
    const records = skill?.records;
    if (!Array.isArray(records) || !now) return null;
    const stable = v => Math.abs(v) <= STABLE_SLOPE;
    const tests = {
        quiet: r => now.quiet !== null && now.quiet !== undefined && r.quiet !== null && r.quiet === now.quiet,
        part: r => { const d = Math.abs(r.minute - now.minute) % 1440; return Math.min(d, 1440 - d) <= PART_MIN; },
        stable: r => isFinite(now.slope) && stable(r.slope) === stable(now.slope)
    };
    const hasQuiet = now.quiet !== null && now.quiet !== undefined;
    // do mais parecido ao menos: sem instantes suficientes, sai a parte do dia, depois a insulina, e a
    // tendência por último (no teste com 90 dias reais, separar estável de mexendo foi o que deixou a
    // faixa certa com a glicose mudando: dentro 8 em 10 vezes em 30 min, contra 6,5 sem ele)
    const orders = [['quiet', 'part', 'stable'], ['quiet', 'stable'], ['stable'], ['quiet', 'part'], ['quiet'], []]
        .map(list => list.filter(k => k !== 'quiet' || hasQuiet))
        .filter((list, i, all) => all.findIndex(o => o.join() === list.join()) === i);
    for (const filters of orders) {
        const subset = records.filter(r => filters.every(k => tests[k](r)));
        if (subset.length < min) continue;
        const errors = {};
        for (const r of subset) for (const [m, e] of Object.entries(r.err)) (errors[m] ??= []).push(e);
        const summary = errorSummary(errors, { min: min / 2, lowQ, highQ });
        if (summary) return { origins: subset.length, ...summary, filters };
    }
    return null;
}
