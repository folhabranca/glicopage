// Campos de um tratamento do Nightscout, lidos do mesmo jeito em todo o app (puro).

// Horário (ms): created_at, timestamp (uploaders antigos) ou mills; NaN quando nenhum serve
// Hora para uma consulta do Nightscout (find[created_at]), já codificada para a URL
export const isoParam = ms => encodeURIComponent(new Date(ms).toISOString());

export const timeOf = t => Date.parse(t.created_at || t.timestamp) || Number(t.mills) || NaN;

// Número de um campo que pode vir como texto ("4.5"); `fallback` quando não é número
export function num(v, fallback = 0) {
    const n = parseFloat(v);
    return isFinite(n) ? n : fallback;
}

// Microbolus automático do loop (AAPS, Trio)
export const isSmb = t => t.isSMB === true || /smb/i.test(t.type || '');

// Insulina de ação longa (basal por caneta), pelo nome: comercial ou genérico. As misturas com
// insulina rápida (Ryzodeg, NPH com regular "70/30") ficam de fora: não dá para separar as partes.
const LONG_ACTING = /tresiba|degludec|lantus|toujeo|basaglar|abasaglar|semglee|rezvoglar|glargin|levemir|detemir|awiqli|icodec|xultophy|soliqua|insulatard|\bnph\b|humulin\s*n\b|novolin\s*n\b/i;
const MIXED = /\d{2}\s*\/\s*\d{2}|mix|ryzodeg/i;
export const isLongActing = name => typeof name === 'string' && LONG_ACTING.test(name) && !MIXED.test(name);

const round2 = v => Math.round(v * 100) / 100;

// As doses do registro pelo nome da insulina: a lista `insulinInjections` do xDrip (texto JSON ou
// lista) ou o campo `insulinType`. Sem nome: null
function namedDoses(t) {
    let list = t.insulinInjections;
    if (typeof list === 'string') {
        try { list = list ? JSON.parse(list) : null; } catch { list = null; }
    }
    if (Array.isArray(list)) {
        const doses = list.map(item => ({ name: typeof item?.insulin === 'string' ? item.insulin.trim() : '', units: num(item?.units, 0) }))
            .filter(d => d.name && d.units > 0);
        if (doses.length) return doses;
    }
    const units = num(t.insulin, 0);
    if (units > 0 && typeof t.insulinType === 'string' && t.insulinType.trim()) return [{ name: t.insulinType.trim(), units }];
    return null;
}

// Um tratamento como o app o usa: a insulina de ação longa (Tresiba, Lantus...) sai de `insulin`,
// que fica só com a rápida (o bolus), e vai para `basalInjection` (U), com o nome em `basalInsulin`.
// Assim a insulina ativa, a previsão, as correções e os bolus nunca contam a basal da caneta.
// `insulinName`: os nomes registrados ("FIASP", "Tresiba"). O registro original não muda.
// Além do nome, a dose é de ação longa quando o uploader marca: o Juggluco põe `notes: "Long-Acting"`
// (com `insulinType` sendo o rótulo que a pessoa deu, como "Basal"), o AAPS põe `isBasalInsulin: true`.
// O priming do AAPS (`type: "PRIMING"`, encher a cânula ou o cateter) não é insulina aplicada: sai
// de `insulin` e fica em `primingInsulin`.
const JUGGLUCO_TAG = /^\s*(long|rapid)-acting\s*$/i;
const isPriming = t => /^priming$/i.test(t.type || '') && num(t.insulin, 0) > 0;
const markedLong = t => t.isBasalInsulin === true || /^\s*long-acting\s*$/i.test(t.notes || '');

