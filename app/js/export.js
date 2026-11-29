// Exportar os dados do relatório em CSV (puro: testado em tests/export.test.js). O arquivo é montado
// no navegador, com o que o relatório já baixou, e salvo no aparelho: nada passa por outro servidor.
// Três arquivos: leituras do sensor, tratamentos e resumo por dia. Glicose em mg/dL e em mmol/L,
// datas e horas no fuso do paciente e, nas leituras e tratamentos, o instante em UTC (ISO 8601).
import { num, timeOf } from './treatment.js';

const MMOL = 18.0182;

// Formato da planilha do idioma: onde a vírgula é o separador decimal (pt, es, fr), as colunas vão
// separadas por ponto e vírgula, como o Excel desses países espera; em inglês, vírgula e ponto
export function csvFormat(code) {
    return String(code || '').startsWith('en') ? { sep: ',', decimal: '.' } : { sep: ';', decimal: ',' };
}

// Número com as casas pedidas e o separador decimal do formato; null/NaN viram célula vazia
export function csvNumber(value, digits, { decimal }) {
    const n = Number(value);
    if (value === null || value === undefined || value === '' || !isFinite(n)) return '';
    const text = String(Math.round(n * 10 ** digits) / 10 ** digits);
    return decimal === '.' ? text : text.replace('.', decimal);
}

// Célula de texto: entre aspas quando tem o separador, aspas ou quebra de linha (RFC 4180). Texto que
// começa com = + - @ (e não é um número) ganha um apóstrofo, para a planilha não o executar como fórmula (anotações vêm do
// Nightscout e podem ter qualquer coisa)
function cell(value, sep) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+([.,]\d+)?$/.test(text)) text = `'${text}`;
    return /["\r\n]/.test(text) || text.includes(sep) ? `"${text.replaceAll('"', '""')}"` : text;
}

// Linhas → texto do arquivo: BOM do UTF-8 (para o Excel abrir os acentos certos) e CRLF
export function csvText(rows, { sep }) {
    return `﻿${rows.map(row => row.map(v => cell(v, sep)).join(sep)).join('\r\n')}\r\n`;
}

const pad = n => String(n).padStart(2, '0');
const localDate = (clock, ms) => clock.dayKey(ms);
const localTime = (clock, ms) => {
    const p = clock.parts(ms);
    return `${pad(p.hour)}:${pad(p.minute)}`;
};

// Leituras do período (já sem as repetidas de dois uploaders): `head` são os títulos das colunas
export function readingRows(readings, clock, format, head) {
    return [head, ...(readings || []).map(r => [
        localDate(clock, r.timeMs), localTime(clock, r.timeMs), new Date(r.timeMs).toISOString(),
        csvNumber(r.val, 0, format), csvNumber(r.val / MMOL, 1, format)
    ])];
}

// Tratamentos do período, em ordem de tempo. Só os campos que o Nightscout usa para tratamentos;
// a insulina rápida e a basal da caneta em colunas separadas (normalizeTreatment), com o nome registrado;
// anotações e quem registrou vão como texto
export function treatmentRows(treatments, { startMs, endMs }, clock, format, head) {
    const list = (Array.isArray(treatments) ? treatments : [])
        .map(t => ({ t, at: timeOf(t) }))
        .filter(x => isFinite(x.at) && x.at >= startMs && x.at <= endMs)
        .sort((a, b) => a.at - b.at);
    const amount = (v, digits) => (num(v, null) === null || num(v, null) === 0 ? '' : csvNumber(num(v, null), digits, format));
    return [head, ...list.map(({ t, at }) => [
        localDate(clock, at), localTime(clock, at), new Date(at).toISOString(), t.eventType || '',
        amount(t.insulin, 2), amount(t.basalInjection, 2), t.insulinName || '', amount(t.carbs, 1), amount(t.protein, 1), amount(t.fat, 1), amount(t.duration, 0),
        t.glucose !== undefined && t.glucose !== null && t.glucose !== '' ? csvNumber(t.glucose, 1, format) : '', t.units || '',
        t.injectionSite || '', t.notes || '', t.enteredBy || ''
    ])];
}

// Um dia por linha: glicose (de groupByDay) e, quando os tratamentos vieram, insulina e carboidratos
// (de dailyInsulin, pela chave do dia). Dia sem leitura ou sem tratamento: células vazias
export function dayRows(days, insulinDays, format, head) {
    const byKey = new Map((insulinDays || []).map(d => [d.key, d]));
    const keys = [...new Set([...(days || []).map(d => d.key), ...byKey.keys()])].sort();
    const glucose = new Map((days || []).map(d => [d.key, d]));
    return [head, ...keys.map(key => {
        const g = glucose.get(key);
        const ins = byKey.get(key);
        const pct = g?.pct;
        return [
            key, g ? String(g.count) : '', csvNumber(g?.mean, 0, format), csvNumber(g ? g.mean / MMOL : null, 1, format), csvNumber(g?.cv, 1, format),
            csvNumber(pct ? pct.veryLow : null, 1, format), csvNumber(pct ? pct.low : null, 1, format), csvNumber(pct ? pct.target : null, 1, format),
            csvNumber(pct ? pct.high : null, 1, format), csvNumber(pct ? pct.veryHigh : null, 1, format),
            ins ? csvNumber(ins.basal, 2, format) : '', ins ? csvNumber(ins.bolus + ins.smb, 2, format) : '', ins ? csvNumber(ins.carbs, 1, format) : ''
        ];
    })];
}

// Nome do arquivo: glicopage-<tipo>-<início>_<fim>.csv, com as datas do período no fuso do paciente
export function exportFileName(kind, { start, end }, clock) {
    return `glicopage-${kind}-${clock.dayKey(start)}_${clock.dayKey(end)}.csv`;
}
