import assert from 'node:assert/strict';
import { createChangeHub } from '../app/js/changes.js';

// Canal falso (o BroadcastChannel do navegador): guarda o que foi enviado e entrega mensagens de fora
function fakeChannel() {
    const sent = [];
    let onMessage = null;
    return {
        sent,
        postMessage: data => sent.push(data),
        addEventListener: (type, fn) => { if (type === 'message') onMessage = fn; },
        deliver: data => onMessage?.({ data })
    };
}

Deno.test('gravação nesta aba: avisa as páginas daqui e as outras abas do mesmo Nightscout', () => {
    const channel = fakeChannel();
    const client = { baseUrl: 'https://ns.example.com' };
    const hub = createChangeHub({ getClient: () => client, channel });
    const seen = [];
    hub.on(e => seen.push(e));
    hub.changed();
    assert.deepEqual(seen, [{ remote: false, entries: false }]);
    assert.deepEqual(channel.sent, [{ type: 'glicopage:data-changed', ns: 'https://ns.example.com', entries: false }]);
    hub.changed({ entries: true });
    assert.deepEqual(seen[1], { remote: false, entries: true });
    assert.equal(channel.sent[1].entries, true);
});

Deno.test('limpeza: só avisa as abas, com as leituras mudadas; a aba que recebe repassa `entries`', () => {
    const channel = fakeChannel();
    const page = createChangeHub({ getClient: () => null, channel });
    const seen = [];
    page.on(e => seen.push(e));
    page.announce('https://ns.example.com', { entries: true });
    assert.deepEqual(seen, []); // a página de limpeza não tem as páginas do app
    assert.deepEqual(channel.sent, [{ type: 'glicopage:data-changed', ns: 'https://ns.example.com', entries: true }]);
    const other = fakeChannel();
    const app = createChangeHub({ getClient: () => ({ baseUrl: 'https://ns.example.com' }), channel: other });
    app.on(e => seen.push(e));
    other.deliver(channel.sent[0]);
    other.deliver({ type: 'glicopage:data-changed', ns: 'https://ns.example.com' }); // aviso de versão anterior
    assert.deepEqual(seen, [{ remote: true, entries: true }, { remote: true, entries: false }]);
});

Deno.test('gravação noutra aba: só do mesmo Nightscout; esquece as respostas guardadas antes de avisar', () => {
    const channel = fakeChannel();
    const order = [];
    const client = { baseUrl: 'https://ns.example.com', forget: () => order.push('forget') };
    const hub = createChangeHub({ getClient: () => client, channel });
    hub.on(e => order.push(e.remote ? 'remote' : 'local'));
    channel.deliver({ type: 'glicopage:data-changed', ns: 'https://outro.example.com' });
    channel.deliver({ type: 'outra-coisa', ns: 'https://ns.example.com' });
    assert.deepEqual(order, []);
    channel.deliver({ type: 'glicopage:data-changed', ns: 'https://ns.example.com' });
    assert.deepEqual(order, ['forget', 'remote']);
    assert.equal(channel.sent.length, 0); // não repete o aviso para as outras abas
});

Deno.test('sem conexão ou sem BroadcastChannel: não falha', () => {
    const hub = createChangeHub({ getClient: () => null, channel: null });
    let called = 0;
    hub.on(() => called++);
    hub.changed();
    assert.equal(called, 0);
    const alone = createChangeHub({ getClient: () => ({ baseUrl: 'https://ns.example.com' }), channel: null });
    alone.on(() => called++);
    alone.changed();
    assert.equal(called, 1);
});

Deno.test('uma página com erro não impede as outras de atualizar', () => {
    const hub = createChangeHub({ getClient: () => ({ baseUrl: 'https://ns.example.com' }), channel: null });
    let after = false;
    const log = console.error;
    console.error = () => {};
    try {
        hub.on(() => { throw new Error('falhou'); });
        hub.on(() => { after = true; });
        hub.changed();
    } finally {
        console.error = log;
    }
    assert.equal(after, true);
});
