# Parte 2 — Plano técnico de ação de melhorias

**Data:** 13/12/2026
**Base:** achados `D-xx` de [diagnostico.md](diagnostico.md). Documento-mãe: [analise_e_plano_melhorias.md](analise_e_plano_melhorias.md).

## Critérios de priorização

| Prioridade | Horizonte (part-time, 6 a 10 h/semana) | Entra aqui o que |
| :--- | :--- | :--- |
| **P0** | Semanas 1 a 3 | Afeta a **exatidão** do que o usuário lê, a **coerência dos dados servidos** ou protege o código contra regressão; esforço pequeno a médio |
| **P1** | Semanas 4 a 9 | Reduz **custo e latência** de forma estrutural ou destrava uma **persona** inteira |
| **P2** | Semana 10 em diante | Amplia o produto (descobertas, território, escala espacial) ou exige decisão de produto/ADR |

Restrições respeitadas em todas as iniciativas: custo zero de infraestrutura (ADR-001), banco travado como fonte dos limites (regra 1), nenhum estudo sem triagem e prévia (regra 2), nenhuma linguagem causal (regra 3), um componente por ferramenta (regra 4), datasets por manifesto e eixos comuns (regra 5), textos pelo dicionário de idiomas (pt, en, fr).

Esforço: **P** (até 1 dia), **M** (2 a 4 dias), **G** (1 a 2 semanas).

---

## P0 — Exatidão, coerência e proteção

### P0-01. Revisão crítica determinística (`lib/analyst/review.ts`)

- **Achados:** D-30, D-35. **Esforço:** G. **Depende de:** P0-02 (estatísticas corrigidas alimentam a revisão).
- **O que fazer:** implementar a Fase 6 do Roadmap como uma função pura `reviewStudy(plan, result, sessionTests) -> { level, checks[], downgrades[], blocked }`, chamada por `runStudy` depois da execução completa e antes de devolver o resultado.
- **Por que importa:** hoje todo estudo sai "Descritivo provisório", então o produto nunca separa um resultado sólido de ruído. É o diferencial central do PRD e o que um avaliador técnico vai procurar.
- **Como implementar:**
  1. Checklist da seção 8.5 do PRD como regras, cada uma com `status` (`ok`, `aviso`, `falha`) e efeito no nível:

     | Verificação | Regra | Efeito |
     | :--- | :--- | :--- |
     | Amostra mínima | eventos por grupo comparado >= 30 (`MIN_SAMPLE` já existe em `triage.ts`) | abaixo: Descritivo |
     | Contra o acaso | valor-p da permutação presente e faixa do acaso calculada | ausente: bloqueia "associação" |
     | Comparações múltiplas | Benjamini-Hochberg sobre as defasagens testadas, sobre anomalias e sobre os testes da sessão | reclassifica |
     | Normalização | método compara unidades entre si e `normalize = none` | refaz ou rebaixa |
     | Sazonalidade | série mensal sem remoção de efeito de período | aviso; rebaixa para fraca |
     | Período comum | período fora da interseção das coberturas (ver P0-02) | falha |
     | Escala espacial | efeito some em res. 8 ou no k-ring (ver P0-02) | rebaixa para fraca |
     | Simpson | sinal do efeito inverte dentro dos 4 distritos municipais | mostra por grupo; rebaixa |
     | Cobertura | coluna usada com preenchimento < 50% | ressalva obrigatória |

  2. Níveis: **Associação consistente** só se passar contra o acaso, correção múltipla, normalização (quando aplicável) e escala; **Associação fraca** se passar contra o acaso com algum aviso; **Descritivo** no resto.
  3. Contador de testes da sessão (D-35): o resumo assinado (`lib/chat/context.ts`) ganha `tests: number`, somado a cada execução completa; a correção da sessão usa esse total. Sem servidor de estado: o contador viaja assinado, como o resto do contexto.
  4. Revisor por LLM (segunda chamada) fica opcional e **depois** das regras: recebe plano, números e checklist, só pode rebaixar, nunca subir o nível.
  5. Componente: o cartão de resultado mostra o checklist colapsado com o motivo do nível em uma frase.
- **Critério de sucesso:** testes com dados sintéticos (já existentes para os métodos) passam a cobrir o nível: efeito plantado sai "Associação consistente" em >= 95% de 100 sementes; ruído puro sai "Descritivo" ou "fraca" em >= 95%; nenhuma execução completa devolve resultado sem `level` calculado pela revisão.

### P0-02. Correções estatísticas nos métodos de estudo

