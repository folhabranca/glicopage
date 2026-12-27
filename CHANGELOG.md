# Changelog

As mudanças do GlicoPage, da mais nova para a mais antiga. O número da versão fica no arquivo `VERSION` e aparece no rodapé da página, junto com a data do build. Detalhes de cada funcionalidade no [README](README.md).

> ⚠️ O GlicoPage está em desenvolvimento: nem tudo foi testado ou validado por profissionais de saúde. Confira os números com o seu equipamento e a sua equipe de saúde antes de decidir. A página não sugere doses.

## 0.022 — 27/12/2026

- **Gráfico do Tempo real no horário atual:** com o sensor sem enviar, o gráfico parava na última leitura. Agora ele segue até agora, com um vazio desde a última leitura, e mostra os bolus e a insulina agindo depois dela.
- **Carboidratos com uma casa decimal:** 41,6 g vindos do Glucy apareciam como 41,599998474121094 g. Vale para carboidratos, proteína e gordura, e as doses de insulina ficam com até três casas.

## 0.021 — 26/12/2026

O gráfico da glicose diz até quando ficar atento à insulina, sem textos por cima, e o pico padrão da ultrarrápida passa a 75 min.

### Tempo real, Diário e Relatório

- **Fique atento:** o gráfico da glicose mostra só uma faixa clara, de quando a insulina começa a agir (45 min depois do bolus, ajustável em "alterar" da insulina ativa) até o fim da ação forte. O horário vai numa linha acima do gráfico: "Fique atento até 14:27". Os rótulos "insulina forte" e "pico", que as doses cobriam no celular, saem dali; o pico continua no gráfico da insulina.
- **Pico padrão da ultrarrápida em 75 min** (era 55, o do AAPS): mais perto da bula da Fiasp, que mede o efeito mais forte a partir de 91 min. Com as mesmas doses, a insulina ativa aparece um pouco maior e dura mais. Quem já escolheu outro pico continua com o seu.

## 0.020 — 26/12/2026

O café da manhã a partir das 05:00 não exclui mais a noite de "Madrugada e basal", e o gráfico do Diário fica sem os locais de aplicação.

### Tempo real, Diário e Relatório

- **Glucy pelo nome:** o app assina "JugglucoNG" (o nome antigo) no Nightscout; a página passa a mostrar "Glucy", e o aviso de bateria diz que é a do celular: "O celular com o Glucy está com 17% de bateria".
- **Madrugada e basal com café cedo:** comida ou bolus a partir das 05:00 conta como café da manhã e encerra a análise daquela noite, em vez de deixá-la de fora. O cartão ganha a **subida da manhã**: em quantas manhãs a glicose subiu 20 mg/dL ou mais das 03:00 até o primeiro registro (no máximo 10:00).
- **Diário sem os locais de aplicação no gráfico:** o texto era longo, saía cortado e um cobria o outro. O local continua por extenso em "Registros do dia", e as suas anotações continuam no gráfico.

## 0.019 — 24/12/2026

Os textos de "há quanto tempo" passam a mostrar dias e horas a partir de 24 h.

### Tempo real e Careportal

- **Tempo em dias:** a partir de 24 h, os textos de "há quanto tempo" mostram dias e horas ("há 2 dias e 5 horas", e não "há 53 h 3 min"), como no uso de cada local de aplicação.

## 0.018 — 24/12/2026

O GlicoPage passa a saber onde o sensor está, para a região não ser oferecida como local de aplicação, e o relatório impresso volta a gastar menos folhas.

### Careportal

- **Local do sensor:** em "Locais de hoje", marque no mapa do corpo onde o sensor está. A região fica cinza, com um disco, sai da sugestão do próximo local e não pode ser escolhida para uma dose. Quando chega o início de um sensor novo, ela é liberada e o GlicoPage pergunta onde ele está. A marcação vai numa nota no Nightscout e vale em todos os aparelhos.

### Relatório e Diário

- **Impressão com até quatro dias por página:** no anexo "dias em detalhe" e no Diário impresso, os números de cada dia passam para duas colunas e ficam da altura do gráfico. Antes cabiam três dias por folha, e o quarto do anexo ia sozinho para mais uma página.
- **Impressão com a comparação de períodos:** com ela carregada, o mapa de calor e as "Estatísticas por hora" não cabiam na mesma folha por poucos milímetros. O gráfico por hora ficou um pouco mais baixo no papel, e o relatório de 7 ou 14 dias volta a 13 páginas.

## 0.017 — 24/12/2026

