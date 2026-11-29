// Cartão "Configurações do perfil": o que estava no perfil do Nightscout em cada parte do período
// (profileHistory.js), em tabelas por horário que saem na impressão, mais as trocas de perfil
// registradas. Só mostra: não altera o perfil nem sugere valores.
import { $, h } from '../dom.js';
import { t, K } from '../i18n.js';
import { fmtBg, unitLabel, dec, decAuto } from '../units.js';
import { state } from '../state.js';
import { stat, stats, table, td } from './blocks.js';
import { profileSegments, profileSwitches } from '../profileHistory.js';
import { detectTherapy } from '../insulin.js';

const SHOWN = 3; // perfis mostrados abertos; os mais antigos ficam num "ver os anteriores"

const FIELD = {
    basal: K('profileCard.field.basal'), sens: K('profileCard.field.sens'), carbratio: K('profileCard.field.carbratio'),
    targets: K('profileCard.field.targets'), dia: K('profileCard.field.dia'), carbsHr: K('profileCard.field.carbsHr')
};

const pad = n => String(n).padStart(2, '0');
const clockTime = secs => t('profileCard.time', { h: pad(Math.floor(secs / 3600)), m: pad(Math.floor((secs % 3600) / 60)) });
const basalText = v => dec(v, 2);
const targetText = b => (b.low === b.high || b.high === null ? fmtBg(b.low ?? b.high) : b.low === null ? fmtBg(b.high) : t('profileCard.targetRange', { low: fmtBg(b.low), high: fmtBg(b.high) }));

// Valor de cada campo como texto curto, para a linha do que mudou
function fieldText(field, value) {
    const u = unitLabel();
    if (value === null || value === undefined || (Array.isArray(value) && !value.length)) return t('profileCard.missing');
    if (field === 'dia') return t('profileCard.hours', { h: decAuto(value) });
    if (field === 'carbsHr') return t('profileCard.gramsPerHour', { g: decAuto(value) });
    if (value.length > 1) return t('profileCard.bySchedule');
    const v = value[0];
    if (field === 'sens') return t('profile.isf', { value: fmtBg(v.value), unit: u });
    if (field === 'carbratio') return t('profile.cr', { g: decAuto(v.value) });
    if (field === 'targets') return t('profileCard.withUnit', { value: targetText(v), unit: u });
    return t('profileCard.unitsPerHour', { u: basalText(v.value) });
}

function changeText(c, prev, seg) {
    if (c.field === 'basal' && prev.settings.basalTotal !== null && seg.settings.basalTotal !== null && (c.before.length > 1 || c.after.length > 1)) {
        return t('profileCard.change', { field: t(FIELD.basal), before: t('profileCard.perDay', { u: dec(prev.settings.basalTotal, 1) }), after: t('profileCard.perDay', { u: dec(seg.settings.basalTotal, 1) }) });
    }
    const before = fieldText(c.field, c.before);
    const after = fieldText(c.field, c.after);
    if (before === after) return t('profileCard.changeSchedule', { field: t(FIELD[c.field]) });
    return t('profileCard.change', { field: t(FIELD[c.field]), before, after });
}

// título da coluna em duas linhas: o nome e, embaixo, a unidade
function scheduleTable(name, unit, rows) {
    const title = h('span', {}, h('span', { className: 'profile-table__name' }, name), h('span', { className: 'profile-table__unit' }, unit));
    return h('div', { className: 'profile-table' },
        table([[t('profileCard.colTime')], [title, true]],
            rows.length ? rows.map(([time, value]) => h('tr', {}, td(time, false), td(value)))
                : [h('tr', {}, td(t('profileCard.missing'), false), td(''))]));
}

