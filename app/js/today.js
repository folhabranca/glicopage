// Resumo do dia para o Tempo real (puro: testado em tests/today.test.js).
import { ageText } from './ages.js';
import { dedupeReadings, summarize } from './stats.js';
import { num, timeOf, isSmb, isGlucyName } from './treatment.js';
import { t, K } from './i18n.js';

// Microbolus automáticos do loop (AAPS, Trio, isSmb) entram na soma, mas não são "o último bolus"

// `list`: tratamentos das últimas 24 h ou mais. Somas desde `dayStart`; o último bolus e o último
// carboidrato podem ser de ontem (quem olha às 7 h quer saber do jantar), mas só das últimas 24 h
// (a busca vem de mais longe, para o gráfico de 24 h).
const DAY_MS = 24 * 60 * 60 * 1000;
export function todaySummary(list, dayStart, now = Date.now()) {
    let carbs = 0;
    let insulin = 0;
    let count = 0;
    let lastBolus = null;
    let lastCarbs = null;
    let lastBasal = null;
    for (const t of list || []) {
        const when = timeOf(t);
        if (!isFinite(when) || when > now) continue;
        // a basal da caneta (uma vez por dia): a mais nova de tudo o que veio (a busca cobre mais de 24 h)
        if (num(t.basalInjection) > 0 && (!lastBasal || when > lastBasal.at)) lastBasal = { insulin: num(t.basalInjection), name: t.basalInsulin || '', at: when };
        if (when >= dayStart) {
            carbs += num(t.carbs);
            insulin += num(t.insulin);
            count++;
        }
        if (when < now - DAY_MS) continue;
        if (num(t.insulin) > 0 && !isSmb(t) && (!lastBolus || when > lastBolus.at)) lastBolus = { insulin: num(t.insulin), at: when };
        if (num(t.carbs) > 0 && (!lastCarbs || when > lastCarbs.at)) lastCarbs = { carbs: num(t.carbs), at: when };
    }
    return { carbs, insulin: Math.round(insulin * 100) / 100, count, lastBolus, lastCarbs, lastBasal };
}

// "há 35 min", "há 1 h 20 min"
// Estado do card "Glicose agora" pela idade (min) da leitura mais nova: 'fresh' até `staleMinutes`;
// 'old' até `hideMinutes` (o valor fica apagado, sem tendência nem variação, que enganariam); 'gone'
// depois disso ou sem idade conhecida (o valor some; fica só o valor e o horário, em texto).
export function readingFreshness(ageMin, { staleMinutes = 15, hideMinutes = 60 } = {}) {
    if (!(ageMin <= hideMinutes)) return 'gone';
    return ageMin > staleMinutes ? 'old' : 'fresh';
}

// Tempo passado, sem preposição: "5 min", "1 h 20 min", "2 h". Para frases que o têm dentro
// ("Sem leitura há {elapsed}"): em português "há" serve aos dois casos, em inglês não ("ago"/"for").
export function elapsed(ms, now = Date.now()) {
    const minutes = Math.max(0, Math.floor((now - ms) / 60000));
    if (minutes < 60) return t('time.minutes', { min: minutes });
    const h = Math.floor(minutes / 60);
    if (h >= 24) return ageText(h / 24); // "2 dias e 5 horas", como a idade do sensor
    const m = minutes % 60;
    return m ? t('time.hoursMinutes', { h, min: m }) : t('time.hours', { h });
}

// Quanto tempo atrás: "agora", "há 5 min", "há 1 h 20 min"
export function ago(ms, now = Date.now()) {
    if (Math.floor((now - ms) / 60000) < 1) return t('time.now');
    return t('time.ago', { elapsed: elapsed(ms, now) });
}

// Insulina ativa. `curve`: 'nightscout' (padrão) repete o Nightscout (plugin iob): o valor que
// ele calcula (/api/v2/properties, só com "iob" no ENABLE), a do loop dos últimos 30 min ou, sem
// loop, a soma dos bolus pela curva dele. 'rapid' e 'ultra' (escolha de quem usa): a do loop ou a
// soma dos bolus pela curva exponencial do AAPS/Trio. `dia` em horas, do perfil.
const LOOP_RECENT_MS = 30 * 60 * 1000;
const PEAK_MIN = 75;
export const CURVES = {
    // short: o nome curto, para traduzir com t() na hora de mostrar
    nightscout: {},
    rapid: { short: K('curve.rapidShort'), peak: 75 },
    ultra: { short: K('curve.ultraShort'), peak: 75 }
};
// Pico da ação (min) escolhido pela pessoa, nas curvas exponenciais: o padrão da curva é o do AAPS
// na rápida (75 min). Na ultrarrápida, o AAPS usa 55 min, perto do pico da insulina no sangue; o do efeito,
// que é o que a IOB precisa, vem depois: a bula da Fiasp mede 91, 122 e 133 min (0,1, 0,2 e 0,4 U/kg).
// Com 75 min e DIA de 5 h, o que falta agir fica a até 5 pontos da curva da bula para 0,1 U/kg
export const PEAK_RANGE = Object.freeze({ min: 35, max: 120 });
export function peakOf(curve, peak) {
    const own = CURVES[curve]?.peak;
    if (!own) return undefined;
    const p = Math.round(Number(peak));
    return p >= PEAK_RANGE.min && p <= PEAK_RANGE.max ? p : own;
}
export const MIN_EXP_DIA = 5; // a curva exponencial não vale com menos de 5 h (o AAPS também exige)

