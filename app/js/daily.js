// Aba "Diário" (puro, sem DOM: testado em tests/daily.test.js e tests/day_chart.test.js): os dias do
// período, o resumo de um dia, os eventos registrados nele e as curvas e marcas do gráfico do dia.
// Tudo no fuso do paciente (clock).
import { summarize, cgmEvents, detectInterval, sensorCoverage } from './stats.js';
import { num as toNumber, timeOf, isSmb } from './treatment.js';
import { iobCurve, cobCurve, sensorCobCurve } from './today.js';
import { isSiteLink, isSensorMark, ownNotes } from './sites.js';
import { dec, decAuto } from './units.js';
import { t, K } from './i18n.js';

const MIN = 60 * 1000;

// Dias civis de `from` a `to` (inclusive), inteiros: [{ key, label, weekday, start, end }]
export function daysInRange(from, to, clock) {
    const list = [];
    for (let start = clock.startOfDay(from); start <= to;) {
        const p = clock.parts(start);
        const next = clock.midnight(p.year, p.month, p.day + 1);
        list.push({ key: clock.dayKey(start), label: clock.dayLabel(start), shortLabel: clock.shortDayLabel(start), weekday: p.weekday, start, end: next - 1 });
        start = next;
    }
    return list;
}

const num = v => toNumber(v, null);

// Eventos do dia para a lista: anotações, trocas (sensor, cânula, perfil), exercício, alvo
// temporário e suspensões da bomba. Bolus, carboidratos e basais temporárias ficam nos gráficos.
// Cada função dá { text, minutes }: o texto sem a duração (a faixa do gráfico usa assim) e a
// duração em minutos (a lista junta: "Exercício por 30 min").
const minutesOf = tr => (num(tr.duration) ? Math.round(num(tr.duration)) : 0);
// O Glucy diz a intensidade do exercício (light, moderate, intense)
const EXERCISE = { light: K('event.exerciseLight'), moderate: K('event.exerciseModerate'), intense: K('event.exerciseIntense') };
const exerciseText = tr => (Object.hasOwn(EXERCISE, tr.intensity) ? t(EXERCISE[tr.intensity]) : t('event.exercise'));
const EVENT_TEXT = {
    'Note': () => ({ text: t('event.note') }),
    'Announcement': () => ({ text: t('event.announcement') }),
    'Question': () => ({ text: t('event.question') }),
    'Exercise': tr => ({ text: exerciseText(tr), minutes: minutesOf(tr) }),
    'Sensor Change': () => ({ text: t('event.sensorChange') }),
    'Sensor Start': () => ({ text: t('event.sensorStart') }),
    'Site Change': () => ({ text: t('event.siteChange') }),
    'Insulin Change': () => ({ text: t('event.insulinChange') }),
    'Pump Battery Change': () => ({ text: t('event.batteryChange') }),
    'Profile Switch': tr => {
        const name = tr.profile || t('event.profileNoName');
        const pct = num(tr.percentage);
        return { text: pct !== null && pct !== 100 ? t('event.profileSwitchPct', { name, pct }) : t('event.profileSwitch', { name }), minutes: minutesOf(tr) };
    },
    'Temporary Target': tr => {
        const low = num(tr.targetBottom);
        const high = num(tr.targetTop);
        if (!num(tr.duration)) return { text: t('event.targetEnd') };
        if (low === null) return { text: t('event.target'), minutes: minutesOf(tr) };
        const range = high !== null && high !== low ? `${Math.round(low)}–${Math.round(high)}` : String(Math.round(low));
        return { text: t('event.targetRange', { range }), minutes: minutesOf(tr) };
    },
    'Temporary Override': tr => ({ text: tr.reason ? t('event.overrideReason', { reason: tr.reason }) : t('event.override'), minutes: minutesOf(tr) }),
    'OpenAPS Offline': tr => ({ text: t('event.loopOff'), minutes: minutesOf(tr) }),
    'Suspend Pump': () => ({ text: t('event.pumpSuspended') }),
    'Resume Pump': () => ({ text: t('event.pumpResumed') }),
    // o valor vai em `glucose` (mg/dL): a tela formata na unidade escolhida
    'BG Check': () => ({ text: t('event.bgCheck') })
};

// Texto do evento para a lista, com a duração: "Exercício por 30 min"
function eventText(tr) {
    // basal da caneta (insulina de ação longa, separada do bolus em normalizeTreatment)
    if (num(tr.basalInjection) > 0) {
        const basal = tr.basalInsulin
            ? t('event.basalInjectionNamed', { name: tr.basalInsulin, units: decAuto(num(tr.basalInjection)) })
            : t('event.basalInjection', { units: decAuto(num(tr.basalInjection)) });
        const other = EVENT_TEXT[tr.eventType]?.(tr)?.text;
        return other ? `${other} · ${basal}` : basal;
    }
    const e = EVENT_TEXT[tr.eventType]?.(tr);
    if (!e) return '';
    return e.minutes ? t('event.withMinutes', { text: e.text, min: e.minutes }) : e.text;
}

