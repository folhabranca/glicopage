// Local de aplicação da insulina na aba Careportal: o mapa do corpo, o card "Locais de hoje" (onde
// já foi aplicado, o próximo local e as doses sem local), a escolha do local no formulário e a janela
// para dar o local a uma dose lançada em outro app (xDrip). As regras ficam em ../sites.js.
// Fica no Careportal, e não no Tempo real: só interessa na hora de aplicar e registrar.
import { $, h, show, setText } from '../dom.js';
import { state, onReset, onRedraw, sequencer } from '../state.js';
import { t, K } from '../i18n.js';
import { decAuto } from '../units.js';
import { ago } from '../today.js';
import { detectTherapy } from '../insulin.js';
import { AGE_EVENTS } from '../ages.js';
import { appLabel, isoParam, timeOf } from '../treatment.js';
import { writeFailure } from '../api.js';
import {
    SITES, linkSites, pendingDoses, lastUse, suggestNext, recentUse, todaySites, buildSiteLink,
    HISTORY_DAYS, DAY_MS, doseUnits, buildSensorMark, sensorPlace, blockedSite, SENSOR_ELSEWHERE, SENSOR_MARK_DAYS
} from '../sites.js';

const HOUR_MS = 60 * 60 * 1000;
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...children) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
    for (const c of children) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
};

const SITE_KEYS = {
    'abd-ul': K('site.abd-ul'), 'abd-ur': K('site.abd-ur'), 'abd-ll': K('site.abd-ll'), 'abd-lr': K('site.abd-lr'),
    'thigh-l': K('site.thigh-l'), 'thigh-r': K('site.thigh-r'), 'arm-l': K('site.arm-l'), 'arm-r': K('site.arm-r'),
    'butt-l': K('site.butt-l'), 'butt-r': K('site.butt-r')
};
export const siteText = site => t(SITE_KEYS[site] ?? site);
// O que vai nas notas do Nightscout (lido por quem abre lá, no xDrip ou no AAPS)
export const siteNote = site => t('sites.note', { site: siteText(site) });
const doseText = d => t('sites.dose', { units: decAuto(d.insulin), time: state.clock.timeLabel(d.at) });

// ---------- Mapa do corpo ----------
// Frente (abdômen em quadrantes e coxas) e costas (braços e glúteos). Na frente, a esquerda da pessoa
// fica à direita de quem olha; nas costas, do mesmo lado. As letras E e D dizem qual é qual.
const REGIONS = {
    'abd-ur': [43, 56, 21, 17], 'abd-ul': [66, 56, 21, 17], 'abd-lr': [43, 75, 21, 17], 'abd-ll': [66, 75, 21, 17],
    'thigh-r': [44, 104, 19, 40], 'thigh-l': [67, 104, 19, 40],
    'arm-l': [135, 40, 13, 30], 'arm-r': [202, 40, 13, 30],
    'butt-l': [153, 84, 21, 21], 'butt-r': [176, 84, 21, 21]
};
const BODY = [
    ['circle', { cx: 65, cy: 16, r: 11 }], ['rect', { x: 41, y: 30, width: 48, height: 70, rx: 9 }],
    ['rect', { x: 25, y: 32, width: 13, height: 62, rx: 6 }], ['rect', { x: 92, y: 32, width: 13, height: 62, rx: 6 }],
    ['rect', { x: 44, y: 102, width: 19, height: 72, rx: 7 }], ['rect', { x: 67, y: 102, width: 19, height: 72, rx: 7 }],
    ['circle', { cx: 175, cy: 16, r: 11 }], ['rect', { x: 151, y: 30, width: 48, height: 78, rx: 9 }],
    ['rect', { x: 135, y: 32, width: 13, height: 62, rx: 6 }], ['rect', { x: 202, y: 32, width: 13, height: 62, rx: 6 }],
    ['rect', { x: 154, y: 106, width: 19, height: 68, rx: 7 }], ['rect', { x: 177, y: 106, width: 19, height: 68, rx: 7 }]
];
// O sensor no mapa: um disco com um ponto no meio
const sensorIcon = (cx, cy) => svg('g', { class: 'body-map__sensor' }, svg('circle', { cx, cy, r: 4.5 }), svg('circle', { cx, cy, r: 1.4 }));

