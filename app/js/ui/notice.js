// Aviso global no topo do conteúdo: visível em qualquer aba e anunciado por leitores de tela.
// type: 'error' (vermelho: não funcionou), 'warn' (amarelo: funcionou, mas faltou parte dos dados)
// ou 'info' (azul: só informa).
import { $, show } from '../dom.js';

export function showNotice(message, type = 'error') {
    const box = $('notice');
    if (!box) return;
    $('notice-text').textContent = message;
    $('notice-icon').textContent = type === 'info' ? 'ℹ️' : '⚠️';
    box.classList.toggle('info', type === 'info');
    box.classList.toggle('warn', type === 'warn');
    box.setAttribute('role', type === 'error' ? 'alert' : 'status');
    show(box, true);
}

export function hideNotice() {
    show('notice', false);
}

export function initNotice() {
    $('notice-close')?.addEventListener('click', hideNotice);
}
