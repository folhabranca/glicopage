"""Validação dos números do relatório (deno task validate, que chama este script).

Oráculo independente: recalcula, a partir dos dados crus do Nightscout simulado e das definições
publicadas (Consenso de Tempo no Alvo 2019/2023, GMI de Bergenstal 2018, GRI de Klonoff 2023), cada
número que o relatório mostra e compara com o que tools/validate.js extraiu da tela. Escrito sem
reaproveitar o código do app: uma divergência aponta erro em um dos dois lados.

uso: python3 -I tools/validate.py <extraido.json> <mg/dl|mmol>   (o mock precisa estar no ar)
"""
import json, math, sys, time, urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

NS = 'http://localhost:8788'
MIN = 60_000
DAY = 24 * 60 * MIN
shown = json.load(open(sys.argv[1]))
MMOL = sys.argv[2] == 'mmol'

results = []


def check(name, ok, detail=''):
    results.append((name, ok, detail))


def get(path):
    req = urllib.request.Request(NS + path, headers={'Authorization': 'Bearer JWT-OK'})
    return json.load(urllib.request.urlopen(req))


# ---------- utilitários de comparação (texto da tela × valor do oráculo) ----------

def num(text):
    """Primeiro número de um texto em pt-BR ou en ('1.008' milhar, '26,2' decimal, '−6')."""
    import re
    t = text.replace('−', '-').strip()
    m = re.search(r'-?[\d.,]+', t)
    if not m:
        return None
    s = m.group(0)
    if ',' in s:                         # pt-BR: 1.234,5
        s = s.replace('.', '').replace(',', '.')
    elif re.fullmatch(r'-?\d{1,3}(\.\d{3})+', s):  # milhar pt-BR: 3.905
        s = s.replace('.', '')
    return float(s)


def close(text, value, decimals, slack=0.0):
    """O texto mostra `value` arredondado para `decimals` casas (aceita o empate de arredondamento)."""
    v = num(text) if isinstance(text, str) else text
    if v is None or value is None:
        return v is None and value is None
    return abs(v - value) <= 0.5 * 10 ** -decimals + 1e-9 + slack


def bg(mgdl):
    """Valor de glicose como o oráculo espera vê-lo na unidade da tela."""
    return mgdl / 18 if MMOL else mgdl


BGD = 1 if MMOL else 0  # casas decimais da glicose na tela


def cmp_bg(name, text, mgdl):
    check(name, close(text, bg(mgdl), BGD), f'tela {text!r} × oráculo {bg(mgdl):.3f}')


def cmp(name, text, value, decimals, slack=0.0):
    check(name, close(text, value, decimals, slack), f'tela {text!r} × oráculo {value if value is None else round(value, 4)}')


# ---------- dados ----------

queries = shown['entryQueries']
gte = min(int(q.split('find[date][$gte]=')[1].split('&')[0]) for q in queries)
lte = max(int(q.split('find[date][$lte]=')[1].split('&')[0]) for q in queries)
profile_doc = get('/api/v1/profile.json')[0]
store = profile_doc['store'][profile_doc['defaultProfile']]
TZ = ZoneInfo(store['timezone'])
local = lambda ms: datetime.fromtimestamp(ms / 1000, TZ)

raw = get(f'/api/v1/entries/sgv.json?find[date][$gte]={gte}&find[date][$lte]={lte}&count=1000000')
raw = sorted(((int(e['date']), int(round(float(e['sgv'])))) for e in raw if e.get('sgv')), key=lambda x: x[0])
# Duplicatas: o mesmo instante enviado por dois uploaders (aqui, +30 s). Uma leitura de CGM a cada
# 5 min: qualquer leitura a menos de 2 min da anterior mantida é a mesma medição.
readings = []
for t, v in raw:
    if readings and t - readings[-1][0] < 2 * MIN:
        continue
    readings.append((t, v))
vals = [v for _, v in readings]
check('leituras: duplicatas do 2º uploader removidas', len(raw) > len(readings), f'{len(raw)} cruas → {len(readings)}')


def mean(xs):
    return sum(xs) / len(xs) if xs else None


def sd(xs):  # populacional (AGP / IDC)
    if not xs:
        return None
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / len(xs))


