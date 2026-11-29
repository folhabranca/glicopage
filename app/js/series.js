// Leituras em volta de um instante (puro): usado pelos relatórios de refeições, madrugada,
// correções e locais de aplicação. `readings`: [{ timeMs, val (mg/dL) }] em ordem de tempo.

// Índice da primeira leitura em `t` ou depois (busca binária)
export function firstAtOrAfter(readings, t) {
    let lo = 0;
    let hi = readings.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (readings[mid].timeMs < t) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

// Leituras em [from, to]
export function between(readings, from, to) {
    const out = [];
    for (let i = firstAtOrAfter(readings, from); i < readings.length && readings[i].timeMs <= to; i++) out.push(readings[i]);
    return out;
}

// A leitura mais perto de `t`, a até `tolMs` (null se nenhuma)
export function readingNear(readings, t, tolMs) {
    const i = firstAtOrAfter(readings, t);
    let best = null;
    for (const r of [readings[i - 1], readings[i]]) {
        if (r && Math.abs(r.timeMs - t) <= tolMs && (!best || Math.abs(r.timeMs - t) < Math.abs(best.timeMs - t))) best = r;
    }
    return best;
}

const MIN = 60 * 1000;

// Parte de [from, to] coberta por leituras (0–1), pelo tempo coberto: duas leituras seguidas a até
// ~1,2 intervalo (6 min no mínimo) uma da outra cobrem o intervalo entre elas; uma leitura antes de um
// buraco cobre um intervalo. Contar leituras ÷ esperadas errava quando o intervalo do sensor muda no
// período (de 2 em 2 min para 4 em 4 min: as noites de 4 min pareciam ter metade do sensor).
export function coverage(readings, from, to, stepMs) {
    const list = between(readings, from, to);
    if (!list.length || to <= from) return 0;
    const ownMs = Math.max(5 * MIN, stepMs);
    const joinMs = Math.max(6 * MIN, 1.2 * stepMs);
    let covered = 0;
    for (let i = 0; i < list.length; i++) {
        const gap = i + 1 < list.length ? list[i + 1].timeMs - list[i].timeMs : Infinity;
        covered += gap <= joinMs ? gap : Math.min(ownMs, Math.max(0, to - list[i].timeMs));
    }
    return Math.min(1, covered / (to - from));
}

// Só números de verdade: isFinite(null) é true (null vira 0), e um valor que falta (noite sem a
// leitura das 06:00, refeição sem a de 2 h depois) entraria como zero na mediana e na média
const finite = x => typeof x === 'number' && Number.isFinite(x);

export const median = values => {
    const v = values.filter(finite).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

export const average = values => {
    const v = values.filter(finite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

// Inclinação (mg/dL por hora) da reta que melhor passa pelas leituras (mínimos quadrados)
export function slopePerHour(readings) {
    if (readings.length < 3) return null;
    const t0 = readings[0].timeMs;
    const xs = readings.map(r => (r.timeMs - t0) / 3600000);
    const ys = readings.map(r => r.val);
    const mx = average(xs);
    const my = average(ys);
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) ** 2;
    }
    return den ? num / den : null;
}
