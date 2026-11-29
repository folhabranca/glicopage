// Seletor de período: atalhos (3, 7, 14, 30 ou 90 dias) ou "Outro", com as datas De e Até. O mesmo no
// Relatório e no Diário, cada um com o seu período. `els`: { buttons (os botões do grupo), custom (o
// botão "Outro"), dates (o bloco das datas), start, end (os campos de data) }. `getDays`/`setDays`:
// o atalho escolhido (null = "Outro"). `load`: busca o período (ao trocar de atalho ou de data).
import { periodDates, localISODate, reportPeriod } from '../stats.js';
import { LIMITS } from '../config.js';
import { show } from '../dom.js';
import { state } from '../state.js';

export function wirePeriod({ buttons, custom, dates, start, end }, { getDays, setDays, load, canLoad = () => state.connected }) {
    const mark = () => buttons.forEach(b => b.setAttribute('aria-pressed', String(b === custom ? getDays() === null : Number(b.dataset.days) === getDays())));
    buttons.forEach(btn => btn.addEventListener('click', () => {
        const isCustom = btn === custom;
        const previousDays = getDays();
        setDays(isCustom ? null : parseInt(btn.dataset.days, 10));
        mark();
        show(dates.id, isCustom);
        if (!isCustom) {
            if (canLoad()) load();
            return;
        }
        // "Outro" a partir de um atalho: as datas começam no período que está na tela, que já está
        // carregado (só recarrega quando o usuário mudar uma data)
        if (previousDays) {
            const d = periodDates(previousDays, { clock: state.clock });
            start.value = d.start;
            end.value = d.end;
        }
    }));
    // Padrão das datas: os dias do atalho inicial terminando hoje, em datas LOCAIS (toISOString usaria
    // UTC e pularia um dia à noite)
    const today = new Date();
    const first = new Date();
    first.setDate(today.getDate() - ((getDays() || 14) - 1));
    start.value = localISODate(first);
    end.value = localISODate(today);
    const autoLoad = () => {
        if (canLoad() && getDays() === null && start.value && end.value) load();
    };
    start.addEventListener('change', autoLoad);
    end.addEventListener('change', autoLoad);
    mark();
    // Mostra um período vindo de fora (ex.: o do relatório no Diário): atalho ou datas
    return {
        set(days, from, to) {
            setDays(days);
            if (from) start.value = from;
            if (to) end.value = to;
            mark();
            show(dates.id, days === null);
        }
    };
}

// Período escolhido ({ start, end, days }); lança erro com texto para o usuário se for inválido
export function selectedPeriod(days, start, end) {
    return reportPeriod({ days, customStart: start.value, customEnd: end.value, maxDays: LIMITS.maxPeriodDays, clock: state.clock });
}
