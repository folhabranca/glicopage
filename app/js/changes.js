// Aviso de que os dados do Nightscout mudaram: uma gravação ou exclusão feita pelo app (Careportal,
// local da aplicação, troca de sensor) atualiza na hora o Tempo real, o Diário e o Relatório, sem
// esperar a próxima conferência. As outras abas deste aparelho conectadas ao MESMO Nightscout (o
// painel, outra janela) recebem o aviso pelo BroadcastChannel e buscam de novo também; aparelhos
// diferentes continuam vendo a mudança na conferência deles (de 30 s a 1 min, alarm.js).
// `entries`: mudaram as leituras do sensor (as estimativas do Tempo real refazem o histórico de 30 dias).
// A página de limpeza não tem conexão no estado do app: ela só avisa as abas (announceChange).
import { state } from './state.js';

const TYPE = 'glicopage:data-changed';

// `getClient`: o cliente conectado agora (ou null); `channel`: um BroadcastChannel (ou null)
export function createChangeHub({ getClient, channel = null }) {
    const listeners = new Set();
    function emit(remote, entries) {
        for (const fn of listeners) {
            try {
                fn({ remote, entries });
            } catch (err) {
                console.error('[GlicoPage] falha ao atualizar depois da gravação:', err);
            }
        }
    }
    // Uma aba recebe o aviso de outra: as respostas que ela guardou ficaram velhas
    channel?.addEventListener('message', event => {
        const client = getClient();
        if (event.data?.type !== TYPE || !client || event.data.ns !== client.baseUrl) return;
        client.forget?.();
        emit(true, !!event.data.entries);
    });
    function post(ns, entries) {
        try {
            channel?.postMessage({ type: TYPE, ns, entries });
        } catch (err) {
            console.warn('[GlicoPage] sem aviso para as outras abas:', err);
        }
    }
    return {
        on: fn => listeners.add(fn),
        // Esta aba gravou: avisa as páginas daqui e as outras abas
        changed({ entries = false } = {}) {
            const client = getClient();
            if (!client) return;
            emit(false, entries);
            post(client.baseUrl, entries);
        },
        // Outra página (limpeza) gravou no Nightscout `ns`: só avisa as abas
        announce(ns, { entries = false } = {}) {
            post(ns, entries);
        }
    };
}

function browserChannel() {
    if (typeof document === 'undefined' || typeof BroadcastChannel !== 'function') return null;
    try {
        return new BroadcastChannel('glicopage');
    } catch {
        return null;
    }
}

const hub = createChangeHub({ getClient: () => state.client, channel: browserChannel() });
export const onDataChanged = hub.on;
export const dataChanged = hub.changed;
export const announceChange = hub.announce;
