# GlicoPage

**Português** · [English](README.en.md)

**Demonstração:** [glicopage.folhabranca.workers.dev](https://glicopage.folhabranca.workers.dev/): a versão de teste publicada, que pode estar atrás do código deste repositório. Ela só mostra dados depois de você conectar o seu Nightscout, e o navegador fala direto com ele (a página não vê os seus dados).

**Sua glicose. Sua jornada.**

> ⚠️ **Em desenvolvimento.** O GlicoPage foi desenvolvido para uso pessoal e disponibilizado no git para a comunidade testar. **Aconselhamos não usá-lo para tomar decisões sobre o tratamento:** nem tudo foi testado ou validado por profissionais de saúde. Confira os números com o seu equipamento e a sua equipe de saúde. A página mostra um aviso de desenvolvimento no topo (fechar esconde até a próxima versão) e no rodapé.

GlicoPage é uma página que roda no navegador e lê os dados do seu **Nightscout** pela API dele, para mostrar a glicose de um jeito mais claro e com mais recursos: tempo real com previsão e insulina ativa, um diário por dia, um relatório completo para levar à consulta, o registro de refeições e doses (Careportal), alarmes e um modo painel para deixar numa tela.

- **Não tem servidor próprio nem banco de dados.** São só arquivos estáticos (HTML, CSS e JS). O navegador conversa direto com o seu Nightscout; nada passa por um servidor do GlicoPage.
- **Os dados continuam no seu Nightscout.** O GlicoPage lê o que já está lá (leituras, tratamentos, perfil, status do loop) e, no Careportal, grava registros novos com a sua credencial.
- **Só descreve o que aconteceu.** Os relatórios não sugerem doses.

### Telas

As capturas usam dados simulados (o Nightscout de teste do projeto) e são geradas por `tools/screenshots.js`: nunca mostram dados de uma pessoa de verdade.

**Tempo real:** glicose agora, gráfico das últimas horas com a estimativa, insulina dos bolus, loop e o resumo do dia.

![Tempo real no computador: glicose agora, gráfico das últimas 6 horas com a estimativa, insulina ativa e o resumo do dia](docs/screenshots/tempo-real.webp)

**Relatório:** métricas de consenso, tempo nas faixas e AGP, com o índice das seções.

![Relatório: média, GMI, variabilidade, tempo no alvo, tempo nas faixas e perfil de 24 horas (AGP)](docs/screenshots/relatorio.webp)

**Diário:** cada dia com glicose, bolus, carboidratos, insulina e carboidratos ativos, basal e os números do dia.

![Diário: um dia com o gráfico da glicose, as marcas de bolus e carboidratos, a basal e os números do dia](docs/screenshots/diario.webp)

**No celular:**

<img src="docs/screenshots/tempo-real-celular.webp" alt="Tempo real no celular: glicose agora, insulina e carboidratos ativos e o gráfico" width="320">

### Onde ficam os seus dados

- **A página só acessa o Nightscout que você informar.** O navegador conecta direto no endereço digitado no painel de conexão. Além dele, só busca os próprios arquivos da página no servidor que a publica, incluindo o `version.json` para saber se há versão nova.
- **Nada é gravado em outro servidor.** A página não tem banco de dados, contas, cookies, rastreamento nem estatística de acesso. O único lugar onde ela grava é o seu Nightscout, e só quando você salva um registro no Careportal ou apaga leituras na página de limpeza.
- **No navegador** ficam o endereço do Nightscout, a credencial e as preferências (idioma, tema, unidade, perfil de metas, opções de impressão), no armazenamento local do próprio aparelho (chaves `glc.*`). Esses dados não são enviados a lugar nenhum além do próprio Nightscout.
- **O navegador garante isso:** a Content-Security-Policy da página só permite conexões com a própria origem e com HTTPS. Publicando a sua cópia com `NS_ORIGINS`, a página só consegue falar com os Nightscouts listados (veja [Publicar a sua cópia](#publicar-a-sua-cópia)).

GlicoPage é um projeto independente: usa o Nightscout só como fonte de dados e não é afiliado ao projeto Nightscout.

O código foi desenvolvido com a ajuda de um modelo de linguagem (LLM), o Claude, da Anthropic. Mais um motivo para conferir os números antes de tomar qualquer decisão.

## Como usar

1. **Abra a página**: a [demonstração](https://glicopage.folhabranca.workers.dev/), a publicada por quem mantém a sua cópia, ou publique a sua (veja [Publicar a sua cópia](#publicar-a-sua-cópia)).
2. **Prepare o Nightscout:**
   - libere a página no CORS: `cors` na variável `ENABLE`, ou `CORS_ALLOW_ORIGIN` com o endereço da página;
   - crie um **token de acesso** em *Admin Tools → Subjects*: papel `readable` para só ver, e `careportal` também para registrar refeições e doses.
3. **Conecte:** informe o endereço do Nightscout e o token. Com "Lembrar neste navegador", a conexão fica salva. Detalhes em [Autenticação](#autenticação).

O que aparece depois de conectar:

- **Tempo real:** glicose agora, tendência, gráfico das últimas horas com a previsão, insulina e carboidratos ativos, o card do loop (só para quem usa) e o resumo do dia. Tem também alarmes no navegador e o modo painel.
- **Diário:** cada dia com o gráfico, as refeições, as doses e os eventos.
- **Relatório:** métricas de consenso (tempo no alvo, GMI, CV), AGP, padrões por hora e dia da semana, padrões com os dias que os formam, insulina, configurações do perfil, uso do loop (só com loop), refeições, madrugada, correções, rodízio dos locais, qualidade do sensor, comparação com outro período e impressão para o médico.
- **Careportal:** registra carboidratos, doses, glicemia capilar, local da aplicação e troca de sensor, inclusive com horário passado, com o contador de carboidratos (TACO e IBGE).

### Instalar como app (PWA)

No celular, use "Adicionar à tela inicial". Instalado, o app recebe as notificações dos alarmes. No Android, notificações só funcionam via Service Worker; no iPhone, só com o app instalado (iOS 16.4+). O Service Worker **não** guarda o app em cache.

**Trocar de aba deslizando o dedo** (celular, `ui/swipeTabs.js`): para a esquerda vai para a próxima aba (Tempo real → Diário → Relatório → Careportal), para a direita volta. O gesto precisa andar uns 70 px de lado, bem mais de lado do que na vertical, e não vale em gráficos (arrastar mostra os valores), campos, listas de opções, áreas que rolam de lado (índice do relatório, tabelas largas, mapa de calor), nas bordas da tela (o gesto de voltar do Android e do iPhone) nem no modo painel. Cada aba guarda a posição da rolagem. O CSS desliga o voltar/avançar do navegador pelo mesmo gesto (`overscroll-behavior-x: none`), que recarregaria a página.

## Autenticação

O endereço pode ser digitado só com o nome (`meu-ns.exemplo.com`): o app completa com `https://` (`http://` só para `localhost`), troca `http://` por `https://` (a página HTTPS não pode chamar `http`) e tira o que vier colado da barra do navegador: páginas do Nightscout (`/report`, `/api/v1/...`), `?` e `#`. O campo passa a mostrar o endereço usado. Um link do Nightscout com `?token=` preenche o token, se o campo dele estiver vazio. Sem domínio (`meu-ns`) ou com espaços, o aviso diz o que falta (`normalizeBaseUrl` e `tokenFromUrl` em `api.js`).

O campo do token mostra o que é digitado ou colado, para conferir, e volta a esconder 5 s depois da última tecla (ou na hora, ao apagar o campo ou desconectar). Preenchido pelo app (credencial salva ou link), já aparece escondido (`revealWhileTyping` em `ui/connection.js`).

| Credencial | Como trafega | Recomendação |
|---|---|---|
| **Token de acesso** (ex.: `leitura-1a2b3c4d5e6f7a8b`) | Trocado uma vez por um JWT, que depois vai só no header `Authorization: Bearer`. Nada na URL. | ✅ Use este. Crie em *Admin Tools → Subjects*, com papel `readable` para só leitura (o Careportal exige `careportal`). |
| **API secret** | O Nightscout não libera o header `api-secret` em CORS, então o hash SHA-1 vai na query (`?secret=`). | ⚠️ Evite: o hash equivale à senha de administrador e aparece em logs de proxy. A tela mostra um aviso. |

Com "Lembrar neste navegador":
- a URL fica salva;
- um **token de acesso** também fica salvo (`localStorage`), seja só de leitura ou com papel `careportal`: é revogável em *Admin Tools → Subjects* e vai só no header, trocado por um JWT;
- um **API secret** vale só até fechar o navegador (`sessionStorage`): ele é a senha de administrador e vai na URL das requisições;
- as **leituras dos últimos 30 dias** ficam guardadas para a previsão do Tempo real (IndexedDB `glc.history`, só a hora e o valor, ~350 KB com sensor de 1 a 2 min): ao abrir de novo, a página busca só das últimas 12 h para cá, em vez de baixar os 30 dias (~7,5 MB de JSON do Nightscout) a cada vez (`historyStore.js`). Uma vez por dia ela busca os 30 dias inteiros de novo: o Nightscout não guarda rastro de uma leitura apagada pela API v1 (a limpeza, outro programa ou outro aparelho), e assim ela sai da cópia de cada aparelho em até um dia. Conectar pelo formulário, conectar sem lembrar e excluir leituras pelo Careportal ou pela limpeza neste navegador apagam o guardado na hora, e as abas abertas do app buscam os 30 dias de novo.
- a **foto da última tela do Tempo real** (no mesmo banco, `screenSnapshot.js`): as respostas da última busca, sem as permissões da credencial nem o espaço do banco, guardadas no máximo uma vez por minuto e ao esconder a página. Ao abrir a página com a conexão lembrada, ela aparece na hora, como antiga ("Glicose às HH:MM", "Atualizando…", anel cinza, sem projeção, sem a faixa de loop parado e sem o diagnóstico), até a busca de agora chegar e desenhar por cima. Os alarmes não a usam. Mais velha que 12 h, não aparece; se a conexão falha, ela sai da tela. É apagada junto com as leituras guardadas.

O botão **"Desconectar e esquecer este Nightscout"**, no painel de conexão, apaga URL, credencial e as leituras guardadas do navegador. Use em computadores compartilhados.

Para gerar um link que já conecta, ponha endereço e credencial no **fragmento** `#`, que o navegador não envia ao servidor: `https://relatorio.seudominio.com.br/#ns=https://meu-ns.exemplo.com&token=leitura-1a2b3c4d5e6f7a8b` (ou `&secret=`). O app lê e apaga o fragmento do endereço.

## Tempo real e status do Nightscout

A aba **Tempo real** é a primeira e a que abre: glicose, tendência, IOB/COB, loop (só para quem usa) e tempos de uso, o gráfico com a projeção (ao lado, no computador), o dia e o perfil (a basal do dia abre ao tocar). O relatório só é buscado quando a aba dele é aberta.

- **Atualiza sozinha**, no mesmo ritmo dos alarmes: logo depois da próxima leitura esperada (sensor de 1 ou de 5 min), ou em 1 min se a leitura atrasar ou a busca falhar. Entre as leituras, confere a leitura e o tratamento mais novos (duas respostas de um item): um bolus ou carboidrato que o app do celular manda ao Nightscout logo depois da última busca aparece sem esperar a leitura seguinte. A conferência é a cada 30 s no Wi-Fi ou cabo e a cada 1 min nos dados móveis ou com a "Economia de dados" ligada (`checkInterval`, em `alarm.js`). Só o Chrome do Android diz qual é a rede, e muda o ritmo na hora em que ela troca. No computador com Chrome ou Edge, que não dizem a rede, vale 30 s; no Safari (iPhone, Mac) e no Firefox, que não dizem nada, 1 min. Um tratamento registrado com horário anterior ao do mais novo só aparece na leitura seguinte. Para com a página escondida e busca na hora ao voltar. O "há N min" anda a cada minuto.
- **Versão nova publicada:** abrir ou recarregar a página sempre traz o build mais recente (sem cache de app no Service Worker; `index.html` com `no-cache`). Para a aba que fica aberta por dias, o app consulta `version.json` (sem cache) a cada 30 min, ao voltar para a aba e quando a rede volta, e compara com a data do build da página. Se for outra, aparece no alto a faixa "Há uma versão nova do GlicoPage" com **Atualizar**; o app não recarrega sozinho, para não perder o que se está digitando. No **modo painel**, recarrega sozinho, mas só com os alarmes desligados: depois de recarregar, o som dos alarmes só volta com um toque na tela, então com eles ligados o painel mostra a faixa. Rodando direto de `app/`, sem build, não confere (`ui/update.js`).
- **Modo painel**, para uma tela de acompanhamento (tablet na parede, TV, celular velho na mesa): só o Tempo real, ocupando a tela, no tema escuro, sem cabeçalho, abas, rodapé e o resto da página. Abre pelo endereço:
  - `?painel`: glicose e gráficos (deitado, lado a lado; em pé, um em cima do outro);
  - `?painel=glicose`: só o número, grande, com a tendência, a idade e a IOB/COB;
  - `?painel=graficos`: só os gráficos.

  Na tela normal, os três aparecem no rodapé do gráfico do Tempo real ("Modo painel: Glicose e gráficos · Só a glicose · Só os gráficos"), na mesma aba; "Sair do painel" volta.

  Junto com o link que conecta, um aparelho novo já abre pronto: `https://glicopage.seudominio.com.br/?painel#ns=<endereço>&token=<token>` (o token fica salvo). No endereço (`?`), e não no fragmento: o link que conecta apaga o fragmento depois de lido. Ao tocar ou mexer o mouse aparecem os botões "Tela cheia" (também com dois toques; o iPhone não tem) e "Sair do painel", que somem depois de 4 s, com o cursor. Pede para a tela não apagar (Wake Lock: Chrome e Android, iPhone e iPad com iOS 16.4 ou mais novo) e pede de novo ao voltar; sem ele, avisa para desligar o descanso de tela. Fora do alvo, o card da glicose ganha a cor da faixa, para ver de longe. Contra marcas em telas OLED ligadas dia e noite, o conteúdo muda alguns pixels de lugar a cada 3 min. A leitura antiga, a busca e os alarmes são os do Tempo real (o som dos alarmes só começa depois de um toque, regra dos navegadores). Sem conexão, o app aparece normal, para conectar. Sem aninhamento de CSS nem `:has()`, para tablets e TVs antigos (`panel.js`, `ui/panel.js`).
- **Dica dos gráficos de glicose** (Tempo real e Diário): passar o mouse (ou o dedo) em qualquer altura do gráfico mostra a hora e o valor da leitura daquele horário, com o bolus, os carboidratos e as curvas que houver nele (`interaction.mode: 'time'`, em `charts.js`). Num buraco sem leituras, nada aparece. No computador, a dica fica ao lado do ponto. No celular, onde ela cobria a curva sob o dedo, a hora e os valores aparecem numa linha fixa acima do gráfico ("16:50 · Glicose 93 mg/dL · Bolus 1 U"; no Diário, com nomes curtos: "IOB", "COB", "basal"), com uma linha vertical na hora tocada (`readoutTooltip` e `timeCursor`, em `charts.js`). Um bolus, carboidrato ou glicemia de dedo pego a alguns minutos da leitura leva a própria hora ("bolus 6 U às 12:00").
- **Leitura da insulina dos bolus**: o gráfico é baixo, e a dica cobria quase todo ele. Com o mouse ou o dedo no gráfico, a legenda acima dele vira a leitura ("16:15 · Ativa 1,87 U · Ação 1,31 U/h") e volta aos nomes das curvas ao sair.
- **Leituras que faltam** (sensor sem sinal, celular longe, leitura apagada por estar errada): a linha da glicose liga leituras a até 10 min uma da outra; acima disso, abre um buraco em vez de uma reta que nunca foi medida, no Tempo real, no Diário e nos quadros pequenos dos dias (grade do Diário e "Perfis diários"). Com o sensor de 5 min, uma leitura perdida continua ligada e duas já abrem o buraco. Sensor mais espaçado (Libre 1 pelo leitor, de 15 em 15 min) usa 1,5 vez o intervalo dele, senão nada se ligaria (`gapLimit`, em `liveChart.js`). O buraco é um ponto vazio inserido na série (`withGaps`): o `spanGaps` numérico do Chart.js não serve, porque com a linha colorida por trecho ele emenda os trechos de novo ao desenhar. Se dois uploaders enviam a mesma leitura (xDrip e AAPS, por exemplo), as duas cópias precisam ser apagadas: com uma cópia ainda lá, a leitura existe e a linha passa por ela.
- **Seta de tendência** (card "Glicose agora"): calculada pela página, com a inclinação (mínimos quadrados) das leituras mais recentes, nas faixas da Dexcom e do Nightscout: menos de 1 mg/dL por minuto, estável (→); de 1 a 2, devagar (↗ ↘); de 2 a 3, rápido (↑ ↓); 3 ou mais, muito rápido (⇈ ⇊). A janela vai da leitura mais nova para trás até juntar pelo menos 3 leituras cobrindo pelo menos 4 min, sem usar leitura com mais de 15 min, e assim se ajusta ao sensor: com leitura a cada 1 min (Libre 2 pelo Juggluco), 5 leituras em 4 min; a cada 2 min (Smart 2.0), 3 em 4 min; a cada 4 ou 5 min (Libre 2 pelo xDrip, Sibionics, Accu-Chek SmartGuide, Dexcom), 3 em 8 a 10 min. A seta que o uploader manda em `direction` nem sempre presta: o xDrip com a fonte "NSEmulator" manda "Flat" em quase toda leitura, e leituras de minuto em minuto viram setas duplas por ruído. Ela só vale quando faltam leituras para o cálculo (o Libre 1 por escaneamento, a cada 15 min, ou o sensor parado). Testada com 30 dias de dados reais e com as mesmas leituras reamostradas a 2, 3, 4 e 5 min, a regra foi a melhor ou empatou em todos os intervalos, contra janelas fixas de 10, 12 e 15 min. A variação ao lado ("+3 mg/dL em 14 min") usa as mesmas leituras: o ritmo calculado vezes o período coberto, para nunca contradizer a seta (a diferença entre as duas últimas leituras, com um pico do sensor no meio, podia dizer "−14 em 10 min" ao lado de "Estável"); sem cálculo, é a diferença entre as duas últimas. Passar o mouse no texto da tendência diz de onde ela veio e, calculada, com quantas leituras e o ritmo por minuto (`trend.js`).
- **Glicose na aba do navegador** (no computador): o título vira "128 → · GlicoPage" e o ícone da aba mostra o número numa gota (a do logo) na cor da faixa, para acompanhar com o GlicoPage numa aba de fundo. Com a aba escondida, o Tempo real para de atualizar (poupa bateria e dados); só para o título e o ícone, uma consulta pequena das leituras por minuto continua (o navegador não deixa menos que isso em segundo plano). Leitura com mais de 15 min: "—" e ícone cinza, nunca o número velho; sem leitura, desconectado ou imprimindo, o título e o ícone de sempre. No celular as abas não aparecem e nada é buscado em segundo plano. O ícone do app instalado não muda: com o app fechado nada roda, e um número ali ficaria parado com cara de atual (`tabGlance.js`, `ui/tabGlance.js`).
- **Leitura antiga** (o sensor ou o celular parou de enviar): até 15 min, o card mostra "Glicose agora" normalmente. De 15 min a 1 h, vira "Glicose às HH:MM", com o valor apagado e riscado e o anel cinza e tracejado, sem seta, tendência nem variação (que enganariam), com o selo vermelho "Sem leitura há N min" e sem projeção no gráfico. Depois de 1 h, vira "Sem leituras recentes": o valor some e fica só "Última: N mg/dL às HH:MM". O gráfico continua no horário atual (`liveWindow`) e anda a cada minuto, com um vazio desde a última leitura, para mostrar os bolus e a insulina agindo depois dela. O card muda de estado no minuto em que a leitura fica antiga, sem esperar a próxima busca (`readingFreshness`; limites em `LIMITS` de `config.js`).
- **Busca só o que muda**: a cada atualização, as leituras recentes, o loop, as propriedades (IOB, COB, basal) e os tratamentos das últimas 2 h. O resto das 24 h de tratamentos vem do cache e é renovado a cada meia hora ou na hora em que algo é gravado pelo app; o status do servidor, a cada 10 min; as permissões da credencial e o tamanho do banco, ao abrir a página e a cada 3 h. Com AAPS (microbolus e basais temporárias), é a diferença entre centenas de KB e poucos KB por minuto.
- **Gráfico das últimas 3, 6, 12 ou 24 horas** pelo tempo (qualquer sensor; a escolha fica salva no navegador), com a escala acompanhando a glicose (sempre com a faixa-alvo, de 40 a 400 mg/dL) e os bolus (▼, em U) e carboidratos (●, em g) marcados em cima da curva, sem os microbolus automáticos. Bolus e carboidratos a menos de 10 min um do outro têm um rótulo só ("40 g · 4 U"). A projeção é de 90 min e usa só as últimas 3 h.
- **Insulina dos bolus**, embaixo do gráfico e no mesmo eixo de tempo: a soma de todas as doses (com os microbolus do loop), até 90 min à frente, tracejado depois de "agora". **Ativa** mostra quanto das doses ainda falta agir (U, a insulina ativa dos bolus) e **Ação**, quanto age em cada momento (U/h, com o pico em 75 min nas curvas rápida e ultrarrápida). A escolha fica salva no navegador. Usa a curva e a DIA da insulina ativa; conta só os bolus (o loop também conta as basais temporárias). Os dois eixos vão no mínimo até 0,2 (U e U/h), com as casas decimais que a marca precisa: o resto de um bolus antigo (0,03 U horas depois) fica perto do chão, como é, e não esticado até o topo; quando a insulina acaba, a curva desce até zero e para.
- **Hoje**: tempo no alvo e média desde 00:00 (o histórico vem numa busca, desde 00:00 ou 12 h atrás, o que vier antes, que o cache reaproveita por 30 min e que também serve ao gráfico de 6 e 12 h; com o de 24 h escolhido, desde 24 h atrás, para não deixar mais lenta a abertura de quem não o usa; mais as leituras recentes; como no relatório, a busca se divide quando o Nightscout corta o resultado, e sem o histórico completo o "No alvo" e a "Média" mostram "--" em vez de valer só para as últimas horas), carboidratos e insulina somados, e o último bolus e os últimos carboidratos das últimas 24 h (com o gráfico de 24 h, os tratamentos vêm das últimas 30 h, para a insulina e os carboidratos que ainda agem no começo dele).
- **Tempo de uso**: sensor, cânula e bateria da bomba pelos plugins do Nightscout (`sage`, `cage`, `bage`) ou, sem eles, pela troca mais recente registrada nos últimos 30 dias (Sensor Start/Sensor Change, Site Change, Pump Battery Change). O tempo aparece em dias e horas ("10 dias e 15 horas", `ageText`), sem aumentar a altura das linhas. O **sensor** fica no card **Glicose agora**, no computador e no celular: todo mundo tem um. **Loop, cânula e bateria da bomba** ficam num card próprio, que só aparece com dados de loop ou da bomba, com o título do que mostra ("Loop", "Bomba" ou "Loop e bomba"); no computador ele fica embaixo da glicose, e no celular, depois do gráfico (`paintLoopCard`, em `ui/devices.js`). Com o loop parado (última decisão há mais de 20 min), o card mostra "Parado há X min", e o card da glicose ganha uma faixa vermelha, "Loop parado há X min (última decisão às HH:MM)", que some quando o loop volta. Ela fica no card da glicose para estar à vista sem rolar: no celular, o card do loop só aparece depois do gráfico, e no **modo painel** ele e os avisos da conexão ficam escondidos.
- **Cores das mensagens**: vermelho é o que não funcionou (conexão, inclusive a reconexão automática da conexão salva, período inválido, falha ao carregar ou gravar, leitura parada, loop parado, banco cheio); amarelo é aviso, quando funcionou mas com ressalva (parte dos dados não baixou ou o Nightscout limitou a resposta, no Relatório e no Diário; banco a partir de 60% ocupado; bateria baixa; cânula com 3 dias ou mais; sensor com 10 dias ou mais); azul só informa (desconectado, período sem leituras). O aviso no topo segue o mesmo esquema (`showNotice(texto, 'error' | 'warn' | 'info')`), e a luz do botão de conexão fica vermelha com algum problema e amarela só com avisos.
- Os números usam vírgula decimal (1,25 U), em todas as telas.
- **No celular** (uma coluna, até 767 px): o card do loop, quando existe, fica depois do gráfico, para o gráfico aparecer sem rolar; os gráficos têm eixos mais estreitos, sem o título do eixo da glicose nem o rótulo "alvo 70–180", e a fase forte da insulina traz só o intervalo. Os campos têm 16 px (com menos, o Safari do iPhone amplia a página ao tocar) e os numéricos abrem o teclado decimal, aceitando vírgula ou ponto (`parseDecimal`). No app instalado no iPhone, o cabeçalho fica abaixo da barra de status e do notch (`viewport-fit=cover` e `safe-area-inset`). O cabeçalho some ao rolar para baixo e só volta numa subida de verdade (~160 px seguidos) ou perto do topo, com as abas sempre no alto (`headerScroll.js`); o botão de conexão mostra só a luz, para o nome do app caber. No Diário, cada dia mostra a faixa, os quatro primeiros números da glicose e o resumo da insulina e da alimentação, e o resto abre em "Mais números do dia" (na impressão, tudo aparece). Em tela de toque, as datas da tabela de dias do relatório têm área de toque de ~40 px.

**Sem cálculo padrão para IOB e COB.** Cada cálculo muda o número, e nenhum é mais certo que o outro: quem avalia é a pessoa. Enquanto ela não escolhe, a página não mostra insulina nem carboidratos ativos calculados por ela: aparece "--" com "cálculo não escolhido" e o link "escolher", que abre as opções com esse aviso. O valor que o loop envia continua aparecendo ("enviada pelo loop"), porque é o dele, não um cálculo da página. Sem a escolha, também ficam sem o que depende dela: o gráfico da insulina dos bolus (pede a escolha) e as fases de ação forte, as linhas de IOB e COB do Diário (com um aviso nas camadas do gráfico) e o cartão Correções do relatório, cuja conta usa a curva; o cabeçalho impresso diz que o cálculo não foi escolhido. Os carboidratos ativos usam a insulina agindo, então só se calculam com as duas escolhas. A escolha fica salva neste navegador, para cada Nightscout (`glc.insulin:<endereço>` e `glc.cob:<endereço>`).

A insulina ativa (IOB) mostra embaixo de onde veio o número. Em "escolher" (depois, "alterar") se escolhe a curva:

- **Igual ao Nightscout**: o valor dele, quando o plugin `iob` está no `ENABLE`. Sem o plugin, a do loop (registro dos últimos 30 min) ou o cálculo pelos bolus registrados, com a mesma curva do Nightscout e a DIA do perfil (sem perfil: 3 h).
- **Rápida** (Humalog, Novorapid, Apidra) ou **ultrarrápida** (Fiasp, Lyumjev): a do loop, quando ele envia (ele já usa a curva dele); sem loop, os bolus registrados pela curva exponencial do AAPS e do Trio, com pico em 75 min e a DIA do perfil (no mínimo 5 h). Com o pico padrão, as duas dão o mesmo número; cada uma guarda o seu ajuste. A curva do Nightscout é a de uma insulina rápida antiga, esticada pela DIA: com DIA de 5 h, ela mostra 59% da dose por agir em 2 h, contra 45% (0,1 U/kg) e 56% (0,2 U/kg) na curva da bula da Fiasp.
- **Pico da ação** (só nas curvas rápida e ultrarrápida): ajustável de 35 a 120 min, como o "Free-Peak" do AAPS. O padrão é 75 min nas duas. Na ultrarrápida, o AAPS usa 55, perto do pico da insulina no sangue (55 a 63 min); o do efeito na glicose, que é o que a IOB precisa, vem depois: a [bula da Fiasp](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=834e7efc-393f-4c55-9125-628562a8a5cf) mede 91, 122 e 133 min com 0,1, 0,2 e 0,4 U/kg. Com 75 min e DIA de 5 h, falta agir 41% da dose em 2 h (29% com 55), contra 45% na curva da bula para 0,1 U/kg. O pico é a hora em que a ação é mais forte, não a hora em que ela começa a aparecer no sensor. Vale para IOB, COB, o gráfico da insulina e o Diário, e fica salvo por Nightscout e por curva. Voltar ao padrão apaga a escolha.
- **Gráfico da insulina dos bolus:** aparece sempre que os tratamentos vieram, em 3, 6, 12 ou 24 h. Sem bolus agindo no período, fica vazio, com o aviso "Nenhuma insulina de bolus agindo nas últimas N h"; onde a insulina acabou, as curvas não são desenhadas (sem um traço no zero).
- **Fase de ação forte**, por dose (`doseActionWindows`): a curva de uma dose tem sempre a mesma forma, então a fase forte (ação acima de 70% do pico) e o pico ficam a distâncias fixas do bolus, e uma dose nova não muda a fase da anterior. No gráfico da insulina dos bolus, uma faixa sombreada por dose, com o pico marcado na curva somada; a fase que importa agora (a atual, a próxima ou a última) traz o intervalo no rótulo ("forte 13:10–14:40 · pico 13:50"), as outras só o pico. No gráfico da glicose, onde se vê o efeito, uma faixa clara por dose, o **período de atenção** (`attentionWindows`): de quando a pessoa costuma ver a insulina começar a agir (45 min depois do bolus, ajustável de 15 a 90 em "alterar"; `glc.attention:<endereço>`) até o fim da ação forte. As faixas se somam onde se sobrepõem (a cor fica mais forte onde há mais insulina agindo ao mesmo tempo) e somem quando a ação forte termina. Uma linha acima do gráfico diz o horário, com doses próximas num período só: "Fique atento das 12:45 às 14:27" e, depois que começa, "Fique atento até 14:27". O texto fica fora do gráfico porque, no celular, os rótulos das doses o cobriam. O começo é uma observação da pessoa, não o pico: não entra em nenhuma conta. Microbolus do loop e bolus automáticos não são marcados. É a curva teórica: no sensor, o efeito costuma aparecer mais tarde, principalmente com refeição. Na curva do Nightscout, o pico fica em 75 min × DIA ÷ 3 (com DIA de 5 h, mais de 2 h depois do bolus); as curvas rápida e ultrarrápida têm o pico fixo.

Os carboidratos ativos (COB) também dizem de onde vieram, e o "escolher" (depois, "alterar") deles escolhe o cálculo (salvo do mesmo jeito):

- **Pelo tempo, como o Nightscout**: o valor dele (plugin `cob`), o do loop (últimos 10 min) ou o cálculo pelos registros, com o algoritmo do Nightscout. Cada refeição começa a ser absorvida 20 min depois, na velocidade `carbs_hr` do perfil (sem ela, 20 g/h, o padrão do Nightscout), uma depois da outra, e a insulina agindo atrasa a absorção.
- **Pelo sensor, como o AAPS**: o do loop ou o algoritmo do AAPS (sensibilidade oref1, padrões do AAPS; conferido no código do AAPS 4.0). A cada 5 min, o desvio é a variação da glicose menos o efeito esperado da insulina; enquanto houver COB, absorve o desvio, no mínimo 8 mg/dL, × relação ÷ ISF, e o que sobra depois de 6 h é descartado. Busca as leituras das últimas 6 h. Diferenças do AAPS: sem autosens (usa o ISF do perfil) e só a insulina dos bolus.

Nos dois, a insulina agindo vem da curva escolhida para a IOB. Sem sensibilidade e relação de carboidratos no perfil, o COB não é calculado.

O **status do Nightscout** (endereço, credencial, sensor enviando, banco de dados, baterias) fica no botão de conexão do cabeçalho, em qualquer aba. A luz fica verde sem avisos, amarela com aviso e vermelha com problema. O painel é verificado de novo a cada abertura (com as mesmas regras de busca acima) e mostra só o que precisa de atenção, uma frase por problema; abaixo, o endereço (link para o Nightscout), a versão e o tipo de credencial. "Detalhes" mostra a leitura mais recente, o espaço ocupado no banco de dados e a bateria de cada aparelho; "Desconectar" fica em "Trocar de Nightscout". Token só de leitura é o recomendado: não conta como aviso.

## Alarmes no navegador

Ficam no sino do cabeçalho (apagado: desligados; aceso: ligados; cortado: sem som; vermelho pulsando: alarme agora). O painel diz quando tocam: abaixo e acima da faixa-alvo do Nightscout, ou dos seus limites.

- Confere no ritmo do sensor: 30 s depois da próxima leitura esperada, com o intervalo medido nas últimas leituras (1 a 5 min). Atrasada, sem leitura ou sem conexão: a cada minuto. Regras em `app/js/alarm.js`.
- Toca na hora quando o estado muda (normal, baixa, alta, sem leituras, sem conexão). Enquanto continua, repete a cada leitura nova, com pelo menos 5 min entre os toques.
- Ligados ou não fica salvo no navegador (`glc.monitor.on`): ao recarregar, voltam depois de conectar. O som só é liberado no primeiro toque na página. Desconectar desliga os alarmes.
- Avisa quando as leituras param de chegar (mais de 15 min). Leituras antigas não disparam alerta de glicose.
- Avisa separadamente quando **não consegue falar com o Nightscout** (internet, servidor fora do ar ou credencial recusada).
- O limiar padrão é a faixa-alvo do Nightscout (`BG_TARGET_BOTTOM`/`BG_TARGET_TOP`), ou os limites personalizados: baixa de 40 a 150 mg/dL, alta de 120 a 350 e a baixa pelo menos 20 abaixo da alta (senão o alarme tocaria o tempo todo; o valor não é salvo e o painel explica).
- Cada verificação busca a leitura mais recente direto do servidor, sem cache.
- No celular com a tela desligada ou o navegador em segundo plano, o sistema congela a página. Use com a tela ligada (o app pede o Wake Lock). No celular e no tablet, o painel do sino diz isso, em destaque, logo abaixo da descrição (`isHandheld`, em `alarm.js`); no computador, não aparece.
- **Não substitui** os alarmes do app do sensor, do celular ou da bomba.

## Previsão

Usa a previsão publicada pelo **Loop/AAPS/OpenAPS** no `devicestatus`, quando existe. Sem ela, uma estimativa local (`forecast.js`):

- **Pelas curvas parecidas** (`analogForecast`): o que a glicose fez depois dos 40 momentos dos últimos 30 dias mais parecidos com agora. Cada momento é descrito pela forma da curva na última hora (de 5 em 5 min, relativa a agora), o valor atual, o horário (no fuso do paciente), a insulina rápida das últimas 4 h (bolus, sem os microbolus do loop e sem a insulina de ação longa) e há quanto tempo foi o último bolus. As variáveis são padronizadas, e a estimativa é a média do que veio depois dos vizinhos, pesada pela proximidade. Não usa ISF, relação de carboidratos nem a curva da insulina, e não depende da escolha do cálculo de IOB/COB: o efeito da insulina e da comida da pessoa já está no que aconteceu depois. Os momentos (um a cada 10 min, com os 90 min seguintes) são montados uma vez com as leituras e os bolus dos 30 dias, buscados em segundo plano e refeitos a cada 6 h (`analogLibrary`, `ui/livePattern.js`); com a conexão lembrada, as leituras ficam guardadas no navegador e cada abertura busca só as últimas 12 h: com sensor de 1 min, ~3.700 momentos em ~20 ms, e cada estimativa em ~1 ms.
- **Pelo hábito** (`habitForecast`), enquanto não há histórico para as curvas parecidas (menos de ~3 dias de leituras, ou antes de a busca terminar). A glicose volta, aos poucos, ao que costuma ser naquele horário: `v(t) = v0 + (1 − e^(−t/130 min))·(padrão(agora + t) − v0)`, mais um pouco da tendência dos últimos 25 min. O padrão (`dailyPattern`) é a mediana das leituras a até ±30 min do horário nos últimos 14 dias, no fuso do paciente, buscadas em segundo plano e refeitas a cada 6 h (`ui/livePattern.js`). Horário com leituras de menos de 3 dias, ou antes de a busca terminar: a mediana das leituras do dia. Não usa a insulina.
- A estimativa com IOB/COB pelo ISF e pela relação de carboidratos do perfil (`localForecast`) continua em `forecast.js`, mas o Tempo real não a usa mais: nos testes abaixo, ela errava bem mais do que as outras.
- **Chance de baixa** (só com as curvas parecidas): quantos dos 40 momentos parecidos ficaram abaixo de 70 mg/dL nos 30 min seguintes, partindo da glicose de agora (`lowRisk`). Com a glicose ainda em 70 ou mais e pelo menos 8 dos 40, aparece uma linha em amarelo embaixo do gráfico ("Chance de baixa: em 9 dos 40 momentos parecidos com agora, a glicose ficou abaixo de 70 mg/dL nos 30 min seguintes."); a conta de agora fica sempre em "Como ler o gráfico". É só texto, não toca: o alarme de glicose baixa continua pela leitura. Num teste com 70 dias reais (05/10 a 13/12/2026, 86 hipos abaixo de 70), comparando 17 formas de aviso:

  | Aviso | Hipos avisadas | Antes da hipo | Abaixo de 54 avisadas | Avisos sem hipo por dia |
  |---|---|---|---|---|
  | Tendência dos últimos 15 min projetada 30 min abaixo de 80 (como o Basal-IQ) | 90% | 35 min | 18 de 23 | 15,4 |
  | Tendência projetada 30 min abaixo de 70 | 78% | 31 min | 17 de 23 | 12,1 |
  | Linha das curvas parecidas abaixo de 70 em 30 min | 6% | 13 min | 0 de 23 | 0,1 |
  | **8 ou mais dos 40 momentos parecidos abaixo de 70 em 30 min** | **71%** | **26 min** | **13 de 23** | **5,2** |
  | Regressão logística (chance ≥ 5%) | 81% | 40 min | 19 de 23 | 6,3 |

  A linha da estimativa quase não mostra hipo: é a média dos vizinhos, e na maioria deles a glicose não caiu. A tendência avisa de mais hipos, mas com o sensor de 1 min, que oscila, dá três vezes mais avisos sem hipo. Dos avisos sem hipo da chance de baixa, 7 em cada 10 foram com a glicose entre 70 e 80.
- **Sem dados suficientes**, a previsão desce de nível até onde os dados alcançam (a frase em "Como ler o gráfico" diz qual entrou):
  1. **Loop**: a previsão do `devicestatus`, quando existe; nada abaixo entra.
  2. **Curvas parecidas**: precisam de pelo menos 400 momentos na base (`ANALOG_MIN_ROWS`; cada um com a hora antes e os 90 min depois com leituras, ~3 dias de sensor sem buracos grandes) e da última hora utilizável (no máximo 3 dos 12 pontos de 5 min faltando; buracos de até 15 min são interpolados). Não saem sem uma das duas, nem enquanto a busca dos 30 dias não termina, logo ao abrir a página. Bolus registrado não é obrigatório: sem ele, a insulina entra como zero e o resto funciona.
  3. **Hábito**: com leituras de pelo menos 3 dias naquele horário (±30 min) nos últimos 14 dias, puxa para o padrão do horário ("…segue o que a glicose costuma fazer neste horário…"); sem isso, para a mediana das leituras do dia, desde 00:00 ou das últimas 12 h ("…puxa a glicose para a mediana das últimas horas…"). A faixa vem dos erros do próprio hábito nesses dias ou, sem eles, de como a glicose variou nas leituras do dia.
  4. **Sem leitura nenhuma**: não há previsão.

  Numa instalação nova, a estimativa começa pela mediana das últimas horas, passa ao padrão do horário em cerca de 3 dias e às curvas parecidas logo depois. No uso normal, um buraco do sensor na última hora volta ao hábito só enquanto durar.
- **Faixa de incerteza** em volta da linha, para a glicose real cair dentro dela 8 em cada 10 vezes:
  - **pelas curvas parecidas**, onde ficaram 8 em cada 10 dos momentos parecidos (do 10º ao 90º percentil, pesados pela proximidade): no teste abaixo, a glicose real ficou dentro dela 77 a 79% das vezes;
  - **pelo hábito**, de quanto a própria estimativa errou com os dados da pessoa (`habitSkill`): com as leituras dos 14 dias (as mesmas do padrão), ela é refeita a cada 30 min desses dias e comparada com o que a glicose fez em 5, 10, … 90 min. Cada instante usa o padrão sem o dia do horário previsto, para a resposta não entrar na pergunta. A faixa vai do 10º ao 90º percentil desses erros, e embaixo do gráfico aparece o erro médio em 30 e 60 min e o número de testes. A conta usa contagem por valor em cada faixa de 5 min (com sensor de 1 min, 14 dias em ~50 ms). Até as leituras chegarem, a faixa de antes;
  - **só com os momentos parecidos com agora** (`situationSkill`): sem bolus nem carboidrato nas 3 h antes (ou com, como agora), na mesma parte do dia (±3 h) e com a glicose estável (ou subindo/descendo, como agora). Os bolus e os carboidratos dos 14 dias vêm de duas consultas pequenas (`find[insulin][$gt]=0` e `find[carbs][$gt]=0`). Com menos de 40 momentos parecidos, sai a parte do dia, depois a insulina; a tendência fica por último. A frase embaixo do gráfico diz quais filtros entraram. Num teste com 90 dias reais (canetas, quase sem carboidrato registrado), cada dia calculado só com os 14 anteriores, em 90 min:

    | Situação | Sem filtros: largura · dentro | Com filtros: largura · dentro |
    |---|---|---|
    | Sem bolus/carbo nas 3 h antes | 80 mg/dL · 85% | **69 mg/dL · 80%** |
    | Madrugada (0–6 h) | 80 · 91% | **61 · 83%** |
    | Com bolus/carbo nas 3 h antes | 80 · 76% | **89 · 79%** |
    | Glicose subindo/descendo (30 min) | 50 · 66% | **72 · 77%** |

    A faixa fica estreita quando nada está agindo e mais larga quando deve, sempre perto de 8 em cada 10 vezes; sem os filtros, ela sobrava num caso e faltava no outro.
  - a previsão do loop vem sem faixa.
- **Estimativa de 30 min atrás**: uma linha fina pontilhada com o que a página teria mostrado há 30 min, pelo mesmo método de agora, até a leitura mais nova, e uma frase comparando ("Há 30 min, a estimativa para agora era 175 mg/dL; a leitura é 178, 3 acima."). Com o loop, é a previsão que ele mandou perto daquele horário (a página busca os 12 registros mais novos do devicestatus); pelas curvas parecidas e pelo hábito, a mesma conta só com as leituras e os registros até ali.

**De onde vêm os números.** Backtest com 9 meses de um Nightscout real (março a novembro de 2026: canetas, sensor ruidoso com leituras de 2 a 4 min, cerca de 5 bolus por dia e quase nenhum carboidrato registrado), repetindo a conta do Tempo real a cada 30 min (9.238 instantes) e comparando com a glicose medida depois:

| Erro médio (mg/dL) | 15 min | 30 min | 60 min | 90 min | viés em 90 min |
|---|---|---|---|---|---|
| Estimativa anterior (tendência + insulina das correções) | 13,3 | 19,2 | 29,1 | 35,9 | −11,8 |
| Repetir o valor atual | 11,8 | 17,0 | 25,5 | 31,2 | +0,8 |
| **Pelo hábito** | **11,6** | **16,3** | **22,8** | **26,1** | **−1,1** |

- A estimativa pelo hábito ganhou em todos os meses e em todos os recortes: logo depois de uma correção (90 min: 61 → 31; a anterior previa quedas que não vinham, viés de −51), com glicose acima de 180 (46 → 31) e abaixo de 90 (42 → 28).
- Numa regressão (ajustada em março a agosto e testada em setembro a novembro), a insulina das correções quase não acrescentou (peso de 0,05 a 0,1), e o padrão do horário foi o sinal que mais ajudou.
- Os parâmetros quase não mudam o resultado (τ de 110 a 150 min, 7 a 28 dias, janela de ±15 a ±60 min: diferença ≤ 0,3 mg/dL), o que reduz o risco de terem sido ajustados demais para uma pessoa só. Mesmo sem o padrão (instalação nova), só puxando para a mediana do dia, erra 28 em 90 min.

**Curvas parecidas.** Backtest com os dados reais da mesma pessoa de 27/11 a 13/12/2026 (quando os carboidratos passaram a ser registrados; sensor de 1 min), a cada 10 min (1.911 instantes), cada dia calculado só com os 30 dias antes dele:

| Erro médio (mg/dL) | 30 min | 60 min | 90 min | subidas inesperadas, 60 min |
|---|---|---|---|---|
| Escolha anterior (hábito, ou IOB/COB com carboidratos registrados) | 19,1 | 25,6 | 27,8 | — |
| Sempre IOB/COB | 23,9 | 34,5 | 38,1 | 88 |
| Pelo hábito | 14,5 | 19,9 | 22,5 | 60 |
| **Curvas parecidas** | **13,7** | **19,3** | **22,9** | **48** |

- "Subidas inesperadas": a glicose subiu 40 mg/dL ou mais em 1 h e o hábito previa menos de 10. Ali a insulina faz diferença: sem ela, as curvas parecidas erram 53.
- A estimativa com IOB/COB previa, em média, a glicose 24 a 40 mg/dL abaixo da real em 60 min (quedas pela insulina que não vinham), e a escolha anterior trocava o hábito por ela justamente depois das refeições.
- Os gramas de carboidrato pioraram as curvas parecidas (19,8 em 60 min; e 18,7 contra 18,3 mesmo comparando só dias com carboidrato registrado): com canetas, o bolus já diz quanto se comeu, e nos dias sem registro a refeição aparece como 0 g e afasta justamente as refeições parecidas.
- Com 14 dias de histórico, 0,3 mg/dL a mais do que com 30; com 20 ou 60 vizinhos, até 0,4 a mais ou a menos. Também foram testados, nos mesmos dados: uma rede neural pequena (GRU), 19,0 em 60 min, mas precisaria de treino no navegador; regressão linear, 20,0 (21,4 com insulina e carboidrato); filtro de Kalman, 22,5, igual a repetir o valor atual; e o Chronos-2 (modelo de base, sem treino), 20,6.

A estimativa é orientativa, e a faixa mostra o quanto ela pode errar. Não use para decidir doses.

## Diário

A aba **Diário** mostra os dias de um período, um embaixo do outro, como o relatório "Dia a dia" do Nightscout: é o que se rola na consulta. O **Relatório** continua sendo o resumo do período.

- **Período:** o mesmo seletor do Relatório (3, 7, 14, 30 ou 90 dias, ou "Outro" com as datas), com período próprio; padrão de 7 dias. **Ordem:** mais recentes ou mais antigos primeiro (salva neste navegador).
- **Média do período:** glicose de todas as leituras (faixas, média, CV, mínima e máxima, uso do sensor, hipoglicemias) e, por dia, insulina (total, bolus e basal com a %, basal programada, temporárias a mais e a menos, SMB) e alimentação (carboidratos, proteína e gordura quando registradas). Insulina e alimentação: média dos dias completos com registros.
- **Um cartão por dia**, com o gráfico à esquerda e os números do dia à direita (os mesmos da média, só do dia, com a barra bolus × basal no lugar da pizza do Nightscout). No celular, os números vão para baixo do gráfico.
- **Gráfico do dia** (00:00–24:00, fuso do paciente), com camadas que se ligam e desligam (salvas neste navegador):
  - glicose colorida pela faixa, sempre;
  - **bolus** e **carboidratos** com as quantidades;
  - **insulina ativa** total: bolus mais a basal líquida (temporárias e SMB acima ou abaixo da programada, que pode ficar negativa), pela curva, pico e DIA do Tempo real;
  - **carboidratos ativos** calculados pelos registros e pelo perfil que valia naquele dia (ISF, relação e absorção), no mesmo modo escolhido para o COB do Tempo real, sem o valor do loop. Pelo tempo, segue o modelo do Nightscout; pelo sensor, o cálculo do AAPS ponto a ponto, numa passada só pelo período, começando 6 h antes de cada dia para as refeições da véspera. A legenda diz qual modo está em uso. Pelo sensor, a curva costuma zerar bem antes: quando a glicose sobe depois da refeição, o AAPS conta os carboidratos como absorvidos mais depressa do que a taxa fixa do Nightscout. Nos trechos sem leitura (inclusive antes da primeira leitura do período), absorve o mínimo, 8 mg/dL a cada 5 min;
  - **basal** numa faixa embaixo: entregue (com temporárias e suspensões) sobre a programada, tracejada;
  - **anotações e eventos:** os pontuais (trocas de sensor, cânula e perfil, anotações, observações dos registros) como linhas pontilhadas com o texto no alto (o local da aplicação e o do sensor ficam só em "Registros do dia": um texto longo por dose cobria os outros); os com duração (exercício, alvo temporário, override, loop desligado, troca de perfil temporária, bomba suspensa) como faixas, com o nome embaixo;
  - **glicemia de dedo** como ponto vermelho.
  Insulina e carboidratos ativos não têm eixo: o valor aparece ao passar o mouse.
- **Registros do dia** (abre num clique): bolus, carboidratos (com gordura e proteína), glicemia de dedo, anotações, trocas, alvo temporário, exercício e eventos da bomba. Os SMB aparecem somados numa linha.
- Só os dias perto da tela são desenhados (90 dias seriam 90 gráficos de uma vez); antes de imprimir, todos. Ao trocar de período, um cartão no alto mostra o progresso da busca e os dias que estavam na tela ficam apagados até os novos chegarem, já desenhados (o mesmo cartão do Relatório, em `js/ui/loading.js`). Voltar à aba sem mudar nada não redesenha.
- No Relatório, clicar numa barra de "Tempo nas faixas, dia a dia", numa data de "Estatísticas de cada dia" ou num quadro dos perfis diários abre o Diário no período do relatório, rolado até aquele dia.
- Busca o período de uma vez (e os tratamentos desde 24 h antes, para a insulina ativa e a basal que vêm do dia anterior). Tratamentos repetidos (mesmo tipo e valores, menos de 1 min) contam uma vez.
- "Imprimir" na aba imprime a média e todos os dias do período, até quatro por página, sem os registros. Para o médico, a impressão do Relatório continua sendo a principal.
- **Números do dia**, ao lado do gráfico e da altura dele: a faixa das cores, os números da glicose (no alvo, abaixo, acima, média, CV, mínima e máxima, uso do sensor, hipoglicemias) e uma linha de resumo, "Insulina 40,3 U (bolus 42%, basal 58%) · Carboidratos 150 g" (`dayInsulinLine`). O detalhe da insulina (basal programada, temporárias, microbolus) e da alimentação abre em "Mais números do dia". Na impressão, tudo aparece.
- **"Incluir na impressão do relatório"**, em cada dia, marca o dia para o anexo do relatório impresso. No Relatório, ao lado de "Imprimir", aparece quantos dias vão no anexo e quantos foram marcados no Diário ("Anexo da impressão: 3 dias (1 marcado no Diário)", `annexText`).
- **No celular**, as 7 camadas do gráfico ficam recolhidas em "Camadas do gráfico (7 de 7)", e a média do período mostra a glicose e um resumo da insulina e da alimentação por dia, com o detalhe em "Mais números do período".

### Relatório impresso para o médico

Tudo sai de uma impressão só, pelo botão "Imprimir" do Relatório:

- **Tipo de tratamento** (`detectTherapy`, em `insulin.js`), abaixo do período na tela e no cabeçalho impresso, como no AGP: bomba com loop pelas basais temporárias, microbolus ou o nome do loop; bomba pelas trocas de cânula, de bateria e de reservatório, suspensões e bolus estendidos; senão, com doses de insulina, múltiplas doses (canetas ou seringas). Junto, as insulinas registradas (o xDrip grava o nome de cada uma). Sem nenhuma dose no período: "não identificado".
- **Cabeçalho:** período, fonte, metas, as faixas usadas e as premissas da insulina: a curva da insulina ativa (com pico e DIA) e o loop visto nos registros (AAPS, Trio, iAPS, Loop ou OpenAPS pelo uploader, com o número de basais temporárias e microbolus do período).

- **Perfis diários** (seção do relatório, também na tela): o período inteiro, um quadro por dia em semanas do calendário que começam no dia de costume do idioma (domingo em pt-BR, pt-PT e inglês; segunda em espanhol e francês, pelos dados de localidade do navegador), com o % no alvo, a média do dia (na cor da faixa dela; no celular, só os números) e ▼ nos dias com hipoglicemia abaixo de 54 mg/dL. Clicar num quadro abre o dia no Diário.
- **Anexo: dias em detalhe** (só no papel, depois do espaço para anotações do médico, dois a três dias por página): o mesmo cartão do Diário, com o gráfico de todas as camadas e os números do dia. Entram os dias marcados no Diário e até 4 sugeridos: os com hipoglicemia abaixo de 54 (os mais graves primeiro), o pior dia em tempo no alvo (abaixo de 70%, com sensor em pelo menos 70% do dia) e o de mais hipoglicemias. O diálogo de impressão lista cada dia com o motivo; desmarcar um dia sugerido fica lembrado, e desmarcar um dia marcado tira a marca. Escolhas só neste navegador.

## Métricas

- **Tempo nas faixas:** em percentual e em horas/minutos por dia.
- **GRI** (Glycemia Risk Index, Klonoff 2023): de 0 a 100, zonas A–E, com os componentes de hipo e hiperglicemia.
- **Perfil 24h no formato AGP:** mediana, faixa de 25 a 75% e faixa de 5 a 95%.
- **Eventos do consenso de 2023 (tabela 4), com limiares fixos:**
  - hipoglicemia (< 70 por ≥ 15 min);
  - nível 2 (< 54 por ≥ 15 min);
  - prolongada (< 70 por > 120 min);
  - glicose alta (> 180) e muito alta (> 250);
  - hiperglicemia prolongada (> 250 por ≥ 90 min em 2 h).
- **Madrugada (00:00–05:59) × dia.**
- **Padrões** (como no Dexcom Clarity e no LibreView, `patterns.js`): o mesmo tipo de evento no mesmo pedaço do dia (madrugada, manhã, tarde, noite) em vários dias. Baixa é hipoglicemia (< 70 por ≥ 15 min); alta, > 250 por ≥ 15 min (> 180 apareceria depois de quase toda refeição). O evento conta no pedaço do dia em que começou. Um padrão precisa de pelo menos 3 dias e de um quarto dos dias com leituras, contando no máximo 30 dias (um quarto de 90 dias seriam 23 dias: nada viraria padrão); em períodos mais longos, de 10% dos dias (14 dias → 4; 30 → 8; 90 → 9). O cartão diz quantos dias valem no período. Aparecem até 4, baixas primeiro. Cada padrão lista os dias que o formam, e o clique no dia abre o Diário.
- **Uso do loop** (como o tempo em modo automático do CareLink, `loopUsage.js`), só quando os tratamentos do período mostram um loop (basais temporárias, SMB ou o nome do loop): parte do período com o loop ativo (dois status com até 20 min entre eles, o mesmo limite do aviso de loop parado), as paradas maiores que isso, loop desligado e bomba suspensa registrados, basais temporárias e microbolus por dia. Os status vêm da API v3 do Nightscout, só com a data e o aparelho (`fields=created_at,date,device`): o devicestatus completo do AAPS, com as previsões, teria dezenas de MB em 90 dias. Os status do celular com o app do sensor (xDrip, Juggluco) não contam. A API v3 precisa do token de acesso; com o API secret, ou num Nightscout sem ela, o cartão mostra o resto sem o tempo ativo.
- **Aviso de dados insuficientes** quando há menos de 14 dias ou menos de 70% de uso do sensor.
- **Ordem das análises:** dados suficientes → hipoglicemia (prioridade) → tempo no alvo → hiperglicemia → variabilidade.

O app descreve padrões, mas **não sugere doses**. Hipoglicemia grave (nível 3) é diagnóstico clínico e não é identificada pelo sensor.

## Perfis de metas

O seletor **"Perfil de metas"**, na barra de período, define a faixa-alvo e as metas usadas em cartões, análises, gráficos e impressão. Fica salvo **para cada Nightscout**, porque o Nightscout não informa idade nem gestação. Cada número foi conferido na fonte primária (detalhes em `app/js/profiles.js`):

| Perfil | Faixa-alvo | Metas | Fonte |
|---|---|---|---|
| Adulto DM1/DM2 (padrão) | 70–180 | no alvo > 70%; < 70: < 4%; < 54: < 1%; > 180: < 25%; > 250: < 5%; CV ≤ 36% | [Consenso Internacional 2019](https://doi.org/10.2337/dci19-0028) |
| Criança ou adolescente | 70–180 | iguais às do adulto; alvo estrito **70–144** > 50% (métrica emergente) | [ISPAD 2024](https://doi.org/10.1159/000543266) |
| Até 25 anos, meta HbA1c 7,5% | 70–180 | no alvo ≈ 60% | [Consenso 2019](https://doi.org/10.2337/dci19-0028) (nota da tabela 3) |
| Idoso saudável | 70–180 | no alvo ≥ 70%; < 70: ≤ 4%; CV ≤ 36% | [ADA 2026](https://doi.org/10.2337/dc26-S013), tabela 13.2 (CV: [Consenso 2019](https://doi.org/10.2337/dci19-0028)) |
| Idoso com saúde complexa ou alto risco | 70–180 | no alvo ≥ 50%; < 70: < 1%; > 250: < 10% | [ADA 2026](https://doi.org/10.2337/dc26-S013) + [Consenso 2019](https://doi.org/10.2337/dci19-0028) |
| Idoso com saúde muito complexa | 70–180 | sem metas (evitar hipo e hiperglicemia sintomática) | [ADA 2026](https://doi.org/10.2337/dc26-S013) |
| Gestação com DM1 | **63–140** | no alvo > 70%; < 63: < 4%; < 54: < 1%; > 140: < 25%; CV ≤ 36% | [Consenso 2019](https://doi.org/10.2337/dci19-0028) (tabela 4; CV: tabela 2) |
| Gestação com DM2 ou diabetes gestacional | **63–140** | sem percentuais definidos | [Consenso 2019](https://doi.org/10.2337/dci19-0028) |

Média e GMI não têm meta de consenso internacional, por isso aparecem sem selo.

**Fontes:**

- Battelino T. et al. [Clinical Targets for Continuous Glucose Monitoring Data Interpretation: Recommendations From the International Consensus on Time in Range](https://doi.org/10.2337/dci19-0028). *Diabetes Care* 2019;42(8):1593–1603.
- Battelino T. et al. [Continuous glucose monitoring and metrics for clinical trials: an international consensus statement](https://doi.org/10.1016/S2213-8587(22)00319-9). *Lancet Diabetes Endocrinol* 2023;11(1):42–57.
- de Bock M. et al. [ISPAD Clinical Practice Consensus Guidelines 2024: Glycemic Targets](https://doi.org/10.1159/000543266). *Horm Res Paediatr* 2024.
- American Diabetes Association. [13. Older Adults: Standards of Care in Diabetes—2026](https://doi.org/10.2337/dc26-S013). *Diabetes Care* 2026;49(Suppl. 1).
- Calliari L. E. et al. [How to take action beyond ambulatory glucose profile: Latin American expert recommendations on CGM data interpretation](https://doi.org/10.1186/s13098-025-01702-y). *Diabetol Metab Syndr* 2025;17:149. Base da ordem das análises do relatório, junto com o Consenso 2019.

## Qualidade do sensor

O cartão **"Qualidade do Sensor"** ajuda a separar hipoglicemias reais de leituras falsas:

- **Possíveis quedas por compressão** (deitar sobre o sensor), só à noite (22:00–07:59).
  - Critério de início da literatura: queda mais rápida que 2,5 mg/dL/min (Baysal et al., *J Diabetes Sci Technol* 2014).
  - Simplificações deste app, **não validadas clinicamente**:
    - a queda é um degrau: em até 10 min fica ≥ 25% e ≥ 30 mg/dL abaixo do valor anterior (ou, com a glicose já baixa, cai numa leitura até o piso do sensor, 40 mg/dL, perdendo ≥ 25%);
    - a glicose vinha estável (caía menos de 1 mg/dL/min nos 15 min anteriores): uma hipoglicemia de descida rápida mas contínua não é compressão;
    - a queda é medida a partir do nível dos 15 min anteriores (a mediana das leituras, se for menor que a leitura anterior), não de um pico isolado para cima: com sensor ruidoso, 107 → 150 → 107 não é queda de 43 mg/dL;
    - duração ≥ 15 min; em até 2 h volta a ≥ 90% do valor anterior, ou volta num degrau (uma leitura recupera ≥ 70% da queda).
  - Mostra o tempo abaixo do alvo com e sem esses trechos. **Nunca remove dados nem silencia alarmes.**
- **Trocas de sensor**: a comparação com o glicosímetro separa os sensores pelos eventos "Sensor Change"/"Sensor Start" do Nightscout. A aba Careportal tem o botão **"Registrar troca de sensor"**, que usa o horário do formulário (o de agora, ou o escolhido para uma troca esquecida).
- **Glicosímetro × sensor**: cada medição de ponta de dedo ("BG Check"/glicose de dedo no Careportal, ou `mbg` do uploader) é comparada à leitura do sensor mais próxima, em até ±10 min. A comparação é **por sensor**, para responder se o sensor em uso está lendo bem:
  - **Sensor atual** (quando o período chega até hoje): desde quando, em que dia está, quantas medições ficaram **perto do glicosímetro** (até 15 mg/dL de diferença abaixo de 100, ou até 15% a partir de 100, na unidade escolhida) e a diferença média em palavras, com a lista das medições (as longe em amarelo). Com 2 ou mais das últimas 3 medições longe do glicosímetro, uma linha em amarelo avisa. Só descreve: não diz para trocar.
  - **Sensores anteriores no período**: um por linha (todos os que estiveram em uso em algum momento do período, também o que já estava no corpo no primeiro dia, com só as medições de dentro do período), com dias de uso, comparações, quantas ficaram perto do glicosímetro, diferença média e MARD.
  - O **MARD** só aparece com 10 ou mais comparações no sensor: com poucas medições, um número com decimais parece mais preciso do que é. Medições sem troca de sensor registrada antes delas aparecem juntas, com o aviso. Útil para levar ao fabricante quando um sensor lê mal.

## Distribuição semanal e estatísticas por hora

- **Distribuição Semanal** (só em períodos de 30 dias ou mais): uma linha por semana do calendário (começando no mesmo dia que a grade dos perfis diários, fuso do paciente), com datas de início e fim, leituras, % hipo (abaixo da faixa-alvo do perfil), % no alvo, % hiper (acima da faixa), desvio padrão, quartil inferior, média e quartil superior. Semanas incompletas nas pontas aparecem como "parcial"; a última linha ("Todas") resume o período.
- **Estatísticas por Hora**: gráfico de candle por hora do dia (haste mín–máx, corpo quartil 25–75, traço na mediana, ponto na média) e tabela com hora, leituras, média, mín, quartil 25, mediana, quartil 75, máx e desvio padrão.
- Quartis pelo mesmo método dos percentis do perfil 24h (interpolação linear); desvio padrão populacional.

## Insulina e carboidratos

O cartão **"Insulina e Carboidratos"** mostra a dose diária registrada no Nightscout, no período e dia a dia, com gráfico e tabela:

- **Basal**: a **entregue**, calculada minuto a minuto no fuso do paciente.
  - Parte da basal programada no perfil, seguindo o histórico de perfis e as trocas de perfil ("Profile Switch": percentual, deslocamento de horário, duração; `profileJson` do AAPS).
  - Basais temporárias ("Temp Basal": absoluta ou percentual; duração 0 cancela) substituem a programada. "Suspend Pump" até "Resume Pump" conta como zero.
  - Funciona com bomba com loop (AAPS, Loop, Trio, OpenAPS), bomba sem loop e **canetas**: nesse caso, programe a basal de ação longa no perfil do Nightscout, ou registre as doses dela (veja abaixo).
  - **Basal da caneta registrada:** no dia em que há uma dose de insulina de ação longa registrada, a basal do dia é a dose injetada; nos outros, continua a do perfil.
  - Sem basal no perfil e sem temporárias, a basal aparece como "não disponível" (nunca como zero).
- **Bolus**: todos os lançamentos com insulina (refeição, correção, SMB, parte estendida do "Combo Bolus"). O SMB também aparece separado.
- **Carboidratos**: soma e número de registros por dia, só quando existirem.
- Envios duplicados (mesmo tipo e valor com menos de 1 min de diferença) contam uma vez.
- **Médias**: só dias completos com algum registro. O dia de hoje aparece como "parcial"; dias sem nenhum lançamento aparecem como "sem registros" (com a basal do perfil) e ficam fora das médias.
- Os tratamentos são baixados em pedaços de 7 dias, como as leituras, a partir de 24 h antes do período.
- Enquanto o período carrega, um cartão no alto da aba mostra o que está sendo carregado e o percentual já baixado, e o relatório anterior fica apagado por baixo (o mesmo cartão do Diário).

O cartão descreve o que foi registrado e **não sugere doses**.

### Insulina de ação longa (basal da caneta)

O xDrip registra a dose de cada caneta com o nome da insulina (`insulinInjections`), mas o Nightscout recebe tudo no mesmo campo `insulin`, como se fosse bolus. O GlicoPage separa pelo nome, assim que os tratamentos chegam (`normalizeTreatment`, em `treatment.js`; testes em `tests/basal_injection.test.js`):

- **Reconhecidas como ação longa:** Tresiba (degludeca), Lantus, Toujeo, Basaglar, Semglee e Rezvoglar (glargina), Levemir (detemir), Awiqli (icodeca), Xultophy, Soliqua e NPH (Insulatard, Humulin N, Novolin N). O nome também pode vir no campo `insulinType`, de outros apps.
- **Misturas com insulina rápida** (Ryzodeg, "70/30", Mix) continuam como bolus, porque não dá para separar as partes.
- **Marcada pelo uploader, qualquer que seja o nome:** o Juggluco manda a dose da "insulina lenta" com `notes: "Long-Acting"` e o rótulo que a pessoa deu em `insulinType` (pode ser "Basal" ou "Lenta"); o AAPS marca `isBasalInsulin: true`. As duas vão para a basal. A marca do Juggluco ("Long-Acting", "Rapid-Acting") não aparece como observação.
- **Glucy** (o antigo JugglucoNG, que assina `JugglucoNG`): manda a basal como uma nota, com `isBasalInsulin: true`, a dose em `amount` e sem o campo `insulin`. O GlicoPage lê essa nota como dose de ação longa e tira das notas o texto automático ("Basal injection: …", "Rapid-Acting"). Também passa para minutos a duração dos carboidratos (ele manda em milissegundos), mostra a intensidade do exercício e não trata como "do loop" a insulina ativa que ele pode enviar ("Enviar insulina ativa"): vale o cálculo escolhido na página. Na tela, o nome aparece como "Glucy" (a planilha exportada mantém o que está no Nightscout). Estas regras só valem para os registros assinados por ele.
- **Casas decimais:** carboidratos, proteína e gordura são usados com uma casa, e a insulina, com até três (`roundAmount`). O Glucy grava em precisão simples, e 41,6 g chegam ao Nightscout como 41,599998474121094. O registro no Nightscout não muda; os carboidratos gravados pelo GlicoPage também vão com uma casa.
- **Priming do AAPS** (`type: "PRIMING"`, a insulina para encher a cânula ou o cateter na troca) não é insulina aplicada: fica fora do bolus, da insulina ativa, da insulina do dia e do rodízio dos locais.
- **A basal da caneta fica fora do bolus:**
  - não conta na insulina ativa, na previsão, nas marcas de bolus dos gráficos nem no "Último bolus";
  - não entra nas correções nem nos bolus das refeições.
- **Onde ela aparece:**
  - no Tempo real, na linha "Última basal" ("13 U de Tresiba · há 1 h");
  - no Diário, como "Basal: 13 U de Tresiba" nos registros do dia;
  - no cartão de insulina, como a basal do dia;
  - na lista do Careportal, como "13 basal (Tresiba)";
  - nos locais de aplicação, porque a dose também tem local;
  - na exportação, na coluna "Basal da caneta (U)", com o nome registrado em "Insulina usada".
- **Quando o registro tem as duas insulinas** (Fiasp e Lantus juntas), a rápida continua como bolus e só a de ação longa vira basal.
- **No Nightscout, o registro não muda,** e o próprio Nightscout continua contando essa dose na insulina ativa dele. Por isso, com uma basal da caneta nas últimas 24 h, a insulina ativa "pelo Nightscout" é calculada pela página, com a mesma curva do Nightscout e só com a insulina rápida.

## Configurações do perfil

Logo depois de "Insulina e carboidratos", o cartão **"Configurações do perfil"** mostra o que estava no perfil do Nightscout em cada parte do período, como a tabela de configurações dos relatórios de bomba (`profileHistory.js`, `ui/profileCard.js`; testes em `tests/profile_history.test.js`):

- **Um bloco por perfil do período**, o mais recente primeiro. O Nightscout guarda um registro a cada vez que o perfil é salvo, e cada um vale da data de início dele (`startDate`) até o início do seguinte. O bloco diz desde quando vale e, se for outro dia, quando foi salvo. Registros seguidos com as mesmas configurações viram um bloco só; com mais de 3, os mais antigos ficam em "Ver os perfis anteriores".
- **Tabelas por horário**, lado a lado (e as quatro numa linha no papel): basal (U/h), sensibilidade (1 U : mg/dL ou mmol/L), relação de carboidratos (1 U : g) e alvo. Acima delas, a basal programada do dia, a duração da insulina (DIA), a absorção dos carboidratos e o fuso.
- **O que mudou** em relação ao perfil anterior (ex.: "Sensibilidade: 1 U : 50 mg/dL → 1 U : 60 mg/dL"; numa programação com vários horários, "mudou nos horários" ou o total da basal do dia).
- **Trocas de perfil** registradas no período (AAPS: "Profile Switch"), com porcentagem, deslocamento e duração, numa tabela recolhida.
- **Com canetas**, avisa que a basal do perfil não é medida: é o valor digitado para representar a insulina lenta. Com correções suficientes no período, lembra a sensibilidade observada no cartão "Correções".

**O perfil de cada data também nas contas.** Antes, o GlicoPage usava o perfil mais recente para tudo. Agora a insulina ativa e os carboidratos ativos de cada dia (Diário e anexo do relatório), a sensibilidade das Correções e a DIA usam o perfil que valia na data (`activeProfile(perfis, instante)`); a basal programada já seguia o histórico. Antes do registro mais antigo vale o mais antigo, por falta de outro, e o cartão diz isso.

O cartão só lê o perfil (funciona com o token só de leitura) e não sugere valores.

## Registros do período e de que cada cartão depende

Vários cartões do Relatório dependem de registros além das leituras do sensor, e muita gente não registra tudo no Nightscout. Para não mostrar um resultado que parece certo e não é (`dataCheck.js`, `ui/dataCheckCard.js`; testes em `tests/data_check.test.js`):

- **Cartão "Registros do período"**, logo depois da análise: para cada tipo de registro (leituras, carboidratos, bolus, basal do perfil, glicemia de dedo, trocas de sensor e locais de aplicação), quanto há no período, em quantos dias, a situação (suficiente, incompleto, ausente ou não baixado) e em que cartões ele é usado. Suficiente é o registro de rotina, em 70% dos dias ou mais (glicemia de dedo: 5 medições; locais: 10 doses e metade das doses).
- **Coerência, além da contagem:** dias com bolus e nenhum carboidrato (em 30% dos dias com bolus ou mais) indicam carboidratos não registrados; refeições sem bolus a 30 min (na metade delas ou mais, sem loop) indicam bolus não registrados. Esses casos ficam como "incompleto", com o número de dias ou de refeições.
- **Linha "Usa: …" nos cartões** de comparação, insulina, refeições, madrugada, correções, locais e sensor: de que registros o cartão depende, quanto há e a situação (✓ suficiente, ⚠ incompleto, ⚠ poucos dados, ✕ falta registro). Com registro incompleto, o aviso diz qual e o que falta, por exemplo "⚠ 6 dias com bolus e sem carboidrato registrado: o resultado pode estar distorcido" ou "⚠ só 2 glicemias de dedo (mínimo 5); nenhuma troca de sensor registrada: …".
- **Mínimos:** refeições, 5 com leituras em volta; madrugada, 5 noites limpas; correções, 3 correções limpas; locais, 10 doses com local. Abaixo do mínimo, ou sem o registro de que depende (sem carboidratos, por exemplo, a madrugada e as correções não têm como separar o que é refeição), o cartão não mostra tabela nem gráfico: explica o que falta e como registrar, e fica de fora da impressão.

## Comparação com outro período

No Relatório, logo depois da análise, as métricas do período ao lado das de outro período (`compare.js`, `ui/compareCard.js`):

- **Com o quê:** "Período anterior" (padrão): o mesmo número de dias, terminando logo antes do início do atual. "Datas escolhidas": por exemplo, os 14 dias antes da última consulta ou de uma mudança de insulina. A escolha fica salva neste navegador.
- **Métricas:** tempo no alvo e no alvo estrito, abaixo (e nível 2), acima (e nível 2), média, GMI, CV, GRI, uso do sensor, insulina e carboidratos por dia. As diferenças de percentuais aparecem em pontos percentuais (p.p.).
- **Melhorou ou piorou:** verde ou vermelho só onde há um lado melhor (mais tempo no alvo, menos tempo abaixo...). Média, GMI, uso do sensor, insulina e carboidratos só informam. Diferenças pequenas (1 p.p. no tempo no alvo, por exemplo) contam como "igual".
- **Dados:** o outro período só é buscado quando o cartão aparece na tela (ou ao abrir "Imprimir relatório"), para não atrasar o relatório nem baixar até 90 dias a mais à toa. Com menos de 70% de uso do sensor nele, a comparação não aparece.

## Ajuste de doses: refeições, madrugada, correções e locais

Quatro cartões no Relatório, depois de "Insulina e carboidratos". **Todos descrevem o que aconteceu; nenhum sugere dose.** Os cálculos são puros (`meals.js`, `overnight.js`, `corrections.js`, `sites.js`, com `series.js`; testes em `tests/dose_reports.test.js`) e a tela fica em `ui/adjustCards.js`.

- **Resposta às refeições:** cada registro com 10 g de carboidratos ou mais (registros a até 30 min viram uma refeição; o bolus é o de 30 min antes a 30 min depois). Glicose antes, o pico nas 3 h seguintes, quando ele veio, 2 h e 4 h depois, e se caiu abaixo de 70. Agrupa por café da manhã (05–09h), lanche da manhã (09–11h), almoço (11–15h), lanche da tarde (15–18h), jantar (18–21h), ceia (21–23h) e madrugada (23–05h). Lanche e ceia só existem depois da refeição principal do mesmo dia: sem café da manhã antes, uma refeição entre 09h e 11h conta como café; sem almoço, uma entre 15h e 18h conta como almoço; sem jantar, uma entre 21h e 23h conta como jantar, com a curva média da subida de 0 a 4 h. Uma refeição seguinte corta a janela da anterior.
- **Madrugada e basal:** só as noites "limpas" (o card diz quantas foram usadas e por que as outras ficaram de fora, e "Ver cada madrugada e o motivo" lista cada noite com a variação ou o primeiro carboidrato ou bolus da janela): cada noite com a sua janela, que começa 3 h depois do último carboidrato ou bolus (os microbolus do loop não contam), nunca antes de 00:00, e vai até 06:00 ou até o café da manhã: comida ou bolus a partir das 05:00 encerra a janela, sem tirar a noite. Em 3 h sobram de 9% a 16% do bolus (curvas ultrarrápida e rápida) e a refeição já foi quase toda absorvida; com 2 h (jantar às 22:00 numa janela fixa a partir de 00:00) sobrariam de 29% a 41%, e a queda do resto do jantar pareceria basal forte. Quem jantou até 21:00 tem a janela de 00:00 a 06:00; às 22:30, de 01:30 a 06:00; com carboidrato ou bolus entre 00:00 e 04:59 a noite fica de fora. O sensor precisa cobrir 80% da janela (pelo tempo coberto pelas leituras, para valer também quando o intervalo do sensor muda no período). Como as janelas têm tamanhos diferentes, mostra a variação por hora (mediana), cada metade (00–03h, só das noites que começam às 00:00, e 03–06h, de todas, para o fenômeno do alvorecer), quantas noites subiram ou caíram 5 mg/dL por hora ou mais (30 em 6 h), as noites com hipoglicemia, a **subida da manhã** (em quantas manhãs dessas noites a glicose subiu 20 mg/dL ou mais das 03:00 até o primeiro carboidrato ou bolus, no máximo 10:00) e a curva típica (mediana e quartis; depois das 06:00, só enquanto restar metade das noites sem registro). Avisa quando há loop: as basais temporárias também mexem na glicose.
- **Correções e sensibilidade:** bolus com a glicose em 150 mg/dL ou mais, sem carboidratos de 1 h antes a 4 h depois, sem outro bolus 3 h antes ou depois e sem a glicose subir 20 mg/dL ou mais nas 2 h seguintes (sem os carboidratos registrados, um bolus de refeição pareceria uma correção que não baixou a glicose). A queda é medida em 3 h, mas em 3 h a insulina ainda não terminou de agir: o teste do fator de correção de Walsh mede em 5 h, no fim da ação. Medir em 5 h deixaria quase nenhuma correção para quem aplica várias doses por dia; por isso a queda em 3 h é dividida pela parte da dose que já agiu, pela curva e pelo DIA da insulina ativa (74% na curva do Nightscout com DIA de 5 h; 91% na ultrarrápida), como os loops estimam o efeito da insulina. O resultado por unidade é a sensibilidade observada, comparada com a do perfil no horário de cada correção, nas quatro faixas do dia (madrugada, manhã, tarde e noite). Uma faixa sem correção limpa aparece como "nenhuma correção", com a sensibilidade do perfil naquele horário. Diz quantos bolus ficaram de fora e por quê.
- **Rodízio dos locais de aplicação:** com os locais registrados no Careportal, quantas doses em cada região (no mapa do corpo e numa tabela), a parte de cada uma, o último uso e a glicose média de 1 a 4 h depois das doses. Avisa quando uma região tem 40% das doses ou mais, e destaca a região com glicose bem mais alta que as outras (30 mg/dL acima da média, com 3 doses ou mais).

## Navegação do Relatório

- **Índice das seções**: uma faixa fixa logo abaixo das abas (Resumo, Faixas e AGP, Análise, Padrões, Eventos, Faixas por hora, Mapa de calor, Estatísticas por hora, Dias, Perfis diários, Semanal, Insulina, Perfil, Loop, Sensor) leva direto à seção e marca a que está na tela (`reportNav.js`). Seções escondidas no período ficam sem atalho.
- **Tabelas longas recolhidas na tela**: estatísticas por hora, insulina e carboidratos por dia e estatísticas de cada dia abrem em "Ver a tabela", porque o gráfico acima conta o mesmo. Na impressão, abertas.
- **No celular**: média, GMI, CV e tempo no alvo em 2 × 2; nos eventos, o critério vai embaixo do nome e somem as colunas "por semana" e de leituras, para as tabelas caberem sem rolar para o lado; "Imprimir" é um botão discreto na linha do título.

## Exportar dados

O botão **Exportar dados**, ao lado de "Imprimir", salva os dados do período do relatório em arquivos CSV, para abrir numa planilha ou levar a outra ferramenta (`export.js`, `ui/exportData.js`). Os arquivos são montados no próprio navegador, com o que o relatório já baixou, e salvos no aparelho: nada passa por outro servidor. O painel lembra que eles contêm dados de saúde.

- **Leituras do sensor**: data e hora no fuso do paciente, o instante em UTC (ISO 8601) e a glicose em mg/dL e em mmol/L, sem as leituras repetidas por dois uploaders.
- **Tratamentos**: os do período, em ordem, com data e hora, UTC, tipo (`eventType`), insulina, carboidratos, proteína, gordura, duração, glicemia e unidade, local da aplicação, anotações e quem registrou. Sem os tratamentos do Nightscout, o botão fica desligado e o painel explica.
- **Resumo por dia**: leituras, média (mg/dL e mmol/L), CV, o percentual em cada faixa do perfil de metas, basal, bolus (com os microbolus) e carboidratos.

O formato segue a planilha do idioma: em português, espanhol e francês, colunas separadas por ponto e vírgula e vírgula decimal (como o Excel desses países espera); em inglês, vírgula e ponto. O arquivo é UTF-8 com BOM (os acentos abrem certos no Excel), e os títulos das colunas vêm no idioma da página. Texto que começa com `=`, `+`, `-` ou `@` (anotações vêm do Nightscout) ganha um apóstrofo, para a planilha não o executar como fórmula. O nome traz o período: `glicopage-leituras-2026-11-16_2026-11-29.csv`. O endereço e a credencial do Nightscout não entram nos arquivos.

## Impressão

"Imprimir relatório" abre uma janela com:
- **nome do paciente** (opcional), impresso no cabeçalho e usado no nome sugerido do PDF;
- **seções a incluir**: todas opcionais e marcadas por padrão. Numa linha de dois cartões, o que sobrar ocupa a largura toda.

O nome e as escolhas ficam salvos só neste navegador (nunca vão ao Nightscout). Ctrl+P usa as últimas escolhas.

Com tudo marcado, a impressão tem:
- 3 páginas A4 com o relatório principal;
- eventos, qualidade do sensor, insulina e carboidratos, distribuição semanal e estatísticas por hora;
- em seguida, os relatórios extras sem posição própria (o "Controle por Período do Dia" sai logo depois de "Tempo nas faixas, dia a dia");
- depois, a folha de anotações médicas e, se houver, o anexo com os dias em detalhe.

**Gráficos no papel:** cada gráfico é redesenhado no tamanho que terá na folha A4 retrato e com três vezes os pixels da tela, para sair nítido na impressora (`app/js/ui/printCharts.js`). Isso acontece no início da impressão, porque o Firefox imprime uma cópia da página feita nesse momento e não redesenha depois: sem isso, o gráfico desenhado na largura da tela era espremido até a largura do papel, com o texto estreito e pequeno. Em "Tempo nas faixas, dia a dia", o eixo mostra a data sem o ano e na horizontal, pulando as que não cabem; a dica do mouse e a tabela continuam com a data completa. Em outro tamanho de papel ou em paisagem, os gráficos ficam um pouco esticados ou comprimidos.

## Careportal

Lança carboidratos, insulina, glicemia capilar e observações no Nightscout (a credencial precisa poder gravar), lista os registros recentes e registra a troca de sensor. Com um token só de leitura, o formulário e "Levar os carboidratos para o registro" ficam desativados, e o aviso em cima diz o que falta no Nightscout. No celular, os campos vêm dois por linha, "Salvar registro" fica em cima e largo, e cada registro recente vira um bloco com os valores preenchidos e o botão de apagar à direita, sem rolar para o lado. Antes de gravar, recusa zero, valores negativos e glicemia fora de 20 a 600 mg/dL, e pede confirmação acima de 25 U ou 200 g: o loop (AAPS) pode importar tratamentos do Nightscout, e um "35" no lugar de "3,5" contaria na insulina ativa dele.

**Horário do registro:** o campo **Horário** acompanha o relógio (muda na virada de cada minuto), e sem mexer nele o registro vai com o momento de salvar. Com a página aberta desde ontem, ou o celular em espera, o campo se acerta assim que a página volta à tela e antes de abrir o seletor: um toque nele nunca transforma o horário velho numa escolha. Para uma refeição ou dose esquecida, troque a data e a hora ou use os atalhos **−15 min**, **−30 min** e **−1 h** (**Agora** volta ao relógio). A hora é a do fuso do paciente, como no resto do app; quando o aparelho está em outro fuso, o campo avisa. Embaixo aparece quanto tempo atrás e, com insulina, que a dose conta na insulina ativa só pelo tempo que ainda falta e que o loop (AAPS) também lê o registro. Horário no futuro não grava; mais de 24 h atrás pede confirmação. O botão **"Registrar troca de sensor"** usa o mesmo horário. O **contador de carboidratos** tem o seu campo **Horário da refeição**, com os mesmos atalhos: ao levar os carboidratos para o registro, a hora escolhida vai junto para o campo Horário do formulário. Depois de gravar, o campo volta ao relógio (`app/js/ui/careportal.js`; testes em `tests/ui_logic.test.js`).

**Contador de carboidratos e UGP:** monta a refeição com os alimentos da TACO e os pratos prontos do IBGE (ou do rótulo) e leva os carboidratos e a descrição para o registro. A **busca** filtra a lista enquanto se digita: ignora acentos e maiúsculas, acha pelo nome, pelo nome na TACO ou pela categoria, e cada palavra digitada precisa aparecer ("feijao preto", "pao queijo"). Os alimentos que começam com o digitado vêm primeiro, o primeiro já fica escolhido, e Enter vai para a quantidade. **Nos outros idiomas**, o nome, a categoria e as medidas caseiras aparecem traduzidos (`app/js/data/foods-text/<idioma>.js`, escritos à mão; os valores são os mesmos da TACO e do IBGE). Pratos típicos do Brasil mantêm o nome original com uma explicação ("Pão de queijo" vira "Cheese bread (pão de queijo), baked"), e a busca acha pelo nome no idioma e pelo nome em português. O pt-PT traz só o que muda (ananás, sumo, fiambre…). Um teste confere que nenhum alimento, categoria ou medida fica sem tradução.

### Local de aplicação da insulina

O Nightscout não tem campo para o local da aplicação, mas guarda os campos a mais de um tratamento. As regras ficam em `app/js/sites.js` (testes em `tests/sites.test.js`), e a tela em `app/js/ui/sites.js`.

- **Regiões:** abdômen em quatro quadrantes (esquerda e direita, acima e abaixo do umbigo), coxas, braços e glúteos, num mapa do corpo de frente e de costas. Basal e rápida entram no mesmo rodízio.
- **Dose lançada no GlicoPage:** com insulina no formulário do Careportal, aparece o mapa (opcional). O local vai no próprio registro (`injectionSite: "abd-ul"`) e, por extenso, no começo das notas ("Local da aplicação: Abdômen, esquerda, acima do umbigo · …"), para quem abre no Nightscout, no xDrip ou no AAPS.
- **Dose lançada em outro app (xDrip):** a dose não é alterada, porque o xDrip pode reenviá-la e apagaria um campo novo. O local vai numa nota à parte do GlicoPage (`eventType: "Note"`, `injectionSite`, `siteFor` com o `_id`, `siteForUuid` com o `uuid` do xDrip e `siteForTime`), gravada na hora da dose. O vínculo é pelo `_id`, depois pelo `uuid` e, se nenhum bater (a dose foi reenviada com outro identificador), pela hora, com até 1 min de diferença. Corrigir é gravar outro local; vale o mais recente. Se a dose sumir (apagada no xDrip), o local não entra no rodízio.
- **"Locais de hoje" (no alto da aba Careportal):** o próximo local sugerido, em destaque, e o mapa com os locais usados desde 00:00, cada um com o número da ordem do dia, mais a lista com a hora e a dose. A mesma região usada duas vezes fica em amarelo, com "2× hoje". O amarelo, aqui, é só isso: o uso dos últimos 3 dias não pinta o mapa de hoje (ele fica na sugestão do próximo local, no aviso ao escolher e no texto de cada região). Tocar numa região mostra embaixo do mapa quando ela foi usada, porque no celular não há a dica do mouse. O próximo local, o que está há mais tempo sem uso nos últimos 14 dias, tem contorno tracejado. No computador, o mapa fica à esquerda e o texto à direita, e a explicação fica em "Como ler". Fica no Careportal, e não no Tempo real, porque só interessa na hora de aplicar e registrar. Quando os registros das últimas 24 h são de bomba ou de bomba com loop (`detectTherapy`, a mesma dedução do cabeçalho do relatório), o card vem recolhido, com o motivo e "mostrar os locais", porque nesses casos o rodízio é o da cânula; sem nenhuma dose nas 24 h, ou só com doses, fica aberto.
- **Doses sem local:** as das últimas 24 h aparecem no mesmo card. Tocar numa abre o mapa, e dois toques gravam o local. Os microbolus automáticos do loop não contam como dose.
- **Local do sensor:** "Marcar no mapa", em "Locais de hoje", diz onde o sensor está. A região inteira fica cinza, com um disco, sai da sugestão e não pode ser escolhida, nem no formulário nem para uma dose de outro app (só para uma dose de antes do sensor, que pode ter sido ali). "Outro lugar" serve para um ponto fora do mapa e não bloqueia nada. Vai numa nota do GlicoPage (`eventType: "Note"`, `sensorSite: "arm-l"` ou `"other"`), porque o início do sensor vem de outro app, que pode reenviá-lo. Vale a marca mais recente, por até 30 dias ou até o próximo "Sensor Start" ou "Sensor Change"; um início até 2 h depois da marca é o do mesmo sensor (marcado ao colocar). O histórico e o relatório não mudam.
- **Aviso de repetição:** escolher uma região usada há menos de 3 dias mostra um aviso. Aplicar sempre no mesmo lugar causa lipo-hipertrofia, que piora a absorção.
- **Dados:** o Careportal busca os tratamentos das últimas 24 h e os registros do GlicoPage dos últimos 30 dias (`find[enteredBy]=GlicoPage`; o rodízio usa 14, e o resto serve ao local do sensor), que o cache do cliente guarda até a próxima gravação, e o início de sensor mais recente.
- **Permissões:** com um token só de leitura, os locais aparecem, mas os botões de gravar ficam desativados.
- **A conferir num Nightscout real com xDrip:** se o `_id` e o `uuid` da dose continuam os mesmos quando ela é editada no xDrip. Sem eles, o vínculo usa a hora.

## Limpeza de leituras (página escondida)

`limpeza.html` (ex.: `http://127.0.0.1:8080/limpeza.html`) apaga do Nightscout leituras do sensor sabidamente falsas, como quedas por compressão ou sensor com defeito. Não há link para ela no app.

- **Credencial**: apagar exige a permissão `api:entries:delete` (API secret ou token com papel admin). A página não salva a credencial; com um token só de leitura, ela mostra os episódios mas não apaga.
- **Dia**: escolha a data (calendário ou ◀ ▶), no fuso do paciente. Trocar o dia ou o limite desmarca tudo.
- **Episódios**: trechos contínuos abaixo do limite (padrão 70 mg/dL, editável), sem limite de duração. Uma leitura acima do limite ou mais de 15 min sem leitura encerram o episódio.
  - "ver leituras" abre cada leitura do trecho e as vizinhas até 20 min antes e depois (a queda e a volta), para marcar uma a uma.
  - Episódios que coincidem com o detector de compressão do relatório recebem a marca "possível compressão".
  - Também dá para marcar e desmarcar clicando nos pontos do gráfico.
- **Apagar**: depois da confirmação, a página baixa um JSON com as leituras (backup, reenviável com `POST /api/v1/entries`) e apaga uma a uma com `DELETE /api/v1/entries/<_id>`. Só identificadores do MongoDB são enviados: `DELETE /api/v1/entries/sgv` apagaria todas as leituras.
- Leituras repetidas por dois uploaders aparecem separadas e são apagadas separadamente.
- Alguns uploaders (nightscout-connect, Share bridge, backfill do xDrip) podem reenviar leituras apagadas: recarregue o dia para conferir.

## Relatórios extras

Os arquivos de `custom/reports/` viram cartões no fim da aba **Relatório**, ou logo depois de uma seção dela com a opção `after` (o `data-print-section` do card, ex.: `after: 'daily'`). Hoje há um: "Controle por Período do Dia", logo depois de "Tempo nas faixas, dia a dia". O núcleo (`custom/custom-core.js`) escuta o evento `glicopage:report`, disparado sempre que o relatório é desenhado (período, tema, unidade, impressão).

1. Copie `custom/reports/_template.js` para `custom/reports/30-meu-relatorio.js`.
2. Implemente `render(el, ctx)`. O template documenta o `ctx`: leituras, resumo, `stats` (todas as funções de `js/stats.js`), `units` e helpers. Formate glicose sempre com `ctx.units.fmtBg`.
3. Rode `docker compose up -d --build`.

## Unidades

Por padrão a unidade segue a configuração do Nightscout (`DISPLAY_UNITS`). Ela pode ser trocada no painel de conexão. Internamente tudo é calculado em mg/dL, e em mmol/L os cortes das faixas seguem o consenso (3,0 / 3,9 / 10,0 / 13,9).

## Fuso horário

Horas do dia, dias e "meia-noite" seguem o **fuso do paciente**, lido do perfil do Nightscout (campo `timezone`). Um médico ou cuidador em outro fuso vê o perfil 24h como o paciente vive. Quando o fuso do paciente difere do navegador, o subtítulo do relatório mostra qual está em uso. Sem fuso no perfil, vale o do navegador.

## Idiomas

Todo texto que a pessoa vê vem de um catálogo por idioma, em `app/js/locales/`. Hoje há o **pt-BR**, a referência, o **pt-PT**, o **espanhol** (`es`, neutro), o **francês** (`fr`) e o **inglês** (`en`). O idioma vem do navegador (ou da escolha em **Idioma**, no painel de conexão, salva em `glc.lang`); trocar de idioma recarrega a página.

**Como funciona:**
- No JS, `t('chave', { valor })` (de `js/i18n.js`). Chaves por significado (`live.staleBadge`, `report.gmiNote`), agrupadas no catálogo pelo módulo que as usa.
- No HTML, o texto continua escrito em pt-BR (a página abre sem piscar), com a chave em `data-i18n` (e `data-i18n-attr` para `placeholder`, `title`, `aria-label`). Numa frase com algo dentro (um número, uma unidade, um link), o elemento de dentro tem `data-i18n-slot` e entra no lugar de `{nome}` (`ui/i18nDom.js`, sem `innerHTML`).
- Plural: o valor é `{ one, other }` e a chamada passa `{ count }`. As regras de cada idioma ficam em `i18n.js` (o francês conta o 0 como singular; o português, não).
- Números com o separador do idioma (`dec`, `fmtInt`); datas e horas no fuso do paciente. O formato da data é do catálogo (`format.date`, `format.dateShort`): pt-BR 20/11/2026; inglês Nov 20, 2026, sem a ambiguidade de 11/20 × 20/11. As horas ficam em 24 h em todos os idiomas, como nos relatórios de CGM.
- Listas e constantes guardam a chave com `K('chave')` e traduzem só ao mostrar: nada é traduzido quando o módulo carrega.
- Relatórios extras: `ctx.t` e `GlicoPage.t`; título e subtítulo podem ser funções.

**Regras para quem escreve texto novo:** frase inteira numa chave, com marcadores; nunca pedaços colados com `+` nem consertos com `replace` sobre o texto; nunca compare com o texto mostrado (use um `id`); `t('chave literal')`, nunca `t(condição ? 'a' : 'b')` (o teste não acharia a chave).

**O que não se traduz:** a marca (GlicoPage), os valores que o Nightscout grava (`eventType`, `enteredBy`, em inglês como no Nightscout), os valores do endereço do modo painel (`?painel=glicose`) e as chaves do navegador.

**Testes que mantêm os idiomas iguais** (`tests/i18n.test.js` e o e2e):
- todo idioma tem exatamente as chaves e os marcadores do pt-BR (o pt-PT traz só o que muda; o resto vem do pt-BR); nos formatos de data, cada idioma escolhe a ordem, com os marcadores permitidos;
- **glossário**: os termos clínicos são sempre traduzidos do mesmo jeito (tempo no alvo → time in range, insulina ativa → insulin on board, UGP → FPU…). A lista fica no teste, por idioma. No pt-PT, o glossário cobre os termos do Brasil (registro, carboidratos, celular, tela, conectar, salvar…): uma chave que ficou de fora herdaria o termo do pt-BR, e o teste acusa;
- o texto escrito no HTML é o do catálogo, e nenhum texto visível do HTML fica sem chave;
- toda chave usada existe, e toda chave do catálogo é usada;
- nenhum texto para a pessoa fica solto no JS (uma lista explícita guarda os nomes técnicos, como os tipos de evento do Nightscout);
- **pseudo-idioma** (`?lang=pseudo`): cada texto do catálogo aparece entre ⟦ ⟧, e o e2e percorre as quatro abas, a conexão e os alarmes procurando texto visível sem a marca. Serve também para ver se algum layout estoura com textos mais longos;
- **francês**: tipografia conferida no teste (apóstrofo ’, espaço inseparável antes de `: ; ? ! %` e dentro de « »);
- **espanhol**, **francês** e **pt-PT**: o e2e abre o app em cada um e procura, nas mesmas telas, texto em português (no pt-PT, termos do Brasil) fora dos dados;
- **inglês**: o e2e escolhe English no seletor e percorre as mesmas telas procurando texto em português fora dos dados, e confere a data por extenso.

**pt-PT:** o catálogo traz só o que muda (registo, hidratos de carbono, telemóvel, ecrã, ligar/ligação, guardar, eliminar, glucómetro, equipa, separador, "a carregar" no lugar do gerúndio). Os alarmes ficam "ativos/inativos", porque "ligado/desligado" passou a ser a ligação ao Nightscout. Para a mesma língua de outro país, siga o modelo: `lookup` busca o que falta no pt-BR.

**Para acrescentar um idioma:** crie `app/js/locales/<código>.js` com as mesmas chaves do pt-BR e ponha o código e o nome em `LOCALE_NAMES` (`i18n.js`). Os testes acusam chave faltando, sobrando ou com marcador diferente. Acrescente também a lista do idioma no glossário do teste. Textos clínicos devem ser revistos por quem fala a língua, de preferência da área de saúde.

## Publicar a sua cópia

Como o GlicoPage é só um conjunto de arquivos estáticos, qualquer lugar que sirva arquivos por **HTTPS** serve. Há dois caminhos prontos no projeto, e os dois saem do mesmo build (`build.sh`, que monta tudo em `dist/`):

- **Cloudflare Workers**: sem servidor para manter, no plano grátis. É como a página oficial é publicada.
- **Container (Caddy)**: para quem tem um servidor (VPS, servidor em casa). O próprio container cuida do HTTPS, com certificado automático do Let's Encrypt, HTTP/2 e HTTP/3.

Em qualquer um deles:

- **HTTPS é obrigatório:** o navegador bloqueia chamadas de uma página `http` para um Nightscout em `https`, e o cálculo do hash do API secret (Web Crypto) só funciona em HTTPS.
- **Libere o endereço da página no CORS do Nightscout** (`CORS_ALLOW_ORIGIN=https://sua-pagina`, ou `cors` em `ENABLE`).
- **Restrinja a quais Nightscouts a página pode se conectar (recomendado).** Por padrão, a Content-Security-Policy permite conexão com qualquer site HTTPS (`connect-src https:`). Informando os seus Nightscouts em `NS_ORIGINS`, nem um script injetado consegue mandar dados para outro lugar. No Cloudflare, é a variável de ambiente do `tools/pages-build.sh`, lida no build; no container, a variável do `.env`, lida quando ele sobe. Sem ela, o build da Cloudflare e o log do container avisam. Numa página pública, em que cada pessoa usa o próprio Nightscout (como a oficial), deixar aberto é o esperado:

```bash
NS_ORIGINS="https://meu-ns.exemplo.com https://ns-da-familia.exemplo.com"
```

### Cloudflare Workers

O Cloudflare Workers publica o `dist/` como "static assets", no plano grátis. Os arquivos estáticos não contam no limite de requisições, e o site não hiberna. A Cloudflare hoje recomenda Workers no lugar do Pages para sites novos. O Workers lê o mesmo arquivo `_headers` do Pages, e é por ele que vão os cabeçalhos de segurança do `Caddyfile` (CSP, nosniff, Referrer-Policy etc.).

O `tools/pages-build.sh` monta o site em `dist/`, com o `_headers` (gerado a partir do `Caddyfile`) e um `404.html`. O `wrangler.jsonc` publica o `dist/` como o Worker `glicopage` no subdomínio `workers.dev` da sua conta: `https://glicopage.<subdomínio>.workers.dev`, com HTTPS pronto, sem precisar de domínio (o subdomínio da conta se escolhe e se troca no painel, em *Workers & Pages*; a demonstração é `glicopage.folhabranca.workers.dev`). Os endereços de prévia ficam desligados. Precisa de Node.js (`npx`):

```bash
deno task test
NS_ORIGINS="https://meu-ns.exemplo.com" sh tools/pages-build.sh dist
npx wrangler login
npx wrangler deploy
```

O `wrangler login` só é necessário na primeira vez: ele abre o navegador para autorizar a conta.

**Domínio próprio** (opcional): descomente o bloco `routes` do `wrangler.jsonc`, troque o `pattern` pelo seu nome (por exemplo `glicopage.seudominio.com.br`) e, se quiser só ele, mude `workers_dev` para `false`. O wrangler cria o registro DNS e o certificado; a zona precisa estar na mesma conta da Cloudflare, e o nome não pode ter um registro DNS criado à mão.

Pelo painel, sem Node.js: *Workers & Pages* → *Create application* → *Upload static files* (os nomes podem mudar). Dê o nome `glicopage` e envie a pasta `dist/`: ele já responde em `glicopage.<subdomínio>.workers.dev`. Para um domínio próprio, no Worker, abra *Settings* → *Domains & Routes* → *Add* → *Custom domain* e informe o seu (por exemplo `glicopage.seudominio.com.br`).

Depois de publicar:

- Confira os cabeçalhos: `curl -sI https://glicopage.<subdomínio>.workers.dev/ | grep -i content-security`.
- Qualquer pessoa com o endereço abre o app, mas sem a credencial não vê dados. Para pôr um login na frente, use o Cloudflare Access (*Zero Trust* → *Access* → *Applications*, aplicação *Self-hosted*), grátis para poucos usuários.

### Container (Caddy) no seu servidor

O container serve os arquivos do `dist/` com o [Caddy](https://caddyserver.com), com os mesmos cabeçalhos de segurança da Cloudflare. O Caddy pede e renova sozinho o certificado no Let's Encrypt e atende em HTTP/1.1, HTTP/2 e HTTP/3 (QUIC). Não precisa de proxy reverso nem de certbot.

#### Domínio e certificado

O Let's Encrypt só emite o certificado depois de conferir que o domínio leva até o seu servidor. Antes de subir o container:

1. **Escolha o nome da página**, por exemplo `glicopage.seudominio.com.br`. Tem de ser um nome que ainda não esteja em uso: se você já ligou `glicopage.seudominio.com.br` a um Worker da Cloudflare, o container precisa de outro (por exemplo `glicopage-casa.seudominio.com.br`).
2. **Crie o registro DNS** desse nome apontando para o IP público do servidor: tipo `A` (IPv4) e, se o servidor tiver IPv6, `AAAA`. Na Cloudflare, deixe o registro como *DNS only* (nuvem cinza). Com o proxy laranja, quem atende o navegador é a Cloudflare, e o HTTP/3 e o certificado do Caddy não chegam até ele.
3. **Libere as portas no firewall** e, num servidor em casa, encaminhe-as no roteador para o servidor:
   - `80/tcp`: o Let's Encrypt confere o domínio por ela (desafio HTTP-01), e o Caddy redireciona quem chegar por `http` para `https`;
   - `443/tcp`: HTTPS (HTTP/1.1 e HTTP/2);
   - `443/udp`: HTTP/3. Sem ela a página funciona, só que em HTTP/2.
4. **Informe o nome e os seus Nightscouts ao container** num arquivo `.env` ao lado do `compose.yml`. `NS_ORIGINS` leva os endereços dos Nightscouts, separados por espaço; sem ele, a página pode se conectar a qualquer site HTTPS, e o log do container avisa:

   ```bash
   echo 'DOMAIN=glicopage.seudominio.com.br' > .env
   echo 'NS_ORIGINS=https://meu-ns.exemplo.com' >> .env
   ```

5. Suba. Há dois jeitos, e os dois usam o mesmo `compose.yml` e o mesmo `.env`:

   - **Com a imagem pronta** do GitHub (`ghcr.io/folhabranca/glicopage`, para amd64 e arm64), sem baixar o código, só o `compose.yml`:

     ```bash
     docker compose pull
     docker compose up -d
     docker compose logs -f
     ```

   - **Montando a imagem aqui**, a partir do código (por exemplo, com mudanças suas):

     ```bash
     docker compose up -d --build
     docker compose logs -f
     ```

   O build roda os testes antes. Se algum falhar, a imagem não é gerada. No log, procure `certificate obtained successfully`: o certificado sai em poucos segundos. Depois disso, o Caddy renova sozinho, uns 30 dias antes de vencer.

O domínio e o `NS_ORIGINS` são lidos quando o container sobe, não no build: a mesma imagem serve para qualquer domínio e qualquer Nightscout. Para trocar, mude o `.env` e rode `docker compose up -d`. Um `NS_ORIGINS` com algo além de endereços (aspas, chaves, `;`) impede o container de subir, com a mensagem no log.

Os certificados ficam no volume `caddy_data`. Não apague esse volume: sem ele, cada recriação do container pede um certificado novo, e o Let's Encrypt limita quantos certificados um mesmo nome pode receber por semana.

**Quando o desafio pela porta 80 não funciona:** acontece quando o provedor de internet bloqueia as portas 80 e 443, ou quando o servidor fica atrás de CGNAT, sem IP público próprio. Nesses casos, o caminho é o desafio por DNS (DNS-01), em que o Caddy prova o domínio criando um registro TXT pela API do seu provedor de DNS. Isso exige uma versão do Caddy com o módulo do provedor (por exemplo `caddy-dns/cloudflare`), que este projeto não traz. Outra opção é publicar pela Cloudflare (veja acima), que não precisa de portas abertas.

#### Como o container roda

- O Caddy roda sem root, com o sistema de arquivos só de leitura e sem nenhuma capability. O `sysctl` do compose libera as portas 80 e 443 só dentro do container.
- O `Caddyfile` é a fonte única dos cabeçalhos de segurança: o `tools/pages-build.sh` gera o `_headers` da Cloudflare a partir dele.
- O log de acesso sai sem a query string e sem os cabeçalhos da requisição.
- `/healthz` atende só dentro do container, para o `HEALTHCHECK`.

Para testar na sua máquina, sem domínio, suba com `DOMAIN=localhost`. O Caddy usa um certificado da própria CA interna, em que o navegador não confia. Serve para conferir os cabeçalhos com `curl -k`.

#### Atualizar as imagens base

O `Dockerfile` fixa as imagens por digest. Para atualizar, troque tag e digest juntos:

```bash
docker buildx imagetools inspect caddy:2-alpine
```

### Outro servidor de arquivos estáticos

Rode `sh build.sh dist` e publique a pasta `dist/`. Configure no servidor os cabeçalhos de segurança do `Caddyfile` (principalmente a Content-Security-Policy, com os seus Nightscouts em `connect-src`) e `Cache-Control: no-cache` no `index.html` e no `version.json`, para as abas abertas perceberem uma versão nova.

## Desenvolvimento

```bash
deno task test     # testes
deno task lint     # lint de app/js, custom, tests e tools (regras em deno.json)
deno task build    # monta o site em dist/
deno task e2e      # testes de ponta a ponta (abaixo)
deno task validate # confere todos os números do relatório (abaixo)
deno run -A tools/engines.js  # a interface no Chrome, Firefox e Safari (abaixo)
```

### Estrutura

```
app/
  index.html              página (sem scripts inline)
  limpeza.html            página escondida para apagar leituras falsas do sensor (sem link no app)
  css/app.css             estilos próprios em camadas (tokens de cor, componentes, impressão)
  fonts/                  Figtree servida localmente (SIL OFL, ver fonts/OFL.txt)
  vendor/chart.umd.min.js Chart.js
  js/
    main.js               ponto de entrada (módulo ES)
    boot.js               aplica o tema salvo antes da primeira pintura
    config.js             faixas glicêmicas, metas, cores e limites (fonte única)
    palette.js            cores dos gráficos lidas dos tokens do CSS (seguem o tema e a impressão)
    i18n.js               tradução: t('chave', valores), plurais, separador decimal e o pseudo-idioma de teste
    locales/pt-BR.js      catálogo de textos em português do Brasil, a referência dos outros idiomas
    locales/pt-PT.js      catálogo de Portugal: só o que muda do pt-BR
    locales/es.js         catálogo em espanhol
    locales/fr.js         catálogo em francês
    locales/en.js         catálogo em inglês
    loopReason.js         mensagens do loop (OpenAPS/AAPS/Trio) resumidas no idioma da tela
    clock.js              fuso horário do paciente (perfil do Nightscout)
    units.js              mg/dL ↔ mmol/L e textos das faixas
    stats.js              estatística pura (TIR, GMI, CV, percentis, episódios...)
    forecast.js           perfil (ISF/CR/basal) e previsão
    api.js                cliente do Nightscout (autenticação, cache, timeout)
    dom.js, state.js      utilitários de DOM/armazenamento e estado compartilhado
    today.js              Tempo real: resumo do dia, IOB e COB (curvas do Nightscout e do AAPS/Trio)
    tabGlance.js          glicose no título e no ícone da aba (ui/tabGlance.js consulta em segundo plano)
    liveChart.js          Tempo real: período (3, 6, 12 ou 24 h), escala, eixo e marcas de bolus/carboidratos do gráfico
    panel.js              modo painel (?painel): qual tela, link de saída e deslocamento contra marcas na tela
    ages.js               Tempo real: tempo de uso de sensor, cânula e bateria
    occasional.js         Tempo real: o que muda pouco (status, permissões, banco) e trechos dos tratamentos
    alarm.js              quando os alarmes conferem o Nightscout e quando tocam de novo
    entries.js            busca do período em pedaços de 7 dias (divide respostas cortadas, repete falhas)
    insulin.js            insulina diária (basal entregue + bolus) e carboidratos por dia
    sensorContext.js      tratamentos do período, trocas de sensor e glicosímetro
    cleanup.js            episódios abaixo do limite e backup para a página de limpeza
    sites.js              local de aplicação da insulina: vínculo com as doses, rodízio e sugestão
    treatment.js          campos de um tratamento (hora, números, microbolus) e a hora nas consultas
    data/foods.js         alimentos do contador de carboidratos (gerado da TACO por tools/taco-import.py)
    data/foods-text/      nome, categoria e medida dos alimentos em en, es, fr e pt-PT (escritos à mão)
    data/foods-ibge.js    pratos prontos do contador (seleção do IBGE, POF 2008-2009, gerada por tools/ibge-import.py)
    ui/                   uma tela por arquivo: report, reportNav, insulinCard, status, monitor, careportal, carbs, headerScroll, panel,
                          connection, settings, printOptions, charts, cleanupPage (limpeza.html);
                          menu e connStatus (menus e luz do cabeçalho); insulinCurve (curva da IOB e fontes de IOB/COB);
                          liveCharts e devices (gráficos, baterias, card do loop e tempo de uso do Tempo real);
                          i18nDom (idioma escolhido e tradução do HTML); sites (mapa do corpo e locais de aplicação);
                          blocks (números em destaque e tabelas dos cartões)
  sw.js, manifest.webmanifest, icons/   PWA: instalação na tela inicial e notificações no celular
custom/                   relatórios extras (veja abaixo)
tests/                    testes (Deno) das partes puras
tools/mock-nightscout.py  Nightscout simulado para testar sem servidor real
tools/e2e.js              testes de ponta a ponta num Chromium real
tools/engines.js          a interface nos motores do Chrome, do Firefox e do Safari
tools/browser.js          o que e2e, validate e engines compartilham: processos, Chromium e CDP
tools/validate.js, validate.py   validação dos números do relatório contra um oráculo independente
tools/screenshots.js      gera as capturas do README (docs/screenshots/) com o Nightscout simulado
tools/taco-import.py      gera app/js/data/foods.js a partir do PDF oficial da TACO
tools/icons.sh            gera os ícones PNG do app (180, 192, 512 e maskable) a partir de app/icon.svg
tools/ibge-import.py      gera app/js/data/foods-ibge.js a partir do PDF das tabelas da POF 2008-2009 (IBGE)
build.sh                  junta app + custom em dist/ e grava a versão (VERSION) e a data e hora do build (BUILD_TIME, UTC), mostradas no rodapé e em dist/version.json
VERSION                   número da versão (ex.: 0.001)
CHANGELOG.md              o que mudou em cada versão
README.en.md              resumo em inglês deste README (o completo é este, em português)
LICENSE                   licença do projeto (GNU AGPL-3.0 ou posterior)
THIRD_PARTY_NOTICES.md    o que vem de fora (Chart.js, Figtree, TACO, IBGE, métodos do Nightscout e do AAPS) e as licenças
tools/pages-build.sh      build.sh + _headers e 404.html, para publicar na Cloudflare (Workers ou Pages)
wrangler.jsonc            publica dist/ no Cloudflare Workers (workers.dev da conta; domínio próprio opcional)
deno.json                 tarefas (test, lint, build, e2e, validate) e regras do lint
Dockerfile, Caddyfile, compose.yml         container com HTTPS automático; o Caddyfile também é a fonte dos cabeçalhos de segurança
entrypoint.sh             entrada do container: confere o NS_ORIGINS e sobe o Caddy
.github/workflows/        release.yml: publica a imagem no ghcr.io a cada tag de versão
```

### Versões

O número da versão fica no arquivo `VERSION` (ex.: `0.001`) e aparece no rodapé junto com a data do build, a licença e o código-fonte ("Versão 0.001 · 28/11/2026 07:27 · Licença AGPL-3.0 · Código-fonte"). "Licença" abre o texto dela (`LICENSE.txt`, copiado pelo `build.sh`), e "Código-fonte" abre o repositório (`SOURCE_URL`, em `config.js`). Para uma versão nova: troque o número em `VERSION`, descreva as mudanças no topo do [CHANGELOG.md](CHANGELOG.md), faça o commit e crie a tag da versão:

```bash
git tag v0.007
git push origin main v0.007
```

A tag dispara o workflow `.github/workflows/release.yml`, que monta a imagem do container (rodando os testes), para amd64 e arm64, e publica em `ghcr.io/folhabranca/glicopage` como `0.007` e `latest`. A tag tem de ser o `VERSION` com um `v` na frente; se não conferir, nada é publicado. O andamento aparece na aba *Actions* do repositório. Na primeira publicação, o pacote nasce privado: torne-o público uma vez em *Packages → glicopage → Package settings → Change visibility*. O site na Cloudflare continua sendo publicado à parte, com o `wrangler deploy`.

A página aberta percebe o build novo pela data do build, independentemente do número.

### Testes de ponta a ponta

```bash
deno task e2e
```

O script monta o site, sobe o Nightscout simulado e um Chromium headless (exige `chromium`; outro caminho via `CHROMIUM=`). Leva uns 6 a 7 min: no fim, lista as 12 verificações mais lentas e o tempo total. As esperas são por condição (a página carregou, a aba terminou de desenhar: `goto` e `tabReady` em `tools/browser.js`), e não por tempo fixo. As mais lentas são as que conferem os temporizadores de verdade do Tempo real (a conferência de 30 s e a de 1 min): elas esperam de propósito. O relógio fica fixo às 15:00 de hoje em America/Sao_Paulo, no Nightscout simulado (`MOCK_OFFSET_MS`) e na página, para o resultado não depender da hora em que o teste roda. Depois faz 93 verificações, entre elas:
- conexão por token, sem credencial na URL das leituras, e GRI;
- campo do token: escondido ao vir salvo, visível ao digitar e escondido 5 s depois;
- 90 dias em 13 requisições;
- cliques rápidos, troca de tema e "Outro" partindo do período anterior;
- erros visíveis;
- injeção de HTML;
- mmol/L;
- perfis de metas (gestação, pediátrico, idoso sem metas);
- eventos do consenso, madrugada × dia e aviso de dados insuficientes;
- qualidade do sensor (compressões, glicosímetro × sensor por sensor);
- insulina e carboidratos (totais por dia, média e dia parcial);
- distribuição semanal (30 dias) e estatísticas por hora;
- impressão (AGP, número de páginas, nome do paciente e seções escolhidas);
- conexão salva e abas (abre no Tempo real; o relatório só carrega ao abrir a aba dele);
- status do Nightscout no botão de conexão (luz pela saúde; vermelha com o sensor parado), alarmes no sino (voltam como estavam ao recarregar) e o resumo do dia no Tempo real;
- troca de servidor;
- desconectar;
- celular;
- página de limpeza (token só de leitura não apaga, seleção por episódio, DELETE só por _id, backup baixado, celular);
- ausência de erros de JavaScript e de CSP.

### Chrome, Firefox, Safari, Samsung, Android e iPhone

```bash
deno run -A tools/engines.js           # ou só alguns: ... engines.js webkit gecko
```

Cada navegador usa um destes três motores, e o script roda a interface em todos eles, no computador (1280×900) e no celular (390×844):

| Motor | Usado por | Como o script roda |
|---|---|---|
| Blink | Chrome, Edge, Samsung Internet, navegador e WebView do Android | Chromium headless, via CDP (`CHROMIUM=`) |
| Gecko | Firefox (computador e Android) | Firefox headless, via WebDriver BiDi, sem geckodriver (`FIREFOX=`) |
| WebKit | Safari no Mac e todo navegador do iPhone e do iPad (a Apple exige o WebKit) | WebKitGTK 4.1, por `tools/webkit-probe.py` (Python com `gi`) |

Em cada um, `tools/engines-probe.js` percorre as quatro abas e o painel de conexão e acusa erro de JavaScript ou de CSP, página que rola de lado, texto cortado, gráfico em branco (descendo pelo Diário, que desenha cada gráfico ao aparecer) e, no celular, campo com fonte menor que 16 px. As capturas ficam em `dist-engines/`. O WebKitGTK não é o Safari: o motor de layout e de JavaScript é o mesmo, mas os controles nativos (seletores, data) e as barras do iPhone não; o que depende delas fica no CSS (`100dvh`, 16 px nos campos ao toque).

O que o script já pegou:
- **WebKit, celular:** o texto de uma opção longa do seletor de medida ("colher de sopa cheia (≈ 25 g)") aparecia cortado, mas contava na largura, e a página do Careportal rolava 34 px de lado. `contain: paint` no `.select` resolve.
- **Todos:** a etiqueta das marcas do gráfico ("60 g · 60 g · 6 U · 6 U") cobria a de um bolus próximo ("1 U"). Agora uma etiqueta que cobriria outra desliza para o lado, sobe uma linha ou desce para baixo da marca, sem entrar na faixa da ação forte da insulina (`placeLabels`).
- **iPhone e iPad:** o painel de conexão e o diálogo de impressão usam `100dvh` (o `100vh` do iOS conta a área atrás da barra do Safari, e o fim do painel ficava escondido), e os campos têm 16 px também no iPad e no celular deitado (`pointer: coarse`), para o Safari não ampliar a página ao tocar.

O Safari avisa no console que não conhece a diretiva `manifest-src` do CSP: ele a ignora e usa a `default-src`, que já permite o manifesto.

### Validação dos números

```bash
deno task validate
```

Confere **cada número que o relatório mostra** contra um oráculo independente (`tools/validate.py`), escrito a partir das definições publicadas (Consenso de Tempo no Alvo 2019/2023, GMI de Bergenstal 2018, GRI de Klonoff 2023), sem reaproveitar o código do app. O script abre o relatório num Chromium real contra o Nightscout simulado, extrai da tela os números e o oráculo os recalcula a partir dos dados crus:
- cartões, faixas (% e tempo por dia), resumo e GRI;
- AGP, TIR por dia e por hora, tabela diária e mapa de calor;
- eventos do consenso, madrugada × dia e lista de hipoglicemias;
- glicosímetro × sensor por sensor (MARD com 10+ comparações, perto do glicosímetro) e compressões (contra as simuladas, sem falsos positivos);
- distribuição semanal, estatísticas por hora e períodos do dia;
- insulina (basal entregue minuto a minuto, bolus, SMB) e carboidratos;
- números citados nas análises.

Roda 5 cenários: 14 e 30 dias, mg/dL e mmol/L, e o paciente num fuso diferente do navegador (Asia/Tokyo). Usa as mesmas portas do `deno task e2e`: rode um de cada vez.

### Testar sem Nightscout real

```bash
./build.sh dist
python3 tools/mock-nightscout.py dist
```

Abra http://127.0.0.1:8787 e conecte em `http://localhost:8788` com o token `leitura-1a2b3c4d5e6f7a8b` ou o secret `segredo-de-teste-123`. O servidor simulado:
- roda em outra origem, com o mesmo CORS do Nightscout real;
- serve o site com a mesma CSP do `Caddyfile`;
- traz HTML malicioso nos dados, para testar injeção;
- tem um segundo servidor sem leituras em `:8789`.

`MOCK_TZ=Asia/Tokyo` muda o fuso do paciente. As doses de refeição e correção do servidor simulado vêm como as do xDrip (`enteredBy: "xdrip"` e um `uuid`), sem local, e o que o app grava volta nas consultas por período, como num Nightscout real. `MOCK_BOLUS_ONLY=455:1` deixa como única insulina 1 U tomada há 455 min (às 04:10, vista às 11:45), para ver o fim de um bolus no gráfico da insulina. `http://localhost:8788/__control?stale=1&slow=0.5` simula dados parados e lentidão.

### CSS

O `app/css/app.css` é escrito à mão, sem etapa de build, em quatro camadas:
- `glc-tokens`: cores, medidas e fonte como variáveis (`--bg`, `--surface`, `--text`, `--accent`, `--range-*`...). O tema claro (`[data-theme="light"]`) só troca os valores, e a impressão usa o tema claro.
- `glc-base`: elementos HTML.
- `glc-components`: as peças da interface (`card`, `metric__*`, `badge`, `btn`, `field`, `kv`, `legend`, `heat`, `custom-*`...).
- `glc-print`: o papel (A4, quebras de página, tamanho dos gráficos).

Ao criar telas ou relatórios extras, use os componentes existentes; as classes `custom-*` (tabela, estatística, gráfico, tons) são a base dos relatórios extras. Cores sempre pelos tokens: os gráficos as leem com `chartTheme()` (`js/dom.js`). `tests/contrast.test.js` confere o contraste WCAG dos tokens nos dois temas, e `tests/conventions.test.js` confere que o CSS é próprio (sem classes utilitárias do Tailwind) e que as chaves do navegador usam o prefixo `glc.`. Os ids seguem o padrão `área-coisa` em kebab-case (`conn-url`, `bg-value`, `check-summary`).

### Segurança

A página vai com uma Content-Security-Policy (pelo `Caddyfile` no container e pelo `_headers` gerado dele na Cloudflare) que só permite scripts da própria origem e conexões HTTPS (para o Nightscout). Por isso não pode haver `<script>` inline nem atributos `onclick=` no HTML. Dados vindos do Nightscout devem ser inseridos com `textContent` ou com o helper `h()` de `js/dom.js`, nunca concatenados em `innerHTML`.

## Créditos e licenças

**Licença:** o GlicoPage é software livre, sob a **GNU Affero General Public License, versão 3 ou posterior** (`AGPL-3.0-or-later`, arquivo [LICENSE](LICENSE)), a mesma licença do Nightscout e do AndroidAPS. Pode usar, estudar, modificar e redistribuir. Quem publicar na internet uma versão modificada precisa oferecer o código-fonte dela a quem usa a página (seção 13 da licença). O rodapé da página tem o link do código-fonte: numa versão modificada, troque `SOURCE_URL` (em `app/js/config.js`) pelo endereço do seu repositório. Não há garantia de nenhum tipo (seções 15 e 16): o GlicoPage não é um dispositivo médico e não substitui a orientação da equipe de saúde.

O que vem de fora, com a licença de cada peça, está em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **Desenvolvimento**: com a ajuda de um modelo de linguagem (LLM), o Claude, da Anthropic.
- **Fonte**: [Figtree](https://github.com/erikdkennedy/figtree), SIL Open Font License 1.1 (`app/fonts/OFL.txt`).
- **Pratos prontos, lanches e salgados do contador**: IBGE, Pesquisa de Orçamentos Familiares 2008-2009, *Tabelas de Composição Nutricional dos Alimentos Consumidos no Brasil* (2011). Uma seleção de cerca de 60 itens que a TACO não tem (pizzas, sanduíches, massas com molho, estrogonofe, risoto, esfirras, sopas, pratos regionais), gerada por `tools/ibge-import.py` em `app/js/data/foods-ibge.js`. A curadoria junta os itens que o IBGE repete com outro nome e os mesmos valores (coxinha, quibe, rissole e croquete do IBGE são um só), deixa de fora o que a TACO do app já tem e os itens cuja fonte no IBGE não corresponde ao prato (a torta salgada do IBGE, por exemplo, usa uma torta de frutas secas). Cada item guarda o código e o nome do IBGE e a fonte que o IBGE usou (TACO, NDSR/USDA ou receita), para conferência; os nomes no app dizem o que é de fato ("Nhoque ao molho de queijo"). Sem medidas caseiras: só gramas. Não há lasanha à bolonhesa em nenhuma das duas tabelas.
- **Alimentos do contador de carboidratos**: Tabela Brasileira de Composição de Alimentos (TACO), 4ª edição revisada e ampliada, NEPA/Unicamp, 2011. Cada alimento de `app/js/data/foods.js` traz o número dele na TACO para conferência. As medidas caseiras (unidade, colher, concha) são estimativas deste projeto; a quantidade pode sempre ser informada em gramas. Leite integral e desnatado ficam de fora porque a TACO 4ª ed. marca esses valores como em reavaliação: use "Alimento do rótulo".
- **Gráficos**: [Chart.js](https://www.chartjs.org/), licença MIT.