- **Achados:** D-31, D-32, D-33, seção 1.3 (defasagem de atualização, escala espacial). **Esforço:** M.
- **O que fazer:** cinco correções pontuais em `lib/analyst/stats.ts`, `lib/analyst/study.ts` e `lib/analyst/plan.ts`.
- **Por que importa:** são exatamente os pontos onde um método correto no papel produz valor-p otimista ou séries com zeros falsos. Sem isso, P0-01 classificaria ruído como associação.
- **Como implementar:**
  1. **Período comum:** em `buildPlan`, recortar `period` à interseção `[max(tMin), min(tMax)]` das fontes e excluir o período corrente incompleto; registrar a correção em `corrections`. Hoje basta cada fonte ter algum dado no período (`plan.ts:232-236`).
  2. **Defasagem com estatística máxima:** em `leadLag`, para cada permutação calcular o `max_k r(k)` e usar a distribuição desse máximo para julgar o melhor lag (correção de família sem suposição de independência entre lags).
  3. **Correlação com permutação restrita:** embaralhar dentro de blocos espaciais (os 4 distritos municipais para ward; célula-mãe H3 res. 7 para res. 9) e reportar o I de Moran dos resíduos dos postos. Incluir unidades com zero nas duas fontes quando a unidade existe no normalizador (remove o condicionamento de `study.ts:259`).
  4. **Anomalias com valor-p:** trocar o limiar fixo de 3 desvios por valor-p de Poisson (ou binomial negativa, com dispersão estimada no histórico de 12 meses) e Benjamini-Hochberg com FDR de 10% sobre todas as combinações testadas.
  5. **Sensibilidade de escala na coocorrência:** rodar a mesma coocorrência em res. 9 com vizinhança k-ring 1 e em res. 8 (pais H3 calculados no SQL com `h3_cell_to_parent` na ingestão, P2-03, ou via h3-js no servidor sobre o resultado agregado). Mostrar as três razões lado a lado.
- **Critério de sucesso:** em dados sintéticos com autocorrelação espacial e sem efeito, a taxa de valor-p < 0,05 da correlação cai para 3% a 7% (hoje fica acima disso pela permutação livre); melhor lag sobre ruído passa a ser significativo em <= 5% das sementes; nenhuma série de estudo contém período posterior ao `tMax` de alguma fonte.

### P0-03. Frescor e versão dos dados de ponta a ponta

- **Achados:** D-01, D-02, D-27. **Esforço:** M.
- **O que fazer:** (a) o servidor passa a reler o ponteiro `db/current.json` com prazo; (b) toda chave de cache e toda saída de ferramenta carregam a versão dos dados; (c) a interface mostra a data dos dados.
- **Por que importa:** hoje uma instância pode servir a base antiga por tempo indeterminado e o cache de consultas pode misturar composições do banco. Para dados abertos atualizados até 3 vezes por dia, "de quando é este número" é parte da resposta.
- **Como implementar:**
  1. `resolveDbSource()` guarda o instante da resolução; depois de 15 minutos, a próxima requisição relê o ponteiro (uma leitura pequena do Blob). Se mudou, baixa a nova versão em segundo plano e troca a instância como `loadStudySources` já faz (troca atômica, fechamento da anterior depois de 60 s).
  2. `cacheKey()` em `lib/db/cache.ts` recebe `dataVersion` (nome do arquivo do banco + chave da composição Study). Corrigir o comentário que diz que o banco só muda por deploy.
  3. `QueryDataOutput`, `RunQueryOutput` e as saídas das ferramentas prontas ganham `dataVersion` e `loadedAt` (de `catalog_datasets.loaded_at`); `NotebookEntry` ganha `dataVersion`, `loadedAt` e a ficha `spec` (quando houver).
  4. Cada cartão mostra "Dados de dd/mm/aaaa" no rodapé, pelo formatador do idioma.
- **Critério de sucesso:** depois de uma publicação, 100% das instâncias ativas servem a nova versão em até 20 minutos (verificável pela rota `/api/health`, que já devolve `dbPathname`); retrato do caderno exportado mostra a versão; teste unitário garante que a chave de cache muda com a versão.

### P0-04. Verificação de números e de linguagem na resposta final

- **Achados:** D-18, D-19. **Esforço:** M.
- **O que fazer:** um verificador pós-geração (`lib/chat/grounding.ts`) que roda sobre o texto final do turno, antes de liberar o último passo.
- **Por que importa:** o componente mostra o número certo, mas o texto que o acompanha é o que o leigo lê e repete. Um percentual calculado errado pelo modelo desfaz o trabalho do resto do pipeline.
- **Como implementar:**
  1. Extrair números do texto final (respeitando o formato do idioma: `1.234,5` em pt, `1,234.5` em en, `1 234,5` em fr).
  2. Montar o conjunto de valores aceitos a partir das saídas das ferramentas do turno: valores das células, totais, contagens de registros usados, e derivações simples entre pares (razão, diferença, percentual, variação percentual), com tolerância de arredondamento de 0,5 na última casa exibida. Anos e números da própria pergunta ficam liberados.
  3. Termos causais nos três idiomas (reaproveitar as listas da triagem em `lib/analyst/triage.ts`) aplicados à **saída**.
  4. A `NarrationFilter` já retém o texto até o fim do passo (`lib/chat/narration.ts`): se houver número sem lastro ou termo causal, substituir o texto por uma versão mínima gerada em código ("Resultado na tabela acima.") mais a ressalva, e registrar `evt: "grounding_violation"`.