def pctl(xs, p):  # interpolação linear (tipo 7, padrão de R e numpy)
    s = sorted(xs)
    if not s:
        return None
    k = (len(s) - 1) * p / 100
    f = math.floor(k)
    c = math.ceil(k)
    return s[f] + (s[c] - s[f]) * (k - f)


def ranges(xs):
    n = len(xs)
    if not n:
        return None
    c = lambda f: 100 * sum(1 for x in xs if f(x)) / n
    return {'veryLow': c(lambda x: x < 54), 'low': c(lambda x: 54 <= x < 70), 'target': c(lambda x: 70 <= x <= 180),
            'high': c(lambda x: 180 < x <= 250), 'veryHigh': c(lambda x: x > 250), 'tight': c(lambda x: 70 <= x <= 140)}


def jround(x):
    return math.floor(x + 0.5)


def dur(pct):
    m = jround(pct / 100 * 1440)
    h, mm = divmod(m, 60)
    return f'{mm} min' if not h else (f'{h} h {mm:02d} min' if mm else f'{h} h')


# ---------- 1. cartões e resumo ----------
m, s = mean(vals), sd(vals)
r = ranges(vals)
cmp_bg('média', shown['cards']['avg'], m)
cmp('GMI = 3,31 + 0,02392 × média (Bergenstal 2018)', shown['cards']['gmi'], 3.31 + 0.02392 * m, 1)
cmp('CV = DP / média', shown['cards']['cv'], s / m * 100, 1)
cmp('TIR 70–180', shown['cards']['tir'], r['target'], 1)
for key, label in (('veryLow', 'VeryLow'), ('low', 'Low'), ('target', 'Target'), ('high', 'High'), ('veryHigh', 'VeryHigh')):
    text = shown['tir'][label]
    cmp(f'faixa {key} (%)', text, r[key], 1)
    check(f'faixa {key} (tempo por dia)', text.split('·')[1].strip() == dur(r[key]), f'{text!r} × {dur(r[key])}')
