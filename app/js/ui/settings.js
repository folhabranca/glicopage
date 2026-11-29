// Abas, período, tema, unidade e impressão.
import { wirePeriod } from './periodPicker.js';
import { setUnits, normalizeUnits, applyUnitLabels } from '../units.js';
import { $, show, local, themeIsLight } from '../dom.js';
import { state, redrawAll } from '../state.js';
import { loadReport } from './report.js';
import { runDiagnosis } from './status.js';
import { loadTreatments } from './careportal.js';
import { loadDaily, initDaily } from './daily.js';
import { resizeAllCharts } from './charts.js';
import { refreshColors } from '../palette.js';
import { t, locale, LOCALE_NAMES } from '../i18n.js';
import { chooseLocale } from './i18nDom.js';
import { initSwipeTabs } from './swipeTabs.js';


// Tamanho do texto: o do navegador (html em 100%), ampliável pelo zoom dele (Ctrl +, pinça),
// que também aumenta os gráficos. No papel, fixo em 12 px.

// ---------- Unidade ----------

export function applyUnits() {
    const pref = state.unitsPref;
    setUnits(pref === 'auto' ? normalizeUnits(state.serverSettings?.units) : pref);
    // A opção "Automática" diz qual é a unidade do Nightscout conectado
    const auto = $('conn-units')?.querySelector('option[value="auto"]');
    if (auto) auto.textContent = state.serverSettings ? t('units.autoWith', { unit: normalizeUnits(state.serverSettings.units) }) : t('units.auto');
    applyUnitLabels();
    redrawAll();
}

// ---------- Abas ----------

// Na ordem da tela: Tempo real é a primeira e a que abre
const TABS = { status: 'nav-live', daily: 'nav-daily', report: 'nav-report', settings: 'nav-careportal' };
const ORDER = Object.keys(TABS);

export const currentTab = () => ORDER.find(name => $(TABS[name])?.getAttribute('aria-selected') === 'true') ?? 'status';

// Mostra a aba e busca o que ela precisa. Também é chamada ao conectar e desconectar.
// O relatório (o carregamento mais pesado) só é buscado quando a aba dele é aberta.
export function selectTab(name) {
    document.body.classList.add('app-ready');
    for (const [key, id] of Object.entries(TABS)) {
        const tab = $(id);
        if (!tab) continue;
        tab.setAttribute('aria-selected', String(key === name));
        tab.tabIndex = key === name ? 0 : -1; // padrão WAI-ARIA: só a aba ativa entra no Tab
    }
    const connected = state.connected;
    // Sem conexão, o mesmo card em todas as abas; no Careportal, menor e com o contador embaixo
    show('welcome', !connected);
    show('welcome-counter', name === 'settings');
    $('welcome')?.classList.toggle('empty-state--compact', name === 'settings');
    show('page-live', connected && name === 'status');
    show('page-report', connected && name === 'report');
    show('page-daily', connected && name === 'daily');
    show('page-careportal', name === 'settings');
    show('period-bar', name === 'report');
    if (name !== 'report') show('period-dates', false);
    else if (state.periodDays === null) show('period-dates', true);

    if (name === 'status') return runDiagnosis();
    if (name === 'settings') return loadTreatments();
    if (name === 'daily') return connected ? loadDaily() : Promise.resolve();
    if (connected && state.reportClient !== state.client) return loadReport();
    return Promise.resolve();
}

// ---------- Período ----------

function initPeriod() {
    const buttons = [...document.querySelectorAll('#period-buttons .segmented__btn')];
    wirePeriod({ buttons, custom: $('period-custom'), dates: $('period-dates'), start: $('period-start'), end: $('period-end') },
        { getDays: () => state.periodDays, setDays: d => { state.periodDays = d; }, load: loadReport });
    $('period-reload')?.addEventListener('click', loadReport);
}

// ---------- Tema ----------

function setTheme(theme, persist = false) {
    document.body.dataset.theme = theme;
    const btn = $('theme-toggle');
    btn?.setAttribute('aria-pressed', String(theme === 'light'));
    if (persist) local.set('glc.theme', theme);
    refreshColors();
    redrawAll();
}

function initTheme() {
    setTheme(local.get('glc.theme', 'dark'));
    $('theme-toggle')?.addEventListener('click', () => {
        setTheme(themeIsLight() ? 'dark' : 'light', true);
    });

    // Impressão sempre no tema claro; o relatório é redesenhado com o MESMO período.
    // O tamanho dos gráficos no papel fica com ui/printCharts.js (beforeprint registrado por último).
    let screenTheme = null;
    window.addEventListener('beforeprint', () => {
        screenTheme = themeIsLight() ? 'light' : 'dark';
        if (screenTheme === 'dark') setTheme('light');
    });
    window.addEventListener('afterprint', () => {
        if (screenTheme === 'dark') setTheme('dark');
        screenTheme = null;
        resizeAllCharts();
    });
    // O layout de impressão só existe depois do beforeprint: redimensiona de novo quando a mídia muda
    window.matchMedia('print').addEventListener('change', () => resizeAllCharts());
}

// Idioma: cada um com o nome na própria língua. Trocar recarrega a página.
function initLanguageSelect() {
    const select = $('conn-lang');
    if (!select) return;
    select.replaceChildren(...Object.entries(LOCALE_NAMES).map(([code, name]) => {
        const option = document.createElement('option');
        option.value = code;
        option.lang = code;
        option.textContent = name;
        return option;
    }));
    select.value = locale();
    select.addEventListener('change', () => chooseLocale(select.value));
}

function initUnitsSelect() {
    const select = $('conn-units');
    state.unitsPref = local.get('glc.units', 'auto');
    if (!['auto', 'mg/dL', 'mmol/L'].includes(state.unitsPref)) state.unitsPref = 'auto';
    if (select) {
        select.value = state.unitsPref;
        select.addEventListener('change', () => {
            state.unitsPref = select.value;
            local.set('glc.units', select.value);
            applyUnits();
        });
    }
    applyUnits();
}

export function initSettings() {
    ORDER.forEach(name => $(TABS[name])?.addEventListener('click', () => selectTab(name)));
    // no celular, deslizar o dedo de lado troca de aba (ui/swipeTabs.js)
    initSwipeTabs({ order: ORDER, current: currentTab, select: selectTab });
    // Setas/Home/End movem entre as abas
    document.querySelector('[role="tablist"]')?.addEventListener('keydown', event => {
        const current = ORDER.indexOf(currentTab());
        const moves = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: ORDER.length - 1 };
        if (!(event.key in moves)) return;
        event.preventDefault();
        const next = ORDER[(moves[event.key] + ORDER.length) % ORDER.length];
        selectTab(next);
        $(TABS[next])?.focus();
    });
    $('nav-report').tabIndex = -1;
    $('nav-daily').tabIndex = -1;
    $('nav-careportal').tabIndex = -1;
    initPeriod();
    initUnitsSelect();
    initLanguageSelect();
    initTheme();
    initDaily();
}