O GlicoPage passa a ler os registros do Glucy: a basal da caneta conta como dose, e a insulina ativa que ele envia não se passa pela de um loop.

### Tempo real, Diário e Relatório

- **Registros do Glucy (o antigo JugglucoNG):** a basal da caneta, que ele manda ao Nightscout como uma nota, passa a contar como dose de ação longa (insulina do dia, "Última basal" e rodízio dos locais). A insulina ativa enviada por ele não aparece mais como "do loop" nem substitui o cálculo escolhido. A duração dos carboidratos sai em minutos na exportação, o texto automático some das notas, e o exercício mostra a intensidade. Os registros do xDrip, do AAPS e do Juggluco continuam lidos como antes.

## 0.016 — 22/12/2026

O Tempo real abre bem mais rápido, já com a última tela; avisa em texto quando os momentos parecidos indicam chance de baixa; e o relatório separa lanches e ceia das refeições principais.

### Tempo real

- **Tempo real abre já com dados:** com a conexão lembrada, a página mostra na hora a última tela (glicose, gráfico, insulina e carboidratos ativos, loop), marcada como antiga e "Atualizando…", e troca pelos dados de agora quando o Nightscout responde. Os alarmes não usam essa foto; mais velha que 12 h, ela não aparece.
- **Tempo real abre mais rápido:** a previsão pelas curvas parecidas baixava os 30 dias de leituras a cada vez que a página abria (num Nightscout real, ~22 mil leituras e ~7,5 MB, em 16 pedidos). Com a conexão lembrada, as leituras agora ficam guardadas neste navegador (só a hora e o valor, ~350 KB) e cada abertura busca só as últimas 12 h. Uma vez por dia cada aparelho busca os 30 dias inteiros de novo, para que leituras apagadas em outro aparelho saiam da previsão em até um dia. Desconectar, conectar sem lembrar e excluir leituras pela limpeza apagam o que estava guardado neste navegador, e as abas abertas do app refazem a previsão sem as leituras apagadas.
- **Chance de baixa, em texto:** sem o loop, quando em pelo menos 8 dos 40 momentos parecidos com agora a glicose ficou abaixo de 70 mg/dL nos 30 min seguintes, aparece uma linha em amarelo embaixo do gráfico dizendo quantos foram. Não toca: o alarme de glicose baixa continua pela leitura. Num teste com 70 dias de dados reais, ela apareceu antes de 7 em cada 10 hipos (cerca de 25 min antes), mas também umas 5 vezes por dia sem hipo depois; avisos pela tendência, como os das bombas, pegaram mais hipos com três vezes mais avisos sem hipo. "Como ler o gráfico" mostra a conta de agora.

### Relatório

- **Refeições com lanches e ceia:** o cartão de resposta às refeições agora separa café da manhã (05–09h), lanche da manhã (09–11h), almoço (11–15h), lanche da tarde (15–18h), jantar (18–21h), ceia (21–23h) e madrugada (23–05h). Lanche e ceia só contam depois da refeição principal do mesmo dia: sem café, almoço ou jantar antes, a refeição entra no café (até 11h), no almoço (até 18h) ou no jantar (até 23h).
- **Impressão de volta a 13 páginas:** o cartão "Estatísticas por hora" não cabia embaixo do mapa de calor por poucos milímetros e pulava de página, deixando uma quase vazia. Na impressão, as tabelas ficaram um pouco mais compactas.

## 0.015 — 13/12/2026

Sem o loop, a previsão do Tempo real passa a vir das curvas parecidas e erra menos; um registro no Careportal atualiza todas as páginas na hora.

### Tempo real

- **Registro no Careportal atualiza todas as páginas na hora:** depois de gravar ou excluir qualquer coisa pelo app (registro, troca de sensor, local da aplicação), o Tempo real busca na hora, sem esperar a próxima conferência, e o Diário e o Relatório buscam de novo (na hora, se estiverem abertos; senão, ao abrir a aba). As outras abas deste aparelho conectadas ao mesmo Nightscout (o painel, outra janela) também buscam na hora; outros aparelhos veem a mudança na conferência deles, de 30 s a 1 min.
- **Previsão sem o loop pelas curvas parecidas:** a estimativa passa a ser o que a glicose fez depois dos 40 momentos dos últimos 30 dias mais parecidos com agora (a curva da última hora, o horário e a insulina registrada nas últimas 4 h), com a faixa onde ficaram 8 em cada 10 deles. Não usa ISF, relação de carboidratos nem a escolha do cálculo de IOB/COB. Antes, com carboidratos registrados, a página trocava o hábito pela conta com IOB/COB, que previa quedas pela insulina que não vinham. Num teste com 17 dias de dados reais, o erro médio em 60 min caiu de 25,6 para 19,3 mg/dL; nas subidas que o padrão do horário não esperava, de 60 para 48. Até haver ~3 dias de histórico, fica a estimativa pelo hábito. "Como ler o gráfico" diz de quantos momentos e dias veio a estimativa.

