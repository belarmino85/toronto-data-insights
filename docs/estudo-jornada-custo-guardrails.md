# Estudo: jornada do cliente, custo por pergunta e guardrails do chat

Data: 12/12/2026. Situação: proposta para decisão. Nada deste documento está implementado, exceto o que a seção 2 descreve como estado atual.

## 1. Pergunta do estudo

Como tornar a jornada de pesquisa mais assertiva, eficiente e barata, e como proteger o chat (que gera custo por pergunta) contra abuso e desvio de finalidade, sem perder o que já funciona: dicionário de colunas, triagem por regras, estudos com prévia e aprovação, banco travado.

A jornada desejada:

1. Entender o objetivo do cliente e confirmar quando houver ambiguidade.
2. Mostrar os dados e recursos disponíveis para aquele objetivo.
3. Selecionar, cruzar e tratar os dados.
4. Escolher a melhor forma de apresentação (texto objetivo, tabela, gráfico ou misto).
5. Propor pesquisas semelhantes ou abordagens específicas.
6. Saber em que etapa a pesquisa está (início, exploração, refinamento) e reaproveitar contexto.

## 2. Diagnóstico do estado atual

### 2.1 Como uma pergunta é processada hoje

Cada mensagem do usuário abre um turno com até 8 chamadas ao modelo. Em cada chamada vão de novo: o prompt de sistema (5,9 KB), as definições das 10 ferramentas, o histórico da conversa e os resultados das ferramentas já chamadas no turno. O modelo decide sozinho quantas consultas fazer. O servidor só impõe a ordem: triagem antes de responder, plano antes de estudo e o último passo só com texto.

### 2.2 Medições em produção

Modelo `meta/muse-ember` (US$ 0,10 por milhão de tokens de entrada, US$ 0,50 por milhão de saída), medido pela variação de consumo da chave na OpenRouter.

| Pergunta | Chamadas ao modelo | Consultas SQL | Custo |
| :--- | ---: | ---: | ---: |
| Endereços com alvará e corte de vala em 2025 | 8 | 5 | US$ 0,0148 |
| Tempo médio de espera de alvarás | 6 | 2 | não isolado |
| Acompanhamento: "E só para New Houses?" | 4 | 1 | não isolado |
| Acompanhamento: "Por ward, os 5 com maior espera" | 5 | 1 | não isolado |
| Média do dia (cerca de 11 perguntas pagas) | - | - | cerca de US$ 0,005 |

Leituras:

- **O custo é número de chamadas multiplicado pelo contexto reenviado.** Cerca de US$ 0,0018 por chamada, o que equivale a uns 15 mil tokens de entrada por chamada se o custo for quase todo de entrada.
- **Na pergunta de cruzamento, o modelo fez 5 consultas para uma contagem que cabe em uma.** Em rodadas anteriores da mesma pergunta, as consultas extras foram conferências por conta própria (quantos são pontos de endereço, quantos são cruzamentos, quais colunas existem). Nesta medição, o turno terminou no limite de 8 passos.
- **Nos acompanhamentos, a triagem é refeita e às vezes o dicionário também.** Na terceira pergunta, o modelo chamou o catálogo de novo, apesar de o dicionário já estar no histórico.
- **O histórico cresce rápido.** A primeira mensagem tem 150 bytes; a segunda já tem 24 KB e a terceira 29 KB, porque o dicionário (que não é compactado) e os resultados voltam inteiros.

Projeção com o fluxo atual: de US$ 5 a US$ 15 por mil perguntas. A chave atual tem teto de US$ 0,40 (US$ 0,27 já usados) e a conta tem cerca de US$ 0,16 de crédito restante.

### 2.3 Problemas de assertividade observados