- **Critério de sucesso:** em uma rodada de avaliação com as 46 perguntas atuais, taxa de violação registrada e menor que 2% depois de ajustar o prompt; zero textos com número sem lastro chegam ao usuário (garantido por construção); teste unitário com casos de percentual, diferença, separadores de milhar nos três idiomas.

### P0-05. Isolamento da instância de estudo por seleção de fontes

- **Achado:** D-07. **Esforço:** M.
- **O que fazer:** trocar a instância global única por instâncias indexadas pela composição de fontes, e manter as perguntas sem fontes Study na instância curada.
- **Por que importa:** evita que a seleção de um usuário altere o banco, a memória e o tempo de resposta de outro, e que o despejo de disco remova um arquivo em uso.
- **Como implementar:**
  1. `getInstance(key?)`: sem fontes Study, sempre a instância curada `READ_ONLY`. Com fontes, uma instância por chave ordenada das fontes, num LRU de no máximo 3 instâncias por função (memória: 1 GB por instância já é o limite de cada uma; reduzir `memory_limit` para 512 MB nas instâncias de estudo).
  2. Contador de referências por arquivo Study: `evict()` não remove arquivo com instância viva que o use.
  3. `runReadOnlyQuery` e as ferramentas recebem a chave da composição pelo contexto da requisição (o catálogo já é resolvido por requisição em `getCatalogFor`).
- **Critério de sucesso:** teste de banco com duas composições diferentes consultadas em paralelo devolve resultados independentes; uma pergunta sem fontes Study nunca usa a instância em memória; nenhum erro "arquivo não encontrado" nos logs durante uma semana.

### P0-06. CI de qualidade em todo push

- **Achado:** D-38. **Esforço:** P.
- **O que fazer:** workflow `ci.yml` em todo `push` e `pull_request`: `npm ci`, `npm run lint`, `tsc --noEmit`, `npm run test:unit` (sem banco) e `uv run python -m pytest -q`.
- **Por que importa:** hoje uma mudança só em `lib/analyst/` vai para produção (push em `main` publica) sem nenhum teste rodar no CI.
- **Como implementar:** workflow separado do `phase1-poc.yml`, sem filtro de caminhos, com cache de npm e uv. O `test:db` continua no workflow que gera o banco; acrescentar `lib/**` e `app/api/**` aos caminhos dele.
- **Critério de sucesso:** todo commit em `main` tem verificação verde ou vermelha; tempo do workflow < 4 minutos.

### P0-07. Mapa coroplético só com medida normalizada

- **Achado:** D-20. **Esforço:** P.
- **O que fazer:** `choosePresentation` só escolhe "mapa" para ward quando a medida é uma taxa (normalizada) ou quando a coluna tem papel `celula` (H3 res. 9 tem área quase constante); com contagem bruta por ward, escolhe barras e mostra o botão "normalizar por km²/km de via".
- **Por que importa:** mapa de contagem bruta por ward é o erro de leitura mais comum em dados urbanos (wards maiores "têm mais de tudo"), e o PRD proíbe explicitamente.
- **Como implementar:** `ResultColumn` ganha `normalized?: boolean`, preenchido por `query_data` quando `normalize` está presente; teste unitário em `tests/query.test.ts`.
- **Critério de sucesso:** nenhum resultado de contagem bruta por ward é desenhado como coroplético; teste cobre os dois casos.

---

## P1 — Custo, latência e personas

### P1-01. Pergunta direta em duas chamadas

- **Achados:** D-10, parte de D-15. **Esforço:** G.
- **O que fazer:** (a) pré-triagem só por regras quando a pergunta não tem nenhum sinal de estudo (termos causais, de previsão, de associação, duas fontes) e usa uma fonte das selecionadas; (b) nos demais casos, a triagem e a especificação da consulta saem numa **única** saída estruturada.
- **Por que importa:** a triagem obrigatória subiu a mediana da pergunta direta de 11,6 s para cerca de 18 s. Duas chamadas (especificação + texto) recolocam a meta de p50 < 10 s ao alcance e cortam cerca de metade do custo.
- **Como implementar:**
  1. `lib/analyst/pretriage.ts`: regras sobre a pergunta e o catálogo do estudo; se passar, o servidor registra uma triagem sintética "direto" (com o mesmo componente `triage_verdict`, marcada "por regras") e libera as ferramentas de consulta.
  2. Ferramenta `triage_and_query` (ou extensão do `triage_verdict` com um campo `query` opcional no formato de `QuerySpec`): se o veredito por regras for "direto", o servidor executa a consulta descrita sem nova chamada ao modelo.
  3. O texto final pode ser montado em código para KPIs simples (um número e a comparação) e ficar com o modelo só quando houver mais de um destaque.
  4. Medir com `chat_turn` (passos e custo) antes e depois.