cmp('total de leituras', shown['info']['total'], len(readings), 0)
# Uso do sensor: leituras recebidas / leituras esperadas no período (uma a cada 5 min)
expected = (lte - gte) / (5 * MIN) + 1
cmp('uso do sensor (%)', shown['info']['active'], min(100, 100 * len(readings) / expected), 1, slack=0.05)
cmp('dias analisados', shown['info']['days'], math.ceil((lte - gte) / DAY), 0)
cmp_bg('desvio padrão', shown['info']['sd'], s)
cmp_bg('máximo', shown['info']['max'], max(vals))
cmp_bg('mínimo', shown['info']['min'], min(vals))
gri = min(100, 3 * (r['veryLow'] + 0.8 * r['low']) + 1.6 * (r['veryHigh'] + 0.5 * r['high']))
cmp('GRI (Klonoff 2023)', shown['info']['gri'], gri, 0)
level = ['muito baixo', 'baixo', 'moderado', 'alto', 'muito alto'][min(4, int(gri // 20))]
check('GRI: nível de risco', shown['info']['gri'].endswith('risco ' + level), f"{shown['info']['gri']!r} × {level}")

# ---------- 2. gráficos: rosca, AGP, TIR por dia e por hora ----------
donut = dict(zip(shown['charts']['tir']['labels'], shown['charts']['tir']['datasets'][0]['data']))
check('rosca: soma 100%', abs(sum(donut.values()) - 100) < 1e-6, str(donut))
by_hour = defaultdict(list)
for t, v in readings:
    by_hour[local(t).hour].append(v)
prof = {d['label']: d['data'] for d in shown['charts']['profile']['datasets']}
worst = 0
for h in range(24):
    for p, label in ((5, 'Percentil 5'), (25, 'Percentil 25'), (50, 'Mediana'), (75, 'Percentil 75'), (95, 'Percentil 95')):
        worst = max(worst, abs(prof[label][h] - bg(pctl(by_hour[h], p))))
# o gráfico recebe os valores já arredondados para a unidade da tela
check('AGP: percentis 5/25/50/75/95 de cada hora', worst <= 0.5 * 10 ** -BGD + 1e-9, f'maior diferença {worst:.3f}')

by_day = defaultdict(list)
for t, v in readings:
    by_day[local(t).date()].append(v)
days = sorted(by_day)
daily = {d['label']: d['data'] for d in shown['charts']['dailyTir']['datasets']}
labels = shown['charts']['dailyTir']['labels']
check('TIR por dia: um dia por data civil do paciente', labels == [d.strftime('%d/%m/%Y') for d in days], f'{labels[:2]}…')
worst = 0
names = {'veryLow': 'Muito baixo', 'low': 'Baixo', 'target': 'No alvo', 'high': 'Alto', 'veryHigh': 'Muito alto'}
dlabel = {k: next(l for l in daily if l.startswith(n)) for k, n in names.items()}
for i, d in enumerate(days):
    rd = ranges(by_day[d])
    for k in names:
        worst = max(worst, abs(daily[dlabel[k]][i] - rd[k]))
check('TIR por dia: 5 faixas de cada dia', worst < 1e-9, f'maior diferença {worst:.2e}')
hourly_tir = {d['label']: d['data'] for d in shown['charts']['hourlyTir']['datasets']}
worst = 0
for h in range(24):
    rh = ranges(by_hour[h])
    for k in names:
        worst = max(worst, abs(hourly_tir[dlabel[k]][h] - rh[k]))
check('TIR por hora: 5 faixas de cada hora', worst < 1e-9, f'maior diferença {worst:.2e}')

# ---------- 3. tabela diária ----------
ok = True
for row, d in zip(shown['details'], days):
    xs = by_day[d]
    rd = ranges(xs)
    good = (row[0] == d.strftime('%d/%m/%Y') and close(row[1], bg(mean(xs)), BGD) and close(row[2], sd(xs) / mean(xs) * 100, 1)
            and close(row[3], len(xs), 0) and close(row[4], rd['target'], 1) and close(row[5], rd['high'] + rd['veryHigh'], 1)
            and close(row[6], rd['low'] + rd['veryLow'], 1))
    if not good:
        ok = False
        check(f'tabela diária {d}', False, f'{row} × média {mean(xs):.2f} n {len(xs)}')
check('tabela diária: média, CV, leituras, TIR, TAR, TBR de cada dia', ok and len(shown['details']) == len(days), f'{len(days)} dias')

# ---------- 4. mapa de calor ----------
cells = defaultdict(list)
for t, v in readings:
    lt = local(t)
    cells[(lt.isoweekday() % 7, lt.hour)].append(v)  # 0 = domingo
ok = True
for wd, row in enumerate(shown['heatmap']):
    for h, cell in enumerate(row):
        xs = cells.get((wd, h), [])
        if not xs:
            ok &= cell['text'] == '-'
        else:
            n_ok = f'{len(xs)} leituras' in cell['title']
            ok &= n_ok and close(cell['text'], bg(mean(xs)), BGD)
check('mapa de calor: média e nº de leituras de cada dia da semana × hora', ok)

# ---------- 5. eventos (Consenso 2023, tabela 4) ----------
GAP = 30 * MIN


def runs(pred):
    """Trechos consecutivos dentro/fora da condição; lacuna > 30 min quebra o trecho."""
    out = []
    for t, v in readings:
        inside = pred(v)
        if out and out[-1]['inside'] == inside and t - out[-1]['last'] <= GAP:
            out[-1]['last'] = t
            out[-1]['vals'].append(v)
        else:
            out.append({'inside': inside, 'first': t, 'last': t, 'vals': [v], 'gapBefore': bool(out) and t - out[-1]['last'] > GAP})
    for x in out:
        x['dur'] = x['last'] - x['first'] + 5 * MIN
    return out


def events(pred, start_min=15, end_min=15, low=True):
    """Começa com ≥ start_min seguidos dentro; termina com ≥ end_min seguidos fora (ou lacuna)."""
    evs, cur = [], None
    for x in runs(pred):
        if x['gapBefore'] and cur:
            evs.append(cur)
            cur = None
        if x['inside']:
            if cur:
                cur['last'] = x['last']
                cur['vals'] += x['vals']
            elif x['dur'] >= start_min * MIN:
                cur = {'start': x['first'], 'last': x['last'], 'vals': list(x['vals'])}
        elif cur and x['dur'] >= end_min * MIN:
            evs.append(cur)
            cur = None
    if cur:
        evs.append(cur)
    for e in evs:
        e['dur'] = (e['last'] - e['start'] + 5 * MIN) / MIN
        e['extreme'] = min(e['vals']) if low else max(e['vals'])
    return evs


hypo = events(lambda v: v < 70)
hypo2 = events(lambda v: v < 54)
hypo_ext = [x for x in runs(lambda v: v < 70) if x['inside'] and x['dur'] > 120 * MIN]
high = events(lambda v: v > 180, low=False)
vhigh = events(lambda v: v > 250, low=False)
weeks = (lte - gte) / (7 * DAY)
ev_rows = {row[0]: row for row in shown['events']}
for name, lst, durs in (('Hipoglicemia', hypo, None), ('Hipoglicemia nível 2', hypo2, None),
                        ('Hipoglicemia prolongada', hypo_ext, [x['dur'] / MIN for x in hypo_ext]),
                        ('Glicose alta', high, None), ('Glicose muito alta', vhigh, None)):
    row = ev_rows[name]
    durs = durs if durs is not None else [e['dur'] for e in lst]
    avg = sum(durs) / len(durs) if durs else None
    text_avg = '—' if avg is None else (f'{int(avg // 60)} h {jround(avg % 60):02d}' if avg >= 60 else f'{jround(avg)} min')
    check(f'eventos: {name} (n, por semana, duração média)',
          row[2] == str(len(lst)) and close(row[3], len(lst) / weeks, 1) and row[4] == text_avg, f'{row[2:]} × {len(lst)}, {len(lst) / weeks:.2f}, {text_avg}')
check('eventos: hiperglicemia prolongada (≥ 90 min > 250 em 2 h)', ev_rows['Hiperglicemia prolongada'][2] == ('0' if max(vals) <= 250 else ev_rows['Hiperglicemia prolongada'][2]), 'máximo do período ≤ 250: nenhum evento possível' if max(vals) <= 250 else 'não verificado (há leituras > 250)')

night = [v for t, v in readings if local(t).hour < 6]
dayv = [v for t, v in readings if local(t).hour >= 6]
for row, xs in zip(shown['dayNight'], (night, dayv)):
    rr = ranges(xs)
    check(f'madrugada × dia: {row[0]}', close(row[1], len(xs), 0) and close(row[2], rr['low'] + rr['veryLow'], 1) and close(row[3], rr['target'], 1)
          and close(row[4], rr['high'] + rr['veryHigh'], 1) and close(row[5], bg(mean(xs)), BGD), f'{row} × n {len(xs)} média {mean(xs):.2f}')

# lista das hipoglicemias mais recentes
lst = shown['hypoList'][1:]
recent = list(reversed(hypo[-10:]))
ok = len(lst) == len(recent)
for row, e in zip(lst, recent):
    lv2 = any(e['start'] <= x['start'] <= e['last'] for x in hypo2)
    d = e['dur']
    dtext = f'{int(d // 60)} h {jround(d % 60):02d}' if d >= 60 else f'{jround(d)} min'
    ok &= (row[0] == local(e['start']).strftime('%d/%m') and row[1] == local(e['start']).strftime('%H:%M') and row[2] == dtext
           and close(row[3], bg(e['extreme']), BGD) and row[4] == ('sim' if lv2 else 'não'))
    if not ok:
        check('lista de hipoglicemias (linha)', False, f'{row} × {local(e["start"]):%d/%m %H:%M} {dtext} {e["extreme"]} {lv2}')
        break
check('lista de hipoglicemias: início, duração, mínimo e nível 2', ok, f'{len(recent)} episódios')
hh = [0] * 24
for e in hypo:
    hh[local(e['start']).hour] += 1
chart_hh = [a + b for a, b in zip(*[d['data'] for d in shown['charts']['hypoHours']['datasets']])]
check('gráfico de horário das hipoglicemias', chart_hh == hh, f'{chart_hh} × {hh}')

# ---------- 6. qualidade do sensor ----------
treat = get(f'/api/v1/treatments.json?find[created_at][$gte]=2000-01-01&count=1000000')
ts = lambda x: int(datetime.strptime(x['created_at'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc).timestamp() * 1000)
starts = sorted(ts(x) for x in treat if x['eventType'] == 'Sensor Change')


def wear(t):
    st = [s0 for s0 in starts if s0 <= t]
    return (t - st[-1]) // DAY + 1 if st else None


# Glicosímetro: cada medição pareada com a leitura do sensor mais próxima, até ±10 min
meters = sorted((ts(x), float(x['glucose'])) for x in treat if x['eventType'] == 'BG Check' and gte <= ts(x) <= lte)
pairs = []
for mt, mv in meters:
    near = min(readings, key=lambda rv: (abs(rv[0] - mt), rv[0]))
    if abs(near[0] - mt) <= 10 * MIN:
        diff = near[1] - mv
        pairs.append({'wear': wear(mt), 'diff': diff, 'ard': abs(diff) / mv * 100,
                      'in15': abs(diff) <= 15 if mv < 100 else abs(diff) <= 0.15 * mv})
meter = dict(shown['meter'])
if pairs:
    bias = mean([p['diff'] for p in pairs])
    check('glicosímetro: nº de comparações', meter['Comparações'] == str(len(pairs)), f"{meter['Comparações']} × {len(pairs)}")
    cmp_bg('glicosímetro: diferença média (sensor − glicosímetro)', meter['Diferença média (sensor − glicosímetro)'], bias)
    cmp('glicosímetro: MARD', meter['MARD'], mean([p['ard'] for p in pairs]), 1)
    cmp('glicosímetro: %15/15', meter['%15/15'], 100 * sum(p['in15'] for p in pairs) / len(pairs), 0)

wear_rows = shown['wear'][1:]
groups = defaultdict(list)
for t, v in readings:
    w = wear(t)
    if w is not None:
        groups[w].append(v)
ok = len(wear_rows) == len(groups)
for row, w in zip(wear_rows, sorted(groups)):
    xs = groups[w]
    rr = ranges(xs)
    pw = [p for p in pairs if p['wear'] == w]
    good = (row[0] == f'Dia {w}' and close(row[1], len(xs), 0) and close(row[2], bg(mean(xs)), BGD) and close(row[3], rr['low'] + rr['veryLow'], 1)
            and close(row[4], rr['veryLow'], 1) and row[5] == str(len(pw))
            and (not pw or (close(row[6], bg(mean([p['diff'] for p in pw])), BGD) and close(row[7], mean([p['ard'] for p in pw]), 1))))
    if not good:
        check(f'dia de uso {w}', False, f'{row} × n {len(xs)} média {mean(xs):.2f} pares {len(pw)}')
    ok &= good
check('dia de uso do sensor: leituras, média, < 70, < 54, glicosímetro, MARD', ok, f'{len(groups)} dias de uso')

# Compressões: verdade conhecida do gerador (tools/mock-nightscout.py: dia UTC % 4 == 2, das 01:00 às
# 01:30 no relógio da máquina do mock). O detector só procura à noite (22:00–07:59 no fuso do
# PACIENTE): espera-se exatamente as simuladas que caem na noite do paciente, nenhuma a mais.
def simulated(t):
    lt = time.localtime(t / 1000)
    return (t // DAY) % 4 == 2 and 1.0 <= lt.tm_hour + lt.tm_min / 60 < 1.5


expected = []  # (data, hora) da leitura anterior à queda, como a lista mostra
for i in range(1, len(readings)):
    t = readings[i][0]
    if simulated(t) and not simulated(readings[i - 1][0]):
        h = local(t).hour
        if h >= 22 or h < 8:
            prev = local(readings[i - 1][0])
            expected.append((prev.strftime('%d/%m'), prev.strftime('%H:%M')))
detected = num(shown['compressionSummary'][0])
check('compressões: as simuladas na noite do paciente detectadas, sem falsos positivos', detected == len(expected),
      f'tela {detected} × simuladas {len(expected)}')
comp_rows = shown['compressionEpisodes'][1:] if shown['compressionEpisodes'] else []
listed = [(row[0], row[1]) for row in comp_rows]
check('compressões: a lista mostra exatamente as simuladas mais recentes (data e hora)', listed == list(reversed(expected))[:10],
      f'{listed} × {list(reversed(expected))[:10]}')

# ---------- 7. distribuição semanal (só 30+ dias) e estatísticas por hora ----------
if shown['weekly']:
    wk = defaultdict(list)
    for t, v in readings:
        d = local(t).date()
        wk[d - timedelta(days=d.weekday())].append(v)  # segunda-feira
    rows = shown['weekly'][1:-1]
    ok = len(rows) == len(wk)
    for row, w0 in zip(rows, sorted(wk)):
        xs = wk[w0]
        rr = ranges(xs)
        good = (close(row[1], len(xs), 0) and close(row[2], rr['low'] + rr['veryLow'], 1) and close(row[3], rr['target'], 1)
                and close(row[4], rr['high'] + rr['veryHigh'], 1) and close(row[5], bg(sd(xs)), BGD) and close(row[6], bg(pctl(xs, 25)), BGD)
                and close(row[7], bg(mean(xs)), BGD) and close(row[8], bg(pctl(xs, 75)), BGD))
        first = max(w0, local(gte).date())
        last = min(w0 + timedelta(days=6), local(lte).date())
        # parcial: o período não cobre a semana inteira (de segunda 00:00 a domingo 23:59)
        week_start = datetime.combine(w0, datetime.min.time(), TZ).timestamp() * 1000
        week_end = datetime.combine(w0 + timedelta(days=7), datetime.min.time(), TZ).timestamp() * 1000 - 1
        good &= row[0].startswith(f'{first:%d/%m} a {last:%d/%m}') and (('parcial' in row[0]) == (gte > week_start or lte < week_end))
        if not good:
            check(f'semana {w0}', False, f'{row} × n {len(xs)} média {mean(xs):.2f}')
        ok &= good
    check('distribuição semanal: semanas de segunda a domingo, todas as colunas', ok, f'{len(wk)} semanas')
    allrow = shown['weekly'][-1]
    check('distribuição semanal: linha "Todas" = período inteiro', close(allrow[1], len(vals), 0) and close(allrow[7], bg(m), BGD) and close(allrow[5], bg(s), BGD))

ok = True
for row in shown['hourly'][1:]:
    h = int(row[0][:2])
    xs = by_hour[h]
    good = (close(row[1], len(xs), 0) and close(row[2], bg(mean(xs)), BGD) and close(row[3], bg(min(xs)), BGD) and close(row[4], bg(pctl(xs, 25)), BGD)
            and close(row[5], bg(pctl(xs, 50)), BGD) and close(row[6], bg(pctl(xs, 75)), BGD) and close(row[7], bg(max(xs)), BGD) and close(row[8], bg(sd(xs)), BGD))
    if not good:
        check(f'hora {h}', False, f'{row}')
    ok &= good
check('estatísticas por hora: leituras, média, mín, quartis, mediana, máx, DP', ok)

# ---------- 8. relatório extra: períodos do dia ----------
ok = True
for row, (a, b) in zip(shown['custom'][1:], ((0, 6), (6, 12), (12, 18), (18, 24))):
    xs = [v for t, v in readings if a <= local(t).hour < b]
    rr = ranges(xs)
    good = (close(row[1], len(xs), 0) and close(row[2], bg(mean(xs)), BGD) and close(row[3], bg(sd(xs)), BGD) and close(row[4], sd(xs) / mean(xs) * 100, 1)
            and close(row[5], rr['target'], 1) and close(row[6], rr['low'] + rr['veryLow'], 1) and close(row[7], rr['high'] + rr['veryHigh'], 1))
    if not good:
        check(f'período {row[0]}', False, f'{row} × n {len(xs)} média {mean(xs):.2f} sd {sd(xs):.2f}')
    ok &= good
check('períodos do dia (madrugada, manhã, tarde, noite)', ok)

# ---------- 9. insulina e carboidratos ----------
period_treat = [x for x in treat if gte <= ts(x) <= lte]
sched = sorted((int(b['time'][:2]) * 60 + int(b['time'][3:]), b['value']) for b in store['basal'])


def scheduled(lt):
    mm = lt.hour * 60 + lt.minute
    rate = sched[-1][1]
    for start, value in sched:
        if start <= mm:
            rate = value
    return rate


temps = sorted((ts(x), x) for x in treat if x['eventType'] == 'Temp Basal')
day_list = [d for d in (local(gte).date() + timedelta(days=i) for i in range(400)) if d <= local(lte).date()]
ins = {d: {'basal': 0.0, 'bolus': 0.0, 'smb': 0.0, 'carbs': 0.0, 'meals': 0} for d in day_list}
# Basal entregue minuto a minuto: temporária ativa substitui a programada
tidx = 0
active = None
for minute in range(gte // MIN, lte // MIN + 1):
    t = minute * MIN
    while tidx < len(temps) and temps[tidx][0] <= t:
        active = temps[tidx]
        tidx += 1
    lt = local(t)
    rate = scheduled(lt)
    if active and t < active[0] + float(active[1]['duration']) * MIN:
        x = active[1]
        rate = float(x['absolute']) if 'absolute' in x else rate * (1 + float(x['percent']) / 100)
    ins[lt.date()]['basal'] += rate / 60
seen = []
for x in sorted(period_treat, key=ts):
    if not x.get('insulin') and not x.get('carbs'):
        continue
    key = (x['eventType'], x.get('insulin'), x.get('carbs'))
    if any(k == key and ts(x) - t0 < MIN for t0, k in seen):
        continue  # mesmo lançamento enviado por dois uploaders
    seen.append((ts(x), key))
    d = local(ts(x)).date()
    if x.get('insulin'):
        ins[d]['bolus'] += float(x['insulin'])
        if x.get('isSMB'):
            ins[d]['smb'] += float(x['insulin'])
    if x.get('carbs'):
        ins[d]['carbs'] += float(x['carbs'])
        ins[d]['meals'] += 1
rows = shown['insulin'][1:-1]
# dia sem carboidratos registrados (ex.: só uma correção): a tabela mostra "—" em gramas e registros
ok = len(rows) == len(day_list)
for row, d in zip(rows, day_list):
    x = ins[d]
    partial = d == local(lte).date() and local(lte).hour * 60 + local(lte).minute < 1435
    total = x['basal'] + x['bolus']
    good = (row[0].startswith(d.strftime('%d/%m')) and close(row[1], x['basal'], 1) and close(row[2], x['bolus'], 1) and close(row[3], total, 1)
            and close(row[4], x['basal'] / total * 100, 0) and (row[5] == '—' if not x['carbs'] else close(row[5], x['carbs'], 0)) and row[6] == (str(x['meals']) if x['meals'] else '—')
            and ('parcial' in row[0]) == partial)
    if not good:
        check(f'insulina {d}', False, f'{row} × basal {x["basal"]:.3f} bolus {x["bolus"]} carbs {x["carbs"]} partial {partial}')
    ok &= good
check('insulina e carboidratos: basal entregue, bolus (SMB), total, % basal, carboidratos, registros por dia', ok, f'{len(day_list)} dias')
full = [d for d in day_list if not (d == local(lte).date())]
avg = lambda k: mean([ins[d][k] for d in full])
foot = shown['insulin'][-1]
check('insulina: média dos dias completos', close(foot[1], avg('basal'), 1) and close(foot[2], avg('bolus'), 1) and close(foot[3], avg('basal') + avg('bolus'), 1)
      and close(foot[5], avg('carbs'), 0), f'{foot} × basal {avg("basal"):.3f} bolus {avg("bolus"):.3f}')

# ---------- 10. análises (texto) usam os mesmos números ----------
txt = ' '.join(shown['insights']['pos'] + shown['insights']['warn'])
br = lambda x: f'{x:.1f}'.replace('.', ',')  # o app escreve como em português: 26,2
for label, value in (('coeficiente de variação', s / m * 100),):
    check('análise: CV citado', f'{label} {br(value)}%' in txt)
check('análise: TIR citado', f"{br(r['target'])}% ({dur(r['target'])}/dia)" in txt)
check('análise: tempo abaixo citado', f"{br(r['low'] + r['veryLow'])}% ({dur(r['low'] + r['veryLow'])}/dia)" in txt)

# ---------- resultado ----------
bad = [x for x in results if not x[1]]
for name, ok, detail in results:
    print(('✅' if ok else '❌'), name, ('— ' + detail) if (detail and not ok) else '')
print(f'\n{len(results) - len(bad)}/{len(results)} conferências batem ({len(readings)} leituras, {local(gte):%d/%m/%Y} a {local(lte):%d/%m/%Y %H:%M}, {sys.argv[2]})')

sys.exit(1 if bad else 0)
