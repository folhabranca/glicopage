// Tempo de uso de sensor, cânula e bateria da bomba (puro: testado em tests/ages.test.js).
// Vem dos plugins do Nightscout (sage, cage, bage, só com eles no ENABLE) ou, sem eles, da troca
// mais recente registrada, com os mesmos eventos que os plugins procuram.

import { t } from './i18n.js';

const HOUR = 60 * 60 * 1000;

// "10 dias e 15 horas", "2 dias", "5 horas" (horas arredondadas)
export function ageText(days) {
    const total = Math.max(0, Math.round(days * 24));
    const d = Math.floor(total / 24);
    const hours = total % 24;
    const dayPart = t('devices.ageDays', { count: d });
    const hourPart = t('devices.ageHours', { count: hours });
    if (!d) return hourPart;
    return hours ? t('devices.ageDaysHours', { days: dayPart, hours: hourPart }) : dayPart;
}

export const AGE_EVENTS = {
    sensor: ['Sensor Start', 'Sensor Change'],
    cannula: ['Site Change'],
    battery: ['Pump Battery Change']
};

// Idade em horas que o plugin informa, ou null
function fromPlugin(prop) {
    const entry = prop?.min ? prop[prop.min] : prop; // sage guarda por evento
    const hours = Number(entry?.age);
    return entry?.found && isFinite(hours) ? hours : null;
}

function fromRecords(list, now) {
    let latest = null;
    for (const t of list || []) {
        const at = Date.parse(t.created_at) || Number(t.mills);
        if (isFinite(at) && at <= now && (latest === null || at > latest)) latest = at;
    }
    return latest === null ? null : (now - latest) / HOUR;
}

// `props`: /api/v2/properties; `changes`: { sensor, cannula, battery } com os registros de troca
export function deviceAges({ props, changes, now = Date.now() }) {
    const plugin = { sensor: props?.sage, cannula: props?.cage, battery: props?.bage };
    const out = {};
    for (const key of Object.keys(AGE_EVENTS)) {
        const hours = fromPlugin(plugin[key]);
        const recorded = hours === null ? fromRecords(changes?.[key], now) : null;
        out[key] = hours !== null ? { days: hours / 24, source: 'nightscout' }
            : recorded !== null ? { days: recorded / 24, source: 'registro' } : null;
    }
    return out;
}
