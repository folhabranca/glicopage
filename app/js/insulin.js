// Insulina diária (basal + bolus) e carboidratos por dia (puro, sem DOM): testado em tests/insulin.test.js.
//
// Basal ENTREGUE, minuto a minuto, no fuso do paciente:
//  1. taxa programada: perfil vigente (histórico de /api/v1/profile.json por startDate) com a troca
//     de perfil ativa ("Profile Switch": percentage, timeshift em horas, duration em min — 0 =
//     permanente; profileJson do AAPS é usado diretamente). Uma troca temporária, ao terminar, volta
//     à última permanente. Canetas (MDI) e bomba sem loop: a basal é a programada no perfil;
//  2. basal temporária ("Temp Basal") substitui a programada: `absolute`, senão `percent` sobre a
//     programada (−50 = metade), senão `rate`; duration 0 cancela; uma nova encerra a anterior;
//  3. "Suspend Pump" até o "Resume Pump" seguinte: taxa 0.
// Canetas com a insulina de ação longa registrada (basalInjection, ex.: Tresiba pelo xDrip) e sem
// temporárias: a basal do dia com dose registrada é a injetada (nos outros, a do perfil).
// Sem basal no perfil e sem temporárias, a basal é null (não disponível) — nunca zero silencioso.
//
// Bolus: todo tratamento com `insulin` > 0; "Combo Bolus" usa `enteredinsulin` (inclui a parte
// estendida). SMB (AAPS `isSMB`, Trio `type: 'SMB'`) soma no bolus e também em `smb`.
// Duplicatas (mesmo tipo e valor com menos de 1 min de diferença, dois uploaders) contam uma vez.
//
// Médias: só dias completos com algum tratamento registrado. A basal do perfil sozinha não conta
// como registro: um dia de caneta sem bolus lançado provavelmente é falta de registro.
// O relatório descreve o que foi registrado; não sugere doses.
import { num as toNumber, timeOf, isSmb } from './treatment.js';


const MIN = 60 * 1000;
const DAY_SECS = 24 * 60 * 60;

const num = v => toNumber(v, null);

// Programação do perfil pré-ordenada → taxa num horário (segundos desde a meia-noite)
function compileSchedule(schedule) {
    if (!Array.isArray(schedule) || !schedule.length) return null;
    const blocks = schedule.map(item => {
        let secs = Number(item.timeAsSeconds);
        if (!isFinite(secs)) {
            const [h, m] = String(item.time || '00:00').split(':').map(Number);
            secs = (h || 0) * 3600 + (m || 0) * 60;
        }
        return { secs, value: num(item.value) };
    }).filter(b => b.value !== null).sort((a, b) => a.secs - b.secs);
    if (!blocks.length) return null;
    return secs => {
        let value = blocks[blocks.length - 1].value; // antes do 1º bloco vale o último (virada do dia)
        for (const b of blocks) {
            if (b.secs <= secs) value = b.value;
            else break;
        }
        return value;
    };
}

function parseProfileJson(json) {
    if (!json) return null;
    if (typeof json === 'object') return json;
    try {
        return JSON.parse(json);
    } catch {
        return null;
    }
}

// Remove envios duplicados: mesmo tipo e mesmo valor com menos de 1 min de diferença
function dedupe(list, valueOf) {
    const out = [];
    const sorted = [...list].sort((a, b) => a.time - b.time);
    for (const item of sorted) {
        let dup = false;
        for (let i = out.length - 1; i >= 0 && item.time - out[i].time < MIN; i--) {
            if (out[i].type === item.type && valueOf(out[i]) === valueOf(item)) dup = true;
        }
        if (!dup) out.push(item);
    }
    return out;
}