// DIA das contas (h): a do perfil (3 h sem ela) e, na curva exponencial, pelo menos MIN_EXP_DIA
export const effectiveDia = (dia, exponential) => {
    const hours = num(dia) > 0 ? num(dia) : 3;
    return exponential ? Math.max(MIN_EXP_DIA, hours) : hours;
};

function loopIob(deviceStatus, now) {
    let best = null;
    for (const d of deviceStatus || []) {
        // O Glucy (app do sensor) pode mandar a conta dele no campo dos loops: não é de um loop
        if (isGlucyName(d.device)) continue;
        const raw = d.openaps?.iob ?? d.loop?.iob ?? d.pump?.iob;
        const item = Array.isArray(raw) ? raw[0] : raw;
        const value = parseFloat(item?.iob ?? item?.bolusiob);
        const at = Date.parse(item?.timestamp || item?.time || d.created_at) || Number(d.mills);
        if (!isFinite(value) || !(at >= now - LOOP_RECENT_MS && at <= now + 5 * 60 * 1000)) continue;
        const fromLoop = d.loop?.iob !== undefined;
        // O Loop manda a dele e a da bomba: a dele vale primeiro
        if (!best || (fromLoop && !best.fromLoop) || (fromLoop === best.fromLoop && at > best.at)) best = { value, at, fromLoop };
    }
    return best && best.value;
}

// Curva do Nightscout: pico em 75 min com DIA de 3 h, esticada pela DIA
function nightscoutBolusIob(minutesAgo, dia) {
    const t = minutesAgo * 3 / dia;
    if (t < PEAK_MIN) {
        const x = t / 5 + 1;
        return 1 - 0.001852 * x * x + 0.001852 * x;
    }
    if (t < 180) {
        const x = (t - PEAK_MIN) / 5;
        return 0.001323 * x * x - 0.054233 * x + 0.55556;
    }
    return 0;
}

// Curva exponencial (oref, usada pelo AAPS e pelo Trio): fração que ainda age
function exponentialBolusIob(minutesAgo, dia, peak) {
    const td = dia * 60;
    const t = minutesAgo;
    if (t <= 0) return 1;
    if (t >= td) return 0;
    const tau = peak * (1 - peak / td) / (1 - 2 * peak / td);
    const a = 2 * tau / td;
    const S = 1 / (1 - a + (1 + a) * Math.exp(-td / tau));
    return 1 - S * (1 - a) * ((t * t / (tau * td * (1 - a)) - t / tau - 1) * Math.exp(-t / tau) + 1);
}

// Fração de um bolus que ainda falta agir, pela curva escolhida (peak: exponencial; sem: Nightscout)
const bolusIob = (minutes, hours, peak) => (peak ? exponentialBolusIob(minutes, hours, peak) : nightscoutBolusIob(minutes, hours));

export function insulinOnBoard({ fromServer, deviceStatus, treatments, dia, curve = 'nightscout', peak = null, now = Date.now() }) {
    // curve null: a pessoa ainda não escolheu o cálculo. Só o valor que o loop envia (o dele, não um
    // cálculo desta página); sem loop, nada, para nenhum algoritmo parecer o certo
    if (curve === null) {
        const loop = loopIob(deviceStatus, now);
        return loop !== null ? { iob: Math.round(loop * 1000) / 1000, source: 'loop' } : { iob: null, source: null, unchosen: true };
    }
    const own = peakOf(curve, peak);
    // o Nightscout conta a basal da caneta (Tresiba...) como bolus na IOB dele: com uma dose dela nas
    // últimas 24 h, a página faz a mesma conta do Nightscout, só com a insulina rápida
    const penBasal = Array.isArray(treatments) && treatments.some(t => num(t.basalInjection) > 0 && now - timeOf(t) < DAY_MS);
    if (!own && !penBasal && fromServer !== null && fromServer !== undefined) return { iob: fromServer, source: 'nightscout' };
    const loop = loopIob(deviceStatus, now);
    if (loop !== null) return { iob: Math.round(loop * 1000) / 1000, source: 'loop' };
    const hours = effectiveDia(dia, own);
    const source = own ? curve : 'registros';
    if (!Array.isArray(treatments)) return { iob: null, source: null };
    let total = 0;
    for (const t of treatments) {
        const when = timeOf(t);
        if (num(t.insulin) <= 0 || when > now) continue;
        const minutes = (now - when) / 60000;
        total += num(t.insulin) * bolusIob(minutes, hours, own);
    }
    return { iob: Math.round(total * 1000) / 1000, source, dia: hours, ...(own ? { peak: own } : {}) };
}

