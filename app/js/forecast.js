// Previsão de glicose de curto prazo (pura, testada em tests/forecast.test.js).
//
// 1º) Se o Loop / AAPS / OpenAPS publicou a própria previsão no devicestatus, ela é usada.
//     É calculada pelo algoritmo que de fato controla a bomba, com o perfil completo.
// 2º) Sem o loop, a estimativa pelas curvas parecidas (analogForecast): o que a glicose fez depois
//     dos momentos dos últimos 30 dias mais parecidos com agora (a última hora, o horário e a insulina
//     das últimas 4 h). Até haver ~3 dias de histórico, a estimativa pelo hábito
//     (habitForecast): a glicose volta, aos poucos, ao que costuma ser naquele horário.
// A estimativa local com IOB/COB (localForecast) fica aqui, mas o Tempo real não a usa mais: nos
// dados reais de uma pessoa com canetas, ela errava bem mais do que as outras duas (34,5 mg/dL em
// 60 min, contra 19,7 do hábito), prevendo quedas pela insulina que não vinham. Como ela é:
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

// ---------- Curvas parecidas (sem o loop) ----------
//
// O que a glicose fez depois dos momentos dos últimos 30 dias mais parecidos com agora: a forma da
// curva na última hora, o valor atual, o horário, a insulina rápida das últimas 4 h (bolus, sem os
// microbolus do loop) e há quanto tempo foi o último bolus. A estimativa é a média ponderada (pela
// proximidade) do que veio depois dos 40 mais parecidos, e a faixa, onde 8 em cada 10 deles ficaram.
// Não usa ISF, relação nem a curva da insulina: o efeito da insulina e da comida desta pessoa já está
// no que aconteceu depois. Backtest com os dados reais de uma pessoa com canetas (27/11 a 13/12, cada
// dia comparado só com os 30 dias antes dele): erro médio de 13,7 / 19,3 / 22,9 mg/dL em 30 / 60 /
// 90 min, contra 14,5 / 19,9 / 22,5 do hábito e ~19 / 25,6 / 28 da escolha anterior (hábito ou
// IOB/COB); nas subidas que o hábito não esperava (≥ 40 mg/dL em 1 h), 48 contra 60 em 60 min; a
// glicose real ficou dentro da faixa 77 a 79% das vezes. Sem a insulina, 19,9 em 60 min (53 nas
// subidas). Os gramas de carboidrato pioraram a estimativa (19,8; e 18,7 contra 18,3 mesmo só com
// dias de carboidrato registrado): com canetas, o bolus já diz quanto se comeu; e nos dias sem
// registro a refeição aparece como 0 g e afasta justamente as refeições parecidas. Com 14 dias de
// histórico, 0,3 mg/dL a mais do que com 30; com 20 ou 60 vizinhos, até 0,4 a mais ou a menos.
export const ANALOG_DAYS = 30;
export const ANALOG_K = 40;
export const ANALOG_MIN_ROWS = 400; // ~3 dias de momentos: com menos, fica a estimativa pelo hábito
const ANALOG_EVERY_MIN = 10;
// Chance de baixa: quantos dos momentos parecidos ficaram abaixo de 70 mg/dL nos 30 min seguintes. É
// texto, não alarme: num teste com 70 dias reais (86 hipos), a partir de 8 dos 40 apareceu antes de 7 em
// cada 10 hipos (~25 min antes), mas também ~5 vezes por dia sem hipo depois (a maioria entre 70 e 80).
// A linha da estimativa quase não serve para isso: é a média dos vizinhos e fica acima de 70 (6%).
export const LOW_RISK_MGDL = 70;
export const LOW_RISK_MIN = 30;
export const LOW_RISK_SHOW = 0.2;
const ANALOG_SHAPE_STEPS = 12;      // a última hora, de 5 em 5 min
const ANALOG_GAP_MS = 15 * MIN;     // entre duas leituras mais longe que isso, não se interpola
const ANALOG_DOSE_MS = 4 * HOUR;


