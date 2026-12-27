import assert from 'node:assert/strict';
import { evaluate } from '../app/js/ui/monitor.js';
import { buildTreatment, treatmentGlucoseMgdl, checkTreatment, timeInputValue, parseTimeInput, checkTime, choiceFromInput, choiceExpired, CHOICE_HIDDEN_MS } from '../app/js/ui/careportal.js';
import { makeClock } from '../app/js/clock.js';
import { extractMetabolic, dbSpace } from '../app/js/ui/status.js';
import { portion, totals, searchFoods, FOODS } from '../app/js/ui/carbs.js';
import { TACO_FOODS } from '../app/js/data/foods.js';
import { duration } from '../app/js/ui/report.js';
import { nearestPoint } from '../app/js/ui/charts.js';

const MIN = 60 * 1000;

Deno.test('monitor: leitura antiga vira alerta de "sem dados", não de glicose', () => {
    const now = Date.now();
    const limits = { low: 70, high: 180 };
    assert.equal(evaluate({ val: 60, timeMs: now - 2 * MIN }, limits, now).kind, 'hypo');
    assert.equal(evaluate({ val: 200, timeMs: now - 2 * MIN }, limits, now).kind, 'hyper');
    assert.equal(evaluate({ val: 120, timeMs: now - 2 * MIN }, limits, now).kind, 'normal');
    assert.equal(evaluate({ val: 60, timeMs: now - 120 * MIN }, limits, now).kind, 'stale');
    assert.equal(evaluate({ val: 120, timeMs: now - 20 * MIN }, limits, now).kind, 'stale');
    assert.equal(evaluate(null, limits, now).kind, 'stale');
    // sem conexão é diferente de "sem leituras", mesmo com leitura antiga em mãos
    assert.equal(evaluate({ val: 60, timeMs: now - 2 * MIN }, limits, now, { offline: true }).kind, 'offline');
});

Deno.test('careportal: tipo de evento e glicose sempre em mg/dL', () => {
    const now = new Date('2026-10-12T12:00:00Z');
    assert.equal(buildTreatment({ notes: '' , now }), null);
    const meal = buildTreatment({ carbs: 40, insulin: 4, glucoseMgdl: NaN, notes: 'almoço', now });
    assert.equal(meal.eventType, 'Meal Bolus');
    assert.equal(meal.enteredBy, 'GlicoPage');
    const bg = buildTreatment({ carbs: NaN, insulin: NaN, glucoseMgdl: 112, notes: '', now });
    assert.equal(bg.eventType, 'BG Check');
    assert.equal(bg.units, 'mg/dl');
    assert.equal(bg.glucose, 112);
    assert.equal(bg.glucoseType, 'Finger');
    assert.equal(buildTreatment({ carbs: NaN, insulin: 2, glucoseMgdl: 140, notes: '', now }).eventType, 'Correction Bolus');
    // vai ao Nightscout com uma casa decimal
    assert.equal(buildTreatment({ carbs: 41.599998474121094, insulin: NaN, glucoseMgdl: NaN, notes: '', now }).carbs, 41.6);
    const note = buildTreatment({ carbs: NaN, insulin: NaN, glucoseMgdl: NaN, notes: 'exercício', now });
    assert.deepEqual(note, { eventType: 'Note', notes: 'exercício', enteredBy: 'GlicoPage', created_at: now.toISOString() });
});

Deno.test('careportal: recusa zero, negativo e glicemia impossível; pede confirmação de dose ou refeição grande', () => {
    // campos vazios chegam como NaN e não contam
    assert.deepEqual(checkTreatment({ carbs: 40, insulin: 4, glucoseMgdl: NaN }), {});
    assert.deepEqual(checkTreatment({ carbs: NaN, insulin: NaN, glucoseMgdl: 112 }), {});
    assert.match(checkTreatment({ carbs: NaN, insulin: -3, glucoseMgdl: NaN }).error, /insulina/i);
    assert.match(checkTreatment({ carbs: 0, insulin: NaN, glucoseMgdl: NaN }).error, /carboidratos/i);
    assert.match(checkTreatment({ carbs: NaN, insulin: NaN, glucoseMgdl: 5 }).error, /glicemia/i);
    assert.match(checkTreatment({ carbs: NaN, insulin: NaN, glucoseMgdl: 700 }).error, /glicemia/i);
    // "35" no lugar de "3,5": grava só depois de confirmar
    const big = checkTreatment({ carbs: NaN, insulin: 35, glucoseMgdl: NaN });
    assert.equal(big.error, undefined);
    assert.match(big.confirm, /35 U/);
    assert.match(checkTreatment({ carbs: 450, insulin: NaN, glucoseMgdl: NaN }).confirm, /450 g/);
    // limites: 25 U e 200 g ainda passam sem pergunta
    assert.deepEqual(checkTreatment({ carbs: 200, insulin: 25, glucoseMgdl: NaN }), {});
});

