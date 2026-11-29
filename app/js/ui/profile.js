// Perfil de metas do paciente (profiles.js): seletor, persistência por Nightscout e aplicação.
// O Nightscout não informa idade nem gestação: o perfil é sempre escolhido por quem usa.
import { PROFILES, DEFAULT_PROFILE, getProfile } from '../profiles.js';
import { setRanges } from '../config.js';
import { applyUnitLabels } from '../units.js';
import { $, local } from '../dom.js';
import { state, redrawAll, onReset } from '../state.js';
import { t } from '../i18n.js';

const storageKey = baseUrl => `glc.targets:${baseUrl}`;

export function currentProfile() {
    return getProfile(state.profileId);
}

function applyProfile(id, { persist = true } = {}) {
    state.profileId = PROFILES[id] ? id : DEFAULT_PROFILE;
    const profile = currentProfile();
    setRanges(profile.ranges);
    const select = $('targets-profile');
    if (select) select.value = state.profileId;
    const source = $('targets-source');
    if (source) source.textContent = t('profile.sourceLine', { source: profile.source, notes: profile.notes.join(' ') });
    if (persist && state.client) local.set(storageKey(state.client.baseUrl), state.profileId);
    applyUnitLabels();
    redrawAll();
}

// Perfil salvo para este Nightscout (padrão: adulto)
export function loadProfileFor(baseUrl) {
    applyProfile(local.get(storageKey(baseUrl), DEFAULT_PROFILE), { persist: false });
}

export function forgetProfile(baseUrl) {
    if (baseUrl) local.remove(storageKey(baseUrl));
}

export function initProfile() {
    $('targets-profile')?.addEventListener('change', event => applyProfile(event.target.value));
    applyProfile(DEFAULT_PROFILE, { persist: false });
}

// Ao trocar de servidor ou desconectar, volta ao padrão até o perfil do novo servidor ser carregado
onReset(() => {
    state.profileId = DEFAULT_PROFILE;
    setRanges(getProfile(DEFAULT_PROFILE).ranges);
    const select = $('targets-profile');
    if (select) select.value = DEFAULT_PROFILE;
});
