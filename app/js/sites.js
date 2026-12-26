// Local de aplicação da insulina (puro, sem DOM: testado em tests/sites.test.js).
//
// O Nightscout não tem campo para isso; ele guarda qualquer campo a mais de um tratamento. Então:
//   - dose lançada pelo GlicoPage: o local vai no próprio registro (injectionSite) e, por extenso,
//     no começo das notas (para quem abre no Nightscout, xDrip ou AAPS);
//   - dose de outro app (xDrip): o local vai num registro à parte (uma nota do GlicoPage) com a hora
//     e o identificador da dose. A dose não é alterada: o xDrip pode reenviá-la e apagaria o campo.
// Basal e rápida entram no mesmo rodízio.
import { timeOf, num, isSmb } from './treatment.js';
import { between } from './series.js';

// Regiões, na ordem em que a sugestão desempata (abdômen primeiro: a absorção mais rápida e estável)
export const SITES = ['abd-ul', 'abd-ur', 'abd-ll', 'abd-lr', 'thigh-l', 'thigh-r', 'arm-l', 'arm-r', 'butt-l', 'butt-r'];
export const isSite = id => SITES.includes(id);

const SITE_FIELD = 'injectionSite';
export const DAY_MS = 24 * 60 * 60 * 1000;
// Mesma região de novo em menos de 3 dias: aviso (aplicar sempre no mesmo lugar causa
// lipo-hipertrofia, que piora a absorção)
export const REPEAT_DAYS = 3;
// Quanto da história o rodízio olha
export const HISTORY_DAYS = 14;
// Uma dose sem local fica pendente por até 24 h (depois, não adianta mais lembrar)
const PENDING_MS = DAY_MS;
// Dose e registro à parte casam pela hora quando o identificador não bate (xDrip reenviou a dose)
const SAME_TIME_MS = 60 * 1000;

// Unidades aplicadas numa dose: a rápida e a de ação longa (basalInjection), que também tem local
export const doseUnits = t => num(t?.insulin) + num(t?.basalInjection);

// Dose de insulina aplicada pela pessoa: com insulina (rápida ou basal da caneta), sem os microbolus
// automáticos do loop
export const isDose = t => doseUnits(t) > 0 && !isSmb(t) && t.eventType !== 'Temp Basal' && isFinite(timeOf(t));

// Registro à parte do GlicoPage que dá o local de uma dose de outro app
export const isSiteLink = t => t?.eventType === 'Note' && isSite(t[SITE_FIELD]) && Boolean(t.siteFor || t.siteForTime);

// Identificadores de uma dose (o _id do Nightscout e o uuid que o xDrip manda)
const idsOf = t => [t._id, t.uuid, ...(t.alsoIds ?? [])].filter(Boolean).map(String);

// Registro à parte para dar o local `site` à dose `dose`. `text` é o local por extenso, já traduzido.
export function buildSiteLink(dose, site, text) {
    const at = timeOf(dose);
    return {
        eventType: 'Note',
        notes: text,
        [SITE_FIELD]: site,
        siteFor: dose._id ? String(dose._id) : undefined,
        siteForUuid: dose.uuid ? String(dose.uuid) : undefined,
        siteForTime: new Date(at).toISOString(),
        enteredBy: 'GlicoPage',
        // na hora da dose: aparece junto dela no Nightscout
        created_at: new Date(at).toISOString()
    };
}

// Dose lançada pelo GlicoPage: o local vai no registro, e as notas começam pelo local por extenso
export function withSite(payload, site, text) {
    if (!payload || !isSite(site)) return payload;
    return { ...payload, [SITE_FIELD]: site, notes: payload.notes ? `${text} · ${payload.notes}` : text };
}

// Só o que a pessoa escreveu nas notas de uma dose do GlicoPage, sem o local que withSite põe antes
export function ownNotes(tr) {
    const notes = typeof tr?.notes === 'string' ? tr.notes : '';
    if (!isSite(tr?.[SITE_FIELD]) || tr.enteredBy !== 'GlicoPage') return notes;
    const cut = notes.indexOf(' · ');
    return cut < 0 ? '' : notes.slice(cut + 3);
}

