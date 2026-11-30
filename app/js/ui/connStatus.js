// Luz e texto do botão de conexão. Conectado, a luz mostra a saúde do Nightscout (status.js):
// verde sem avisos, amarela com aviso, vermelha com problema.
import { $, h, setText } from '../dom.js';
import { t, K } from '../i18n.js';

const LED = { connected: 'led on', connecting: 'led wait', disconnected: 'led', warn: 'led warn', bad: 'led bad' };
const LABEL = { connected: K('conn.connected'), connecting: K('conn.connecting'), disconnected: K('conn.disconnected') };

export function setConnStatus(kind) {
    const led = $('conn-led');
    if (led) led.className = LED[kind];
    if (LABEL[kind]) setText('conn-label', t(LABEL[kind]));
}

// Resultado do diagnóstico: problemas ganham dos avisos. Vale para o botão (a contagem some no
// celular; só a cor fica) e para a manchete do painel. `down`: o Nightscout não respondeu (sem
// internet ou fora do ar): o botão diz "Sem comunicação", e não "Conectado", com a luz vermelha.
export function setConnHealth({ bad, warn, down = false }) {
    if (down) {
        const led = $('conn-led');
        if (led) led.className = LED.bad;
        setText('conn-label', t('conn.lost'));
        const health = $('health-led');
        if (health) health.className = LED.bad;
        setText('health-text', t('conn.lostDetail'));
        return;
    }
    let kind = 'connected';
    let detail = '';
    if (bad) {
        kind = 'bad';
        detail = t('conn.problems', { count: bad });
    } else if (warn) {
        kind = 'warn';
        detail = t('conn.warnings', { count: warn });
    }
    setConnStatus('connected');
    if (detail) {
        $('conn-led').className = LED[kind];
        $('conn-label')?.replaceChildren(t('conn.connected'), h('span', { className: 'conn-label__detail' }, ` · ${detail}`));
    }
    const led = $('health-led');
    if (led) led.className = kind === 'connected' ? LED.connected : LED[kind];
    setText('health-text', detail || t('conn.allGood'));
}