// Insulina agindo agora (U/min) pela curva: o COB atrasa a absorção enquanto ela age
function nightscoutBolusActivity(minutesAgo, dia) {
    const t = minutesAgo * 3 / dia;
    if (t < 0) return 0;
    if (t < PEAK_MIN) return (2 / dia / 60 / PEAK_MIN) * t;
    if (t < 180) return 2 / dia / 60 - (t - PEAK_MIN) * 2 / dia / 60 / (180 - PEAK_MIN);
    return 0;
}

function exponentialBolusActivity(minutesAgo, dia, peak) {
    const td = dia * 60;
    const t = minutesAgo;
    if (t <= 0 || t >= td) return 0;
    const tau = peak * (1 - peak / td) / (1 - 2 * peak / td);
    const a = 2 * tau / td;
    const S = 1 / (1 - a + (1 + a) * Math.exp(-td / tau));
    return (S / (tau * tau)) * t * (1 - t / td) * Math.exp(-t / tau);
}

function insulinActivity(boluses, at, dia, peak) {
    let total = 0;
    for (const b of boluses) {
        if (b.at > at) continue;
        const minutes = (at - b.at) / 60000;
        total += b.insulin * (peak ? exponentialBolusActivity(minutes, dia, peak) : nightscoutBolusActivity(minutes, dia));
    }
    return total;
}

// Curva dos bolus no gráfico do Tempo real: de `from` a `to`, de `stepMin` em `stepMin` minutos,
// uma camada por bolus e uma só para os microbolus automáticos do loop (seriam dezenas). Em cada
// camada, `iob` é quanto da dose ainda falta agir (U) e `activity`, quanto age naquele momento
// (U/h); as camadas se somam. Mesma curva e DIA da insulina ativa (insulinOnBoard).
export function bolusSeries({ treatments, from, to, dia, curve = 'nightscout', peak: customPeak = null, stepMin = 5 }) {
    const peak = peakOf(curve, customPeak);
    const hours = effectiveDia(dia, peak);
    const times = [];
    for (let t = from; t <= to; t += stepMin * 60000) times.push(t);

    const doses = (Array.isArray(treatments) ? treatments : [])
        .map(t => ({ insulin: num(t.insulin), at: timeOf(t), smb: isSmb(t) }))
        .filter(d => d.insulin > 0 && d.at <= to && d.at + hours * 3600000 > from)
        .sort((a, b) => a.at - b.at);
    const smb = doses.filter(d => d.smb);
    const groups = doses.filter(d => !d.smb).map(d => ({ kind: 'bolus', insulin: d.insulin, at: d.at, doses: [d] }));
    if (smb.length) groups.push({ kind: 'smb', insulin: Math.round(smb.reduce((sum, d) => sum + d.insulin, 0) * 1000) / 1000, at: smb[0].at, doses: smb });

    // Nunca abaixo de zero: no fim da DIA a curva do Nightscout passa um pouco de zero (-0,00006), e o
    // gráfico empilha valores negativos à parte, desenhando a faixa no chão em vez de por cima das outras
    const iobOf = minutes => Math.max(0, bolusIob(minutes, hours, peak));
    const layers = groups.map(({ doses: list, ...layer }) => ({
        ...layer,
        iob: times.map(t => list.reduce((sum, d) => (t < d.at ? sum : sum + d.insulin * iobOf((t - d.at) / 60000)), 0)),
        activity: times.map(t => Math.max(0, insulinActivity(list.map(d => ({ insulin: d.insulin, at: d.at })), t, hours, peak) * 60))
    }));
    return { times, layers, dia: hours };
}

