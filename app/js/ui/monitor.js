// Alarmes no navegador: confere o Nightscout no ritmo do sensor (alarm.js), toca, notifica e mantém
// a tela acesa. Ligados ou não fica salvo neste navegador e volta assim ao recarregar a página.
//
// - Leitura com mais de LIMITS.staleMinutes não dispara alarme de glicose, e sim o de leituras paradas.
// - Limites: a faixa-alvo do Nightscout (bgTargetBottom/Top) ou os do usuário, neste navegador.
// Não substitui o alarme do app do sensor, do celular ou da bomba.
import { LIMITS } from '../config.js';
import { readingGap, nextCheckIn, shouldAlert, limitsProblem, isHandheld } from '../alarm.js';
import { normalizeEntries } from '../stats.js';
import { fmtBg, fromDisplay, toDisplay, unitLabel } from '../units.js';
import { $, setText, setClass, show, local } from '../dom.js';
import { state, onRedraw } from '../state.js';
import { initMenu } from './menu.js';
import { t, K } from '../i18n.js';

let running = false;
let timer = null;
let ticking = false;
let wakeLock = null;
let audioCtx = null;
let lastAlert = { kind: 'normal', at: 0, readingMs: 0 };

// ---------- Som e notificação ----------

// Um único AudioContext, criado/retomado num gesto do usuário (política de autoplay)
function audio() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
}

// Um tom curto com envelope (sobe e cai rápido, sem estalo)
function tone(ctx, at, { hz, seconds, gain = 0.25 }) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(gain, at + 0.02);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(amp).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + seconds + 0.05);
}

// [frequência Hz, início s, duração s]. Baixa: três tons descendo, repetidos (urgente);
// alta: dois tons graves longos; leituras paradas: tom duplo; sem conexão: três tons iguais;
// teste: três tons subindo.
const PATTERNS = {
    hypo: [[988, 0, 0.16], [784, 0.2, 0.16], [659, 0.4, 0.22], [988, 0.8, 0.16], [784, 1.0, 0.16], [659, 1.2, 0.22]],
    hyper: [[392, 0, 0.45], [392, 0.6, 0.45]],
    stale: [[587, 0, 0.25], [587, 0.35, 0.25]],
    offline: [[494, 0, 0.2], [494, 0.3, 0.2], [494, 0.6, 0.2]],
    test: [[523, 0, 0.15], [659, 0.17, 0.15], [784, 0.34, 0.25]]
};

function playSound(kind) {
    if ($('monitor-mute')?.checked && kind !== 'test') return;
    const ctx = audio();
    if (!ctx) return;
    const start = ctx.currentTime + 0.02;
    for (const [hz, offset, seconds] of PATTERNS[kind] || PATTERNS.test) tone(ctx, start + offset, { hz, seconds });
}

// No Android (Chrome) e no iPhone (PWA instalado) só existe notificação via Service Worker;
// `new Notification()` fica como alternativa para navegadores de computador sem SW.
async function notify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const options = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'glicopage-monitor', renotify: true };
    try {
        const registration = await navigator.serviceWorker?.getRegistration();
        if (registration) {
            await registration.showNotification(title, options);
            return;
        }
    } catch (err) {
        console.warn('Notificação via Service Worker falhou:', err);
    }
    try {
        new Notification(title, options);
    } catch (err) {
        console.warn('Notificação não mostrada:', err);
    }
}

async function requestNotificationPermission() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission !== 'default') return Notification.permission;
    try {
        return await Notification.requestPermission();
    } catch {
        return 'denied';
    }
}

// ---------- Wake Lock ----------

async function keepScreenOn() {
    if (!('wakeLock' in navigator) || document.hidden) return;
    try {
        wakeLock = await navigator.wakeLock.request('screen');
    } catch (err) {
        console.warn(`Wake Lock indisponível: ${err.name}`);
    }
}

async function letScreenSleep() {
    try {
        await wakeLock?.release();
    } catch { /* já liberado */ }
    wakeLock = null;
}

// ---------- Limites e avaliação ----------

