#!/usr/bin/env python3
"""Ambiente de teste local sem Nightscout real.

  ./build.sh dist && python3 tools/mock-nightscout.py dist

Sobe três servidores:
  http://127.0.0.1:8787  o site (dist/) com a MESMA Content-Security-Policy do Caddyfile
  http://localhost:8788  Nightscout falso, em OUTRA origem, com o CORS do Nightscout real
                         (libera Authorization, NÃO libera api-secret)
  http://localhost:8789  Nightscout falso sem nenhuma leitura (testa "sem dados" e troca de servidor)

Credenciais aceitas: token "leitura-1a2b3c4d5e6f7a8b" (só leitura) ou API secret "segredo-de-teste-123".
Controles: GET http://localhost:8788/__log (requisições recebidas),
           DELETE /api/v1/entries/<_id> só com o API secret (o token é só de leitura),
           GET http://localhost:8788/__control?stale=1&slow=0.5&oldDelete=1&noLoop=1 (dados parados há 40 min, ou N min com stale=N>1 / atraso por requisição em s /
           DELETE responde OK sem apagar, como o Nightscout ≤ 15.0.8 com _id gravado pelo uploader / devicestatus sem loop);
           gap=1: faltam as leituras de 70 e 65 min atrás (buraco de 15 min na linha);
           gap=150-390: faltam as leituras entre 150 e 390 min atrás (sensor parado por horas);
           history=2: leituras só dos últimos 2 dias (o Tempo real fica com a estimativa pelo hábito)
Os dados de devicestatus e tratamentos trazem HTML malicioso de propósito (teste de injeção).
"""
import datetime, hashlib, json, math, os, random, re, sys, threading, time
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist'))
SECRET = 'segredo-de-teste-123'
TOKEN = 'leitura-1a2b3c4d5e6f7a8b'  # papel readable
CARE_TOKEN = 'careportal-9f8e7d6c5b4a3f2e'  # papéis readable e careportal: lê e grava tratamentos
SECRET_HASH = hashlib.sha1(SECRET.encode()).hexdigest()
FIVE = 5 * 60 * 1000
# Relógio do Nightscout de teste: o real deslocado por MOCK_OFFSET_MS (os testes de navegador fixam a
# hora do dia, deslocando também o relógio da página, para não dependerem de quando rodam)
OFFSET_MS = int(os.environ.get('MOCK_OFFSET_MS', '0') or 0)
NO_RECENT = os.environ.get('MOCK_NO_RECENT') == '1'
# MOCK_BOLUS_ONLY=455:1 → a única insulina é 1 U há 455 min (ex.: tomada às 04:10, vista às 11:45),
# para ver o resto de um bolus antigo no gráfico da insulina do Tempo real
BOLUS_ONLY = [float(v) for v in os.environ['MOCK_BOLUS_ONLY'].split(':')] if os.environ.get('MOCK_BOLUS_ONLY') else None


def now_ms():
    return int(time.time() * 1000) + OFFSET_MS
# late: a leitura mais nova ainda não chegou (uploader atrasado); bump: chegou com tudo diferente
# (glicose, insulina e carboidratos ativos, basal, loop, bateria e um bolus com carboidratos novos)
LOG, CONTROL = [], {'stale': False, 'slow': 0.0, 'oldDelete': False, 'noLoop': False, 'late': False, 'bump': False, 'lateBolus': False, 'gap': False, 'at': 0, 'loopStopped': False, 'noCarbs': False, 'history': 0}
DELETED = set()  # _id das leituras apagadas pela página de limpeza
TREATMENTS = [{'_id': 't1', 'eventType': 'Note', 'notes': '<img src=x onerror=alert(1)>', 'created_at': '2026-01-01T10:00:00Z'}]


def load_csp():
    conf = open(os.path.join(ROOT, 'Caddyfile'), encoding='utf-8').read()
    csp = re.search(r'Content-Security-Policy "([^"]+)"', conf).group(1)
    return csp.replace('__NS_ORIGINS__', 'https: http://localhost:8788 http://localhost:8789')


CSP = load_csp()


DAY_MS = 24 * 60 * 60 * 1000
SENSOR_PERIOD = 10 * DAY_MS  # um sensor novo a cada 10 dias


