"""Gera app/js/data/foods-ibge.js: pratos prontos, lanches e salgados das Tabelas de Composição
Nutricional dos Alimentos Consumidos no Brasil (IBGE, POF 2008-2009), para completar a TACO.

Fonte: IBGE. Pesquisa de Orçamentos Familiares 2008-2009: tabelas de composição nutricional dos
alimentos consumidos no Brasil. Rio de Janeiro: IBGE, 2011. O PDF é público
(https://biblioteca.ibge.gov.br/visualizacao/livros/liv50002.pdf) e não fica no repositório.

uso:
    pdftotext -layout liv50002.pdf pof.txt
    python3 -I tools/ibge-import.py pof.txt > app/js/data/foods-ibge.js

Lê a Tabela 1 (energia, proteína, lipídios, carboidrato e fibra por 100 g, por alimento e forma de
preparo) e a Tabela 5 (de onde o IBGE tirou cada valor: TACO, NDSR/USDA ou receita), que vai em
`ibgeRef` para conferência. "-" (não informado) vira 0.

Curadoria (SELECTION abaixo): só pratos, massas, lanches, salgados e sopas que a TACO do app não
tem. Ficaram de fora:
  - repetições: itens do IBGE com os mesmos valores sob nomes diferentes viram um só (coxinha,
    quibe, rissole, croquete e enroladinho do IBGE são o mesmo "Croquette, beef"; pizza = pizza
    muçarela; calabresa = presunto; arrumadinho = feijão-tropeiro; galinha com arroz = galinhada;
    capeleti = ravióli; empada = empadão; cheese egg e cheese tudo = cheeseburger);
  - o que a TACO do app já tem (coxinha, pastel, empada, quibe, acarajé, vatapá, salpicão,
    feijoada, feijão tropeiro, yakisoba, macarrão à bolonhesa, arroz carreteiro, baião de dois...);
  - itens cuja fonte no IBGE não corresponde ao prato, o que daria carboidrato errado: torta
    salgada (torta de frutas secas "mincemeat"), bobó de camarão (creme de camarão, sem mandioca),
    pirão e tacacá (sopa de peixe), açaí com granola (sem a granola), macarrão ao molho branco
    (molho de mariscos) e os empanados/à milanesa (só acrescentam gordura à carne, sem a farinha);
  - versões light, diet e orgânicas, sucos, refrescos, vitaminas, cafés e itens de supermercado
    (lasanha e pizza prontas light, miojo).
Os nomes no app dizem o que o IBGE usou de fato (ex.: "Nhoque ao molho de queijo" é "Gnocchi,
cheese"; "Capeletti ou ravióli de carne ao sugo").
"""
import json
import re
import sys

NUM = r'(-|\d+(?:,\d+)?)'
ROW1 = re.compile(r'^(\d{7})\s+(.+?)\s{2,}(\d{1,2})\s+(.+?)\s{2,}' + r'\s+'.join([NUM] * 5) + r'\s*$')
ROW5 = re.compile(r'^(\d{7})\s+(.+?)\s{2,}(\d{1,2})\s+(.+?)\s{2,}(\d+)\s+(.+?)\s*$')