## 0.014 — 03/12/2026

O relatório volta a contar todas as leituras quando o intervalo do sensor muda no período, e o número no ícone da aba fica maior.

### Tempo real

- **Número maior no ícone da aba:** a gota ficou mais redonda, com a ponta curta, e o número é desenhado alto e um pouco estreito, para caber no corpo dela: os de 3 dígitos ficam cerca de 25% mais altos, e em mmol/L ("10,4") mais ainda.

### Correções

- **Leituras reais descartadas como duplicadas:** quando o intervalo do sensor mudava no período (o xDrip passou de 1–2 min para 4 min), o relatório, o diário e a comparação usavam a janela de duplicadas do período todo e apagavam até 27% das leituras dos dias mais rápidos. Agora a janela é a de cada dia; num teste com 14 dias reais, o relatório voltou a ter as mesmas leituras, média e tempo no alvo que os relatórios do Nightscout.

## 0.013 — 03/12/2026

A faixa da estimativa passa a olhar a situação de agora (mais estreita quando nada está agindo), o ícone da aba vira uma gota, e a qualidade do sensor fala em "perto do glicosímetro".

### Tempo real

- **Ícone da aba em gota:** a glicose no ícone da aba aparece numa gota, como a do logo, na cor da faixa, em vez de um quadrado. O número fica no corpo redondo da gota, quase do mesmo tamanho de antes.
- **Faixa da estimativa pela situação de agora:** a faixa pelo hábito passa a usar só os momentos dos últimos 14 dias parecidos com agora: sem bolus nem carboidrato nas 3 h antes (ou com), na mesma parte do dia e com a glicose estável (ou mexendo). Num teste com 90 dias reais, em 90 min, sem nada agindo a faixa foi de 80 para 69 mg/dL (na madrugada, de 80 para 61), e depois de um bolus de 80 para 89, sempre com a glicose dentro dela cerca de 8 em cada 10 vezes. A frase embaixo do gráfico diz quais momentos entraram.

### Relatório

- **Perto do glicosímetro, em palavras:** o "±15/15", sigla dos estudos de precisão e sem unidade, vira "Perto do glicosímetro" (ou "longe"), com a regra escrita na unidade escolhida: até 15 mg/dL de diferença abaixo de 100, ou até 15% a partir de 100.
- **Qualidade do sensor:** sai a tabela "Por dia de uso do sensor". O cartão fica com as quedas por compressão e a comparação com o glicosímetro sensor por sensor.

## 0.012 — 03/12/2026

A previsão do Tempo real mostra quanto acerta, a qualidade do sensor passa a olhar um sensor de cada vez, e o gráfico com buraco de leituras e o horário do Careportal deixam de enganar.

### Tempo real

- **Previsão que mostra quanto acerta:** uma linha pontilhada com a estimativa feita há 30 min, até agora, e uma frase comparando com a leitura ("Há 30 min, a estimativa para agora era 175 mg/dL; a leitura é 178, 3 acima"), pelo mesmo método de agora (loop, IOB/COB ou hábito).
- **Estimativa pelo hábito calibrada com os seus dados:** a estimativa é refeita nos seus últimos 14 dias e comparada com o que a glicose fez. A faixa passa a vir desses erros reais, e embaixo do gráfico aparece o erro médio em 30 e 60 min.
- **Gráfico com o sensor sem enviar por horas:** cada período começava na primeira leitura dentro dele, então, com um buraco longo, o de 6 h ficava igual ao de 3 h (só mudavam os rótulos). Agora o gráfico começa sempre 3, 6, 12 ou 24 h antes da leitura mais nova, e o buraco aparece vazio.

### Careportal

- **Horário que não ficava preso sem querer:** confirmar o seletor do celular sem mudar nada (o minuto atual) não conta mais como escolher um horário, e o campo continua acompanhando o relógio. Um horário escolhido e não gravado volta para agora quando a página fica mais de 30 min escondida, com o aviso de qual horário foi descartado.

### Relatório