export function dayEvents(treatments, from, to) {
    const out = [];
    for (const tr of treatments || []) {
        const time = timeOf(tr);
        if (!(time >= from && time <= to)) continue;
        const text = eventText(tr);
        const notes = typeof tr.notes === 'string' ? tr.notes.trim() : '';
        // uma anotação solta em qualquer tratamento (ex.: bolus com observação) também aparece
        if (!text && !notes) continue;
        // glicemia de dedo em mmol/L (campo units do Careportal) vira mg/dL, como o resto do app
        const glucose = tr.eventType === 'BG Check' && num(tr.glucose) !== null ? num(tr.glucose) * (/mmol/i.test(tr.units || '') ? 18 : 1) : null;
        // sem texto próprio (ex.: bolus com observação): "Observação", e a nota é o que vale
        out.push({ time, type: tr.eventType || '', text: text || t('event.remark'), plain: !text, notes, glucose, duration: num(tr.duration) || 0 });
    }
    return out.sort((a, b) => a.time - b.time);
}

// Tratamentos repetidos (dois uploaders mandam o mesmo bolus): mesmo tipo, insulina e carboidratos
// a menos de 1 min um do outro contam uma vez, como no cálculo da insulina diária
export function dedupeTreatments(treatments) {
    const list = (Array.isArray(treatments) ? treatments : [])
        .map(t => ({ t, time: timeOf(t) }))
        .sort((a, b) => a.time - b.time);
    const out = [];
    const last = new Map();
    for (const { t, time } of list) {
        const key = `${t.eventType || ''}|${num(t.insulin) ?? ''}|${num(t.carbs) ?? ''}|${num(t.basalInjection) ?? ''}|${t.isSMB === true}`;
        const previous = last.get(key);
        if (previous !== undefined && isFinite(time) && time - previous < MIN) continue;
        last.set(key, time);
        out.push(t);
    }
    return out;
}

// Resumo de um dia: faixas, média, CV, uso do sensor, hipoglicemias e insulina/carboidratos (do
// dailyInsulin, já calculado para a janela). `insulinDay` pode faltar (sem tratamentos).
// `now`: o dia de hoje só conta o uso do sensor até agora
export function daySummary({ readings, day, insulinDay = null, now = Date.now() }) {
    const values = readings.map(r => r.val);
    const s = summarize(values);
    const intervalMs = readings.length > 1 ? detectInterval(readings) : 5 * MIN;
    const events = readings.length ? cgmEvents(readings, intervalMs) : null;
    return {
        readings: values.length,
        coverage: values.length ? sensorCoverage(readings, day.start, Math.min(day.end, now), intervalMs) : 0,
        mean: values.length ? s.mean : null,
        cv: values.length > 1 ? s.cv : null,
        min: values.length ? s.min : null,
        max: values.length ? s.max : null,
        pct: values.length ? s.pct : null,
        hypo: events ? events.hypo.length : 0,
        hypoLevel2: events ? events.hypoLevel2.length : 0,
        insulin: insulinDay
    };
}

// ---------- Dias em detalhe na impressão do relatório ----------

// Dias que valem mostrar ao médico, em ordem de importância: hipoglicemia grave (< 54), o pior dia em
// tempo no alvo (abaixo de 70%, com sensor em pelo menos 70% do dia) e o de mais hipoglicemias.
// `list`: [{ key, s: daySummary }]. Devolve [{ key, kind: 'hypo2'|'lowTir'|'hypo', count|tir }]
export function suggestDays(list, { max = 4 } = {}) {
    const out = [];
    const taken = new Set();
    const add = item => {
        if (out.length >= max || taken.has(item.key)) return;
        taken.add(item.key);
        out.push(item);
    };
    const valid = list.filter(d => d.s?.pct);
    [...valid].filter(d => d.s.hypoLevel2 > 0)
        .sort((a, b) => b.s.hypoLevel2 - a.s.hypoLevel2 || b.s.pct.veryLow - a.s.pct.veryLow)
        .slice(0, Math.max(1, max - 1))
        .forEach(d => add({ key: d.key, kind: 'hypo2', count: d.s.hypoLevel2 }));
    const worst = valid.filter(d => d.s.coverage >= 70 && d.s.pct.target < 70).sort((a, b) => a.s.pct.target - b.s.pct.target)[0];
    if (worst) add({ key: worst.key, kind: 'lowTir', tir: Math.round(worst.s.pct.target) });
    const hypos = valid.filter(d => d.s.hypo >= 2 && !taken.has(d.key)).sort((a, b) => b.s.hypo - a.s.hypo)[0];
    if (hypos) add({ key: hypos.key, kind: 'hypo', count: hypos.s.hypo });
    return out;
}