// Insulina ativa (U) em cada instante de `times`, de doses { at, insulin }, pela curva e DIA da
// insulina ativa. `insulin` pode ser negativa: a basal temporária abaixo da programada "devolve"
// insulina, como os loops contam (IOB da basal líquida).
export function iobCurve({ doses, times, dia, curve = 'nightscout', peak: customPeak = null }) {
    const peak = peakOf(curve, customPeak);
    const hours = effectiveDia(dia, peak);
    const iobOf = minutes => Math.max(0, bolusIob(minutes, hours, peak));
    const sorted = (doses || []).filter(d => d.insulin && isFinite(d.at)).sort((a, b) => a.at - b.at);
    const span = hours * 60 * 60 * 1000;
    let first = 0;
    return times.map(t => {
        while (first < sorted.length && sorted[first].at + span <= t) first++;
        let sum = 0;
        for (let i = first; i < sorted.length && sorted[i].at <= t; i++) sum += sorted[i].insulin * iobOf((t - sorted[i].at) / 60000);
        return sum;
    });
}

// Carboidratos ativos (g) em cada instante de `times`, calculados pelos registros como em
// carbsOnBoard (sem o valor do Nightscout nem do loop). null sem ISF e relação no perfil.
export function cobCurve({ treatments, profile, times, curve = 'nightscout', peak = null }) {
    if (!(num(profile?.isf) > 0 && num(profile?.cr) > 0) || !times.length) return null;
    const from = times[0] - 12 * 60 * 60 * 1000;
    const to = times[times.length - 1];
    const list = (treatments || []).filter(t => { const at = timeOf(t); return at >= from && at <= to && (num(t.carbs) > 0 || num(t.insulin) > 0); });
    return times.map(t => carbsOnBoard({ fromServer: null, deviceStatus: null, treatments: list, profile, curve, peak, now: t }).cob ?? 0);
}

// Fração da insulina ativa de agora que já terá agido daqui a t minutos (0 a 1), pela mesma curva,
// DIA e bolus do gráfico da insulina: 1 − IOB(agora + t) / IOB(agora). null sem bolus agindo agora
// (a insulina ativa do loop pode ser toda de basal temporária, que não está nos registros).
export function insulinActedFraction({ treatments, dia, curve = 'nightscout', peak = null, now = Date.now(), horizonMin = 90, stepMin = 5 }) {
    const series = bolusSeries({ treatments, from: now, to: now + horizonMin * 60000, dia, curve, peak, stepMin });
    const total = series.times.map((_, i) => series.layers.reduce((sum, layer) => sum + layer.iob[i], 0));
    if (!(total[0] > 0)) return null;
    return minutes => {
        const i = Math.min(total.length - 1, Math.max(0, Math.round(minutes / stepMin)));
        return Math.min(1, Math.max(0, 1 - total[i] / total[0]));
    };
}

// COB do loop: OpenAPS/AAPS/Trio (o bloco mais novo entre enacted e suggested) ou Loop
function loopCob(deviceStatus, now) {
    let best = null;
    for (const d of deviceStatus || []) {
        const recordAt = Date.parse(d.created_at) || Number(d.mills);
        const blocks = [d.openaps?.enacted && [d.openaps.enacted, 'COB'], d.openaps?.suggested && [d.openaps.suggested, 'COB'], d.loop?.cob && [d.loop.cob, 'cob']];
        for (const [block, key] of blocks.filter(Boolean)) {
            const value = block[key] === '' || block[key] === null ? NaN : Number(block[key]);
            const at = Date.parse(block.timestamp) || recordAt;
            if (!isFinite(value) || !(at >= now - 10 * 60 * 1000 && at <= now + 5 * 60 * 1000)) continue;
            if (!best || at > best.at) best = { value, at };
        }
    }
    return best && best.value;
}

const LIVER_SENS_RATIO = 8;   // do Nightscout
const CARB_DELAY_MIN = 20;    // a absorção começa 20 min depois da refeição
const DEFAULT_CARBS_HR = 20;  // absorção padrão do editor de perfil do Nightscout