// Glicose num instante: a leitura a até 2,5 min, ou a reta entre as duas em volta (até 15 min uma da
// outra); null num buraco. `rd` em ordem de tempo.
function sampler(rd) {
    const times = rd.map(r => r.timeMs);
    return ms => {
        let lo = 0, hi = rd.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (times[mid] < ms) lo = mid + 1;
            else hi = mid;
        }
        const a = rd[lo - 1], b = rd[lo];
        if (b && Math.abs(b.timeMs - ms) <= 2.5 * MIN) return b.val;
        if (a && Math.abs(a.timeMs - ms) <= 2.5 * MIN) return a.val;
        if (!a || !b || b.timeMs - a.timeMs > ANALOG_GAP_MS) return null;
        return a.val + (b.val - a.val) * (ms - a.timeMs) / (b.timeMs - a.timeMs);
    };
}

// Os bolus dos registros (sem os microbolus do loop), em ordem de tempo: [{ at, insulin }]
export function analogDoses(treatments) {
    return (Array.isArray(treatments) ? treatments : [])
        .map(tr => ({ at: doseTime(tr), insulin: bolusOf(tr) }))
        .filter(d => isFinite(d.at) && d.insulin > 0)
        .sort((a, b) => a.at - b.at);
}

// As variáveis de um momento, ou null sem leituras suficientes na última hora
function analogFeatures(sample, doses, at, clock) {
    const now = sample(at);
    if (now === null) return null;
    const shape = [];
    let missing = 0;
    for (let k = ANALOG_SHAPE_STEPS; k >= 1; k--) {
        const v = sample(at - k * 5 * MIN);
        if (v === null) missing++;
        shape.push(v);
    }
    if (missing > 3) return null;
    // buracos curtos: o vizinho mais próximo já conhecido (no fim, o valor de agora)
    for (let i = shape.length - 1; i >= 0; i--) if (shape[i] === null) shape[i] = i + 1 < shape.length ? shape[i + 1] : now;
    const p = clock.parts(at);
    const angle = 2 * Math.PI * (p.hour + p.minute / 60) / 24;
    let insulin = 0, lastBolus = -Infinity;
    for (const d of doses) {
        if (d.at > at) break;
        if (at - d.at <= ANALOG_DOSE_MS) insulin += d.insulin;
        lastBolus = d.at;
    }
    // há quanto tempo foi o último bolus, em horas (até 24): e^(−h) pesa mais o que foi há pouco
    const recency = Math.exp(-Math.min(24, (at - lastBolus) / HOUR));
    return [...shape.map(v => v - now), now, Math.sin(angle), Math.cos(angle), insulin, recency];
}

// Os momentos passados (um a cada 10 min) com o que a glicose fez nos 90 min seguintes, já
// padronizados para a busca. `doses`: de analogDoses. Puro. null com menos de `minRows` momentos.
export function analogLibrary(readings, doses, { clock, everyMin = ANALOG_EVERY_MIN, horizonMin = 90, stepMin = 5, minRows = ANALOG_MIN_ROWS } = {}) {
    const rd = (Array.isArray(readings) ? readings : []).filter(r => r?.val > 0 && isFinite(r.timeMs)).sort((a, b) => a.timeMs - b.timeMs);
    if (rd.length < 2 || !clock) return null;
    const sample = sampler(rd);
    const ds = Array.isArray(doses) ? doses : [];
    const steps = Math.floor(horizonMin / stepMin);
    const X = [], Y = [], days = new Set();
    let i = 0;
    for (let o = rd[0].timeMs + 60 * MIN; o <= rd[rd.length - 1].timeMs - horizonMin * MIN; o += everyMin * MIN) {
        while (i < rd.length - 1 && rd[i + 1].timeMs <= o + 2.5 * MIN) i++;
        if (Math.abs(rd[i].timeMs - o) > 2.5 * MIN) continue;
        const at = rd[i].timeMs;
        const x = analogFeatures(sample, ds, at, clock);
        if (!x) continue;
        const y = [];
        for (let s = 1; s <= steps; s++) {
            const v = sample(at + s * stepMin * MIN);
            if (v === null) break;
            y.push(v - rd[i].val);
        }
        if (y.length < steps) continue;
        X.push(x);
        Y.push(y);
        const p = clock.parts(at);
        days.add(`${p.year}-${p.month}-${p.day}`);
    }
    if (X.length < minRows) return null;
    const d = X[0].length;
    const mean = Array.from({ length: d }, (_, j) => X.reduce((a, x) => a + x[j], 0) / X.length);
    const sd = mean.map((m, j) => Math.sqrt(X.reduce((a, x) => a + (x[j] - m) ** 2, 0) / X.length) || 1);
    const z = new Float64Array(X.length * d);
    X.forEach((x, r) => x.forEach((v, j) => { z[r * d + j] = (v - mean[j]) / sd[j]; }));
    return { rows: X.length, d, z, y: Y, mean, sd, days: days.size, stepMin, horizonMin };
}