def sensor_start(t):
    return (t // SENSOR_PERIOD) * SENSOR_PERIOD + 6 * 60 * 60 * 1000


def wear_day(t):
    start = sensor_start(t)
    if t < start:
        start -= SENSOR_PERIOD
    return int((t - start) // DAY_MS) + 1


def sgv_at(t):
    """Leitura do SENSOR: glicose real com o viés por dia de uso e as compressões noturnas."""
    v = true_at(t)
    day = wear_day(t)
    if day == 1:
        v *= 0.85       # sensor novo lendo mais baixo
    elif day >= 8:
        v *= 0.9        # fim de vida lendo mais baixo
    lt = time.localtime(t / 1000)
    h = lt.tm_hour + lt.tm_min / 60
    if (t // DAY_MS) % 4 == 2 and 1.0 <= h < 1.5:
        v *= 0.45       # compressão: queda abrupta e volta rápida
    return max(40, int(v))


def true_at(t):
    """Glicose "real" (é o que o glicosímetro mede)."""
    rnd = random.Random(t // FIVE)
    lt = time.localtime(t / 1000)
    h = lt.tm_hour + lt.tm_min / 60
    base = 140 + 45 * math.sin((h - 9) / 24 * 2 * math.pi) + 30 * math.sin(t / 3.6e6 / 2.3)
    day = t // 86400000
    # hipoglicemias reais com entrada e saída graduais (~40 min), como na fisiologia
    for active, start, end, target in ((day % 3 == 0, 3.0, 3.8, 58), (day % 5 == 1, 17.0, 17.5, 65)):
        if not active:
            continue
        ramp = 0.7
        if start - ramp <= h < start:
            w = (h - (start - ramp)) / ramp
        elif start <= h < end:
            w = 1.0
        elif end <= h < end + ramp:
            w = 1 - (h - end) / ramp
        else:
            w = 0.0
        base = base * (1 - w) + target * w
    return max(40, base + rnd.gauss(0, 3))  # ruído de sensor suavizado (realista)


def generated_treatments(now):
    """Trocas de sensor e glicosímetro (3x/dia) dos últimos 120 dias."""
    out = []
    first = sensor_start(now - 120 * DAY_MS)
    for st in range(first, now, SENSOR_PERIOD):
        out.append({'_id': f's{st}', 'eventType': 'Sensor Change', 'created_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(st / 1000))})
    day0 = (now // DAY_MS - 120) * DAY_MS
    for d in range(day0, now, DAY_MS):
        for hour in (10, 15, 22):  # UTC → 07:00, 12:00, 19:00 em Brasília
            t = d + hour * 60 * 60 * 1000
            if t < now:
                out.append({'_id': f'b{t}', 'eventType': 'BG Check', 'glucoseType': 'Finger', 'glucose': int(true_at(t)),
                            'created_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t / 1000))})
        # Insulina e carboidratos com totais conhecidos (horários em UTC → Brasília = UTC-3).
        # Basal do perfil 23,65 U/dia; temporária 0 U/h por 60 min às 23:00 (−0,7) e +50% por 30 min
        # às 10:00 (+0,275) → basal 23,225 U/dia. Bolus 4 + 6 + 5 + 1,5 + 2 SMB × 0,3 = 17,1 U.
        # Carboidratos 40 + 60 + 50 = 150 g em 3 registros. O bolus das 12:00 chega duplicado (2º uploader).
        for hour, minute, item in ((10, 0, {'eventType': 'Meal Bolus', 'insulin': 4, 'carbs': 40}),
                                   (15, 0, {'eventType': 'Meal Bolus', 'insulin': 6, 'carbs': 60}),
                                   (15, 0.3, {'eventType': 'Meal Bolus', 'insulin': 6, 'carbs': 60}),
                                   (22, 0, {'eventType': 'Meal Bolus', 'insulin': 5, 'carbs': 50}),
                                   (19, 0, {'eventType': 'Correction Bolus', 'insulin': 1.5}),
                                   (14, 0, {'eventType': 'Correction Bolus', 'insulin': 0.3, 'isSMB': True}),
                                   (14, 5, {'eventType': 'Correction Bolus', 'insulin': 0.3, 'isSMB': True}),
                                   (2, 0, {'eventType': 'Temp Basal', 'absolute': 0, 'rate': 0, 'duration': 60}),
                                   (13, 0, {'eventType': 'Temp Basal', 'percent': 50, 'duration': 30})):
            t = d + hour * 60 * 60 * 1000 + int(minute * 60 * 1000)
            if t < now:
                # como o xDrip manda: quem lançou e um uuid (os do loop não têm), sem local de aplicação
                who = {} if item.get('isSMB') or item['eventType'] == 'Temp Basal' else {'enteredBy': 'xdrip', 'uuid': f'u-{t}'}
                out.append({'_id': f'i{t}{item["eventType"][0]}', **item, **who, 'created_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t / 1000))})
    return sorted(out, key=lambda x: x['created_at'], reverse=True)


class Site(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Content-Security-Policy', CSP)
        super().end_headers()


class NS(BaseHTTPRequestHandler):
    empty = False

    def log_message(self, *a):
        pass

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE,OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Content-Length, X-Requested-With')

    def j(self, obj, code=200, last_modified=None):
        # Como o Nightscout: Last-Modified = leitura mais nova do resultado, sem Cache-Control,
        # e 304 para If-Modified-Since igual, mesmo que leituras mais antigas tenham sido apagadas
        if last_modified is not None:
            lm = time.strftime('%a, %d %b %Y %H:%M:%S GMT', time.gmtime(last_modified / 1000))
            if self.headers.get('If-Modified-Since') == lm:
                self.send_response(304)
                self.cors()
                self.send_header('Last-Modified', lm)
                self.end_headers()
                return
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.cors()
        if last_modified is not None:
            self.send_header('Last-Modified', lm)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(200)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def authed(self, q):
        return (q.get('secret', [''])[0] == SECRET_HASH or self.headers.get('Authorization') in ('Bearer JWT-OK', 'Bearer JWT-CARE')
                or self.headers.get('api-secret') == SECRET_HASH)

    def route(self, method):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        p = u.path
        LOG.append({'method': method, 'path': p, 'query': u.query, 'auth': self.headers.get('Authorization')})
        if p == '/__log':
            return self.j(LOG)
        if p == '/__control':
            stale = int(q.get('stale', ['0'])[0] or 0)
            CONTROL['stale'] = 40 if stale == 1 else stale
            CONTROL['slow'] = float(q.get('slow', ['0'])[0] or 0)
            CONTROL['oldDelete'] = q.get('oldDelete', ['0'])[0] == '1'
            CONTROL['noLoop'] = q.get('noLoop', ['0'])[0] == '1'
            CONTROL['loopStopped'] = q.get('loopStopped', ['0'])[0] == '1'
            CONTROL['late'] = q.get('late', ['0'])[0] == '1'
            CONTROL['bump'] = q.get('bump', ['0'])[0] == '1'
            CONTROL['lateBolus'] = q.get('lateBolus', ['0'])[0] == '1'  # bolus de 2 U há 2 min, que chegou depois
            gap = q.get('gap', ['0'])[0]  # 1: sem as leituras de 70 e 65 min atrás (buraco de 15 min); A-B: sem as de A a B min atrás
            CONTROL['gap'] = (60, 75) if gap == '1' else tuple(int(v) for v in gap.split('-')) if '-' in gap else False
            CONTROL['noCarbs'] = q.get('noCarbs', ['0'])[0] == '1'  # bolus sem carboidratos registrados
            CONTROL['history'] = float(q.get('history', ['0'])[0] or 0)  # N: leituras só dos últimos N dias (sem histórico para as curvas parecidas)
            CONTROL['at'] = int(q.get('at', ['0'])[0] or 0)  # relógio parado (ms), para o teste não depender da hora
            return self.j(CONTROL)
        if p.startswith('/api/v2/authorization/request/'):
            # como o Nightscout: o JWT vem com as permissões dos papéis do subject
            if p.endswith(TOKEN):
                return self.j({'token': 'JWT-OK', 'exp': now_ms() / 1000 + 3600, 'permissionGroups': [['*:*:read']]})
            if p.endswith(CARE_TOKEN):
                return self.j({'token': 'JWT-CARE', 'exp': now_ms() / 1000 + 3600, 'permissionGroups': [['*:*:read'], ['api:treatments:create']]})
            return self.j({}, 401)
        if not self.authed(q):
            return self.j({'status': 401, 'message': 'Unauthorized'}, 401)

        now = (CONTROL['at'] or now_ms()) // FIVE * FIVE - CONTROL['stale'] * 60 * 1000 - (FIVE if CONTROL['late'] else 0)
        bump = CONTROL['bump']
        in_gap = (lambda t: bool(CONTROL['gap']) and now - CONTROL['gap'][1] * 60 * 1000 < t < now - CONTROL['gap'][0] * 60 * 1000)
        sgv = (lambda t: sgv_at(t) + (30 if bump and t == now else 0))
        if p.startswith('/api/v1/entries/mbg'):
            return self.j([])  # o glicosímetro chega pelos tratamentos (BG Check)
        if p.startswith('/api/v1/entries') and method == 'DELETE':
            # como no Nightscout: apagar exige api:entries:delete (aqui, só o API secret)
            if self.headers.get('Authorization') is not None:
                return self.j({'status': 401, 'message': 'Unauthorized'}, 401)
            spec = p.rsplit('/', 1)[-1]
            if not re.fullmatch(r'[0-9a-f]{24}', spec):
                return self.j({'status': 400, 'message': 'spec não é um _id'}, 400)
            if CONTROL['oldDelete']:
                # Nightscout ≤ 15.0.8 com leitura gravada com _id próprio: "OK", mas nada apagado
                return self.j({'n': 0, 'ok': 1})
            DELETED.add(spec)
            return self.j({'n': 1, 'deletedCount': 1, 'acknowledged': True})
        if p.startswith('/api/v1/entries'):
            if self.empty:
                return self.j([])
            if 'find[date][$gte]' not in q:
                n = int(q.get('count', ['10'])[0])
                # o mesmo _id das consultas por período: uma leitura apagada some daqui também
                return self.j([{'_id': f'{now - i * FIVE:023x}0', 'sgv': sgv(now - i * FIVE), 'date': now - i * FIVE, 'direction': 'SingleUp' if bump and i == 0 else 'Flat'}
                               for i in range(n) if not in_gap(now - i * FIVE) and f'{now - i * FIVE:023x}0' not in DELETED])
            if CONTROL['slow']:
                time.sleep(CONTROL['slow'])
            gte = (int(q['find[date][$gte]'][0]) + FIVE - 1) // FIVE * FIVE
            if CONTROL['history']:
                gte = max(gte, (now - int(CONTROL['history'] * 86400000)) // FIVE * FIVE)
            lte = min(int(q.get('find[date][$lte]', [now])[0]), now)  # sem $lte: até agora, como o Nightscout
            out = [{'_id': f'{t:023x}0', 'sgv': sgv(t), 'date': t, 'device': 'xDrip'} for t in range(gte, lte + 1, FIVE)]
            out += [{'_id': f'{t:023x}1', 'sgv': sgv_at(t), 'date': t + 30000, 'device': 'AAPS'} for t in range(gte, lte + 1, 12 * FIVE)]  # 2º uploader
            out = [e for e in out if e['_id'] not in DELETED and not in_gap(e['date'])]
            return self.j(sorted(out, key=lambda e: -e['date']), last_modified=max((e['date'] for e in out), default=None))
        if p == '/api/v1/status.json':
            return self.j({'status': 'ok', 'version': '15.0.3', 'settings': {'units': 'mg/dl', 'thresholds': {
                'bgHigh': 260, 'bgTargetTop': 180, 'bgTargetBottom': 80, 'bgLow': 55}}})
        if p == '/api/v1/verifyauth':
            return self.j({'message': {'canRead': True, 'canWrite': self.headers.get('Authorization') is None}})
        if p == '/api/v1/devicestatus.json':
            at = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now / 1000))
            if CONTROL['noLoop']:  # só o celular com o app do sensor, sem loop
                return self.j([{'device': 'xDrip', 'created_at': at, 'uploader': {'battery': 64}}])
            # o mais novo e, como o AAPS, um a cada 5 min antes dele (a previsão de 30 min atrás)
            older = [{'device': 'openaps://Pixel', 'created_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime((now - k * FIVE) / 1000)),
                      'openaps': {'suggested': {'deliverAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime((now - k * FIVE) / 1000)),
                                                'predBGs': {'IOB': [sgv(now - k * FIVE) - i for i in range(37)]}}}} for k in range(1, 8)]
            return self.j([{'device': '<b onmouseover=alert(1)>Pixel</b>', 'created_at': at, 'uploader': {'battery': 55 if bump else 18},
                            'openaps': {'suggested': {'deliverAt': at, 'reason': 'temp 1.4 U/h' if bump else 'no temp required',
                                                      'predBGs': {'IOB': [sgv(now) + (2 * i if bump else -i) for i in range(37)]}}}}] + older)
        if p == '/api/v3/devicestatus':
            # API v3 só com data e aparelho (uso do loop no relatório): status do loop a cada 5 min,
            # menos das 05:00 às 06:00 UTC (parada de 1 h por dia), e o do xDrip a cada 15 min
            iso_ms = lambda v: int(datetime.datetime.fromisoformat(v.replace('Z', '+00:00')).timestamp() * 1000)
            gte = q.get('created_at$gte', [None])[0]
            gt = q.get('created_at$gt', [None])[0]
            lt = min(iso_ms(q['created_at$lt'][0]), now + 1)
            first = iso_ms(gte) if gte else iso_ms(gt) + 1
            limit = int(q.get('limit', ['1000'])[0])
            stamp = lambda t: time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(t / 1000))
            docs = []
            for t in range((first + FIVE - 1) // FIVE * FIVE, lt, FIVE):
                if not CONTROL['noLoop'] and time.gmtime(t / 1000).tm_hour != 5:
                    docs.append({'created_at': stamp(t), 'date': t, 'device': 'openaps://Pixel'})
                if t % (3 * FIVE) == 0:
                    docs.append({'created_at': stamp(t + 1000), 'date': t + 1000, 'device': 'xDrip-LibreReceiver'})
            docs = [d for d in docs if first <= d['date'] < lt]
            docs.sort(key=lambda d: d['created_at'])
            return self.j({'status': 200, 'result': docs[:limit]})
        if p == '/api/v2/properties':
            return self.j({'iob': {'iob': 3.5 if bump else 1.25}, 'cob': {'cob': 40 if bump else 12}, 'basal': {'current': {'totalbasal': 1.4 if bump else 0.85}}, **({} if CONTROL['noLoop'] else {'cage': {'found': True, 'age': 50}}),
                           **({'loop': {'lastLoop': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now / 1000 - 45 * 60))}} if CONTROL['loopStopped'] else {})})
        if p == '/api/v2/properties/dbsize':
            return self.j({'dbsize': {'dataPercentage': 42}})
        if p == '/api/v1/profile.json':
            # dois registros, o mais recente primeiro (como o Nightscout): o atual vale desde 3 dias
            # atrás e foi salvo há 1 dia; o anterior, igual mas com outra sensibilidade, valia antes
            iso = lambda ms: time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(ms / 1000))
            tz = os.environ.get('MOCK_TZ', 'America/Sao_Paulo')
            return self.j([{'defaultProfile': 'Padrão', 'startDate': iso(now - 3 * 86400000), 'created_at': iso(now - 86400000), 'store': {'Padrão': {
                'units': 'mg/dl', 'dia': 5, 'timezone': tz,
                'sens': [{'time': '00:00', 'value': 45}], 'carbratio': [{'time': '00:00', 'value': 12}],
                'basal': [{'time': '00:00', 'value': 0.8}, {'time': '06:30', 'value': 1.1}, {'time': '22:00', 'value': 0.7}]}}},
                {'defaultProfile': 'Padrão', 'startDate': '2026-01-01T00:00:00Z', 'created_at': '2026-01-01T00:00:00Z', 'store': {'Padrão': {
                'units': 'mg/dl', 'dia': 5, 'timezone': tz,
                'sens': [{'time': '00:00', 'value': 50}], 'carbratio': [{'time': '00:00', 'value': 12}],
                'basal': [{'time': '00:00', 'value': 0.8}, {'time': '06:30', 'value': 1.1}, {'time': '22:00', 'value': 0.7}]}}}])
        if p.startswith('/api/v1/treatments'):
            # como o Nightscout: gravar exige api:treatments:create (papel careportal), apagar,
            # api:treatments:delete (aqui, só o API secret)
            auth = self.headers.get('Authorization')
            if (method == 'POST' and auth == 'Bearer JWT-OK') or (method == 'DELETE' and auth is not None):
                return self.j({'status': 401, 'message': 'Unauthorized'}, 401)
            if method == 'POST':
                body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
                body['_id'] = f't{len(TREATMENTS) + 1}'
                TREATMENTS.insert(0, body)
                return self.j([body])
            if method == 'DELETE':
                tid = p.rsplit('/', 1)[-1]
                TREATMENTS[:] = [t for t in TREATMENTS if t['_id'] != tid]
                return self.j({'n': 1})
            if 'find[created_at][$gte]' in q:  # consulta de período (insulina, trocas de sensor, glicosímetro)
                gte = q['find[created_at][$gte]'][0]
                lte = q.get('find[created_at][$lte]', ['9999'])[0]
                lt = q.get('find[created_at][$lt]', ['9999'])[0]
                kind = q.get('find[eventType]', [None])[0]
                who = q.get('find[enteredBy]', [None])[0]
                count = int(q.get('count', ['100000'])[0])
                stamp = lambda s: time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now / 1000 - s))
                extra = [{'_id': 'bump', 'eventType': 'Meal Bolus', 'insulin': 3, 'carbs': 40, 'created_at': stamp(60)}] if bump else []
                # Correção de 1 U há 1 h, a qualquer hora: hoje e o gráfico de insulina ao vivo sempre têm
                # um bolus (às 03:00 as refeições de hoje ainda não aconteceram)
                # (MOCK_NO_RECENT=1 tira essa correção, para ver o Tempo real sem insulina agindo)
                if not NO_RECENT:
                    extra.append({'_id': 'recent', 'eventType': 'Correction Bolus', 'insulin': 1, 'enteredBy': 'xdrip', 'uuid': 'u-recent', 'created_at': stamp(60 * 60)})
                if CONTROL['lateBolus']:
                    extra.append({'_id': 'latebolus', 'eventType': 'Correction Bolus', 'insulin': 2, 'created_at': stamp(2 * 60)})
                if BOLUS_ONLY:
                    extra = [{'_id': 'only', 'eventType': 'Correction Bolus', 'insulin': BOLUS_ONLY[1], 'created_at': stamp(BOLUS_ONLY[0] * 60)}]
                    extra += [t for t in generated_treatments(now) if 'insulin' not in t and t['eventType'] != 'Temp Basal']
                # os gravados pelo app também (local de aplicação, registros do Careportal)
                posted = [t for t in TREATMENTS if 'created_at' in t]
                out = [t for t in posted + (extra if BOLUS_ONLY else extra + generated_treatments(now))
                       if gte <= t['created_at'] <= lte and t['created_at'] < lt and (kind is None or t.get('eventType') == kind)
                       and (who is None or t.get('enteredBy') == who)]
                out.sort(key=lambda t: t['created_at'], reverse=True)  # do mais recente, como o Nightscout
                if CONTROL['noCarbs']:
                    out = [{k: v for k, v in t.items() if k != 'carbs'} for t in out if 'insulin' in t or 'carbs' not in t]
                return self.j(out[:count])
            return self.j(TREATMENTS)
        return self.j([])

    def do_GET(self):
        self.route('GET')

    def do_POST(self):
        self.route('POST')

    def do_DELETE(self):
        self.route('DELETE')


class EmptyNS(NS):
    empty = True


if __name__ == '__main__':
    if not os.path.isfile(os.path.join(DIST, 'index.html')):
        sys.exit(f'{DIST}/index.html não existe: rode ./build.sh dist antes')
    threading.Thread(target=ThreadingHTTPServer(('localhost', 8788), NS).serve_forever, daemon=True).start()
    threading.Thread(target=ThreadingHTTPServer(('localhost', 8789), EmptyNS).serve_forever, daemon=True).start()
    print('site: http://127.0.0.1:8787  |  Nightscout: http://localhost:8788 (vazio: 8789)')
    ThreadingHTTPServer(('127.0.0.1', 8787), partial(Site, directory=DIST)).serve_forever()
