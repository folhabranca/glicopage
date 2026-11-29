// Celular: o cabeçalho (nome, conexão, alarmes, tema) some ao rolar para baixo e só volta depois
// de uma subida de verdade (SHOW px seguidos) ou perto do topo; as abas sobem e ficam no alto.
// Libera ~60 px de uma tela de ~800. Com um menu do cabeçalho aberto, ele fica (o menu é dele).
// O CSS faz o resto (body.header-hidden).
const PHONE = '(max-width: 767px)';
const TOP = 120;    // perto do topo, sempre visível
const HIDE = 24;    // descida seguida para esconder
const SHOW = 160;   // subida seguida para mostrar de novo (ajustes pequenos não trazem de volta)

export function initHeaderScroll() {
    const phone = matchMedia(PHONE);
    let lastY = scrollY;
    let turnY = lastY;  // onde a rolagem mudou de sentido pela última vez
    let down = true;
    const menuOpen = () => Boolean(document.querySelector('.app-header .menu__panel:not(.hidden)'));
    const set = hidden => document.body.classList.toggle('header-hidden', hidden);
    // o "elástico" do iOS passa do fim da página e volta: isso não é subida
    const position = () => Math.min(scrollY, document.documentElement.scrollHeight - innerHeight);
    addEventListener('scroll', () => {
        const y = position();
        if (!phone.matches || y <= TOP || menuOpen()) {
            set(false);
            lastY = turnY = y;
            return;
        }
        if (y === lastY) return;
        const goingDown = y > lastY;
        if (goingDown !== down) { down = goingDown; turnY = lastY; }
        lastY = y;
        if (down && y - turnY >= HIDE) set(true);
        else if (!down && turnY - y >= SHOW) set(false);
    }, { passive: true });
    phone.addEventListener('change', () => { if (!phone.matches) set(false); });
}