- **Critério de sucesso:** nas 12 perguntas diretas do eval, mediana de chamadas ao modelo <= 2 e mediana de tempo < 10 s; vereditos das 34 perguntas de triagem continuam >= 90% corretos.

### P1-02. Roteamento de modelos por tarefa

- **Achado:** D-15, D-22. **Esforço:** M.
- **O que fazer:** três perfis de modelo configuráveis por variável de ambiente, mantendo a ordem 001 a 004 dentro de cada perfil (regra do projeto):

  | Perfil | Tarefas | Característica |
  | :--- | :--- | :--- |
  | `rapido` | escopo nos casos duvidosos, assistente de filtro, redação final curta | modelo pequeno, `maxOutputTokens` 300 a 600 |
  | `raciocinio` | triagem, plano | modelo com melhor resultado no eval de triagem |
  | `reserva` | qualquer tarefa quando os outros falham | fallback atual |

- **Por que importa:** hoje a classificação de escopo usa a cadeia do modelo principal (`app/api/chat/route.ts:196-211`) e o texto final usa o mesmo modelo da triagem. A maior parte das chamadas não precisa de raciocínio.
- **Como implementar:** `getModel(role, preferred)` em `lib/llm.ts` com listas `OPENROUTER_LLM_MODEL_<PERFIL>_001..004`; se a lista de um perfil não existir, cai na lista atual (compatível). No `prepareStep`, escolher o modelo pelo tipo de passo (o AI SDK aceita `model` por passo). O seletor de modelo da interface só aparece no modo Analista (P1-08). O `eval` passa a reportar acerto por perfil.
- **Critério de sucesso:** custo médio por pergunta cai >= 30% na mesma amostra de perguntas; acerto de triagem não cai.

### P1-03. Orçamento de contexto por chamada

- **Achado:** D-12, seção 2.1. **Esforço:** M.
- **O que fazer:** reduzir o que vai ao modelo em cada chamada sem perder informação necessária.
- **Por que importa:** o custo é proporcional ao contexto reenviado em cada passo; o dicionário completo e as tabelas do núcleo vão em toda chamada depois de `describe_catalog`.
- **Como implementar:**
  1. `toModelOutput` em `describe_catalog`: no modo "resumo", só nome, título, período, métricas e dimensões com até 8 valores; `coreTables` só quando `detail = "nucleo"` (novo valor) ou quando o modelo vai usar `run_query`.
  2. No modo "colunas", dicionário compacto em linhas (`coluna | tipo | preenchimento | armadilha`) e só das colunas que a ficha da triagem citou, quando houver ficha no contexto.
  3. Prefixo estável para cache de prompt: mover `{{today}}`, instruções de fontes, recorte e idioma para uma mensagem de sistema final ou para a mensagem do usuário; manter as ferramentas com enums do catálogo curado completo e validar a restrição às fontes do estudo no `execute` (o erro devolve os nomes válidos, padrão que o projeto já usa).
  4. Ferramentas por etapa: depois do veredito "direto", o modelo vê só as ferramentas de consulta (já ocorre em parte em `routing.ts`).
- **Critério de sucesso:** tokens de entrada por chamada caem >= 40% na medição de `chat_turn`; `cachedInputTokens` > 0 nas chamadas a modelos que suportam cache; sem queda no eval.

### P1-04. Painel de validação do cruzamento

- **Achados:** D-26, seção 1.3 (chaves, qualidade desigual). **Esforço:** M.
- **O que fazer:** todo resultado de `query_data` com `cross` e todo plano de estudo com duas fontes trazem um bloco "Saúde do cruzamento".
- **Por que importa:** é a validação que o data analyst precisa para confiar no join e o que diferencia a plataforma de um chat que só devolve um número.
- **Como implementar:**
  1. `lib/queries/spec.ts` gera, na mesma consulta (CTE adicional, sem chamada extra), por lado: registros no recorte, registros localizados, registros com par, sem par por motivo (sem localização, localizado por interseção, fora do período da outra fonte).
  2. Cardinalidade: máximo e mediana de pares por registro (detecta explosão 1:N, por exemplo vários cortes no mesmo endereço).
  3. Para wards, concordância entre o ward do eixo comum e o ward declarado pela fonte quando existir (`city_ward`, `ward_no`).
  4. Componente: barra empilhada por lado (com par, sem par por motivo), uma linha de texto ("62% dos alvarás do período têm corte no mesmo endereço; 9% não têm endereço") e a tabela no modo Analista.
  5. Comparação localizados x não localizados nas dimensões disponíveis (teste qui-quadrado descritivo, sem linguagem causal) como aviso quando a diferença for grande.
- **Critério de sucesso:** 100% dos cruzamentos mostram as taxas; testes de banco conferem que com par + sem par = total em cada lado; o eval de perguntas de cruzamento registra as taxas no resultado.

