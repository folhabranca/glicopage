// Rodapé: o número da versão (arquivo VERSION) e quando ela foi montada (build.sh grava os dois em <meta>; a data em UTC),
// no fuso do navegador e no formato de data do idioma, a licença, com o texto dela (build.sh copia o LICENSE para
// LICENSE.txt), e o link do código-fonte (SOURCE_URL, em config.js). Rodando direto de app/, sem build, o rodapé não mostra nada.
import { $, h, show } from '../dom.js';
import { t } from '../i18n.js';
import { localClock } from '../clock.js';
import { SOURCE_URL } from '../config.js';

// "Versão 0.001 · 28/11/2026 07:27"; sem o número (build antigo), só a data
export function buildLabel(iso, version = '') {
    const at = Date.parse(iso || '');
    if (!isFinite(at)) return '';
    const date = localClock.dateTimeLabel(at);
    return version ? t('build.versionNumber', { version, date }) : t('build.version', { date });
}

export function initBuildInfo() {
    const iso = document.querySelector('meta[name="glicopage-build"]')?.content;
    const version = document.querySelector('meta[name="glicopage-version"]')?.content || '';
    const label = buildLabel(iso, version);
    if (!label) return;
    $('build-info')?.replaceChildren(label, ' · ',
        h('a', { href: 'LICENSE.txt', target: '_blank', rel: 'noopener', title: t('build.licenseTitle') }, t('build.license')), ' · ',
        h('a', { href: SOURCE_URL, target: '_blank', rel: 'noopener noreferrer' }, t('build.source')));
    $('build-info')?.setAttribute('title', t('build.title', { iso }));
    show('build-info', true);
}
