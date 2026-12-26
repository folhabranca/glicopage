// Escolhas do Tempo real, salvas por Nightscout: a curva da insulina ativa e o jeito de calcular
// os carboidratos ativos (pelo tempo, como o Nightscout, ou pelo sensor, como o AAPS); e as linhas
// que dizem de onde vieram IOB e COB. O cálculo fica em today.js.
import { ATTENTION_RANGE, ATTENTION_START_MIN, CURVES, PEAK_RANGE, attentionStart, peakOf } from '../today.js';
import { $, local, setText, show } from '../dom.js';
import { state, redrawAll } from '../state.js';
import { t } from '../i18n.js';
import { plainNumber } from '../units.js';

// O Nightscout das escolhas: o conectado ou, enquanto a foto guardada da tela aparece (abertura com a
// conexão lembrada), o que está conectando
const baseUrl = () => state.client?.baseUrl ?? state.previewUrl ?? null;
const storageKey = baseUrl => `glc.insulin:${baseUrl}`;
const cobKey = baseUrl => `glc.cob:${baseUrl}`;
const peakKey = (baseUrl, curve) => `glc.peak:${baseUrl}:${curve}`;
const attentionKey = baseUrl => `glc.attention:${baseUrl}`;
const COB_MODES = ['time', 'sensor'];
const cobListeners = new Set();

// A curva escolhida para este Nightscout, ou null: ainda não escolhida. Não há padrão: cada curva
// muda o número, nenhuma é mais certa, e quem avalia é a pessoa. Sem escolha, a página não mostra
// insulina ativa calculada por ela (só a que o loop envia).
export function insulinCurve() {
    const saved = baseUrl() ? local.get(storageKey(baseUrl())) : null;
    return CURVES[saved] ? saved : null;
}

// Pico da ação escolhido para a curva atual (min), ou null: vale o padrão da curva
function insulinPeak(curve = insulinCurve()) {
    if (!baseUrl() || !curve || !CURVES[curve]?.peak) return null;
    const saved = Number(local.get(peakKey(baseUrl(), curve)));
    return saved >= PEAK_RANGE.min && saved <= PEAK_RANGE.max ? saved : null;
}

// Curva e pico para os cálculos (today.js): { curve, peak }
export function curveOptions() {
    const curve = insulinCurve();
    return { curve, peak: insulinPeak(curve) };
}

// Quando a pessoa costuma ver a insulina começar a agir (min depois do bolus): só para a faixa e a
// linha "Fique atento" do gráfico da glicose
export const attentionMinutes = () => attentionStart(baseUrl() ? local.get(attentionKey(baseUrl())) : null);

// 'time' (como o Nightscout), 'sensor' (como o AAPS) ou null: ainda não escolhido (sem padrão,
// como a curva da insulina)
export function cobMode() {
    const saved = baseUrl() ? local.get(cobKey(baseUrl())) : null;
    return COB_MODES.includes(saved) ? saved : null;
}

// Os carboidratos ativos usam a insulina agindo: só se calculam com as duas escolhas feitas
export const cobReady = () => cobMode() !== null && insulinCurve() !== null;

// "escolher" enquanto não há escolha; "alterar" depois
function chooseLabel(toggleId, panelId, chosen) {
    setText(toggleId, chosen ? t('ui.iob-curve-toggle') : t('curve.chooseAction'));
    show(`${panelId}-hint`, !chosen);
}

// O modo pelo sensor precisa de mais leituras: quem busca os dados se registra aqui
export function onCobModeChange(fn) {
    cobListeners.add(fn);
}

export function forgetInsulinCurve(baseUrl) {
    if (!baseUrl) return;
    local.remove(storageKey(baseUrl));
    local.remove(cobKey(baseUrl));
    local.remove(attentionKey(baseUrl));
    for (const curve of Object.keys(CURVES)) local.remove(peakKey(baseUrl, curve));
}

// O pico só aparece quando a pessoa mudou o padrão da curva
const peakNote = active => (active.peak && active.peak !== CURVES[active.source]?.peak ? t('curve.peakNote', { min: active.peak }) : '');
// número como veio (sem casas fixas), com o separador decimal do idioma

function renderPeakField(curve) {
    show('attention-field', curve !== null);
    const start = $('attention-start');
    if (start && document.activeElement !== start) start.value = String(attentionMinutes());
    const own = CURVES[curve]?.peak;
    show('iob-peak-field', Boolean(own));
    if (!own) return;
    const input = $('iob-peak');
    if (document.activeElement !== input) input.value = String(peakOf(curve, insulinPeak(curve)));
    setText('iob-peak-note', curve === 'ultra' ? t('curve.peakDefaultUltra', { min: own }) : t('curve.peakDefault', { min: own }));
}