// Carboidratos ativos, nas mesmas fontes do Nightscout (plugin cob): o valor dele, o do loop dos
// últimos 10 min ou, com ISF e relação no perfil, o cálculo pelos registros (cada refeição é
// absorvida a `carbs_hr` g/h depois de 20 min, em fila, e a insulina agindo atrasa a absorção).
// Com a curva 'rapid' ou 'ultra', a insulina agindo vem dela. `profile`: { isf, cr, carbsHr, dia }.
export function carbsOnBoard({ fromServer, deviceStatus, treatments, profile, curve = 'nightscout', peak = null, now = Date.now() }) {
    // curve null: cálculo dos carboidratos (ou da insulina, que ele usa) não escolhido: só o do loop
    if (curve === null) {
        const loop = loopCob(deviceStatus, now);
        return loop !== null ? { cob: loop, source: 'loop' } : { cob: null, source: null, unchosen: true };
    }
    const own = peakOf(curve, peak);
    if (!own && fromServer !== null && fromServer !== undefined) return { cob: fromServer, source: 'nightscout' };
    const loop = loopCob(deviceStatus, now);
    if (loop !== null) return { cob: loop, source: 'loop' };
    if (!(num(profile?.isf) > 0 && num(profile?.cr) > 0) || !Array.isArray(treatments)) return { cob: null, source: null };

    const cr = num(profile.cr);
    const carbsHr = num(profile.carbsHr) > 0 ? num(profile.carbsHr) : DEFAULT_CARBS_HR;
    const dia = effectiveDia(profile.dia, own);
    const list = treatments.map(t => ({ at: timeOf(t), carbs: num(t.carbs), insulin: num(t.insulin) }))
        .filter(t => isFinite(t.at)).sort((a, b) => a.at - b.at);
    const boluses = list.filter(t => t.insulin > 0);
    const MIN = 60 * 1000;

    let total = 0;
    let lastDecayedBy = 0;
    for (const meal of list) {
        if (!(meal.carbs > 0) || meal.at >= now) continue;
        // Como o Nightscout (Date.setMinutes): os minutos somados são truncados
        const minutesLeft = (lastDecayedBy - meal.at) / MIN;
        let decayedBy = meal.at + Math.trunc(Math.max(CARB_DELAY_MIN, minutesLeft) + meal.carbs / (carbsHr / 60)) * MIN;
        let hoursLeft = (decayedBy - now) / (60 * MIN);
        if (hoursLeft > -10) {
            const avgActivity = (insulinActivity(boluses, lastDecayedBy, dia, own) + insulinActivity(boluses, decayedBy, dia, own)) / 2;
            const delayMinutes = Math.round(avgActivity * LIVER_SENS_RATIO * cr / carbsHr * 60);
            if (delayMinutes > 0) {
                decayedBy += delayMinutes * MIN;
                hoursLeft = (decayedBy - now) / (60 * MIN);
            }
        }
        lastDecayedBy = decayedBy;
        total = hoursLeft > 0 ? total + Math.min(meal.carbs, hoursLeft * carbsHr) : 0;
    }
    return { cob: Math.round(total * 10) / 10, source: own ? curve : 'registros', carbsHr };
}

// COB pelo sensor, como o AAPS (sensibilidade oref1, padrões do AAPS 3.3): a cada 5 min,
// desvio = variação da glicose − efeito esperado da insulina (BGI); enquanto houver COB, absorve
// max(desvio, 8 mg/dL) × relação ÷ ISF, das refeições mais antigas para as mais novas, e o que
// sobra depois de 6 h é descartado. Diferenças: sem autosens (ISF do perfil) e só a insulina dos
// bolus (sem basal temporária). `readings`: [{ timeMs, val (mg/dL) }] em ordem.
const STEP_MS = 5 * 60 * 1000;
const MAX_GAP_MS = 30 * 60 * 1000;

function glucoseAt(readings, t) {
    const i = readings.findIndex(r => r.timeMs >= t);
    if (i < 0) return null;
    if (readings[i].timeMs === t) return readings[i].val;
    if (i === 0) return null;
    const a = readings[i - 1];
    const b = readings[i];
    if (b.timeMs - a.timeMs > MAX_GAP_MS) return null;
    return a.val + (b.val - a.val) * (t - a.timeMs) / (b.timeMs - a.timeMs);
}

// Simulação do COB pelo sensor em passos de 5 min, de `first` a `last` (inclusive). `onStep(t, cob)`
// depois de cada passo. Devolve { cob, finish(now) }: finish põe as refeições que ainda não entraram e
// descarta as velhas, como no fim do cálculo de agora.
function runSensorCob({ sorted, meals, boluses, isf, cr, dia, own, minImpact, cutoff, first, last, onStep = null }) {
    const active = []; // { at, remaining }
    let cob = 0;
    let next = 0;      // próxima refeição a entrar
    const dropOld = t => {
        for (const meal of active) {
            if (meal.at + cutoff < t && meal.remaining > 0) { cob -= meal.remaining; meal.remaining = 0; }
        }
        cob = Math.max(cob, 0);
    };
    const enter = t => {
        while (next < meals.length && meals[next].at <= t) {
            active.push({ at: meals[next].at, remaining: meals[next].carbs });
            cob += meals[next++].carbs;
        }
    };
    for (let t = first; t <= last; t += STEP_MS) {
        if (cob > 0) {
            const bg = glucoseAt(sorted, t);
            const before = glucoseAt(sorted, t - STEP_MS);
            const bgi = -insulinActivity(boluses, t, dia, own) * isf * 5;
            // sem leitura (buraco ou antes da primeira): absorve o mínimo, como na falha do AAPS
            const deviation = bg === null || before === null ? -Infinity : (bg - before) - bgi;
            let absorbed = Math.max(deviation, minImpact) * cr / isf;
            cob = Math.max(cob - absorbed, 0);
            for (const meal of active) {
                const used = Math.min(absorbed, meal.remaining);
                meal.remaining -= used;
                absorbed -= used;
            }
        }
        dropOld(t);
        enter(t);
        if (onStep) onStep(t, cob);
    }
    return {
        get cob() { return cob; },
        finish(now) {
            enter(Infinity);
            dropOld(now);
            return cob;
        }
    };
}