const ownLimits = () => ({ low: Number(local.get('glc.monitor.low', 70)), high: Number(local.get('glc.monitor.high', 180)) });
const fmtLimit = v => `${fmtBg(v)} ${unitLabel()}`;

// Limites próprios salvos que não valem (de uma versão sem a conferência) caem na faixa do Nightscout
function alertLimits() {
    const own = ownLimits();
    if ($('monitor-own-limits')?.checked && !limitsProblem(own.low, own.high)) return own;
    const t = state.serverSettings?.thresholds || {};
    return {
        low: parseInt(t.bgTargetBottom, 10) || 70,
        high: parseInt(t.bgTargetTop, 10) || 180
    };
}

// Decide o alerta para a leitura mais recente (puro, exceto pelo relógio).
// `offline`: o monitor não conseguiu falar com o Nightscout — problema diferente de
// "o Nightscout não recebe leituras" (sensor/uploader), e o usuário resolve de outro jeito.
export function evaluate(latest, limits, now = Date.now(), { offline = false } = {}) {
    if (offline) return { kind: 'offline', ageMin: Infinity };
    if (!latest) return { kind: 'stale', ageMin: Infinity };
    const ageMin = (now - latest.timeMs) / 60000;
    if (ageMin > LIMITS.staleMinutes) return { kind: 'stale', ageMin };
    if (latest.val < limits.low) return { kind: 'hypo', ageMin };
    if (latest.val > limits.high) return { kind: 'hyper', ageMin };
    return { kind: 'normal', ageMin };
}

function fire(result, latest, limits) {
    const now = Date.now();
    const readingMs = latest?.timeMs ?? 0;
    if (result.kind === 'normal') {
        lastAlert = { kind: 'normal', at: 0, readingMs: 0 };
        return;
    }
    if (!shouldAlert(result, readingMs, lastAlert, now)) return;
    lastAlert = { kind: result.kind, at: now, readingMs };
    playSound(result.kind);
    const u = unitLabel();
    if (result.kind === 'hypo') {
        notify(t('monitor.lowTitle'), t('monitor.lowBody', { value: `${fmtBg(latest.val)} ${u}`, limit: fmtBg(limits.low) }));
    } else if (result.kind === 'hyper') {
        notify(t('monitor.highTitle'), t('monitor.highBody', { value: `${fmtBg(latest.val)} ${u}`, limit: fmtBg(limits.high) }));
    } else if (result.kind === 'offline') {
        notify(t('monitor.offlineTitle'), result.reason ? t('monitor.offlineBodyReason', { reason: t(result.reason) }) : t('monitor.offlineBody'));
    } else {
        notify(t('monitor.staleTitle'), isFinite(result.ageMin)
            ? t('monitor.staleBody', { min: Math.round(result.ageMin) }) : t('monitor.staleBodyNow'));
    }
}

const STATUS_TEXT = { normal: K('monitor.on'), hypo: K('monitor.onLow'), hyper: K('monitor.onHigh'), stale: K('monitor.onStale'), offline: K('monitor.onOffline') };
// rótulo do sino com o alarme tocando
const BELL_TEXT = { hypo: K('monitor.bellLow'), hyper: K('monitor.bellHigh'), stale: K('monitor.bellStale'), offline: K('monitor.bellOffline') };
let alarmKind = 'normal';

function schedule(ms) {
    clearTimeout(timer);
    timer = running ? setTimeout(tick, ms) : null;
}

async function tick() {
    if (!running || ticking) return;
    ticking = true;
    try {
        schedule(await check());
    } catch (err) {
        // Um erro inesperado não pode desligar os alarmes em silêncio: tenta de novo em 1 min
        console.error('Monitor: falha na conferência', err);
        schedule(60 * 1000);
    } finally {
        ticking = false;
    }
}