- **Glicosímetro × sensor, por sensor:** em vez de juntar todos os sensores, o cartão mostra o sensor atual em destaque (dia de uso, quantas pontas de dedo ficaram dentro de ±15/15, a diferença média em palavras e a lista das medições), com um aviso em amarelo quando 2 das últimas 3 ficaram fora. Os sensores anteriores do período aparecem um por linha. O MARD só aparece com 10 ou mais comparações no sensor.
- **Por dia de uso do sensor:** a tabela fica com leituras, média e tempo abaixo; as colunas do glicosímetro, que com uma ou duas medições por dia misturavam sensores, foram para a comparação por sensor.
- **Rodízio dos locais:** a dica de cada região do mapa dizia "sem uso nos últimos 14 dias" em todas, mesmo com doses na tabela. Agora mostra as doses no período, a parte de cada região e o último uso, e no celular basta tocar na região para ler o texto.

## 0.011 — 01/12/2026

A glicose aparece na aba do navegador, a análise da madrugada aceita quem janta tarde, e as doses de basal e o priming do Juggluco e do AAPS são contados certo.

### Tempo real

- **Glicose na aba do navegador:** no computador, o título da aba mostra a glicose e a seta ("128 → · GlicoPage"), e o ícone da aba, o número na cor da faixa. Continua em dia com a aba em segundo plano (uma consulta pequena por minuto). Leitura com mais de 15 min aparece como "—", com o ícone cinza.
- **Tela "Conecte o seu Nightscout":** mostra o logo do GlicoPage (a gota azul), no lugar do ícone de gráfico de barras da aba Relatório.

### Relatório

- **Madrugada e basal:** quem janta depois das 21:00 não perde mais a noite. Cada noite começa 3 h depois do último carboidrato ou bolus (nunca antes de 00:00) e vai até 06:00; só fica de fora quem comeu ou aplicou bolus depois de 00:00. A variação passa a ser por hora (5 mg/dL por hora equivale aos 30 em 6 h de antes), e a lista de cada noite mostra a hora em que a análise começou.
- **Sensor × glicosímetro:** a explicação do MARD e do %15/15 diz o que cada número mede e qual direção é melhor (MARD menor, %15/15 maior).

### Careportal

- **Horário do registro:** com a página aberta há horas (ou desde ontem), o campo ficava no horário de quando ela abriu, porque o celular congela os timers em segundo plano. Agora ele se acerta quando a página volta à tela e antes de abrir o seletor, e muda na virada de cada minuto. Um horário escolhido por você continua como estava.
- **Locais de hoje:** a região usada ontem não fica mais amarela no mapa; o amarelo é só a mesma região duas vezes hoje. Tocar numa região mostra quando ela foi usada, também no celular, onde a dica do mouse não aparecia.

### Dados de outros apps

- **Juggluco:** a dose marcada como insulina lenta ("Long-Acting") conta como basal da caneta mesmo quando o rótulo não é o nome da insulina (por exemplo, "Basal"). Antes ela virava bolus na insulina ativa, na previsão e na insulina do dia.
- **AAPS:** a dose com `isBasalInsulin` conta como basal, e o priming da cânula ou do cateter não conta mais como insulina aplicada.

## 0.010 — 30/11/2026

A variação ao lado da seta de tendência passa a usar as mesmas leituras da seta, e as duas não se contradizem mais.

### Tempo real

- A variação ao lado da seta ("+3 mg/dL em 14 min") passa a usar as mesmas leituras da seta, e não só as duas últimas. Com um pico do sensor no meio, a página chegou a mostrar "−14 mg/dL em 10 min" ao lado de "Estável"; agora as duas informações sempre combinam. Sem leituras para calcular a seta, a variação continua sendo a diferença entre as duas últimas.

## 0.009 — 30/11/2026

A seta de tendência passa a ser calculada pela página, a partir das leituras mais recentes, em vez de vir pronta do uploader. A perda de comunicação com o Nightscout no meio do uso aparece como "Sem comunicação", sem falar de CORS.

### Tempo real

- **Seta de tendência calculada pela página**, com as leituras mais recentes (pelo menos 3, cobrindo 4 min, nenhuma com mais de 15 min; faixas de 1, 2 e 3 mg/dL por minuto, as da Dexcom), e não mais a que o uploader manda. O xDrip com a fonte "NSEmulator" mandava "Flat" (→) em quase toda leitura, mesmo com a glicose caindo quase 2 mg/dL por minuto; leituras de minuto em minuto, ao contrário, davam setas duplas por ruído. A janela se ajusta à frequência do sensor (de 1 a 5 min). Nos dados reais, a seta passa a apontar o sentido certo da mudança em 52% das vezes com o Libre 2 de 4 em 4 min (a do xDrip: 11%) e em 69% com o Smart 2.0. A seta do uploader fica só para quando faltam leituras (Libre 1 por escaneamento). Passar o mouse no texto da tendência diz de onde ela veio.
- Sem comunicação com o Nightscout no meio do uso: o botão diz "Sem comunicação", com a luz vermelha, em vez de "Conectado". A mensagem agora diz que o Nightscout parou de responder (ou que o aparelho está sem internet) e que a página tenta de novo sozinha; a dica do CORS fica só para quando ele nunca respondeu (endereço errado ou CORS não liberado). Na reconexão da conexão salva, também não fala mais de CORS.
- Card "Hoje": "Último carbo" sem o ponto no fim, como os outros rótulos (em francês, "Derniers glucides" por extenso).