// Dias candidatos no diálogo de impressão, em ordem de data: os marcados no Diário (sempre
// incluídos, até serem desmarcados) e os sugeridos (incluídos, menos os que a pessoa tirou)
export function printDayList({ keys, marked = [], suggestions = [], skipped = [] }) {
    const inPeriod = new Set(keys);
    const isMarked = new Set(marked);
    const skip = new Set(skipped);
    const byKey = new Map(suggestions.map(s => [s.key, s]));
    const all = new Set([...marked.filter(k => inPeriod.has(k)), ...byKey.keys()]);
    return [...all].sort().map(key => ({
        key,
        marked: isMarked.has(key),
        suggestion: byKey.get(key) || null,
        checked: isMarked.has(key) || !skip.has(key)
    }));
}

// Escolhas do diálogo de volta para o que fica guardado: desmarcar um dia marcado tira a marca;
// desmarcar um sugerido o põe em `skipped`; marcar de novo um sugerido o tira de lá
export function applyDayChoices({ marked = [], skipped = [] }, rows) {
    const nextMarked = new Set(marked);
    const nextSkipped = new Set(skipped);
    for (const r of rows) {
        if (r.marked && !r.checked) nextMarked.delete(r.key);
        if (!r.marked && r.suggestion) {
            if (r.checked) nextSkipped.delete(r.key);
            else nextSkipped.add(r.key);
        }
    }
    return { marked: [...nextMarked], skipped: [...nextSkipped] };
}

// ---------- Gráfico de um dia ----------

// Eventos com duração viram faixas no gráfico; os outros, marcas num horário
const SPAN_KINDS = { 'Exercise': 'exercise', 'Temporary Target': 'target', 'Temporary Override': 'override', 'OpenAPS Offline': 'offline', 'Profile Switch': 'profile' };

// O que se desenha por cima da glicose de um dia (de `from` a `to`):
//  - spans: [{ from, to, text, kind }] eventos com duração (exercício, alvo temporário, override,
//    loop desligado, troca de perfil temporária, bomba suspensa até ser retomada), cortados no dia;
//    os que começaram antes e ainda valiam entram também;
//  - marks: [{ time, text }] trocas, anotações e outros eventos pontuais;
//  - bg: [{ time, glucose }] glicemias de dedo (mg/dL).
export function dayMarks(treatments, from, to) {
    const spans = [];
    const marks = [];
    const bg = [];
    const list = (Array.isArray(treatments) ? treatments : []).map(tr => ({ tr, time: timeOf(tr) })).filter(x => isFinite(x.time) && x.time <= to)
        .sort((a, b) => a.time - b.time);
    let suspendedAt = null;
    for (const { tr, time } of list) {
        if (tr.eventType === 'Suspend Pump') { if (suspendedAt === null) suspendedAt = time; continue; }
        if (tr.eventType === 'Resume Pump') {
            if (suspendedAt !== null && time >= from) spans.push({ from: Math.max(from, suspendedAt), to: Math.min(to, time), text: t('event.pumpSuspended'), kind: 'suspend' });
            suspendedAt = null;
            continue;
        }
        const kind = SPAN_KINDS[tr.eventType];
        const minutes = num(tr.duration);
        if (kind && minutes > 0) {
            const end = time + minutes * MIN;
            if (end >= from) spans.push({ from: Math.max(from, time), to: Math.min(to, end), text: EVENT_TEXT[tr.eventType](tr).text, kind });
        }
    }
    if (suspendedAt !== null) spans.push({ from: Math.max(from, suspendedAt), to, text: t('event.pumpSuspended'), kind: 'suspend' });
    // O local da aplicação e o do sensor são textos longos, um por dose: no gráfico se cobriam uns aos
    // outros. Ficam só em "Registros do dia"; a anotação da pessoa na mesma dose continua no gráfico.
    const noted = list.map(x => x.tr).filter(tr => !isSiteLink(tr) && !isSensorMark(tr)).map(tr => ({ ...tr, notes: ownNotes(tr) }));
    for (const e of dayEvents(noted, from, to)) {
        if (e.glucose !== null) { bg.push({ time: e.time, glucose: e.glucose }); continue; }
        // os de duração já são faixas
        if (['Suspend Pump', 'Resume Pump'].includes(e.type)) continue;
        if (SPAN_KINDS[e.type] && e.duration > 0) continue;
        marks.push({ time: e.time, text: e.notes ? (e.type === 'Note' || e.plain ? e.notes : t('event.withNotes', { text: e.text, notes: e.notes })) : e.text });
    }
    return { spans: spans.filter(s => s.to > s.from), marks, bg };
}

