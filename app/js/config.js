// Configuração central: faixas glicêmicas, cores e limites usados em todo o app.
// Valores internos sempre em mg/dL (é o que a API do Nightscout entrega em `sgv`).

// Faixas glicêmicas do PERFIL ATIVO (profiles.js). Objeto único e mutável: todos os módulos
// que importam RANGES enxergam a troca de perfil. Padrão: adulto (Consenso 2019).
export const RANGES = {
    veryLow: 54,    // < 54  → muito baixo (nível 2)
    low: 70,        // 54–69 → baixo (nível 1); 63 na gestação
    high: 180,      // alvo até 180; 140 na gestação
    veryHigh: 250,  // > 250 → muito alto
    tightLow: 70,   // alvo estrito (TITR): 70–140; 70–144 em pediatria (ISPAD 2024)
    tightHigh: 140
};

// Onde está o código-fonte (rodapé, ao lado da licença). A AGPL pede que quem usa uma versão
// publicada tenha acesso ao código dela: quem publicar uma versão modificada troca este endereço
// pelo do próprio repositório.
export const SOURCE_URL = 'https://github.com/folhabranca/glicopage';

export function setRanges(ranges) {
    Object.assign(RANGES, ranges);
}

// Limiares FIXOS dos eventos do Consenso 2023 (tabela 4): não mudam com o perfil
export const EVENT_THRESHOLDS = Object.freeze({ hypo: 70, veryLow: 54, high: 180, veryHigh: 250 });

export const RANGE_KEYS = Object.freeze(['veryLow', 'low', 'target', 'high', 'veryHigh']);

export function classify(mgdl) {
    if (mgdl < RANGES.veryLow) return 'veryLow';
    if (mgdl < RANGES.low) return 'low';
    if (mgdl <= RANGES.high) return 'target';
    if (mgdl <= RANGES.veryHigh) return 'high';
    return 'veryHigh';
}

// Cor sólida de cada faixa (e do destaque) nos gráficos: tokens --range-* e --accent do tema escuro
// de app/css/app.css. palette.js (refreshColors) troca pelos do tema atual antes de desenhar, por
// isso o objeto não é congelado. Barras e fatias usam a mesma cor translúcida (palette.js, rangeFill).
export const RANGE_COLORS = {
    veryLow: '#c0392b', low: '#e5534b', target: '#3fa66b', high: '#e8b339', veryHigh: '#ee8a3a', accent: '#5b9cf5'
};

export const LIMITS = Object.freeze({
    maxPeriodDays: 90,
    staleMinutes: 15,           // leitura mais antiga que isso não dispara alerta de glicose, e o card a mostra como antiga
    hideReadingMinutes: 60,     // mais antiga que isso: o card "Glicose agora" nem mostra o valor
    requestTimeoutMs: 15 * 1000,
    requestConcurrency: 3
});
