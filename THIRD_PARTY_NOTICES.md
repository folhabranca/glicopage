# Avisos de terceiros

O código do GlicoPage é distribuído sob a GNU Affero General Public License, versão 3 ou posterior (`AGPL-3.0-or-later`, arquivo [LICENSE](LICENSE)). Este arquivo lista o que vem de fora, com a licença ou o termo de uso de cada peça.

## Código e fonte incluídos

### Chart.js 4.6.1 (`app/vendor/chart.umd.min.js`)

<https://www.chartjs.org>, licença MIT:

```
The MIT License (MIT)

Copyright (c) 2026 Chart.js Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### Fonte Figtree (`app/fonts/`)

Copyright 2022 The Figtree Project Authors (<https://github.com/erikdkennedy/figtree>), SIL Open Font License 1.1. O texto completo da licença está em [`app/fonts/OFL.txt`](app/fonts/OFL.txt), que acompanha os arquivos da fonte.

## Dados

### TACO (`app/js/data/foods.js`)

Tabela Brasileira de Composição de Alimentos (TACO), 4ª edição revisada e ampliada, NEPA/Unicamp, Campinas, 2011. A publicação permite a reprodução total ou parcial, desde que citada a fonte. Cada alimento guarda o número e o nome dele na TACO. As medidas caseiras são estimativas deste projeto e não fazem parte da TACO.

### IBGE (`app/js/data/foods-ibge.js`)

IBGE, Pesquisa de Orçamentos Familiares 2008-2009, *Tabelas de Composição Nutricional dos Alimentos Consumidos no Brasil*, Rio de Janeiro, 2011. Uso com citação da fonte, como pede o IBGE. O arquivo é uma seleção feita por este projeto (itens repetidos unidos, nomes ajustados): cada item guarda o código, o nome e a fonte que o IBGE usou, para conferência.

## Métodos reimplementados

Nenhum código destes projetos foi copiado. As fórmulas e regras abaixo foram reescritas em JavaScript a partir da documentação e do comportamento deles, para os números da página baterem com os que a pessoa vê no Nightscout e no loop. Os dois projetos são AGPL-3.0, a mesma licença do GlicoPage.

- **Nightscout** (<https://github.com/nightscout/cgm-remote-monitor>, AGPL-3.0): a curva da insulina ativa "do Nightscout" (plugin `iob`) e os padrões do cálculo de carboidratos ativos pelo tempo (absorção padrão de 20 g/h do editor de perfil e a relação da sensibilidade do fígado).
- **AndroidAPS e oref** (<https://github.com/nightscout/AndroidAPS>, AGPL-3.0; OpenAPS oref0, MIT): a curva exponencial da insulina ativa (rápida e ultrarrápida, com pico ajustável) e o cálculo de carboidratos ativos pelo sensor (impacto mínimo de 8 mg/dL a cada 5 min, carboidratos descartados depois de 6 h).

## Só na imagem do container

O `Dockerfile` monta uma imagem com o **Caddy** (<https://caddyserver.com>, Apache-2.0) sobre o **Alpine Linux** (pacotes com licenças próprias). Eles não fazem parte do código do GlicoPage. Quem publicar a imagem pronta distribui também esses programas, com as licenças deles.
