import assert from 'node:assert/strict';
import { cgmEvents, dayNightSummary, dataSufficiency, summarize, annotate, reportPeriod, eventsPerWeek } from '../app/js/stats.js';
import { PROFILES, getProfile, meets, formatTarget, percentToDuration } from '../app/js/profiles.js';
import { RANGES, setRanges, classify } from '../app/js/config.js';
import { setUnits, rangeText, rangeLabel } from '../app/js/units.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const T0 = new Date(2026, 9, 1, 0, 0, 0).getTime();
const series = (values, step = 5, start = T0) =>
    values.map((val, i) => annotate({ val, timeMs: start + i * step * MIN, date: new Date(start + i * step * MIN) }));
const ADULT = { ...PROFILES.adult.ranges };

Deno.test('perfis: números conferidos nas fontes', () => {
    assert.equal(formatTarget(PROFILES.adult.targets.target), '> 70%');
    assert.equal(formatTarget(PROFILES.adult.targets.veryHigh), '< 5%');
    assert.equal(PROFILES.pediatric.ranges.tightHigh, 144);           // ISPAD 2024: 70–144
    assert.equal(formatTarget(PROFILES.pediatric.targets.tight), '> 50%');
    assert.equal(PROFILES.pediatric.targets.cv, null);                 // ISPAD não define CV
    // CV ≤ 36%: métrica geral do Consenso 2019 (tabela 2), aplicada onde a fonte específica não a exclui
    for (const id of ['adult', 'young75', 'olderHealthy', 'olderComplex', 'pregnancyT1']) {
        assert.equal(formatTarget(PROFILES[id].targets.cv), '≤ 36%', id);
    }
    for (const id of ['pediatric', 'olderVeryComplex', 'pregnancyOther']) assert.equal(PROFILES[id].targets.cv, null, id);
    assert.equal(formatTarget(PROFILES.young75.targets.target), '≥ 60%');
    assert.equal(formatTarget(PROFILES.olderHealthy.targets.below), '≤ 4%');  // ADA tab. 13.2
    assert.equal(formatTarget(PROFILES.olderComplex.targets.target), '≥ 50%');
    assert.equal(formatTarget(PROFILES.olderComplex.targets.below), '< 1%');
    assert.equal(formatTarget(PROFILES.olderComplex.targets.veryHigh), '< 10%');
    assert.ok(Object.values(PROFILES.olderVeryComplex.targets).every(t => t === null));
    assert.equal(PROFILES.pregnancyT1.ranges.low, 63);
    assert.equal(PROFILES.pregnancyT1.ranges.high, 140);
    assert.ok(Object.values(PROFILES.pregnancyOther.targets).every(t => t === null));
    assert.equal(getProfile('inexistente'), PROFILES.adult);
});

Deno.test('meets e percentToDuration', () => {
    assert.equal(meets({ op: '>', value: 70 }, 70), false);
    assert.equal(meets({ op: '≥', value: 70 }, 70), true);
    assert.equal(meets({ op: '<', value: 4 }, 3.9), true);
    assert.equal(meets(null, 50), null);
    assert.equal(percentToDuration(70), '16 h 48 min');                // Consenso 2019
    assert.equal(percentToDuration(1), '14 min');
    assert.equal(percentToDuration(25), '6 h');
});

Deno.test('gestação muda a faixa-alvo para 63–140', () => {
    setRanges(PROFILES.pregnancyT1.ranges);
    try {
        assert.equal(classify(65), 'target');
        assert.equal(classify(150), 'high');
        assert.equal(classify(60), 'low');
        const s = summarize([65, 100, 150]);
        assert.equal(Math.round(s.pct.target), 67);
        setUnits('mg/dL');
        assert.equal(rangeText('target'), '63-140');
        assert.equal(rangeText('low'), '54-62');
        setUnits('mmol/L');
        assert.equal(rangeText('target'), '3,5-7,8');
        assert.equal(rangeText('high'), '7,9-13,9');
    } finally {
        setUnits('mg/dL');
        setRanges(ADULT);
    }
    assert.equal(RANGES.low, 70);
    assert.equal(rangeLabel('target'), 'No alvo (70-180)');
});

Deno.test('pediatria: alvo estrito 70–144', () => {
    setRanges(PROFILES.pediatric.ranges);
    try {
        assert.equal(Math.round(summarize([142, 100, 150]).pct.tight), 67); // 142 conta, 150 não
        assert.equal(rangeText('tight'), '70-144');
    } finally {
        setRanges(ADULT);
    }
});

Deno.test('eventos: hipoglicemia nível 1/2 com as regras de início e fim do consenso', () => {
    // 20 min < 70 (mínimo 50) → 1 evento < 70; 15 min < 54 → 1 evento nível 2
    const r = series([100, 65, 52, 50, 53, 66, 80, 85, 90, 95, 100]);
    const e = cgmEvents(r);
    assert.equal(e.hypo.length, 1);
    assert.equal(e.hypo[0].extreme, 50);
    assert.equal(e.hypoLevel2.length, 1);
    // 10 min < 54 não forma evento de nível 2
    assert.equal(cgmEvents(series([100, 60, 52, 50, 60, 80, 90, 95, 100])).hypoLevel2.length, 0);
});