### Relatório

- Análise, Índice de Risco Glicêmico (GRI): texto mais claro. Diz que a zona A é a melhor da escala, explica o índice numa frase só e divide o valor em pontos ("Desses 16 pontos, 8 vêm das baixas e 8 das altas") em vez de porcentagens do risco, que pareciam alarmantes com o risco muito baixo.
- Análise, "Horários com mais tempo abaixo/acima do alvo": os horários aparecem na ordem do relógio, e não mais do pior para o menos pior.

## 0.008 — 29/11/2026

A insulina de ação longa registrada pelo xDrip (Tresiba, Lantus e outras) passa a contar como basal, e não como bolus.

### Insulina

- **A insulina de ação longa registrada pelo xDrip não conta mais como bolus.** Antes, uma dose de Tresiba (ou Lantus, Toujeo, Levemir e outras) entrava como bolus rápido: na insulina ativa, na previsão, no gráfico, no "Último bolus" e no total de bolus. Agora ela é reconhecida pelo nome da insulina e tratada como basal da caneta:
  - aparece na linha "Última basal" do Tempo real e nos registros do Diário;
  - é a basal do dia no cartão de insulina; nos dias sem dose registrada, fica a basal do perfil;
  - aparece na lista do Careportal, nos locais de aplicação e numa coluna própria da exportação.

## 0.007 — 29/11/2026

Imagem pronta do container no GitHub, com os Nightscouts permitidos escolhidos na hora de subir.

### Publicação

- Capturas de tela no README (Tempo real, Relatório, Diário e celular), sempre com o Nightscout simulado, geradas por `tools/screenshots.js`.
- Container: `NS_ORIGINS` passa a ser uma variável de ambiente lida quando o container sobe (no `.env`, como o `DOMAIN`), e não mais um build arg. A mesma imagem serve para qualquer Nightscout; um valor com algo além de endereços impede o container de subir.
- Imagem pronta no GitHub Container Registry (`ghcr.io/folhabranca/glicopage`, amd64 e arm64), publicada pelo workflow `release.yml` a cada tag de versão; o `compose.yml` passa a apontar para ela (`docker compose pull`), e `--build` continua montando a partir do código.

## 0.006 — 29/11/2026

Link do código-fonte no rodapé, agora que o código está no GitHub.

### Geral

- Link do código-fonte no rodapé, ao lado da licença: o repositório no GitHub (`SOURCE_URL`, em `config.js`; quem publicar uma versão modificada troca pelo seu, como a AGPL pede).

## 0.005 — 29/11/2026

Exportar os dados do relatório em CSV, IOB e COB sem cálculo padrão, contador de carboidratos nos outros idiomas e ajustes para publicar o código.

### Relatório

- **Exportar dados**: leituras do sensor, tratamentos e resumo por dia do período em CSV, montados no navegador e salvos no aparelho, no formato da planilha do idioma (ponto e vírgula e vírgula decimal em português, espanhol e francês).

- No celular e no tablet, "Exportar dados" e "Imprimir" ficam numa linha abaixo do título, que passa a usar a largura toda.

### Tempo real

- Insulina ativa (IOB) e carboidratos ativos (COB) sem cálculo padrão: cada cálculo muda o número e nenhum é mais certo, então, até a pessoa escolher, a página não mostra esses números calculados por ela (só o que o loop envia). Aparece "--" com "escolher", que abre as opções com esse aviso. Até a escolha, também ficam de fora o gráfico da insulina dos bolus, a estimativa com IOB/COB (vale a do hábito), as linhas de IOB e COB do Diário e o cartão Correções. Quem já usava "Igual ao Nightscout" ou "Pelo tempo" sem ter mudado nada precisa escolher uma vez.

### Careportal