// Uma conferência; devolve daqui a quanto fazer a próxima
async function check() {
    let readings = [];
    let latest = null;
    let offline = false;
    let reason = '';
    if (!state.client) {
        offline = true;
        reason = K('monitor.reasonDisconnected');
    } else {
        try {
            // fresh: sem cache — o alerta precisa da leitura mais recente
            readings = normalizeEntries(await state.client.getJson('/api/v1/entries/sgv.json?count=4', { fresh: true }));
            latest = readings[readings.length - 1] || null;
        } catch (err) {
            console.warn('Monitor: falha ao consultar o Nightscout:', err);
            offline = true;
            // a chave do motivo; traduzida ao avisar
            reason = err?.status === 401 || err?.status === 403 ? K('monitor.reasonDenied') : K('monitor.reasonUnreachable');
        }
    }
    if (!running) return null; // desligados enquanto a consulta acontecia
    const limits = alertLimits();
    const result = { ...evaluate(latest, limits, Date.now(), { offline }), reason };
    alarmKind = result.kind;
    const wait = offline || result.kind === 'stale' ? nextCheckIn(null) : nextCheckIn(latest.timeMs, readingGap(readings));
    setText('monitor-state-text', t('monitor.stateWithNext', { state: t(STATUS_TEXT[result.kind]), time: state.clock.timeLabel(Date.now() + wait) }));
    renderBell();
    fire(result, latest, limits);
    return wait;
}

// ---------- Interface ----------

// Sino do cabeçalho: apagado (desligados), aceso (ligados), cortado (sem som), vermelho (alarme agora)
function renderBell() {
    const btn = $('alarm-toggle');
    if (!btn) return;
    const on = running || wanted();
    const muted = $('monitor-mute')?.checked === true;
    const alerting = on && alarmKind !== 'normal';
    btn.classList.toggle('alarm--on', on);
    btn.classList.toggle('alarm--muted', muted);
    btn.classList.toggle('alarm--alert', alerting);
    let label = t('monitor.bellOff');
    if (alerting) label = t(BELL_TEXT[alarmKind]);
    else if (on) label = muted ? t('monitor.bellMuted') : t('monitor.bellOn');
    btn.setAttribute('aria-label', label);
    btn.title = label;
}

// O interruptor, o texto e o sino sempre juntos, a partir do estado salvo
function setMonitorUi(active, text = active ? t('monitor.on') : t('monitor.off')) {
    const toggle = $('monitor-on');
    if (toggle) toggle.checked = active;
    setText('monitor-state-text', text);
    setClass('monitor-state', active ? 'switch__label on' : 'switch__label');
    show('monitor-limits', active);
    alarmKind = 'normal';
    renderBell();
}

const wanted = () => local.get('glc.monitor.on') === 'true';

// `resumed`: religados ao recarregar a página, sem gesto do usuário. O navegador só libera o som
// depois do primeiro toque na página; a permissão de notificação já foi pedida quando foram ligados.
async function start({ resumed = false } = {}) {
    if (running) return;
    running = true;
    setMonitorUi(true);
    audio();
    if (!resumed) await requestNotificationPermission();
    show('alarm-sound-hint', resumed && audioCtx?.state !== 'running');
    tick();
    keepScreenOn();
    if (!resumed) {
        const { low, high } = alertLimits();
        notify(t('monitor.bellOn'), t('monitor.onBody', { low: fmtBg(low), high: fmtBg(high), unit: unitLabel() }));
        playSound('test');
    }
}

// Alarmes ligados? (depois de recarregar a página, o som só volta com um toque na tela)
export const monitorRunning = () => running;

// Ao conectar: se estavam ligados (antes de recarregar a página ou de trocar de Nightscout), voltam
export function resumeMonitor() {
    if (wanted()) start({ resumed: true });
}

// Ao desconectar: desliga e esquece (o próximo Nightscout começa com os alarmes desligados)
export function stopMonitor() {
    local.set('glc.monitor.on', false);
    stop();
}

function stop() {
    running = false;
    clearTimeout(timer);
    timer = null;
    lastAlert = { kind: 'normal', at: 0, readingMs: 0 };
    show('alarm-sound-hint', false);
    setMonitorUi(false);
    letScreenSleep();
}

// Quando os alarmes tocam, e de onde vêm os limites
function renderAlarmLimits() {
    const { low, high } = alertLimits();
    const own = $('monitor-own-limits')?.checked;
    const values = { low: fmtBg(low), high: fmtBg(high), unit: unitLabel() };
    setText('alarm-limits', own ? t('monitor.limitsOwn', values) : t('monitor.limitsNightscout', values));
}

