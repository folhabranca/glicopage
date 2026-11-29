// Opções de impressão: nome do paciente no cabeçalho e seções incluídas.
// As seções vêm do HTML (data-print-section + data-print-label); as escolhas ficam só neste
// navegador. Guarda as EXCLUÍDAS: uma seção nova entra marcada. Ctrl+P aplica as últimas escolhas.
import { $, h, local, show } from '../dom.js';
import { printDayRows, savePrintDays, renderPrintDays } from './reportDays.js';
import { t } from '../i18n.js';

const KEY = 'glc.print';
const NAME_MAX = 80;

function load() {
    const saved = local.getJson(KEY, {});
    return {
        name: typeof saved.name === 'string' ? saved.name.slice(0, NAME_MAX) : '',
        exclude: Array.isArray(saved.exclude) ? saved.exclude.filter(k => typeof k === 'string') : []
    };
}

const sections = () => [...document.querySelectorAll('[data-print-section]')];

// Seções que existem neste relatório: as escondidas na tela (ex.: semanal em período curto)
// ficam de fora, menos as que só aparecem no papel (data-print-only)
const available = () => sections().filter(el => el.hasAttribute('data-print-only') || !el.classList.contains('hidden'));

// Marca as excluídas e, numa linha com dois cartões, deixa o que sobrou na largura toda
function applyPrintOptions(opts = load()) {
    const exclude = new Set(opts.exclude);
    for (const el of sections()) el.classList.toggle('print-excluded', exclude.has(el.dataset.printSection));
    for (const row of document.querySelectorAll('[data-print-row]')) {
        const kept = [...row.querySelectorAll(':scope > [data-print-section]')].filter(el => !el.classList.contains('print-excluded'));
        row.classList.toggle('print-excluded', kept.length === 0);
        for (const el of row.querySelectorAll(':scope > [data-print-section]')) el.classList.toggle('print-solo', kept.length === 1 && kept[0] === el);
    }
    const patient = $('paper-patient');
    if (patient) {
        patient.textContent = opts.name ? t('print.patient', { name: opts.name }) : '';
        patient.classList.toggle('hidden', !opts.name);
    }
}

function renderList(opts) {
    const exclude = new Set(opts.exclude);
    $('print-sections').replaceChildren(...available().map(el => h('label', { className: 'print-dialog-check' },
        h('input', { type: 'checkbox', value: el.dataset.printSection, checked: !exclude.has(el.dataset.printSection) }),
        h('span', {}, el.dataset.printLabel))));
}

// Dias em detalhe: os marcados no Diário e os sugeridos, cada um com o motivo
let dayRows = [];
function renderDays() {
    dayRows = printDayRows();
    show('print-days-fieldset', dayRows.length > 0);
    $('print-days-choices').replaceChildren(...dayRows.map(r => h('label', { className: 'print-dialog-check' },
        h('input', { type: 'checkbox', value: r.key, checked: r.checked }),
        h('span', {}, r.label, h('span', { className: 'print-dialog-reason' }, ` · ${r.reason}`)))));
}
function readDays() {
    const checked = new Set([...$('print-days-choices').querySelectorAll('input:checked')].map(b => b.value));
    return dayRows.map(r => ({ ...r, checked: checked.has(r.key) }));
}

function readForm(previous) {
    const boxes = [...$('print-sections').querySelectorAll('input[type=checkbox]')];
    const listed = new Set(boxes.map(b => b.value));
    // Seções fora da lista (indisponíveis neste período) mantêm a escolha anterior
    const exclude = [...previous.exclude.filter(k => !listed.has(k)), ...boxes.filter(b => !b.checked).map(b => b.value)];
    return { name: $('print-patient').value.trim().slice(0, NAME_MAX), exclude, anyChecked: boxes.some(b => b.checked) };
}

export function initPrintOptions() {
    const dialog = $('print-options');
    if (!dialog) return;
    let titleBeforePrint = null;

    // Vale também para Ctrl+P: registrado antes do beforeprint de settings.js, que redimensiona os gráficos
    window.addEventListener('beforeprint', () => {
        const opts = load();
        applyPrintOptions(opts);
        renderPrintDays();
        // Nome sugerido ao salvar em PDF (beforeprint pode vir repetido: guarda o título original uma vez)
        if (titleBeforePrint === null) titleBeforePrint = document.title;
        if (opts.name) document.title = t('print.docTitle', { name: opts.name });
    });
    window.addEventListener('afterprint', () => {
        if (titleBeforePrint !== null) document.title = titleBeforePrint;
        titleBeforePrint = null;
    });

    $('print-open')?.addEventListener('click', () => {
        const opts = load();
        $('print-patient').value = opts.name;
        $('print-error').textContent = '';
        renderList(opts);
        renderDays();
        dialog.showModal();
    });
    const setAll = checked => { for (const b of $('print-options-form').querySelectorAll('#print-sections input, #print-days-choices input')) b.checked = checked; };
    $('print-all')?.addEventListener('click', () => setAll(true));
    $('print-none')?.addEventListener('click', () => setAll(false));
    $('print-cancel')?.addEventListener('click', () => dialog.close());

    $('print-options-form').addEventListener('submit', e => {
        e.preventDefault();
        const { anyChecked, ...opts } = readForm(load());
        const days = readDays();
        if (!anyChecked && !days.some(r => r.checked)) {
            $('print-error').textContent = t('print.nothingChecked');
            return;
        }
        local.setJson(KEY, opts);
        savePrintDays(days);
        dialog.close();
        // Depois de fechar: o diálogo não pode estar aberto no momento da impressão
        setTimeout(() => window.print(), 50);
    });
}