| Problema | Exemplo | Causa |
| :--- | :--- | :--- |
| Campo desnecessário derruba a pergunta | Construtora (5,4% preenchida) numa média de prazo | Modelo declarava campos "de contexto". Mitigado pelo campo `role` na triagem |
| Tipo de pergunta errado | Contagem de sobreposição classificada como associação | Classificação livre do modelo. Mitigado por instrução |
| Período aplicado a todas as fontes | Pontes (2024–2025) reprovadas por um "2026" do recapeamento | Regra sem período por fonte. Corrigido |
| Nome de coluna inventado | `installation_type` em vez de `installation_type_desc` | SQL livre; o modelo escreve de memória |
| Exploração sem fim | 5 consultas para uma contagem | Nada limita consultas de conferência |
| Narração antes do resultado | "Vou cruzar..." | Estilo do modelo; a instrução contrária não basta |
| Resultado cruzado só sai em tabela | Contagens por ward viram tabela, não barras | `run_query` não tem componente gráfico |

### 2.4 Guardrails atuais e lacunas

| Controle | Hoje | Lacuna |
| :--- | :--- | :--- |
| Banco | Somente leitura, sem acesso externo, configuração travada, tempo e linhas limitados | Nenhuma: é a camada mais forte |
| Origem | Exige cabeçalho `Origin` igual ao host | Qualquer cliente fora do navegador forja o cabeçalho (os scripts de teste deste estudo fazem isso) |
| Limite de requisições | 30 por 10 minutos por IP, na memória da instância | Reinicia a cada instância nova; não é cota global; IP compartilhado ou rotativo burla |
| Tamanho | Corpo até 3 MB; até 40 mensagens | 3 MB de texto equivalem a centenas de milhares de tokens de entrada numa única chamada |
| Texto do usuário | 1.000 caracteres na interface | O servidor não confere |
| Histórico | O servidor aceita o histórico enviado pelo navegador | Dá para forjar mensagens de sistema, resultados de ferramentas e respostas anteriores (injeção de instruções e de dados falsos) |
| Arquivos | A interface não tem anexo | O servidor não descarta partes do tipo arquivo ou imagem; um cliente forjado pode enviá-las ao modelo |
| Escopo | Triagem e prompt focados em dados de Toronto | Pergunta fora do tema ainda consome ao menos 2 chamadas ao modelo antes de ser recusada |
| Custo | Teto na chave da OpenRouter | Sem orçamento diário por sessão nem global no app; sem registro de custo por conversa |

## 3. Princípios da proposta

1. **Código decide, modelo interpreta.** O modelo traduz linguagem natural em uma especificação estruturada. Tudo o que pode ser regra (validar colunas, escolher eixo de cruzamento, escrever SQL padrão, escolher gráfico, sugerir alternativas) vira código. Cada decisão que sai do modelo é uma chamada a menos e uma alucinação a menos.
2. **Estado da pesquisa no servidor, não no histórico.** A conversa tem uma ficha estruturada (objetivo, datasets, colunas, filtros, período, último resultado). Refinar é editar a ficha, não reler a conversa.
3. **Número fixo e pequeno de chamadas por etapa.** O orçamento de chamadas é por etapa, não um teto genérico de 8.
4. **Barrar cedo e barato.** Abuso e perguntas fora do tema são barrados antes da primeira chamada ao modelo principal.
5. **Custo zero de infraestrutura mantido (ADR-001).** Só serviços com camada gratuita. O único gasto variável é o modelo de linguagem, que é o que se otimiza.

## 4. Jornada proposta

### 4.1 Estados da pesquisa

| Estado | Quando | O que acontece | Chamadas ao modelo (alvo) |
| :--- | :--- | :--- | ---: |
| Entendimento | Primeira mensagem ou mudança de tema | Interpreta o objetivo e monta a ficha; confirma só se houver ambiguidade | 1 |
| Exploração | Ficha confirmada | Valida, cruza, consulta e apresenta | 1 a 2 |
| Refinamento | Mensagem que ajusta a ficha (filtro, período, recorte, formato) | Edita a ficha, revalida por regras, consulta de novo | 1 |
| Estudo | Pergunta de associação, causa ou previsão | Plano, prévia, aprovação, execução (como hoje) | 1 a 2 |
| Fora do escopo | Classificador de escopo | Resposta fixa, sem o modelo principal | 0 |

