// tests/alarm.test.js
import assert from 'node:assert/strict';
import { readingGap, nextCheckIn, shouldAlert, limitsProblem, refreshPlan, checkInterval, isHandheld } from '../app/js/alarm.js';

const MIN = 60 * 1000;
const SEC = 1000;
const NOW = Date.UTC(2026, 10, 1, 15, 0);
const at = (...minutesAgo) => minutesAgo.map(m => ({ timeMs: NOW - m * MIN }));

Deno.test('alarme: intervalo do sensor medido nas últimas leituras, entre 1 e 5 min', () => {
    assert.equal(readingGap(at(15, 10, 5, 0)), 5 * MIN);          // Dexcom
    assert.equal(readingGap(at(3, 2, 1, 0)), 1 * MIN);            // Libre 3
    assert.equal(readingGap(at(30, 15, 0)), 5 * MIN);             // buraco: no máximo 5
    assert.equal(readingGap(at(0.4, 0.2, 0)), 1 * MIN);           // duplicadas: no mínimo 1
    assert.equal(readingGap(at(20, 15, 10, 9)), 5 * MIN);         // mediana ignora um intervalo fora do padrão
    assert.equal(readingGap(at(0)), 5 * MIN);                     // uma leitura só: o mais comum
    assert.equal(readingGap([]), 5 * MIN);
});

Deno.test('alarme: confere logo depois da próxima leitura esperada', () => {
    // leitura de 1 min atrás, sensor de 5 min: a próxima chega em 4 min; confere 30 s depois
    assert.equal(nextCheckIn(NOW - 1 * MIN, 5 * MIN, NOW), 4 * MIN + 30 * SEC);
    // a esperada já passou e não chegou: tenta de novo a cada minuto
    assert.equal(nextCheckIn(NOW - 7 * MIN, 5 * MIN, NOW), 1 * MIN);
    // perto demais: espera pelo menos 15 s
    assert.equal(nextCheckIn(NOW - 5 * MIN - 25 * SEC, 5 * MIN, NOW), 15 * SEC);
    // sem leitura ou sem conexão: a cada minuto
    assert.equal(nextCheckIn(null, 5 * MIN, NOW), 1 * MIN);
});

Deno.test('alarme: toca na mudança e repete a cada leitura nova, no máximo a cada 5 min', () => {
    const last = { kind: 'hypo', at: NOW - 2 * MIN, readingMs: NOW - 2 * MIN };
    assert.equal(shouldAlert({ kind: 'normal' }, NOW, last, NOW), false);
    assert.equal(shouldAlert({ kind: 'hyper' }, NOW, last, NOW), true);                  // mudou: na hora
    assert.equal(shouldAlert({ kind: 'hypo' }, NOW, { kind: 'normal' }, NOW), true);     // começou
    assert.equal(shouldAlert({ kind: 'hypo' }, NOW, last, NOW), false);                  // leitura nova, mas só 2 min
    const old = { kind: 'hypo', at: NOW - 5 * MIN, readingMs: NOW - 5 * MIN };
    assert.equal(shouldAlert({ kind: 'hypo' }, NOW, old, NOW), true);                    // 5 min e leitura nova
    assert.equal(shouldAlert({ kind: 'hypo' }, NOW - 5 * MIN, old, NOW), false);         // 5 min, mesma leitura
    // sem leituras ou sem conexão não há leitura nova: repete a cada 5 min
    assert.equal(shouldAlert({ kind: 'stale' }, null, { kind: 'stale', at: NOW - 5 * MIN }, NOW), true);
    assert.equal(shouldAlert({ kind: 'offline' }, null, { kind: 'offline', at: NOW - 4 * MIN }, NOW), false);
});

Deno.test('alarmes: limites próprios com a baixa abaixo da alta e dentro do possível', () => {
    assert.equal(limitsProblem(70, 180), null);
    assert.equal(limitsProblem(100, 120), null);
    // baixa acima da alta: tocaria o tempo todo
    assert.match(limitsProblem(150, 120), /baixa.*abaixo da alta/i);
    assert.match(limitsProblem(110, 120), /20 mg\/dL/);
    assert.match(limitsProblem(30, 180), /baixa/i);
    assert.match(limitsProblem(70, 400), /alta/i);
    assert.match(limitsProblem(NaN, 180), /baixa/i);
});

