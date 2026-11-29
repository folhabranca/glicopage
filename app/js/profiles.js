import { t, K } from './i18n.js';
// Perfis de metas glicêmicas. Cada número abaixo foi conferido na fonte primária citada.
//
// Fontes:
//  C2019  Battelino et al. Clinical Targets for CGM Data Interpretation: Recommendations From the
//         International Consensus on Time in Range. Diabetes Care 2019;42:1593–1603 (tabelas 3 e 4).
//  C2023  Battelino et al. CGM and metrics for clinical trials: an international consensus statement.
//         Lancet Diabetes Endocrinol 2023;11:42–57 (tabela 2).
//  ISPAD  de Bock et al. ISPAD Clinical Practice Consensus Guidelines 2024: Glycemic Targets.
//         Horm Res Paediatr 2024;97:546–554.
//  ADA13  ADA. 13. Older Adults: Standards of Care in Diabetes—2026. Diabetes Care 2026 (tabela 13.2).
//  LATAM  Calliari et al. Latin American expert recommendations on CGM data interpretation.
//         Diabetol Metab Syndr 2025;17:149.
//
// Metas: { op: '>' | '<' | '≥' | '≤', value: % }   — null = a fonte não define meta.
//   target   tempo na faixa-alvo        below    tempo abaixo da faixa (inclui < 54)
//   veryLow  tempo < 54 mg/dL           above    tempo acima da faixa (inclui > 250)
//   veryHigh tempo > 250 mg/dL          tight    tempo no alvo estrito       cv  coef. de variação

const STANDARD_RANGES = Object.freeze({ veryLow: 54, low: 70, high: 180, veryHigh: 250, tightLow: 70, tightHigh: 140 });

const goal = (op, value) => Object.freeze({ op, value });

const ADULT_TARGETS = Object.freeze({
    target: goal('>', 70), below: goal('<', 4), veryLow: goal('<', 1), above: goal('<', 25), veryHigh: goal('<', 5), tight: null, cv: goal('≤', 36)
});

export const PROFILES = Object.freeze({
    adult: {
        get label() { return t('profile.adult.label'); },
        get source() { return t('profile.adult.source'); },
        ranges: STANDARD_RANGES,
        targets: ADULT_TARGETS,
        get notes() { return [K('profile.adult.note1')].map(k => t(k)); }
    },
    pediatric: {
        get label() { return t('profile.pediatric.label'); },
        get source() { return t('profile.pediatric.source'); },
        ranges: Object.freeze({ ...STANDARD_RANGES, tightHigh: 144 }),
        targets: Object.freeze({ ...ADULT_TARGETS, tight: goal('>', 50), cv: null }),
        get notes() { return [K('profile.pediatric.note1'), K('profile.pediatric.note2'), K('profile.pediatric.note3')].map(k => t(k)); }
    },
    young75: {
        get label() { return t('profile.young75.label'); },
        get source() { return t('profile.young75.source'); },
        ranges: STANDARD_RANGES,
        targets: Object.freeze({ ...ADULT_TARGETS, target: goal('≥', 60) }),
        get notes() { return [K('profile.young75.note1')].map(k => t(k)); }
    },
    // Idosos: conferido em ADA, Diabetes Care 2026;49(Suppl. 1):S277–S296, tabela 13.2 e recomendações
    // 13.7a–c. Saudável: "TIR 70–180 mg/dL … of ≥70%, and TBR ≤70 mg/dL … of ≤4%". Complexo/intermediário:
    // "TIR … of ≥50% and TBR <70 mg/dL … of <1%". Muito complexo: coluna de CGM "-" (sem meta).
    // O app conta "abaixo" como < 70 nos dois (padrão do consenso); a ADA escreve ≤70 só no saudável.
    olderHealthy: {
        get label() { return t('profile.olderHealthy.label'); },
        get source() { return t('profile.olderHealthy.source'); },
        ranges: STANDARD_RANGES,
        targets: Object.freeze({ target: goal('≥', 70), below: goal('≤', 4), veryLow: null, above: null, veryHigh: null, tight: null, cv: goal('≤', 36) }),
        get notes() { return [K('profile.olderHealthy.note1'), K('profile.olderHealthy.note2')].map(k => t(k)); }
    },
    olderComplex: {
        get label() { return t('profile.olderComplex.label'); },
        get source() { return t('profile.olderComplex.source'); },
        ranges: STANDARD_RANGES,
        targets: Object.freeze({ target: goal('≥', 50), below: goal('<', 1), veryLow: null, above: null, veryHigh: goal('<', 10), tight: null, cv: goal('≤', 36) }),
        get notes() { return [K('profile.olderComplex.note1'), K('profile.olderComplex.note2')].map(k => t(k)); }
    },
    olderVeryComplex: {
        get label() { return t('profile.olderVeryComplex.label'); },
        get source() { return t('profile.olderVeryComplex.source'); },
        ranges: STANDARD_RANGES,
        targets: Object.freeze({ target: null, below: null, veryLow: null, above: null, veryHigh: null, tight: null, cv: null }),
        get notes() { return [K('profile.olderVeryComplex.note1'), K('profile.olderVeryComplex.note2')].map(k => t(k)); }
    },
    pregnancyT1: {
        get label() { return t('profile.pregnancyT1.label'); },
        get source() { return t('profile.pregnancyT1.source'); },
        ranges: Object.freeze({ ...STANDARD_RANGES, low: 63, high: 140, tightLow: 63, tightHigh: 140 }),
        targets: Object.freeze({ target: goal('>', 70), below: goal('<', 4), veryLow: goal('<', 1), above: goal('<', 25), veryHigh: null, tight: null, cv: goal('≤', 36) }),
        get notes() { return [K('profile.pregnancyT1.note1'), K('profile.pregnancyT1.note2')].map(k => t(k)); }
    },
    pregnancyOther: {
        get label() { return t('profile.pregnancyOther.label'); },
        get source() { return t('profile.pregnancyOther.source'); },
        ranges: Object.freeze({ ...STANDARD_RANGES, low: 63, high: 140, tightLow: 63, tightHigh: 140 }),
        targets: Object.freeze({ target: null, below: null, veryLow: null, above: null, veryHigh: null, tight: null, cv: null }),
        // Conferido no texto (PMC6973648): "Because of the lack of evidence on CGM targets for women with
        // gestational diabetes mellitus (GDM) or type 2 diabetes in pregnancy, percentages of time spent in
        // range, below range, and above range have not been included in this report." Tabela 4: "See pregnancy section".
        get notes() { return [K('profile.pregnancyOther.note1')].map(k => t(k)); }
    }
});

export const DEFAULT_PROFILE = 'adult';

export function getProfile(id) {
    return PROFILES[id] || PROFILES[DEFAULT_PROFILE];
}

// A meta foi atingida? null quando não há meta
export function meets(target, value) {
    if (!target || !isFinite(value)) return null;
    switch (target.op) {
        case '>': return value > target.value;
        case '<': return value < target.value;
        case '≥': return value >= target.value;
        case '≤': return value <= target.value;
        default: return null;
    }
}

export function formatTarget(target) {
    return target ? `${target.op} ${target.value}%` : t('profile.noTarget');
}

// Percentual do dia em horas e minutos (ex.: 4% → "58 min", 70% → "16 h 48 min")
export function percentToDuration(pct) {
    const minutes = Math.round((pct / 100) * 24 * 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (!h) return t('time.minutes', { min: m });
    return m ? t('time.hoursMinutes', { h, min: String(m).padStart(2, '0') }) : t('time.hours', { h });
}
