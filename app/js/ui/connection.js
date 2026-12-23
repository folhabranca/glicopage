// Conexão com o Nightscout: formulário, credenciais lembradas, links de importação.
import { createClient, normalizeBaseUrl, tokenFromUrl } from '../api.js';
import { clockFromProfiles, localClock } from '../clock.js';
import { $, setText, show, local, session } from '../dom.js';
import { state, resetSession } from '../state.js';
import { stopMonitor, resumeMonitor } from './monitor.js';
import { loadProfileFor, forgetProfile } from './profile.js';
import { forgetInsulinCurve } from './insulinCurve.js';
import { applyUnits, selectTab, currentTab } from './settings.js';
import { runDiagnosis, paintSnapshot } from './status.js';
import { setConnStatus } from './connStatus.js';
import { initMenu, closeMenus } from './menu.js';
import { showNotice, hideNotice } from './notice.js';
import { t } from '../i18n.js';
import { dataChanged } from '../changes.js';
import { forgetHistory, loadScreen } from '../historyStore.js';
import { usableScreen, R } from '../screenSnapshot.js';

// Conectado, o painel mostra o status do servidor e o formulário fica recolhido em "Trocar de Nightscout"
function setHeaderStatus(status) {
    setConnStatus(status);
    if (status === 'connecting') return;
    const connected = status === 'connected';
    show('conn-status', connected);
    const form = $('conn-form');
    if (form) {
        form.open = !connected;
        form.classList.toggle('conn-form--collapsible', connected);
    }
    if (!connected) document.body.classList.remove('conn-remembered', 'report-drawn');
}

function updateNightscoutLinks(url) {
    if ($('report-ns-link')) $('report-ns-link').href = url || '#';
    show('report-ns-link-wrap', Boolean(url));
    // No painel de status, o endereço é o link
    if ($('live-ns-link')) $('live-ns-link').href = url || '#';
    setText('conn-host', url ? new URL(url).host : '--');
}

function rememberCredentials(client, credential) {
    if (!$('conn-remember')?.checked) {
        forgetCredentials();
        return;
    }
    local.set('glc.url', client.baseUrl); // endereço salvo = conexão lembrada
    // Token de acesso (só leitura ou com papel careportal/admin): fica salvo. É revogável em Admin
    // Tools e vai só no header, trocado por um JWT. O API secret (a senha de administrador, que vai
    // na URL das requisições): só até fechar o navegador (sessionStorage).
    if (credential && client.authMode === 'token') {
        local.set('glc.token', credential);
        session.remove('glc.secret');
    } else {
        local.remove('glc.token');
        session.set('glc.secret', credential);
    }
}

function forgetCredentials() {
    // sem conexão lembrada, as leituras guardadas para o Tempo real (historyStore.js) saem junto
    forgetHistory();
    local.remove('glc.url');
    local.remove('glc.token');
    session.remove('glc.secret');
}

let maskCredential = () => {};

// Sai do Nightscout atual e apaga URL e credencial deste navegador (ex.: computador compartilhado)
export function disconnect() {
    forgetProfile(state.client?.baseUrl || local.get('glc.url'));
    forgetInsulinCurve(state.client?.baseUrl || local.get('glc.url'));
    stopMonitor();
    resetSession();
    state.client = null;
    state.connected = false;
    forgetCredentials();
    $('conn-url').value = '';
    $('conn-credential').value = '';
    maskCredential();
    $('conn-remember').checked = false;
    updateNightscoutLinks('');
    setHeaderStatus('disconnected');
    show('conn-forget', false);
    selectTab(currentTab());
    updateSecurityHint();
    showNotice(t('connection.forgotten'), 'info');
}

function updateSecurityHint() {
    const hint = $('conn-credential-hint');
    if (!hint) return;
    const insecure = state.client?.secretInUrl;
    hint.textContent = insecure
        ? t('connection.secretWarning')
        // o mesmo texto que o HTML traz de início
        : t('ui.conn-credential-hint');
    hint.className = insecure ? 'hint tone-warn' : 'hint';
}

// Fuso do paciente, do perfil ativo (sem perfil/fuso: o do navegador)
async function loadPatientClock(client) {
    try {
        return clockFromProfiles(await client.getJson('/api/v1/profile.json'));
    } catch {
        return localClock;
    }
}

// A foto da última tela do Tempo real (screenSnapshot.js), com o fuso, a unidade, as metas e as
// escolhas de IOB/COB desse Nightscout; false se não há foto que sirva
async function showSavedScreen(baseUrl) {
    if (local.get('glc.url') !== baseUrl) return false;
    const snap = await loadScreen(baseUrl);
    if (!usableScreen(snap, Date.now()) || state.client) return false;
    state.previewUrl = baseUrl;
    state.clock = clockFromProfiles(snap.results[R.profile].ok ? snap.results[R.profile].value : null);
    state.serverSettings = snap.results[R.status].value?.settings || {};
    loadProfileFor(baseUrl);
    applyUnits();
    return paintSnapshot(snap.results);
}

// Conecta, valida com /status.json e carrega a aba aberta.
// Qualquer (re)conexão começa do zero: nada do servidor anterior permanece na tela.
// Uma de cada vez: Enter num campo durante a conexão (o botão fica desativado, o Enter não) espera
// a que está em andamento, em vez de começar outra que terminaria por cima dela.
let connecting = null;
export function connect(options) {
    connecting ??= doConnect(options).finally(() => { connecting = null; });
    return connecting;
}

