"""Gera app/js/data/foods.js a partir da TACO (Tabela Brasileira de Composição de Alimentos).

Fonte: TACO, 4ª edição revisada e ampliada, NEPA/Unicamp, 2011. O PDF oficial é público
(ex.: https://www.cfn.org.br/wp-content/uploads/2017/03/taco_4_edicao_ampliada_e_revisada.pdf) e
não fica no repositório: só os valores usados vão para foods.js, com a citação.

uso:
    pdftotext -layout taco_4_edicao_ampliada_e_revisada.pdf taco.txt
    python3 -I tools/taco-import.py taco.txt > app/js/data/foods.js

Lê a Tabela 1 (composição centesimal): nº, nome, umidade, energia (kcal, kJ), proteína, lipídeos,
colesterol, carboidrato, fibra, cinzas, cálcio, magnésio. "Tr" (traço) e "NA" (não aplicável) viram 0.
"*" (análise em reavaliação pela TACO) não é aceito em carboidrato, proteína e lipídeos (o alimento
precisa sair da seleção); na fibra vira null (desconhecida).
"""
import json
import re
import sys

NUM = r'(?:\d+(?:,\d+)?|Tr|NA|\*|-)'
ROW = re.compile(r'^\s*(\d{1,3})\s+(.+?)\s{2,}(' + NUM + r'(?:\s+' + NUM + r'){10,})\s*$')
FIELDS = {'prot': 3, 'fat': 4, 'carbs': 6, 'fiber': 7}