// O Glucy (o antigo JugglucoNG) assina "JugglucoNG" em `app`, `enteredBy` e no `device` do status. As
// regras abaixo só valem para o que ele assina: os registros do xDrip, do AAPS e do Juggluco não mudam.
const GLUCY = /^(?:jugglucong|glucy)$/i;
export const isGlucyName = name => typeof name === 'string' && GLUCY.test(name.trim());
// O nome do app para mostrar: "Glucy", que é como a pessoa o conhece; os outros, como vieram
export const appLabel = name => (isGlucyName(name) ? 'Glucy' : name);
const isGlucy = t => isGlucyName(t.app) || isGlucyName(t.enteredBy);
// O que ele escreve no começo das notas, antes da observação da pessoa (separadas por " | ")
const GLUCY_NOTE = /^\s*(?:(?:long|rapid)-acting|basal injection: .*? [\d.]+ U)\s*(?:\|\s*|$)/i;

// Um registro do Glucy como os dos outros apps (JournalTreatmentTransfer.kt):
//  - a basal da caneta vem como nota (eventType "Note"), com `isBasalInsulin: true`, a dose em `amount`
//    e sem `insulin`: a dose passa para `insulin`, e o tipo "nota" sai;
//  - a `duration` dos carboidratos vem em milissegundos (igual a `durationInMilliseconds`): vira minutos.
function fromGlucy(t) {
    const out = { ...t };
    if (typeof t.notes === 'string') out.notes = t.notes.replace(GLUCY_NOTE, '');
    if (t.isBasalInsulin === true && !(num(t.insulin) > 0) && num(t.amount) > 0) {
        out.insulin = num(t.amount);
        if (t.eventType === 'Note') out.eventType = '';
    }
    const ms = num(t.durationInMilliseconds);
    if (num(t.carbs) > 0 && ms > 0 && num(t.duration) === ms) out.duration = Math.round(ms / 60000);
    return out;
}

// Casas decimais que o app usa: carboidratos, proteína e gordura com uma; insulina com três (há bomba
// com passo de 0,025 U). O Glucy grava em precisão simples, e 41,6 g chegam como 41,599998474121094.
// Uma quantidade maior que zero nunca vira zero.
const DECIMALS = { carbs: 1, protein: 1, fat: 1, insulin: 3 };
export function roundAmount(value, digits) {
    const n = num(value, NaN);
    const scale = 10 ** digits;
    return n > 0 ? Math.max(1, Math.round(n * scale)) / scale : value;
}
function withRoundedAmounts(t) {
    const changed = Object.entries(DECIMALS).map(([key, digits]) => [key, roundAmount(t[key], digits)])
        .filter(([key, value]) => value !== t[key] && value !== num(t[key], NaN));
    return changed.length ? { ...t, ...Object.fromEntries(changed) } : t;
}

export function normalizeTreatment(original) {
    if (!original || typeof original !== 'object') return original;
    const raw = withRoundedAmounts(original);
    const t = isGlucy(raw) ? fromGlucy(raw) : raw;
    if (isPriming(t)) return { ...t, insulin: null, primingInsulin: num(t.insulin, 0) };
    // A marca do Juggluco não é uma observação da pessoa
    const base = JUGGLUCO_TAG.test(t.notes || '') ? { ...t, notes: '' } : t;
    const marked = markedLong(t) && num(t.insulin, 0) > 0;
    const doses = namedDoses(t) ?? (marked ? [{ name: '', units: num(t.insulin, 0) }] : null);
    if (!doses) return base;
    const names = [...new Set(doses.map(d => d.name).filter(Boolean))];
    const long = marked ? doses : doses.filter(d => isLongActing(d.name));
    const out = { ...base, insulinName: names.join(' + ') };
    if (!long.length) return out;
    const basal = round2(long.reduce((sum, d) => sum + d.units, 0));
    const fast = round2(Math.max(0, num(t.insulin, 0) - basal));
    return {
        ...out,
        insulin: fast > 0 ? fast : null,
        basalInjection: basal,
        basalInsulin: [...new Set(long.map(d => d.name).filter(Boolean))].join(' + ')
    };
}

// A lista de tratamentos vinda do Nightscout (qualquer outra coisa volta como veio)
export const normalizeTreatments = list => (Array.isArray(list) ? list.map(normalizeTreatment) : list);