// opts: { selected, uses, now, suggested, sensor, marks: { site: texto }, tips: { site: texto }, repeats: Set, onPick, onInfo, showRecent }
// tips: texto de cada região no lugar de "usado há…" (o relatório mostra as doses do período).
// Com onPick, cada região é um botão (Tab, Enter e Espaço) que escolhe o local. Com onInfo (mapa só
// para ver), tocar numa região chama onInfo(site, texto): no celular não há o `title` do mouse.
// sensor: a região onde está o sensor, em cinza e com o ícone dele; com onPick, não dá para escolhê-la.
// info: a região já tocada (fica destacada). showRecent: pinta as regiões usadas nos últimos REPEAT_DAYS dias (aviso na hora de escolher).
export function bodyMap({ selected = null, uses = {}, now = Date.now(), suggested = null, sensor = null, marks = {}, tips = {}, repeats = new Set(), onPick = null, onInfo = null, info = null, showRecent = true, label }) {
    const root = svg('svg', { viewBox: '0 0 240 192', class: `body-map${onPick ? ' body-map--pick' : onInfo ? ' body-map--info' : ''}`, role: onPick || onInfo ? 'group' : 'img', 'aria-label': label });
    for (const [tag, attrs] of BODY) root.append(svg(tag, { ...attrs, class: 'body-map__body' }));
    for (const site of SITES) {
        const [x, y, w, hgt] = REGIONS[site];
        const days = recentUse(site, uses, now);
        const used = uses[site];
        const cls = [
            site === selected && 'is-selected', site === suggested && 'is-suggested',
            site === sensor && 'is-sensor', showRecent && days !== null && 'is-recent', marks[site] && 'is-marked', repeats.has(site) && 'is-repeat', onInfo && site === info && 'is-info'
        ].filter(Boolean).join(' ');
        const usedText = tips[site] ?? (used ? t('sites.usedAgo', { ago: ago(used, now) }) : t('sites.neverUsed'));
        const name = [siteText(site), site === sensor && t('sites.sensorHere'), usedText, site === suggested && t('sites.suggestedShort')].filter(Boolean).join(' — ');
        const g = svg('g', { class: `body-map__site ${cls}`, 'data-site': site },
            svg('title', {}, name),
            svg('rect', { x, y, width: w, height: hgt, rx: 4 }),
            marks[site] ? svg('text', { x: x + w / 2, y: y + hgt / 2, 'dominant-baseline': 'central', 'text-anchor': 'middle' }, marks[site]) : null,
            // no meio da região; com as doses do dia escritas nela, no canto
            site === sensor ? sensorIcon(marks[site] ? x + w - 2 : x + w / 2, marks[site] ? y + 2 : y + hgt / 2) : null);
        const blocked = onPick && site === sensor;
        if (blocked) Object.entries({ role: 'button', 'aria-disabled': 'true', 'aria-label': name }).forEach(([k, v]) => g.setAttribute(k, v));
        const act = blocked ? null : onPick ? () => onPick(site) : onInfo ? () => {
            root.querySelectorAll('.is-info').forEach(el => el.classList.remove('is-info'));
            g.classList.add('is-info');
            onInfo(site, name);
        } : null;
        if (act) {
            const attrs = { role: 'button', tabindex: '0', 'aria-label': name };
            if (onPick) attrs['aria-pressed'] = String(site === selected);
            Object.entries(attrs).forEach(([k, v]) => g.setAttribute(k, v));
            g.addEventListener('click', act);
            g.addEventListener('keydown', e => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                act();
            });
        }
        root.append(g);
    }
    const caption = (x, text) => svg('text', { x, y: 188, class: 'body-map__caption', 'text-anchor': 'middle' }, text);
    const side = (x, text) => svg('text', { x, y: 122, class: 'body-map__side', 'text-anchor': 'middle' }, text);
    root.append(caption(65, t('sites.front')), caption(175, t('sites.back')),
        side(16, t('sites.rightLetter')), side(114, t('sites.leftLetter')), side(126, t('sites.leftLetter')), side(224, t('sites.rightLetter')));
    return root;
}