# (nº TACO, id, nome no app, medidas caseiras ESTIMADAS por este projeto: [(rótulo, gramas)]).
# Bebidas: volume convertido com 1 mL ≈ 1 g (densidade próxima à da água).
SELECTION = {
    'Cereais, pães e massas': [
        (3, 'arroz_branco', 'Arroz branco, cozido', [('colher de sopa cheia', 25)]),
        (1, 'arroz_integral', 'Arroz integral, cozido', [('colher de sopa cheia', 25)]),
        (526, 'arroz_carreteiro', 'Arroz carreteiro', []),
        (527, 'baiao_de_dois', 'Baião de dois', []),
        (7, 'aveia_flocos', 'Aveia em flocos', [('colher de sopa', 15)]),
        (25, 'cereal_milho', 'Cereal matinal de milho', []),
        (33, 'farinha_milho', 'Farinha de milho amarela', []),
        (35, 'farinha_trigo', 'Farinha de trigo', [('colher de sopa', 15)]),
        (43, 'fuba', 'Fubá', []),
        (62, 'polenta', 'Polenta pré-cozida', []),
        (533, 'cuscuz_milho', 'Cuscuz de milho, cozido', []),
        (551, 'tapioca_manteiga', 'Tapioca com manteiga', []),
        (40, 'macarrao_cru', 'Macarrão de trigo, cru (pesar antes de cozinhar)', []),
        (37, 'lasanha_cozida', 'Massa de lasanha, cozida', []),
        (542, 'macarrao_bolonhesa', 'Macarrão à bolonhesa', []),
        (556, 'yakisoba', 'Yakisoba', []),
        (53, 'pao_frances', 'Pão francês', [('unidade', 50)]),
        (52, 'pao_forma_integral', 'Pão de forma integral', [('fatia', 25)]),
        (140, 'pao_queijo', 'Pão de queijo, assado', []),
        (63, 'torrada', 'Torrada de pão francês', []),
        (8, 'biscoito_maisena', 'Biscoito maisena', [('unidade', 5)]),
        (13, 'biscoito_cream_cracker', 'Biscoito cream cracker', [('unidade', 6)]),
        (9, 'biscoito_recheado', 'Biscoito recheado de chocolate', []),
        (61, 'pipoca', 'Pipoca com óleo', []),
    ],
    'Tubérculos e raízes': [
        (91, 'batata_cozida', 'Batata inglesa, cozida', []),
        (93, 'batata_frita', 'Batata inglesa, frita', []),
        (88, 'batata_doce', 'Batata-doce, cozida', []),
        (86, 'mandioquinha', 'Mandioquinha (batata-baroa), cozida', []),
        (129, 'mandioca_cozida', 'Mandioca, cozida', []),
        (132, 'mandioca_frita', 'Mandioca, frita', []),
        (102, 'cara', 'Cará, cozido', []),
        (121, 'farinha_mandioca', 'Farinha de mandioca', [('colher de sopa', 16)]),
        (131, 'farofa', 'Farofa temperada', [('colher de sopa', 15)]),
        (136, 'nhoque', 'Nhoque de batata, cozido', []),
    ],
    'Feijões e leguminosas': [
        (561, 'feijao_carioca', 'Feijão carioca, cozido', [('concha média', 80)]),
        (567, 'feijao_preto', 'Feijão preto, cozido', [('concha média', 80)]),
        (563, 'feijao_fradinho', 'Feijão-fradinho, cozido', []),
        (577, 'lentilha', 'Lentilha, cozida', []),
        (575, 'grao_de_bico_cru', 'Grão-de-bico, cru (pesar antes de cozinhar)', []),
        (560, 'ervilha', 'Ervilha enlatada, drenada', []),
        (540, 'feijoada', 'Feijoada', []),
        (539, 'feijao_tropeiro', 'Feijão tropeiro', []),
        (584, 'tofu', 'Tofu', []),
        (582, 'bebida_soja', 'Extrato de soja, líquido', [('copo (200 mL)', 200)]),
    ],
    'Frutas': [
        (163, 'abacate', 'Abacate', []),
        (164, 'abacaxi', 'Abacaxi', []),
        (168, 'acai_polpa', 'Açaí, polpa congelada', []),
        (167, 'acai_xarope', 'Açaí com xarope de guaraná', []),
        (169, 'acerola', 'Acerola', []),
        (182, 'banana_prata', 'Banana-prata', [('unidade média, sem casca', 60)]),
        (179, 'banana_nanica', 'Banana-nanica', []),
        (178, 'banana_maca', 'Banana-maçã', []),
        (175, 'banana_terra', 'Banana-da-terra', []),
        (186, 'caju', 'Caju', []),
        (189, 'caqui', 'Caqui', []),
        (194, 'figo', 'Figo', []),
        (200, 'goiaba', 'Goiaba vermelha', []),
        (203, 'jabuticaba', 'Jabuticaba', []),
        (204, 'jaca', 'Jaca', []),
        (207, 'kiwi', 'Kiwi', []),
        (214, 'laranja_pera', 'Laranja-pera', []),
        (215, 'suco_laranja', 'Suco de laranja-pera', [('copo (200 mL)', 200)]),
        (222, 'maca_fuji', 'Maçã fuji, com casca', [('unidade média', 130)]),
        (225, 'mamao_formosa', 'Mamão formosa', []),
        (226, 'mamao_papaia', 'Mamão papaia', []),
        (231, 'manga', 'Manga tommy', []),
        (232, 'maracuja', 'Maracujá', []),
        (235, 'melancia', 'Melancia', []),
        (236, 'melao', 'Melão', []),
        (238, 'mexerica', 'Mexerica', []),
        (239, 'morango', 'Morango', []),
        (243, 'pera', 'Pera williams', []),
        (244, 'pessego', 'Pêssego', []),
        (251, 'tangerina', 'Tangerina poncã', []),
        (256, 'uva', 'Uva itália', []),
        (258, 'suco_uva', 'Suco de uva concentrado', [('copo (200 mL)', 200)]),
    ],
    'Verduras e legumes': [
        (64, 'abobora', 'Abóbora cabotiá, cozida', []),
        (70, 'abobrinha', 'Abobrinha, cozida', []),
        (77, 'alface', 'Alface americana', []),
        (97, 'beterraba', 'Beterraba, cozida', []),
        (100, 'brocolis', 'Brócolis, cozido', []),
        (107, 'cebola', 'Cebola, crua', []),
        (109, 'cenoura_cozida', 'Cenoura, cozida', []),
        (110, 'cenoura_crua', 'Cenoura, crua', []),
        (112, 'chuchu', 'Chuchu, cozido', []),
        (116, 'couve', 'Couve refogada', []),
        (118, 'couve_flor', 'Couve-flor, cozida', []),
        (142, 'pepino', 'Pepino', []),
        (157, 'tomate', 'Tomate', []),
        (162, 'vagem', 'Vagem, crua', []),
        (546, 'legumes_vapor', 'Legumes cozidos no vapor', []),
        (545, 'salada_maionese', 'Salada de legumes com maionese', []),
    ],
    'Leite, iogurte e queijos': [
        (459, 'leite_po_integral', 'Leite integral em pó', [('colher de sopa', 16)]),
        (455, 'leite_achocolatado', 'Leite achocolatado', [('copo (200 mL)', 200)]),
        (448, 'iogurte_natural', 'Iogurte natural', [('pote', 170)]),
        (449, 'iogurte_desnatado', 'Iogurte natural desnatado', [('pote', 170)]),
        (451, 'iogurte_morango', 'Iogurte de morango', []),
        (461, 'queijo_minas', 'Queijo minas frescal', []),
        (463, 'mozarela', 'Queijo mozarela', []),
        (467, 'queijo_prato', 'Queijo prato', []),
        (468, 'requeijao', 'Requeijão cremoso', []),
        (469, 'ricota', 'Ricota', []),
        (447, 'creme_leite', 'Creme de leite', []),
        (453, 'leite_condensado', 'Leite condensado', [('colher de sopa', 20)]),
    ],
    'Ovos, carnes e peixes': [
        (488, 'ovo_cozido', 'Ovo cozido', [('unidade', 50)]),
        (490, 'ovo_frito', 'Ovo frito', [('unidade', 50)]),
        (484, 'omelete_queijo', 'Omelete de queijo', []),
        (410, 'frango_peito', 'Peito de frango grelhado', []),
        (396, 'frango_coxa', 'Coxa de frango assada', []),
        (401, 'frango_milanesa', 'Filé de frango à milanesa', []),
        (377, 'patinho', 'Patinho grelhado', []),
        (346, 'contra_file', 'Contrafilé grelhado', []),
        (326, 'carne_moida', 'Carne moída (acém), cozida', []),
        (381, 'picanha', 'Picanha grelhada', []),
        (417, 'hamburguer', 'Hambúrguer bovino grelhado', []),
        (432, 'lombo_porco', 'Lombo de porco assado', []),
        (429, 'bisteca', 'Bisteca de porco grelhada', []),
        (423, 'linguica', 'Linguiça de porco grelhada', []),
        (439, 'presunto', 'Presunto', []),
        (424, 'mortadela', 'Mortadela', []),
        (317, 'salmao', 'Salmão grelhado', []),
        (301, 'merluza', 'Merluza assada', []),
        (277, 'atum_oleo', 'Atum em óleo', []),
        (319, 'sardinha_oleo', 'Sardinha em óleo', []),
        (284, 'camarao', 'Camarão cozido', []),
    ],
    'Salgados e pratos prontos': [
        (386, 'coxinha', 'Coxinha de frango', []),
        (56, 'pastel_carne', 'Pastel de carne, frito', []),
        (389, 'empada', 'Empada de frango', []),
        (440, 'quibe', 'Quibe assado', []),
        (525, 'acaraje', 'Acarajé', []),
        (555, 'virado_paulista', 'Virado à paulista', []),
        (554, 'vatapa', 'Vatapá', []),
        (547, 'salpicao', 'Salpicão de frango', []),
        (549, 'tabule', 'Tabule', []),
    ],
    'Doces e açúcares': [
        (494, 'acucar', 'Açúcar refinado', [('colher de chá', 5)]),
        (493, 'acucar_mascavo', 'Açúcar mascavo', [('colher de chá', 5)]),
        (507, 'mel', 'Mel', [('colher de sopa', 20)]),
        (491, 'achocolatado_po', 'Achocolatado em pó', [('colher de sopa', 15)]),
        (495, 'chocolate_leite', 'Chocolate ao leite', []),
        (498, 'chocolate_amargo', 'Chocolate meio amargo', []),
        (501, 'doce_leite', 'Doce de leite', []),
        (198, 'goiabada', 'Goiabada', []),
        (506, 'marmelada', 'Marmelada', []),
        (510, 'rapadura', 'Rapadura', []),
        (16, 'bolo_chocolate', 'Bolo de chocolate', []),
        (18, 'bolo_milho', 'Bolo de milho', []),
        (579, 'pacoca', 'Paçoca', []),
        (580, 'pe_de_moleque', 'Pé de moleque', []),
    ],
    'Bebidas': [
        (480, 'refrigerante_cola', 'Refrigerante de cola', [('lata (350 mL)', 350), ('copo (200 mL)', 200)]),
        (481, 'refrigerante_guarana', 'Refrigerante de guaraná', [('lata (350 mL)', 350), ('copo (200 mL)', 200)]),
        (478, 'agua_coco', 'Água de coco', [('copo (200 mL)', 200)]),
        (473, 'caldo_cana', 'Caldo de cana', [('copo (300 mL)', 300)]),
        (470, 'isotonico', 'Bebida isotônica', [('garrafa (500 mL)', 500)]),
        (474, 'cerveja', 'Cerveja pilsen', [('lata (350 mL)', 350), ('copo (200 mL)', 200)]),
    ],
    'Gorduras e oleaginosas': [
        (262, 'manteiga', 'Manteiga sem sal', []),
        (263, 'margarina', 'Margarina com sal', []),
        (524, 'maionese', 'Maionese', []),
        (558, 'amendoim', 'Amendoim torrado', []),
        (588, 'castanha_caju', 'Castanha-de-caju', []),
        (589, 'castanha_para', 'Castanha-do-pará', []),
        (597, 'noz', 'Noz', []),
        (594, 'linhaca', 'Linhaça', []),
        (590, 'coco', 'Coco', []),
    ],
}


