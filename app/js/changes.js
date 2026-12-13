// Aviso de que os dados do Nightscout mudaram: uma gravação ou exclusão feita pelo app (Careportal,
// local da aplicação, troca de sensor) atualiza na hora o Tempo real, o Diário e o Relatório, sem
// esperar a próxima conferência. As outras abas deste aparelho conectadas ao MESMO Nightscout (o
// painel, outra janela) recebem o aviso pelo BroadcastChannel e buscam de novo também; aparelhos
// diferentes continuam vendo a mudança na conferência deles (de 30 s a 1 min, alarm.js).
import { state } from './state.js';

const TYPE = 'glicopage:data-changed';

// `getClient`: o cliente conectado agora (ou null); `channel`: um BroadcastChannel (ou null)
export function createChangeHub({ getClient, channel = null }) {
    const listeners = new Set();
    function emit(remote) {
        for (const fn of listeners) {
            try {
                fn({ remote });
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
        emit(true);
    });
    return {
        on: fn => listeners.add(fn),
        // Esta aba gravou: avisa as páginas daqui e as outras abas
        changed() {
            const client = getClient();
            if (!client) return;
            emit(false);
            try {
                channel?.postMessage({ type: TYPE, ns: client.baseUrl });
            } catch (err) {
                console.warn('[GlicoPage] sem aviso para as outras abas:', err);
            }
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