- "Locais de hoje" vem recolhido quando os registros das últimas 24 h são de bomba ou de bomba com loop (o rodízio é o da cânula), com o motivo e "mostrar os locais". Sem dose nas 24 h, ou só com doses de caneta, fica aberto como antes.
- Contador de carboidratos em inglês, espanhol, francês e português de Portugal: nomes, categorias e medidas caseiras dos 224 alimentos traduzidos (os valores continuam os da TACO e do IBGE). Pratos típicos do Brasil mantêm o nome original com uma explicação, e a busca acha pelo nome no idioma e pelo nome em português.

### Geral

- A licença (AGPL-3.0) aparece no rodapé, na linha da versão, com link para o texto dela.

### Publicação

- O `docker-compose.yml` virou `compose.yml`, o nome padrão do Docker Compose.
- Correção: o build da imagem Docker falhava nos testes, porque o estágio de testes não copiava o `VERSION`.
- README resumido em inglês (`README.en.md`), com o passo a passo do container, e links entre os dois.
- O endereço da página publicada saiu do projeto: o `wrangler.jsonc` e o README usam um domínio de exemplo.

### Desenvolvimento

- O e2e caiu de uns 8,5 para 6,5 min: espera a página carregar e a aba ficar pronta em vez de tempos fixos, e lista no fim as verificações mais lentas.

## 0.004 — 29/11/2026

Estimativa da glicose pelo hábito, testada com 9 meses de dados reais, gráfico de 24 h no Tempo real e avisos mais claros ao voltar para a página e sobre os alarmes com a tela bloqueada.

### Tempo real

- Estimativa da glicose pelo hábito quando os carboidratos não são registrados: a glicose volta, aos poucos, ao que costuma ser naquele horário nos últimos 14 dias. Testada com 9 meses de dados reais: em 90 min, o erro médio caiu de 35,9 para 26,1 mg/dL e o viés, de −12 para −1; logo depois de uma correção, de 61 para 31 (a estimativa anterior previa quedas que não vinham). A anterior errava mais do que simplesmente repetir o valor atual (31,2). Com carboidratos registrados, continua a estimativa com IOB/COB.
- Faixa em volta da estimativa pelo hábito mais estreita (10º ao 90º percentil), com a glicose real dentro dela 80% das vezes no teste, como a tela diz.
- Gráfico de 24 h, além de 3, 6 e 12 h. Só com ele escolhido a busca vai a 24 h de leituras e 30 h de tratamentos (a insulina e os carboidratos que ainda agem no começo dele); nos outros, a abertura busca o mesmo de antes.
- Ao desbloquear a tela ou voltar ao app, a leitura de antes aparece apagada com "Atualizando…" até a busca nova chegar (no máximo 1 min), em vez de "Sem leitura há N min", que parecia falha do sensor.

### Geral

- O aviso "Em desenvolvimento" do rodapé ganhou um selo discreto na cor de atenção.
- No celular e no tablet, o painel dos alarmes avisa que, com a tela bloqueada ou o navegador em segundo plano, eles não tocam: o celular congela a página.

## 0.003 — 28/11/2026

O perfil do Nightscout no relatório, com o perfil de cada data também nas contas, e duas correções achadas com dados reais.

### Relatório

- Cartão "Configurações do perfil", depois de "Insulina e carboidratos": o perfil do Nightscout que valia em cada parte do período, com basal, sensibilidade, relação de carboidratos e alvo por horário, basal do dia, DIA e absorção, o que mudou de um perfil para o outro e as trocas de perfil registradas. Sai na impressão.
- Tipo de tratamento no cabeçalho, na tela e no papel, como no AGP: múltiplas doses (canetas ou seringas), bomba ou bomba com loop, deduzido dos registros do período, com as insulinas registradas (ex.: "Tratamento: múltiplas doses de insulina (canetas ou seringas); insulina registrada: FIASP.").

### Correções

- O GlicoPage usava o perfil mais recente para todas as datas. Agora a insulina ativa e os carboidratos ativos de cada dia (Diário e anexo), a sensibilidade das Correções e a DIA usam o perfil que valia na data, como a basal programada já fazia.
- Valores que faltam entravam como zero nas médias e medianas dos relatórios (`isFinite(null)` é verdadeiro no JavaScript). Na Madrugada e basal, uma noite sem a leitura das 06:00 puxava o "fim, em média" para baixo (97 em vez de 113 num caso real) e contradizia a variação; agora o início e o fim também vêm das mesmas noites. Afetava também as médias das Refeições.

## 0.002 — 28/11/2026

Relatório mais próximo dos relatórios de CGM de referência (TITR, padrões, uso do loop) e correções achadas numa validação com dados reais de produção.

### Geral

