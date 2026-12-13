// Cliente da API do Nightscout.
//
// Autenticação:
//  - Token de acesso (ex.: "leitura-1a2b3c4d5e6f7a8b", criado em Admin Tools): trocado uma
//    vez por um JWT em /api/v2/authorization/request/<token>; depois vai só no header
//    Authorization: Bearer, que o Nightscout libera em CORS. É o modo recomendado: o token
//    pode ser só de leitura e pode ser revogado.
//  - API secret: o Nightscout NÃO libera o header `api-secret` em CORS, então em outra
//    origem o hash SHA-1 vai na query (?secret=). O hash equivale à senha de administrador;
//    por isso a interface avisa e recomenda usar token.
import { LIMITS } from './config.js';
import { t } from './i18n.js';
import { normalizeTreatments } from './treatment.js';

// Motivo de uma resposta de erro do Nightscout ao gravar ou apagar (Careportal, local de aplicação)
export const writeFailure = res => (res.status === 401 || res.status === 403 ? t('careportal.denied') : t('careportal.httpStatus', { status: res.status }));

const ACCESS_TOKEN_RE = /^[a-z0-9_.-]+-[0-9a-f]{16}$/i;
const MEMO_MAX_BYTES = 8 * 1024 * 1024;
const MIN = 60 * 1000;

