import assert from 'node:assert/strict';
import { createClient, isAccessToken, normalizeBaseUrl, tokenFromUrl, sha1Hex, permits } from '../app/js/api.js';

// fetch falso que registra as chamadas
function fakeFetch(routes) {
    const calls = [];
    const impl = (url, init = {}) => {
        const headers = new Headers(init.headers || {});
        calls.push({ url, method: init.method || 'GET', headers, cache: init.cache });
        const path = new URL(url).pathname;
        const handler = routes[path];
        if (!handler) return Promise.resolve(new Response('[]', { status: 404 }));
        const out = handler({ url, headers, calls });
        return Promise.resolve(new Response(JSON.stringify(out.__status ? out.body : out), { status: out.__status ?? 200 }));
    };
    return { impl, calls };
}

Deno.test('isAccessToken distingue token de API secret', () => {
    assert.equal(isAccessToken('leitura-1a2b3c4d5e6f7a8b'), true);
    assert.equal(isAccessToken('minha-senha-super-secreta'), false);
    assert.equal(isAccessToken(''), false);
});

Deno.test('normalizeBaseUrl: sempre HTTPS (exceto localhost), aceita o endereço sem protocolo', () => {
    assert.equal(normalizeBaseUrl('https://ns.example.com/'), 'https://ns.example.com');
    assert.equal(normalizeBaseUrl('http://localhost:1337'), 'http://localhost:1337');
    // só o nome do host: https://; este computador: http://
    assert.equal(normalizeBaseUrl('ns.example.com'), 'https://ns.example.com');
    assert.equal(normalizeBaseUrl('  NS.Example.com:8443/  '), 'https://ns.example.com:8443');
    assert.equal(normalizeBaseUrl('localhost:1337'), 'http://localhost:1337');
    assert.equal(normalizeBaseUrl('127.0.0.1:1337'), 'http://127.0.0.1:1337');
    assert.equal(normalizeBaseUrl('[::1]:1337'), 'http://[::1]:1337');
    assert.equal(normalizeBaseUrl('//ns.example.com'), 'https://ns.example.com');
    // http:// de outro computador vira https:// (a página HTTPS não pode chamar http)
    assert.equal(normalizeBaseUrl('http://ns.example.com'), 'https://ns.example.com');
    // copiado da barra do navegador: páginas do Nightscout, query e fragmento saem; subcaminho fica
    assert.equal(normalizeBaseUrl('https://ns.example.com/report?token=leitura-1a2b3c4d5e6f7a8b'), 'https://ns.example.com');
    assert.equal(normalizeBaseUrl('ns.example.com/api/v1/entries.json'), 'https://ns.example.com');
    assert.equal(normalizeBaseUrl('https://ns.example.com/#/admin'), 'https://ns.example.com');
    assert.equal(normalizeBaseUrl('https://casa.example.com/nightscout/'), 'https://casa.example.com/nightscout');
    assert.equal(normalizeBaseUrl('https://casa.example.com/nightscout/clock'), 'https://casa.example.com/nightscout');
    // erros dizem o que falta
    assert.throws(() => normalizeBaseUrl(''), /Falta o endereço/);
    assert.throws(() => normalizeBaseUrl('meu-ns'), /falta o domínio depois de "meu-ns"/);
    assert.throws(() => normalizeBaseUrl('ns example.com'), /espaços/);
    assert.throws(() => normalizeBaseUrl('ftp://ns.example.com'), /https:\/\//);
});

Deno.test('tokenFromUrl: o token de um link do Nightscout colado no endereço', () => {
    assert.equal(tokenFromUrl('https://ns.example.com/?token=leitura-1a2b3c4d5e6f7a8b'), 'leitura-1a2b3c4d5e6f7a8b');
    assert.equal(tokenFromUrl('ns.example.com/report?a=1&token=leitura-1a2b3c4d5e6f7a8b#x'), 'leitura-1a2b3c4d5e6f7a8b');
    assert.equal(tokenFromUrl('https://ns.example.com/'), '');
    assert.equal(tokenFromUrl('https://ns.example.com/?token=qualquer'), ''); // não tem a forma de um token
});

Deno.test('sha1Hex', async () => {
    assert.equal(await sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
});

Deno.test('token de acesso: troca por JWT e usa Authorization, sem credencial na URL', async () => {
    const { impl, calls } = fakeFetch({
        '/api/v2/authorization/request/leitura-1a2b3c4d5e6f7a8b': () => ({ token: 'JWT123', exp: Date.now() / 1000 + 3600 }),
        '/api/v1/status.json': ({ headers }) => headers.get('Authorization') === 'Bearer JWT123' ? { status: 'ok' } : { __status: 401, body: {} }
    });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'leitura-1a2b3c4d5e6f7a8b', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    assert.equal(client.authMode, 'token');
    assert.equal(client.secretInUrl, false);
    const data = await client.getJson('/api/v1/status.json');
    assert.equal(data.status, 'ok');
    const statusCall = calls.find(c => c.url.includes('status.json'));
    assert.ok(!statusCall.url.includes('token='));
    assert.ok(!statusCall.url.includes('secret='));
    // segunda chamada usa o JWT e o cache: nenhuma requisição nova
    await client.getJson('/api/v1/status.json');
    assert.equal(calls.length, 2);
});

Deno.test('API secret em outra origem vai como hash na query; na mesma origem, no header', async () => {
    const hash = await sha1Hex('segredo-forte-123');
    const { impl, calls } = fakeFetch({ '/api/v1/status.json': () => ({ status: 'ok' }) });
    const cross = createClient({ baseUrl: 'https://ns.example.com', credential: 'segredo-forte-123', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    assert.equal(cross.secretInUrl, true);
    await cross.getJson('/api/v1/status.json');
    assert.ok(calls[0].url.includes(`secret=${hash}`));

    const same = createClient({ baseUrl: 'https://ns.example.com', credential: 'segredo-forte-123', fetchImpl: impl, pageOrigin: 'https://ns.example.com' });
    await same.getJson('/api/v1/status.json');
    assert.equal(calls[1].headers.get('api-secret'), hash);
    assert.ok(!calls[1].url.includes('secret='));
});

Deno.test('erro 401 vira mensagem amigável', async () => {
    const { impl } = fakeFetch({ '/api/v1/status.json': () => ({ __status: 401, body: {} }) });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'errado-demais', fetchImpl: impl, pageOrigin: 'https://x' });
    await assert.rejects(client.getJson('/api/v1/status.json'), /Credencial incorreta/);
});

Deno.test('JWT expirado é renovado uma vez', async () => {
    let issued = 0;
    const { impl } = fakeFetch({
        '/api/v2/authorization/request/leitura-1a2b3c4d5e6f7a8b': () => ({ token: `JWT${++issued}`, exp: Date.now() / 1000 + 3600 }),
        '/api/v1/status.json': ({ headers }) => headers.get('Authorization') === 'Bearer JWT2' ? { ok: true } : { __status: 401, body: {} }
    });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'leitura-1a2b3c4d5e6f7a8b', fetchImpl: impl, pageOrigin: 'https://x' });
    const data = await client.getJson('/api/v1/status.json');
    assert.equal(data.ok, true);
    assert.equal(issued, 2);
});