// Campos de limite exibidos na unidade atual, armazenados em mg/dL
function renderLimitInputs() {
    const low = $('monitor-low');
    const high = $('monitor-high');
    if (!low || !high) return;
    // vírgula decimal (mmol/L), como no resto do app; fromDisplay lê vírgula ou ponto
    low.value = String(toDisplay(Number(local.get('glc.monitor.low', 70)))).replace('.', ',');
    high.value = String(toDisplay(Number(local.get('glc.monitor.high', 180)))).replace('.', ',');
    low.min = toDisplay(40); low.max = toDisplay(150);
    high.min = toDisplay(120); high.max = toDisplay(350);
}

export function initMonitor() {
    // O aviso da tela bloqueada só faz sentido no celular e no tablet
    show('alarm-locked-hint', isHandheld({ uaData: navigator.userAgentData, ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints }));
    const toggle = $('monitor-on');
    const chkLocal = $('monitor-own-limits');
    const low = $('monitor-low');
    const high = $('monitor-high');
    const mute = $('monitor-mute');

    toggle?.addEventListener('change', () => {
        local.set('glc.monitor.on', toggle.checked);
        if (toggle.checked) start();
        else stop();
    });
    // O navegador pode restaurar o interruptor ao recarregar: vale o estado salvo. Ligados, esperam a
    // conexão (resumeMonitor) para não acusar "sem conexão" enquanto ela acontece.
    setMonitorUi(wanted(), wanted() ? t('monitor.onWaiting') : t('monitor.off'));
    // Som liberado no primeiro toque depois de recarregar
    document.addEventListener('pointerdown', () => {
        if (running) audio();
        show('alarm-sound-hint', false);
    }, { once: true });

    if (chkLocal) {
        chkLocal.checked = local.get('glc.monitor.own-limits') === 'true';
        // Sem limites próprios, os campos somem: valem os da frase acima (faixa-alvo do Nightscout)
        const sync = () => {
            if (low) low.disabled = !chkLocal.checked;
            if (high) high.disabled = !chkLocal.checked;
            low?.closest('.cols')?.classList.toggle('hidden', !chkLocal.checked);
        };
        sync();
        chkLocal.addEventListener('change', () => {
            local.set('glc.monitor.own-limits', chkLocal.checked);
            sync();
            renderAlarmLimits();
        });
    }
    // Só grava um par que vale (baixa abaixo da alta); senão explica e volta ao valor salvo
    const saveLimit = (input, key) => input?.addEventListener('change', () => {
        const mgdl = fromDisplay(input.value);
        const next = { ...ownLimits(), [key === 'glc.monitor.low' ? 'low' : 'high']: mgdl };
        const problem = limitsProblem(next.low, next.high, fmtLimit);
        if (!problem) local.set(key, mgdl);
        setText('monitor-limits-error', problem || '');
        show('monitor-limits-error', Boolean(problem));
        renderLimitInputs();
        renderAlarmLimits();
    });
    saveLimit(low, 'glc.monitor.low');
    saveLimit(high, 'glc.monitor.high');
    renderLimitInputs();
    renderAlarmLimits();
    onRedraw(renderLimitInputs);
    onRedraw(renderAlarmLimits);

    if (mute) {
        mute.checked = local.get('glc.monitor.mute') === 'true';
        mute.addEventListener('change', () => {
            local.set('glc.monitor.mute', mute.checked);
            renderBell();
        });
    }
    initMenu('alarm-menu', 'alarm-toggle', 'alarm-panel');
    renderBell();

    $('monitor-test')?.addEventListener('click', async () => {
        playSound('test');
        const permission = await requestNotificationPermission();
        if (permission === 'granted') {
            notify(t('monitor.testTitle'), t('monitor.testBody'));
        } else {
            alert(t('monitor.blocked'));
        }
    });

    // O navegador libera o Wake Lock ao ocultar a aba: pede de novo ao voltar
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && running) {
            keepScreenOn();
            tick();
        }
    });
}