Deno.test('refreshPlan: busca tudo depois da próxima leitura e, até lá, confere a cada 1 min; atrasada, confere a cada 20 s', () => {
    const MIN = 60 * 1000;
    const now = Date.parse('2026-11-08T12:00:00Z');
    const gap = 5 * MIN;
    // até a próxima leitura (daqui a 4,5 min), confere leitura e tratamento mais novos a cada 1 min
    assert.deepEqual(refreshPlan({ newestMs: now - MIN, gapMs: gap, lastFullAt: now, now }), { action: 'probe', wait: MIN });
    // a menos de 1 min da leitura esperada: busca tudo logo depois dela
    assert.deepEqual(refreshPlan({ newestMs: now - 4.5 * MIN, gapMs: gap, lastFullAt: now, now }), { action: 'full', wait: MIN });
    assert.deepEqual(refreshPlan({ newestMs: now - 4.75 * MIN, gapMs: gap, lastFullAt: now, now }), { action: 'full', wait: 45 * 1000 });
    // no Wi-Fi, a cada 30 s; a 45 s da leitura esperada, ainda confere antes dela
    assert.deepEqual(refreshPlan({ newestMs: now - MIN, gapMs: gap, lastFullAt: now, now, checkMs: 30 * 1000 }), { action: 'probe', wait: 30 * 1000 });
    assert.deepEqual(refreshPlan({ newestMs: now - 4.75 * MIN, gapMs: gap, lastFullAt: now, now, checkMs: 30 * 1000 }), { action: 'probe', wait: 30 * 1000 });
    assert.deepEqual(refreshPlan({ newestMs: now - 5 * MIN, gapMs: gap, lastFullAt: now, now, checkMs: 30 * 1000 }), { action: 'full', wait: 30 * 1000 });
    // nunca antes de 15 s
    assert.deepEqual(refreshPlan({ newestMs: now - 5.4 * MIN, gapMs: gap, lastFullAt: now, now }), { action: 'full', wait: 15 * 1000 });
    // atrasada: só a mais nova, a cada 20 s
    assert.deepEqual(refreshPlan({ newestMs: now - 6 * MIN, gapMs: gap, lastFullAt: now - MIN, now }), { action: 'probe', wait: 20 * 1000 });
    // atrasada, mas a busca completa já tem 5 min: tudo de novo (loop e tratamentos)
    assert.equal(refreshPlan({ newestMs: now - 8 * MIN, gapMs: gap, lastFullAt: now - 5 * MIN, now }).action, 'full');
    // sensor parado há muito: confere a cada minuto
    assert.deepEqual(refreshPlan({ newestMs: now - 30 * MIN, gapMs: gap, lastFullAt: now - MIN, now }), { action: 'probe', wait: MIN });
    // sem leituras: tudo, em 1 min
    assert.deepEqual(refreshPlan({ newestMs: null, gapMs: gap, lastFullAt: 0, now }), { action: 'full', wait: MIN });
});

Deno.test('checkInterval: 30 s no Wi-Fi ou cabo, 1 min nos dados móveis, com economia de dados ou sem saber a rede', () => {
    const MIN = 60 * 1000;
    assert.equal(checkInterval({ type: 'wifi' }), 30 * 1000);
    assert.equal(checkInterval({ type: 'ethernet' }), 30 * 1000);
    assert.equal(checkInterval({ type: 'cellular' }), MIN);
    assert.equal(checkInterval({ type: 'bluetooth' }), MIN);
    // economia de dados ligada vence o Wi-Fi
    assert.equal(checkInterval({ type: 'wifi', saveData: true }), MIN);
    // computador (Chrome/Edge dizem que não é móvel, mas não dizem a rede): 30 s
    assert.equal(checkInterval({ effectiveType: '4g' }, { mobile: false }), 30 * 1000);
    assert.equal(checkInterval({ type: 'unknown' }, { mobile: false }), 30 * 1000);
    assert.equal(checkInterval({ saveData: true }, { mobile: false }), MIN);
    // celular sem dizer a rede, ou sem a API (Safari, Firefox): 1 min
    assert.equal(checkInterval({ effectiveType: '4g' }, { mobile: true }), MIN);
    assert.equal(checkInterval(undefined, undefined), MIN);
});

Deno.test('isHandheld: celular e tablet, pelo Chrome, pelo nome do sistema ou pelos toques do iPad', () => {
    assert.equal(isHandheld({ uaData: { mobile: true } }), true);
    assert.equal(isHandheld({ ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131 Mobile Safari/537.36' }), true);
    assert.equal(isHandheld({ ua: 'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/131 Safari/537.36' }), true); // tablet
    assert.equal(isHandheld({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' }), true);
    assert.equal(isHandheld({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5 }), true); // iPad
    assert.equal(isHandheld({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 0 }), false);
    assert.equal(isHandheld({ uaData: { mobile: false }, ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131 Safari/537.36' }), false);
    assert.equal(isHandheld(), false);
});