- No celular, deslizar o dedo de lado troca de aba (Tempo real → Diário → Relatório → Careportal). Não vale em gráficos, campos, áreas que rolam de lado nem nas bordas da tela (o gesto de voltar do sistema), e cada aba guarda a posição da rolagem.
- Aviso de desenvolvimento mais curto, dizendo também que nem tudo foi validado por profissionais de saúde.
- A semana começa no dia de costume do idioma, pelos dados de localidade do navegador: domingo em português e inglês, segunda em espanhol e francês. Vale para os perfis diários, a distribuição semanal e o mapa de calor (que começava no domingo enquanto os outros começavam na segunda).

### Tempo real

- Estimativa da glicose melhor, testada com 60 dias de dados reais: sem refeições registradas, só a insulina das correções entra (a dos bolus de refeição, sem a comida, fazia a estimativa prever quedas que não vinham: em 90 min, 34 mg/dL abaixo do real em média, agora 9); tendência menos sensível ao ruído do sensor (25 min, amortecida em 15); e uma faixa de incerteza em volta da linha, pela variação da própria glicose nas últimas horas (a glicose real caiu dentro dela 78 a 85% das vezes).

### Relatório

- Alvo estrito (TITR, 70–140; 70–144 no perfil pediátrico) junto das faixas, como no AGP de 2025: anel de dentro na rosca, linha recuada abaixo de "No alvo", com o tempo por dia; a meta, quando o perfil tem uma, vai na lista de metas. O cartão de tempo no alvo continua só com o tempo no alvo. Na gestação, em que as duas faixas são iguais, não aparece.
- Padrões, como no Dexcom Clarity e no LibreView: baixas e altas que se repetem no mesmo pedaço do dia (madrugada, manhã, tarde, noite) em vários dias, cada padrão com os dias que o formam; o clique no dia abre o Diário. Um padrão precisa de pelo menos 3 dias e de um quarto dos dias até 30 dias; em períodos mais longos, de 10% dos dias (90 dias → 9 dias).
- Perfis diários: a média de cada dia embaixo do % no alvo, na cor da faixa dela (no celular, só os números).
- Uso do loop, só com loop: parte do período com o loop ativo (pelos status no Nightscout, buscados só com a data e o aparelho), paradas de mais de 20 min, loop desligado e bomba suspensa registrados, basais temporárias e microbolus por dia.

### Projeto

- Licença: GNU AGPL-3.0 ou posterior (`LICENSE`), a mesma do Nightscout e do AndroidAPS. `THIRD_PARTY_NOTICES.md` lista o que vem de fora (Chart.js, Figtree, TACO, IBGE, métodos do Nightscout e do AAPS, e o Caddy na imagem do container).

### Correções

- Uso do sensor pelo tempo coberto pelas leituras, não pela contagem: quando o intervalo muda no período (xDrip de 2 em 2 min e depois de 4 em 4 min), os dias de 4 min apareciam com metade do uso (70% em vez de 95%), e o relatório podia avisar de dados insuficientes sem motivo.
- Em mmol/L, os textos de explicação da madrugada, das correções, dos eventos e da qualidade do sensor ainda mostravam valores em mg/dL.
- Possíveis quedas por compressão: a queda agora é medida a partir do nível dos 15 min anteriores, não de um pico isolado de ruído para cima. Num sensor ruidoso, os casos apontados caíram pela metade (de 28 para 14 em 14 dias).
- Correções e sensibilidade: sem os carboidratos registrados, bolus de refeição entravam como correções que não baixaram a glicose e puxavam a sensibilidade observada para baixo (34 em vez de 73 num caso real). Agora a dose fica de fora quando a glicose sobe 20 mg/dL ou mais nas 2 h seguintes, e a queda em 3 h é dividida pela parte da dose que já agiu, pela curva da insulina ativa (em 3 h a insulina ainda não terminou de agir).
- Madrugada e basal: a cobertura do sensor em cada noite pelo tempo, como o uso do sensor; noites com leituras de 4 em 4 min ficavam de fora quando o período também tinha leituras de 2 em 2 min.
- Anel do alvo estrito na rosca em verde mais escuro e separado do anel das faixas: no mesmo verde, quase não aparecia.

## 0.001 — 28/11/2026

Primeira versão numerada. Resume o que a página já faz.

### Geral