// ---------- Dados ----------
// Tudo o que o GlicoPage gravou nos últimos 30 dias (doses com local e registros à parte dos últimos
// 14, e o local do sensor, que pode ter sido marcado há mais tempo) e todas
// as doses das últimas 24 h (as do xDrip, que podem estar sem local). O início arredondado na hora
// deixa o cache do cliente valer; gravar pelo app esvazia o cache.
function fetchHistory(c) {
    const since = Math.floor((Date.now() - SENSOR_MARK_DAYS * DAY_MS) / HOUR_MS) * HOUR_MS;
    return c.getJson(`/api/v1/treatments.json?find[enteredBy]=GlicoPage&find[created_at][$gte]=${isoParam(since)}&count=1000`);
}
const recentStart = now => Math.floor((now - DAY_MS) / HOUR_MS) * HOUR_MS;
function fetchRecent(c, now) {
    return c.getJson(`/api/v1/treatments.json?find[created_at][$gte]=${isoParam(recentStart(now))}&count=1000`);
}

// O início ou a troca de sensor mais recente
async function fetchSensorStarts(c) {
    const since = isoParam(Math.floor((Date.now() - SENSOR_MARK_DAYS * DAY_MS) / HOUR_MS) * HOUR_MS);
    const lists = await Promise.all(AGE_EVENTS.sensor.map(event =>
        c.getJson(`/api/v1/treatments.json?find[eventType]=${encodeURIComponent(event)}&find[created_at][$gte]=${since}&count=1`, { fresh: true })));
    return lists.flat();
}

async function loadSites(c) {
    const now = Date.now();
    const [history, last24, starts] = await Promise.all([fetchHistory(c).catch(() => null), fetchRecent(c, now), fetchSensorStarts(c).catch(() => null)]);
    const marked = Array.isArray(history) ? history : [];
    const linked = linkSites([...(Array.isArray(last24) ? last24 : []), ...marked.filter(x => timeOf(x) >= now - HISTORY_DAYS * DAY_MS)]);
    const uses = lastUse(linked, now, recentStart(now));
    // sem os registros ou sem os inícios, não dá para saber onde o sensor está
    const sensor = Array.isArray(history) && starts ? sensorPlace(marked, starts, now) : null;
    return { now, linked, uses, sensor, suggested: suggestNext(uses, blockedSite(sensor, now)), pending: pendingDoses(linked, now), therapy: detectTherapy(Array.isArray(last24) ? last24 : []).kind };
}

const canWrite = async () => (await state.client?.allows('api:treatments:create')) !== false;

// Grava o local de uma dose de outro app (registro à parte). Devolve null ou o motivo da falha.
async function saveLink(dose, site) {
    const res = await state.client.post('/api/v1/treatments', buildSiteLink(dose, site, `${siteNote(site)} (${doseText({ insulin: doseUnits(dose), at: timeOf(dose) })})`));
    return res.ok ? null : writeFailure(res);
}

// Avisa que um local foi gravado (o Careportal busca de novo)
const changed = () => document.dispatchEvent(new CustomEvent('glicopage:sites'));
const onSitesChanged = fn => document.addEventListener('glicopage:sites', fn);

// Texto da escolha: o local e, se a região foi usada há pouco, o aviso de repetição
function choiceText(site, uses, now) {
    if (!site) return { text: t('sites.noChoice'), warn: '' };
    const days = recentUse(site, uses, now);
    return {
        text: t('sites.chosen', { site: siteText(site) }),
        warn: days === null ? '' : days === 0 ? t('sites.repeatToday') : t('sites.repeatDays', { count: days })
    };
}

// A região do sensor, em texto, embaixo do mapa (no celular não há a dica do mouse)
function paintBlocked(id, site) {
    setText(id, site ? t('sites.sensorBlocked', { site: siteText(site) }) : '');
    show(id, Boolean(site));
}

// ---------- Janela: dar o local a uma dose ----------
let dialogDose = null;
let dialogSite = null;
let dialogData = null;

