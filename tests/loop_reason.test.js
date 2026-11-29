// tests/loop_reason.test.js
import assert from 'node:assert/strict';
import { describeLoopReason } from '../app/js/loopReason.js';

Deno.test('loop: frases comuns em português; o resto passa como veio', () => {
    assert.equal(describeLoopReason(''), 'Nenhuma ação do loop no momento.');
    assert.equal(describeLoopReason(undefined), 'Nenhuma ação do loop no momento.');
    assert.equal(describeLoopReason('no temp required'), 'sem necessidade de basal temporária');
    assert.equal(describeLoopReason('temp basal of 0.85U/h for 30m required'), 'basal temporária de 0.85 U/h por 30 min');
    assert.equal(describeLoopReason('Enacted temp basal 1.2U/h'), 'basal temporária de 1.2 U/h');
    assert.equal(describeLoopReason('Microbolusing 0.3U'), 'Microbolusing 0.3U');
    assert.equal(describeLoopReason('Eventual BG 180 is greater than 120, insulin 1.5U'), 'Eventual BG 180 acima de 120, insulina 1.5 U');
    assert.equal(describeLoopReason('minGuardBG 60 is less than 70; carbs 15g'), 'minGuardBG 60 abaixo de 70; 15 g de carboidratos');
});

Deno.test('loop: mensagem longa fica só com a decisão (depois da última seta)', () => {
    const long = 'COB: 0, Dev: -5, BGI: -1.2, ISF: 45, CR: 12, Target: 100, minPredBG 92, minGuardBG 88, IOBpredBG 95, UAMpredBG 97; Eventual BG 98 >= 100 -> no temp required';
    assert.equal(describeLoopReason(long), 'sem necessidade de basal temporária');
});