// Junta doses e locais: cada dose com o seu local (ou null), e os registros à parte cuja dose sumiu
// (apagada no xDrip). `treatments`: tudo o que foi baixado, sem ordem certa e com repetidos.
export function linkSites(treatments) {
    const list = Array.isArray(treatments) ? treatments : [];
    const seen = new Set();
    const doses = [];
    for (const t of list) {
        if (!isDose(t)) continue;
        const key = t._id ?? `${timeOf(t)}:${doseUnits(t)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        doses.push({ dose: t, at: timeOf(t), insulin: doseUnits(t), site: isSite(t[SITE_FIELD]) ? t[SITE_FIELD] : null, own: isSite(t[SITE_FIELD]) });
    }
    doses.sort((a, b) => a.at - b.at);
    // a mesma dose enviada por dois uploaders (outro _id, mesma insulina, mesma hora): uma só
    for (let i = doses.length - 1; i > 0; i--) {
        const prev = doses[i - 1];
        const cur = doses[i];
        if (cur.at - prev.at <= SAME_TIME_MS && cur.insulin === prev.insulin && !cur.own && !prev.own) {
            prev.dose = { ...prev.dose, uuid: prev.dose.uuid ?? cur.dose.uuid, alsoIds: [...(prev.dose.alsoIds ?? []), ...idsOf(cur.dose)] };
            doses.splice(i, 1);
        }
    }
    const links = list.filter(isSiteLink).sort((a, b) => timeOf(a) - timeOf(b));
    const orphans = [];
    const usedLinks = new Set();
    for (const link of links) {
        if (usedLinks.has(link._id ?? link)) continue;
        usedLinks.add(link._id ?? link);
        const wanted = [link.siteFor, link.siteForUuid].filter(Boolean).map(String);
        const at = Date.parse(link.siteForTime) || timeOf(link);
        const target = doses.find(d => !d.own && idsOf(d.dose).some(id => wanted.includes(id)))
            ?? doses.find(d => !d.own && Math.abs(d.at - at) <= SAME_TIME_MS);
        if (!target) {
            // o mesmo local gravado de novo: vale o mais recente
            const again = orphans.findIndex(o => o.at === at);
            if (again >= 0) orphans.splice(again, 1);
            orphans.push({ link, at, site: link[SITE_FIELD] });
            continue;
        }
        // o local mais recente vale (corrigir é gravar outro)
        target.site = link[SITE_FIELD];
        target.link = link;
    }
    return { doses, orphans };
}

// Doses das últimas 24 h ainda sem local, da mais recente
export function pendingDoses(linked, now) {
    return linked.doses.filter(d => !d.site && d.at <= now && now - d.at <= PENDING_MS).sort((a, b) => b.at - a.at);
}

// Último uso de cada região (ms), pelas doses com local. Um registro à parte sem a dose só conta
// antes de `trustBefore`: dali para trás as doses não foram baixadas (só os registros do GlicoPage),
// então não dá para saber se ela foi apagada; depois, a dose sumiu mesmo e o local não vale.
export function lastUse(linked, now = Infinity, trustBefore = -Infinity) {
    const out = {};
    const take = (site, at) => { if (site && at <= now && !(at <= out[site])) out[site] = at; };
    for (const d of linked.doses) take(d.site, d.at);
    for (const o of linked.orphans) if (o.at < trustBefore) take(o.site, o.at);
    return out;
}

// Próxima região: a que está há mais tempo sem uso (nunca usada vem antes; empate pela ordem de SITES).
// `blocked`: a região do sensor, que nunca é sugerida
export function suggestNext(uses, blocked = null) {
    let best = null;
    for (const site of SITES) {
        if (site === blocked) continue;
        const at = uses[site] ?? -Infinity;
        if (best === null || at < (uses[best] ?? -Infinity)) best = site;
    }
    return best;
}

// ---------- Local do sensor ----------
// Onde o sensor de glicose está: a região sai das opções e da sugestão enquanto ele estiver lá. Vai
// numa nota do GlicoPage (`sensorSite`), e não no início do sensor, que vem de outro app (Glucy,
// xDrip) e pode ser reenviado. A marca mais recente vale até o próximo início ou troca de sensor.
const SENSOR_FIELD = 'sensorSite';
export const SENSOR_ELSEWHERE = 'other'; // fora do mapa (ex.: peito): não bloqueia nenhuma região
// Por quanto tempo uma marca vale sem nenhuma troca registrada depois dela
export const SENSOR_MARK_DAYS = 30;
// Quem marca o local logo ao colocar o sensor marca antes de o app dele registrar o início
const SENSOR_START_DELAY_MS = 2 * 60 * 60 * 1000;

export const isSensorMark = t => t?.eventType === 'Note' && (isSite(t[SENSOR_FIELD]) || t[SENSOR_FIELD] === SENSOR_ELSEWHERE);

export function buildSensorMark(site, text, now) {
    return { eventType: 'Note', notes: text, [SENSOR_FIELD]: site, enteredBy: 'GlicoPage', created_at: new Date(now).toISOString() };
}

const latest = (list, now) => (Array.isArray(list) ? list : [])
    .reduce((best, t) => (timeOf(t) <= now && !(best && timeOf(t) <= timeOf(best)) ? t : best), null);

// `treatments`: onde procurar as marcas; `starts`: inícios e trocas de sensor. Devolve
// { site, startedAt, markedAt, changed }: `site` é a região, SENSOR_ELSEWHERE ou null (sem marca, ou
// `changed`: o sensor foi trocado depois dela, e falta dizer onde está o novo).
export function sensorPlace(treatments, starts, now) {
    const mark = latest((Array.isArray(treatments) ? treatments : []).filter(isSensorMark), now);
    const start = latest(starts, now);
    const startedAt = start ? timeOf(start) : null;
    const markedAt = mark ? timeOf(mark) : null;
    const none = { site: null, startedAt, markedAt: null, changed: false };
    if (!mark || now - markedAt > SENSOR_MARK_DAYS * DAY_MS) return none;
    if (startedAt !== null && startedAt > markedAt + SENSOR_START_DELAY_MS) return { ...none, changed: true };
    return { site: mark[SENSOR_FIELD], startedAt, markedAt, changed: false };
}

// A região que não pode receber uma dose na hora `at`: a do sensor, se ele já estava lá
export function blockedSite(place, at) {
    if (!isSite(place?.site)) return null;
    return at >= (place.startedAt ?? place.markedAt) ? place.site : null;
}

// A região foi usada há menos de REPEAT_DAYS? Devolve há quantos dias (0 = hoje), ou null
export function recentUse(site, uses, now) {
    const at = uses[site];
    if (!(at <= now) || now - at >= REPEAT_DAYS * DAY_MS) return null;
    return Math.floor((now - at) / DAY_MS);
}

// Locais de hoje (desde `dayStart`): por região, as doses na ordem do dia (n = 1, 2, 3…)
export function todaySites(linked, dayStart, now) {
    const today = linked.doses.filter(d => d.at >= dayStart && d.at <= now);
    const bySite = {};
    let n = 0;
    for (const d of today) {
        if (!d.site) continue;
        n += 1;
        (bySite[d.site] ??= []).push({ n, at: d.at, insulin: d.insulin });
    }
    return { bySite, placed: n, missing: today.length - n, doses: today.length };
}

// Rodízio no período (relatório): por região, quantas doses, a parte do total e a glicose média
// de 1 a 4 h depois de cada dose (com a % acima de 180). `readings`: [{ timeMs, val }] em ordem.
// Comida e outras doses também mexem nessa glicose: é um sinal para olhar, não uma medida da absorção.
export function siteReport(treatments, readings, { startMs, endMs }) {
    const linked = linkSites(treatments);
    const doses = linked.doses.filter(d => d.at >= startMs && d.at <= endMs);
    const placed = doses.filter(d => d.site);
    const hour = 60 * 60 * 1000;
    const after = d => between(readings, d.at + hour, d.at + 4 * hour).map(r => r.val);
    const sites = SITES.map(site => {
        const list = placed.filter(d => d.site === site);
        const vals = list.flatMap(after);
        return {
            site,
            count: list.length,
            share: placed.length ? (list.length / placed.length) * 100 : 0,
            last: list.length ? list[list.length - 1].at : null,
            mean: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
            above180: vals.length ? (vals.filter(v => v > 180).length / vals.length) * 100 : null
        };
    });
    return { doses: doses.length, placed: placed.length, sites };
}