- Página estática que roda no navegador e lê o Nightscout pela API dele, sem servidor próprio nem banco de dados. A página só acessa o Nightscout informado e só grava nele (Careportal e limpeza de leituras).
- Conexão por token de acesso (trocado por um JWT, só no header) ou API secret (com aviso). Link que já conecta pelo fragmento `#`. "Desconectar e esquecer este Nightscout".
- Cinco idiomas: português do Brasil (referência), português de Portugal, espanhol, francês e inglês, com glossário clínico conferido em testes.
- Unidades mg/dL e mmol/L. Fuso horário do paciente, lido do perfil do Nightscout.
- Perfis de metas (adulto, criança e adolescente, até 25 anos, idoso saudável, idoso com saúde complexa ou muito complexa, gestação), com as fontes citadas no README.
- Tema claro e escuro. Instalável como app (PWA), com notificações dos alarmes.
- Aviso de versão nova publicada: faixa "Atualizar" na tela; no modo painel, com os alarmes desligados, recarrega sozinho.
- Aviso de projeto em desenvolvimento no topo (volta a cada versão nova até ser fechado) e no rodapé. Número da versão e data do build no rodapé.

### Tempo real

- Glicose agora, tendência, idade da leitura, tempo de uso do sensor ("10 dias e 15 horas"), insulina ativa (IOB) e carboidratos ativos (COB).
- Gráfico das últimas horas com a projeção (a do loop, quando existe), bolus, carboidratos e a fase de ação forte de cada dose; gráfico da insulina dos bolus (ativa e ação).
- Curva da insulina ativa escolhida pela pessoa (Nightscout, rápida ou ultrarrápida, com pico ajustável). COB pelo tempo, como o Nightscout, ou pelo sensor, como o AAPS.
- Card do loop e da bomba, só para quem usa (estado do loop, cânula, bateria, motivo da última decisão). Aviso de loop parado há mais de 20 min em todas as telas, inclusive no modo painel.
- Atualização no ritmo do sensor, com conferência do tratamento mais novo entre as leituras.
- Alarmes no navegador: glicose baixa e alta, leituras paradas e Nightscout fora do ar, com limites próprios.
- Modo painel (`?painel`, `?painel=glicose`) para tablet, TV ou celular na mesa.
- Status do Nightscout no botão de conexão: credencial, sensor, banco de dados e baterias.

### Diário

- Os dias do período, um por cartão, com o gráfico do dia e as camadas: glicose, bolus, carboidratos, insulina ativa, carboidratos ativos (no modo escolhido para o COB, com a legenda dizendo qual), basal entregue e programada, eventos e anotações, glicemia de dedo.
- Números de cada dia e média do período: glicose, insulina (bolus, basal, temporárias, SMB) e alimentação.
- Registros de cada dia. Marcar dias para o anexo do relatório impresso.

### Relatório

- Métricas de consenso: tempo nas faixas, GMI, CV, GRI, eventos do consenso de 2023, madrugada × dia, com aviso de dados insuficientes.
- Perfil AGP, tempo nas faixas por hora e dia a dia, perfis diários, distribuição semanal e estatísticas por hora.
- Insulina e carboidratos por dia, refeições, madrugada e basal, correções e sensibilidade, rodízio dos locais de aplicação, qualidade do sensor.
- Comparação com outro período. Navegação pelas seções. Relatórios extras em `custom/reports/` (ex.: "Controle por Período do Dia").
- Impressão para o médico em A4: escolha das seções, nome do paciente, folha de anotações e anexo com os dias em detalhe. Gráficos desenhados no tamanho do papel e nítidos, também no Firefox.

### Careportal

- Registro de carboidratos (com gordura e proteína), insulina, glicemia capilar e observações, com horário passado (atalhos −15 min, −30 min, −1 h) e confirmação de valores altos.
- Contador de carboidratos e UGP com as tabelas TACO e IBGE e horário da refeição.
- Local da aplicação da insulina, com mapa do corpo, sugestão do próximo local e doses sem local.
- Troca de sensor. Lista dos registros recentes, com apagar.
- Página escondida de limpeza de leituras falsas do sensor (`limpeza.html`).

### Publicação

- Cloudflare Workers (static assets), com os cabeçalhos de segurança no `_headers` e domínio próprio.
- Container com Caddy: HTTPS automático com Let's Encrypt, HTTP/2 e HTTP/3, sem root e com o sistema de arquivos só de leitura.
- Content-Security-Policy restrita, com `NS_ORIGINS` para limitar a quais Nightscouts a página se conecta (o build avisa quando não está definido).

### Desenvolvimento

- Testes unitários (Deno), testes de ponta a ponta no Chromium com um Nightscout simulado e validação dos números do relatório contra um cálculo independente.
- Desenvolvido com a ajuda de um modelo de linguagem (LLM), o Claude, da Anthropic.