O estado fica gravado na ficha e o servidor o conhece; o modelo não precisa adivinhar em que etapa está. A transição é decidida por uma chamada curta que compara a mensagem nova com a ficha atual e devolve uma de quatro intenções: refinar, nova pesquisa, estudo ou fora do escopo.

### 4.2 A ficha da pesquisa

Um objeto pequeno (menos de 2 KB) guardado no servidor, por conversa:

```json
{
  "estado": "exploracao",
  "objetivo": "tempo de espera entre pedido e emissão de alvarás",
  "datasets": ["building_permits_active"],
  "colunas": [
    {"dataset": "building_permits_active", "coluna": "application_date", "papel": "calculo"},
    {"dataset": "building_permits_active", "coluna": "issued_date", "papel": "calculo"}
  ],
  "medida": {"tipo": "diferenca_dias", "agregacao": ["media", "mediana"]},
  "filtros": [{"dataset": "building_permits_active", "coluna": "permit_type", "valor": "New Houses"}],
  "agrupar_por": "ward",
  "periodo": null,
  "cruzamento": null,
  "ultimo_resultado": {"id": "r_8f2c", "linhas": 25, "versao_dados": "2026-12-12"}
}
```

Ela substitui o que hoje o modelo reconstrói relendo o histórico. Em "E só para New Houses?", o modelo só devolve a alteração (`filtros += permit_type = New Houses`); o servidor aplica, revalida pela triagem por regras (sem modelo) e consulta.

### 4.3 Etapa 1: entendimento e confirmação

Confirmar sempre custa uma ida e volta e cansa quem fez uma pergunta clara. A proposta é confirmar sem perguntar:

- **Pergunta clara** (o modelo preencheu a ficha com confiança, a triagem por regras passou): responde direto e mostra, acima do resultado, um cartão "Entendi assim" com a ficha em linguagem natural e botões para ajustar (trocar período, filtro, dataset). Ajustar é um clique que edita a ficha, sem chamada ao modelo.
- **Pergunta ambígua** (mais de uma leitura possível, termo que casa com várias colunas, sem período quando ele muda a resposta): mostra o cartão de confirmação com as opções, montadas pelo código a partir do catálogo, e espera o clique.
- **Dados disponíveis**: o cartão lista os datasets e as colunas que a ficha usa, com o preenchimento de cada uma, e as fontes relacionadas que poderiam entrar (vindas de `catalog/concepts.yml`). Isso atende a "apresentar os dados e recursos disponíveis" sem texto gerado.

A ambiguidade é decidida por regras sobre a ficha (campos vazios, colunas candidatas múltiplas no dicionário, período ausente em fonte com série longa), não pelo modelo.

### 4.4 Etapa 2: seleção, cruzamento e tratamento

Hoje o modelo escreve SQL livre. A proposta é uma ferramenta de consulta estruturada (`query_spec`) que recebe a ficha e gera o SQL em código:

- **Medidas suportadas**: contagem, soma, média, mediana, percentis, diferença entre datas, proporção.
- **Cruzamento**: escolhido pelo conceito do catálogo, nunca pelo modelo. Endereço liga por `geo_id`/`address_point_id`; ward, célula H3 e mês ligam pelo núcleo (`events`, `signals`).
- **Tratamento**: as armadilhas do dicionário viram filtros automáticos. Exemplos: excluir datas nulas e prazos negativos, usar `est_const_cost_num` em vez de `est_const_cost`, separar cortes localizados em cruzamento dos localizados em endereço. Cada filtro aplicado aparece como ressalva na resposta.
- **Validação antes de executar**: colunas existem, papéis coerentes, período por fonte, grão de tempo compatível. Hoje isso já é a triagem; ela passa a validar a ficha inteira.

Com isso, as consultas de conferência que o modelo faz por conta própria somem: a conferência é parte do SQL gerado (por exemplo, a contagem por tipo de localização vai junto do total). `run_query` com SQL livre continua como saída de emergência, só quando a ficha não cobre o pedido, e conta como uma chamada extra no orçamento.

Cada resultado recebe um id e vai para um cache por hash de (SQL normalizado, versão dos dados). Uma pergunta repetida, ou a volta a um recorte anterior, não consulta o banco nem chama o modelo.