function sensorInputs({ readings, treatments, profile, curve, peak }) {
    const isf = num(profile?.isf);
    const cr = num(profile?.cr);
    if (!(isf > 0 && cr > 0) || !Array.isArray(treatments)) return null;
    const own = peakOf(curve, peak);
    const list = treatments.map(t => ({ at: timeOf(t), carbs: num(t.carbs), insulin: num(t.insulin) })).filter(t => isFinite(t.at));
    return {
        isf, cr, own, dia: effectiveDia(profile.dia, own),
        meals: list.filter(t => t.carbs > 0).sort((a, b) => a.at - b.at),
        boluses: list.filter(t => t.insulin > 0),
        sorted: [...(readings || [])].filter(r => isFinite(r.timeMs) && r.val > 0).sort((a, b) => a.timeMs - b.timeMs)
    };
}

export function sensorCarbsOnBoard({ readings, deviceStatus, treatments, profile, curve = 'nightscout', peak = null, now = Date.now(), minImpact = 8, cutoffHours = 6 }) {
    const loop = loopCob(deviceStatus, now);
    if (loop !== null) return { cob: loop, source: 'loop' };
    const input = sensorInputs({ readings, treatments, profile, curve, peak });
    if (!input) return { cob: null, source: null };
    const cutoff = cutoffHours * 60 * 60 * 1000;
    const meals = input.meals.filter(t => t.at <= now && t.at > now - cutoff);
    if (!meals.length) return { cob: 0, source: 'sensor' };
    const { sorted } = input;
    // As leituras precisam cobrir desde a refeição mais antiga ainda ativa
    if (!sorted.length || sorted[0].timeMs > meals[0].at + STEP_MS) return { cob: null, source: null };
    const last = sorted[sorted.length - 1].timeMs;
    const steps = Math.floor((last - meals[0].at) / STEP_MS);
    // Refeições depois da última leitura ainda não começaram a ser absorvidas (entram no finish)
    const run = runSensorCob({ ...input, meals, minImpact, cutoff, first: last - steps * STEP_MS, last });
    return { cob: Math.round(run.finish(now) * 10) / 10, source: 'sensor' };
}

// Curva do COB pelo sensor (o mesmo cálculo de sensorCarbsOnBoard) nos instantes `times`, de 5 em
// 5 min, numa passada só: começa 6 h antes do primeiro instante, para as refeições que ainda contam.
// Sem leitura num trecho, absorve o mínimo (8 mg/dL a cada 5 min). null sem ISF e relação no perfil.
export function sensorCobCurve({ readings, treatments, profile, times, curve = 'nightscout', peak = null, minImpact = 8, cutoffHours = 6 }) {
    if (!times.length) return null;
    const input = sensorInputs({ readings, treatments, profile, curve, peak });
    if (!input) return null;
    const cutoff = cutoffHours * 60 * 60 * 1000;
    const from = times[0];
    const to = times[times.length - 1];
    const meals = input.meals.filter(m => m.at > from - cutoff && m.at <= to);
    if (!meals.length) return times.map(() => 0);
    const first = from - Math.ceil((from - meals[0].at) / STEP_MS) * STEP_MS;
    const values = new Map();
    runSensorCob({ ...input, meals, minImpact, cutoff, first, last: to, onStep: (t, cob) => { if (t >= from) values.set(t, Math.round(cob * 10) / 10); } });
    return times.map(t => values.get(t) ?? 0);
}

