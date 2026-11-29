// Botão "Exportar dados" do relatório: três arquivos CSV do período (leituras, tratamentos e resumo
// por dia), montados com o que o relatório já baixou (export.js) e salvos no aparelho.
import { $, setText, show } from '../dom.js';
import { state } from '../state.js';
import { t, K, locale } from '../i18n.js';
import { groupByDay } from '../stats.js';
import { initMenu, closeMenus } from './menu.js';
import { csvFormat, csvText, readingRows, treatmentRows, dayRows, exportFileName } from '../export.js';

const HEAD = {
    readings: [K('export.colDate'), K('export.colTime'), K('export.colUtc'), K('export.colMgdl'), K('export.colMmol')],
    treatments: [K('export.colDate'), K('export.colTime'), K('export.colUtc'), K('export.colEvent'), K('export.colInsulin'), K('export.colBasalInjection'), K('export.colInsulinName'), K('export.colCarbs'),
        K('export.colProtein'), K('export.colFat'), K('export.colDuration'), K('export.colGlucose'), K('export.colUnits'), K('export.colSite'),
        K('export.colNotes'), K('export.colEnteredBy')],
    days: [K('export.colDate'), K('export.colReadings'), K('export.colMeanMgdl'), K('export.colMeanMmol'), K('export.colCv'), K('export.colVeryLow'),
        K('export.colLow'), K('export.colTarget'), K('export.colHigh'), K('export.colVeryHigh'), K('export.colBasal'), K('export.colBolus'), K('export.colDayCarbs')]
};
const FILE = { readings: K('export.fileReadings'), treatments: K('export.fileTreatments'), days: K('export.fileDays') };

function rowsFor(kind, format) {
    const head = HEAD[kind].map(key => t(key));
    const period = state.lastPeriod;
    if (kind === 'readings') return readingRows(state.lastReadings, state.clock, format, head);
    if (kind === 'treatments') return treatmentRows(state.lastTreatments, { startMs: period.start, endMs: period.end }, state.clock, format, head);
    return dayRows(groupByDay(state.lastReadings), state.lastInsulin?.available ? state.lastInsulin.days : null, format, head);
}

// Salva o texto como arquivo (link temporário com `download`; o endereço do blob é liberado depois)
function save(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function download(kind) {
    if (!state.lastReadings || !state.lastPeriod) return;
    const format = csvFormat(locale());
    const rows = rowsFor(kind, format);
    save(exportFileName(t(FILE[kind]), state.lastPeriod, state.clock), csvText(rows, format));
    closeMenus();
}

// Chamado a cada desenho do relatório (e ao limpá-lo): o botão só vale com dados; o de tratamentos,
// só quando eles vieram
export function syncExport() {
    const ready = Boolean(state.lastReadings && state.lastPeriod);
    const toggle = $('export-toggle');
    if (toggle) toggle.disabled = !ready;
    const treatments = document.querySelector('#export-panel [data-export="treatments"]');
    if (treatments) treatments.disabled = !state.lastTreatments;
    setText('export-note', ready && !state.lastTreatments ? t('export.noTreatments') : '');
    show('export-note', ready && !state.lastTreatments);
}

export function initExport() {
    initMenu('export-menu', 'export-toggle', 'export-panel');
    for (const btn of document.querySelectorAll('#export-panel [data-export]')) {
        btn.addEventListener('click', () => download(btn.dataset.export));
    }
    syncExport();
}
