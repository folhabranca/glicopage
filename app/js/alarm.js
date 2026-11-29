import { t } from './i18n.js';
// Quando os alarmes do navegador conferem o Nightscout e quando tocam de novo (puro: testado em
// tests/alarm.test.js). O sensor manda uma leitura a cada 1 min (Libre 3, alguns xDrip) ou
// 5 min (Dexcom): conferir no ritmo dele evita consultas inúteis e não atrasa o alarme.

const MIN = 60 * 1000;
const MARGIN = 30 * 1000;      // a leitura leva alguns segundos para chegar ao Nightscout
const RETRY = MIN;             // leitura atrasada, sem leitura ou sem conexão
const SOONEST = 15 * 1000;
const REPEAT_MS = 5 * MIN;

// Intervalo entre leituras: mediana das últimas, entre 1 e 5 min (sem histórico: 5)
export function readingGap(readings) {
    const times = (readings || []).slice(-4).map(r => r.timeMs);
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    if (!gaps.length) return 5 * MIN;
    const median = gaps[Math.floor(gaps.length / 2)];
    return Math.min(5 * MIN, Math.max(MIN, median));
}

// Daqui a quanto conferir: logo depois da próxima leitura esperada
export function nextCheckIn(latestMs, gapMs, now = Date.now()) {
    if (!latestMs) return RETRY;
    const wait = latestMs + gapMs + MARGIN - now;
    return wait > 0 ? Math.max(SOONEST, wait) : RETRY;
}

// De quanto em quanto conferir leitura e tratamento mais novos entre as leituras, pela rede:
// `connection` é navigator.connection (Network Information API, que só o Chrome do Android diz se é
// Wi-Fi ou dados móveis; Safari e Firefox não têm) e `uaData`, navigator.userAgentData (Chrome e Edge).
// Wi-Fi ou cabo: 30 s. Dados móveis, outra rede ou "Economia de dados" ligada: 1 min. Sem saber a
// rede: 30 s num computador que diz não ser móvel (quase sempre Wi-Fi ou cabo); senão 1 min.
const FAST_CHECK_MS = 30 * 1000;
export function checkInterval(connection, uaData) {
    if (connection?.saveData) return MIN;
    const type = connection?.type;
    if (type === 'wifi' || type === 'ethernet') return FAST_CHECK_MS;
    if (type && type !== 'unknown') return MIN;
    return uaData?.mobile === false ? FAST_CHECK_MS : MIN;
}

// Tempo real: quando buscar de novo, e se tudo ('full') ou só a leitura e o tratamento mais novos
// ('probe', que busca tudo se um deles chegou). Antes da próxima leitura esperada, busca tudo logo
// depois dela (como os alarmes) e, até lá, confere a cada `checkMs` (checkInterval: 30 s ou 1 min): um bolus ou carboidrato que chega
// ao Nightscout entre duas leituras (o app do celular leva de segundos a um minuto para enviar)
// aparece em até `checkMs`, e não só na leitura seguinte. Atrasada, confere a cada 20 s (a cada 1 min
// depois de 10 min de atraso), e busca tudo pelo menos a cada 5 min (o loop muda mesmo com o
// sensor parado).
const PROBE_MS = 20 * 1000;
const LATE_SLOW_MS = 10 * MIN;
const FULL_MAX_MS = 5 * MIN;
export function refreshPlan({ newestMs, gapMs, lastFullAt, now = Date.now(), checkMs = MIN }) {
    if (!newestMs) return { action: 'full', wait: RETRY };
    const dueIn = newestMs + gapMs + MARGIN - now;
    if (dueIn > checkMs) return { action: 'probe', wait: checkMs };
    if (dueIn > 0) return { action: 'full', wait: Math.max(SOONEST, dueIn) };
    if (now - lastFullAt >= FULL_MAX_MS) return { action: 'full', wait: PROBE_MS };
    return { action: 'probe', wait: -dueIn > LATE_SLOW_MS ? MIN : PROBE_MS };
}

// Toca quando o estado muda; enquanto durar, a cada leitura nova, no máximo a cada REPEAT_MS.
// `last`: { kind, at, readingMs } do último alarme. Sem leituras ou sem conexão não há leitura nova:
// repete a cada REPEAT_MS.
export function shouldAlert(result, readingMs, last, now = Date.now()) {
    if (result.kind === 'normal') return false;
    if (result.kind !== last.kind) return true;
    if (now - last.at < REPEAT_MS) return false;
    if (result.kind === 'hypo' || result.kind === 'hyper') return readingMs > last.readingMs;
    return true;
}

// Limites próprios (mg/dL): null quando valem; senão, o problema numa frase. `fmt` escreve um valor
// em mg/dL na unidade da tela. Os campos aceitam baixa de 40 a 150 e alta de 120 a 350; a baixa
// acima da alta (ou colada nela) faria o alarme tocar o tempo todo.
export function limitsProblem(low, high, fmt = v => `${v} mg/dL`) {
    if (!(low >= 40 && low <= 150)) return t('alarm.lowRange', { min: fmt(40), max: fmt(150) });
    if (!(high >= 120 && high <= 350)) return t('alarm.highRange', { min: fmt(120), max: fmt(350) });
    if (high - low < 20) return t('alarm.gap', { gap: fmt(20) });
    return null;
}

// Celular ou tablet (onde a tela bloqueada congela a página e os alarmes não tocam): o Chrome e o Edge
// dizem (userAgentData.mobile); nos outros, pelo nome do sistema. O iPad com iPadOS se apresenta como
// Mac, e só os toques (maxTouchPoints) o denunciam.
export function isHandheld({ uaData, ua = '', maxTouchPoints = 0 } = {}) {
    if (uaData && typeof uaData.mobile === 'boolean' && uaData.mobile) return true;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    return /Macintosh/.test(ua) && maxTouchPoints > 1;
}