// Percentil ponderado de valores [{ v, w }] já em ordem
function weightedQuantile(sorted, total, q) {
    let acc = 0;
    for (const x of sorted) {
        acc += x.w;
        if (acc >= q * total) return x.v;
    }
    return sorted[sorted.length - 1].v;
}

// A estimativa pelas curvas parecidas a partir da leitura mais nova de `readings`; `treatments`: os
// registros até agora (como vêm do Nightscout, ou já passados por analogDoses). Puro. null sem biblioteca ou sem
// leituras suficientes na última hora.
export function analogForecast({ readings, treatments, library, clock, k = ANALOG_K, lowQ = HABIT_BAND.lowQ, highQ = HABIT_BAND.highQ }) {
    if (!library || !clock || !Array.isArray(readings) || !readings.length) return null;
    const rd = readings.filter(r => r?.val > 0 && isFinite(r.timeMs)).sort((a, b) => a.timeMs - b.timeMs);
    const last = rd[rd.length - 1];
    if (!last) return null;
    const doses = Array.isArray(treatments) && treatments.every(x => 'at' in x) ? treatments : analogDoses(treatments);
    const x = analogFeatures(sampler(rd), doses, last.timeMs, clock);
    if (!x) return null;
    const { d, z, y, mean, sd, rows } = library;
    const q = x.map((v, j) => (v - mean[j]) / sd[j]);
    const dist = new Float64Array(rows);
    for (let r = 0; r < rows; r++) {
        let s = 0;
        for (let j = 0; j < d; j++) {
            const diff = z[r * d + j] - q[j];
            s += diff * diff;
        }
        dist[r] = s;
    }
    const nearest = Array.from(dist.keys()).sort((a, b) => dist[a] - dist[b]).slice(0, Math.min(k, rows));
    const weights = nearest.map(r => 1 / (Math.sqrt(dist[r]) + 1e-3));
    const total = weights.reduce((a, w) => a + w, 0);
    const points = [{ timeMs: last.timeMs, val: last.val }];
    const band = {};
    const lowSteps = Math.min(y[0].length, Math.round(LOW_RISK_MIN / library.stepMin));
    const lowCount = nearest.filter(r => {
        let m = Infinity;
        for (let s = 0; s < lowSteps; s++) m = Math.min(m, y[r][s]);
        return last.val + m < LOW_RISK_MGDL;
    }).length;
    for (let s = 0; s < y[0].length; s++) {
        const values = nearest.map((r, i) => ({ v: y[r][s], w: weights[i] })).sort((a, b) => a.v - b.v);
        const delta = values.reduce((a, e) => a + e.v * e.w, 0) / total;
        const m = (s + 1) * library.stepMin;
        points.push({ timeMs: last.timeMs + m * MIN, val: Math.round(Math.max(39, Math.min(400, last.val + delta))) });
        band[m] = { lo: Math.min(0, weightedQuantile(values, total, lowQ) - delta), hi: Math.max(0, weightedQuantile(values, total, highQ) - delta) };
    }
    return {
        source: t('forecast.analog'),
        usesProfile: false,
        analog: true,
        neighbors: nearest.length,
        days: library.days,
        slope: recentSlope(rd, SLOPE_WINDOW_MIN * MIN),
        band,
        // quantos dos vizinhos ficaram abaixo de LOW_RISK_MGDL nos LOW_RISK_MIN min seguintes, partindo de agora
        lowRisk: { count: lowCount, of: nearest.length, min: lowSteps * library.stepMin, below: LOW_RISK_MGDL },
        points
    };
}
