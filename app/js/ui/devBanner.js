// Aviso de projeto em desenvolvimento, no topo de todas as abas (menos no modo painel). Aparece a cada
// versão nova (build) até a pessoa fechar; fechado, só volta na próxima versão. O rodapé repete o
// aviso, sempre visível.
import { $, show, local } from '../dom.js';

const KEY = 'glc.devBanner';

export function initDevBanner() {
    const build = document.querySelector('meta[name="glicopage-build"]')?.content || 'dev';
    // Começa escondido no HTML: quem já fechou nesta versão não vê o aviso piscar ao recarregar
    show('dev-banner', local.get(KEY, null) !== build);
    $('dev-banner-close')?.addEventListener('click', () => {
        local.set(KEY, build);
        show('dev-banner', false);
    });
}
