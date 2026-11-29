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
export function normalizeTreatment(t) {
    if (!t || typeof t !== 'object') return t;
    const doses = namedDoses(t);
    if (!doses) return t;
    const names = [...new Set(doses.map(d => d.name))];
    const long = doses.filter(d => isLongActing(d.name));
    const out = { ...t, insulinName: names.join(' + ') };
    if (!long.length) return out;
    const basal = round2(long.reduce((sum, d) => sum + d.units, 0));
    const fast = round2(Math.max(0, num(t.insulin, 0) - basal));
    return {
        ...out,
        insulin: fast > 0 ? fast : null,
        basalInjection: basal,
        basalInsulin: [...new Set(long.map(d => d.name))].join(' + ')
    };
}

// A lista de tratamentos vinda do Nightscout (qualquer outra coisa volta como veio)
export const normalizeTreatments = list => (Array.isArray(list) ? list.map(normalizeTreatment) : list);
