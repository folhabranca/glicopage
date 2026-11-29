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