### 4.5 Etapa 3: apresentação

A seção 8.6 do PRD já define a forma pela situação dos dados. Hoje ela vale para as ferramentas prontas, mas não para resultados de `run_query`. Proposta: um componente único de resultado que escolhe a forma por regras sobre o resultado, não pelo modelo.

| Resultado | Forma |
| :--- | :--- |
| 1 a 4 números | Cartão com o número e a comparação |
| Categoria e valor, até 15 linhas | Barras horizontais |
| Período e valor | Linha |
| Ward ou célula e valor | Mapa coroplético normalizado |
| Duas medidas por unidade | Dispersão |
| Mais de 15 linhas ou várias colunas de texto | Tabela paginada |

Sempre com a tabela alternativa (WCAG 2.2 AA), a fonte e a data dos dados. O texto do modelo fica em até três frases: o destaque e as ressalvas. O usuário pode trocar a forma com um clique (tabela, gráfico), sem chamada ao modelo.

### 4.6 Etapa 4: pesquisas alternativas

Hoje as sugestões são geradas pelo modelo em toda resposta (`suggest_next_steps`, uma chamada a mais por turno). Proposta: gerar em código, a partir da ficha e do catálogo.

- **Recortes**: as dimensões do dataset que a ficha ainda não usa ("por tipo de obra", "por ward").
- **Tempo**: evolução mensal, quando a fonte tem série.
- **Cruzamentos**: os conceitos que ligam a fonte atual a outra ("cruzar com cortes de vala no mesmo endereço").
- **Estudo**: quando há um par de fontes com mecanismo plausível já cadastrado, a sugestão de estudo ("acontece mais do que o acaso explicaria?").

O modelo só reescreve as sugestões em linguagem natural quando a ficha for incomum, e isso pode ir na mesma chamada da resposta.

### 4.7 Reaproveitamento de contexto e anti-alucinação

| Mecanismo | Efeito |
| :--- | :--- |
| Ficha no servidor | O modelo recebe a ficha (2 KB), não o histórico inteiro (24 a 29 KB no 2º e 3º turnos) |
| Histórico compactado | Só as últimas 2 trocas em texto; resultados antigos viram "r_8f2c: 25 linhas, colunas X, Y" |
| Dicionário recortado | Só as colunas dos datasets da ficha, em formato curto; o completo só quando o modelo pede |
| Números só de resultados | A resposta cita ids de resultado; o servidor confere que todo número citado existe no resultado (checagem barata em código) |
| Cache de resultados | Mesmo SQL e mesma versão dos dados: sem banco e sem modelo |
| Ferramentas por estado | No refinamento, o modelo vê 2 ferramentas, não 10: menos tokens e menos desvio |

## 5. Custo: alavancas e estimativas

O custo de uma pergunta é a soma, em cada chamada ao modelo, de (prompt + ferramentas + contexto) × preço de entrada + (resposta + raciocínio) × preço de saída. As alavancas, em ordem de impacto estimado:

| Alavanca | Como | Redução estimada |
| :--- | :--- | :--- |
| Menos chamadas por pergunta | Ficha + consulta estruturada + sugestões em código: de 4–8 para 2–3 chamadas | 50% a 65% |
| Menos contexto por chamada | Ferramentas por estado, ficha em vez de histórico, dicionário recortado | 30% a 50% por chamada |
| Cache de prompt | Prefixo estável (sistema + ferramentas) no início; o `muse-ember` cobra leitura de cache a US$ 0,004 por milhão, 25 vezes menos que a entrada normal. Confirmar na OpenRouter se o cache é aplicado automaticamente para este modelo | até 80% da entrada repetida |
| Fora do escopo sem modelo principal | Classificador de escopo barato antes do fluxo | 100% dessas perguntas |
| Cache de resultados | Perguntas e recortes repetidos | variável |

Estimativa combinada: de US$ 0,005–0,015 para US$ 0,001–0,003 por pergunta (de US$ 5–15 para US$ 1–3 por mil perguntas). São estimativas a partir das medições da seção 2.2. O alvo deve ser confirmado com a medição por conversa (seção 6.4) depois de cada fase.

