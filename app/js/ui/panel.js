// Modo painel (?painel, ?painel=glicose, ?painel=graficos): só o Tempo real, ocupando a tela, no
// tema escuro, para uma tela de acompanhamento. O resto do app segue igual: busca, agendamento,
// leitura antiga e alarmes. Aqui: tela cheia, tela sempre acesa (Wake Lock), botões que somem
// sozinhos e o deslocamento contra marcas na tela. O CSS faz o layout (body.panel).
import { $, show, setText } from '../dom.js';
import { panelView, withoutPanel, burnInOffset } from '../panel.js';
import { refreshColors } from '../palette.js';
import { redrawAll } from '../state.js';
import { t } from '../i18n.js';

const IDLE_MS = 4000;              // botões somem depois de 4 s sem mexer
const SHIFT_MS = 3 * 60 * 1000;    // o conteúdo muda de lugar a cada 3 min

const fullscreenElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
const canFullscreen = () => Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

function toggleFullscreen() {
    const root = document.documentElement;
    if (fullscreenElement()) return (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document);
    return (root.requestFullscreen ?? root.webkitRequestFullscreen)?.call(root, { navigationUI: 'hide' });
}

// Tela sempre acesa enquanto o painel está à vista. O navegador solta o pedido quando a página
// some (outra aba, tela bloqueada): pede de novo ao voltar.
function keepAwake() {
    let lock = null;
    const say = text => setText('panel-awake', text);
    const request = async () => {
        if (!('wakeLock' in navigator)) { say(t('panel.noWakeLock')); return; }
        if (lock || document.visibilityState !== 'visible') return;
        try {
            lock = await navigator.wakeLock.request('screen');
            say(t('panel.awake'));
            lock.addEventListener('release', () => { lock = null; });
        } catch {
            say(t('panel.mayDim'));
        }
    };
    request();
    document.addEventListener('visibilitychange', request);
    // alguns navegadores só aceitam depois de um toque
    addEventListener('pointerdown', request);
}

export function initPanel() {
    const view = panelView(location.search);
    if (!view) return;
    const body = document.body;
    body.classList.add('panel', `panel--${view}`);
    body.dataset.theme = 'dark';
    refreshColors();
    redrawAll();

    // body.panel-on com o Tempo real à vista (conectado); a cor da faixa da glicose em
    // data-panel-range. Por JS, e não com :has() no CSS, para navegadores antigos.
    const page = $('page-live');
    const ring = $('bg-ring');
    const sync = () => {
        body.classList.toggle('panel-on', Boolean(page && !page.classList.contains('hidden')));
        body.dataset.panelRange = ring?.classList.contains('sgv-ring--old') ? 'old' : (/range-(\w+)/.exec(ring?.className ?? '')?.[1] ?? '');
    };
    const watch = new MutationObserver(sync);
    for (const el of [page, ring]) if (el) watch.observe(el, { attributes: true, attributeFilter: ['class'] });
    // só a IOB e a COB na lista do card da glicose
    for (const row of document.querySelectorAll('.live-now .kv__row')) {
        if (!row.querySelector('#iob, #cob')) row.classList.add('panel-skip');
    }
    sync();

    const bar = $('panel-bar');
    show(bar, true);
    $('panel-exit')?.setAttribute('href', withoutPanel(location.href));
    const full = $('panel-fullscreen');
    if (canFullscreen()) {
        show(full, true);
        full.addEventListener('click', toggleFullscreen);
        const label = () => { full.textContent = fullscreenElement() ? t('panel.exitFullscreen') : t('panel.fullscreen'); };
        document.addEventListener('fullscreenchange', label);
        document.addEventListener('webkitfullscreenchange', label);
        // dois toques em qualquer lugar fora dos botões também alternam
        addEventListener('dblclick', event => { if (!event.target.closest?.('button, a, input, select, summary')) toggleFullscreen(); });
    }

    // Botões e cursor: aparecem ao mexer e somem depois de IDLE_MS
    let idle;
    const wake = () => {
        body.classList.remove('panel-idle');
        clearTimeout(idle);
        idle = setTimeout(() => body.classList.add('panel-idle'), IDLE_MS);
    };
    for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, wake, { passive: true });
    wake();

    keepAwake();

    let step = 0;
    setInterval(() => {
        const { x, y } = burnInOffset(++step);
        body.style.setProperty('--panel-dx', `${x}px`);
        body.style.setProperty('--panel-dy', `${y}px`);
    }, SHIFT_MS);
}