function paintDialog() {
    const { uses, now, suggested, sensor } = dialogData;
    // uma dose de antes do sensor pode ter sido aplicada onde ele está agora
    const blocked = blockedSite(sensor, dialogDose.at);
    paintBlocked('site-dialog-sensor', blocked);
    $('site-dialog-map')?.replaceChildren(bodyMap({
        selected: dialogSite, uses, now, suggested, sensor: blocked, label: t('sites.mapLabel'),
        onPick: site => { dialogSite = site; paintDialog(); $('site-dialog-map')?.querySelector(`[data-site="${site}"]`)?.focus(); }
    }));
    const choice = choiceText(dialogSite, uses, now);
    setText('site-dialog-choice', choice.text);
    setText('site-dialog-warn', choice.warn);
    show('site-dialog-warn', Boolean(choice.warn));
    $('site-dialog-save').disabled = !dialogSite;
}

function openSiteDialog(entry, data) {
    const dialog = $('site-dialog');
    if (!dialog || !entry) return;
    dialogDose = entry;
    dialogData = data;
    dialogSite = null;
    const by = entry.dose.enteredBy ? t('sites.doseBy', { app: appLabel(entry.dose.enteredBy) }) : '';
    setText('site-dialog-dose', `${doseText(entry)}${by}`);
    setText('site-dialog-suggest', data.suggested ? t('sites.suggested', { site: siteText(data.suggested) }) : '');
    setText('site-dialog-error', '');
    paintDialog();
    dialog.showModal();
}

async function saveDialog() {
    if (!dialogDose || !dialogSite || !state.client) return;
    const btn = $('site-dialog-save');
    btn.disabled = true;
    try {
        const reason = await saveLink(dialogDose.dose, dialogSite);
        if (reason) throw new Error(reason);
        $('site-dialog').close();
        changed();
    } catch (err) {
        setText('site-dialog-error', t('sites.saveFailed', { reason: err.message }));
        btn.disabled = false;
    }
}

// ---------- Janela: onde está o sensor ----------
let sensorPick = null;

function paintSensorDialog() {
    $('sensor-dialog-map')?.replaceChildren(bodyMap({
        selected: sensorPick, tips: Object.fromEntries(SITES.map(site => [site, ''])), label: t('sites.sensorMapLabel'),
        onPick: site => { sensorPick = site; paintSensorDialog(); $('sensor-dialog-map')?.querySelector(`[data-site="${site}"]`)?.focus(); }
    }));
    $('sensor-dialog-other')?.setAttribute('aria-pressed', String(sensorPick === SENSOR_ELSEWHERE));
    setText('sensor-dialog-choice', sensorPick === SENSOR_ELSEWHERE ? t('sites.sensorElsewhereChosen')
        : sensorPick ? t('sites.chosen', { site: siteText(sensorPick) }) : t('sites.noChoice'));
    $('sensor-dialog-save').disabled = !sensorPick;
}

function openSensorDialog() {
    const dialog = $('sensor-dialog');
    if (!dialog) return;
    sensorPick = pickData?.sensor?.site ?? null;
    setText('sensor-dialog-error', '');
    paintSensorDialog();
    dialog.showModal();
}

async function saveSensor() {
    if (!sensorPick || !state.client) return;
    const btn = $('sensor-dialog-save');
    btn.disabled = true;
    try {
        const place = sensorPick === SENSOR_ELSEWHERE ? t('sites.sensorElsewhere') : siteText(sensorPick);
        const res = await state.client.post('/api/v1/treatments', buildSensorMark(sensorPick, t('sites.sensorNote', { site: place }), Date.now()));
        if (!res.ok) throw new Error(writeFailure(res));
        $('sensor-dialog').close();
        changed();
    } catch (err) {
        setText('sensor-dialog-error', t('sites.saveFailed', { reason: err.message }));
        btn.disabled = false;
    }
}