function segmentBlock(seg, prev) {
    const clock = state.clock;
    const s = seg.settings;
    const u = unitLabel();
    const range = t('profileCard.range', { from: clock.dayLabel(seg.from), to: clock.dayLabel(seg.to) });
    const valid = seg.validFrom === null ? null
        : seg.assumed ? t('profileCard.assumed', { valid: clock.dayLabel(seg.validFrom) })
            : seg.savedAt !== null && clock.dayKey(seg.savedAt) !== clock.dayKey(seg.validFrom)
                ? t('profileCard.validSaved', { valid: clock.dayLabel(seg.validFrom), saved: clock.dayLabel(seg.savedAt) })
                : t('profileCard.valid', { valid: clock.dayLabel(seg.validFrom) });
    const changes = prev && seg.changes.length ? seg.changes.map(c => changeText(c, prev, seg)).join('; ') : '';
    return h('div', { className: 'profile-seg' },
        h('div', { className: 'profile-seg__head' }, h('strong', { className: 'ns-data' }, seg.name), h('span', { className: 'muted' }, range)),
        valid || s.timezone ? h('p', { className: 'hint' }, [valid, s.timezone ? t('profileCard.zone', { zone: s.timezone }) : null].filter(Boolean).join(' ')) : null,
        changes ? h('p', { className: 'profile-seg__changes' }, t('profileCard.changes', { list: changes })) : null,
        stats(
            stat(t('profileCard.basalDay'), s.basalTotal === null ? t('profileCard.missing') : t('profileCard.perDay', { u: dec(s.basalTotal, 1) })),
            stat(t(FIELD.dia), s.dia === null ? t('profileCard.missing') : t('profileCard.hours', { h: decAuto(s.dia) })),
            stat(t(FIELD.carbsHr), s.carbsHr === null ? t('profileCard.missing') : t('profileCard.gramsPerHour', { g: decAuto(s.carbsHr) }))),
        h('div', { className: 'profile-grid mt' },
            scheduleTable(t(FIELD.basal), t('profileCard.unitBasal'), s.basal.map(b => [clockTime(b.secs), basalText(b.value)])),
            scheduleTable(t(FIELD.sens), t('profileCard.unitSens', { unit: u }), s.sens.map(b => [clockTime(b.secs), fmtBg(b.value)])),
            scheduleTable(t(FIELD.carbratio), t('profileCard.unitCarbratio'), s.carbratio.map(b => [clockTime(b.secs), decAuto(b.value)])),
            scheduleTable(t(FIELD.targets), u, s.targets.map(b => [clockTime(b.secs), targetText(b)]))));
}

function switchesBlock(list) {
    const clock = state.clock;
    const duration = m => (m ? t('profileCard.minutes', { m: decAuto(m) }) : t('profileCard.permanent'));
    return h('details', { className: 'table-toggle mt' }, h('summary', {}, t('profileCard.switches', { count: list.length })),
        table([[t('profileCard.colWhen')], [t('profileCard.colProfile')], [t('profileCard.colPct'), true], [t('profileCard.colShift'), true], [t('profileCard.colDuration'), true]],
            [...list].reverse().map(s => h('tr', {},
                td(t('profileCard.when', { day: clock.shortDayLabel(s.at), time: clock.timeLabel(s.at) }), false),
                s.name ? h('td', {}, h('span', { className: 'ns-data' }, s.name)) : td(t('profileCard.missing'), false), td(t('profileCard.pct', { pct: decAuto(s.pct) })),
                td(s.shift ? t('profileCard.hours', { h: decAuto(s.shift) }) : t('profileCard.missing')), td(duration(s.minutes))))));
}

export function renderProfileCard({ profiles, treatments, period }) {
    const body = $('profile-settings-body');
    if (!body) return;
    const segs = period ? profileSegments({ docs: profiles, start: period.start, end: Math.min(period.end, Date.now()) }) : [];
    if (!segs.length) {
        body.replaceChildren(h('p', { className: 'muted' }, t('profileCard.none')));
        return;
    }
    const blocks = segs.map((seg, i) => segmentBlock(seg, segs[i - 1] ?? null)).reverse();
    const shown = blocks.slice(0, SHOWN);
    const older = blocks.slice(SHOWN);
    const notes = [];
    if (treatments && detectTherapy(treatments).kind === 'pens') notes.push(t('profileCard.pensBasal'));
    const seen = state.lastCorrections;
    if (seen) notes.push(t('profileCard.observed', { value: fmtBg(seen.observed), unit: unitLabel(), count: seen.count }));
    notes.push(segs.length > 1 ? t('profileCard.noteMany', { count: segs.length }) : t('profileCard.note'));
    const switches = profileSwitches(treatments, period.start, period.end);
    body.replaceChildren(...[
        ...shown,
        older.length ? h('details', { className: 'table-toggle mt' }, h('summary', {}, t('profileCard.older', { count: older.length })), ...older) : null,
        switches.length ? switchesBlock(switches) : null,
        ...notes.map(n => h('p', { className: 'hint mt' }, n))
    ].filter(Boolean));
}