Deno.test('contador de carboidratos: porção em gramas ou medida caseira, e UGP', () => {
    const arroz = { name: 'Arroz branco, cozido', per100g: { carbs: 28.1, prot: 2.5, fat: 0.2, fiber: 1.6 } };
    const g = portion(arroz, 150);
    assert.deepEqual([g.grams, g.unit, g.carbs, g.prot, g.fat], [150, 'g', 42.2, 3.8, 0.3]);
    const colher = portion(arroz, 2, { label: 'colher de sopa cheia', g: 25 });
    assert.deepEqual([colher.grams, colher.unit, colher.carbs, colher.kcal], [50, 'colher de sopa cheia', 14.1, 62]);
    const t = totals([g, { carbs: 0, prot: 20, fat: 10, kcal: 170 }]);
    assert.equal(t.ugp.toFixed(2), ((t.prot * 4 + t.fat * 9) / 100).toFixed(2));
    assert.ok(t.ugp > 1);
});

Deno.test('careportal: glicemia do tratamento convertida para mg/dL', () => {
    assert.equal(treatmentGlucoseMgdl({ glucose: 112, units: 'mg/dl' }), 112);
    assert.equal(treatmentGlucoseMgdl({ glucose: '6.2', units: 'mmol' }), 112);
    assert.equal(treatmentGlucoseMgdl({ glucose: 6.2 }, 'mmol/L'), 112); // sem unidade: a do servidor
    assert.equal(treatmentGlucoseMgdl({ glucose: 112 }, 'mg/dl'), 112);
    assert.ok(Number.isNaN(treatmentGlucoseMgdl({})));
});

Deno.test('status: IOB, COB e basal ausentes ficam nulos, não zero', () => {
    const empty = extractMetabolic({});
    assert.equal(empty.iob, null);
    assert.equal(empty.cob, null);
    assert.equal(empty.basalText, null);
    const full = extractMetabolic({ iob: { iob: 1.25 }, cob: { cob: 0 }, basal: { current: { basal: 0.8 } } });
    assert.equal(full.iob, 1.25);
    assert.equal(full.cob, 0);
    assert.equal(full.basalText, '0,80 U/h');
});

Deno.test('relatório: duração arredonda antes de separar horas e minutos', () => {
    assert.equal(duration(45.4), '45 min');
    assert.equal(duration(59.6), '1 h 00');
    assert.equal(duration(119.6), '2 h 00');   // antes: "1 h 60"
    assert.equal(duration(125), '2 h 05');
});

Deno.test('status: espaço do banco segue o status do plugin dbsize do Nightscout', () => {
    assert.equal(dbSpace(undefined), null);
    assert.equal(dbSpace({ display: '12MiB' }), null);
    // o status do Nightscout vale (limites configurados lá)
    assert.deepEqual(dbSpace({ dataPercentage: 50, status: 'warn' }), { pct: 50, level: 'warn' });
    assert.deepEqual(dbSpace({ dataPercentage: 80, status: 'current' }), { pct: 80, level: 'current' });
    // sem status, os padrões do Nightscout: 60 % aviso, 75 % urgente
    assert.equal(dbSpace({ dataPercentage: 59 }).level, 'current');
    assert.equal(dbSpace({ dataPercentage: 60 }).level, 'warn');
    assert.equal(dbSpace({ dataPercentage: '75' }).level, 'urgent');
    assert.equal(dbSpace({ dataPercentage: 100, status: 'urgent' }).level, 'full');
});

Deno.test('busca de alimento: sem acento nem maiúsculas, todas as palavras, os que começam com o digitado primeiro', () => {
    const ids = q => searchFoods(TACO_FOODS, q).map(f => f.id);
    assert.equal(searchFoods(TACO_FOODS, '').length, TACO_FOODS.length);
    assert.equal(searchFoods(TACO_FOODS, '   ').length, TACO_FOODS.length);
    // "pao" acha "Pão"; "pao queijo" exige as duas palavras
    assert.ok(ids('pao').includes('pao_frances'));
    assert.deepEqual(ids('PÃO queijo'), ids('pao queijo'));
    assert.ok(ids('pao queijo').includes('pao_queijo') && !ids('pao queijo').includes('pao_frances'));
    // começa com o digitado vem antes do que só contém
    const arroz = searchFoods(TACO_FOODS, 'arroz');
    const firstOther = arroz.findIndex(f => !f.name.toLowerCase().startsWith('arroz'));
    assert.ok(firstOther === -1 || arroz.slice(firstOther).every(f => !f.name.toLowerCase().startsWith('arroz')));
    // também pela categoria e pelo nome da TACO
    assert.ok(searchFoods(TACO_FOODS, 'cereais').length > 5);
    assert.ok(ids('tipo 1').includes('arroz_branco'));
    assert.deepEqual(searchFoods(TACO_FOODS, 'xyzwq'), []);
});