// `active`: resultado de insulinOnBoard; `profileDia`: DIA do perfil (null quando ele não diz)
export function showIobSource(active, profileDia) {
    const curve = insulinCurve();
    chooseLabel('iob-curve-toggle', 'iob-curve', curve !== null);
    for (const input of document.querySelectorAll('input[name="iob-curve"]')) input.checked = input.value === curve;
    renderPeakField(curve);
    if (curve === null && active.source !== 'loop') {
        setText('iob-source', t('curve.notChosen'));
        setText('iob-curve-note', profileDia > 0 ? t('curve.diaFromProfile', { h: plainNumber(profileDia) }) : t('curve.diaMissing'));
        return;
    }
    const dia = t('curve.dia', { h: plainNumber(active.dia) });
    const diaNote = !(profileDia > 0) ? t('curve.diaNotInProfile', { dia }) : profileDia < active.dia ? t('curve.diaMinimum', { dia }) : dia;
    const text = {
        nightscout: () => t('curve.iobFromNightscout'),
        loop: () => t('curve.iobFromLoop'),
        registros: () => t('curve.nightscoutCurve', { dia: diaNote }),
        rapid: () => t('curve.withDia', { curve: t(CURVES.rapid.short), peak: peakNote(active), dia: diaNote }),
        ultra: () => t('curve.withDia', { curve: t(CURVES.ultra.short), peak: peakNote(active), dia: diaNote })
    }[active.source]?.() ?? t('curve.unknown');
    setText('iob-source', text);
    setText('iob-curve-note', active.source === 'loop'
        ? t('curve.iobLoopNote')
        : profileDia > 0
            ? t('curve.diaFromProfile', { h: plainNumber(profileDia) })
            : t('curve.diaMissing'));
}

// `carbs`: resultado de carbsOnBoard; `profile`: perfil ativo (forecast.js), pode ser null
export function showCobSource(carbs, profile) {
    const rate = carbs.carbsHr && (profile?.carbsHr > 0 ? t('cob.byTime', { rate: plainNumber(carbs.carbsHr) }) : t('cob.byTimeDefault', { rate: plainNumber(carbs.carbsHr) }));
    const mode = cobMode();
    const curve = insulinCurve();
    chooseLabel('cob-mode-toggle', 'cob-mode', mode !== null);
    const text = carbs.unchosen
        ? (mode !== null ? t('cob.needsIob') : t('curve.notChosen'))
        : {
        nightscout: t('cob.fromNightscout'),
        loop: t('cob.fromLoop'),
        registros: rate,
        rapid: rate,
        ultra: rate,
        sensor: t('cob.bySensor')
    }[carbs.source] ?? (profile && !(profile.isf > 0 && profile.cr > 0)
        ? t('cob.noProfile')
        : mode === 'sensor' ? t('cob.missingReadings') : t('curve.unknown'));
    setText('cob-source', text);
    for (const input of document.querySelectorAll('input[name="cob-mode"]')) input.checked = input.value === mode;
    setText('cob-mode-note', carbs.source === 'loop'
        ? t('cob.loopNote')
        : curve === null
            ? t('cob.insulinNoteUnchosen')
            : t('cob.insulinNote', { curve: CURVES[curve].short ? t(CURVES[curve].short) : t('curve.nightscoutCurveName') }));
}

// Botão "alterar" que abre e fecha o painel de escolha. Clicar numa opção fecha o painel, também
// a que já estava marcada (essa não dispara "change"): o card volta ao tamanho de antes.
function disclose(toggleId, panelId) {
    const toggle = $(toggleId);
    const set = open => {
        toggle?.setAttribute('aria-expanded', String(open));
        show(panelId, open);
    };
    toggle?.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
    $(panelId)?.addEventListener('click', event => {
        if (event.target.matches('input[type="radio"]')) set(false);
    });
}

export function initInsulinCurve() {
    disclose('iob-curve-toggle', 'iob-curve');
    disclose('cob-mode-toggle', 'cob-mode');
    for (const input of document.querySelectorAll('input[name="cob-mode"]')) {
        input.addEventListener('change', () => {
            if (!input.checked || !state.client) return;
            local.set(cobKey(state.client.baseUrl), input.value);
            cobListeners.forEach(fn => fn());
        });
    }
    $('iob-peak')?.addEventListener('change', event => {
        const curve = insulinCurve();
        if (!state.client || !CURVES[curve]?.peak) return;
        const value = Math.round(Number(event.target.value));
        const key = peakKey(state.client.baseUrl, curve);
        if (!(value >= PEAK_RANGE.min && value <= PEAK_RANGE.max) || value === CURVES[curve].peak) local.remove(key);
        else local.set(key, String(value));
        event.target.value = String(peakOf(curve, insulinPeak(curve)));
        redrawAll();
    });
    $('attention-start')?.addEventListener('change', event => {
        if (!state.client) return;
        const value = Math.round(Number(event.target.value));
        const key = attentionKey(state.client.baseUrl);
        if (!(value >= ATTENTION_RANGE.min && value <= ATTENTION_RANGE.max) || value === ATTENTION_START_MIN) local.remove(key);
        else local.set(key, String(value));
        event.target.value = String(attentionMinutes());
        redrawAll();
    });
    for (const input of document.querySelectorAll('input[name="iob-curve"]')) {
        input.addEventListener('change', () => {
            if (!input.checked || !state.client) return;
            local.set(storageKey(state.client.baseUrl), input.value);
            redrawAll();
        });
    }
}
