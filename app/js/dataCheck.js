// O que o Nightscout tem no período além das leituras (puro: testado em tests/data_check.test.js).
//
// Vários cartões do relatório dependem de registros que nem sempre são feitos: carboidratos, bolus,
// basal no perfil, glicemia de dedo, trocas de sensor, locais de aplicação. Para cada tipo: quantos
// registros, em quantos dias, e se parece suficiente ('ok'), incompleto ('partial') ou ausente
// ('missing'). Além da contagem, a coerência: bolus sem carboidratos nos mesmos dias indica que os
// carboidratos não estão sendo registrados (e vice-versa), o que distorce refeições, madrugada e correções.
import { timeOf, num, isSmb } from './treatment.js';
import { linkSites } from './sites.js';

const MIN = 60 * 1000;
export const DAILY_SHARE = 0.7; // registro "de rotina": em pelo menos 70% dos dias
export const MIN_COVERAGE = 70; // uso do sensor (consenso)
export const MIN_METERS = 5;
export const MIN_SITE_DOSES = 10;

// Quais cartões dependem de cada tipo de registro (data-print-section)
export const DATA_USES = {
    readings: ['summary', 'tir', 'agp', 'hourlyTir', 'heatmap', 'daily', 'profiles', 'events', 'compare'],
    carbs: ['insulin', 'meals', 'overnight', 'corrections'],
    bolus: ['insulin', 'meals', 'overnight', 'corrections', 'siteRotation'],
    basal: ['insulin'],
    meters: ['sensor'],
    sensorChanges: ['sensor'],
    sites: ['siteRotation']
};

// `days`: dias civis do período (o de hoje conta); `dayKey(ms)`: dia civil no fuso do paciente
export function dataInventory({ coverage, treatments, profileBasal, sensorContext, startMs, endMs, days, dayKey, loop = false }) {
    const list = (Array.isArray(treatments) ? treatments : []).map(t => ({ t, at: timeOf(t) }))
        .filter(x => isFinite(x.at) && x.at >= startMs && x.at <= endMs);
    const carbs = list.filter(x => num(x.t.carbs) > 0);
    const bolus = list.filter(x => num(x.t.insulin) > 0 && !isSmb(x.t));
    const daysOf = items => new Set(items.map(x => dayKey(x.at)));
    const carbDays = daysOf(carbs);
    const bolusDays = daysOf(bolus);
    const share = set => (days ? set.size / days : 0);
    const routine = (items, set) => (!items.length ? 'missing' : share(set) >= DAILY_SHARE ? 'ok' : 'partial');

    // Coerência: dias com bolus e nenhum carboidrato (carboidratos não registrados?) e refeições
    // (10 g ou mais) sem bolus a 30 min (bolus não registrados?). Com loop, o loop pode cobrir a
    // refeição sozinho com microbolus: o segundo teste não vale.
    const bolusNoCarbDays = [...bolusDays].filter(d => !carbDays.has(d)).length;
    const meals = carbs.filter(x => num(x.t.carbs) >= 10);
    const mealsNoBolus = meals.filter(m => !bolus.some(b => Math.abs(b.at - m.at) <= 30 * MIN)).length;
    const carbsGap = bolusDays.size >= 3 && bolusNoCarbDays / bolusDays.size >= 0.3;
    const bolusGap = !loop && meals.length >= 3 && mealsNoBolus / meals.length >= 0.5;

    const linked = linkSites(treatments);
    const doses = linked.doses.filter(d => d.at >= startMs && d.at <= endMs);
    const placed = doses.filter(d => d.site).length;
    const meters = sensorContext?.meters?.length ?? 0;
    const changes = (sensorContext?.sensorStarts ?? []).filter(t => t <= endMs).length;
    const treatmentsOk = Array.isArray(treatments);

    const items = {
        readings: { count: null, pct: coverage, status: coverage >= MIN_COVERAGE ? 'ok' : coverage > 0 ? 'partial' : 'missing' },
        carbs: { count: carbs.length, days: carbDays.size, status: carbsGap ? 'partial' : routine(carbs, carbDays), gap: carbsGap ? bolusNoCarbDays : 0 },
        bolus: { count: bolus.length, days: bolusDays.size, status: bolusGap ? 'partial' : routine(bolus, bolusDays), gap: bolusGap ? mealsNoBolus : 0 },
        basal: { count: null, status: profileBasal ? 'ok' : 'missing' },
        meters: { count: meters, status: meters >= MIN_METERS ? 'ok' : meters ? 'partial' : 'missing' },
        sensorChanges: { count: changes, status: changes ? 'ok' : 'missing' },
        sites: { count: placed, doses: doses.length, status: placed >= MIN_SITE_DOSES && placed >= doses.length / 2 ? 'ok' : placed ? 'partial' : 'missing' }
    };
    // Sem os tratamentos (a busca falhou), nada além das leituras pode ser avaliado
    if (!treatmentsOk) for (const key of ['carbs', 'bolus', 'sites']) items[key] = { count: null, status: 'unknown' };
    return { days, items, treatmentsOk };
}

// Situação de um cartão: 'ok', 'few' (abaixo do mínimo: não mostra resultado), 'unreliable' (mostra,
// mas o registro de que depende parece incompleto) ou 'missing' (falta o registro de que depende)
// `needs`: registros sem os quais o cartão não vale; `soft`: os que, faltando ou incompletos, só deixam
// o resultado menos confiável. Devolve também o primeiro registro que falta (para dizer o que registrar).
export function cardStatus({ count, min, needs = [], soft = [], inventory }) {
    const state = k => inventory?.items[k]?.status;
    const lacking = needs.find(k => state(k) === 'missing' || state(k) === 'unknown');
    if (lacking) return { status: 'missing', lacking };
    if (count < min) return { status: 'few', lacking: null };
    // todos os registros incompletos ou que faltam, para o aviso dizer quais
    const weak = [...needs, ...soft].filter(k => ['partial', 'missing', 'unknown'].includes(state(k)));
    return { status: weak.length ? 'unreliable' : 'ok', lacking: null, weak };
}
