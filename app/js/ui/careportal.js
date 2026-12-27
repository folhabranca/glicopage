// Aba "Careportal": tratamentos recentes, lançamento e exclusão.
import { fromDisplay, parseDecimal, unitLabel, isMmol, fmtBg, mmolToMgdl, normalizeUnits, MMOL, dec, decAuto, plainNumber } from '../units.js';
import { timeOf, roundAmount } from '../treatment.js';
import { writeFailure } from '../api.js';
import { $, h, show, setText, setClass } from '../dom.js';
import { state, onRedraw, onReset } from '../state.js';
import { t, K } from '../i18n.js';
import { withSite } from '../sites.js';
import { ago } from '../today.js';
import { pickedSite, clearPickedSite, siteNote, loadCareSites, sitesChanged } from './sites.js';
import { onDataChanged } from '../changes.js';

let lastTreatments = null; // para redesenhar ao trocar a unidade
let canDelete = null; // a credencial pode apagar tratamentos? null: não dá para saber

// Aviso quando a credencial não pode gravar (token só de leitura) e o que falta no Nightscout
const PERMISSION_TEXT = {
    create: K('careportal.readOnly'),
    delete: K('careportal.noDelete')
};


async function checkPermissions() {
    const client = state.client;
    const [create, remove] = client ? await Promise.all([client.allows('api:treatments:create'), client.allows('api:treatments:delete')]) : [null, null];
    if (client !== state.client) return;
    canDelete = remove;
    const text = create === false ? t(PERMISSION_TEXT.create) : remove === false ? t(PERMISSION_TEXT.delete) : '';
    setText('treat-permission', text);
    show('treat-permission', Boolean(text));
    setWritable(create !== false);
}

// Token só de leitura: o formulário fica desativado (e o aviso diz o que falta), em vez de deixar
// preencher tudo e só descobrir ao salvar. Sem saber (null), fica ativo.
function setWritable(ok) {
    for (const el of document.querySelectorAll('#treat-form input, #treat-form button, #meal-to-treatment, #meal-time-field input, #meal-time-field button')) el.disabled = !ok;
    $('treat-site-map')?.classList.toggle('is-disabled', !ok);
    $('treat-card')?.classList.toggle('is-readonly', !ok);
}

// Glicemia de um tratamento em mg/dL (puro: testado em tests/ui_logic.test.js).
// Sem `units` no registro, vale a unidade configurada no Nightscout.
export function treatmentGlucoseMgdl(item, serverUnits) {
    const g = parseFloat(item?.glucose);
    if (!(g > 0)) return NaN;
    return normalizeUnits(item.units || serverUnits) === MMOL ? Math.round(mmolToMgdl(g)) : Math.round(g);
}

const EMPTY_ROW = (text, cls = '') =>
    h('tr', {}, h('td', { colSpan: 7, className: `empty-cell ${cls}` }, text));

// Sem conexão, a aba fica só com o contador de carboidratos (funciona sem o Nightscout), abaixo do
// card de boas-vindas: nada de formulário que só falharia ao gravar
function showConnected(connected) {
    for (const id of ['treat-card', 'recent-card', 'meal-to-treatment', 'meal-time-field']) show(id, connected);
}

export async function loadTreatments() {
    const body = $('recent-treatments');
    if (!body) return;
    showConnected(Boolean(state.connected && state.client));
    if (!state.client) {
        // o mesmo texto que o HTML traz de início
        body.replaceChildren(EMPTY_ROW(t('ui.recent-treatments.conecte-o-nightscout-para')));
        return;
    }
    body.replaceChildren(EMPTY_ROW(t('careportal.loading')));
    await checkPermissions();
    loadCareSites();
    try {
        renderTreatments(await state.client.getJson('/api/v1/treatments.json?count=8'));
    } catch (err) {
        console.error(err);
        body.replaceChildren(EMPTY_ROW(t('careportal.loadFailed', { reason: err.message }), 'tone-bad'));
    }
}

