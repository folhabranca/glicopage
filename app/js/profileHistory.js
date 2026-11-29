// Histórico do perfil do Nightscout (puro, testado em tests/profile_history.test.js).
//
// /api/v1/profile.json devolve um registro a cada vez que o perfil é salvo. Cada registro vale a
// partir da data de início dele (`startDate`; sem ela, `created_at`) até o início do seguinte. A
// data em que foi salvo (`created_at`) pode ser depois do início: o editor do Nightscout deixa
// escolher a data de início.
//  - docAt: o registro que valia num instante. Antes do mais antigo, vale o mais antigo (é o único
//    que se conhece);
//  - profileSegments: os pedaços do período, cada um com as configurações do perfil e o que mudou
//    em relação ao anterior. Registros seguidos com as mesmas configurações viram um pedaço só;
//  - profileSwitches: as trocas de perfil registradas (AAPS: "Profile Switch").
// Descreve o que está no perfil; não sugere valores.
import { normalizeUnits, MMOL, mmolToMgdl } from './units.js';
import { num as toNumber, timeOf } from './treatment.js';

const DAY_SECS = 24 * 60 * 60;
const num = v => toNumber(v, null);

function fromOf(doc) {
    const t = Date.parse(doc.startDate || doc.created_at);
    if (Number.isFinite(t)) return t;
    const mills = Number(doc.mills);
    return Number.isFinite(mills) ? mills : -Infinity;
}

// Mais recente primeiro; empate (sem data) mantém a ordem do Nightscout, que já vem do mais recente
function byNewest(docs) {
    return (Array.isArray(docs) ? docs : [])
        .filter(d => d && d.store && typeof d.store === 'object' && Object.keys(d.store).length)
        .map((doc, i) => ({ doc, from: fromOf(doc), i }))
        .sort((a, b) => b.from - a.from || a.i - b.i);
}

export function docAt(docs, ms = Date.now()) {
    const list = byNewest(docs);
    if (!list.length) return null;
    return (list.find(x => x.from <= ms) || list[list.length - 1]).doc;
}

// O perfil do registro: o de `name` (troca de perfil), senão o padrão, senão o primeiro
export function storeProfile(doc, name = null) {
    if (!doc?.store) return null;
    const key = name && doc.store[name] ? name : doc.store[doc.defaultProfile] ? doc.defaultProfile : Object.keys(doc.store)[0];
    return key ? { name: key, profile: doc.store[key] } : null;
}

function secsOf(item) {
    const s = Number(item.timeAsSeconds);
    if (item.timeAsSeconds !== undefined && item.timeAsSeconds !== null && Number.isFinite(s)) return s;
    const [h, m] = String(item.time || '00:00').split(':').map(Number);
    return (h || 0) * 3600 + (m || 0) * 60;
}

// Programação → blocos ordenados { secs, value }; blocos seguidos com o mesmo valor viram um só
function blocks(schedule, conv = v => v) {
    if (!Array.isArray(schedule)) return [];
    const list = schedule.map(item => ({ secs: secsOf(item), value: num(item?.value) }))
        .filter(b => b.value !== null && b.secs >= 0 && b.secs < DAY_SECS)
        .sort((a, b) => a.secs - b.secs)
        .map(b => ({ secs: b.secs, value: conv(b.value) }));
    return list.filter((b, i) => i === 0 || b.value !== list[i - 1].value);
}

// Valor de uma lista de blocos num horário (antes do 1º bloco vale o último: virada do dia)
function valueAt(list, secs) {
    if (!list.length) return null;
    let value = list[list.length - 1].value;
    for (const b of list) {
        if (b.secs <= secs) value = b.value;
        else break;
    }
    return value;
}

// Total da basal programada num dia (U)
export function basalTotal(list) {
    if (!list.length) return null;
    let total = 0;
    // do início do dia ao 1º bloco vale o último bloco
    const edges = [0, ...list.map(b => b.secs).filter(s => s > 0), DAY_SECS];
    for (let i = 0; i < edges.length - 1; i++) total += valueAt(list, edges[i]) * (edges[i + 1] - edges[i]) / 3600;
    return total;
}

