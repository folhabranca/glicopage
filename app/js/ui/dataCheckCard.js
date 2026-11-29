// Cartão "Registros do período" e a linha "Usa: …" de cada cartão que depende de registros além
// das leituras do sensor. O inventário vem de ../dataCheck.js.
import { $, h } from '../dom.js';
import { t, K } from '../i18n.js';
import { dec } from '../units.js';
import { table, td } from './blocks.js';

const NAMES = {
    readings: K('dataCheck.readings'), carbs: K('dataCheck.carbs'), bolus: K('dataCheck.bolus'), basal: K('dataCheck.basal'),
    meters: K('dataCheck.meters'), sensorChanges: K('dataCheck.sensorChanges'), sites: K('dataCheck.sites')
};
const STATUS = { ok: K('dataCheck.ok'), partial: K('dataCheck.partial'), missing: K('dataCheck.missing'), unknown: K('dataCheck.unknown') };
const TONE = { ok: 'tone-ok', partial: 'tone-warn', missing: 'tone-bad', unknown: 'tone-muted' };
// Onde cada registro é usado, pelos nomes curtos do índice do relatório
const USED_IN = {
    readings: [K('dataCheck.everywhere')],
    carbs: [K('reportNav.insulin'), K('reportNav.meals'), K('reportNav.overnight'), K('reportNav.corrections')],
    bolus: [K('reportNav.insulin'), K('reportNav.meals'), K('reportNav.overnight'), K('reportNav.corrections')],
    basal: [K('reportNav.insulin')],
    meters: [K('reportNav.sensor')],
    sensorChanges: [K('reportNav.sensor')],
    sites: [K('reportNav.siteRotation')]
};

// O que há de cada registro, em palavras
function amount(key, item, days) {
    if (item.status === 'unknown') return t('dataCheck.notLoaded');
    switch (key) {
        case 'readings': return t('dataCheck.coverage', { pct: dec(item.pct, 0) });
        case 'carbs':
        case 'bolus': {
            const base = t('dataCheck.records', { count: item.count, days: item.days, total: days });
            const gap = !item.gap ? '' : key === 'carbs' ? t('dataCheck.carbsGap', { count: item.gap }) : t('dataCheck.bolusGap', { count: item.gap });
            return gap ? `${base} · ${gap}` : base;
        }
        case 'basal': return item.status === 'ok' ? t('dataCheck.basalProfile') : t('dataCheck.basalNone');
        case 'meters': return t('dataCheck.meterCount', { count: item.count });
        case 'sensorChanges': return t('dataCheck.changeCount', { count: item.count });
        case 'sites': return t('dataCheck.siteCount', { placed: item.count, doses: item.doses });
        default: return '';
    }
}

export function renderDataCheck(inventory) {
    if (!inventory) return;
    $('data-check-body')?.replaceChildren(table(
        [[t('dataCheck.record')], [t('dataCheck.inPeriod')], [t('dataCheck.status')], [t('dataCheck.usedIn')]],
        Object.entries(inventory.items).map(([key, item]) => h('tr', {},
            td(t(NAMES[key]), false), td(amount(key, item, inventory.days), false),
            h('td', { className: TONE[item.status] }, t(STATUS[item.status])),
            td(USED_IN[key].map(k => t(k)).join(', '), false)))
    ));
}

const CARD_STATUS = { ok: K('needs.ok'), unreliable: K('needs.unreliable'), few: K('needs.few'), missing: K('needs.missing') };
const CARD_TONE = { ok: 'tone-ok', unreliable: 'tone-warn', few: 'tone-warn', missing: 'tone-bad' };

// O que está incompleto em um registro, em palavras ("6 dias com bolus e sem carboidrato registrado")
export function weakText(key, inventory) {
    const item = inventory?.items[key];
    if (!item) return '';
    if (item.status === 'missing' || item.status === 'unknown') return t(item.status === 'unknown' ? K('needs.weakUnknown') : WEAK_MISSING[key] ?? K('needs.weakUnknown'));
    switch (key) {
        case 'carbs': return item.gap ? t('needs.weakCarbsGap', { count: item.gap }) : t('needs.weakCarbsDays', { days: item.days, total: inventory.days });
        case 'bolus': return item.gap ? t('needs.weakBolusGap', { count: item.gap }) : t('needs.weakBolusDays', { days: item.days, total: inventory.days });
        case 'meters': return t('needs.weakMeters', { count: item.count });
        case 'sites': return t('needs.weakSites', { count: item.count, doses: item.doses });
        case 'readings': return t('needs.weakReadings', { pct: dec(item.pct, 0) });
        default: return '';
    }
}
const WEAK_MISSING = {
    carbs: K('needs.weakNoCarbs'), bolus: K('needs.weakNoBolus'), basal: K('needs.weakNoBasal'), meters: K('needs.weakNoMeters'),
    sensorChanges: K('needs.weakNoChanges'), sites: K('needs.weakNoSites')
};

// Linha "Usa: carboidratos e bolus registrados · 23 refeições (mínimo 5) · ✓ dados suficientes". Com
// registro incompleto, diz qual e o que falta: "⚠ 6 dias com bolus e sem carboidrato registrado: …"
export function setNeeds(id, uses, detail = '', status = null, weak = [], inventory = null) {
    const el = $(id);
    if (!el) return;
    const reasons = status === 'unreliable' ? weak.map(k => weakText(k, inventory)).filter(Boolean) : [];
    const statusText = reasons.length ? t('needs.unreliableWith', { what: reasons.join('; ') }) : status ? t(CARD_STATUS[status]) : '';
    el.replaceChildren(
        t(uses),
        detail ? ` · ${detail}` : '',
        statusText ? h('span', { className: CARD_TONE[status] }, ` · ${statusText}`) : ''
    );
}

// Cartão sem dados para concluir: fica de fora da impressão (CSS .is-insufficient)
export function markInsufficient(cardId, insufficient) {
    $(cardId)?.classList.toggle('is-insufficient', insufficient);
}

// O que registrar quando falta um registro de que o cartão depende
const LACKING = { carbs: K('needs.lackCarbs'), bolus: K('needs.lackBolus'), sites: K('needs.lackSites'), unknown: K('needs.lackTreatments') };
export const lackingText = (key, inventory) => t(inventory?.items[key]?.status === 'unknown' ? LACKING.unknown : LACKING[key] ?? LACKING.unknown);

