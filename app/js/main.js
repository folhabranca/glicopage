// Ponto de entrada (módulo ES; roda após o HTML ser lido).
import { initI18n } from './ui/i18nDom.js';
import { initSettings } from './ui/settings.js';
import { initPrintOptions } from './ui/printOptions.js';
import { initConnection } from './ui/connection.js';
import { initMonitor } from './ui/monitor.js';
import { initCareportal } from './ui/careportal.js';
import { initSites } from './ui/sites.js';
import { initMeal } from './ui/carbs.js';
import { initExport } from './ui/exportData.js';
import { initNotice } from './ui/notice.js';
import { initDevBanner } from './ui/devBanner.js';
import { initProfile } from './ui/profile.js';
import { initInsulinCurve } from './ui/insulinCurve.js';
import { initLive } from './ui/status.js';
import { refreshColors } from './palette.js';
import { initBuildInfo } from './ui/buildInfo.js';
import { initUpdateCheck } from './ui/update.js';
import { initHeaderScroll } from './ui/headerScroll.js';
import { initPanel } from './ui/panel.js';
import { initReportNav } from './ui/reportNav.js';
import { initCompare } from './ui/compareCard.js';
import { initPrintCharts } from './ui/printCharts.js';

// idioma primeiro: o resto do app já escreve na língua escolhida
await initI18n();
initNotice();
initDevBanner();
initBuildInfo();
initUpdateCheck();
initHeaderScroll();
initProfile();
refreshColors();
initPrintOptions();
initExport();
initSettings();
initMeal();
initCareportal();
initSites();
initMonitor();
initInsulinCurve();
initLive();
initReportNav();
initCompare();
// por último: o beforeprint dele precisa rodar depois dos outros, que recriam os gráficos
initPrintCharts();
// depois do tema salvo: o painel fica sempre no escuro
initPanel();
// "app-ready": o CSS deixa de forçar o esqueleto do Tempo real (conexão salva) e as abas assumem
initConnection().finally(() => document.body.classList.add('app-ready'));

// Service Worker: notificações no celular e instalação como app (só em contexto seguro)
if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service Worker não registrado:', err));
}