O modelo usado não precisa ser o mesmo em todas as etapas: o classificador de escopo e de intenção pode usar o modelo mais barato disponível, e só a interpretação da ficha e a redação usam o principal.

## 6. Guardrails

Organizados em camadas, da mais barata (antes de qualquer custo) para a mais cara.

### 6.1 Borda: quem pode perguntar e quanto

| Controle | Proposta |
| :--- | :--- |
| Sessão | Cookie de sessão anônima assinado pelo servidor (HMAC, HttpOnly, SameSite=Strict), criado ao abrir a página. `/api/chat` exige a sessão; o cabeçalho `Origin` deixa de ser a única barreira |
| Prova de humano | Desafio invisível na criação da sessão (Cloudflare Turnstile, gratuito), só uma vez por sessão |
| Cota por sessão | Perguntas por hora e por dia, e um orçamento em dólares por dia, contados no servidor |
| Cota global | Orçamento diário do app inteiro; ao atingir, o chat entra em modo de leitura (respostas só por botões e consultas prontas, sem modelo) e avisa |
| Teto na chave | Manter o limite na chave da OpenRouter como última barreira (hoje US$ 0,40) |
| Armazenamento das cotas | Persistente e compartilhado entre instâncias (Redis ou Postgres com camada gratuita); a memória da instância não serve como cota |

### 6.2 Entrada: o que pode chegar ao modelo

| Controle | Proposta |
| :--- | :--- |
| Histórico confiável | O servidor guarda a conversa (ou assina cada mensagem do assistente) e ignora o que o navegador mandar de diferente. Mensagens `system`, resultados de ferramentas e respostas não assinadas são descartados |
| Só texto | Partes de arquivo, imagem ou qualquer tipo que não seja texto são descartadas no servidor, além de a interface não oferecer anexo |
| Tamanho | 1.000 caracteres por mensagem conferidos no servidor; até 20 turnos por conversa (depois, nova conversa com a ficha preservada) |
| Formato | Texto normalizado (sem caracteres de controle, sem blocos longos repetidos) |

### 6.3 Escopo: perguntas fora do tema

Um classificador antes do fluxo principal, em duas etapas:

1. **Regras (custo zero)**: termos do domínio (alvará, corte de vala, recapeamento, ponte, ward, rua, Toronto...), sinais de desvio (pedido de código, redação, tradução, "ignore as instruções"), idioma e tamanho. Casos claros já são decididos aqui.
2. **Modelo barato, só nos casos duvidosos**: uma chamada curta, sem ferramentas, que responde "dentro" ou "fora".

Fora do escopo recebe uma resposta fixa ("Este assistente responde perguntas sobre os dados abertos de infraestrutura de Toronto") com 3 exemplos clicáveis. Tentativas repetidas fora do escopo na mesma sessão reduzem a cota dela.

### 6.4 Saída e observabilidade

| Controle | Proposta |
| :--- | :--- |
| Orçamento por etapa | Número máximo de chamadas por estado (seção 4.1) no lugar do teto genérico de 8 |
| Tokens de saída | Limite por chamada (`max_tokens`) |
| Custo por conversa | Gravar o `usage` que a OpenRouter devolve em cada chamada (tokens e custo) junto da sessão |
| Painel | Custo por dia, por estado e por tipo de pergunta; perguntas recusadas por escopo; sessões no limite |
| Alerta | Aviso quando o gasto diário passar de um percentual do orçamento |

## 7. Plano em fases

Cada fase é independente e mensurável. A ordem prioriza proteção antes de economia.