export function isAccessToken(credential) {
    return ACCESS_TOKEN_RE.test(String(credential || '').trim());
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
// Páginas e API do próprio Nightscout que alguém pode colar junto com o endereço (copiado da barra
// do navegador): saem, fica só a raiz. Um Nightscout num subcaminho (proxy) continua valendo.
const NS_PAGES = /\/(?:api\/v\d+|report|reports|admin|profile|food|clock|bgclock|clock-color|split)(?:\/.*)?$/i;

// Endereço do Nightscout como foi digitado ou colado → origem (+ subcaminho), sempre HTTPS:
//  - sem protocolo ("meu-ns.exemplo.com"): https://; http:// só para este computador (localhost);
//  - http:// de outro computador vira https:// (a página é HTTPS: o navegador bloquearia o http);
//  - sem domínio ("meu-ns"), com espaços ou outro protocolo: erro dizendo o que falta;
//  - barra no fim, ?query, #fragmento e páginas do Nightscout (/report, /api/v1/...) saem.
export function normalizeBaseUrl(raw) {
    let text = String(raw || '').trim();
    if (!text) throw new Error(t('api.missingUrl'));
    if (/\s/.test(text)) throw new Error(t('api.spaces', { example: EXAMPLE_URL }));
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text);
    if (!scheme) {
        text = text.replace(/^\/+/, '');
        const host = (text.startsWith('[') ? text.slice(0, text.indexOf(']') + 1) : text.split(/[/:?#]/)[0]).toLowerCase();
        text = `${LOCAL_HOSTS.includes(host) ? 'http' : 'https'}://${text}`;
    } else if (!['http', 'https'].includes(scheme[1].toLowerCase())) {
        throw new Error(t('api.useHttps', { example: EXAMPLE_URL }));
    }
    let parsed;
    try {
        parsed = new URL(text);
    } catch {
        throw new Error(t('api.invalidUrl', { example: EXAMPLE_URL }));
    }
    const local = LOCAL_HOSTS.includes(parsed.hostname);
    if (!local && !parsed.hostname.includes('.')) {
        throw new Error(t('api.incompleteUrl', { host: parsed.hostname, example: EXAMPLE_URL }));
    }
    if (parsed.protocol === 'http:' && !local) parsed.protocol = 'https:';
    return `${parsed.origin}${parsed.pathname.replace(NS_PAGES, '').replace(/\/+$/, '')}`;
}

// Token que veio junto no endereço colado (link do Nightscout com ?token=), ou ''
export function tokenFromUrl(raw) {
    const text = String(raw || '').trim();
    const query = text.indexOf('?');
    if (query < 0) return '';
    const token = new URLSearchParams(text.slice(query + 1).split('#')[0]).get('token') || '';
    return isAccessToken(token) ? token.trim() : '';
}

export async function sha1Hex(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-1', data);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// endereço de exemplo nas mensagens (não se traduz)
const EXAMPLE_URL = 'https://meu-nightscout.exemplo.com';

class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}

// Falha de rede (sem resposta nenhuma). `network`: 'offline' (o aparelho está sem internet), 'lost'
// (o Nightscout já respondeu antes: caiu a internet ou ele saiu do ar) ou 'unreachable' (nunca
// respondeu: endereço errado ou CORS não liberado, o único caso em que a dica do CORS faz sentido)
export function networkError(reached, online = globalThis.navigator?.onLine) {
    const network = online === false ? 'offline' : reached ? 'lost' : 'unreachable';
    const text = { offline: t('api.offline'), lost: t('api.lost'), unreachable: t('api.unreachable') }[network];
    return Object.assign(new ApiError(text, 0), { network });
}

// Por quanto tempo uma resposta guardada vale. Leituras e tratamentos de um intervalo que terminou
// há mais de 10 min quase não mudam (só um uploader atrasado acrescenta algo): 1 h. O perfil muda
// pouco: 10 min. O resto (status, leituras recentes): 1 min. Gravar pelo app esvazia tudo.
function intervalEnd(url) {
    const p = url.searchParams;
    if (url.pathname.includes('/entries')) return Number(p.get('find[date][$lte]'));
    if (url.pathname.includes('/treatments')) return Date.parse(p.get('find[created_at][$lt]') ?? p.get('find[created_at][$lte]') ?? '');
    return NaN;
}

function maxAge(url, now) {
    const end = intervalEnd(url);
    if (end && end < now - 10 * MIN) return 60 * MIN;
    if (url.pathname.endsWith('/profile.json')) return 10 * MIN;
    return MIN;
}

// Uma permissão do Nightscout (estilo Shiro: "api:treatments:create", "*:*:read", "*") cobre a
// pedida? Cada parte é "*", igual ou uma lista com vírgulas; permissão mais curta cobre o resto.
export function permits(granted, wanted) {
    const want = wanted.split(':');
    return granted.some(perm => {
        const parts = perm.split(':');
        if (parts.length > want.length && parts.slice(want.length).some(p => p !== '*')) return false;
        return parts.every((part, i) => i >= want.length || part === '*' || part.split(',').includes(want[i]));
    });
}

// Cria um cliente para um Nightscout. `fetchImpl` e `pageOrigin` permitem testes.
// `reachedBefore`: a conexão já funcionou antes (salva no navegador). Uma falha de rede, então, não é
// CORS nem endereço errado: é a internet do aparelho ou o Nightscout fora do ar (networkError).
export function createClient({ baseUrl, credential = '', fetchImpl = globalThis.fetch.bind(globalThis), pageOrigin = globalThis.location?.origin, timeoutMs = LIMITS.requestTimeoutMs, reachedBefore = false, onWrite = null }) {
    let reached = reachedBefore;
    const base = normalizeBaseUrl(baseUrl);
    const cred = String(credential || '').trim();
    const mode = !cred ? 'none' : isAccessToken(cred) ? 'token' : 'secret';
    const sameOrigin = new URL(base).origin === pageOrigin;

    // GET guardados como promessa: chamadas iguais em paralelo esperam a mesma requisição, e as
    // seguintes reaproveitam a resposta até `until` (null enquanto ela não chegou)
    const memo = new Map(); // chave → { answer: Promise<resposta>, until, bytes }
    let memoBytes = 0;
    let secretHash = null;
    let jwt = null; // { token, freshUntil }
    let jwtPending = null; // troca em andamento, compartilhada entre requisições paralelas
    let granted = null; // permissões do token (papéis do subject), vindas com o JWT

    function drop(key) {
        memoBytes -= memo.get(key)?.bytes ?? 0;
        memo.delete(key);
    }

    function forgetAll() {
        memo.clear();
        memoBytes = 0;
    }

    // Guarda uma resposta pronta; acima do limite, saem as mais antigas
    function keep(key, answer, url) {
        drop(key);
        const bytes = answer.body.length * 2;
        memo.set(key, { answer: Promise.resolve(answer), until: Date.now() + maxAge(url, Date.now()), bytes });
        memoBytes += bytes;
        for (const old of memo.keys()) {
            if (memoBytes <= MEMO_MAX_BYTES || memo.size <= 1) break;
            if (memo.get(old).until !== null) drop(old);
        }
    }

    // `signal` externo: cancela a requisição (ex.: o usuário trocou de período). O tempo limite vale
    // até o corpo terminar de chegar: uma conexão que para no meio da resposta não pode deixar a
    // busca pendurada para sempre (o Tempo real e os alarmes esperam por ela para agendar a próxima).
    async function rawFetch(url, init, signal) {
        if (signal?.aborted) throw Object.assign(new ApiError(t('api.canceled'), 0), { aborted: true });
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
            // Sem cache HTTP do navegador: o Nightscout manda Last-Modified (a leitura mais nova
            // do resultado) sem Cache-Control, então o navegador reaproveitaria respostas e, ao
            // revalidar, receberia 304 mesmo depois de apagar leituras do meio do período. O
            // cache deste cliente (acima) continua valendo.
            const res = await fetchImpl(url, { ...init, cache: 'no-store', signal: controller.signal });
            const answer = { ok: res.ok, status: res.status, contentType: res.headers.get('content-type'), body: await res.text() };
            reached = true;
            return answer;
        } catch (err) {
            if (signal?.aborted) throw Object.assign(new ApiError(t('api.canceled'), 0), { aborted: true });
            if (err && err.name === 'AbortError') throw new ApiError(t('api.timeout'), 0);
            throw networkError(reached);
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        }
    }

    function getJwt(force = false) {
        if (!force && jwt && jwt.freshUntil - Date.now() > 60 * 1000) return Promise.resolve(jwt.token);
        if (!jwtPending) jwtPending = exchangeToken().finally(() => { jwtPending = null; });
        return jwtPending;
    }

    async function exchangeToken() {
        const res = await rawFetch(`${base}/api/v2/authorization/request/${encodeURIComponent(cred)}`, { method: 'GET', headers: { Accept: 'application/json' } });
        if (!res.ok) throw new ApiError(t('api.badToken'), res.status);
        let data = null;
        try {
            data = JSON.parse(res.body);
        } catch { /* sem JSON: tratado abaixo */ }
        if (!data || !data.token) throw new ApiError(t('api.noJwt'), res.status);
        jwt = { token: data.token, freshUntil: data.exp ? data.exp * 1000 : Date.now() + 60 * 60 * 1000 };
        granted = Array.isArray(data.permissionGroups) ? data.permissionGroups.flat().filter(p => typeof p === 'string') : null;
        return jwt.token;
    }

    async function authorize(url, headers, forceRefresh) {
        if (mode === 'token') {
            headers.set('Authorization', `Bearer ${await getJwt(forceRefresh)}`);
        } else if (mode === 'secret') {
            secretHash = secretHash || await sha1Hex(cred);
            if (sameOrigin) headers.set('api-secret', secretHash);
            else url.searchParams.set('secret', secretHash);
        }
    }

    // `path` é sempre relativo ao Nightscout: a credencial nunca vai para outro servidor.
    // `fresh: true` não usa resposta guardada (alarmes e status precisam do estado de agora).
    async function request(path, { method = 'GET', body, headers: extraHeaders, fresh = false, signal } = {}) {
        method = method.toUpperCase();
        if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
            throw new ApiError(t('api.badPath'), 0);
        }
        const url = new URL(`${base}${path}`);
        const key = url.toString();

        if (method !== 'GET') {
            forgetAll();
        } else if (!fresh) {
            const m = memo.get(key);
            // Uma requisição cancelável não espera a de outra (o cancelamento de uma não afeta a outra)
            const usable = m && (m.until === null ? !signal : m.until > Date.now());
            if (usable) return toResponse(await m.answer);
        }

        const send = async () => {
            for (let attempt = 0; attempt < 2; attempt++) {
                const reqUrl = new URL(url);
                const headers = new Headers(extraHeaders || {});
                headers.set('Accept', 'application/json');
                await authorize(reqUrl, headers, attempt > 0);
                const res = await rawFetch(reqUrl.toString(), { method, headers, body }, signal);
                // JWT expirado: renova uma vez
                if (res.status === 401 && mode === 'token' && attempt === 0) continue;
                return { body: res.body, status: res.status, contentType: res.contentType };
            }
            throw new ApiError(t('api.unauthorized'), 401);
        };

        const answer = send();
        const shared = method === 'GET' && !signal;
        if (shared) {
            drop(key);
            memo.set(key, { answer, until: null, bytes: 0 });
        }
        let result;
        try {
            result = await answer;
        } finally {
            if (shared && memo.get(key)?.answer === answer) drop(key);
        }
        const ok = result.status >= 200 && result.status < 300;
        if (method === 'GET' && ok) keep(key, result, url);
        // Gravou ou excluiu: as páginas buscam de novo na hora (changes.js). O aviso não pode
        // derrubar a gravação, que já deu certo
        if (method !== 'GET' && ok && onWrite) {
            try {
                onWrite({ method, path });
            } catch (err) {
                console.error(err);
            }
        }
        return toResponse(result);
    }

    // Busca JSON lançando erro amigável em falha HTTP
    const DENIED = new Set([401, 403]);
    const TREATMENTS = /^\/api\/v1\/treatments(\.json)?(\?|$)/;
    async function getJson(path, options) {
        const res = await request(path, options);
        // tratamentos: a insulina de ação longa sai do bolus (normalizeTreatment), num lugar só
        if (res.ok) return TREATMENTS.test(path) ? normalizeTreatments(await res.json()) : res.json();
        const denied = mode === 'none' ? t('api.needsAuth') : t('api.denied');
        throw new ApiError(DENIED.has(res.status) ? denied : t('api.httpError', { status: res.status }), res.status);
    }

    return {
        baseUrl: base,
        authMode: mode,
        secretInUrl: mode === 'secret' && !sameOrigin,
        request,
        getJson,
        post: (path, data) => request(path, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
        del: path => request(path, { method: 'DELETE' }),
        // Esquece as respostas guardadas (outra aba gravou neste Nightscout)
        forget: forgetAll,
        // A credencial permite `permission`? true/false; null quando não dá para saber (sem
        // credencial, ou Nightscout que não manda as permissões com o JWT). API secret: tudo.
        allows: async permission => {
            if (mode === 'secret') return true;
            if (mode !== 'token') return null;
            try {
                await getJwt();
            } catch {
                return null;
            }
            return granted ? permits(granted, permission) : null;
        }
    };
}

// Cada chamada recebe um Response novo (o corpo de um Response só pode ser lido uma vez)
function toResponse({ body, status, contentType }) {
    const empty = [101, 204, 205, 304].includes(status);
    return new Response(empty ? null : body, { status, headers: { 'Content-Type': contentType || 'application/json' } });
}

