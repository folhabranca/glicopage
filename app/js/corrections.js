// Correções e sensibilidade real (puro: testado em tests/dose_reports.test.js).
//
// Correção "limpa": bolus (sem os microbolus do loop) com a glicose em 150 mg/dL ou mais, sem
// carboidratos de 1 h antes a 4 h depois e sem outro bolus de 3 h antes a 3 h depois (insulina de
// outra dose misturaria o efeito). A queda é a glicose do bolus menos a de 3 h depois.
// Em 3 h a insulina ainda não terminou de agir (o teste do fator de correção de Walsh mede em 5 h,
// no fim da ação): a queda é dividida pela parte da dose que já agiu em 3 h pela curva da insulina
// ativa (`acted`, 0–1; ex.: 0,74 na curva do Nightscout com DIA de 5 h), como os loops estimam o
// efeito da insulina. Medir direto em 5 h deixaria quase nenhuma correção para quem aplica várias
// doses por dia. Por unidade, é a sensibilidade observada, comparada com a do perfil naquele horário.
// Sem os carboidratos registrados, um bolus de refeição pareceria uma correção que não baixou a
// glicose: se ela sobe RISE_MGDL ou mais nas 2 h seguintes, a dose fica de fora (correção não faz a
// glicose subir). Só descreve: com o loop, as basais temporárias também mexem na glicose, e o cartão avisa.
import { timeOf, num, isSmb } from './treatment.js';
import { readingNear, between, median, coverage } from './series.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
export const MIN_START_MGDL = 150;
export const EFFECT_HOURS = 3;
export const RISE_MGDL = 20;
const RISE_WINDOW = 2 * HOUR;

// Faixas do dia para agrupar (fuso do paciente)
export const DAY_PARTS = [
    { key: 'night', from: 0, to: 6 },
    { key: 'morning', from: 6, to: 12 },
    { key: 'afternoon', from: 12, to: 18 },
    { key: 'evening', from: 18, to: 24 }
];
const partOf = hour => DAY_PARTS.find(p => hour >= p.from && hour < p.to).key;

// `isfAt(ms)`: sensibilidade do perfil (mg/dL por U) naquele instante, ou null
export function correctionReport({ treatments, readings, startMs, endMs, clock, isfAt = () => null, acted = 1, stepMs = 5 * MIN }) {
    const effect = EFFECT_HOURS * HOUR;
    const share = acted > 0.3 && acted <= 1 ? acted : 1;
    const list = (Array.isArray(treatments) ? treatments : []).map(t => ({ at: timeOf(t), carbs: num(t.carbs), insulin: isSmb(t) ? 0 : num(t.insulin) }))
        .filter(x => isFinite(x.at));
    const boluses = list.filter(x => x.insulin > 0).sort((a, b) => a.at - b.at);
    const carbs = list.filter(x => x.carbs > 0).map(x => x.at);
    const found = [];
    const skipped = { food: 0, stacked: 0, low: 0, sensor: 0, rose: 0 };
    for (const b of boluses) {
        if (b.at < startMs || b.at > endMs) continue;
        if (carbs.some(t => t >= b.at - HOUR && t <= b.at + 4 * HOUR)) { skipped.food++; continue; }
        if (boluses.some(o => o !== b && o.at >= b.at - effect && o.at <= b.at + effect)) { skipped.stacked++; continue; }
        const start = readingNear(readings, b.at, 10 * MIN);
        const end = readingNear(readings, b.at + effect, 15 * MIN);
        if (!start || !end || coverage(readings, b.at, b.at + effect, stepMs) < 0.7) { skipped.sensor++; continue; }
        if (start.val < MIN_START_MGDL) { skipped.low++; continue; }
        if (between(readings, b.at, b.at + RISE_WINDOW).some(r => r.val - start.val >= RISE_MGDL)) { skipped.rose++; continue; }
        const drop = start.val - end.val;
        const profile = isfAt(b.at);
        const observed = drop / (b.insulin * share);
        const hour = clock.parts(b.at).hour;
        found.push({
            at: b.at, hour, part: partOf(hour), units: b.insulin, start: start.val, end: end.val, drop,
            observed, profile, ratio: profile > 0 ? observed / profile : null,
            low: between(readings, b.at, b.at + 4 * HOUR).some(r => r.val < 70)
        });
    }
    // Sempre as quatro faixas do dia: sem correção limpa numa delas, fica a sensibilidade do perfil no
    // meio da faixa (do último dia do período), para comparar com as outras
    const lastDay = clock.startOfDay(Math.min(endMs, Date.now()));
    const parts = DAY_PARTS.map(p => {
        const items = found.filter(c => c.part === p.key);
        const middle = lastDay + ((p.from + p.to) / 2) * HOUR;
        return {
            key: p.key, count: items.length,
            observed: median(items.map(c => c.observed)),
            profile: items.length ? median(items.map(c => c.profile).filter(v => v > 0)) : isfAt(middle),
            ratio: median(items.map(c => c.ratio).filter(v => v !== null)),
            lows: items.filter(c => c.low).length
        };
    });
    return {
        corrections: found,
        parts,
        observed: median(found.map(c => c.observed)),
        profile: median(found.map(c => c.profile).filter(v => v > 0)),
        ratio: median(found.map(c => c.ratio).filter(v => v !== null)),
        acted: share,
        skipped
    };
}