// Alvo: as programações target_low e target_high juntas, num bloco por horário em que alguma muda
function targets(profile, conv) {
    const low = blocks(profile.target_low, conv);
    const high = blocks(profile.target_high, conv);
    const times = [...new Set([...low, ...high].map(b => b.secs))].sort((a, b) => a - b);
    const list = times.map(secs => ({ secs, low: valueAt(low, secs), high: valueAt(high, secs) }));
    return list.filter((b, i) => i === 0 || b.low !== list[i - 1].low || b.high !== list[i - 1].high);
}

// Configurações de um perfil, com glicose (sensibilidade e alvo) sempre em mg/dL
export function profileSettings(profile, doc = {}) {
    const units = normalizeUnits(profile.units || doc.units);
    const bg = units === MMOL ? v => Math.round(mmolToMgdl(v)) : v => v;
    const basal = blocks(profile.basal);
    const dia = num(profile.dia);
    const carbsHr = num(profile.carbs_hr);
    return {
        units,
        timezone: profile.timezone || doc.timezone || null,
        dia: dia > 0 ? dia : null,
        carbsHr: carbsHr > 0 ? carbsHr : null,
        basal,
        basalTotal: basalTotal(basal),
        sens: blocks(profile.sens, bg),
        carbratio: blocks(profile.carbratio),
        targets: targets(profile, bg)
    };
}

const FIELDS = ['basal', 'sens', 'carbratio', 'targets', 'dia', 'carbsHr'];
// iguais até a 3ª casa: 0,5416666667 e 0,54166 (o mesmo 13 U/dia salvo por programas diferentes)
// não são uma mudança
const same = (a, b) => JSON.stringify(a, round) === JSON.stringify(b, round);
function round(_key, v) {
    return typeof v === 'number' ? Math.round(v * 1000) / 1000 : v;
}

// O que mudou de um perfil para o seguinte: [{ field, before, after }]
export function settingChanges(before, after) {
    if (!before || !after) return [];
    return FIELDS.filter(f => !same(before[f], after[f])).map(field => ({ field, before: before[field], after: after[field] }));
}

// Pedaços do período [start, end], do mais antigo ao mais recente:
// { from, to, validFrom, savedAt, name, settings, changes, assumed }
// `assumed`: o pedaço começa antes do registro mais antigo (vale o mais antigo, por falta de outro)
export function profileSegments({ docs, start, end }) {
    const list = byNewest(docs).reverse();
    const out = [];
    list.forEach((x, i) => {
        const nextFrom = list[i + 1]?.from ?? Infinity;
        const segFrom = i === 0 ? start : Math.max(start, x.from);
        const segTo = Math.min(end, nextFrom);
        if (segTo <= segFrom) return;
        const picked = storeProfile(x.doc);
        if (!picked) return;
        const settings = profileSettings(picked.profile, x.doc);
        const saved = Date.parse(x.doc.created_at);
        const seg = {
            from: segFrom, to: segTo, validFrom: Number.isFinite(x.from) ? x.from : null,
            savedAt: Number.isFinite(saved) ? saved : null, name: picked.name, settings, changes: [],
            assumed: i === 0 && x.from > start
        };
        const prev = out[out.length - 1];
        if (prev && prev.name === seg.name && same(prev.settings, seg.settings)) {
            prev.to = seg.to;
            return;
        }
        seg.changes = prev ? settingChanges(prev.settings, seg.settings) : [];
        out.push(seg);
    });
    return out;
}

// Trocas de perfil registradas no período (AAPS, Trio): { at, name, pct, shift, minutes }
// minutes 0 = permanente
export function profileSwitches(treatments, start, end) {
    return (Array.isArray(treatments) ? treatments : [])
        .filter(t => t?.eventType === 'Profile Switch')
        .map(t => ({ at: timeOf(t), name: t.profile || t.profileName || null, pct: num(t.percentage) ?? 100, shift: num(t.timeshift) ?? 0, minutes: num(t.duration) > 0 ? num(t.duration) : 0 }))
        .filter(s => Number.isFinite(s.at) && s.at >= start && s.at <= end)
        .sort((a, b) => a.at - b.at);
}
