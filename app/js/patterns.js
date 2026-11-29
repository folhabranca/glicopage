// Padrões do período, como no Dexcom Clarity e no LibreView: o mesmo tipo de evento no mesmo
// pedaço do dia em vários dias. Cada padrão traz os dias que o formam, para abrir no Diário.
// Puro: recebe os eventos de cgmEvents (stats.js) e o relógio do paciente.
//
// Baixa: hipoglicemia < 70 mg/dL por ≥ 15 min (Consenso 2023, nível 1 ou 2).
// Alta: > 250 mg/dL por ≥ 15 min (> 180 apareceria depois de quase toda refeição).
// O evento conta no pedaço do dia em que começou.

export const PATTERN_PERIODS = Object.freeze([
    { id: 'night', from: 0, to: 6 },
    { id: 'morning', from: 6, to: 12 },
    { id: 'afternoon', from: 12, to: 18 },
    { id: 'evening', from: 18, to: 24 }
]);

const periodOf = hour => PATTERN_PERIODS.find(p => hour >= p.from && hour < p.to).id;

// `days`: os dias com leituras (groupByDay: key, label, shortLabel). Um padrão precisa de pelo menos
// `minDays` dias e de `minShare` dos dias com leituras, contando no máximo `shareCapDays` dias (um
// quarto de 90 dias seriam 23 dias: nada viraria padrão); em períodos mais longos que isso, de
// `longShare` dos dias. 14 dias → 4; 30 → 8; 60 → 8; 90 → 9. Ordem: baixas antes (prioridade do
// consenso), depois mais dias, depois a hora do dia. Volta no máximo `max`, com quantos ficaram de fora.
export function glucosePatterns({ events, days, clock, minDays = 3, minShare = 0.25, shareCapDays = 30, longShare = 0.1, max = 4 }) {
    const byKey = new Map(days.map(d => [d.key, d]));
    const n = days.length;
    const need = Math.max(minDays, Math.ceil(minShare * Math.min(n, shareCapDays)), Math.ceil(longShare * n));
    const groups = new Map();
    const add = (kind, list) => {
        for (const e of list || []) {
            const key = clock.dayKey(e.start);
            const day = byKey.get(key);
            if (!day) continue;
            const period = periodOf(clock.parts(e.start).hour);
            const id = `${kind}:${period}`;
            if (!groups.has(id)) groups.set(id, { kind, period, days: new Map(), events: 0 });
            const g = groups.get(id);
            g.events++;
            const d = g.days.get(key) || { key, label: day.label, shortLabel: day.shortLabel, events: 0 };
            d.events++;
            g.days.set(key, d);
        }
    };
    add('low', events.hypo);
    add('high', events.veryHigh);

    const order = id => PATTERN_PERIODS.findIndex(p => p.id === id);
    const all = [...groups.values()]
        .map(g => ({ kind: g.kind, period: g.period, events: g.events, totalDays: days.length, days: [...g.days.values()].sort((a, b) => a.key.localeCompare(b.key)) }))
        .map(g => ({ ...g, dayCount: g.days.length }))
        .filter(g => g.dayCount >= need)
        .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'low' ? -1 : 1) || b.dayCount - a.dayCount || order(a.period) - order(b.period));
    return { patterns: all.slice(0, max), more: Math.max(0, all.length - max), need };
}
