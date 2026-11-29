// Comparação com outro período (puro: testado em tests/dose_reports.test.js).
// O período anterior tem o mesmo número de dias e acaba logo antes do início do atual.
import { summarize, sensorCoverage, detectInterval } from './stats.js';

// Período de comparação: os `days` dias antes de `period.start`, no fuso do paciente
export function previousPeriod(period, clock) {
    const start = clock.startOfDay(period.start, period.days);
    return { start, end: period.start - 1, days: period.days };
}

// Uso mínimo do sensor para comparar (o mesmo do consenso para um relatório confiável)
export const MIN_COMPARE_COVERAGE = 70;

// Métricas comparadas: valor de um resumo, e o que é melhor. better: 'up' (mais é melhor), 'down'
// (menos é melhor) ou null (só informa). same: diferença que conta como "igual".
export const COMPARE_METRICS = [
    { key: 'tir', get: s => s.glucose.pct.target, better: 'up', same: 1, kind: 'pct' },
    { key: 'tight', get: s => s.glucose.pct.tight, better: 'up', same: 1, kind: 'pct' },
    { key: 'tbr', get: s => s.glucose.pct.low + s.glucose.pct.veryLow, better: 'down', same: 0.5, kind: 'pct' },
    { key: 'tbr54', get: s => s.glucose.pct.veryLow, better: 'down', same: 0.2, kind: 'pct' },
    { key: 'tar', get: s => s.glucose.pct.high + s.glucose.pct.veryHigh, better: 'down', same: 1, kind: 'pct' },
    { key: 'tar250', get: s => s.glucose.pct.veryHigh, better: 'down', same: 0.5, kind: 'pct' },
    { key: 'mean', get: s => s.glucose.mean, better: null, same: 3, kind: 'bg' },
    { key: 'gmi', get: s => s.glucose.gmi, better: null, same: 0.1, kind: 'gmi' },
    { key: 'cv', get: s => s.glucose.cv, better: 'down', same: 1, kind: 'pct' },
    { key: 'gri', get: s => s.glucose.gri.value, better: 'down', same: 1, kind: 'num' },
    { key: 'coverage', get: s => s.coverage, better: null, same: 2, kind: 'pct' },
    { key: 'insulin', get: s => s.insulin?.total ?? null, better: null, same: 1, kind: 'units' },
    { key: 'carbs', get: s => s.insulin?.carbs ?? null, better: null, same: 5, kind: 'grams' }
];

// Resumo de um período para comparar: glicose, uso do sensor e a média diária de insulina e carboidratos
export function periodSummary(readings, period, insulinAverage = null) {
    return {
        glucose: summarize(readings.map(r => r.val)),
        coverage: readings.length ? sensorCoverage(readings, period.start, period.end, detectInterval(readings)) : 0,
        insulin: insulinAverage
    };
}

// Linhas da comparação: { key, now, before, delta, trend: 'better' | 'worse' | 'same' | 'changed' }
export function compareRows(current, previous) {
    return COMPARE_METRICS.map(m => {
        const now = m.get(current);
        const before = m.get(previous);
        if (!isFinite(now) || !isFinite(before) || now === null || before === null) return null;
        const delta = now - before;
        const trend = Math.abs(delta) < m.same ? 'same'
            : !m.better ? 'changed'
                : (delta > 0) === (m.better === 'up') ? 'better' : 'worse';
        return { key: m.key, kind: m.kind, now, before, delta, trend };
    }).filter(Boolean);
}
