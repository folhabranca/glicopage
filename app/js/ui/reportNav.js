// Índice do Relatório: uma faixa fixa logo abaixo das abas, com um atalho para cada seção (o
// relatório tem ~10 000 px no computador). Marca a seção que está na tela e some com o relatório
// vazio. Seções escondidas (ex.: Distribuição semanal em períodos curtos) ficam sem atalho.
import { $, h } from '../dom.js';
import { t, K } from '../i18n.js';

const SECTIONS = [
    ['summary', K('reportNav.summary')], ['tir', K('reportNav.tir')], ['details', K('reportNav.details')], ['patterns', K('reportNav.patterns')], ['dataCheck', K('reportNav.dataCheck')], ['compare', K('reportNav.compare')],
    ['hourlyTir', K('reportNav.hourlyTir')], ['heatmap', K('reportNav.heatmap')], ['hourly', K('reportNav.hourly')],
    ['daily', K('reportNav.daily')], ['profiles', K('reportNav.profiles')], ['weekly', K('reportNav.weekly')],
    ['insulin', K('reportNav.insulin')], ['profileSettings', K('reportNav.profileSettings')], ['loopUsage', K('reportNav.loopUsage')], ['meals', K('reportNav.meals')], ['overnight', K('reportNav.overnight')],
    ['corrections', K('reportNav.corrections')], ['siteRotation', K('reportNav.siteRotation')], ['events', K('reportNav.events')], ['sensor', K('reportNav.sensor')]
];

export function initReportNav() {
    const nav = $('report-nav');
    const page = $('page-report');
    const tabs = document.querySelector('.tabs');
    if (!nav || !page) return;
    const items = SECTIONS.map(([key, label]) => {
        const section = page.querySelector(`[data-print-section="${key}"]`);
        const link = h('button', { type: 'button', className: 'report-nav__link' }, t(label));
        link.addEventListener('click', () => section?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
        return { section, link };
    }).filter(item => item.section);
    nav.replaceChildren(h('div', { className: 'report-nav__inner' }, ...items.map(item => item.link)));

    // altura das abas, para a faixa ficar logo abaixo delas e as seções pararem abaixo da faixa
    const measure = () => {
        if (tabs) document.documentElement.style.setProperty('--tabs-h', `${tabs.offsetHeight}px`);
        document.documentElement.style.setProperty('--report-nav-h', `${nav.offsetHeight}px`);
    };

    let current = null;
    let queued = false;
    const update = () => {
        queued = false;
        if (page.classList.contains('hidden')) return;
        const visible = items.filter(item => !item.section.classList.contains('hidden') && item.section.offsetParent !== null);
        for (const item of items) item.link.hidden = !visible.includes(item);
        // a seção atual: a última cujo topo já passou da faixa
        const line = nav.getBoundingClientRect().bottom + 32;
        let now = visible[0] ?? null;
        for (const item of visible) if (item.section.getBoundingClientRect().top <= line) now = item;
        // no fim da página, a última seção (curta demais para chegar ao alto)
        if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2 && visible.length) now = visible[visible.length - 1];
        if (now === current) return;
        current?.link.removeAttribute('aria-current');
        current = now;
        if (!now) return;
        now.link.setAttribute('aria-current', 'true');
        // o atalho da seção atual à vista, sem rolar a página
        const bar = nav.firstElementChild;
        const { offsetLeft, offsetWidth } = now.link;
        if (offsetLeft < bar.scrollLeft || offsetLeft + offsetWidth > bar.scrollLeft + bar.clientWidth) {
            bar.scrollLeft = offsetLeft - (bar.clientWidth - offsetWidth) / 2;
        }
    };
    const schedule = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(update);
    };
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', () => { measure(); schedule(); });
    // o relatório redesenha e mostra ou esconde seções: confere de novo
    new MutationObserver(() => { measure(); schedule(); }).observe(page, { attributes: true, attributeFilter: ['class'] });
    measure();
    schedule();

    // Tabelas longas (por hora, por dia) recolhidas na tela, porque o gráfico acima já conta o
    // mesmo; no papel, abertas. Ao voltar da impressão, cada uma volta como estava.
    // (beforeprint pode vir repetido antes do afterprint: as que já abrimos continuam na lista)
    const closed = new Set();
    addEventListener('beforeprint', () => {
        for (const d of document.querySelectorAll('details.table-toggle:not([open])')) {
            closed.add(d);
            d.open = true;
        }
    });
    addEventListener('afterprint', () => {
        for (const d of closed) d.open = false;
        closed.clear();
    });
}
