// Tempo real: baterias dos aparelhos, estado do loop e tempo de uso de sensor, cânula e bateria da
// bomba. Cada problema vira uma nota do status do servidor (painel do cabeçalho).
import { $, h, setText, setClass, show } from '../dom.js';
import { state } from '../state.js';
import { describeLoopReason } from '../loopReason.js';
import { ago } from '../today.js';
import { deviceAges, ageText } from '../ages.js';
import { dec } from '../units.js';
import { appLabel, isGlucyName } from '../treatment.js';
import { t } from '../i18n.js';

// Um problema do servidor numa frase: tom (warn, bad) e texto. Sem problemas, a manchete diz
// "Tudo certo". Só texto (dados do servidor não são confiáveis).
export const note = (tone, text) => ({ tone, text });

export const batteryRow = (text, ...value) => h('div', { className: 'kv__row' }, h('span', { className: 'kv__key' }, text), ...value);

export function renderDevices(data, lines) {
    const list = $('batteries');
    const latest = new Map();
    for (const item of data || []) {
        const battery = item.uploader?.battery ?? item.pump?.battery?.percent;
        if (battery === undefined) continue;
        const name = appLabel(item.device) || t('devices.unnamed');
        if (!latest.has(name)) latest.set(name, { item, battery: parseInt(battery, 10), isPump: item.uploader?.battery === undefined });
    }

    if (!latest.size) {
        list?.replaceChildren(batteryRow(t('devices.noneSent')));
        lines.push(note('warn', t('devices.noBattery')));
        return;
    }

    const rows = [];
    for (const [name, { item, battery, isPump }] of latest) {
        let tone = 'tone-ok';
        if (battery < 15) tone = 'tone-bad';
        else if (battery < 35) tone = 'tone-warn';
        // O Glucy assina com o nome do app, e não do aparelho: a frase diz que a bateria é a do celular
        if (battery < 25) lines.push(note('warn', isGlucyName(name) ? t('devices.lowBatteryApp', { name, pct: battery }) : t('devices.lowBattery', { name, pct: battery })));
        const sent = Date.parse(item.created_at) || Number(item.mills) || Date.now();
        rows.push(batteryRow(isPump ? t('devices.pumpName', { name }) : t('devices.phoneName', { name }),
            h('span', { className: `kv__val ${tone}`, title: state.clock.dateTimeLabel(sent) }, t('devices.batteryValue', { pct: battery, ago: ago(sent) }))));
    }
    list?.replaceChildren(...rows);
}

export function renderLoop(deviceStatus) {
    const item = (deviceStatus || []).find(d => d.loop || d.openaps?.suggested || d.openaps?.enacted);
    const info = item && (item.loop || item.openaps.enacted || item.openaps.suggested);
    // Sem loop, as linhas dele somem
    show('loop-row', !!info);
    show('loop-reason-row', !!info);
    if (!info) {
        show('temp-basal-row', false);
        return;
    }
    setText('loop-reason', describeLoopReason(info.reason));
    const rate = parseFloat(info.rate);
    if (isFinite(rate) && info.duration !== undefined) {
        setText('temp-basal', t('devices.tempBasal', { rate: dec(rate, 2), min: info.duration }));
        show('temp-basal-row', true);
    } else {
        show('temp-basal-row', false);
    }
    setText('loop-state', t('devices.loopActive'));
    setClass('loop-state', 'kv__val tone-ok');
}

export function renderAges(props, changes, lines) {
    const ages = deviceAges({ props, changes });
    const title = age => (age.source === 'registro' ? t('devices.ageFromChange') : t('devices.ageFromNightscout'));

    const cannula = ages.cannula;
    show('age-cannula-row', !!cannula);
    if (cannula) {
        setText('age-cannula', ageText(cannula.days));
        // aviso (amarelo), como a linha do diagnóstico e o sensor vencido
        setClass('age-cannula', cannula.days >= 3 ? 'kv__val tone-warn' : 'kv__val tone-ok');
        $('age-cannula').title = title(cannula);
        if (cannula.days >= 3) lines.push(note('warn', t('devices.cannulaOld', { age: ageText(cannula.days) })));
    }

    // Validade depende do modelo (Dexcom: 10 dias; Libre: 14): avisa a partir de 10, sem dizer que acabou
    const sensor = ages.sensor;
    if (sensor) {
        setText('age-sensor', ageText(sensor.days));
        setClass('age-sensor', sensor.days >= 10 ? 'kv__val tone-warn' : 'kv__val tone-ok');
        $('age-sensor').title = title(sensor);
        if (sensor.days >= 10) lines.push(note('warn', t('devices.sensorOld', { age: ageText(sensor.days) })));
    } else {
        setText('age-sensor', t('devices.noSensorChange'));
        setClass('age-sensor', 'kv__val tone-muted');
        $('age-sensor').title = t('devices.registerSensor');
    }

    const battery = ages.battery;
    show('age-pump-battery-row', !!battery);
    if (battery) {
        setText('age-pump-battery', ageText(battery.days));
        setClass('age-pump-battery', 'kv__val');
        $('age-pump-battery').title = title(battery);
    }

    // Loop parado: a última decisão (properties.loop.lastLoop) tem mais de 20 min
    const lastLoopMs = Date.parse(props.loop?.lastLoop ?? '');
    const stoppedMin = Number.isFinite(lastLoopMs) ? Math.round((Date.now() - lastLoopMs) / 60000) : 0;
    show('loop-alert', stoppedMin > 20);
    if (stoppedMin > 20) {
        show('loop-row', true);
        show('loop-reason-row', true);
        loopStopped(stoppedMin, lastLoopMs, lines);
    }
    paintLoopCard();
}

function loopStopped(stoppedMin, lastLoopMs, lines) {
    setText('loop-state', t('devices.loopStopped', { min: stoppedMin }));
    setClass('loop-state', 'kv__val tone-bad');
    setText('loop-reason', t('devices.lastDecision', { time: state.clock.timeLabel(lastLoopMs) }));
    setText('loop-alert', t('devices.loopAlert', { min: stoppedMin, time: state.clock.timeLabel(lastLoopMs) }));
    lines.push(note('bad', t('devices.loopStoppedNote', { min: stoppedMin })));
}

// Card do loop: só aparece com dados de loop ou da bomba (cânula, bateria), com o título do que mostra.
// O sensor fica no card da glicose: todo mundo tem.
const visible = id => !$(id)?.classList.contains('hidden');
export function paintLoopCard() {
    const loop = visible('loop-row');
    const pump = visible('age-cannula-row') || visible('age-pump-battery-row');
    show('loop-card', loop || pump);
    setText('loop-card-title', loop && pump ? t('devices.cardLoopPump') : loop ? t('devices.cardLoop') : t('devices.cardPump'));
}
