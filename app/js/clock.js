// Relógio no fuso horário do PACIENTE (campo `timezone` do perfil do Nightscout).
// Sem fuso válido, usa o do navegador. Horas, dias e "meia-noite" de todos os
// relatórios passam por aqui: um médico em outro fuso vê o perfil 24h do paciente.

import { formatDate } from './i18n.js';

const HOUR = 60 * 60 * 1000;

export function isValidTimeZone(tz) {
    if (!tz || typeof tz !== 'string') return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

function pad(n) {
    return String(n).padStart(2, '0');
}

function build(wall, midnightUtc, timeZone) {
    return {
        timeZone,
        // Partes do horário de parede: { year, month (1-12), day, hour, minute, weekday (0=dom) }
        parts: wall,
        dayKey(ms) {
            const p = wall(ms);
            return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
        },
        // Data no formato do idioma (pt-BR: 20/11/2026) e a curta, sem o ano (20/11)
        dayLabel(ms) {
            return formatDate(wall(ms));
        },
        shortDayLabel(ms) {
            return formatDate(wall(ms), true);
        },
        timeLabel(ms) {
            const p = wall(ms);
            return `${pad(p.hour)}:${pad(p.minute)}`;
        },
        dateTimeLabel(ms) {
            const p = wall(ms);
            return `${formatDate(p)} ${pad(p.hour)}:${pad(p.minute)}`;
        },
        // Instante (ms) da meia-noite do dia civil y-m-d nesse fuso (aceita dia fora do mês)
        midnight: midnightUtc,
        // Meia-noite do dia `daysBack` dias antes do dia que contém `ms`
        startOfDay(ms, daysBack = 0) {
            const p = wall(ms);
            return midnightUtc(p.year, p.month, p.day - daysBack);
        }
    };
}

// Fuso do navegador (comportamento padrão do Date)
export const localClock = build(
    ms => {
        const d = new Date(ms);
        return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), weekday: d.getDay() };
    },
    (y, m, d) => new Date(y, m - 1, d, 0, 0, 0, 0).getTime(),
    undefined
);

export function makeClock(timeZone) {
    if (!isValidTimeZone(timeZone)) return localClock;
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const offsets = new Map(); // hora UTC → deslocamento (ms) do fuso

    // Mudanças de horário de verão acontecem em hora cheia; um cálculo por hora UTC basta
    function offsetAt(ms) {
        const key = Math.floor(ms / HOUR);
        let off = offsets.get(key);
        if (off === undefined) {
            const t = key * HOUR;
            const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value]));
            off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
            offsets.set(key, off);
        }
        return off;
    }

    const wall = ms => {
        const d = new Date(ms + offsetAt(ms));
        return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), weekday: d.getUTCDay() };
    };

    const midnight = (y, m, d) => {
        const guess = Date.UTC(y, m - 1, d);
        let t = guess - offsetAt(guess);
        t = guess - offsetAt(t); // segunda passada acerta dias de troca de horário
        return t;
    };

    return build(wall, midnight, timeZone);
}

// Relógio do fuso do perfil ativo em /api/v1/profile.json (sem perfil/fuso: o do navegador)
export function clockFromProfiles(docs) {
    const doc = Array.isArray(docs) ? docs[0] : null;
    const profile = doc?.store?.[doc.defaultProfile] || Object.values(doc?.store || {})[0];
    return makeClock(profile?.timezone || doc?.timezone);
}