async function doConnect({ silent = false } = {}) {
    const typed = $('conn-url').value.trim();
    // Link do Nightscout colado com ?token=: o token vai para o campo dele
    const fromLink = tokenFromUrl(typed);
    if (fromLink && !$('conn-credential').value.trim()) $('conn-credential').value = fromLink;
    const credential = $('conn-credential').value.trim();
    // O campo mostra o endereço que vai ser usado (https:// acrescentado, página do Nightscout tirada)
    let url = typed;
    try {
        url = normalizeBaseUrl(typed);
        $('conn-url').value = url;
    } catch { /* createClient dá a mensagem */ }
    const btn = $('conn-submit');
    hideNotice();
    state.client = null;
    state.connected = false;
    resetSession();
    // conectar pelo formulário começa do zero; a reconexão da conexão salva reaproveita o histórico guardado
    if (!silent) await forgetHistory();
    setHeaderStatus('connecting');
    if (btn) btn.disabled = true;
    let painted = false;
    try {
        // reconexão da conexão salva: ela já funcionou, então uma falha de rede não é CORS
        // gravou pelo app (Careportal): todas as páginas e as outras abas buscam de novo na hora
        const client = createClient({ baseUrl: url, credential, reachedBefore: silent, onWrite: ({ path } = {}) => {
            // leituras excluídas (limpeza): o histórico guardado ficou velho
            const entries = /\/entries/.test(path || '');
            if (entries) forgetHistory();
            dataChanged({ entries });
        } });
        const statusP = client.getJson('/api/v1/status.json');
        statusP.catch(() => {}); // a falha é tratada no await abaixo
        // conexão lembrada: a foto da última tela aparece enquanto o Nightscout responde
        if (silent) painted = await showSavedScreen(client.baseUrl);
        const status = await statusP;
        const clock = await loadPatientClock(client);
        state.client = client;
        state.serverSettings = status.settings || {};
        state.clock = clock;
        state.connected = true;
        loadProfileFor(client.baseUrl);
        rememberCredentials(client, credential);
        show('conn-forget', true);
        updateNightscoutLinks(client.baseUrl);
        updateSecurityHint();
        applyUnits();
        setHeaderStatus('connected');
        closeMenus();
        // O status do servidor fica no cabeçalho: roda em qualquer aba (no Tempo real, a própria aba o roda)
        const tab = currentTab();
        await Promise.all([selectTab(tab), tab === 'status' ? null : runDiagnosis()]);
        resumeMonitor();
        return true;
    } catch (err) {
        console.error(err);
        state.client = null;
        state.connected = false;
        // a foto guardada não fica na tela como se estivesse atualizando
        if (painted) resetSession();
        setHeaderStatus('disconnected');
        selectTab(currentTab());
        showNotice(silent ? t('connection.reconnectFailed', { reason: err.message })
            : url && url !== typed ? t('connection.failedAt', { url, reason: err.message }) : t('connection.failed', { reason: err.message }), 'error');
        return false;
    } finally {
        if (btn) btn.disabled = false;
    }
}

// Link que já conecta: #ns=<endereço>&token=<token> (ou &secret=). Tudo no fragmento, que o
// navegador não manda ao servidor; depois de lido, sai do endereço.
function importFromAddress() {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const url = hash.get('ns');
    const credential = hash.get('token') || hash.get('secret');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return { url, credential };
}

// Campo do token: aparece enquanto se digita ou cola e por mais 5 s depois da última tecla, para
// conferir o que entrou; então volta a ficar escondido. Preenchido pelo app (salvo ou de link), já entra escondido.
export const REVEAL_MS = 5000;
export function revealWhileTyping(input, ms = REVEAL_MS) {
    let timer = null;
    const mask = () => { clearTimeout(timer); timer = null; input.type = 'password'; };
    input.addEventListener('input', () => {
        if (!input.value) return mask();
        input.type = 'text';
        clearTimeout(timer);
        timer = setTimeout(mask, ms);
    });
    return mask;
}

// Retorna uma promessa que termina quando a reconexão automática (se houver) acaba
export function initConnection() {
    const urlField = $('conn-url');
    const credentialField = $('conn-credential');
    const remember = $('conn-remember');
    if (credentialField) maskCredential = revealWhileTyping(credentialField);

    initMenu('conn-menu', 'conn-toggle', 'conn-panel', () => { if (state.connected) runDiagnosis(); });
    $('conn-submit')?.addEventListener('click', () => connect());
    $('conn-forget')?.addEventListener('click', disconnect);
    // "Conectar" do card de boas-vindas: abre o painel do cabeçalho (sem deixar o clique fechá-lo)
    $('welcome-connect')?.addEventListener('click', event => {
        event.stopPropagation();
        if ($('conn-toggle')?.getAttribute('aria-expanded') !== 'true') $('conn-toggle')?.click();
        urlField?.focus();
    });
    for (const input of [urlField, credentialField]) {
        input?.addEventListener('keydown', event => { if (event.key === 'Enter') connect(); });
    }

    const imported = importFromAddress();

    if (imported.url) {
        urlField.value = imported.url;
        credentialField.value = imported.credential || '';
        remember.checked = true;
    } else if (local.get('glc.url')) {
        urlField.value = local.get('glc.url', '');
        credentialField.value = local.get('glc.token') || session.get('glc.secret', '');
        remember.checked = true;
    } else {
        setHeaderStatus('disconnected');
        updateSecurityHint();
        return Promise.resolve(false);
    }
    updateSecurityHint();
    return urlField.value ? connect({ silent: true }) : Promise.resolve(false);
}