function renderTreatments(data) {
    const body = $('recent-treatments');
    if (!body) return;
    lastTreatments = data;
    if (!Array.isArray(data) || !data.length) {
        body.replaceChildren(EMPTY_ROW(t('careportal.noRecent')));
        return;
    }
    // data-label: no celular, cada registro vira um bloco com o nome de cada valor (CSS); vazio, some
    const td = (cls, text, label) => h('td', { className: `${cls}${text === '--' ? ' is-empty' : ''}`, dataset: label ? { label } : undefined }, text);
    const amount = v => (v === null || v === undefined || v === '' ? '--' : plainNumber(v));
    // insulina do registro: a rápida e, à parte, a basal da caneta ("13 basal (Tresiba)")
    const insulinText = item => {
        if (!(Number(item.basalInjection) > 0)) return amount(item.insulin);
        const values = { units: amount(item.basalInjection), name: item.basalInsulin };
        const basal = item.basalInsulin ? t('careportal.basalDoseNamed', values) : t('careportal.basalDose', values);
        return Number(item.insulin) > 0 ? `${amount(item.insulin)} + ${basal}` : basal;
    };
    body.replaceChildren(...data.map(item => {
        const when = timeOf(item);
        const notes = item.notes || '--';
        const mgdl = treatmentGlucoseMgdl(item, state.serverSettings?.units);
        const glucose = isFinite(mgdl) ? `${fmtBg(mgdl)} ${unitLabel()}` : '--';
        const del = h('button', {
            type: 'button',
            className: 'btn btn--danger btn--sm', 'aria-label': t('careportal.delete'),
            title: canDelete === false ? t('careportal.cannotDelete') : t('careportal.delete'),
            disabled: canDelete === false,
            onclick: () => removeTreatment(item._id)
        });
        del.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M9 6V4h6v2M6.5 6l1 14h9l1-14M10 10v6M14 10v6"/></svg>';
        return h('tr', {},
            td('', isFinite(when) ? state.clock.dateTimeLabel(when) : '--'),
            td('strong', item.eventType || t('careportal.event')),
            // os mesmos nomes do cabeçalho da tabela
            td('num', insulinText(item), t('ui.recent-card.insulina-u')),
            td('num', amount(item.carbs), t('ui.recent-card.carb-g')),
            td('num', glucose, t('ui.recent-card.glicemia')),
            h('td', { className: `hint recent-notes${notes === '--' ? ' is-empty' : ''}`, title: notes }, notes),
            h('td', { className: 'num recent-del' }, del));
    }));
}

