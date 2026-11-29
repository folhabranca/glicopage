// Peças de cartão usadas por vários cartões do relatório: números em destaque e tabelas.
import { h } from '../dom.js';

// Um número com nome em cima e, opcional, uma explicação embaixo
export const stat = (label, value, hint) => h('div', { className: 'custom-stat' },
    h('div', { className: 'custom-stat-label' }, label),
    h('div', { className: 'custom-stat-value' }, value),
    hint ? h('div', { className: 'custom-stat-hint' }, hint) : null);

export const stats = (...items) => h('div', { className: 'custom-stats' }, ...items);

// Célula; numérica (à direita) por padrão
export const td = (text, numeric = true) => h('td', { className: numeric ? 'num' : '' }, text);

// Tabela que rola de lado no celular. head: [[título, numérica?]]; rows: <tr>; foot: <tr> opcional
export const table = (head, rows, foot = null, className = '') => h('div', { className: 'custom-table-wrap' },
    h('table', { className: `custom-table${className ? ` ${className}` : ''}` },
        h('thead', {}, h('tr', {}, ...head.map(([title, numeric]) => h('th', { className: numeric ? 'num' : '' }, title)))),
        h('tbody', {}, ...rows),
        foot ? h('tfoot', {}, foot) : null));
