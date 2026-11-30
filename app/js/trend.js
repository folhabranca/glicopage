// Seta de tendência calculada pela página, a partir das leituras mais recentes.
// A seta que o uploader manda (`direction`) nem sempre presta: o xDrip com a fonte "NSEmulator"
// manda "Flat" em quase toda leitura, e leituras de minuto em minuto viram setas duplas por ruído.
//
// Janela: da leitura mais nova para trás, até juntar pelo menos 3 leituras cobrindo pelo menos
// 4 min, sem usar leitura com mais de 15 min. Ela se ajusta sozinha à frequência do sensor: com
// leitura a cada 1 min, usa 5 leituras (4 min); a cada 2 min (Smart 2.0), 3 leituras (4 min); a cada
// 4 ou 5 min (Libre 2 pelo xDrip, Sibionics, SmartGuide, Dexcom), 3 leituras (8 a 10 min). Com o
// Libre 1 por escaneamento (15 min) não há leituras suficientes: vale a seta do uploader.
// Validada com 30 dias de dados reais (Smart 2.0 de 1–2 min e Libre 2 de 4 min) e com as mesmas
// leituras reamostradas a 2, 3, 4 e 5 min: foi a melhor ou empatou em todos os intervalos, contra
// janelas fixas de 10, 12 e 15 min e "as últimas 4 leituras".
// A inclinação é a de mínimos quadrados de todas as leituras da janela.

const MIN = 60 * 1000;
export const TREND_MIN_SPAN_MS = 4 * MIN;
export const TREND_MAX_AGE_MS = 15 * MIN;
const MIN_POINTS = 3;

// Faixas em mg/dL por minuto, as mesmas das setas da Dexcom e do Nightscout
export function directionFromRate(rate) {
    const r = Math.abs(rate);
    if (r < 1) return 'Flat';
    const up = rate > 0;
    if (r < 2) return up ? 'FortyFiveUp' : 'FortyFiveDown';
    if (r < 3) return up ? 'SingleUp' : 'SingleDown';
    return up ? 'DoubleUp' : 'DoubleDown';
}

// readings: [{ timeMs, val (mg/dL) }] em ordem de tempo. Retorna { direction, rate, count, spanMs }
// da leitura mais nova, ou null quando não há leituras suficientes (aí vale a seta do uploader).
export function computeTrend(readings) {
    const cur = readings?.at(-1);
    if (!cur) return null;
    const pts = [cur];
    for (let i = readings.length - 2; i >= 0; i--) {
        const age = cur.timeMs - readings[i].timeMs;
        if (age > TREND_MAX_AGE_MS) break;
        pts.push(readings[i]);
        if (age >= TREND_MIN_SPAN_MS && pts.length >= MIN_POINTS) break;
    }
    const spanMs = cur.timeMs - pts.at(-1).timeMs;
    if (pts.length < MIN_POINTS || spanMs < TREND_MIN_SPAN_MS) return null;
    // x em minutos antes da leitura mais nova
    const xs = pts.map(p => (p.timeMs - cur.timeMs) / MIN);
    const mx = xs.reduce((a, x) => a + x, 0) / xs.length;
    const my = pts.reduce((a, p) => a + p.val, 0) / pts.length;
    let num = 0, den = 0;
    pts.forEach((p, i) => { num += (xs[i] - mx) * (p.val - my); den += (xs[i] - mx) ** 2; });
    if (!den) return null;
    const rate = num / den;
    return { direction: directionFromRate(rate), rate, count: pts.length, spanMs };
}

// Variação mostrada ao lado da seta, nas mesmas leituras dela: o ritmo vezes o período coberto.
// Assim a variação e a seta nunca se contradizem (a diferença entre as duas últimas leituras, com
// um pico do sensor no meio, podia dizer "−14 em 10 min" ao lado de "Estável").
export function trendChange(trend) {
    const min = trend.spanMs / MIN;
    return { mgdl: trend.rate * min, min: Math.max(1, Math.round(min)) };
}