### P1-05. Semântica temporal explícita no manifesto e sinais de atividade

- **Achados:** D-05, D-06, seção 1.3 (granularidade e defasagem). **Esforço:** M.
- **O que fazer:** ampliar `catalog/schema.json` e o gerador do núcleo.
- **Por que importa:** "evento", "intervalo", "previsão" e "retrato" pedem análises diferentes; hoje a diferença só aparece por acidente (sobreposição temporal pequena).
- **Como implementar:**
  1. Campos novos no manifesto: `time.kind: event | interval | forecast | snapshot`, `time.planned: true|false`, `normalize_by: area_km2 | road_km | address_points` e `publication_lag_days` (atraso típico entre ocorrência e publicação).
  2. Para `interval`, uma métrica nova em `signals`, gerada no núcleo: `ativos` (registros ativos em cada mês do intervalo, com teto de 36 meses por registro), além da contagem no início.
  3. Fontes Study sem data (`snapshot`) ficam fora de séries, defasagem e anomalias; entram só em descrição e correlação espacial. A triagem ganha a regra correspondente.
  4. `plan.ts` usa `normalize_by` do manifesto no lugar do nome fixo (`plan.ts:248`).
  5. A interface marca o mês corrente como parcial nas séries (regra que o PRD já pede na seção 8.6) e mostra, no recorte, o último mês com dados de cada fonte selecionada.
- **Critério de sucesso:** validação do esquema exige `time.kind` nas 5 curadas; teste de dados confere que `ativos` >= contagem de início em todo mês; nenhum estudo temporal aceita fonte `snapshot`.

### P1-06. Matriz de compatibilidade entre fontes, gerada na ingestão

- **Achados:** D-16, D-13. **Esforço:** M.
- **O que fazer:** tabela `catalog_pairs` (curadas) e cálculo equivalente sob demanda para fontes Study: para cada par, meses de sobreposição, células H3 com as duas fontes, wards com as duas, grão comum mais fino possível, eixos de cruzamento possíveis e métodos recomendados.
- **Por que importa:** a triagem e a sugestão de fontes hoje estimam compatibilidade só por `tMin`/`tMax`; a sobreposição espacial real (quantas células têm as duas fontes) é o que decide se uma coocorrência tem base. Continua respeitando a regra 5: a matriz é **gerada** a partir dos eixos comuns, não escrita par a par.
- **Como implementar:** uma consulta agregada sobre `signals` no build (5 fontes curadas = 10 pares, segundos); para Study, a mesma consulta na instância do estudo ao carregar as fontes, com cache. A triagem passa a usar `cells_both` como estimativa de amostra; a ficha da fonte no catálogo mostra "cruza bem com".
- **Critério de sucesso:** a triagem usa a matriz para o critério "tamanho de amostra"; nenhuma prévia de coocorrência é oferecida para par com menos de 30 células em comum sem aviso explícito.

### P1-07. Conversa e ficha da pesquisa persistentes e visíveis

- **Achados:** D-14, D-23, D-36. **Esforço:** M.
- **O que fazer:** (a) guardar a conversa no navegador junto com os resumos assinados; (b) mostrar a ficha da pesquisa como um painel editável; (c) incluir os ajustes por clique no contexto; (d) indicar a etapa.
- **Por que importa:** o leigo perde tudo ao recarregar; o analista não vê nem edita o que o sistema entendeu; o ajuste por clique é esquecido na pergunta seguinte.
- **Como implementar:**
  1. `localStorage` com as mensagens já aparadas por `trimHistory` (os resumos assinados vencem em 24 h, então a privacidade fica no navegador do usuário; sem armazenamento no servidor, compatível com LGPD/PIPEDA por minimização).
  2. `/api/query` devolve um resumo assinado do ajuste (mesmo formato de `TurnSummary`, `tool: "ajuste"`); o cliente o anexa como mensagem do assistente.
  3. Faixa de etapa acima da caixa de pergunta: Descobrir, Conferir qualidade, Cruzar, Testar hipótese, Sintetizar. Etapa decidida por regras sobre o resumo (ferramentas usadas, veredito), não pelo modelo.
  4. O cartão "Entendi assim" ganha botões de troca (período, filtro, fonte) que editam a ficha e chamam `/api/query`, sem modelo.
- **Critério de sucesso:** recarregar a página preserva conversa, caderno e contexto; uma pergunta depois de um ajuste por clique parte do resultado ajustado (teste ponta a ponta no `eval-chat`); etapa visível em todos os turnos.

### P1-08. Modos por persona com revelação progressiva