// A linha do sensor em "Locais de hoje": onde está e desde quando, ou a pergunta
function paintSensorLine() {
    const place = pickData.sensor;
    let text = t('sites.sensorUnknown');
    if (place?.site) {
        const site = place.site === SENSOR_ELSEWHERE ? t('sites.sensorElsewhere') : siteText(place.site);
        text = place.startedAt === null ? t('sites.sensorMarked', { site, date: state.clock.shortDayLabel(place.markedAt) })
            : t('sites.sensorSince', { site, date: state.clock.shortDayLabel(place.startedAt) });
    } else if (place) {
        text = place.changed ? t('sites.sensorChanged', { date: state.clock.shortDayLabel(place.startedAt) }) : t('sites.sensorAsk');
    }
    setText('sites-sensor-text', text);
    const btn = $('sites-sensor-edit');
    if (!btn) return;
    btn.textContent = place?.site ? t('sites.sensorChange') : t('sites.sensorSet');
    btn.disabled = !writable;
    btn.title = writable ? '' : t('careportal.readOnly');
    show(btn, Boolean(place));
}

// Lista de doses sem local, cada uma um botão que abre a janela
function pendingButtons(data, writable) {
    return data.pending.map(entry => h('button', {
        type: 'button', className: 'btn btn--sm site-pending__btn', disabled: !writable,
        title: writable ? t('sites.pickFor') : t('careportal.readOnly'),
        onclick: () => openSiteDialog(entry, data)
    }, doseText(entry)));
}

// ---------- Careportal: "Locais de hoje", a escolha do local e as doses sem local ----------
let pickSite = null;
let pickData = null;
let writable = true;
let sitesOpen = false; // "mostrar" no card recolhido (bomba ou loop), até recarregar
const careRuns = sequencer();

export const pickedSite = () => pickSite;

// A região tocada no mapa de hoje e o texto dela (no celular não há a dica do mouse)
let infoSite = null;
function showInfo(site, text) {
    infoSite = site && text ? site : null;
    setText('sites-map-info', infoSite ? text : '');
    show('sites-map-info', Boolean(infoSite));
}

// O card "Locais de hoje": o mapa com a ordem do dia, a lista, a sugestão e as doses sem local
function paintToday() {
    const card = $('sites-card');
    if (!card) return;
    show(card, Boolean(state.client && pickData));
    if (!state.client || !pickData) return;
    const { now, linked, uses, suggested, pending, therapy } = pickData;
    // Bomba ou loop pelos registros das últimas 24 h: o local de cada bolus quase nunca se registra
    // (o rodízio é o da cânula), então o card vem recolhido, com "mostrar" para quem também usa caneta.
    // Sem dose nas 24 h ou só com doses, fica aberto, como para canetas.
    const pump = therapy === 'pump' || therapy === 'loop';
    show('sites-pump', pump);
    show('sites-body', !pump || sitesOpen);
    if (pump) {
        setText('sites-pump-text', therapy === 'loop' ? t('sites.loopCollapsed') : t('sites.pumpCollapsed'));
        setText('sites-toggle', sitesOpen ? t('sites.hide') : t('sites.show'));
        $('sites-toggle')?.setAttribute('aria-expanded', String(sitesOpen));
    }
    const today = todaySites(linked, state.clock.startOfDay(now), now);
    const marks = {};
    const repeats = new Set();
    for (const [site, list] of Object.entries(today.bySite)) {
        marks[site] = list.map(d => d.n).join('·');
        if (list.length > 1) repeats.add(site);
    }
    // Sem o amarelo dos últimos dias: o card é só de hoje, e o amarelo aqui é o "2× hoje". O uso
    // recente fica na sugestão, no aviso ao escolher e no texto de cada região (tocar ou passar o mouse).
    paintSensorLine();
    const map = bodyMap({ uses, now, suggested, sensor: blockedSite(pickData.sensor, now), marks, repeats, showRecent: false, info: infoSite, onInfo: showInfo, label: t('sites.todayMapLabel') });
    $('sites-map')?.replaceChildren(map);
    showInfo(infoSite, infoSite ? map.querySelector(`[data-site="${infoSite}"] title`)?.textContent : '');
    // A ordem do dia, em texto (o mapa sozinho não diz a hora nem a dose)
    const rows = Object.entries(today.bySite).flatMap(([site, list]) => list.map(d => ({ ...d, site }))).sort((a, b) => a.n - b.n);
    $('sites-list')?.replaceChildren(...rows.map(d => h('li', { className: repeats.has(d.site) ? 'tone-warn' : '' },
        h('span', { className: 'sites-list__n' }, String(d.n)), ` ${doseText(d)} · ${siteText(d.site)}`,
        repeats.has(d.site) ? ` (${t('sites.repeatMark', { count: today.bySite[d.site].length })})` : '')));
    show('sites-list', rows.length > 0);
    setText('sites-empty', today.doses === 0 ? t('sites.noDosesToday') : t('sites.noneToday'));
    show('sites-empty', rows.length === 0);
    setText('sites-suggest', suggested ? t('sites.suggested', { site: siteText(suggested) }) : '');
    setText('sites-pending-title', t('sites.pending', { count: pending.length }));
    $('sites-pending-list')?.replaceChildren(...pendingButtons(pickData, writable));
    show('sites-pending', pending.length > 0);
}