# (código IBGE, código da preparação, id, nome no app). 99 = "Não se aplica".
SELECTION = {
    'Pizzas e lanches': [
        ('8500915', 99, 'pizza_mucarela', 'Pizza de muçarela'),
        ('8500914', 99, 'pizza_calabresa', 'Pizza de calabresa ou presunto'),
        ('8500917', 99, 'pizza_portuguesa', 'Pizza portuguesa'),
        ('8500910', 99, 'calzone', 'Calzone de queijo e carne'),
        ('8500303', 99, 'hamburguer_lanche', 'Hambúrguer de lanchonete (pão e carne)'),
        ('8500304', 99, 'cheeseburger', 'X-burguer (cheeseburger)'),
        ('8500302', 99, 'cachorro_quente', 'Cachorro-quente'),
        ('8500313', 99, 'misto_quente', 'Misto-quente (pão, queijo e presunto)'),
        ('8500307', 99, 'bauru', 'Bauru'),
        ('8500308', 99, 'sanduiche_americano', 'Sanduíche americano'),
        ('8500315', 99, 'sanduiche_queijo', 'Sanduíche de queijo'),
        ('8500319', 99, 'sanduiche_mortadela', 'Sanduíche de mortadela'),
        ('8500323', 99, 'sanduiche_natural', 'Sanduíche natural de frango'),
        ('7802901', 5, 'nuggets', 'Nuggets de frango, fritos'),
    ],
    'Massas e molhos': [
        ('6503401', 2, 'macarrao_cozido', 'Macarrão cozido, sem molho'),
        ('6503401', 8, 'macarrao_tomate', 'Macarrão ao molho de tomate'),
        ('6503401', 10, 'macarrao_alho_oleo', 'Macarrão ao alho e óleo'),
        ('8500906', 99, 'canelone_carne', 'Canelone de carne'),
        ('8500907', 99, 'capeleti_carne', 'Capeletti ou ravióli de carne ao sugo'),
        ('8500905', 99, 'nhoque_queijo', 'Nhoque ao molho de queijo'),
        ('8500913', 99, 'panqueca_carne', 'Panqueca de carne com molho'),
        ('7702604', 99, 'almondegas_molho', 'Almôndegas ao molho de tomate'),
        ('7004801', 99, 'molho_tomate', 'Molho de tomate'),
        ('7004803', 99, 'catchup', 'Catchup'),
    ],
    'Pratos e acompanhamentos': [
        ('7705401', 99, 'estrogonofe_carne', 'Estrogonofe de carne (sem arroz)'),
        ('8502701', 99, 'risoto_frango', 'Risoto de frango'),
        ('8506301', 99, 'galinhada', 'Galinhada'),
        ('8508301', 99, 'vaca_atolada', 'Vaca atolada'),
        ('8571110', 99, 'carne_batata', 'Carne refogada com batata ou mandioca'),
        ('8571111', 99, 'carne_legumes', 'Carne refogada com legumes'),
        ('8571112', 99, 'frango_batata', 'Frango refogado com batata ou mandioca'),
        ('8571113', 99, 'frango_legumes', 'Frango refogado com legumes'),
        ('8505201', 99, 'charuto_repolho', 'Charuto de repolho'),
        ('8505401', 99, 'arroz_grega', 'Arroz à grega'),
        ('8570107', 99, 'arroz_feijao', 'Arroz com feijão (misturados)'),
        ('8507001', 99, 'tutu_feijao', 'Tutu de feijão'),
        ('6503501', 99, 'pure_batata', 'Purê de batata'),
        ('8506001', 99, 'farofa_banana', 'Farofa de banana'),
        ('8506801', 99, 'quiche', 'Quiche lorraine'),
        ('8506901', 99, 'sufle_espinafre', 'Suflê de espinafre'),
        ('8505801', 99, 'cuscuz_paulista', 'Cuscuz paulista'),
        ('8504201', 99, 'sushi', 'Sushi (arroz, peixe e legumes)'),
    ],
    'Pratos regionais': [
        ('8506401', 99, 'moqueca_baiana', 'Moqueca de peixe baiana'),
        ('8507101', 99, 'moqueca_capixaba', 'Moqueca de peixe capixaba'),
        ('8507201', 99, 'manicoba', 'Maniçoba'),
        ('8505701', 99, 'caruru', 'Caruru'),
        ('8507401', 99, 'arroz_cuxa', 'Arroz de cuxá'),
        ('8507501', 99, 'angu_baiana', 'Angu à baiana'),
        ('8506701', 99, 'quibebe', 'Quibebe'),
        ('8500213', 99, 'pacoca_carne_sol', 'Paçoca de carne de sol'),
    ],
    'Salgados e pratos prontos': [
        ('8500207', 99, 'croquete_carne', 'Croquete ou rissole de carne'),
        ('8505901', 99, 'empadao_frango', 'Empadão de frango'),
        ('8500223', 99, 'esfirra_carne', 'Esfirra de carne'),
        ('8500226', 99, 'esfirra_frango', 'Esfirra de frango'),
        ('8500224', 99, 'esfirra_queijo', 'Esfirra de queijo'),
        ('8500232', 99, 'bolinho_bacalhau', 'Bolinho de bacalhau'),
        ('8500228', 99, 'bolinho_mandioca', 'Bolinho de mandioca recheado'),
    ],
    'Sopas e caldos': [
        ('7801407', 99, 'canja', 'Canja de galinha'),
        ('8504501', 99, 'sopa_legumes_carne', 'Sopa de legumes com carne'),
        ('8507301', 99, 'caldo_verde', 'Caldo verde'),
        ('8503203', 99, 'caldo_feijao', 'Caldo de feijão'),
    ],
}