- **Achados:** D-21, D-22, D-24, D-25. **Esforço:** M.
- **O que fazer:** alternância "Simples / Analista / Cientista" (guardada no navegador e na URL), que muda o que aparece aberto, não o que é calculado.

  | Elemento | Simples | Analista | Cientista |
  | :--- | :--- | :--- | :--- |
  | Texto da resposta | 1 a 3 frases, sem jargão; "o que isto não diz" primeiro | Igual | Igual |
  | Glossário (H3, ward, km de via, níveis) | Dica ao passar o mouse e no toque | Dica | Dica |
  | Seletor de modelo | Oculto | Visível | Visível |
  | SQL e tratamentos | Fechados | Abertos | Abertos |
  | Saúde do cruzamento (P1-04) | Uma frase | Bloco completo | Bloco completo + teste localizados x não localizados |
  | Estatísticas do estudo | Nível e frase do motivo | + valor-p, faixa do acaso | + permutações, semente, checklist da revisão, sensibilidade de escala |
  | Exportação | Relatório HTML | + CSV, ficha JSON | + pacote de reprodução (P1-12) |

- **Por que importa:** as três personas têm necessidades opostas na mesma tela; o produto hoje mostra a mesma densidade a todos.
- **Como implementar:** contexto React de persona; componentes já separam conteúdo em blocos colapsáveis (`ToolCard`, `Caveats`). Glossário como dicionário em `lib/i18n` (pt, en, fr). Revisar tamanhos mínimos de texto (14 px no corpo, 12 px em rótulos) e contraste no tema escuro.
- **Critério de sucesso:** teste de uso com 5 pessoas por persona (pode ser informal): leigo explica o resultado de uma pergunta de exemplo com as próprias palavras em >= 4 de 5; auditoria automática de acessibilidade (axe) sem violações de nível AA nas páginas principais.

### P1-09. Avaliação de exatidão e de variância

- **Achado:** D-37. **Esforço:** M.
- **O que fazer:** conjunto `eval/golden.yml` com perguntas e **respostas numéricas** calculadas por SQL sobre uma versão fixa do banco; repetição de cada pergunta 3 vezes; custo e latência por pergunta no relatório.
- **Por que importa:** o eval atual garante a escolha certa de veredito e ferramenta, não o número certo. Com fallback entre modelos gratuitos, um acerto em uma execução não garante o próximo.
- **Como implementar:**
  1. 30 perguntas (10 KPI, 10 ranking/série, 10 cruzamento), cada uma com SQL de gabarito em `eval/golden/*.sql`; o script roda o gabarito no banco local e compara com o valor devolvido pela ferramenta (tolerância exata para contagens, 0,5% para médias).
  2. Métrica `pass^3` (acerto nas 3 repetições) por pergunta; relatório com mediana e p90 de chamadas, tokens, custo e tempo.
  3. Conjunto fora do escopo e adversarial (20 + 20, proposto na fase B do estudo de jornada).
  4. Workflow manual (`workflow_dispatch`) com orçamento fixo; resultado commitado em `eval/results/`.
- **Critério de sucesso:** >= 95% de exatidão numérica com `pass^3` >= 90%; cada mudança de prompt ou modelo acompanhada de uma rodada registrada.

### P1-10. Observabilidade de custo e de qualidade sem serviço pago

- **Achado:** D-39. **Esforço:** P a M.
- **O que fazer:** eventos estruturados com esquema fixo e um resumo diário.
- **Por que importa:** sem agregação não dá para saber qual etapa mais falha, quanto custa cada tipo de pergunta, nem se uma mudança melhorou algo.
- **Como implementar:**
  1. Esquema único de evento (`evt`, `stage`, `verdict`, `steps`, `tokens_in`, `tokens_out`, `cached`, `cost_usd`, `model`, `fallback_used`, `grounding_violation`, `latency_ms`, `lang`), sem texto da pergunta (minimização de dados).
  2. Botões "útil / não útil" no fim de cada resposta, gravados como evento (sem texto livre).
  3. Rotina diária no GitHub Actions que lê os logs pela CLI ou API da Vercel e grava um resumo agregado (JSON pequeno) no repositório ou no Blob; página interna simples que lê esse JSON. Alternativa: telemetria do AI SDK (OpenTelemetry) quando houver destino gratuito.
- **Critério de sucesso:** relatório diário com custo por etapa, taxa de fallback, taxa de "não útil" por veredito e distribuição de latência; alerta (issue automática) quando o gasto diário passar de 80% de `DAILY_BUDGET_USD`.

### P1-11. Síntese do estudo

- **Achado:** seção 4 (fase de síntese). **Esforço:** M. **Depende de:** P0-04.
- **O que fazer:** botão "Fechar o estudo" no caderno que monta uma síntese: pergunta, fontes e versões, recortes, achados com nível de confiança, limitações consolidadas, número de testes feitos na sessão e próximos passos sugeridos.
- **Por que importa:** é a etapa que transforma uma sequência de respostas em um estudo; hoje o relatório empilha retratos sem conclusão.
- **Como implementar:** esqueleto montado em código a partir de `NotebookEntry` (que passa a ter versão e ficha, P0-03); uma única chamada ao perfil `rapido` para redigir parágrafos curtos, com verificação de números (P0-04) restrita aos valores do caderno; entra no relatório HTML existente (`lib/study/relatorio.ts`).
- **Critério de sucesso:** síntese gerada sem número fora do caderno; limitações listadas incluem toda ressalva marcada como obrigatória nos retratos.