// ---------- Efeito dos carboidratos na previsão ----------
// Quanto os carboidratos ativos (`cob`, o valor do card) sobem a glicose até cada minuto à frente
// (mg/dL), na mesma forma escolhida para o COB. Devolve minutos → mg/dL, ou null sem COB ou sem
// ISF e relação. Num backtest com 19 refeições reais (canetas, xDrip), a curva exponencial usada
// antes (o mais rápido logo no minuto zero) previa 75 mg/dL acima do real nos 30 min depois de
// comer; a glicose só começava a subir uns 20 min depois.
const OREF_CARBS_HR = 20;        // oref: assumedCarbAbsorptionRate (g/h)
const OREF_MIN_HOURS = 3;        // oref: remainingCATimeMin
const OREF_REMAINING_CAP = 90;   // oref: remainingCarbsCap (g)

export function carbEffect({ mode, cob, treatments, profile, readings = [], curve = 'nightscout', peak = null, now = Date.now(), horizonMin = 90 }) {
    const isf = num(profile?.isf);
    const cr = num(profile?.cr);
    if (!(cob > 0) || !(isf > 0 && cr > 0)) return null;
    const steps = Math.ceil(horizonMin / 5);
    const values = mode === 'sensor'
        ? sensorCarbSteps({ cob, treatments, profile, readings, curve, peak, now, steps })
        : timeCarbSteps({ cob, treatments, profile, curve, peak, now, steps, isf, cr });
    if (!values) return null;
    return minutes => values[Math.min(steps, Math.max(0, Math.round(minutes / 5)))];
}

// Pelo tempo (Nightscout): o mesmo cálculo do card no futuro — 20 min de espera depois da
// refeição, depois o ritmo do carbs_hr, atrasado pela insulina agindo. A fração que cai do COB
// calculado vale para o COB do card (que pode vir do Nightscout).
function timeCarbSteps({ cob, treatments, profile, curve, peak, now, steps, isf, cr }) {
    const at = minutes => carbsOnBoard({ fromServer: null, deviceStatus: [], treatments, profile, curve: curve ?? 'nightscout', peak, now: now + minutes * 60000 }).cob ?? 0;
    const base = at(0);
    const carbsHr = num(profile.carbsHr) > 0 ? num(profile.carbsHr) : DEFAULT_CARBS_HR;
    const out = [];
    for (let i = 0; i <= steps; i++) {
        // sem refeição registrada no cálculo (COB de outra fonte): absorve no ritmo do carbs_hr
        const fraction = base > 0 ? 1 - at(i * 5) / base : (i * 5) * carbsHr / 60 / cob;
        out.push(cob * Math.min(1, Math.max(0, fraction)) * isf / cr);
    }
    return out;
}

// Pelo sensor, como o oref (AAPS/Trio, determine-basal): o impacto que o sensor mostra agora
// (variação média dos últimos 15 min menos o efeito da insulina) continua e cai em linha reta até
// zero; o que ele não explica entra num triângulo de pelo menos 3 h (20 g/h), que começa em zero.
function sensorCarbSteps({ cob, treatments, profile, readings, curve, peak, now, steps }) {
    const input = sensorInputs({ readings, treatments, profile, curve, peak });
    if (!input) return null;
    const { isf, cr, own, dia, meals, boluses, sorted } = input;
    const g0 = glucoseAt(sorted, now);
    const g15 = glucoseAt(sorted, now - 3 * STEP_MS);
    const delta = g0 === null || g15 === null ? 0 : (g0 - g15) / 3;
    const bgi = -insulinActivity(boluses, now, dia, own) * isf * 5;
    const ci = delta - bgi;                                  // mg/dL a cada 5 min
    const csf = isf / cr;
    const lastMeal = meals.filter(m => m.at <= now).at(-1);
    const ageMin = lastMeal ? (now - lastMeal.at) / 60000 : 0;
    const hours = Math.max(OREF_MIN_HOURS, cob / OREF_CARBS_HR) + 1.5 * ageMin / 60;
    const seen = Math.max(0, ci / 5 * 60 * hours / 2) / csf;  // g que o impacto de agora absorve
    const remaining = Math.min(OREF_REMAINING_CAP, Math.max(0, cob - seen));
    const peakCi = remaining * csf * 5 / 60 / (hours / 2);
    const duration = ci > 0 ? Math.min(hours * 6, cob * csf / ci) : 0; // em passos de 5 min
    const out = [0];
    for (let i = 1; i <= steps; i++) {
        const observed = Math.max(0, Math.max(0, ci) * (1 - i / Math.max(duration * 2, 1)));
        const rest = Math.max(0, Math.min(i, hours * 12 - i) / (hours / 2 * 12) * peakCi);
        out.push(out[i - 1] + observed + rest);
    }
    return out;
}

