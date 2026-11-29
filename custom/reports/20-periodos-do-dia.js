/*
 * Controle glicêmico por período do dia (madrugada, manhã, tarde, noite).
 */
GlicoPage.register({
    id: 'periodos-do-dia',
    title: () => GlicoPage.t('custom.periods.title'),
    subtitle: () => GlicoPage.t('custom.periods.subtitle'),
    // logo depois de "Tempo nas faixas, dia a dia"
    after: 'daily',

    render(el, { glucose, ranges, profile, colors, theme, stats, units, util, chart, t }) {
        const periods = [
            { name: t('custom.periods.night'), from: 0, to: 6 },
            { name: t('custom.periods.morning'), from: 6, to: 12 },
            { name: t('custom.periods.afternoon'), from: 12, to: 18 },
            { name: t('custom.periods.evening'), from: 18, to: 24 }
        ].map(p => ({ ...p, values: [] }));

        glucose.forEach(g => {
            periods.find(p => g.hour >= p.from && g.hour < p.to).values.push(g.val);
        });
        periods.forEach(p => Object.assign(p, stats.summarize(p.values)));

        el.innerHTML = '<div class="custom-chart"><canvas></canvas></div>';
        const keys = ['veryLow', 'low', 'target', 'high', 'veryHigh'];
        chart(el.querySelector('canvas'), {
            type: 'bar',
            data: {
                labels: periods.map(p => t('custom.periods.label', { name: p.name, from: String(p.from).padStart(2, '0'), to: String(p.to).padStart(2, '0') })),
                datasets: keys.map(key => ({
                    label: units.rangeLabel(key),
                    data: periods.map(p => (p.count ? p.pct[key] : 0)),
                    backgroundColor: colors[key],
                    borderRadius: 2
                }))
            },
            options: {
                indexAxis: 'y',
                responsive: true, maintainAspectRatio: false, animation: false,
                plugins: {
                    legend: { position: 'bottom', labels: { color: theme.label, boxWidth: 12 } },
                    tooltip: { callbacks: { label: c => ` ${t('report.pctTip', { name: c.dataset.label, pct: util.fmt(c.raw, 1) })}` } }
                },
                scales: {
                    x: { stacked: true, max: 100, grid: { color: theme.grid }, ticks: { color: theme.label, callback: v => `${v}%` } },
                    y: { stacked: true, grid: { display: false }, ticks: { color: theme.label } }
                }
            }
        });

        // Cores conforme a meta do perfil (sem meta: sem cor)
        const judge = (target, v) => (!target ? null : target.op.includes('>') || target.op.includes('≥') ? (target.op === '>' ? v > target.value : v >= target.value) : (target.op === '<' ? v < target.value : v <= target.value));
        const tone = (target, v) => ({ true: 'custom-good', false: 'custom-warn' })[judge(target, v)] || '';
        el.insertAdjacentHTML('beforeend', `<div class="custom-section-title">${util.safeHtml(t('custom.periods.summary'))}</div>` + util.table(
            [
                { label: t('custom.periods.period') }, { label: t('dist.readings'), align: 'right' }, { label: t('dist.meanUnit', { unit: units.unitLabel() }), align: 'right' },
                { label: t('custom.periods.sd'), align: 'right' }, { label: 'CV', align: 'right' }, { label: t('stats.inRange'), align: 'right' },
                { label: `< ${units.fmtBg(ranges.low)}`, align: 'right' }, { label: `> ${units.fmtBg(ranges.high)}`, align: 'right' }
            ],
            periods.map(p => (p.count ? [
                `<strong>${util.safeHtml(p.name)}</strong>`,
                util.fmt(p.count),
                units.fmtBg(p.mean),
                units.fmtBg(p.sd),
                `<span class="${tone(profile.targets.cv, p.cv)}">${util.fmt(p.cv, 1)}%</span>`,
                `<span class="${tone(profile.targets.target, p.pct.target)}">${util.fmt(p.pct.target, 1)}%</span>`,
                `${util.fmt(p.pct.low + p.pct.veryLow, 1)}%`,
                `${util.fmt(p.pct.high + p.pct.veryHigh, 1)}%`
            ] : [`<strong>${util.safeHtml(p.name)}</strong>`, '0', '—', '—', '—', '—', '—', '—']))
        ));
    }
});
