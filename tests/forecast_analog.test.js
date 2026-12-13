import assert from 'node:assert/strict';
import { analogDoses, analogLibrary, analogForecast, ANALOG_MIN_ROWS } from '../app/js/forecast.js';
import { makeClock } from '../app/js/clock.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const clock = makeClock('America/Recife'); // UTC−3
const DAY0 = Date.parse('2026-11-01T03:00:00Z'); // meia-noite em Recife

// `days` dias de leituras de 5 em 5 min: 110 mg/dL parado, e a cada dia às 12h (Recife) um bolus de
// 6 U com 50 g; a glicose sobe 60 mg/dL em 1 h e volta em mais 1 h. `meal(day)` diz se o dia tem refeição.
function history(days, meal = () => true) {
    const readings = [], treatments = [];
    for (let d = 0; d < days; d++) {
        const noon = DAY0 + d * DAY + 12 * HOUR;
        if (meal(d)) treatments.push({ created_at: new Date(noon).toISOString(), insulin: 6 }, { created_at: new Date(noon).toISOString(), carbs: 50 });
        for (let m = 0; m < 1440; m += 5) {
            const at = DAY0 + d * DAY + m * MIN;
            const since = (at - noon) / MIN;
            const rise = !meal(d) || since < 0 || since > 120 ? 0 : since <= 60 ? since : 120 - since;
            readings.push({ timeMs: at, val: 110 + rise });
        }
    }
    return { readings, treatments };
}

Deno.test('analogDoses: só os bolus (sem microbolus do loop), em ordem', () => {
    const doses = analogDoses([
        { created_at: '2026-11-01T15:10:00Z', carbs: 40 },
        { created_at: '2026-11-01T15:30:00Z', insulin: 2 },
        { created_at: '2026-11-01T15:00:00Z', insulin: 5 },
        { created_at: '2026-11-01T15:05:00Z', insulin: 0.3, isSMB: true },
        { created_at: '2026-11-01T15:20:00Z', eventType: 'Note' }
    ]);
    assert.deepEqual(doses.map(d => d.insulin), [5, 2]);
});

Deno.test('analogLibrary: null com pouco histórico; com o bastante, um momento a cada 10 min', () => {
    const short = history(1);
    assert.equal(analogLibrary(short.readings, analogDoses(short.treatments), { clock }), null);
    const { readings, treatments } = history(10);
    const lib = analogLibrary(readings, analogDoses(treatments), { clock });
    assert.ok(lib.rows >= ANALOG_MIN_ROWS);
    assert.equal(lib.days, 10);
    assert.equal(lib.y[0].length, 18); // de 5 em 5 min até 90 min
});

Deno.test('analogForecast: logo depois do bolus da refeição, prevê a subida dos dias parecidos', () => {
    const { readings, treatments } = history(12);
    const lib = analogLibrary(readings.filter(r => r.timeMs < DAY0 + 10 * DAY), analogDoses(treatments), { clock });
    // dia 11, 12h05: a refeição acabou de começar
    const now = DAY0 + 11 * DAY + 12 * HOUR + 5 * MIN;
    const f = analogForecast({ readings: readings.filter(r => r.timeMs <= now), treatments: treatments.filter(tr => Date.parse(tr.created_at) <= now), library: lib, clock });
    assert.ok(f.analog);
    assert.equal(f.usesProfile, false);
    const at60 = f.points.find(p => p.timeMs === now + 60 * MIN).val;
    assert.ok(at60 > 140, `previa ${at60}`); // subiu ~55 nos dias anteriores (parte dos 40 vizinhos é de outros horários)
    assert.ok(f.band[60].lo <= 0 && f.band[60].hi >= 0);
});

Deno.test('analogForecast: sem nada agindo, prevê a glicose parada', () => {
    const { readings, treatments } = history(12);
    const lib = analogLibrary(readings.filter(r => r.timeMs < DAY0 + 10 * DAY), analogDoses(treatments), { clock });
    const now = DAY0 + 11 * DAY + 4 * HOUR;
    const f = analogForecast({ readings: readings.filter(r => r.timeMs <= now), treatments, library: lib, clock });
    for (const p of f.points) assert.ok(Math.abs(p.val - 110) <= 3, `${p.val}`);
});

Deno.test('analogForecast: a mesma hora sem bolus não sobe como nos dias com refeição', () => {
    // dias pares com refeição ao meio-dia, ímpares sem: às 12h05 sem bolus, a busca acha os dias sem
    const { readings, treatments } = history(14, d => d % 2 === 0);
    const lib = analogLibrary(readings.filter(r => r.timeMs < DAY0 + 12 * DAY), analogDoses(treatments), { clock });
    const now = DAY0 + 13 * DAY + 12 * HOUR + 5 * MIN; // dia 13: sem refeição
    const f = analogForecast({ readings: readings.filter(r => r.timeMs <= now), treatments: treatments.filter(tr => Date.parse(tr.created_at) <= now), library: lib, clock });
    const at60 = f.points.find(p => p.timeMs === now + 60 * MIN).val;
    assert.ok(at60 < 135, `previa ${at60}`);
});

Deno.test('analogForecast: null sem biblioteca ou sem leituras na última hora', () => {
    const { readings, treatments } = history(10);
    const lib = analogLibrary(readings, analogDoses(treatments), { clock });
    assert.equal(analogForecast({ readings, treatments, library: null, clock }), null);
    const now = DAY0 + 5 * DAY;
    const sparse = readings.filter(r => r.timeMs <= now - 50 * MIN || r.timeMs === now);
    assert.equal(analogForecast({ readings: sparse, treatments, library: lib, clock }), null);
});