Deno.test('credencial nunca vai para URL absoluta', async () => {
    const { impl, calls } = fakeFetch({});
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'leitura-1a2b3c4d5e6f7a8b', fetchImpl: impl, pageOrigin: 'https://x' });
    await assert.rejects(client.request('https://evil.example.com/api/v1/status.json'), /relativo/);
    await assert.rejects(client.request('//evil.example.com/x'), /relativo/);
    assert.equal(calls.length, 0);
});

Deno.test('requisições paralelas compartilham uma única troca de JWT', async () => {
    let exchanges = 0;
    const { impl } = fakeFetch({
        '/api/v2/authorization/request/leitura-1a2b3c4d5e6f7a8b': () => { exchanges++; return { token: 'JWT-OK', exp: Date.now() / 1000 + 3600 }; },
        '/api/v1/a': () => ({ ok: 1 }), '/api/v1/b': () => ({ ok: 2 }), '/api/v1/c': () => ({ ok: 3 })
    });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'leitura-1a2b3c4d5e6f7a8b', fetchImpl: impl, pageOrigin: 'https://x' });
    await Promise.all(['/api/v1/a', '/api/v1/b', '/api/v1/c'].map(p => client.getJson(p)));
    assert.equal(exchanges, 1);
});

Deno.test('fresh ignora o cache', async () => {
    let hits = 0;
    const { impl } = fakeFetch({ '/api/v1/entries/sgv.json': () => [{ n: ++hits }] });
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://x' });
    await client.getJson('/api/v1/entries/sgv.json');
    await client.getJson('/api/v1/entries/sgv.json');
    assert.equal(hits, 1);
    const fresh = await client.getJson('/api/v1/entries/sgv.json', { fresh: true });
    assert.equal(fresh[0].n, 2);
});