// Insulina ativa do dia, de `stepMin` em `stepMin` minutos (de `from` a `to`): dos bolus (sem os SMB,
// que entram com a basal) e da basal líquida (temporárias e SMB acima ou abaixo da programada, a
// partir de `timeline` de dailyInsulin). { times, bolus, basal, total } em U.
export function dayInsulinSeries({ treatments, timeline, from, to, dia, curve = 'nightscout', peak = null, stepMin = 5 }) {
    const times = [];
    for (let t = from; t <= to; t += stepMin * MIN) times.push(t);
    // o que ainda age no começo do dia vem de até 12 h antes (a maior DIA usada)
    const since = from - 12 * 60 * MIN;
    const doses = [];
    const smb = [];
    for (const t of Array.isArray(treatments) ? treatments : []) {
        const at = timeOf(t);
        const units = t.eventType === 'Combo Bolus' && num(t.enteredinsulin) > 0 ? num(t.enteredinsulin) : num(t.insulin);
        if (!(units > 0) || !(at >= since) || at > to) continue;
        (isSmb(t) ? smb : doses).push({ at, insulin: units });
    }
    // basal líquida: cada passo da linha do tempo é uma dose (pode ser negativa)
    const net = [];
    const line = Array.isArray(timeline) ? timeline : [];
    for (let i = 0; i < line.length; i++) {
        const p = line[i];
        if (p.scheduled === null || p.t < since || p.t > to) continue;
        const step = i + 1 < line.length ? line[i + 1].t - p.t : stepMin * MIN;
        const units = (p.rate - p.scheduled) * step / (60 * MIN);
        if (units) net.push({ at: p.t, insulin: units });
    }
    const opts = { times, dia, curve, peak };
    const bolus = iobCurve({ doses, ...opts });
    const basal = iobCurve({ doses: [...net, ...smb], ...opts });
    return { times, bolus, basal, total: times.map((_, i) => bolus[i] + basal[i]) };
}

// Carboidratos ativos do dia (g), de 5 em 5 minutos, no modo escolhido para o COB: 'time' (pelo tempo,
// como o Nightscout) ou 'sensor' (pela glicose, como o AAPS; `readings` de preferência desde 6 h antes
// do dia, para as refeições da véspera). null sem ISF e relação no perfil.
export function dayCobSeries({ treatments, profile, from, to, curve = 'nightscout', peak = null, mode = 'time', readings = [] }) {
    const times = [];
    for (let t = from; t <= to; t += 5 * MIN) times.push(t);
    const cob = mode === 'sensor'
        ? sensorCobCurve({ readings, treatments, profile, times, curve, peak })
        : cobCurve({ treatments, profile, times, curve, peak });
    return cob ? { times, cob, mode } : null;
}

// Resumo de uma linha da insulina e da alimentação do dia, ao lado do gráfico com os números
// recolhidos: "Insulina 40,3 U (bolus 42%, basal 58%) · Carboidratos 150 g". `d`: um dia de
// dailyInsulin (ou null, sem tratamentos)
// `perDay`: média do período ("Insulina por dia 40,3 U … · Carboidratos por dia 150 g")
export function dayInsulinLine(d, { perDay = false } = {}) {
    if (!d) return t('dayLine.none');
    const pct = v => dec((v / d.total) * 100, 0);
    let insulin = t('dayLine.insulinUnknown');
    if (d.total !== null && d.total !== undefined) {
        const split = d.total > 0 && d.bolus !== null && d.basal !== null;
        const values = { total: dec(d.total, 1), bolus: split ? pct(d.bolus) : '', basal: split ? pct(d.basal) : '' };
        if (perDay) insulin = split ? t('dayLine.insulinSplitPerDay', values) : t('dayLine.insulinPerDay', values);
        else insulin = split ? t('dayLine.insulinSplit', values) : t('dayLine.insulin', values);
    }
    const grams = d.carbs ? dec(d.carbs, 0) : null;
    const carbs = perDay ? (grams ? t('dayLine.carbsPerDay', { grams }) : t('dayLine.noCarbsPerDay'))
        : (grams ? t('dayLine.carbs', { grams }) : t('dayLine.noCarbs'));
    return t('dayLine.join', { insulin, carbs });
}

// Texto ao lado de "Imprimir" no Relatório: quantos dias vão no anexo da impressão e quantos
// deles foram marcados no Diário. `rows`: de printDayList ({ checked, marked })
export function annexText(rows) {
    const inAnnex = (rows ?? []).filter(r => r.checked);
    if (!inAnnex.length) return t('annex.none');
    const marked = inAnnex.filter(r => r.marked).length;
    const days = t('annex.days', { count: inAnnex.length });
    return marked ? t('annex.daysMarked', { days, marked: t('annex.marked', { count: marked }) }) : days;
}
