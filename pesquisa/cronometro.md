# Cronômetro da academia · diagnóstico e projeto recomendado

16 de dezembro de 2026 · CRM local, revisão 8d991c2 · Estudo de engenharia, sem alterações em produção

**Decisão sugerida.** Manter o CRM e fazer primeiro um ensaio com um computador ligado à TV por HDMI. Corrigir o relógio compartilhado e comparar esse painel com o Cast do próprio CRM. Se o Cast passar nos testes e o tablet puder ficar ativo, manter o equipamento. Se a aula precisar continuar com controle e som mesmo sem internet, instalar um controlador local por sala. Um Raspberry Pi que apenas abre o site ainda depende da nuvem para os comandos.

## 1. Descobrir qual caminho está em uso

| O que se vê | Caminho | Primeira verificação |
|---|---|---|
| A TV replica botões, menus e navegação do tablet | Espelhamento de tela ou aba | Filmar um toque e a resposta nas duas telas. O vídeo já chega com atraso. Ajustar o relógio do site deslocaria as duas imagens juntas. |
| O botão Cast dentro do timer abre um placar com estado do receptor | Aplicativo Google Cast | Conferir a URL registrada para o app 074DF02E e observar se o receptor desconecta, perde mensagens ou muda de remetente. |
| Um navegador separado abre /tv/ | Painel web | Medir a hora estimada antes e depois de cada consulta e de cada evento Ably. |