async function removeTreatment(id) {
    if (!id || !confirm(t('careportal.confirmDelete'))) return;
    try {
        const res = await state.client.del(`/api/v1/treatments/${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error(writeFailure(res));
        feedback(t('careportal.deleted'), 'success');
        loadTreatments();
    } catch (err) {
        console.error(err);
        feedback(t('careportal.deleteFailed', { reason: err.message }), 'error');
    }
}

// Resultado de gravar ou excluir, abaixo do formulário; sem texto, some
function feedback(msg, type) {
    setText('treat-feedback', msg || '');
    setClass('treat-feedback', `notice mt${type === 'success' ? ' ok' : ''}`);
    show('treat-feedback', Boolean(msg));
}

function showBusy(loading) {
    show('treat-spinner', loading);
    if ($('treat-submit')) $('treat-submit').disabled = loading;
}

// Payload do Careportal (puro: testado em tests/ui_logic.test.js)
// O tipo do evento vem do campo mais forte preenchido: refeição > dose > glicemia capilar > nota
const EVENT_BY_FIELD = [['carbs', 'Meal Bolus'], ['insulin', 'Correction Bolus'], ['glucose', 'BG Check'], ['notes', 'Note']];

export function buildTreatment({ carbs, insulin, glucoseMgdl, notes, now = new Date() }) {
    const fields = {
        ...(isFinite(carbs) && { carbs: roundAmount(carbs, 1) }),
        ...(isFinite(insulin) && { insulin }),
        ...(isFinite(glucoseMgdl) && { glucose: glucoseMgdl, glucoseType: 'Finger', units: 'mg/dl' }),
        ...(notes && { notes })
    };
    const event = EVENT_BY_FIELD.find(([field]) => field in fields);
    if (!event) return null;
    return { eventType: event[1], ...fields, enteredBy: 'GlicoPage', created_at: now.toISOString() };
}

// Horário do registro, para quem esqueceu de registrar na hora (puro: testado em tests/ui_logic.test.js).
// O campo datetime-local não tem fuso: vale o horário de parede do PACIENTE (`clock`), como no resto do app.
const MIN = 60 * 1000;
const FUTURE_SLACK_MS = 2 * MIN; // relógio do aparelho um pouco adiantado
export const OLD_CONFIRM_MS = 24 * 60 * MIN;
const pad = n => String(n).padStart(2, '0');
export function timeInputValue(clock, ms) {
    const p = clock.parts(ms);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}
export function parseTimeInput(clock, value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
    if (!m) return NaN;
    const [y, mo, d, hh, mm] = m.slice(1).map(Number);
    let ms = clock.midnight(y, mo, d) + (hh * 60 + mm) * MIN;
    // dia de troca de horário: acerta pela hora de parede
    for (let i = 0; i < 2; i++) {
        const p = clock.parts(ms);
        const off = (Date.UTC(y, mo - 1, d, hh, mm) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute));
        if (!off) break;
        ms += off;
    }
    return ms;
}
// { error } impede a gravação; { confirm } pede confirmação (mais de 24 h atrás); {} grava direto
export function checkTime(ms, now, label = '') {
    if (!isFinite(ms)) return { error: t('careportal.timeInvalid') };
    if (ms > now + FUTURE_SLACK_MS) return { error: t('careportal.timeFuture') };
    if (now - ms > OLD_CONFIRM_MS) return { confirm: t('careportal.confirmOld', { when: label }) };
    return {};
}

// Campo de horário (o do formulário e o do contador de carboidratos): acompanha o relógio enquanto
// ninguém mexe nele. Os atalhos (botões data-time-back, em minutos) ficam no mesmo bloco .treat-time.
// Escolha de horário que vale: o seletor do celular confirmado sem mudar nada devolve o minuto atual,
// e isso não é escolher um horário (o campo continua acompanhando o relógio)
export const choiceFromInput = (value, nowValue) => Boolean(value) && value !== nowValue;
// Um horário escolhido e não gravado é descartado quando a página volta depois de mais de 30 min
// escondida: escolhido à noite, não deve gravar o registro da manhã no horário da noite
export const CHOICE_HIDDEN_MS = 30 * MIN;
export const choiceExpired = (hiddenAt, now) => hiddenAt !== null && now - hiddenAt > CHOICE_HIDDEN_MS;

export function timeControl(inputId, onChange = () => {}) {
    const ctl = { edited: false, notice: null };
    let hiddenAt = null;
    const input = () => $(inputId);
    ctl.chosen = () => (ctl.edited ? parseTimeInput(state.clock, input()?.value) : Date.now());
    ctl.sync = () => {
        const el = input();
        if (!el) return;
        const now = Date.now();
        el.max = timeInputValue(state.clock, now);
        if (!ctl.edited) el.value = timeInputValue(state.clock, now);
        onChange();
    };
    // instante escolhido (ms), ou null para voltar ao relógio
    ctl.set = ms => {
        ctl.notice = null;
        ctl.edited = ms !== null && isFinite(ms);
        if (ctl.edited && input()) input().value = timeInputValue(state.clock, ms);
        ctl.sync();
    };
    ctl.reset = () => ctl.set(null);
    const el = input();
    if (el) {
        el.addEventListener('input', () => {
            ctl.notice = null;
            ctl.edited = choiceFromInput(el.value, timeInputValue(state.clock, Date.now()));
            onChange();
        });
        for (const btn of el.closest('.treat-time')?.querySelectorAll('[data-time-back]') ?? []) {
            btn.addEventListener('click', () => {
                const back = Number(btn.dataset.timeBack);
                ctl.set(back > 0 ? Date.now() - back * MIN : null);
            });
        }
        // Na virada de cada minuto, e não a cada 30 s: o campo mostra o minuto certo
        const tick = () => {
            clearTimeout(ctl.timer);
            ctl.timer = setTimeout(() => { ctl.sync(); tick(); }, MIN - (Date.now() % MIN) + 50);
        };
        // O celular congela os timers da página em segundo plano (horas, até o dia seguinte): na volta,
        // o campo mostraria o horário de quando a página abriu. Acerta ao voltar e antes de abrir o
        // seletor, para um toque no campo nunca transformar o horário velho numa escolha.
        const resume = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAt ??= Date.now();
                return;
            }
            if (ctl.edited && choiceExpired(hiddenAt, Date.now())) {
                const old = ctl.chosen();
                ctl.edited = false;
                ctl.notice = isFinite(old) ? t('careportal.timeBackToNow', { when: state.clock.dateTimeLabel(old) }) : null;
            }
            hiddenAt = null;
            ctl.sync();
            tick();
        };
        document.addEventListener('visibilitychange', resume);
        window.addEventListener('pageshow', resume);
        window.addEventListener('focus', resume);
        for (const type of ['pointerdown', 'focus']) el.addEventListener(type, () => { if (!ctl.edited) ctl.sync(); });
        ctl.sync();
        tick();
    }
    return ctl;
}
let formTime = null; // o do formulário (initCareportal)
const timeEdited = () => Boolean(formTime?.edited);
const chosenTime = () => (formTime ? formTime.chosen() : Date.now());
const resetTime = () => formTime?.reset();
const syncTime = () => formTime?.sync();
// O contador de carboidratos leva o horário da refeição para o formulário
export const setTreatmentTime = ms => formTime?.set(ms);
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// Embaixo do campo: quanto tempo atrás, o fuso do paciente (quando não é o do aparelho) e, com dose
// num horário passado, que ela conta na insulina ativa só pelo tempo que falta
function renderTimeHint() {
    const el = $('treat-time-hint');
    if (!el) return;
    const ms = chosenTime();
    const edited = timeEdited();
    const parts = formTime?.notice ? [formTime.notice] : [];
    if (edited && isFinite(ms) && Date.now() - ms >= MIN) parts.push(t('careportal.timePast', { ago: ago(ms), when: state.clock.dateTimeLabel(ms) }));
    if (edited && isFinite(ms) && Date.now() - ms >= 5 * MIN && $('treat-insulin')?.value.trim()) parts.push(t('careportal.timePastDose'));
    if (state.clock.timeZone && state.clock.timeZone !== browserZone()) parts.push(t('careportal.timeZone', { tz: state.clock.timeZone }));
    setText('treat-time-hint', parts.join(' '));
    show('treat-time-hint', parts.length > 0);
}
function initTime() {
    formTime = timeControl('treat-time', renderTimeHint);
    $('treat-insulin')?.addEventListener('input', renderTimeHint);
}
// Confere o horário escolhido; devolve o instante (ms) ou null quando não grava
function timeToSave() {
    const at = chosenTime();
    const check = checkTime(at, Date.now(), isFinite(at) ? state.clock.dateTimeLabel(at) : '');
    if (check.error) {
        feedback(check.error, 'error');
        return null;
    }
    if (check.confirm && !confirm(check.confirm)) return null;
    return at;
}

// Confere os valores antes de gravar (puro: testado em tests/ui_logic.test.js). Campo vazio é NaN.
// O loop (AAPS) pode importar tratamentos do Nightscout: um "35" no lugar de "3,5" contaria na IOB.
// { error } impede a gravação; { confirm } pede confirmação; {} grava direto.
const MAX_INSULIN = 25;
const MAX_CARBS = 200;
export function checkTreatment({ carbs, insulin, glucoseMgdl }) {
    if (isFinite(insulin) && insulin <= 0) return { error: t('careportal.insulinPositive') };
    if (isFinite(carbs) && carbs <= 0) return { error: t('careportal.carbsPositive') };
    if (isFinite(glucoseMgdl) && (glucoseMgdl < 20 || glucoseMgdl > 600)) {
        return { error: t('careportal.glucoseRange', { min: fmtBg(20), max: fmtBg(600), unit: unitLabel() }) };
    }
    const bigInsulin = insulin > MAX_INSULIN ? t('careportal.bigInsulin', { v: decAuto(insulin) }) : null;
    const bigCarbs = carbs > MAX_CARBS ? t('careportal.bigCarbs', { v: decAuto(carbs) }) : null;
    const what = bigInsulin && bigCarbs ? t('careportal.bigBoth', { a: bigInsulin, b: bigCarbs }) : bigInsulin || bigCarbs;
    return what ? { confirm: t('careportal.confirmBig', { what }) } : {};
}

async function submitTreatment() {
    if (!state.client) {
        feedback(t('careportal.connectFirst'), 'error');
        return;
    }
    const inputs = ['treat-carbs', 'treat-insulin', 'treat-glucose', 'treat-notes'].map($);
    const [carbsEl, insulinEl, glucoseEl, notesEl] = inputs;
    const values = {
        carbs: parseDecimal(carbsEl.value),
        insulin: parseDecimal(insulinEl.value),
        glucoseMgdl: glucoseEl.value ? fromDisplay(glucoseEl.value) : NaN,
        notes: notesEl.value.trim()
    };
    const site = pickedSite();
    if (site && !isFinite(values.insulin)) {
        feedback(t('sites.needsInsulin'), 'error');
        return;
    }
    const payload = site ? withSite(buildTreatment(values), site, siteNote(site)) : buildTreatment(values);
    if (!payload) {
        feedback(t('careportal.fillSomething'), 'error');
        return;
    }
    const check = checkTreatment(values);
    if (check.error) {
        feedback(check.error, 'error');
        return;
    }
    if (check.confirm && !confirm(check.confirm)) return;
    const at = timeToSave();
    if (at === null) return;
    const edited = timeEdited();
    const body = { ...payload, created_at: new Date(at).toISOString() };

    showBusy(true);
    feedback('');
    try {
        const res = await state.client.post('/api/v1/treatments', body);
        if (!res.ok) {
            throw new Error(writeFailure(res));
        }
        feedback(edited ? t('careportal.savedAt', { when: state.clock.dateTimeLabel(at) }) : t('careportal.saved'), 'success');
        inputs.forEach(el => { el.value = ''; });
        resetTime();
        insulinEl.dispatchEvent(new Event('input'));
        if (site) {
            clearPickedSite();
            sitesChanged();
        }
        setTimeout(loadTreatments, 500);
    } catch (err) {
        console.error(err);
        feedback(t('careportal.saveFailed', { reason: err.message }), 'error');
    } finally {
        showBusy(false);
    }
}

function renderGlucosePlaceholder() {
    const input = $('treat-glucose');
    if (!input) return;
    input.placeholder = t('careportal.glucosePlaceholder', { unit: unitLabel(), example: isMmol() ? dec(6.2, 1) : '112' });
}

// Registra a troca de sensor (evento padrão do Nightscout), usada na análise por dia de uso
async function registerSensorChange() {
    if (!state.client) {
        feedback(t('careportal.connectFirst'), 'error');
        return;
    }
    const edited = timeEdited();
    const at = timeToSave();
    if (at === null) return;
    if (!confirm(edited ? t('careportal.confirmSensorAt', { when: state.clock.dateTimeLabel(at) }) : t('careportal.confirmSensor'))) return;
    const btn = $('treat-sensor-change');
    if (btn) btn.disabled = true;
    try {
        const res = await state.client.post('/api/v1/treatments', {
            eventType: 'Sensor Change', enteredBy: 'GlicoPage', created_at: new Date(at).toISOString()
        });
        if (!res.ok) throw new Error(writeFailure(res));
        feedback(t('careportal.sensorSaved'), 'success');
        resetTime();
        setTimeout(loadTreatments, 500);
    } catch (err) {
        feedback(t('careportal.sensorFailed', { reason: err.message }), 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

export function initCareportal() {
    // Outra aba gravou neste Nightscout: a lista dos registros e os locais buscam de novo (as gravações
    // desta aba já buscam sozinhas)
    onDataChanged(({ remote }) => {
        if (!remote || $('nav-careportal')?.getAttribute('aria-selected') !== 'true') return;
        loadTreatments();
        sitesChanged();
    });
    $('treat-submit')?.addEventListener('click', submitTreatment);
    $('treat-sensor-change')?.addEventListener('click', registerSensorChange);
    renderGlucosePlaceholder();
    initTime();
    onReset(() => {
        resetTime();
        lastTreatments = null;
        canDelete = null;
        show('treat-permission', false);
        setWritable(true);
    });
    onRedraw(() => {
        renderGlucosePlaceholder();
        syncTime();
        if (lastTreatments && state.client) renderTreatments(lastTreatments);
    });
}
