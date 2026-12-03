import assert from 'node:assert/strict';
import { detectCompressions, withoutCompressions, wearDayOf, byWearDay, meterComparison, sensorsInPeriod, MIN_MARD_PAIRS, annotate } from '../app/js/stats.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const NIGHT = new Date(2026, 9, 1, 2, 0, 0).getTime(); // 02:00 local
const series = (values, start = NIGHT, step = 5) =>
    values.map((val, i) => annotate({ val, timeMs: start + i * step * MIN, date: new Date(start + i * step * MIN) }));

Deno.test('compressão: queda rápida à noite com recuperação rápida', () => {
    // 140 → 70 em 5 min (−14 mg/dL/min), fica baixo 20 min, volta a 135
    const r = series([140, 140, 70, 65, 62, 66, 130, 135, 138]);
    const c = detectCompressions(r);
    assert.equal(c.length, 1);
    assert.equal(c[0].baseline, 140);
    assert.equal(c[0].nadir, 62);
    assert.ok(c[0].dropRate < -2.5);
    assert.equal(withoutCompressions(r, c).length, r.length - 4); // as 4 leituras baixas (70, 65, 62, 66)
});

Deno.test('compressão: hipoglicemia gradual NÃO é sinalizada', () => {
    const r = series([140, 130, 120, 110, 100, 90, 80, 70, 62, 60, 58, 60, 62]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: queda rápida sem recuperação NÃO é sinalizada', () => {
    const r = series([140, 140, 70, 66, 64, 63, 62, 61, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 60]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: ruído do sensor (quedas pequenas e rápidas) NÃO é sinalizado', () => {
    // oscila ±15 mg/dL a cada 5 min: taxa > 2,5 mg/dL/min, mas sem queda relevante
    const r = series([140, 125, 140, 124, 139, 126, 141, 122, 140, 128, 140]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: oscilação rápida seguida de descida lenta NÃO é sinalizada', () => {
    // pequena queda rápida (−15 em 5 min) e depois descida lenta até 95, voltando a 130
    const r = series([140, 125, 122, 118, 113, 108, 103, 99, 95, 100, 110, 120, 130]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: pico isolado de uma leitura NÃO é sinalizado', () => {
    assert.equal(detectCompressions(series([110, 110, 70, 108, 110, 110])).length, 0);
});

Deno.test('compressão: hipoglicemia de queda rápida mas contínua, com volta em < 2 h, NÃO é sinalizada', () => {
    // curva encontrada pela validação (tools/validate.py): ~−3,4 mg/dL/min por 40 min, volta gradual.
    // Passava no critério antigo (fundo em até 15 min) e aparecia como compressão na página de limpeza.
    const r = series([215, 212, 204, 211, 210, 183, 170, 153, 135, 114, 104, 82, 73, 55, 61, 67, 63, 66, 67,
        81, 102, 115, 134, 146, 161, 180, 189, 197, 195]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: hipoglicemia rápida cuja descida desacelera um pouco NÃO é sinalizada', () => {
    // curva da validação: −2,3 mg/dL/min nos 15 min antes do trecho mais íngreme (a glicose já caía)
    const r = series([186, 186, 188, 187, 191, 178, 179, 185, 177, 161, 142, 131, 117, 107, 90, 76, 60, 65, 64, 68, 67,
        68, 61, 76, 85, 98, 108, 116, 124, 137, 148, 144, 147, 146, 144]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: volta em degrau conta mesmo abaixo de 90% do valor inicial (glicose real descendo)', () => {
    // curva da validação: 103 → 47 num degrau, 30 min embaixo, 42 → 91 num degrau (88% de 103)
    const r = series([118, 106, 112, 112, 110, 104, 105, 103, 47, 45, 46, 44, 44, 42, 91, 92, 85, 91, 86, 87, 85, 84, 77]);
    const c = detectCompressions(r);
    assert.equal(c.length, 1);
    assert.equal(c[0].baseline, 103);
    assert.equal(c[0].nadir, 42);
});

Deno.test('compressão: degrau em duas leituras (fundo em até 10 min) continua sinalizado', () => {
    const r = series([140, 140, 100, 70, 66, 68, 70, 132, 136]);
    assert.equal(detectCompressions(r).length, 1);
});

Deno.test('compressão: com glicose já baixa, degrau até o piso do sensor (40) é sinalizado', () => {
    // 63 → 40 numa leitura (−37%), 30 min no piso, volta a 64: queda < 30 mg/dL, mas é um degrau
    const r = series([68, 67, 65, 63, 40, 40, 40, 40, 40, 40, 64, 66, 59, 66]);
    const c = detectCompressions(r);
    assert.equal(c.length, 1);
    assert.equal(c[0].baseline, 63);
    assert.equal(c[0].nadir, 40);
});

Deno.test('compressão: hipoglicemia real que desce aos poucos até o piso NÃO é sinalizada', () => {
    // 63 → 52 → 44 → 40: degraus pequenos (< 25% cada) — hipoglicemia se aprofundando, não compressão
    const r = series([70, 66, 63, 52, 44, 40, 40, 40, 48, 58, 64, 66]);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: durante o dia não é sinalizada', () => {
    const day = new Date(2026, 9, 1, 14, 0, 0).getTime();
    assert.equal(detectCompressions(series([140, 140, 70, 65, 130, 135], day)).length, 0);
});

Deno.test('dia de uso do sensor', () => {
    const s1 = NIGHT;
    const s2 = NIGHT + 10 * DAY;
    assert.equal(wearDayOf(s1 - MIN, [s1, s2]), null);
    assert.equal(wearDayOf(s1 + 1 * MIN, [s1, s2]), 1);
    assert.equal(wearDayOf(s1 + DAY + 1, [s1, s2]), 2);
    assert.equal(wearDayOf(s2 + 3 * DAY, [s1, s2]), 4);
    const r = series(new Array(2 * 288).fill(0).map((_, i) => (i < 288 ? 90 : 110)), s1);
    const days = byWearDay(r, [s1]);
    assert.deepEqual(days.map(d => d.day), [1, 2]);
    assert.equal(days[0].mean, 90);
    assert.equal(days[1].mean, 110);
});

Deno.test('glicosímetro × sensor: MARD, viés e %15/15', () => {
    const r = series([100, 100, 100, 200, 200, 200]);
    const meters = [
        { timeMs: r[1].timeMs + 2 * MIN, val: 110 },  // sensor 100: −10 (dentro de 15 mg/dL)
        { timeMs: r[4].timeMs, val: 250 },            // sensor 200: −20% (fora de 15%)
        { timeMs: r[5].timeMs + 60 * MIN, val: 150 }  // sem leitura em ±10 min: ignorado
    ];
    const c = meterComparison(r, meters, { sensorStarts: [NIGHT] });
    assert.equal(c.overall.count, 2);
    assert.equal(c.overall.bias, -30);                 // (−10 − 50) / 2
    assert.equal(c.overall.pct1515, 50);
    assert.equal(c.overall.mard.toFixed(2), ((10 / 110 * 100 + 20) / 2).toFixed(2));
    assert.equal(c.pairs[0].wearDay, 1);
});

import { parseSensorContext } from '../app/js/sensorContext.js';

Deno.test('contexto do sensor: trocas, glicosímetro do Careportal e do uploader, sem duplicatas', () => {
    const t0 = Date.UTC(2026, 9, 1);
    const ctx = parseSensorContext([
        { eventType: 'Sensor Change', created_at: new Date(t0 - 3 * DAY).toISOString() },
        { eventType: 'Sensor Start', created_at: new Date(t0 + 5 * DAY).toISOString() },
        { eventType: 'BG Check', glucose: 112, glucoseType: 'Finger', created_at: new Date(t0 + DAY).toISOString() },
        { eventType: 'Meal Bolus', glucose: '6.5', glucoseType: 'Finger', units: 'mmol', created_at: new Date(t0 + 2 * DAY).toISOString() },
        { eventType: 'Meal Bolus', glucose: 150, glucoseType: 'Sensor', created_at: new Date(t0 + 2 * DAY).toISOString() },
        { eventType: 'Correction Bolus', insulin: 2, created_at: new Date(t0 + DAY).toISOString() }
    ], [
        { mbg: 112, date: t0 + DAY + 30 * 1000 },  // a mesma medição via uploader: duplicata
        { mbg: 95, date: t0 + 3 * DAY }
    ], t0, t0 + 10 * DAY);
    assert.equal(ctx.sensorStarts.length, 2);
    assert.deepEqual(ctx.meters.map(m => m.val), [112, 117, 95]);
});

import { fetchTreatments, fetchSensorContext } from '../app/js/sensorContext.js';

// Cliente falso: tratamentos a cada `stepMs`, filtrando por created_at/eventType e cortando em `count`
function fakeClient(list) {
    const calls = [];
    return {
        calls,
        getJson(path) {
            const q = new URL(path, 'https://ns.exemplo').searchParams;
            calls.push(path);
            const gte = q.get('find[created_at][$gte]');
            const lte = q.get('find[created_at][$lte]');
            const type = q.get('find[eventType]');
            const count = Number(q.get('count'));
            const out = list.filter(t => (!gte || t.created_at >= gte) && (!lte || t.created_at <= lte) && (!type || t.eventType === type))
                .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
            return Promise.resolve(out.slice(0, count));
        }
    };
}

Deno.test('tratamentos do período em pedaços, divididos quando a resposta vem cortada', async () => {
    const T = Date.UTC(2026, 6, 1);
    const list = [];
    for (let t = T - 2 * DAY; t < T + 14 * DAY; t += 5 * MIN) list.push({ eventType: 'Temp Basal', absolute: 1, duration: 30, created_at: new Date(t).toISOString() });
    const client = fakeClient(list);
    const r = await fetchTreatments(client, T, T + 14 * DAY - 1, { count: 1000 });
    // 24 h antes do início (temporária ou troca de perfil já ativa) até o fim, sem perder nada
    assert.equal(r.treatments.length, 15 * 288);
    assert.deepEqual(r.failed, []);
    assert.ok(client.calls.length > 3);
});

Deno.test('contexto do sensor: trocas anteriores por consulta filtrada; no período, os tratamentos já baixados', async () => {
    const T = Date.UTC(2026, 6, 20);
    const iso = ms => new Date(ms).toISOString();
    const client = fakeClient([
        { eventType: 'Sensor Change', created_at: iso(T - 5 * DAY) },
        { eventType: 'Sensor Start', created_at: iso(T - 20 * DAY) }, // fora dos 15 dias
        { eventType: 'Temp Basal', created_at: iso(T - 2 * DAY) }
    ]);
    const period = [
        { eventType: 'Sensor Change', created_at: iso(T + 2 * DAY) },
        { eventType: 'BG Check', glucose: 100, created_at: iso(T + 3 * DAY) }
    ];
    const ctx = await fetchSensorContext(client, T, T + 7 * DAY, undefined, period);
    assert.deepEqual(ctx.sensorStarts, [T - 5 * DAY, T + 2 * DAY]);
    assert.equal(ctx.meters.length, 1);
    assert.equal(ctx.available, true);
    assert.ok(client.calls.every(p => /eventType|mbg/.test(p)), 'não baixa todos os tratamentos de novo');
    const failed = await fetchSensorContext(client, T, T + 7 * DAY, undefined, null);
    assert.equal(failed.available, false);
});

// Sequências reais de um sensor ruidoso (xDrip, leituras a cada ~4 min), de madrugada
Deno.test('compressão: pico isolado para cima seguido da volta ao nível NÃO é queda (107 → 150 → 107)', () => {
    const r = series([108, 107, 108, 107, 150, 139, 107, 100, 102, 106, 107, 109, 112, 112, 119, 120], NIGHT, 4);
    assert.equal(detectCompressions(r).length, 0);
});

Deno.test('compressão: ruído em volta de 85 NÃO é queda medida a partir do pico (99 → 61)', () => {
    const r = series([89, 77, 91, 99, 76, 61, 73, 85, 79, 70, 72, 76, 78, 82, 85, 85, 83], NIGHT, 4);
    assert.equal(detectCompressions(r).length, 0);
    const r2 = series([89, 92, 94, 110, 93, 83, 74, 77, 81, 100, 99, 106, 104], NIGHT, 4);
    assert.equal(detectCompressions(r2).length, 0);
});

Deno.test('compressão: degrau a partir de um nível estável continua sinalizado, medido do nível', () => {
    // subindo devagar até 120 e caindo de uma vez: a queda conta a partir da mediana dos 15 min
    // anteriores (105, 110, 115, 120 → 112,5), não do 120
    const r = series([100, 105, 110, 115, 120, 60, 58, 56, 57, 112, 114], NIGHT, 4);
    const c = detectCompressions(r);
    assert.equal(c.length, 1);
    assert.equal(c[0].baseline, 112.5);
});

Deno.test('glicosímetro × sensor por sensor: só os do período, o atual em destaque, MARD só com 10+', () => {
    const H = 60 * 60 * 1000, D = 24 * H;
    const t0 = Date.UTC(2026, 10, 1, 12);
    // trocas: antes do período (já no corpo no 1º dia), no meio, e uma que terminou bem antes
    const old = t0 - 30 * D, s1 = t0 - 3 * D, s2 = t0 + 8 * D;
    const startMs = t0, endMs = t0 + 13 * D, now = endMs + H;
    const pair = (at, diff, within15 = Math.abs(diff) <= 15) => ({ timeMs: at, meter: 100, sensor: 100 + diff, diff, ard: Math.abs(diff), within15 });
    const pairs = [
        pair(t0 + 1 * D, 5), pair(t0 + 2 * D, -10),
        ...Array.from({ length: 10 }, (_, i) => pair(t0 + 3 * D + i * H, 4)),
        pair(s2 + 1 * D, 2), pair(s2 + 2 * D, -30), pair(s2 + 3 * D, -40)
    ];
    const list = sensorsInPeriod([s2, old, s1, s1], pairs, { startMs, endMs, now });
    assert.deepEqual(list.map(s => s.start), [s1, s2], 'o que terminou antes do período fica de fora');
    const [prev, cur] = list;
    assert.equal(prev.current, false);
    assert.equal(prev.end, s2);
    assert.equal(prev.days, 11);
    assert.equal(prev.count, 12);
    assert.equal(prev.within, 12);
    assert.ok(isFinite(prev.mard), `MARD com ${MIN_MARD_PAIRS}+`);
    assert.equal(cur.current, true);
    assert.equal(cur.count, 3);
    assert.ok(Number.isNaN(cur.mard), 'MARD escondido com 3');
    assert.equal(cur.recentOff, 2);
    assert.equal(cur.attention, true);
    // período que acabou há mais de um dia: nenhum é o atual
    assert.ok(sensorsInPeriod([s1, s2], pairs, { startMs, endMs, now: endMs + 3 * D }).every(s => !s.current));
    // uma só fora entre as 3 últimas: sem destaque
    assert.equal(sensorsInPeriod([s2], [pair(s2 + H, -30), pair(s2 + 2 * H, 3), pair(s2 + 3 * H, 1)], { startMs, endMs, now })[0].attention, false);
});