### P1-12. Pacote de reprodução

- **Achados:** D-28, D-34. **Esforço:** M.
- **O que fazer:** exportar, por retrato ou por estudo, um pacote com `spec.json` (ficha da consulta ou do plano), `query.sql` com parâmetros, `data.csv` (ou Parquet), `README.md` com a versão dos dados e um trecho de código que reproduz o resultado a partir dos arquivos públicos do lakehouse (DuckDB em Python ou CLI lendo `hf://`).
- **Por que importa:** atende o data scientist sem abrir o banco travado: ele reproduz fora, com os dados públicos, o mesmo cálculo.
- **Como implementar:** o SQL gerado por `query_data` e pelos estudos já existe; gerar a variante que lê do parquet público (trocar nomes de tabela pelas URLs `hf://` declaradas em `source` nos manifestos e pelos arquivos `study/<nome>.parquet`). Para os estudos, incluir a semente e o número de permutações. Montagem do pacote no navegador (sem servidor).
- **Critério de sucesso:** para 10 retratos do eval, o trecho exportado, executado num DuckDB limpo, reproduz os números (teste no CI com rede, em workflow manual).

---

## P2 — Ampliação do produto

### P2-01. Feed de descobertas

- **Achado:** D-04. **Esforço:** G. **Depende de:** P0-01, P0-02, P1-06.
- **O que fazer:** job na ingestão que roda coocorrência, defasagem e anomalias nos pares da matriz de compatibilidade (P1-06), aplica a revisão crítica com Benjamini-Hochberg sobre todos os testes da rodada e grava até 10 descobertas em `findings`; página sem LLM com os cartões e o botão "aprofundar no chat".
- **Por que importa:** é um dos três pilares do PRD e a melhor vitrine para portfólio; também é a porta de entrada mais simples para o leigo (ler um achado pronto em vez de formular uma pergunta).
- **Como implementar:** os métodos já são funções puras em TypeScript; rodá-los no CI com Node (como `test:db`) sobre o banco recém-gerado e gravar `findings` num JSON publicado junto com o banco (sem escrita no banco em produção). Descobertas que deixam de se sustentar ficam marcadas "não confirmada".
- **Critério de sucesso:** cada rodada registra quantos testes foram feitos e quantos passaram (inclusive zero); nenhuma descoberta publicada sem nível "Associação consistente" ou anomalia com FDR <= 10%.

### P2-02. Ficha do território

- **Esforço:** M. **Depende de:** P1-05.
- **O que fazer:** página por ward, célula H3 ou endereço, sem LLM, com os sinais de todas as fontes do catálogo curado numa linha do tempo e num mapa, mais o botão "estudar este lugar" que abre o chat com recorte e fontes.
- **Por que importa:** é a forma mais natural de um cidadão entrar no produto ("o que acontece na minha rua?") e reaproveita `signals` e `/api/drilldown`.
- **Critério de sucesso:** resposta < 500 ms (meta do PRD) para ward e célula; endereço resolvido por `address_points`.

### P2-03. Escala espacial múltipla e eixo de trecho de via

- **Achados:** seção 1.3 (granularidade espacial). **Esforço:** G.
- **O que fazer:** (a) colunas `h3_8` e `h3_7` em `events` e níveis correspondentes em `signals` (só totais); (b) eixo `centreline_id` nos sinais para as fontes que o têm (alvarás e cortes por endereço) e ligação do recapeamento a trechos por sobreposição de amostras de linha (o núcleo já amostra linhas a cada 25 m).
- **Por que importa:** viabiliza a sensibilidade de escala na revisão crítica e o estudo Dig-Once no grão correto (trecho de via), que hoje é aproximado pela célula.
- **Critério de sucesso:** `signals` cresce menos de 30% em tamanho; cold start continua <= 5 s (ADR-001); coocorrência por trecho disponível no plano.

### P2-04. Qualidade das fontes Study no app

- **Achados:** D-03, seção 1.3 (qualidade desigual). **Esforço:** M.
- **O que fazer:** testes de conteúdo na carga de cada fonte Study (datas plausíveis, ward entre 01 e 25, coordenadas no envelope, proporção de nulos nas colunas de eixo); dicionário das colunas a partir de `public/dicionario.json` como nota não revisada; métricas além de `registros` declaradas no manifesto do lakehouse.
- **Por que importa:** 127 fontes entram sem nenhum teste no app; uma data padrão (1970) contamina séries silenciosamente.
- **Critério de sucesso:** fonte que falha num teste entra com ressalva obrigatória e fica fora de métodos temporais; nenhuma série com período anterior a 1990 sem aviso.

