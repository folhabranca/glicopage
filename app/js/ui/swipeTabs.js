// Deslizar o dedo para a esquerda ou para a direita troca de aba no celular (Tempo real → Diário →
// Relatório → Careportal). O gesto não vale onde o dedo já faz outra coisa:
//  - gráficos (arrastar mostra os valores), campos, listas de opções e diálogos abertos;
//  - áreas que rolam de lado (índice do relatório, tabelas largas, mapa de calor, botões de período);
//  - as bordas da tela, onde o Android e o iPhone têm o gesto de voltar;
//  - o modo painel (sem abas) e telas sem toque (mouse).
// Cada aba guarda a posição da rolagem: voltar a ela pelo gesto volta ao mesmo ponto.
import { swipeDirection, swipeTarget } from '../swipe.js';
import { panelView } from '../panel.js';

const EDGE_PX = 24;
const BLOCKED = 'canvas, input, select, textarea, [contenteditable], dialog, .no-swipe';

function scrollsSideways(el) {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
        const o = getComputedStyle(node).overflowX;
        if ((o === 'auto' || o === 'scroll') && node.scrollWidth > node.clientWidth + 1) return true;
    }
    return false;
}

export function startsSwipe(target, x) {
    if (!(target instanceof Element)) return false;
    if (x < EDGE_PX || x > innerWidth - EDGE_PX) return false;
    if (target.closest(BLOCKED) || document.querySelector('dialog[open]')) return false;
    return !scrollsSideways(target);
}

export function initSwipeTabs({ order, current, select }) {
    if (panelView(location.search)) return;
    const touch = matchMedia('(pointer: coarse)');
    const scrolls = new Map();
    let start = null;
    addEventListener('touchstart', event => {
        start = null;
        if (!touch.matches || event.touches.length !== 1 || document.body.classList.contains('panel-on')) return;
        const p = event.touches[0];
        if (!startsSwipe(event.target, p.clientX)) return;
        start = { x: p.clientX, y: p.clientY, t: event.timeStamp };
    }, { passive: true });
    // um segundo dedo (zoom) cancela
    addEventListener('touchmove', event => { if (event.touches.length > 1) start = null; }, { passive: true });
    addEventListener('touchcancel', () => { start = null; }, { passive: true });
    addEventListener('touchend', event => {
        if (!start) return;
        const p = event.changedTouches[0];
        const dir = swipeDirection({ dx: p.clientX - start.x, dy: p.clientY - start.y, dt: event.timeStamp - start.t });
        start = null;
        // texto selecionado com o dedo: era seleção, não troca de aba
        if (!dir || String(getSelection?.() || '').trim()) return;
        const from = current();
        const to = swipeTarget(order, from, dir);
        if (!to) return;
        scrolls.set(from, scrollY);
        select(to);
        const y = scrolls.get(to) ?? 0;
        requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' }));
    }, { passive: true });
}
