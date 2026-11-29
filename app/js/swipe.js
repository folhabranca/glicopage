// Deslizar o dedo entre as abas (celular). Puro: decide se um toque foi um gesto de lado e para
// qual aba ele leva; quem liga aos eventos de toque é ui/swipeTabs.js.

// Um gesto conta quando anda pelo menos `minDx` px de lado, bem mais de lado do que na vertical
// (`ratio` vezes) e em menos de `maxMs` (um arrasto lento é leitura, não troca de aba).
export function swipeDirection({ dx, dy, dt }, { minDx = 70, ratio = 2, maxMs = 800 } = {}) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || dt > maxMs) return null;
    if (Math.abs(dx) < minDx || Math.abs(dx) < ratio * Math.abs(dy)) return null;
    // dedo para a esquerda: a próxima aba (como virar a página)
    return dx < 0 ? 'next' : 'prev';
}

// Aba de destino na ordem da barra; null na primeira (para trás) e na última (para frente)
export function swipeTarget(order, current, direction) {
    const i = order.indexOf(current);
    if (i < 0 || !direction) return null;
    const j = direction === 'next' ? i + 1 : i - 1;
    return j >= 0 && j < order.length ? order[j] : null;
}