Deno.test('busca de alimento: acha os pratos do IBGE junto com a TACO, cada um com a fonte', () => {
    assert.ok(FOODS.every(f => f.source === 'TACO' || f.source === 'IBGE'));
    const found = searchFoods(FOODS, 'pizza calabresa');
    assert.equal(found[0]?.id, 'pizza_calabresa');
    assert.equal(found[0].source, 'IBGE');
    // pelo nome do IBGE também ("calabreza", como está na tabela)
    assert.ok(searchFoods(FOODS, 'calabreza').some(f => f.id === 'pizza_calabresa'));
    assert.ok(searchFoods(FOODS, 'nhoque').map(f => f.source).sort().join() === 'IBGE,TACO');
});

Deno.test('dica dos gráficos: a leitura da hora sob o mouse, em qualquer altura; num buraco, nenhuma', () => {
    const pts = [0, 20, 40, 60, 140, 160].map(x => ({ x, skip: false }));
    assert.equal(nearestPoint(pts, 21, 12), 1);
    assert.equal(nearestPoint(pts, 29, 12), 1); // empate fica com o primeiro
    assert.equal(nearestPoint(pts, 31, 12), 2);
    assert.equal(nearestPoint(pts, 100, 12), -1); // entre 60 e 140 não há leitura
    assert.equal(nearestPoint(pts, 165, 12), 5);
    // sem valor (curva interrompida) não conta
    assert.equal(nearestPoint([{ x: 10, skip: true }, { x: 30, skip: false }], 12, 25), 1);
    assert.equal(nearestPoint([], 10, 12), -1);
});

Deno.test('conexão: o token aparece enquanto se digita e se esconde 5 s depois da última tecla', async () => {
    const { revealWhileTyping, REVEAL_MS } = await import('../app/js/ui/connection.js');
    assert.equal(REVEAL_MS, 5000);
    const input = Object.assign(new EventTarget(), { type: 'password', value: '' });
    const type = text => { input.value = text; input.dispatchEvent(new Event('input')); };
    const mask = revealWhileTyping(input, 40);
    type('leit');
    assert.equal(input.type, 'text');
    await new Promise(r => setTimeout(r, 25));
    type('leitura-1a2b');
    await new Promise(r => setTimeout(r, 25));
    assert.equal(input.type, 'text', 'cada tecla recomeça a contagem');
    await new Promise(r => setTimeout(r, 30));
    assert.equal(input.type, 'password');
    type('x');
    type('');
    assert.equal(input.type, 'password', 'campo apagado: escondido na hora');
    type('abc');
    mask();
    assert.equal(input.type, 'password', 'desconectar esconde na hora');
});

Deno.test('gráfico da insulina: resto de um bolus antigo (1 U às 04:10, visto às 11:45 em 3 h)', async () => {
    const { insulinTick, plotActive, INSULIN_AXIS_MIN_MAX } = await import('../app/js/ui/liveCharts.js');
    const { bolusSeries } = await import('../app/js/today.js');
    // marcas do eixo nunca viram "0,0" acima de zero
    assert.deepEqual([0, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2].map(insulinTick), ['0', '0,01', '0,02', '0,05', '0,1', '0,25', '0,5', '1', '2']);
    const H = 3600000, at = Date.UTC(2026, 10, 20, 7, 10), now = at + (7 * 60 + 35) * 60000;
    const s = bolusSeries({ treatments: [{ insulin: 1, created_at: new Date(at).toISOString() }], from: now - 3 * H, to: now + 30 * 60000, dia: 6, curve: 'rapid' });
    const iob = s.times.map((x, j) => ({ x, y: s.layers[0].iob[j] }));
    const act = s.times.map((x, j) => ({ x, y: s.layers[0].activity[j] }));
    // o que resta é pouco: a escala mínima deixa a curva perto do chão, sem esticar até o topo
    assert.ok(Math.max(...iob.map(p => p.y), ...act.map(p => p.y)) < INSULIN_AXIS_MIN_MAX / 2);
    const active = iob.map((p, j) => p.y >= 0.005 || act[j].y >= 0.005);
    const line = plotActive(act, active);
    const lastDrawn = line.findLastIndex(p => p.y !== null);
    assert.ok(lastDrawn > 0 && lastDrawn < line.length - 1);
    assert.equal(line[lastDrawn].y, 0, 'a curva termina no chão, não pendurada');
    assert.ok(line[lastDrawn - 1].y > 0);
    assert.ok(line.slice(lastDrawn + 1).every(p => p.y === null));
});

