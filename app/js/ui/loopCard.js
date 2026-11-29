// Cartão "Uso do loop": só aparece quando os registros do período mostram um loop (loopUsage.js).
import { $, h, setText, show } from '../dom.js';
import { t } from '../i18n.js';
import { dec } from '../units.js';
import { state } from '../state.js';
import { stat, stats } from './blocks.js';
import { duration } from './report.js';

const LOOP_STOP_MIN = 20;

export function renderLoopCard(usage) {
    show('loop-usage', Boolean(usage));
    if (!usage) return;
    const s = usage.status;
    const clock = state.clock;
    const when = ms => `${clock.shortDayLabel(ms)} ${clock.timeLabel(ms)}`;
    const items = [];
    items.push(stat(t('loopUsage.active'),
        s ? `${dec(s.activePct, 1)}%` : '—',
        s ? t('loopUsage.activeHint', { min: LOOP_STOP_MIN }) : t('loopUsage.noStatus')));
    if (s) {
        items.push(stat(t('loopUsage.stops', { min: LOOP_STOP_MIN }),
            String(s.stops),
            s.stops ? t('loopUsage.stopsHint', { total: duration(s.stoppedMin), longest: duration(s.longest.minutes), when: when(s.longest.from) }) : t('loopUsage.noStops')));
    }
    items.push(stat(t('loopUsage.offline'), String(usage.offline.count),
        usage.offline.count ? t('loopUsage.totalHint', { total: duration(usage.offline.minutes) }) : t('loopUsage.offlineNone')));
    items.push(stat(t('loopUsage.suspend'), String(usage.suspend.count),
        usage.suspend.count ? t('loopUsage.totalHint', { total: duration(usage.suspend.minutes) }) : t('loopUsage.suspendNone')));
    items.push(stat(t('loopUsage.tempBasals'), dec(usage.tempBasalsPerDay, 1)));
    items.push(stat(t('loopUsage.smb'), dec(usage.smbPerDay, 1)));
    $('loop-usage-body')?.replaceChildren(stats(...items));
    setText('loop-usage-name', usage.name ? t('report.loop', { name: usage.name }) : t('loopUsage.unnamed'));
    $('loop-usage-body')?.append(h('p', { className: 'hint mt' }, t('loopUsage.note', { min: LOOP_STOP_MIN })));
}