| Fase | Entrega | Esforço | Critério de aceite |
| :--- | :--- | :--- | :--- |
| A. Proteção | Sessão assinada, histórico só texto e confiável no servidor, tamanho conferido no servidor, cota persistente por sessão e global, registro de custo por conversa | Médio | Corpo forjado com mensagem `system`, arquivo ou 3 MB é recusado; cota sobrevive a nova instância; custo por conversa visível |
| B. Escopo | Classificador por regras + modelo barato nos duvidosos; resposta fixa | Pequeno | 20 perguntas fora do tema e 20 dentro (novas no `eval/`): 0 chamadas ao modelo principal nas de fora; nenhuma de dentro barrada |
| C. Contexto | Ficha no servidor, histórico compactado, dicionário recortado, ferramentas por estado, prefixo estável para cache | Médio | Custo do 2º e 3º turnos cai ao menos 50% na medição da seção 2.2 |
| D. Consulta estruturada | `query_spec`, SQL gerado em código, tratamento pelas armadilhas do dicionário, cache de resultados | Grande | As 34 perguntas de `eval/` com no máximo 3 chamadas ao modelo; números conferidos contra o banco |
| E. Apresentação e alternativas | Componente de resultado por regras, troca de forma por clique, sugestões em código, cartão "Entendi assim" | Médio | Resultados cruzados saem em gráfico quando cabe; sugestões sem chamada ao modelo |

Fases A e B entregam o maior ganho de segurança com pouco código. Fases C e D concentram a economia. A fase E melhora a experiência e tira a última chamada fixa (sugestões).

## 8. Decisões que dependem do produto

1. **Anônimo ou com conta?** A proposta assume sessão anônima com prova de humano. Login (mesmo por e-mail) permite cota por pessoa e histórico entre dispositivos, mas aumenta a fricção.
2. **Orçamento**: valor diário global e por sessão. Ponto de partida sugerido: medir uma semana com as fases A e B e fixar o teto em 2 vezes o gasto médio.
3. **Armazenamento de sessão e cotas**: qual serviço com camada gratuita (Redis ou Postgres). A escolha entra como novo ADR, por mexer no ADR-001.
4. **Comportamento no limite**: modo de leitura (recomendado) ou bloqueio total.
5. **Exceção de custo do modelo**: o modelo principal pago é a primeira exceção ao custo zero; registrar em ADR com o teto aprovado.

## 9. Situação da implementação (2026-12-12)

Implementado sem serviço novo (nenhum armazenamento compartilhado, nenhum login):

| Item | Onde | Observação |
| :--- | :--- | :--- |
| Entrada só texto, até 1.000 caracteres, sem caracteres invisíveis | `lib/chat/context.ts` (`sanitizeInput`) | Arquivos e imagens recebem 415; mensagens de sistema e resultados de ferramentas vindos do cliente são ignorados |
| Histórico assinado | `lib/chat/context.ts`, `app/api/chat/route.ts` | Ao fim de cada turno o servidor assina (HMAC, `CONTEXT_SECRET`) um resumo com pergunta, resposta, ficha da pesquisa e até 8 linhas de 3 resultados; só resumos válidos e com menos de 24 h voltam ao modelo, no máximo 4 turnos |
| Corpo da requisição | `lib/chat/history.ts` | O navegador envia só o texto das perguntas e o metadado das respostas; teto de 200 KB no servidor |
| Etapa da pesquisa | `lib/prompt.ts` | Início ou continuação; na continuação o prompt manda reaproveitar a ficha e não consultar de novo o dicionário |
| Filtro de escopo | `lib/chat/scope.ts` | Regras para os casos claros (termos do domínio, pedidos alheios, tentativas de mudar regras, cumprimentos); classificador curto só na dúvida; fora do tema e cumprimento têm resposta fixa, sem modelo |
| Orçamento diário | `lib/chat/budget.ts` | Lê `usage_daily` da chave na OpenRouter (cache de 60 s); acima de `DAILY_BUDGET_USD` (padrão US$ 0,25) os modelos pagos saem da lista |
| Cota por IP | `lib/chat/budget.ts` | 100 perguntas por dia por instância, além do limite de 30 por janela |
| Consultas por turno | `lib/analyst/routing.ts` | Depois de 3 `run_query`, o modelo responde com o que tem |
| Saída e custo | `app/api/chat/route.ts` | `maxOutputTokens` 4.000 por chamada; log `chat_turn` com passos, tokens, tokens de cache, custo informado pela OpenRouter e consultas |

Fases D e E (mesmo dia):