// O Nightscout responde com Last-Modified (data da leitura mais nova do resultado) e sem
// Cache-Control. O navegador guardaria a resposta e, ao revalidar, receberia 304 mesmo depois
// de apagar leituras do meio do período (a mais nova não muda): mostraria dado velho.
Deno.test('cache HTTP do navegador desligado (o 304 do Nightscout esconderia leituras apagadas)', async () => {
    const { impl, calls } = fakeFetch({ '/api/v1/entries/sgv.json': () => [], '/api/v1/entries/65a1b2c3d4e5f60718293a4b': () => ({ n: 1 }) });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'segredo-forte-123', fetchImpl: impl, pageOrigin: 'https://x' });
    await client.getJson('/api/v1/entries/sgv.json', { fresh: true });
    await client.del('/api/v1/entries/65a1b2c3d4e5f60718293a4b');
    assert.deepEqual(calls.map(c => c.cache), ['no-store', 'no-store']);
});

// Relógio controlado: o cliente usa Date.now para decidir se a resposta guardada ainda vale
function withClock(fn) {
    const real = Date.now;
    let now = Date.UTC(2026, 10, 1, 12, 0);
    Date.now = () => now;
    return fn(ms => { now += ms; }, () => now).finally(() => { Date.now = real; });
}

Deno.test('cache: leituras de um intervalo já fechado valem 1 h; as recentes, 1 min', () => withClock(async (advance, now) => {
    const { impl, calls } = fakeFetch({ '/api/v1/entries/sgv.json': () => [{ sgv: 100 }] });
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    const closed = `/api/v1/entries/sgv.json?find[date][$lte]=${now() - 20 * 60 * 1000}`;
    const recent = '/api/v1/entries/sgv.json?count=4';
    await client.getJson(closed);
    await client.getJson(recent);
    advance(50 * 1000);
    await client.getJson(recent);   // ainda vale (menos de 1 min)
    assert.equal(calls.length, 2);
    advance(15 * 1000);
    await client.getJson(recent);   // venceu
    assert.equal(calls.length, 3);
    advance(40 * 60 * 1000);
    await client.getJson(closed);   // ainda vale (menos de 1 h)
    assert.equal(calls.length, 3);
    advance(20 * 60 * 1000);
    await client.getJson(closed);   // venceu
    assert.equal(calls.length, 4);
}));

