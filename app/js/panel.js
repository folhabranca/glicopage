// Modo painel (puro: testado em tests/panel.test.js): o Tempo real sozinho, em tela cheia, para uma
// tela de acompanhamento (tablet na parede, TV, celular velho). Abre pelo endereço:
//   ?painel           glicose e gráficos
//   ?painel=glicose   só o número
//   ?painel=graficos  só os gráficos
// No endereço (?), e não no fragmento (#): o link que conecta (#ns=…&token=…) apaga o fragmento.
const VIEWS = ['tudo', 'glicose', 'graficos'];

// 'tudo' | 'glicose' | 'graficos', ou null fora do modo painel. Aceita acento e maiúsculas
// ("Gráficos"); um nome desconhecido vale "tudo"
export function panelView(search) {
    const query = new URLSearchParams(search ?? '');
    if (!query.has('painel')) return null;
    const view = (query.get('painel') || 'tudo').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return VIEWS.includes(view) ? view : 'tudo';
}

// O mesmo endereço sem o modo painel (botão "Sair do painel"); os outros parâmetros ficam
export function withoutPanel(href) {
    const url = new URL(href);
    url.searchParams.delete('painel');
    url.hash = '';
    return url.toString();
}

// Deslocamento contra marcas na tela (OLED ligado dia e noite): a cada passo, o conteúdo vai para
// uma de 9 posições em volta do centro, até `max` px. Volta ao centro a cada 9 passos.
const PATH = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
export function burnInOffset(step, max = 8) {
    const [x, y] = PATH[((step % PATH.length) + PATH.length) % PATH.length];
    return { x: x * max, y: y * max };
}