// O mapa do formulário, para escolher o local da dose que vai ser lançada
function paintPicker() {
    const data = pickData ?? { uses: {}, now: Date.now(), suggested: null, sensor: null };
    const blocked = blockedSite(data.sensor, data.now);
    if (pickSite && pickSite === blocked) pickSite = null;
    paintBlocked('treat-site-sensor', blocked);
    $('treat-site-map')?.replaceChildren(bodyMap({
        selected: pickSite, uses: data.uses, now: data.now, suggested: data.suggested, sensor: blocked, label: t('sites.mapLabel'),
        onPick: site => {
            pickSite = pickSite === site ? null : site;
            paintPicker();
            $('treat-site-map')?.querySelector(`[data-site="${site}"]`)?.focus();
        }
    }));
    const choice = choiceText(pickSite, data.uses, data.now);
    setText('treat-site-choice', choice.text);
    setText('treat-site-warn', choice.warn);
    show('treat-site-warn', Boolean(choice.warn));
    show('treat-site-clear', Boolean(pickSite));
}

export function clearPickedSite() {
    pickSite = null;
    paintPicker();
}

// Busca os locais e as doses sem local para a aba Careportal
export async function loadCareSites() {
    const c = state.client;
    if (!c) return;
    const id = careRuns.next();
    let data;
    let canSave;
    try {
        [data, canSave] = await Promise.all([loadSites(c), canWrite()]);
    } catch (err) {
        console.error('Locais (Careportal):', err);
        return;
    }
    if (!careRuns.isCurrent(id) || c !== state.client) return;
    pickData = data;
    writable = canSave;
    paintToday();
    paintPicker();
}

// O campo do local só aparece quando há insulina no formulário
function syncPickerVisibility() {
    const insulin = $('treat-insulin')?.value.trim();
    show('treat-site-field', Boolean(insulin));
}

export function initSites() {
    $('site-dialog-cancel')?.addEventListener('click', () => $('site-dialog').close());
    $('site-dialog-save')?.addEventListener('click', saveDialog);
    $('sites-sensor-edit')?.addEventListener('click', openSensorDialog);
    $('sensor-dialog-cancel')?.addEventListener('click', () => $('sensor-dialog').close());
    $('sensor-dialog-save')?.addEventListener('click', saveSensor);
    $('sensor-dialog-other')?.addEventListener('click', () => { sensorPick = SENSOR_ELSEWHERE; paintSensorDialog(); });
    $('treat-insulin')?.addEventListener('input', syncPickerVisibility);
    $('treat-site-clear')?.addEventListener('click', clearPickedSite);
    onSitesChanged(loadCareSites);
    $('sites-toggle')?.addEventListener('click', () => {
        sitesOpen = !sitesOpen;
        paintToday();
    });
    syncPickerVisibility();
    paintPicker();
    onRedraw(() => { paintToday(); paintPicker(); });
    onReset(() => {
        careRuns.cancel();
        pickData = null;
        pickSite = null;
        writable = true;
        sitesOpen = false;
        show('sites-card', false);
        $('sites-map')?.replaceChildren();
        $('sites-pending-list')?.replaceChildren();
        if ($('site-dialog')?.open) $('site-dialog').close();
        if ($('sensor-dialog')?.open) $('sensor-dialog').close();
        paintPicker();
    });
}

export { changed as sitesChanged };