### P2-05. Sessão anônima, cotas compartilhadas e prova de humano

- **Achado:** D-08. **Esforço:** M. **Requer:** ADR (serviço externo novo).
- **O que fazer:** o que o Roadmap já registra para a v1.1: cookie de sessão assinado, desafio invisível uma vez por sessão (Cloudflare Turnstile, gratuito) e cota diária por sessão e por IP em armazenamento compartilhado de camada gratuita (Upstash Redis), restrito a `overDailyQuota` em `lib/chat/budget.ts`.
- **Por que importa:** só vira prioridade quando houver tráfego público real; até lá, o teto da chave na OpenRouter e o orçamento diário seguram o custo.
- **Critério de sucesso:** corpo forjado sem sessão recebe 401; cota sobrevive à troca de instância.

### P2-06. Descoberta de fontes por conceito

- **Achado:** D-13. **Esforço:** M.
- **O que fazer:** busca no catálogo (557 datasets) e na sugestão de fontes por conceitos e sinônimos, não só por palavra-chave: índice BM25 gerado na rotina diária do catálogo, com expansão por `concepts.yml` e por um pequeno tesauro trilíngue; quando a triagem disser "inviável por falta de fonte", o chat mostra as 3 fontes mais próximas e o botão "pedir inclusão".
- **Por que importa:** com 127 fontes cruzáveis, a descoberta é o primeiro beco sem saída do leigo.
- **Como implementar:** índice estático em `public/` (como `catalogo.json`), consultado no navegador; sem embeddings pagos. Se um dia houver embeddings, gerá-los no CI com modelo local aberto e publicar os vetores como arquivo estático.
- **Critério de sucesso:** em 30 perguntas de descoberta sem termos do domínio, a fonte esperada aparece entre as 3 primeiras em >= 80%.

### P2-07. Métodos estatísticos de segunda geração

- **Esforço:** G. **Depende de:** P0-01, P0-02.
- **O que fazer:** modelos de contagem com exposição (Poisson ou binomial negativa com `offset` de km de via ou pontos de endereço) para comparar taxas entre unidades; LISA/Getis-Ord para pontos quentes com correção de FDR; decomposição sazonal (STL) para anomalias; `forecast` e `explain_change` da v1.1.
- **Por que importa:** dá ao data scientist intervalos e efeitos ajustados, não só correlação de postos.
- **Critério de sucesso:** métodos testados com efeito plantado e ruído (mesmo padrão dos atuais); níveis atribuídos pela revisão crítica.

---

## Sequência sugerida

| Semana | Iniciativas | Entregável verificável |
| :--- | :--- | :--- |
| 1 | P0-06, P0-07, P0-03 (itens 2 a 4) | CI em todo push; mapa só normalizado; versão dos dados nos cartões e no caderno |
| 2 | P0-02, P0-03 (item 1), P0-05 | Estatísticas corrigidas com testes; troca de versão sem deploy; instâncias isoladas |
| 3 | P0-01, P0-04 | Revisão crítica com níveis reais; verificação de números e de linguagem |
| 4 a 5 | P1-03, P1-02, P1-01 | Custo e latência medidos antes e depois |
| 6 a 7 | P1-04, P1-05, P1-06 | Saúde do cruzamento; semântica temporal; matriz de compatibilidade |
| 8 a 9 | P1-07, P1-08, P1-09, P1-10 | Personas, conversa persistente, eval de exatidão, relatório diário |
| 10 em diante | P1-11, P1-12, P2-01 a P2-07 | Síntese, pacote de reprodução, feed de descobertas, território |

## Painel de métricas do plano

| Métrica | Hoje (medido ou estimado) | Meta | Fonte da medição |
| :--- | :--- | :--- | :--- |
| Chamadas ao modelo por pergunta direta | 4 | <= 2 | `chat_turn.steps` |
| Tempo da pergunta direta (p50) | cerca de 18 s | < 10 s | `eval-chat` |
| Custo médio por pergunta | US$ 0 a 0,0019 | -30% a -50% | `chat_turn.costUsd` |
| Tokens de entrada por chamada | cerca de 15 mil (estimado) | -40% | `chat_turn.inputTokens / steps` |
| Exatidão numérica (`pass^3`) | não medida | >= 90% | `eval/golden.yml` |
| Acerto de triagem | 32/32 numa rodada | >= 90% em 3 rodadas | `npm run eval` |
| Textos com número sem lastro entregues | não medido | 0 | `grounding_violation` |
| Estudos com nível atribuído pela revisão | 0% | 100% | resultado de `/api/study` |
| Cruzamentos com taxa de casamento exibida | 0% | 100% | saída de `query_data` |
| Atraso entre publicação e serviço da nova base | indeterminado | <= 20 min | `/api/health` |
| Commits em `main` com CI | parcial | 100% | GitHub Actions |
