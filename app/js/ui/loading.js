// Carregamento das abas Relatório e Diário, igual nas duas: um cartão no alto da aba (fica visível ao
// rolar) com o que está sendo carregado, a etapa e a barra de progresso; o que já estava na tela fica
// apagado por baixo, sem aceitar cliques, até o novo chegar. `prefix`: 'report' ou 'daily' (ids
// <prefix>-loading, -loading-title, -loading-text e -loading-progress). `page`: a seção da aba.
// `doneKey`: a chave da etapa depois da busca (cálculo e desenho), traduzida na hora.
import { $, setText, show } from '../dom.js';
import { t } from '../i18n.js';

export function loadingCard(prefix, page, doneKey) {
    const progress = fraction => {
        const pct = Math.floor(fraction * 100);
        const bar = $(`${prefix}-loading-progress`);
        if (bar) bar.value = pct;
        setText(`${prefix}-loading-text`, fraction >= 1 ? t(doneKey) : t('loading.progress', { pct }));
    };
    return {
        show(on, title = '') {
            show(`${prefix}-loading`, on);
            $(page)?.setAttribute('aria-busy', String(on));
            if (on) {
                setText(`${prefix}-loading-title`, title);
                progress(0);
            }
        },
        progress
    };
}