Deno.test('cache: tratamentos de um intervalo já fechado também valem 1 h ($lt ou $lte em created_at)', () => withClock(async (advance, now) => {
    const { impl, calls } = fakeFetch({ '/api/v1/treatments.json': () => [{ carbs: 40 }] });
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    const iso = ms => encodeURIComponent(new Date(ms).toISOString());
    const older = `/api/v1/treatments.json?find[created_at][$gte]=${iso(now() - 24 * 3600 * 1000)}&find[created_at][$lt]=${iso(now() - 2 * 3600 * 1000)}`;
    const report = `/api/v1/treatments.json?find[created_at][$gte]=${iso(now() - 48 * 3600 * 1000)}&find[created_at][$lte]=${iso(now() - 24 * 3600 * 1000)}`;
    const recent = `/api/v1/treatments.json?find[created_at][$gte]=${iso(now() - 2 * 3600 * 1000)}`;
    await client.getJson(older);
    await client.getJson(report);
    await client.getJson(recent);
    advance(30 * 60 * 1000);
    await client.getJson(older);    // guardado
    await client.getJson(report);   // guardado
    await client.getJson(recent);   // aberto: 1 min, venceu
    assert.equal(calls.length, 4);
}));

Deno.test('cache: chamadas iguais em paralelo fazem uma requisição só; gravar esvazia o cache', async () => {
    const { impl, calls } = fakeFetch({ '/api/v1/profile.json': () => [{}], '/api/v1/treatments.json': () => ({}) });
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    await Promise.all([client.getJson('/api/v1/profile.json'), client.getJson('/api/v1/profile.json')]);
    assert.equal(calls.length, 1);
    await client.post('/api/v1/treatments.json', {});
    await client.getJson('/api/v1/profile.json');
    assert.equal(calls.filter(c => c.url.includes('profile')).length, 2);
});

Deno.test('cache: resposta com erro não fica guardada', async () => {
    let fail = true;
    const { impl, calls } = fakeFetch({ '/api/v1/status.json': () => (fail ? { __status: 500, body: {} } : { ok: 1 }) });
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    await assert.rejects(client.getJson('/api/v1/status.json'));
    fail = false;
    assert.deepEqual(await client.getJson('/api/v1/status.json'), { ok: 1 });
    assert.equal(calls.length, 2);
});

Deno.test('permissões do Nightscout: papéis readable, careportal e admin', () => {
    const readable = ['*:*:read'];
    const careportal = ['*:*:read', 'api:treatments:create'];
    assert.equal(permits(readable, 'api:entries:read'), true);
    assert.equal(permits(readable, 'api:treatments:create'), false);
    assert.equal(permits(careportal, 'api:treatments:create'), true);
    assert.equal(permits(careportal, 'api:treatments:delete'), false);
    assert.equal(permits(['*'], 'api:treatments:delete'), true);              // admin
    assert.equal(permits(['api:treatments'], 'api:treatments:delete'), true); // mais curta cobre o resto
    assert.equal(permits(['api:treatments:create,update'], 'api:treatments:update'), true);
    assert.equal(permits(['api:treatments:create:extra'], 'api:treatments:create'), false);
    assert.equal(permits([], 'api:entries:read'), false);
});

Deno.test('allows: token pelas permissões do JWT; API secret pode tudo; sem permissões no JWT, não se sabe', async () => {
    const make = (credential, answer) => createClient({ baseUrl: 'https://ns.example.com', credential, pageOrigin: 'https://x',
        fetchImpl: fakeFetch({ '/api/v2/authorization/request/careportal-1a2b3c4d5e6f7a8b': answer }).impl });
    const care = make('careportal-1a2b3c4d5e6f7a8b', () => ({ token: 'J', exp: Date.now() / 1000 + 3600, permissionGroups: [['*:*:read'], ['api:treatments:create']] }));
    assert.equal(await care.allows('api:treatments:create'), true);
    assert.equal(await care.allows('api:treatments:delete'), false);
    const old = make('careportal-1a2b3c4d5e6f7a8b', () => ({ token: 'J', exp: Date.now() / 1000 + 3600 }));
    assert.equal(await old.allows('api:treatments:create'), null);
    assert.equal(await make('segredo-qualquer-123', () => ({})).allows('api:treatments:delete'), true);
    assert.equal(await make('', () => ({})).allows('api:treatments:create'), null);
});