| Item | Onde | Observação |
| :--- | :--- | :--- |
| Consulta estruturada | `lib/queries/spec.ts`, `lib/tools/query_data.ts` | O modelo descreve medidas (contagem, soma, média, mediana, percentil 90, mínimo, máximo, percentual, prazo entre datas, idade a partir de ano), até 2 agrupamentos (colunas ou ward, mês, ano, célula), filtros, período e cruzamento; o servidor escreve o SQL |
| Cruzamento | `lib/queries/spec.ts` | Por endereço (colunas do conceito `ponto_de_endereco`), ward ou célula (núcleo de eventos), com período e filtros próprios da outra fonte, em modo "com" ou "sem" par |
| Tratamentos automáticos | `lib/queries/spec.ts` | Prazos sem uma das datas ou negativos, anos fora de 1800 a ano seguinte, ano em texto convertido, contagem por registro único; cada um listado no resultado, junto da contagem de registros usados |
| Cache de resultados | `lib/db/cache.ts` | Por SQL normalizado e parâmetros, 1 h, 300 entradas; vale também para `run_query` |
| Apresentação por regras | `lib/presentation.ts`, `components/tools/ResultView.tsx` | Número, barras, linha ou tabela; troca para tabela por clique; também para `run_query` |
| Sugestões em código | `lib/chat/suggest.ts` | Recorte não usado, ward, tempo, cruzamento pelo conceito, estudo depois de um cruzamento; o modelo não vê mais `suggest_next_steps` |
| Cartão "Entendi assim" | `lib/analyst/triage.ts` (`describeUnderstanding`) | Fontes, campos, filtros, período e recorte da ficha, montados em código |
| Prompt v4 | `prompts/v4/system.md` | `query_data` como caminho padrão para cálculos sobre colunas; `run_query` só como saída de emergência |

Medição em produção: as perguntas de prazo de alvará, endereços com alvará e corte em 2025, idade das pontes por tipo e demolições com corte da Toronto Hydro saíram com uma consulta cada e 4 chamadas ao modelo (catálogo, triagem, consulta, texto), com custo de US$ 0 a 0,0019 por pergunta, contra US$ 0,0148 da pergunta de cruzamento na medição da seção 2.2. Os números conferem com os do banco.

Pendentes das fases D e E, resolvidos no mesmo dia:

| Item | Onde | Observação |
| :--- | :--- | :--- |
| Narração antes do resultado | `lib/chat/narration.ts` | O texto de cada passo fica retido até o fim do passo; passos que chamam ferramenta não mostram texto. A resposta final chega de uma vez, ao fim do passo |
| Ajuste por clique, sem modelo | `lib/queries/adjust.ts`, `app/api/query/route.ts`, `components/tools/query_data.tsx` | Ano anterior ou seguinte, todo o período, agrupar por ward, mês ou ano, sem agrupamento, tirar um filtro, normalizar por km², inverter o modo do cruzamento; mesmas validações e cache de `query_data`; "Voltar ao original" |
| Normalização em `query_data` | `lib/queries/spec.ts` | Por km², km de via ou ponto de endereço, com agrupamento por ward ou célula |
| Mapa na escolha por regras | `lib/presentation.ts`, `components/tools/ResultView.tsx`, `app/api/wards/route.ts` | Células H3 direto; wards (8 ou mais) pintados pelas suas células, servidas por `/api/wards` com cache de um dia |
| Sugestões depois das ferramentas prontas | `lib/chat/suggest.ts` (`specFromTool`) | Ranking, série, mapa e indicador viram uma ficha equivalente: a sugestão não repete o recorte mostrado |

Pendente: sessão anônima com cookie e Turnstile (decisão da seção 8). O ajuste por clique não entra no contexto da conversa: a pergunta seguinte parte do resultado original.

Decisão sobre cotas persistentes (2026-12-12): por ora fica a cota por instância, sem serviço novo. O Upstash Redis no plano gratuito está registrado como upgrade futuro no Roadmap (v1.1): cota diária por sessão e por IP compartilhada entre as instâncias, com uma ADR antes de entrar, por ser um serviço externo novo. A troca fica restrita a `overDailyQuota` em `lib/chat/budget.ts`.