def parse_table(text):
    """Primeira ocorrência de cada nº com nome (letras) e 11 valores: é a Tabela 1."""
    rows = {}
    for line in text.split('\n'):
        m = ROW.match(line)
        if not m:
            continue
        n, name, values = int(m.group(1)), m.group(2).strip(), m.group(3).split()
        if n in rows or len(values) < 11 or not re.search(r'[A-Za-zÀ-ú]', name):
            continue
        rows[n] = (name, values[:11])
    return rows


def number(raw, n, field):
    if raw in ('Tr', 'NA', '-'):
        return 0.0
    if raw == '*' and field == 'fiber':
        return None
    if raw == '*':
        sys.exit(f'TACO nº {n}: {field} marcado com "*" (análise em reavaliação). Tire o alimento da seleção.')
    return float(raw.replace(',', '.'))


def main():
    rows = parse_table(open(sys.argv[1], encoding='utf-8').read())
    items, seen = [], set()
    for category, foods in SELECTION.items():
        for n, food_id, name, portions in foods:
            if n not in rows:
                sys.exit(f'TACO nº {n} não encontrado na Tabela 1 do texto extraído.')
            if food_id in seen:
                sys.exit(f'id repetido: {food_id}')
            seen.add(food_id)
            taco_name, values = rows[n]
            per100 = {k: number(values[i], n, k) for k, i in FIELDS.items()}
            item = {'id': food_id, 'taco': n, 'tacoName': taco_name, 'name': name, 'category': category, 'per100g': per100}
            if portions:
                item['portions'] = [{'label': label, 'g': g} for label, g in portions]
            items.append(item)
    print('// Tabela de alimentos do contador de carboidratos. GERADO por tools/taco-import.py: não edite à mão.')
    print('// Fonte: Tabela Brasileira de Composição de Alimentos (TACO), 4ª edição revisada e ampliada,')
    print('// NEPA/Unicamp, 2011. Valores por 100 g da parte comestível: carboidrato total, proteína, lipídeos e')
    print('// fibra alimentar. "Tr" (traço) e "NA" (não aplicável) da TACO viram 0; fibra null = em reavaliação')
    print('// na TACO. `taco` é o número do alimento na tabela e `tacoName` o nome dele lá, para conferência.')
    print('// `portions`: medidas caseiras ESTIMADAS por este projeto (não fazem parte da TACO); a quantidade')
    print('// também pode ser digitada em gramas.')
    print("export const FOOD_SOURCE = 'TACO, 4ª ed., NEPA/Unicamp, 2011';")
    print('export const TACO_FOODS = [')
    for item in items:
        print(f'    {json.dumps(item, ensure_ascii=False)},')
    print('];')


if __name__ == '__main__':
    main()