// Glicose desde a meia-noite: tempo no alvo (%) e média, sem as leituras repetidas por um segundo
// uploader. Sem leituras de hoje: null.
export function glucoseToday(readings, dayStart, { historyOk = true } = {}) {
    // Sem o histórico do dia (falhou ou veio incompleto), as leituras recentes só bastam se já
    // começam antes de 00:00: senão a "média de hoje" seria só das últimas horas
    if (!historyOk && !(readings || []).some(r => r.timeMs <= dayStart)) return null;
    const today = dedupeReadings((readings || []).filter(r => r.timeMs >= dayStart).sort((a, b) => a.timeMs - b.timeMs));
    if (!today.length) return null;
    const s = summarize(today.map(r => r.val));
    return { count: s.count, inRange: s.pct.target, mean: s.mean };
}

// Fase forte de cada dose, para os gráficos da glicose e da insulina: a curva de uma dose tem sempre a mesma forma
// (só a altura muda com as unidades), então a fase forte (ação ≥ `fraction` do pico) e o pico ficam
// a distâncias fixas do bolus. Mesma curva, pico e DIA do gráfico da insulina. Só os bolus de quem
// usa: os microbolus do loop e os bolus automáticos (Loop) ficam de fora. Doses tomadas até `to`
// cuja fase forte ainda não tinha terminado em `from` (o pico pode cair fora do período). Devolve [{ at, insulin, peakAt, from, to }] em ordem de tempo.
export function doseActionWindows({ treatments, from, to, dia, curve = 'nightscout', peak: customPeak = null, fraction = 0.7 }) {
    const peak = peakOf(curve, customPeak);
    const hours = effectiveDia(dia, peak);
    const shape = [];
    for (let m = 0; m <= hours * 60; m++) shape.push(peak ? exponentialBolusActivity(m, hours, peak) : nightscoutBolusActivity(m, hours));
    let top = 0;
    for (let m = 1; m < shape.length; m++) if (shape[m] > shape[top]) top = m;
    let a = top, b = top;
    while (a > 0 && shape[a - 1] >= fraction * shape[top]) a--;
    while (b + 1 < shape.length && shape[b + 1] >= fraction * shape[top]) b++;
    const MIN = 60000;
    return (Array.isArray(treatments) ? treatments : [])
        .filter(t => num(t.insulin) > 0 && !isSmb(t) && t.automatic !== true)
        .map(t => ({ at: timeOf(t), insulin: num(t.insulin) }))
        .filter(d => isFinite(d.at) && d.at <= to && d.at + b * MIN >= from)
        .sort((x, y) => x.at - y.at)
        .map(d => ({ ...d, peakAt: d.at + top * MIN, from: d.at + a * MIN, to: d.at + b * MIN }));
}

// Junta os intervalos que se encostam ou se sobrepõem ({ from, to }), para desenhar um retângulo só
export function mergeSpans(windows) {
    const out = [];
    for (const w of [...windows].sort((x, y) => x.from - y.from)) {
        const last = out[out.length - 1];
        if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
        else out.push({ from: w.from, to: w.to });
    }
    return out;
}

// Fases que ainda valem agora: a que está acontecendo e as que vêm pela frente (o bolus já foi
// tomado, a ação forte ainda não começou). A que já terminou sai do gráfico da glicose.
export function pendingActionWindows(windows, now) {
    return windows.filter(w => w.to >= now);
}

// Período de atenção de cada dose, no gráfico da glicose: de quando a pessoa costuma ver a insulina
// começar a agir (`startMin` depois do bolus) até o fim da ação forte. O começo é uma observação dela,
// não o pico: não entra em nenhuma conta. Fora dos limites, vale o padrão.
export const ATTENTION_START_MIN = 45;
export const ATTENTION_RANGE = Object.freeze({ min: 15, max: 90 });
export function attentionStart(minutes) {
    const m = Math.round(Number(minutes));
    return m >= ATTENTION_RANGE.min && m <= ATTENTION_RANGE.max ? m : ATTENTION_START_MIN;
}
export const attentionWindows = (windows, startMin = null) =>
    windows.map(w => ({ ...w, from: Math.min(w.to, w.at + attentionStart(startMin) * 60000) }));

// O período de atenção que vale agora (doses próximas juntas) ou o próximo; null se todos terminaram
export const attentionSpan = (windows, now) => mergeSpans(windows).find(span => span.to >= now) ?? null;

// A fase que interessa agora: a que está acontecendo, senão a próxima, senão a última que passou
export function currentActionWindow(windows, now) {
    return windows.find(w => w.from <= now && w.to >= now) || windows.find(w => w.from > now) || windows[windows.length - 1] || null;
}