O [Google diferencia envio por site habilitado e envio de aba](https://support.google.com/chromecast/answer/3006709). Um [Web Receiver](https://developers.google.com/cast/docs/web_receiver) executa JavaScript no destino. O [Web Sender](https://developers.google.com/cast/docs/web_sender?hl=en) requer HTTPS e não funciona no Chrome para iOS. Se o tablet for iPad, priorizar o controle web do painel independente. A existência do SDK no código não confirma a configuração do aparelho.

## 2. Auditoria do CRM

Caminhos relativos ao projeto django/crm. O projeto vizinho webtimer é separado. Não foi usada a configuração de produção, nem foram consultados dados de alunos.

- **Base aproveitável.** timers/models.py, linhas 71–154, calcula o avanço desde last_started_at. A consulta normal preserva frações ao mudar de fase. timers/test_sync.py cobre consultas repetidas e atraso de publicação. O backend já envia dois horários em timers/views.py, linhas 68–109. Um callback lento pode atrasar o desenho sem acumular um segundo perdido a cada execução.
- **Tablet e barra global.** crm/static/crm/js/timer_sync.js usa quatro horários, mas a última resposta substitui a estimativa inteira, mesmo com latência ruim. A chegada é medida depois de ler JSON. crm/templates/layout.html, linhas 90–115 e 279–312, e timers/templates/timers/timer_run.html, linhas 1716–1826, podem fazer consultas independentes a cada 15 s e no retorno da conexão. Ambas alteram a mesma variável. A barra redesenha a cada segundo, a tela principal a cada 100 ms. Evitar usar a barra como referência de precisão.
- **Cast.** timer_run.html, linhas 1043–1093 e 1569–1713, envia o estado a cada renderização, cerca de 10 vezes/s durante a contagem, mesmo sem alteração de fase. cast_receiver.html, linhas 454–471, 550–578 e 625–678, já roda sozinho entre mensagens e mede a diferença para o tablet a cada 15 s. Cada pacote reinicia o intervalo. Há trabalho redundante e possibilidade de filas, sem evidência de fila real no aparelho. Se o tablet mudar de estimativa entre duas calibrações, o receptor pode continuar temporariamente na anterior. O texto LIVE · SYNCED aparece ao receber o estado, antes de comprovar a precisão. crm/urls.py, linhas 87–88, aponta para cast_receiver.html. O arquivo cast_receiver2.html não é o destino dessa rota.
- **Painel web.** TV.html, linhas 453–473 e 535–588, deduz a hora pela diferença entre hora enviada e hora local de chegada. Assim incorpora a demora da entrega, tanto em consultas a cada 5 s como em mensagens Ably. Também aceita o estado da mensagem diretamente, sem versão. Uma resposta antiga pode substituir uma pausa recente. A tela segue o timer ativo do usuário, que pode mudar.
- **Comandos.** timers/views.py, linhas 112–203, grava e publica antes de terminar a resposta. notifications/realtime.py espera a publicação. Descontar esse processamento ao calcular a hora não elimina a espera do treinador. Uma pausa é guardada em segundos inteiros. Pausar após 0,8 s e retomar pode devolver 0,8 s ao treino. Cinco pausas assim podem acrescentar 4 s em todas as telas, fenômeno distinto da diferença entre telas.
- **Concorrência.** Uma leitura chama sync_state(), que pode gravar uma virada de fase. Sem uma versão condicional ou serialização comum aos comandos, uma leitura concorrente pode sobrescrever uma alteração. Separar projeção de leitura e gravação de comandos. O encerramento automático também deve incluir o identificador da execução.
- **Áudio.** O aviso do treino depende da observação de mudanças no tick do tablet. Uma atualização que redesenhe a fase antes do tick pode prejudicar a detecção. O receptor inspecionado só desenha. Se vários controles estiverem com som ativo, há risco de eco.

## 3. Ensaio reproduzível

Na pasta webtimer executar `node pesquisa/simular.cjs`. O argumento opcional é a pasta raiz do CRM. O script extrai funções dos três templates e executa o utilitário HTTP com relógio e transporte simulados. Não abre conexões. Usar apenas com código local confiável.

Em 20.101 instantes de 0 a 201 s, a cada 10 ms, os três cálculos concordaram para 3 rounds de 60 s com 10 s de intervalo e a mesma hora. Isso testa a concordância das funções, sem medir pintura, som, transporte ou hardware. Com intervalo zero as três retornaram REST 00:00 no instante 60 s. A condição de laço para quando o tempo transcorrido se esgota. Pular fases de duração zero diretamente e cobrir isso também no servidor.

Exemplo com relógios físicos iguais, chegada a 10,2 s de treino, referência 50 s restantes, processamento nulo. Atrasos escolhidos para evidenciar o efeito, sem estimar a rede da academia.

| Ida / volta em ms | Erro do tablet | Erro de /tv/ | Tablet | /tv/ |
|---|---:|---:|---:|---:|
| 40 / 40 | 0 ms | −40 ms | 50 | 50 |
| 40 / 2.040 | −1.000 ms | −2.040 ms | 51 | 52 |
| 2.040 / 40 | +1.000 ms | −40 ms | 49 | 50 |
| 2.040 / 2.040 | 0 ms | −2.040 ms | 50 | 52 |

No receptor Cast, com 10 ms por sentido e tablet correto, o erro calculado foi zero. Com tablet 1 s atrasado, o receptor herdou esse segundo. Com tablet correto e trânsito de 10 / 2.010 ms, ficou 1 s atrasado. O primeiro erro pode ser comum a ambas as telas. O segundo separa as telas. Nenhum desses cenários prova o motivo da ocorrência real.

## 4. O que aproveitar de sistemas profissionais

| Referência | Prática documentada | Aplicação à academia |
|---|---|---|
| [Swiss Timing, boxe](https://www-swt-com.web.swisstiming.com/fileadmin/Resources/Data/Datasheets/DOCM_BX_ScoringSystem_1215_EN.pdf) e [sistema FIBA](https://www.swisstiming.com/fileadmin/Resources/Instruction_Manuals/3510.522.02.pdf) | Terminal de cronometragem, interfaces para exibição pública e conexões dedicadas para relógios de quadra | Um ponto de comando e saídas de exibição separadas |
| [Daktronics All Sport 5000](https://www.daktronics.com/web-documents/hspr-documents/sl03991.pdf) e [Ross XPression DataLinq](https://documentation.rossvideo.com/files/Manuals/CG%20and%20Graphics/XPression/Application%20Notes/XPression%20DataLinq%20and%20Scoreboard%20Sources%20%283500DR-550-01%20Rev%203%29.pdf) | Console produz dados de jogo. Geradores de gráficos podem ler fontes de placar | A TV desenha números e fase com base nos dados oficiais. A interface do treinador fica privada |
| [SMPTE ST 2110 e ST 2059-2](https://www.smpte.org/hubfs/SMPTE%20WallChart%200919.FINAL%20%281%29.pdf?hsLang=en) | Em produção IP, timestamps relacionados a um relógio comum via PTP sincronizam fluxos de mídia | Adotar uma referência comum. PTP e sincronismo de quadros só se justificariam com requisitos de produção audiovisual |
| [Favero Fight Timer e Multi Timer](https://www.favero.com/en4_pdf-42.pdf) | Equipamentos autônomos para sequências de esforço e pausa | Alternativa pronta ou reserva para aula. Confirmar integração antes da compra, pois o catálogo não comprova controle pelo CRM |

O tempo de jogo pode parar enquanto o relógio de referência continua avançando. Sincronizar relógios de máquinas resolve só uma parte. A transmissão ainda precisa alinhar o gráfico ao vídeo correspondente, que pode chegar atrasado ao telespectador. Na sala importa a diferença física entre a mudança visível e o sinal ouvido.

## 5. Plano de correção por prioridade

### Etapa A · Medir e corrigir o CRM

1. Adicionar um modo diagnóstico nas três telas com tipo de conexão, identificador curto da execução, revisão, atraso de ida e volta, idade da última boa amostra, correção em ms e último comando confirmado. Não registrar tokens ou dados pessoais. Diferenciar conectado, sincronizado, estimativa incerta e sem conexão.
2. Criar um módulo comum de tempo e um cálculo puro de fases para a barra, o tablet, /tv/ e o Cast. Manter testes de paridade com Python para contagem crescente e decrescente, pausas, intervalo zero, virada exata e final sem descanso. Remover a consulta duplicada da barra quando o controlador já fornece o estado.
3. Separar a medição da hora da consulta de estado. Usar rota leve, autenticada e sem cache. Registrar t0 antes do envio, t1 e t2 na entrada e saída do servidor, t3 ao receber a resposta antes do processamento do JSON. Estimar a diferença por ((t1−t0)+(t2−t3))/2 e a ida e volta efetiva por (t3−t0)−(t2−t1). Usar a mesma escala em ms. A assimetria residual produz erro de metade da diferença entre as demoras dos dois sentidos. É uma adaptação dos princípios do [NTP, RFC 5905](https://www.rfc-editor.org/rfc/rfc5905.html), sem prometer a precisão de NTP por HTTP.
4. Como ponto de partida, coletar cinco amostras sequenciais e usar a mediana das três com menor ida e volta. Repetir uma amostra a cada 15 s, com janela móvel e limite de idade. Se todas estiverem ruins, sinalizar incerteza e repetir. Evitar que uma resposta de comando ou evento altere diretamente o relógio. Calibrar o Cast com o mesmo filtro via remetente, ou diretamente com a autoridade se tiver acesso autenticado.
5. Fixar a hora estimada em uma referência monotônica. Hora atual estimada = hora calibrada + diferença de performance.now() desde a calibração. Corrigir pequenas diferenças gradualmente, recalibrar ao despertar ou detectar salto e atualizar imediatamente após pausa confirmada. [MDN explica as diferenças durante suspensão](https://developer.mozilla.org/en-US/docs/Web/API/Performance/now) e as [limitações de temporizadores em abas ocultas](https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout). Redesenhar na próxima mudança de dígito ou quadro visível. Recalcular pelo prazo absoluto após qualquer atraso.
6. No Cast, enviar estado completo ao conectar, ao mudar o treino ou o comando e periodicamente para recuperação, por exemplo a cada 5 s. Manter o renderizador ativo entre mensagens. Medir tempo até a confirmação, limitar envios pendentes e descartar revisões antigas. No Ably, usar a mensagem como aviso para buscar estado ou como estado versionado, nunca como amostra de relógio. Ao reconectar, consultar a execução vigente. Se chegar um aviso durante uma consulta, repetir ao terminar se faltar uma revisão.
7. Preservar precisão em milissegundos na pausa. Para uma fase regressiva exibir o teto do restante positivo em segundos. Em contagem crescente exibir o piso do transcorrido. Calcular transições desde o início planejado, mesmo se o navegador pular várias fases.

### Etapa B · Tornar comandos previsíveis

Cada sala tem uma única autoridade por execução. O estado inclui sala, identificador da execução, revisão crescente da sala, plano congelado, status, horário de início efetivo, tempo ativo acumulado em ms e identificador do último comando. Manter a revisão da sala crescente mesmo ao trocar o treino. Isso permite rejeitar uma mensagem antiga de outra execução.

Exemplo de início coordenado com preparação de 3 s. O servidor aceita o toque, grava a revisão 42 com início futuro e devolve o estado ao tablet. Cada tela calcula a preparação e as viradas independentemente. Se uma tela receber a mensagem 400 ms depois, ainda tem 2,6 s para preparar a saída. Se receber depois do início, avança diretamente à posição correta. Medir a entrega para ajustar a preparação. Oferecer pausa imediata, sem essa espera. A tela só confirma o comando após o aceite. Nenhum protocolo faz uma tela desconectada conhecer uma pausa nova.

Serializar comandos por sala em transação com verificação de revisão e chave de idempotência. Leituras não devem ter efeitos colaterais. Gravar o evento na mesma transação e publicar após confirmação, com repetição em caso de falha. Se a publicação bloquear a resposta, usar uma fila persistente com processo de envio compatível com o plano contratado. Manter consulta de recuperação. O [PythonAnywhere descreve ASGI como experimental](https://help.pythonanywhere.com/pages/ASGICommandLine). A arquitetura atual pode continuar em Django HTTP com Ably sem migrar para WebSockets próprios.

### Etapa C · Instalação local quando a continuidade for requisito

```text
CRM no PythonAnywhere — treinos, permissões e histórico
          ↕ sincronização antes e depois da aula
Controlador local da sala — execução, tempo e sinais
          ├── HDMI → TV principal
          ├── áudio por cabo → sistema de som
          ├── rede local ↔ tablet do professor
          └── rede local → outros painéis pareados
```

- Fazer um piloto com notebook e Ethernet. Para instalação fixa, um [Raspberry Pi 4 com Ethernet e micro-HDMI](https://pip-assets.raspberrypi.com/categories/545-raspberry-pi-4-model-b/documents/RP-008344-DS-7-raspberry-pi-4-product-brief.pdf) com fonte adequada, gabinete ventilado, armazenamento confiável e [Chromium em modo quiosque](https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/) é um candidato. Um mini-PC existente serve igualmente. Para duas TVs próximas com a mesma imagem, testar duplicação HDMI ou distribuidor ativo. Cada TV ainda pode acrescentar atraso próprio.
- Para operação offline real, servir a interface do tablet e do painel pelo controlador na rede da sala, com HTTPS confiável e endereço estável. Salvar localmente treinos, sons, fontes e permissões necessárias antes da aula. Manter apenas uma autoridade durante a sessão, inclusive quando a internet voltar. Enviar histórico com identificador único. Spotify pode ficar indisponível sem afetar os sinais. Evitar dependência de uma página da nuvem aberta para controlar a rede local.
- Se o Wi-Fi cair, HDMI e som continuam. Disponibilizar pausa e parada no equipamento por teclado ou botão USB. Após reinício inesperado, recuperar a última sessão em estado de confirmação, sem disparar sons antigos. Testar inicialização automática, supervisão do processo, atualizações fora das aulas e alimentação de reserva quando necessário.
- Um [ESP32 tem temporizador de alta resolução](https://docs.espressif.com/projects/esp-faq/en/latest/esp-faq-en-master.pdf). Vale para botões físicos, luz ou painel LED dedicado. ESP32 ou Arduino como controlador principal exigiriam firmware, interface e manutenção adicionais para preservar TV e CRM. Mais resolução no contador não reduz o atraso de uma imagem espelhada.

### Som e segurança

Escolher uma fonte sonora por sala. No piloto, manter som apenas no tablet se o receptor continuar visual. Na instalação fixa, usar a saída local ligada ao amplificador. Pré-carregar os sons, testar com gesto do treinador e programar as viradas pelo [relógio de áudio](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/currentTime) com [start(when)](https://developer.mozilla.org/en-US/docs/Web/API/AudioScheduledSourceNode/start). Cancelar avisos futuros ao pausar ou trocar de execução. Medir o atraso real até a caixa. Evitar Bluetooth no teste inicial.

Hoje /tv/ é uma rota de template, enquanto active-state exige sessão autenticada. Para um painel permanente, parear por código de uso único e curta duração confirmado pelo treinador. Emitir credencial revogável, limitada à leitura da sala, sem login administrativo na TV. Manter autorização de comandos no servidor, proteção CSRF nas sessões e rede de equipamentos separada da rede de visitantes. Evitar abrir portas públicas para o controlador local.

Em notifications/views.py, linhas 39–55, o pedido de token informa client_id sem restringir explicitamente os canais. O alcance efetivo depende da chave configurada. Conferir as [capacidades do Ably](https://ably.com/docs/auth/capabilities) e limitar o painel a subscribe no canal autorizado. Preservar separadamente as permissões de notificações do CRM. Não foi verificada a chave de produção.

## 6. Teste de aceitação em sala

**Primeiro ensaio sem compra.** Filmar tablet e TV juntos, sem alunos no enquadramento. Comparar o método habitual, o botão interno Cast se compatível e um notebook por HDMI com a página /tv/ corrigida. Antes da correção, usar a mesma página de execução do tablet no notebook, com som desligado em um dos dois. Para isolar a TV, comparar também a tela do notebook duplicada via HDMI com a TV em modo jogo. [RTINGS descreve como medir o atraso do televisor](https://www.rtings.com/tv/tests/inputs/input-lag).

1. Usar 60 ou 120 quadros/s. Contar os quadros entre a mesma mudança de dígito em cada tela e multiplicar por 1.000/fps. A 120 fps, 12 quadros correspondem a 100 ms. Para som, usar gravação com áudio sincronizado, pois alguns modos de câmera lenta descartam áudio.
2. Rodar primeiro 10 rounds de 10 s com 5 s de descanso. Depois rodar uma aula de 60 minutos. Amostrar pelo menos 100 trocas de dígito distribuídas no início, meio e fim, além de todas as viradas de fase. Medir separadamente atraso toque→confirmação, diferença entre telas e diferença som→imagem.
3. Repetir com pausa e retomada, descanso zero, entrada de outra tela, troca de treino, tablet suspenso, Wi-Fi interrompido e internet desligada mantendo a rede local. Verificar os estados após reconexão, sem comando repetido ou gongos em duplicidade.
4. Metas iniciais propostas para rede saudável, sujeitas ao uso real. Em 95% das medições, diferença visual até 100 ms. Máximo observado até 250 ms. Nenhuma fase perdida, nenhum aviso duplicado, nenhuma tendência de aumento ao longo da aula. No controlador local, buscar pausa confirmada em até 250 ms em 95% dos testes. Relatar quedas separadamente e exigir indicação de desconexão.
5. Atraso constante só no vídeo sugere testar processamento da TV e espelhamento. Saltos após consultas apontam para calibração. Contagem alinhada com pausa tardia aponta para entrega de comando. Desvio crescente mesmo sem comandos pede investigar deriva e suspensão. Correlacionar cada hipótese com os registros antes de substituir equipamento.

**Critério de decisão.** Manter Cast se passar e a dependência do tablet for aceitável. Usar painel HDMI independente se o problema for o caminho de vídeo. Adotar autoridade local se for essencial continuar comandando uma aula durante falhas de internet. Para competição oficial, validar separadamente os requisitos da entidade organizadora.