Deno.test('o tempo limite vale até o corpo da resposta chegar', async () => {
    // cabeçalho chega, o corpo nunca termina (conexão que parou no meio)
    const impl = (_url, init) => Promise.resolve(new Response(new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('[{"sgv":'));
            init.signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
        }
    }), { status: 200 }));
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'segredo-forte-123', fetchImpl: impl, pageOrigin: 'https://x', timeoutMs: 50 });
    await assert.rejects(client.getJson('/api/v1/entries/sgv.json?count=1', { fresh: true }), /Tempo esgotado/);
});

// Falha de rede: a dica do CORS só quando o Nightscout nunca respondeu
Deno.test('falha de rede: nunca respondeu (CORS/endereço), parou de responder no meio, ou aparelho sem internet', async () => {
    const { networkError } = await import('../app/js/api.js');
    assert.equal(networkError(false, true).network, 'unreachable');
    assert.match(networkError(false, true).message, /cors/i);
    assert.equal(networkError(true, true).network, 'lost');
    assert.doesNotMatch(networkError(true, true).message, /cors/i);
    assert.equal(networkError(true, false).network, 'offline');
    assert.equal(networkError(false, false).network, 'offline');

    // o cliente lembra que já recebeu resposta: a queda depois disso não fala de CORS
    let up = true;
    const impl = () => (up ? Promise.resolve(new Response('{"status":"ok"}', { status: 200, headers: { 'Content-Type': 'application/json' } })) : Promise.reject(new TypeError('Failed to fetch')));
    const client = createClient({ baseUrl: 'https://ns.example.com', fetchImpl: impl, pageOrigin: 'https://app.example.com' });
    await client.getJson('/api/v1/status.json');
    up = false;
    const lost = await client.getJson('/api/v1/entries.json?count=1').catch(e => e);
    assert.ok(['lost', 'offline'].includes(lost.network), lost.network);

    // nunca respondeu: a mensagem do CORS; conexão salva (reachedBefore) não
    const never = await createClient({ baseUrl: 'https://ns.example.com', fetchImpl: () => Promise.reject(new TypeError('x')), pageOrigin: 'https://app.example.com' })
        .getJson('/api/v1/status.json').catch(e => e);
    const saved = await createClient({ baseUrl: 'https://ns.example.com', fetchImpl: () => Promise.reject(new TypeError('x')), pageOrigin: 'https://app.example.com', reachedBefore: true })
        .getJson('/api/v1/status.json').catch(e => e);
    if (globalThis.navigator?.onLine !== false) {
        assert.equal(never.network, 'unreachable');
        assert.equal(saved.network, 'lost');
    }
});

Deno.test('createClient avisa depois de gravar ou excluir com sucesso (onWrite), não em leitura nem em falha', async () => {
    const writes = [];
    const { impl } = fakeFetch({
        '/api/v1/treatments': () => ({ ok: 1 }),
        '/api/v1/treatments/x': () => ({ __status: 500, body: {} }),
        '/api/v1/entries.json': () => []
    });
    const client = createClient({ baseUrl: 'https://ns.example.com', credential: 'minha-senha-super-secreta', fetchImpl: impl, pageOrigin: 'https://app.example.com', onWrite: w => writes.push(w) });
    await client.getJson('/api/v1/entries.json');
    assert.equal(writes.length, 0);
    await client.post('/api/v1/treatments', { carbs: 10 });
    assert.deepEqual(writes, [{ method: 'POST', path: '/api/v1/treatments' }]);
    await client.del('/api/v1/treatments/x');
    assert.equal(writes.length, 1); // falhou: nada mudou no Nightscout
});