// Por dia: basal (entregue), scheduled (programada no perfil), tempExtra e tempCut (o que as
// temporárias e suspensões acrescentaram ou tiraram da programada: basal = scheduled + tempExtra −
// tempCut; null sem basal no perfil), bolus, smb, carbs, meals, protein e fat.
// timelineStepMin: devolve também `timeline`, a basal programada e a entregue a cada N minutos
// (U/h, `scheduled` null sem perfil), para o gráfico de um dia.
export function dailyInsulin({ treatments, profiles, startMs, endMs, clock, timelineStepMin = 0 }) {
    const items = (Array.isArray(treatments) ? treatments : [])
        .map(t => ({ t, time: timeOf(t), type: t.eventType || '' }))
        .filter(x => isFinite(x.time) && x.time <= endMs);

    // ---------- perfis ----------
    const docs = (Array.isArray(profiles) ? profiles : [])
        .filter(d => d && d.store)
        .map(d => ({ d, from: Date.parse(d.startDate || d.created_at) || -Infinity }))
        .sort((a, b) => a.from - b.from);
    const compiled = new Map(); // perfil (objeto) → função de taxa
    const rateFn = profile => {
        if (!profile) return null;
        if (!compiled.has(profile)) compiled.set(profile, compileSchedule(profile.basal));
        return compiled.get(profile);
    };

    const switches = items.filter(x => x.type === 'Profile Switch').map(x => {
        const duration = num(x.t.duration) || 0;
        return {
            time: x.time,
            end: duration > 0 ? x.time + duration * MIN : Infinity,
            permanent: !(duration > 0),
            name: x.t.profile,
            json: parseProfileJson(x.t.profileJson),
            pct: num(x.t.percentage) ?? 100,
            shift: num(x.t.timeshift) ?? 0
        };
    }).sort((a, b) => a.time - b.time);

    // ---------- basais temporárias e suspensões ----------
    const pumpEvents = items.filter(x => ['Temp Basal', 'Suspend Pump', 'Resume Pump'].includes(x.type))
        .sort((a, b) => a.time - b.time);
    const hasTemp = pumpEvents.length > 0;

    // ---------- dias do período ----------
    const days = [];
    const byKey = new Map();
    for (let dayStart = clock.startOfDay(startMs); dayStart <= endMs;) {
        const p = clock.parts(dayStart);
        const next = clock.midnight(p.year, p.month, p.day + 1);
        const key = clock.dayKey(dayStart);
        const day = {
            key, label: clock.dayLabel(dayStart), shortLabel: clock.shortDayLabel(dayStart),
            basal: 0, basalInjected: 0, bolus: 0, smb: 0, carbs: 0, meals: 0, protein: 0, fat: 0,
            // basal programada e o que as temporárias (e suspensões) acrescentaram ou cortaram dela
            scheduled: 0, tempExtra: 0, tempCut: 0,
            partial: dayStart < startMs || next - 1 > endMs,
            hasRecords: false
        };
        days.push(day);
        byKey.set(key, day);
        dayStart = next;
    }
    const dayOf = ms => byKey.get(clock.dayKey(ms));

    // ---------- basal, minuto a minuto ----------
    let docIdx = -1;
    let swIdx = 0;
    let lastPerm = null;
    let activeTemp = null;
    let evIdx = 0;
    let temp = null;
    let suspended = false;
    let anyScheduled = false;
    const timeline = [];
    const sampleEvery = timelineStepMin > 0 ? timelineStepMin * MIN : 0;
    for (let t = startMs; t <= endMs; t += MIN) {
        while (docIdx + 1 < docs.length && docs[docIdx + 1].from <= t) docIdx++;
        while (swIdx < switches.length && switches[swIdx].time <= t) {
            const s = switches[swIdx++];
            if (s.permanent) {
                lastPerm = s;
                activeTemp = null;
            } else {
                activeTemp = s;
            }
        }
        if (activeTemp && t >= activeTemp.end) activeTemp = null;
        const sw = activeTemp || lastPerm;
        while (evIdx < pumpEvents.length && pumpEvents[evIdx].time <= t) {
            const e = pumpEvents[evIdx++];
            if (e.type === 'Suspend Pump') suspended = true;
            else if (e.type === 'Resume Pump') suspended = false;
            else temp = (num(e.t.duration) || 0) > 0 ? { t: e.t, end: e.time + num(e.t.duration) * MIN } : null;
        }
        if (temp && t >= temp.end) temp = null;

        // taxa programada
        let scheduled = null;
        const doc = (docIdx >= 0 ? docs[docIdx] : docs[0])?.d;
        const profile = sw?.json || (doc && (doc.store[sw?.name] || doc.store[doc.defaultProfile] || Object.values(doc.store)[0]));
        const fn = rateFn(profile);
        if (fn) {
            const p = clock.parts(t);
            const secs = ((p.hour * 3600 + p.minute * 60 - (sw?.shift || 0) * 3600) % DAY_SECS + DAY_SECS) % DAY_SECS;
            scheduled = fn(secs) * (sw ? sw.pct : 100) / 100;
            anyScheduled = true;
        }

        let rate = scheduled ?? 0;
        if (suspended) rate = 0;
        else if (temp) {
            const abs = num(temp.t.absolute);
            const pct = num(temp.t.percent);
            if (abs !== null) rate = abs;
            else if (pct !== null) rate = (scheduled ?? 0) * (1 + pct / 100);
            else rate = num(temp.t.rate) ?? rate;
        }
        const day = dayOf(t);
        if (day) {
            const given = Math.max(0, rate);
            day.basal += given / 60;
            if (scheduled !== null) {
                day.scheduled += scheduled / 60;
                if (given > scheduled) day.tempExtra += (given - scheduled) / 60;
                else day.tempCut += (scheduled - given) / 60;
            }
        }
        if (sampleEvery && (t - startMs) % sampleEvery === 0) timeline.push({ t, scheduled, rate: Math.max(0, rate), temp: Boolean(temp) && !suspended, suspended });
    }
    // basal por caneta: as doses de insulina de ação longa registradas (basalInjection, separada do
    // bolus em normalizeTreatment). Com elas e sem basais temporárias, a basal do dia com dose
    // registrada é a injetada; dia sem dose fica com a do perfil (ou sem basal, se o perfil não tem)
    const injections = dedupe(items.filter(x => x.time >= startMs && num(x.t.basalInjection) > 0), x => num(x.t.basalInjection));
    for (const x of injections) {
        const day = dayOf(x.time);
        if (day) day.basalInjected += num(x.t.basalInjection);
    }
    const byInjection = !hasTemp && injections.length > 0;
    const profileSource = hasTemp ? 'profile+temp' : anyScheduled ? 'profile' : null;
    const basalSource = byInjection ? (anyScheduled ? 'profile+injections' : 'injections') : profileSource;

    // ---------- bolus e carboidratos ----------
    const inPeriod = items.filter(x => x.time >= startMs);
    const insulinOf = x => {
        const combo = x.type === 'Combo Bolus' ? num(x.t.enteredinsulin) : null;
        return combo !== null && combo > 0 ? combo : num(x.t.insulin);
    };
    const boluses = dedupe(inPeriod.filter(x => insulinOf(x) > 0), insulinOf);
    const carbs = dedupe(inPeriod.filter(x => num(x.t.carbs) > 0), x => num(x.t.carbs));
    for (const x of boluses) {
        const day = dayOf(x.time);
        if (!day) continue;
        const u = insulinOf(x);
        day.bolus += u;
        if (x.t.isSMB === true || x.t.type === 'SMB') day.smb += u;
    }
    for (const x of carbs) {
        const day = dayOf(x.time);
        if (!day) continue;
        day.carbs += num(x.t.carbs);
        day.meals++;
    }
    // proteína e gordura (Careportal, AAPS): no mesmo registro dos carboidratos ou sozinhas
    const macro = key => dedupe(inPeriod.filter(x => num(x.t[key]) > 0), x => num(x.t[key]));
    for (const key of ['protein', 'fat']) {
        for (const x of macro(key)) {
            const day = dayOf(x.time);
            if (day) day[key] += num(x.t[key]);
        }
    }
    for (const x of [...boluses, ...carbs, ...injections, ...pumpEvents.filter(e => e.time >= startMs)]) {
        const day = dayOf(x.time);
        if (day) day.hasRecords = true;
    }

    for (const d of days) {
        if (byInjection && d.basalInjected > 0) d.basal = d.basalInjected;
        else if (profileSource === null) d.basal = null;
        if (!anyScheduled) d.scheduled = d.tempExtra = d.tempCut = null;
        d.total = d.basal === null ? null : d.basal + d.bolus;
        d.basalPct = d.total ? (d.basal / d.total) * 100 : null;
    }

    // ---------- médias ----------
    const complete = days.filter(d => !d.partial && d.hasRecords);
    const withCarbs = days.filter(d => !d.partial && d.carbs > 0);
    const avg = (list, key) => (list.length ? list.reduce((a, d) => a + d[key], 0) / list.length : null);
    const basalDays = complete.filter(d => d.basal !== null);
    const average = {
        days: complete.length,
        basal: basalSource === null ? null : avg(basalDays, 'basal'),
        bolus: avg(complete, 'bolus'),
        smb: avg(complete, 'smb'),
        carbs: avg(withCarbs, 'carbs'),
        meals: avg(withCarbs, 'meals'),
        protein: avg(withCarbs, 'protein'),
        fat: avg(withCarbs, 'fat'),
        scheduled: anyScheduled ? avg(complete, 'scheduled') : null,
        tempExtra: anyScheduled ? avg(complete, 'tempExtra') : null,
        tempCut: anyScheduled ? avg(complete, 'tempCut') : null
    };
    average.total = average.basal === null || average.bolus === null ? null : average.basal + average.bolus;
    average.basalPct = average.total ? (average.basal / average.total) * 100 : null;

    return {
        days,
        average,
        basalSource,
        hasInsulin: basalSource !== null || boluses.length > 0,
        basalInjections: injections.length,
        hasCarbs: carbs.length > 0,
        ...(sampleEvery ? { timeline: profileSource === null ? [] : timeline } : {})
    };
}

