// Estado compartilhado entre os módulos da interface.
import { localClock } from './clock.js';

export const state = {
    client: null,          // cliente da API (api.js), criado ao conectar
    reportClient: null,    // cliente para o qual o relatório já foi buscado (a aba busca só na primeira vez)
    connected: false,
    periodDays: 14,        // atalho selecionado (padrão: 14 dias, mínimo do consenso); null = personalizado
    lastPeriod: null,      // { start, end, days } usado no último relatório
    lastReadings: null,    // leituras normalizadas do último relatório
    lastSensorContext: null, // trocas de sensor e medições de glicosímetro (sensorContext.js)
    lastLoop: null,          // uso do loop no período (loopUsage.js); null sem loop
    lastInsulin: null,     // insulina e carboidratos por dia (insulin.js) + { available }
    lastTreatments: null,  // tratamentos do período, sem repetidos (null: não baixados)
    lastInventory: null,   // o que há de cada registro no período (dataCheck.js)
    lastProfiles: null,    // perfis do Nightscout (profile.json)
    lastCorrections: null, // sensibilidade observada no cartão Correções: { observed, count }
    serverSettings: null,  // settings de /api/v1/status.json
    previewUrl: null,      // Nightscout da foto guardada da tela, enquanto conecta (screenSnapshot.js)
    clock: localClock,     // fuso do paciente (perfil do Nightscout) — clock.js
    profileId: 'adult',    // perfil de metas (profiles.js), salvo por Nightscout
    unitsPref: 'auto'      // 'auto' | 'mg/dL' | 'mmol/L'
};

// Funções de redesenho registradas pelos módulos (tema, unidade)
const redrawers = new Set();

export function onRedraw(fn) {
    redrawers.add(fn);
}

export function redrawAll() {
    for (const fn of redrawers) {
        try {
            fn();
        } catch (err) {
            console.error('[GlicoPage] falha ao redesenhar:', err);
        }
    }
}

// Limpeza ao trocar de Nightscout ou desconectar: nenhum dado do paciente anterior
// pode continuar na tela (nem ser atribuído ao novo servidor num relatório impresso).
const resetters = new Set();

export function onReset(fn) {
    resetters.add(fn);
}

export function resetSession() {
    state.lastPeriod = null;
    state.lastReadings = null;
    state.lastSensorContext = null;
    state.lastLoop = null;
    state.lastInsulin = null;
    state.lastTreatments = null;
    state.lastInventory = null;
    state.lastProfiles = null;
    state.lastCorrections = null;
    state.serverSettings = null;
    state.previewUrl = null;
    state.clock = localClock;
    for (const fn of resetters) {
        try {
            fn();
        } catch (err) {
            console.error('[GlicoPage] falha ao limpar estado:', err);
        }
    }
    document.dispatchEvent(new CustomEvent('glicopage:reset'));
}

// Contador para descartar respostas antigas: só a requisição mais recente desenha na tela
export function sequencer() {
    let current = 0;
    return {
        next: () => ++current,
        isCurrent: id => id === current,
        cancel: () => { current++; }
    };
}