def parse(text):
    """Tabela 1: a 1ª ocorrência de cada (código, preparação) com 5 números; Tabela 5: a fonte."""
    lines = text.split('\n')
    start = next(i for i, l in enumerate(lines) if 'Tabela 1 - Energia, macronutrientes e fibra na composição' in l)
    end = next(i for i, l in enumerate(lines) if i > start and 'Tabela 2 - Gorduras' in l)
    table1, table5 = {}, {}
    for line in lines[start:end]:
        m = ROW1.match(line)
        if m:
            code, name, prep, prep_name, *values = m.groups()
            table1.setdefault((code, int(prep)), (name.strip(), prep_name.strip(), values))
    t5 = next(i for i, l in enumerate(lines) if 'Tabela 5 - Código e descrição da fonte de referência' in l)
    for line in lines[t5:]:
        m = ROW5.match(line)
        if m:
            table5.setdefault((m.group(1), int(m.group(3))), re.sub(r'\s+', ' ', m.group(6)).strip())
    return table1, table5


def number(raw):
    return 0.0 if raw == '-' else float(raw.replace(',', '.'))


def main():
    table1, table5 = parse(open(sys.argv[1], encoding='utf-8').read())
    items, seen = [], set()
    for category, foods in SELECTION.items():
        for code, prep, food_id, name in foods:
            if (code, prep) not in table1:
                sys.exit(f'IBGE {code} (preparação {prep}) não encontrado na Tabela 1 do texto extraído.')
            if food_id in seen:
                sys.exit(f'id repetido: {food_id}')
            seen.add(food_id)
            ibge_name, prep_name, values = table1[(code, prep)]
            kcal, prot, fat, carbs, fiber = map(number, values)
            item = {'id': food_id, 'ibge': code, 'ibgeName': ibge_name if prep == 99 else f'{ibge_name}, {prep_name.lower()}',
                    'ibgeRef': table5.get((code, prep), ''), 'name': name, 'category': category,
                    'per100g': {'prot': prot, 'fat': fat, 'carbs': carbs, 'fiber': fiber}}
            items.append(item)
    print('// Pratos prontos, lanches e salgados do contador de carboidratos. GERADO por tools/ibge-import.py:')
    print('// não edite à mão. Fonte: IBGE, Pesquisa de Orçamentos Familiares 2008-2009, Tabelas de Composição')
    print('// Nutricional dos Alimentos Consumidos no Brasil (2011). Valores por 100 g da parte comestível:')
    print('// carboidrato, proteína, lipídios e fibra; "-" (não informado) vira 0. `ibge` é o código do alimento,')
    print('// `ibgeName` o nome dele lá e `ibgeRef` a fonte que o IBGE usou (TACO, NDSR/USDA ou receita), para')
    print('// conferência. Curadoria e critérios em tools/ibge-import.py. Sem medidas caseiras: só gramas.')
    print("export const IBGE_SOURCE = 'IBGE, POF 2008-2009, Tabelas de Composição Nutricional, 2011';")
    print('export const IBGE_FOODS = [')
    for item in items:
        print(f'    {json.dumps(item, ensure_ascii=False)},')
    print('];')


if __name__ == '__main__':
    main()
