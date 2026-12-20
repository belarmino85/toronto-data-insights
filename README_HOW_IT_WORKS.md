**Português** | [English](README_HOW_IT_WORKS.en.md) | [Français](README_HOW_IT_WORKS.fr.md)

# Como funciona

Este documento descreve o Toronto Data Insights de ponta a ponta: a origem dos dados, a ingestão, o modelo de dados, o banco analítico, o agente de IA, o módulo Analista, a estatística, a interface, a segurança, a operação e a estratégia de testes. Cada seção indica os arquivos onde a lógica mora.

Sumário

1. [Princípios de desenho](#1-princípios-de-desenho)
2. [Visão de componentes](#2-visão-de-componentes)
3. [Pipeline de dados](#3-pipeline-de-dados)
4. [Modelo de dados: eixos comuns](#4-modelo-de-dados-eixos-comuns)
5. [Banco analítico em produção](#5-banco-analítico-em-produção)
6. [Agente de IA](#6-agente-de-ia)
7. [Módulo Analista](#7-módulo-analista)
8. [Métodos estatísticos e revisão crítica](#8-métodos-estatísticos-e-revisão-crítica)
9. [Interface](#9-interface)
10. [Seleções salvas e cruzamento por eixo](#10-seleções-salvas-e-cruzamento-por-eixo)
11. [Segurança e guardrails](#11-segurança-e-guardrails)
12. [Internacionalização](#12-internacionalização)
13. [Observabilidade e custo](#13-observabilidade-e-custo)
14. [Qualidade: testes e avaliações](#14-qualidade-testes-e-avaliações)
15. [CI/CD e operação](#15-cicd-e-operação)
16. [Mapa do repositório](#16-mapa-do-repositório)
17. [Decisões e trade-offs](#17-decisões-e-trade-offs)

---

## 1. Princípios de desenho

| Princípio | Como aparece no código |
| :--- | :--- |
| **O banco impõe os limites, não o prompt** | Sessão DuckDB somente leitura, `enable_external_access = false`, `lock_configuration = true`, tempo e linhas limitados (`lib/db/connection.ts`) |
| **Eixos comuns em vez de JOINs par a par** | Todo dataset é ligado uma vez a H3 res. 9, ward, `centreline_id` e mês; os cruzamentos usam só esses eixos (`ingestion/core.py`) |
| **Fonte nova = manifesto** | `catalog/datasets/<nome>.yml`, validado por `catalog/schema.json`; nenhum código de cruzamento novo |
| **Nada de estudo sem triagem e prévia** | Roteamento decidido no servidor a partir do resultado das ferramentas, não do texto do modelo (`lib/analyst/routing.ts`) |
| **Regras determinísticas onde há decisão** | Veredito da triagem, nível de confiança, componente de apresentação e sugestões são funções puras e testadas; o modelo propõe, o código decide |
| **Nunca linguagem causal** | Três níveis permitidos (Descritivo, Associação fraca, Associação consistente); termos causais no texto final são detectados e registrados |
| **Um componente por ferramenta** | `lib/tools/<nome>.ts` tem um par em `components/tools/<nome>.tsx`, registrado em `components/tools/registry.tsx` |
| **Custo zero de infraestrutura** | Hugging Face, GitHub Actions, Vercel Hobby e modelos gratuitos na OpenRouter, com orçamento e fallback |
| **Reprodutibilidade** | Semente fixa nos testes de permutação, versão dos dados carimbada em cada resultado, consulta SQL exportável |

---

## 2. Visão de componentes

```
                    ┌──────────────────────────────────────────────┐
                    │ Portal de dados abertos de Toronto (CKAN)    │
                    └──────────────────────┬───────────────────────┘
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │ Lakehouse no Hugging Face (Parquet)          │
                    │ silver · gold · study/<nome>.parquet         │
                    │ status.json · study/manifest.json            │
                    └───────┬──────────────────────────┬───────────┘
          repository_dispatch│ + cron                  │ HTTPS, sob demanda
                            ▼                          │
  ┌────────────────────────────────────────────┐       │
  │ GitHub Actions: Ingestão                   │       │
  │ fingerprint ─► validate ─► build_db        │       │
  │ ─► checks ─► test:db ─► hf_db.py publish   │       │
  └───────────────────────┬────────────────────┘       │
                          ▼                            │
  ┌────────────────────────────────────────────┐       │
  │ Dataset público no Hugging Face            │       │
  │ db/current.json (ponteiro)                 │       │
  │ db/toronto-<data>-<impressão>.duckdb       │       │
  └───────────────────────┬────────────────────┘       │
                          ▼ cold start + releitura     ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Vercel: Next.js 16 (funções Node)                                │
  │                                                                  │
  │  /api/chat ─► escopo ─► contexto assinado ─► agente (AI SDK)     │
  │                 └─► ferramentas (Zod) ─► DuckDB somente leitura   │
  │  /api/tabela · /api/drilldown · /api/query · /api/estudo         │
  │  /api/fontes · /api/wards · /api/pedidos · /api/health           │
  └───────────────────────┬──────────────────────────────────────────┘
                          ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │ Navegador: React 19                                              │
  │ barra de estudo │ chat (Generative UI) │ Mapa · Dados ·           │
  │ (fontes, recorte, modo)               │ Artefatos · Caderno      │
  └──────────────────────────────────────────────────────────────────┘
```

---

## 3. Pipeline de dados

### 3.1 Origem

O repositório irmão `toronto-infrastructure-lakehouse` extrai o portal CKAN e publica no Hugging Face um lakehouse em arquitetura medalhão: camada **silver** (tabelas limpas por fonte), **gold** (marts temáticos) e **study** (datasets do portal já enriquecidos com lat/lon, H3, ward e período, descritos em `study/manifest.json`). Ao publicar, ele dispara um `repository_dispatch` do tipo `lakehouse-published`.

### 3.2 Contrato de dados: o manifesto

Cada fonte curada é descrita por um YAML em `catalog/datasets/`, validado por `catalog/schema.json`:

- **Identidade e grão:** `name`, `id`, descrição do grão, textos em pt, en e fr (`i18n`).
- **Espaço:** estratégia `point`, `line`, `geo_id_lookup` (resolução por endereço ou interseção) ou `none`.
- **Tempo:** colunas de início e fim, faixa válida (`valid_range`, ex.: `today+5y`) e granularidade.
- **Dimensões e métricas:** colunas agregáveis, mapas de normalização de valores (`catalog/maps/`) e expressões de métrica (`count(*)`, `sum(...)`).
- **Privacidade:** `drop_columns` lista colunas que nunca são carregadas.
- **Cobertura:** notas sobre localização, datas inválidas na fonte e frequência de atualização.

`ingestion/validate.py --remote` confere, além do esquema, se cada coluna citada existe de fato no Parquet de origem.

### 3.3 Workflow de ingestão (`.github/workflows/ingest.yml`)

```
gatilho (dispatch | cron 14:23 UTC | manual com force)
  │
  ├─ fingerprint.py: hash de status.json do lakehouse + código da ingestão
  ├─ hf_db.py check: compara com a impressão do ponteiro publicado
  │    └─ igual ─► encerra (idempotente, sem custo)
  ├─ pytest + validate --remote
  ├─ build_db.py --require-geo
  │    ├─ ELT: lê Parquet via httpfs, aplica db/clean/*.sql
  │    ├─ core.py: events, event_cells, signals, normalizers, catálogo
  │    └─ checks.py: testes de dados (falha impede a publicação)
  ├─ npm run test:db: guardrails e ferramentas contra o banco recém-gerado
  ├─ hf_db.py publish: um commit com o arquivo versionado, o ponteiro e a
  │    remoção das versões além das três mais recentes
  └─ falha em qualquer etapa ─► abre ou comenta a issue "Ingestao falhou"
```

### 3.4 Construção do núcleo (`ingestion/core.py`)

- **Pontos:** coordenadas lidas do GeoJSON com funções JSON do DuckDB; descartadas as que caem fora do envelope de Toronto.
- **Linhas:** amostradas a cada 25 m (bem abaixo da aresta de cerca de 174 m da célula H3 res. 9); cada amostra carrega sua fração do comprimento, o que dá metros de via por célula em `event_cells`.
- **Comprimentos:** aproximação equirretangular local, com erro desprezível na escala de uma cidade.
- **Lookup de endereço e interseção:** fontes sem coordenada (ex.: cortes de vala) herdam a posição de `address_points` ou `intersection_file`, e o campo `located_by` registra o caminho.
- **Ward e trecho de via:** atribuídos espacialmente; `centreline_id` liga eventos a trechos de `toronto_centreline`.
- **Sinais:** agregados por unidade (célula, ward, cidade) e período; dimensões só nos níveis ward e cidade, para controlar o tamanho.
- **Normalizadores:** área em km², km de via (apenas classes viárias) e pontos de endereço por célula e por ward, para taxas por exposição.

### 3.5 Testes de dados (`ingestion/checks.py`)

Rodam ao fim de cada build e bloqueiam a publicação:

- **Contrato do núcleo:** colunas obrigatórias de cada tabela.
- **Privacidade e documentação:** nenhuma coluna de `drop_columns` carregada; toda coluna carregada descrita no manifesto, e nenhuma descrita que não exista.
- **Integridade:** um evento por linha de origem e `event_id` sem repetição.
- **Cobertura mínima:** espacial, H3 e temporal, por fonte, contra os mínimos declarados.
- **Domínio:** eventos dentro do envelope de Toronto; testes de coluna do manifesto (faixa de valores, taxa de conversão).
- **Coerência do núcleo:** sinais presentes em todos os níveis esperados; normalizadores com todos os wards e km de via dentro da faixa esperada.

### 3.6 Catálogo do portal

O workflow `catalogo.yml` lê diariamente os metadados dos 557 datasets do portal e gera `public/catalogo.json`, usado pela busca facetada da interface. Os 71 datasets com arquivo na camada Study aparecem como "prontos para cruzar"; os demais podem ser pedidos (`/api/pedidos`), e a fila orienta as próximas ingestões.

---

## 4. Modelo de dados: eixos comuns

| Tabela | Grão | Papel |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 por dataset | Manifesto, contagem de linhas, cobertura espacial e temporal medida |
| `catalog_concepts` | 1 por conceito | Como cruzar (ex.: "via", "concessionária"), com as colunas de cada fonte |
| `events` | 1 por registro | `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end` |
| `event_cells` | evento de linha × célula | Metros de linha em cada célula H3 |
| `signals` | unidade × período × dataset × métrica × dimensão | Base de correlação, anomalias e defasagem |
| `normalizers` | célula e ward | Área, km de via, pontos de endereço |

Por que funciona: com N fontes, cruzamentos par a par exigiriam N(N-1)/2 junções escritas e mantidas à mão. Com eixos comuns, cada fonte é ligada uma vez e qualquer par se cruza por `h3_9`, `ward`, `centreline_id` ou mês. A camada Study do lakehouse segue o mesmo contrato e entra como views sobre arquivos Parquet locais (`lib/db/study_sql.ts`).

---

## 5. Banco analítico em produção

### 5.1 Origem do arquivo (`lib/db/source.ts`, `lib/db/version.ts`)

- `DUCKDB_BASE_URL` aponta para o dataset público. No cold start a função lê `db/current.json`, baixa o `.duckdb` para o disco temporário em arquivo parcial e renomeia ao fim, o que nunca deixa um banco truncado.
- `SourceTracker` relê o ponteiro a cada 15 minutos em segundo plano. Quando a versão muda, baixa a nova sem bloquear requisições e troca; o arquivo antigo é removido depois que as consultas em curso terminam.
- O caminho no ponteiro é validado (só `db/<arquivo>`, sem subir de pasta) antes de virar URL.
- Antes de baixar uma versão nova, confere se há espaço no disco temporário (512 MB, divididos com a camada Study).

### 5.2 Conexão travada (`lib/db/connection.ts`)

- Instância DuckDB somente leitura, 2 threads, consultas com tempo máximo de 5 s e teto de 10.000 linhas (o SQL é envolvido num `LIMIT` externo de teto + 1 para detectar truncamento).
- `allowed_directories` restrito ao diretório das fontes Study; depois disso `enable_external_access = false` e `lock_configuration = true`, o que impede o próprio SQL de reabrir o acesso.
- **Leases** (`lib/db/lease.ts`): contagem de consultas em curso por instância; uma instância substituída (banco novo ou fontes trocadas) só fecha quando fica ociosa.
- **Cache de resultados** (`lib/db/cache.ts`): chave por versão dos dados, SQL normalizado, parâmetros e teto de linhas, então um resultado da base antiga nunca responde pela nova.

### 5.3 Camada Study sob demanda (ADR-002)

As fontes escolhidas pelo usuário são baixadas do lakehouse para um diretório com orçamento próprio de disco (360 MB por padrão). Quando falta espaço, saem primeiro as menos usadas (LRU). Cada fonte vira uma view sobre o Parquet local, com os mesmos eixos das fontes curadas.

---

## 6. Agente de IA

### 6.1 Fluxo de uma pergunta (`app/api/chat/route.ts`)

```
POST /api/chat
  ├─ mesma origem? tamanho do corpo? taxa por IP? cota diária?
  ├─ validação da entrada (Zod) e idioma
  ├─ filtro de escopo: regras; casos duvidosos ─► classificador curto sem ferramentas
  │    └─ fora do tema ─► resposta fixa com sugestões (sem modelo principal)
  ├─ contexto: só a pergunta nova + resumos assinados (HMAC) das respostas anteriores
  ├─ catálogo filtrado pelas fontes do estudo (até 5) + recorte (ward, período)
  ├─ seleções citadas: revalidadas contra o catálogo
  ├─ instruções: prompt versionado (prompts/v5) + idioma + perfil + seleções
  ├─ streamText com prepareStep (roteamento por passo)
  │    ├─ ferramentas tipadas: describe_catalog, triage_verdict, analysis_plan,
  │    │   query_data, rank_by, trend_over_time, kpi_summary, show_on_map,
  │    │   show_points, run_query, cross_selections, suggest_next_steps
  │    └─ cada saída vira um componente React de mesmo nome
  ├─ filtro de narração: descarta "Vou calcular..." de passos que chamam ferramenta
  ├─ ao terminar: conferência de números, termos causais, sugestões em código,
  │    resumo assinado no metadado, evento chat_turn no log
  └─ erro ─► mensagem amigável (limite de uso distinguido dos demais)
```

### 6.2 Roteamento entre passos (`lib/analyst/routing.ts`)

O próximo passo é decidido pelo resultado da última ferramenta, não pelo texto do modelo:

| Situação | Próximo passo |
| :--- | :--- |
| Primeiro passo | Só a triagem e o catálogo, com chamada obrigatória (`toolChoice: required`) |
| Veredito "estudo" | Obrigatoriamente `analysis_plan` |
| Plano montado | O modelo só escreve; nada roda antes da aprovação do usuário |
| "reformular" ou "inviável" | O modelo só escreve a explicação e as alternativas |
| "direto" | Ferramentas de consulta, sem plano |
| Limite de consultas atingido | Só ferramentas de resposta |

### 6.3 Modelos e fallback (`lib/llm.ts`, `lib/llm_groups.ts`, `lib/llm_retry.ts`)

- **Ordem dos modelos:** `OPENROUTER_LLM_MODEL_001` a `004`, opcionalmente seguidos de modelos de um provedor OpenAI-compatível. A OpenRouter recebe grupos de até 3 modelos no parâmetro `models`; gratuitos (sufixo `:free` e o roteador `openrouter/free`) e pagos nunca dividem um grupo, para que um 429 da cota gratuita não esconda o erro real do pago.
- **Perfis:** "principal" (triagem, plano, consultas) e "rápido" (classificação de escopo, redação final).
- **Falha antes do streaming:** passa ao próximo grupo (modelo que saiu do catálogo, cota, crédito insuficiente).
- **Janela de contexto:** a cada chamada, modelos de janela menor (`CONTEXT_LIMITS`, ex.: `openrouter/free` com 200K) saem do grupo se o pedido estimado não couber neles, com 10% de folga.
- **Ferramenta obrigatória:** nos passos com escolha de ferramenta obrigatória, a resposta é conferida inteira antes de seguir; sem a chamada exigida, há nova tentativa no mesmo grupo e depois nos seguintes, até 3 respostas recebidas; erros de grupo voltam em milissegundos e não gastam tentativa, então a cadeia inteira é percorrida. O evento `tool_choice_retry` fica registrado. Isso absorve modelos gratuitos que respondem em texto quando deveriam chamar a ferramenta.

### 6.4 Contexto sem confiança no cliente (`lib/chat/context.ts`, `lib/chat/history.ts`)

O navegador guarda a conversa para exibição, mas qualquer cliente pode forjar mensagens. Por isso o servidor aceita, das trocas anteriores, apenas os resumos que ele mesmo assinou com HMAC no fim de cada turno (pergunta, resposta, ficha da pesquisa, amostra de resultados), com validade de 24 h. A lista de testes estatísticos da sessão viaja do mesmo modo.

### 6.5 Conferência de números (`lib/chat/grounding.ts`)

Ao fim do turno, cada número citado no texto final é procurado entre os valores devolvidos pelas ferramentas, inclusive totais, diferenças, variações e razões simples entre eles, com a tolerância do arredondamento exibido. O que não for encontrado vira um aviso discreto na mensagem e entra no registro do turno.

---

## 7. Módulo Analista

```
pergunta
  └─ triagem ──┬─ direto ─────► consultas ─► resposta
               ├─ reformular ─► explicação + alternativas
               ├─ inviável ───► explicação + o que faltaria
               └─ estudo ─────► plano ─► prévia em amostra ─► aprovação
                                                 └─► execução ─► revisão crítica ─► apresentação
```

### 7.1 Triagem (`lib/analyst/triage.ts`)

O modelo classifica a pergunta (tipo, fontes, campos, mecanismo). As regras conferem cada critério contra o catálogo e decidem o veredito:

- **Fontes e campos:** precisam existir; colunas com preenchimento abaixo do mínimo não sustentam ranking nem cruzamento.
- **Cobertura:** a espacial e a temporal precisam alcançar o recorte pedido.
- **Perguntas causais:** sem mecanismo plausível, são reformuladas para associação.
- **Métricas:** pedidas sem base nos dados (ex.: custo por m² sem área), levam ao veredito inviável, explicando o que faltaria.

### 7.2 Plano de análise (`lib/analyst/plan.ts`)

- Revalida a proposta do modelo contra o catálogo e escolhe o método (coocorrência, defasagem, correlação, anomalias).
- Aplica a normalização obrigatória (por km de via, área ou endereços) e fixa a unidade espacial e o período.
- Estima o custo da execução e define o tamanho da amostra da prévia.
- O usuário pode editar o plano antes de aprovar.

### 7.3 Prévia, aprovação e execução (`lib/analyst/study.ts`, `lib/analyst/study_sql.ts`)

- A prévia roda o mesmo SQL numa amostra e mostra se o estudo completo tem chance de dizer algo.
- A execução completa só acontece após aprovação explícita (`/api/estudo`).
- O SQL é montado a partir de mapas fixos de identificadores validados pelo plano; valores vão sempre como parâmetros. O SQL só agrega; o teste estatístico roda em TypeScript.

### 7.4 Apresentação (`lib/analyst/presentation.ts`)

O modelo propõe um componente; as regras escolhem o componente pela forma dos dados (série temporal, ranking, mapa, KPI, tabela) e registram cada correção feita.

---

## 8. Métodos estatísticos e revisão crítica

### 8.1 Métodos (`lib/analyst/stats.ts`)

| Método | Pergunta que responde | Teste contra o acaso |
| :--- | :--- | :--- |
| `coOccurrence` | Dois tipos de evento caem na mesma unidade e janela de tempo mais que o esperado? | Permutação temporal: cada evento de B mantém sua unidade e recebe um período sorteado da distribuição geral de B, o que já incorpora o "lugar movimentado tem mais de tudo" |
| `leadLag` | Um sinal antecede o outro? Com quantos períodos? | Correlação cruzada A(t) x B(t + k) após remover efeitos de unidade e de período; acaso estimado trocando as séries de B entre unidades |
| `correlate` | Duas medidas variam juntas entre unidades? | Spearman com intervalo por bootstrap e valor-p por permutação; com blocos (célula-pai H3 res. 7), a permutação e o bootstrap respeitam a autocorrelação espacial |
| `anomalies` | Que unidades fugiram do próprio padrão? | Desvio contra a média dos 12 períodos anteriores, com piso de ruído de Poisson e o mesmo período do ano anterior como referência; alerta só com escore acima do limiar e valor-q de Benjamini-Hochberg dentro do FDR |

- Gerador pseudoaleatório com semente fixa (`rng`): o mesmo estudo dá o mesmo valor-p.
- A estatística é testada com efeitos sintéticos conhecidos (efeito plantado deve ser detectado; dados embaralhados, não).

### 8.2 Comparações múltiplas na sessão (`lib/analyst/session.ts`)

Quem testa muitas hipóteses acaba achando alguma "significativa" por acaso. Cada estudo tem o valor-p corrigido por Benjamini-Hochberg contra os testes anteriores da mesma sessão. A lista viaja assinada; o cliente pode descartá-la inteira, mas não pode apagar um teste dela.

### 8.3 Revisão crítica (`lib/analyst/review.ts`)

Regras determinísticas, sem LLM, sobre o plano revalidado e os números do resultado:

- **Normalização:** foi aplicada a normalização obrigatória?
- **Acaso:** o efeito supera o acaso com folga, após a correção de comparações múltiplas?
- **Amostra e cobertura:** a amostra é ampla e a cobertura é suficiente?
- **Escala espacial:** o resultado se mantém ao mudar a escala espacial?

O resultado é um de três níveis, com as razões exibidas: **Descritivo**, **Associação fraca** ou **Associação consistente**. Não existe nível causal.

---

## 9. Interface

### 9.1 Layout em três colunas (`components/chat/ChatApp.tsx`)

| Coluna | Conteúdo |
| :--- | :--- |
| Barra lateral (`components/layout/Sidebar.tsx`) | 1. Fontes do estudo (catálogo completo, até 5); 2. Recorte (região e período com controle deslizante de duas pontas); 3. Modo de operação (Simples, Analista, Cientista); tema e idioma no rodapé; recolhível em trilho de ícones |
| Centro | Chat com o processamento recolhido por padrão (triagem que liberou, leitura do catálogo, ferramentas em andamento) e os resultados à vista; caixa de texto com autocompletar de seleções por `@` |
| Painel (`components/study/StudyPanel.tsx`) | Mapa, Dados, Artefatos e Caderno; trilho sempre visível, largura ajustável por arraste com limites que preservam o chat |

O layout reage à largura real do chat com container queries do Tailwind 4, não só à largura da janela.

### 9.2 Generative UI

Cada ferramenta devolve dados estruturados, e `components/tools/registry.tsx` mapeia o nome da ferramenta ao componente: `triage_verdict` vira o cartão de triagem, `analysis_plan` o plano editável, `rank_by` o ranking, `trend_over_time` a série, `show_on_map` o mapa de células H3 (MapLibre com mapa base OpenFreeMap, sem chave, e geometria via h3-js), `cross_selections` a tabela de interseção. O drill-down de um elemento roda consultas prontas, sem LLM (`/api/drilldown`).

### 9.3 Aba Dados (`components/study/Tabela.tsx`)

- **Grade:** paginada no servidor (`/api/tabela`), com ordenação múltipla e filtro avançado E/OU.
- **Colunas:** escolha das visíveis e formatação condicional.
- **Perfil de coluna:** preenchimento, distintos, quartis, histograma e valores mais comuns, calculados sob o filtro atual.
- **Saídas:** exportação CSV, "ver consulta" para reproduzir fora do app e fixação no caderno.

### 9.4 Estado no navegador (`components/study/stores.ts`)

Lojas sobre `useSyncExternalStore` guardam fontes, recorte, modo, layout, seleções e a conversa. O estado que define o estudo fica na URL (compartilhável); o resto fica no `localStorage`, sincronizado entre abas pelo evento `storage`.

---

## 10. Seleções salvas e cruzamento por eixo

- **Salvar:** grava o filtro atual da aba Dados com nome: fonte, condições, região, período, total e versão dos dados. A seleção é imutável: mudar o filtro depois não a altera, e a interface distingue "seleção salva (somente leitura)" de "filtro temporário".
- **Citar:** no prompt, por nome, entre aspas ou com `@`. Até 4 por pergunta, sem diferenciar maiúsculas e acentos.
- **Revalidar:** o servidor confere cada filtro contra o catálogo com as mesmas regras da aba Dados (`lib/chat/selecoes.ts`).
- **Cruzar:** `cross_selections` conta cada seleção por um eixo comum (ward, célula H3, mês ou trecho de via) e marca as chaves presentes em todas, que formam a interseção (`lib/tools/cross_selections.ts`, `lib/study/selecao.ts`).

Fontes diferentes não compartilham identificador de registro. Por isso "estar nas duas" significa a mesma chave de eixo com registros nas duas, e a resposta diz qual eixo foi usado. Se a base mudou desde que a seleção foi salva, a resposta mostra o total de antes e o de agora.

---

## 11. Segurança e guardrails

| Ameaça | Controle |
| :--- | :--- |
| SQL malicioso ou acidental vindo da IA | Sessão somente leitura, acesso externo desligado e travado, `allowed_directories`, tempo e linhas limitados; testes em `tests/db-guardrails.test.ts` |
| Injeção de identificadores | Identificadores só de mapas fixos validados contra o catálogo; valores como parâmetros |
| Contexto forjado pelo cliente | Resumos e testes da sessão assinados com HMAC, com validade de 24 h |
| Abuso e custo | Mesma origem, tamanho máximo do corpo, limite por IP, cota diária, orçamento diário em dólares lido da própria OpenRouter (acima dele, só modelos gratuitos) |
| Perguntas fora do tema | Filtro de escopo antes do modelo principal |
| Alucinação numérica | Conferência dos números do texto contra os resultados das ferramentas |
| Conclusões causais indevidas | Triagem que reformula, revisão sem nível causal, detecção de termos causais |
| Dados pessoais | `drop_columns` nos manifestos; colunas nunca carregadas |
| Segredos | Leitura do banco sem credencial; `HF_TOKEN` só no GitHub Actions; chaves da OpenRouter só no ambiente da Vercel |

---

## 12. Internacionalização

O site funciona inteiro em português, inglês e francês:

- **Textos da interface:** a chave é o próprio texto em português (`t("...")`, `m("...")`), com as traduções em `lib/i18n/en.ts` e `fr.ts`.
- **Consistência:** um teste falha se faltar tradução ou sobrar chave sem uso (`scripts/i18n-keys.mjs --missing`).
- **Manifestos:** trazem títulos e descrições em inglês e francês no bloco `i18n`.
- **Busca no catálogo:** normaliza acentos e usa sinônimos pt/en, com regras de plural das duas línguas.
- **Respostas do modelo:** saem no idioma da página, com os níveis de confiança traduzidos.
- **Avaliação de triagem:** tem conjuntos de perguntas em cada idioma (`eval/questions.en.yml`, `eval/questions.fr.yml`).

---

## 13. Observabilidade e custo

- **Eventos estruturados em JSON** (`lib/events.ts`):
  - `chat_turn`: latência, modelos, veredito, ferramentas, consultas, tokens, custo, números conferidos e não conferidos, termos causais.
  - `feedback`: retorno útil ou não útil do usuário.
  - `tool_choice_retry`, `db_version_switch` e `grounding_violation`.
- **Resumo dos eventos:** `npm run events:summary -- logs.txt` resume um export de logs e sai com código 2 acima de 80% do orçamento diário.
- **`/api/health`:** origem e versão do banco, tempo de download, cold start e uma consulta de prova.

---

## 14. Qualidade: testes e avaliações

| Camada | Ferramenta | Cobertura |
| :--- | :--- | :--- |
| Unidade (TypeScript) | `node:test` com `--experimental-strip-types`, sem banco | Triagem, plano, apresentação, roteamento, estatística (efeitos sintéticos), revisão, sessão BH, versão do banco, leases, grounding, i18n, seleções, retentativa de ferramenta com modelo simulado |
| Banco (TypeScript) | `npm run test:db` no Linux, contra o banco gerado | Guardrails (tentativas de escrita, acesso externo, mudança de configuração), ferramentas do agente, aba Dados |
| Ingestão (Python) | pytest | Validação de manifestos, núcleo (amostragem de linhas, lookup), testes de dados, gabaritos |
| Triagem (LLM) | `npm run eval` | 34 perguntas por idioma, inclusive perguntas ruins com veredito esperado |
| Exatidão (LLM) | `npm run eval:golden -- URL --runs 3` | Respostas numéricas contra gabaritos calculados no próprio banco; pass^k mede consistência entre repetições |
| Estudos (LLM) | `scripts/eval-study.mjs` | Fluxo completo: triagem, plano, prévia e execução |

As avaliações com LLM rodam contra um deploy e consomem a cota da OpenRouter; por isso ficam fora do CI e são executadas sob demanda.

---

## 15. CI/CD e operação

| Workflow | Gatilho | Função |
| :--- | :--- | :--- |
| `ci.yml` | push e PR | Lint, tipos, testes unitários e testes da ingestão |
| `phase1-poc.yml` | push | Gera o banco no Linux (extensões `spatial` e `h3`) e roda `test:db` |
| `ingest.yml` | dispatch do lakehouse, cron diário, manual | Gera, testa e publica o banco versionado |
| `catalogo.yml` | cron diário | Atualiza o catálogo do portal e commita se mudou |

- **Deploy:** push em `main` publica em produção na Vercel; outros branches geram prévias.
- **Dados:** uma versão nova do banco não exige deploy, porque as instâncias trocam sozinhas pelo ponteiro.
- **Rollback de dados:** basta apontar `db/current.json` para uma das versões mantidas.

---

## 16. Mapa do repositório

| Caminho | Conteúdo |
| :--- | :--- |
| `app/` | Next.js App Router: página e rotas `/api/*` |
| `components/chat/` | Aplicação de chat, composição, processamento recolhido |
| `components/layout/` | Barra lateral e ícones SVG |
| `components/study/` | Painel, mapa, aba Dados, seleções, catálogo, caderno, artefatos, lojas de estado |
| `components/tools/` | Um componente por ferramenta e o registro |
| `lib/analyst/` | Triagem, plano, estudo, estatística, revisão, sessão, roteamento, apresentação |
| `lib/chat/` | Contexto assinado, escopo, orçamento, fontes, recorte, seleções, grounding, narração, sugestões |
| `lib/db/` | Origem e versão do banco, conexão travada, cache, leases, camada Study |
| `lib/queries/`, `lib/tools/` | Construtores de consulta e ferramentas do agente |
| `lib/i18n/` | Traduções |
| `lib/llm*.ts` | Modelos, grupos, fallback e retentativa |
| `ingestion/` | Pipeline Python: catálogo, núcleo, testes de dados, dicionário, impressão digital, gabaritos |
| `catalog/` | Esquema, manifestos, conceitos e mapas de normalização |
| `db/clean/` | SQL de limpeza por fonte |
| `prompts/` | Prompts do sistema versionados (v1 a v5) |
| `eval/` | Perguntas, vereditos esperados e gabaritos |
| `scripts/` | Publicação do banco, avaliações, resumo de eventos, chaves de i18n |
| `tests/` | Testes TypeScript |
| `docs/` | ADRs, dicionário de dados, estudos de jornada e propostas de interface |

---

## 17. Decisões e trade-offs

| Decisão | Alternativa considerada | Motivo |
| :--- | :--- | :--- |
| DuckDB embarcado, arquivo baixado no cold start | MotherDuck; ClickHouse Cloud; banco dentro do pacote da função | Custo zero, extensões espaciais, somente leitura por natureza, atualização sem deploy (ADR-001) |
| Banco servido por dataset público do Hugging Face | Blob da Vercel (suspenso por cota de transferência); GitHub Release (repositório privado exigiria token) | Leitura sem credencial e sem cota de transferência; os dados já são públicos e sem colunas pessoais |
| Camada Study sob demanda | Tudo no banco curado | Mantém o arquivo principal pequeno; disco com orçamento e LRU (ADR-002) |
| Eixos comuns e manifestos | JOINs par a par | Crescimento linear com o número de fontes |
| Regras determinísticas para vereditos e confiança | Deixar o modelo decidir | Testável, reproduzível e independente da qualidade do modelo |
| Estatística em TypeScript, SQL só agrega | Testes no SQL | Permutação com semente fixa e testes com efeitos sintéticos |
| Contexto assinado no cliente | Sessão no servidor | Funções sem estado na Vercel, sem serviço extra |
| Registro próprio de componentes | Biblioteca de chat pronta | Controle total dos estados das ferramentas e menos dependências |
| Modelos gratuitos com fallback e retentativa | Um modelo pago fixo | Custo zero; a qualidade é medida pelas avaliações, não presumida |
