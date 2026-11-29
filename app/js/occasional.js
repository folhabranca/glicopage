// Buscas que não precisam acompanhar cada leitura (puro: testado em tests/occasional.test.js).

const HALF_HOUR = 30 * 60 * 1000;
const HOUR = 2 * HALF_HOUR;

// Guarda a resposta de `load()` por cliente e chave até `maxAgeMs`, como { ok, value } ou
// { ok: false, error }. Falha não fica guardada: a próxima chamada tenta de novo. Chamadas em
// paralelo esperam a mesma busca. `forget()` apaga tudo.
export function createOccasional(now = Date.now) {
    const kept = new Map(); // chave → { client, at, answer }
    function occasional(client, key, maxAgeMs, load) {
        const hit = kept.get(key);
        if (hit && hit.client === client && now() - hit.at < maxAgeMs) return hit.answer;
        const answer = Promise.resolve().then(load).then(value => ({ ok: true, value }), error => ({ ok: false, error }));
        const entry = { client, at: now(), answer };
        kept.set(key, entry);
        answer.then(result => { if (!result.ok && kept.get(key) === entry) kept.delete(key); });
        return answer;
    }
    occasional.forget = () => kept.clear();
    return occasional;
}

// Tratamentos das últimas 24 h (ou 30 h com o gráfico de 24 h: `hours` = 24, mais 6 h antes, para a
// insulina e os carboidratos que ainda agem no começo dele) em dois trechos: o antigo, de `since` até `boundary`, em meias horas
// redondas para o endereço ficar igual por 30 min (o cache da API guarda intervalos fechados); e o
// recente, de `boundary` em diante, sempre fresco
// O tratamento mais novo das últimas 24 h no Nightscout (`newest`) ainda não está na tela? `known`:
// os tratamentos da última busca completa (null: ela falhou; nada a comparar). Compara pelo _id;
// sem ele, pelo horário e tipo.
export function isNewTreatment(newest, known) {
    if (!newest || !Array.isArray(known)) return false;
    const same = t => (newest._id ? t._id === newest._id : t.created_at === newest.created_at && t.eventType === newest.eventType);
    return !known.some(same);
}

export function treatmentWindows(now, dayStart, hours = 12) {
    return {
        since: Math.min(dayStart, Math.floor((now - Math.max(24, hours + 6) * HOUR) / HALF_HOUR) * HALF_HOUR),
        boundary: Math.floor((now - 2 * HOUR) / HALF_HOUR) * HALF_HOUR
    };
}