Deno.test('etiquetas das marcas do gráfico: uma não cobre a outra e nenhuma sai pelas pontas', async () => {
    const { placeLabels, LABEL_HEIGHT } = await import('../app/js/ui/liveCharts.js');
    // "1 U" às 11:10 e "60 g · 60 g · 6 U · 6 U" às 12:00, na mesma altura (o caso visto no celular)
    const boxes = [{ x: 185, y: 50, width: 30 }, { x: 237, y: 48, width: 130 }];
    const [a, b] = placeLabels(boxes, { top: 1, left: 30, right: 360 });
    const overlap = (p, q, wp, wq) => Math.abs(p.x - q.x) < (wp + wq) / 2 && Math.abs(p.y - q.y) < LABEL_HEIGHT;
    assert.equal(overlap(a, b, 30, 130), false);
    assert.deepEqual(a, { x: 185, y: 50 }, 'a primeira fica onde estava');
    assert.equal(b.y, 48, 'a segunda desliza para o lado, na mesma linha');
    assert.ok(b.x > 237 && b.x - 237 <= 65);
    // longa demais para deslizar: sobe uma linha
    const [, up] = placeLabels([{ x: 100, y: 80, width: 200 }, { x: 110, y: 80, width: 40 }], { top: 1 });
    assert.equal(up.y, 80 - LABEL_HEIGHT - 1);
    // sem espaço em cima: desce para baixo da marca
    const [, low] = placeLabels([{ x: 100, y: 14, width: 200 }, { x: 110, y: 14, width: 40 }], { top: 1 });
    assert.ok(low.y > 14 + LABEL_HEIGHT);
    // na ponta direita, a etiqueta inteira fica dentro do gráfico
    const [edge] = placeLabels([{ x: 358, y: 50, width: 60 }], { left: 30, right: 360 });
    assert.equal(edge.x, 330);
    // longe uma da outra: nada muda
    assert.deepEqual(placeLabels([{ x: 50, y: 40, width: 30 }, { x: 200, y: 40, width: 30 }]), [{ x: 50, y: 40 }, { x: 200, y: 40 }]);
});

Deno.test('careportal: horário do registro no fuso do paciente, sem futuro, e confirmação para mais de 24 h atrás', () => {
    const sp = makeClock('America/Sao_Paulo');
    const at = Date.UTC(2026, 10, 23, 15, 30); // 12:30 em São Paulo
    assert.equal(timeInputValue(sp, at), '2026-11-23T12:30');
    assert.equal(parseTimeInput(sp, '2026-11-23T12:30'), at);
    assert.equal(parseTimeInput(makeClock('Asia/Tokyo'), '2026-11-24T00:30'), at);
    // troca de horário (Nova York, 08/03/2026: 02:00 vira 03:00)
    const ny = makeClock('America/New_York');
    assert.equal(timeInputValue(ny, parseTimeInput(ny, '2026-03-08T04:15')), '2026-03-08T04:15');
    assert.equal(timeInputValue(ny, parseTimeInput(ny, '2026-11-01T10:00')), '2026-11-01T10:00');
    assert.ok(Number.isNaN(parseTimeInput(sp, '')));
    const now = at + 45 * 60 * 1000;
    assert.deepEqual(checkTime(at, now), {});
    assert.ok(checkTime(now + 10 * 60 * 1000, now).error);
    assert.ok(checkTime(NaN, now).error);
    assert.match(checkTime(at - 2 * 24 * 3600 * 1000, now, '21/11/2026 12:30').confirm, /21\/11\/2026 12:30/);
});

Deno.test('Careportal: horário confirmado no minuto atual não vira escolha; escolha esquecida expira', () => {
    // o seletor do celular confirmado sem mudar nada devolve o minuto atual
    assert.equal(choiceFromInput('2026-12-03T07:30', '2026-12-03T07:30'), false);
    assert.equal(choiceFromInput('2026-12-03T07:15', '2026-12-03T07:30'), true);
    assert.equal(choiceFromInput('', '2026-12-03T07:30'), false);
    // a escolha só cai depois de mais de 30 min com a página escondida
    const now = Date.UTC(2026, 11, 3, 10);
    assert.equal(choiceExpired(null, now), false);
    assert.equal(choiceExpired(now - CHOICE_HIDDEN_MS, now), false);
    assert.equal(choiceExpired(now - CHOICE_HIDDEN_MS - 1, now), true);
    assert.equal(choiceExpired(now - 10 * 60 * 60 * 1000, now), true);
});