// Sistema de loop pelos registros do período: quem os enviou (enteredBy) e se há basais temporárias
// e microbolus automáticos. { name: 'AAPS'|'Trio'|'iAPS'|'Loop'|'OpenAPS'|null, tempBasals, smb }
// ou null quando não há sinal de loop (nem basal temporária, nem SMB, nem uploader conhecido).
const LOOPS = [[/androidaps|\baaps\b/i, 'AAPS'], [/trio/i, 'Trio'], [/iaps/i, 'iAPS'], [/^loop|loop:\/\//i, 'Loop'], [/openaps/i, 'OpenAPS']];
export function detectLoop(treatments) {
    const counts = new Map();
    let tempBasals = 0, smb = 0;
    for (const t of Array.isArray(treatments) ? treatments : []) {
        if (t.eventType === 'Temp Basal') tempBasals++;
        if (isSmb(t)) smb++;
        const by = typeof t.enteredBy === 'string' ? t.enteredBy : '';
        const hit = LOOPS.find(([re]) => re.test(by));
        if (hit) counts.set(hit[1], (counts.get(hit[1]) || 0) + 1);
    }
    const name = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    if (!name && !tempBasals && !smb) return null;
    return { name, tempBasals, smb };
}

// Tipo de tratamento no período, como o cabeçalho do AGP ("Multiple daily injection"), deduzido dos
// registros: loop pelas basais temporárias, microbolus ou o nome do loop (detectLoop); bomba pelas
// trocas de cânula, de bateria e de reservatório, suspensões e bolus estendidos; senão, com doses de
// insulina, canetas (ou seringas). `insulins`: nomes registrados pelo xDrip (insulinInjections) ou
// em `insulinType`, do mais usado para o menos. Sem nenhuma dose: kind null.
const PUMP_EVENTS = new Set(['Site Change', 'Pump Battery Change', 'Insulin Change', 'Suspend Pump', 'Resume Pump', 'Combo Bolus']);
export function detectTherapy(treatments) {
    const list = Array.isArray(treatments) ? treatments : [];
    const loop = detectLoop(list);
    let doses = 0, pump = 0;
    const names = new Map();
    const addName = (name, n = 1) => {
        const key = typeof name === 'string' ? name.trim() : '';
        if (key) names.set(key, (names.get(key) || 0) + n);
    };
    for (const t of list) {
        const insulin = toNumber(t.insulin);
        if (insulin > 0 || toNumber(t.basalInjection) > 0) doses++;
        if (PUMP_EVENTS.has(t.eventType) || (insulin > 0 && toNumber(t.duration) > 0)) pump++;
        if (typeof t.insulinInjections === 'string' && t.insulinInjections) {
            try {
                for (const item of JSON.parse(t.insulinInjections)) addName(item?.insulin);
            } catch { /* texto que não é a lista do xDrip */ }
        } else if (insulin > 0 || toNumber(t.basalInjection) > 0) addName(t.insulinType);
    }
    const insulins = [...names].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    const kind = loop ? 'loop' : pump ? 'pump' : doses ? 'pens' : null;
    return { kind, loopName: loop?.name ?? null, insulins };
}