Deno.test('eventos: hipoglicemia prolongada exige > 120 min seguidos', () => {
    const long = series([100, ...new Array(26).fill(65), 100, 100, 100, 100]); // 130 min
    const short = series([100, ...new Array(24).fill(65), 100, 100, 100, 100]); // 120 min (não é > 120)
    assert.equal(cgmEvents(long).hypoExtended.length, 1);
    assert.equal(cgmEvents(short).hypoExtended.length, 0);
});

Deno.test('eventos: hiperglicemia e hiperglicemia prolongada (90 min em 120)', () => {
    const vals = [150, ...new Array(18).fill(260), 200, 150, 150, 150, 150]; // 90 min > 250
    const e = cgmEvents(series(vals));
    assert.equal(e.veryHigh.length, 1);
    assert.equal(e.high.length, 1);
    assert.equal(e.hyperExtended.length, 1);
    assert.equal(cgmEvents(series([150, ...new Array(17).fill(260), 150, 150, 150, 150])).hyperExtended.length, 0); // 85 min
});

Deno.test('madrugada × dia e suficiência de dados', () => {
    const r = series(new Array(288).fill(0).map((_, i) => (i < 72 ? 60 : 120))); // 00:00–05:59 baixo
    const dn = dayNightSummary(r);
    assert.equal(dn.night.count, 72);
    assert.equal(Math.round(dn.night.pct.low), 100);
    assert.equal(Math.round(dn.day.pct.target), 100);
    const two = series(new Array(14 * 288).fill(120));
    assert.equal(dataSufficiency(two, T0, T0 + 14 * DAY - 1).ok, true);
    assert.equal(dataSufficiency(series(new Array(3 * 288).fill(120)), T0, T0 + 3 * DAY - 1).enoughDays, false);
    assert.equal(dataSufficiency(series(new Array(5 * 288).fill(120)), T0, T0 + 14 * DAY - 1).enoughCoverage, false);
});

Deno.test('atalho de 14 dias conta como 14 dias, mesmo com o dia de hoje incompleto', () => {
    const now = new Date(2026, 9, 29, 15, 0).getTime();
    const p = reportPeriod({ days: 14, now });
    const full = series(new Array(Math.floor((p.end - p.start) / (5 * MIN)) + 1).fill(120), 5, p.start);
    const s = dataSufficiency(full, p.start, p.end);
    assert.equal(s.days, 14);
    assert.equal(s.enoughDays, true);
    const p13 = reportPeriod({ days: 13, now });
    assert.equal(dataSufficiency(full, p13.start, p13.end).enoughDays, false);
});

Deno.test('GRI usa os cortes fixos 54/70/180/250, mesmo no perfil de gestação', () => {
    const values = [...new Array(10).fill(65), ...new Array(50).fill(150), ...new Array(40).fill(200)];
    try {
        setRanges(ADULT);
        const adult = summarize(values).gri.value;
        setRanges(PROFILES.pregnancyT1.ranges);
        const pregnancy = summarize(values);
        assert.equal(pregnancy.gri.value, adult);
        assert.equal(Math.round(pregnancy.pct.high), 90); // faixas do perfil continuam valendo no resto
    } finally {
        setRanges(ADULT);
    }
});

Deno.test('eventos por semana em períodos curtos não ficam subestimados', () => {
    assert.equal(eventsPerWeek(3, T0, T0 + 3 * DAY).toFixed(1), '7.0');
    assert.equal(eventsPerWeek(14, T0, T0 + 14 * DAY).toFixed(1), '7.0');
    assert.equal(eventsPerWeek(2, T0, T0), 0);
});

Deno.test('perfis não alteram média, DP, CV, GMI nem GRI; só faixas e metas', () => {
    const values = Array.from({ length: 14 * 288 }, (_, i) => Math.round(150 + 80 * Math.sin(i / 20) + 40 * Math.sin(i / 7)));
    try {
        const results = Object.values(PROFILES).map(p => {
            setRanges(p.ranges);
            return summarize(values);
        });
        const [first] = results;
        for (const s of results) {
            for (const key of ['mean', 'sd', 'cv', 'gmi']) assert.equal(s[key], first[key], key);
            assert.equal(s.gri.value, first.gri.value, 'GRI');
        }
        // nenhuma fonte define meta para média ou GMI: nenhum perfil tem esse campo
        for (const p of Object.values(PROFILES)) assert.deepEqual(Object.keys(p.targets).filter(k => /mean|gmi/i.test(k)), []);
    } finally {
        setRanges(ADULT);
    }
});
