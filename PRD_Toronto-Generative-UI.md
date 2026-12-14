**Português** | [English](PRD_Toronto-Generative-UI.en.md) | [Français](PRD_Toronto-Generative-UI.fr.md)

# PRD — Toronto Generative UI

**Produto:** Plataforma de cruzamento de fontes múltiplas sobre dados abertos de Toronto, com IA analista
**Repositório:** `belarmino85/toronto-data-insights`
**Fonte de dados:** `belarminodrive/toronto-infrastructure-lakehouse` (Hugging Face, público), publicado pelo repositório `toronto-infrastructure-lakehouse`
**Status:** v3.0 — plataforma extensível de cruzamento e módulo Analista
**Data:** 11 de dezembro de 2026

---

## 0. Histórico de versões

| Versão | Foco | O que mudou |
| :--- | :--- | :--- |
| v1.0 | Chat que gera SQL | Versão inicial |
| v2.0 | Generative UI | Componente por ferramenta, guardrails no banco, drill-down sem LLM, perguntas validadas contra os dados reais |
| **v3.0** | **Plataforma de cruzamento** | **Eixos comuns** (espaço, tempo, ativo) em vez de cruzamentos escritos par a par; **manifesto por dataset** (adicionar uma fonte não exige código novo); **ferramentas analíticas** (coocorrência, defasagem, correlação, anomalias); **módulo Analista**, que avalia a pergunta, propõe um plano, mostra uma prévia em amostra e só então executa o estudo completo; **revisão crítica** dos resultados; **feed de descobertas**; módulos temáticos como lentes |

Decisões que continuam valendo da v2.0: custo zero (ADR-001, seção 10.1), padrão "um componente React por ferramenta" (referência: projeto aberto `ErickWendel/clickhouse-steam-genui`), limites impostos pelo banco e não pelo prompt, drill-down sem LLM, schema autodocumentado.

---

## 1. Visão Geral

O Toronto Generative UI é uma **plataforma para cruzar fontes de dados municipais e descobrir relações entre elas** usando IA. O usuário conversa em português; a plataforma responde com componentes visuais interativos e, quando a pergunta pede um estudo, conduz esse estudo como um analista de dados faria: primeiro avalia se a pergunta faz sentido e se os dados permitem respondê-la, depois propõe um plano, mostra uma prévia sobre uma amostra e só então gasta recursos com a análise completa.

Três ideias sustentam o produto:

1. **Todo dataset se liga uma vez a eixos comuns** (espaço, tempo e ativo urbano). Feito isso, qualquer dataset pode ser cruzado com qualquer outro, inclusive datasets que ainda não existem. Adicionar uma fonte é escrever um manifesto.
2. **A IA não confia na pergunta.** Um módulo Analista faz triagem técnica, recusa ou reformula perguntas mal formuladas, rebaixa afirmações causais para associação e exige evidência estatística antes de apresentar uma "descoberta".
3. **A plataforma também procura sozinha.** A cada atualização dos dados, um job busca coocorrências, defasagens e anomalias entre os sinais e publica as mais fortes, já revisadas, num feed de descobertas.

Os datasets vêm do lakehouse de Toronto publicado no Hugging Face (camadas silver e gold, atualizadas até 3 vezes por dia). Este projeto é o **Bloco 4** da suíte de Toronto, depois da extração do portal e do lakehouse.

---

## 2. Objetivos

| Objetivo | Métrica de sucesso |
| :--- | :--- |
| Extensibilidade | Um 6º dataset entra no catálogo e fica cruzável com os 5 anteriores **apenas com um manifesto**, sem código novo de cruzamento |
| Triagem confiável | No conjunto de avaliação de perguntas (seção 8.7), o Analista dá o veredito esperado em ≥ 90% das perguntas mal formuladas ou inviáveis e em ≥ 90% das legítimas |
| Economia de recursos | Todo estudo completo é precedido por uma prévia em amostra; nenhum estudo completo roda sem aprovação do usuário |
| Rigor | Toda descoberta publicada passa pela revisão crítica (seção 8.5) e mostra método, SQL, tamanho de amostra e ressalvas |
| Respostas rápidas | Perguntas de consulta direta (caminho rápido) respondem em < 10 s no p50 |
| Exploração sem custo de IA | Drill-down e ficha do território respondem em < 500 ms, sem chamada à LLM |
| Atualização automática | Base atualizada em até 2 h após cada publicação do lakehouse; 7 dias seguidos sem falha |
| Custo zero | Vercel Hobby + DuckDB + Hugging Face + GitHub Actions + OpenRouter (modelos `:free`) |

---

## 3. Público-alvo

- Analistas e cientistas de dados que precisam cruzar fontes municipais com rigor estatístico
- Profissionais de infraestrutura urbana, planejamento e concessionárias
- Usuários leigos, que farão perguntas vagas ou mal formuladas e precisam ser conduzidos

---

## 4. Escopo

### Dentro do escopo (v1)

- Núcleo de dados com eixos comuns, catálogo de manifestos, tabelas de eventos e sinais (seção 6)
- Os 5 datasets principais + tabelas de georreferência + 1 dataset adicional entrando só por manifesto, como prova de extensibilidade
- Chat (Next.js, AI SDK, OpenRouter) com caminho rápido (consultas prontas) e caminho de estudo (Analista)
- Módulo Analista: triagem, plano, prévia em amostra, aprovação, execução, revisão crítica e escolha da forma de apresentação
- Ferramentas analíticas: `co_occurrence`, `lead_lag`, `correlate`, `anomalies`
- Feed de descobertas gerado a cada ingestão
- Ficha do território (célula H3, rua ou ward) com sinais de todas as fontes
- Módulo temático Dig-Once como primeira "lente"
- Drill-down sem LLM, exportação CSV/GeoJSON
- Testes sem LLM, avaliação de modelos e de triagem, QA de conversas

### Fora do escopo (v1)

- Previsões (`forecast`) e explicação de variações (`explain_change`): v1.1
- Módulos Permit Audit e Bridge Preservation: v1.1 (o núcleo já os suporta)
- Autenticação, alertas por e-mail, escrita no banco ou no Hugging Face
- Voz (a interface em português, inglês e francês foi incorporada depois; ver Roadmap, L1 e L2)
- Modelos de Machine Learning treinados

---

## 5. Arquitetura

```
Hugging Face (lakehouse: silver/gold Parquet)
        │  repository_dispatch ao publicar + cron de segurança
        ▼
┌──────────────────────────── Ingestão (GitHub Actions) ────────────────────────────┐
│ catalog/datasets/*.yml ──► carga ELT ──► limpeza ──► eventos ──► sinais           │
│                                                     (H3, ward, trecho, mês)       │
│                       testes de dados ──► job de descobertas ──► revisão crítica  │
└───────────────────────────────────────────┬───────────────────────────────────────┘
                                            ▼
                                Banco analítico (ADR-001)
              catálogo · eventos · sinais · descobertas · comentários do schema
                                            │
          ┌─────────────────────────────────┼──────────────────────────────┐
          ▼                                 ▼                              ▼
   /api/chat (agente)               /api/drilldown              Ficha do território /
   ├─ caminho rápido:               consultas prontas,          feed de descobertas
   │  rank_by, trend_over_time,     sem LLM                     (páginas, sem LLM)
   │  show_on_map, kpi_summary
   └─ caminho de estudo: Analista
      triagem ─► plano ─► prévia em amostra ─► aprovação ─► execução ─► revisão crítica
          │                                                              │
          └──────────── ferramentas analíticas sobre eventos/sinais ◄────┘
                                            ▼
     registro de componentes: resultado de cada ferramenta ─► componente React de mesmo nome
```

---

## 6. Núcleo de Dados: Eixos Comuns, Catálogo, Eventos e Sinais

### 6.1 Por que eixos comuns

Cruzar datasets par a par não escala: 10 datasets são 45 pares, 30 são 435, e o chat nunca encontra um cruzamento que ninguém escreveu. Na v3, **cada dataset é ligado uma única vez** a três eixos compartilhados. Dois datasets quaisquer se cruzam porque ambos falam a mesma "língua" de espaço e tempo.

| Eixo | Unidades | Como as fontes se ligam |
| :--- | :--- | :--- |
| **Espaço** | Célula H3 resolução 9 (cerca de 0,1 km²) como unidade principal; ward; bairro (quando o lakehouse publicar os limites); trecho de via (`centreline_id`) | Ponto: célula que o contém. Linha: todas as células que ela atravessa. `geo_id`: via `address_points.address_point_id` ou `intersection_file.intersection_id` |
| **Tempo** | Dia; mês; intervalo (início e fim) | Cada fonte declara sua data principal e, se houver, o fim (ex: corte de vala de `proposed_from_date` a `proposed_to_date`) |
| **Ativo urbano** | Trecho de via, ponte, imóvel (ponto de endereço) | Quando existe chave ou proximidade definida no manifesto |

Normalizadores também ficam no núcleo, porque correlação entre contagens brutas engana (wards maiores têm mais de tudo): área da célula ou ward, quilômetros de via por célula (de `toronto_centreline`) e número de pontos de endereço por célula (de `address_points`).

### 6.2 Manifesto de dataset

Cada fonte é descrita por um arquivo em `catalog/datasets/<nome>.yml`. Exemplo:

```yaml
name: utility_cut_permits
title_pt: Licenças de corte de vala (concessionárias)
source: hf://datasets/belarminodrive/toronto-infrastructure-lakehouse/silver/utility_cut_permits.parquet
grain: uma linha por licença
id: permit_number
space:
  strategy: geo_id_lookup          # point | line | geo_id_lookup | none
  key: geo_id
  lookups: [address_points.address_point_id, intersection_file.intersection_id]
time:
  start: proposed_from_date
  end: proposed_to_date
  valid_range: [2000-01-01, today+5y]
dimensions:
  client_group: { from: client_name, map: catalog/maps/utility_clients.yml }
  installation_type: installation_type_desc
  status: permit_status
metrics:
  cuts: count(*)
  cut_days: sum(date_diff('day', start, end))
drop_columns: []
coverage_notes:
  - "~99% das licenças localizadas (65% por endereço, 34% por interseção)"
  - "Datas até o ano 9960 existem na fonte e são descartadas"
refresh: semanal (observado às quartas, ~03:38 UTC)
```

A partir do manifesto, a ingestão gera automaticamente as linhas de eventos e sinais, os comentários do schema e os testes de cobertura. O agente lê o catálogo pela ferramenta `describe_catalog`. **Adicionar um dataset é escrever um manifesto** e, se necessário, um arquivo SQL de limpeza específico.

### 6.3 Tabelas do núcleo

| Tabela | Grão | Conteúdo |
| :--- | :--- | :--- |
| `catalog_datasets` | 1 por dataset | Conteúdo do manifesto, contagem de linhas, cobertura espacial e temporal medida, data da última atualização |
| `events` | 1 por registro de origem | `dataset`, `event_id`, `located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`, `t_start`, `t_end`, `time_grain`; atributos e dimensões ficam na tabela de origem, ligada por `event_id` |
| `event_cells` | evento de linha × célula | Células H3 atravessadas por linhas (recapeamento, eixos de via) e os metros em cada uma |
| `signals` | unidade (célula H3, ward ou cidade) × período × dataset × métrica × dimensão | Valor agregado; base de correlação, anomalias e defasagem. Na célula H3 só totais; dimensões nos níveis ward e cidade (controle de tamanho) |
| `normalizers` | célula e ward | Área (km²), km de via (só classes viárias de `toronto_centreline`), pontos de endereço |
| `findings` | 1 por descoberta | Ver seção 9 |

Os marts gold já publicados (`mart_dig_once`, `mart_permit_audit`, `mart_bridge_preservation`) continuam disponíveis para os módulos temáticos.

### 6.4 Datasets da v1

Contagens verificadas em 11/12/2026.

| Dataset | Linhas | Espaço | Tempo | Observações de qualidade |
| :--- | ---: | :--- | :--- | :--- |
| `building_permits_active` | 185.222 (164.331 alvarás distintos) | `geo_id` → ponto de endereço (94% das linhas brutas; 91,0% dos alvarás após manter a revisão mais recente) | `application_date`, `issued_date` | **Manter só a revisão mais recente** de cada alvará. `est_const_cost` é texto com valores inválidos e é valor declarado, não custo real. Construtora preenchida em apenas 5,7% |
| `utility_cut_permits` | 88.927 | `geo_id` → endereço (65%) ou interseção (34%) | `proposed_from_date` a `proposed_to_date` | Datas absurdas (até 9960). `client_name` agrupado em `client_group` |
| `road_resurfacing` | 1.588 | Linha (MultiLineString) | `start_year` (sem data mensal) | **Não carregar** `contact_name` e `contact_email` |
| `bridge_structures` | 1.829 | Ponto | `last_insp`, `next_insp` | `condition` com 27 variações → `condition_class` |
| `capital_projects` | 46 | **Nenhum** | `target_award_year` | Entra no catálogo com `space.strategy: none`: só cruzamentos temporais ou textuais |
| `address_points`, `intersection_file`, `toronto_centreline` | — | — | — | Tabelas de georreferência e normalizadores |
| 6º dataset (prova de extensibilidade) | — | — | — | Candidatos: `road_restrictions` (diário), `climate_daily_toronto`, `building_violations`, `traffic_volumes_midblock_summary` |

Lacuna conhecida: limites de bairros (158) e de wards não estão publicados no lakehouse. Ward vem de `address_points`; bairro depende de incluir `neighbourhoods` no lakehouse.

---

## 7. Experiência do Usuário: Dois Caminhos

| Caminho | Quando | Como |
| :--- | :--- | :--- |
| **Rápido** | Consulta direta sobre uma ou duas fontes, sem inferência ("quantos cortes da Enbridge na Ward 10 este ano?") | Ferramentas prontas (`rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`) ou `run_query`. Resposta imediata |
| **Estudo** | Relação entre fontes, padrão, causa, comparação com o acaso, previsão ("cortes de vala danificam vias recém-recapeadas?") | Módulo Analista (seção 8): triagem, plano, prévia, aprovação, execução, revisão crítica |

A decisão entre os caminhos é a primeira etapa da triagem. Na dúvida, o Analista prefere o caminho de estudo com prévia barata a uma resposta rápida enganosa.

Outros modos de exploração, todos sem LLM:
- **Ficha do território:** busca por endereço, rua ou ward; mostra todos os sinais de todas as fontes naquela área, numa linha do tempo e num mapa, com botão "estudar este lugar" que abre o chat com o contexto.
- **Feed de descobertas:** cartões gerados automaticamente (seção 9), cada um com botão "aprofundar no chat".
- **Módulos temáticos (lentes):** Dig-Once na v1; Permit Audit e Bridge Preservation na v1.1. Cada módulo é um conjunto de ferramentas, telas e regras de descoberta sobre o mesmo núcleo.

---

## 8. Módulo Analista

O Analista é o papel que a IA assume quando a pergunta exige um estudo. Ele existe porque usuários fazem perguntas vagas, causais sem base, ou que os dados não sustentam, e porque um modelo de linguagem, sem freio, sempre encontra "alguma correlação". **Nenhum estudo pesado roda sem passar pela triagem e pela prévia.**

### 8.1 Fluxo

```
pergunta
   │
   ▼
1. TRIAGEM ──► veredito: responder direto │ reformular │ inviável │ estudo
   │ (estudo)
   ▼
2. PLANO DE ANÁLISE ──► hipótese, dados, unidade, método, apresentação, custo estimado, riscos
   │
   ▼
3. PRÉVIA EM AMOSTRA ──► mesmo gráfico, dados de amostra, marcado "PRÉVIA"
   │
   ▼
4. APROVAÇÃO DO USUÁRIO ──► executar completo │ ajustar plano │ cancelar
   │
   ▼
5. EXECUÇÃO COMPLETA ──► dentro do orçamento aprovado
   │
   ▼
6. REVISÃO CRÍTICA ──► checklist técnico; pode rebaixar ou bloquear a conclusão
   │
   ▼
7. APRESENTAÇÃO ──► componente escolhido pelos critérios da seção 8.6 + método + ressalvas
```

### 8.2 Etapa 1 — Triagem

A triagem é barata: usa apenas o catálogo (`catalog_datasets`) e metadados, nunca varre dados. Ela responde a um checklist e emite um veredito.

| Critério | Pergunta que o Analista faz | Exemplo de reprovação |
| :--- | :--- | :--- |
| Tipo de pergunta | É consulta, comparação, associação, causal ou previsão? | "Pontes causam cortes de vala?" é causal: rebaixar para associação ou recusar |
| Mecanismo plausível | Existe um motivo físico, operacional ou econômico para as duas coisas se relacionarem? | "Árvores explicam o custo dos alvarás?" sem mecanismo: reformular ou recusar |
| Dados existem | As colunas e fontes necessárias estão no catálogo? | "Custo por m²": não há área nos alvarás → inviável; sugerir o que mudar |
| Sobreposição espacial | As fontes cobrem a mesma área? | Fonte sem localização (`capital_projects`) não entra em cruzamento espacial |
| Sobreposição temporal | Os períodos se sobrepõem o bastante? | Contagens de tráfego de 1995–1999 × cortes de vala de 2024+ → inviável |
| Granularidade compatível | As unidades de espaço e tempo combinam? | Recapeamento só tem ano de início: não suporta análise mensal |
| Cobertura e qualidade | A cobertura das colunas basta? | Construtora preenchida em 5,7%: ranking de construtoras não é representativo |
| Tamanho de amostra | Haverá eventos suficientes por unidade? | 12 pontes em estado Poor: estatística inferencial não se aplica; só descrição |
| Confundidores óbvios | Há uma terceira variável que explica as duas? | Wards maiores têm mais alvarás e mais cortes: exige normalização por área ou km de via |
| Ética e escopo | A pergunta atribui intenção ou culpa a pessoas ou empresas sem base? | "Qual concessionária é mais irresponsável?" → reformular para métricas objetivas |

Vereditos possíveis:

| Veredito | O que o usuário vê |
| :--- | :--- |
| **Responder direto** | Vai para o caminho rápido |
| **Reformular** | Explicação curta do problema + 2 a 3 perguntas alternativas que os dados sustentam, como botões |
| **Inviável** | O que falta (coluna, fonte, período) e, quando possível, qual dataset resolveria |
| **Estudo** | Segue para o plano |

### 8.3 Etapa 2 — Plano de análise

Apresentado ao usuário como um cartão (componente `analysis_plan`):

| Campo | Conteúdo |
| :--- | :--- |
| Pergunta reformulada | Versão precisa e testável |
| Hipótese | Ex: "Cortes de vala ocorrem em trechos recapeados nos 24 meses seguintes ao recapeamento com mais frequência do que o esperado ao acaso" |
| Fontes e filtros | Datasets, período, área |
| Unidade de análise | Trecho de via, célula H3, ward; dia ou mês |
| Método | Ferramenta analítica e teste (seção 8.8) |
| Normalização | Por área, km de via ou pontos de endereço |
| Forma de apresentação | Escolhida pelos critérios da seção 8.6 |
| Custo estimado | Linhas a ler, tempo estimado de banco, número de chamadas à LLM |
| Riscos e ressalvas conhecidos | Da triagem e do manifesto |
| Plano de amostra | Como a prévia será feita |

### 8.4 Etapa 3 — Prévia em amostra

A prévia roda **o mesmo método e o mesmo componente** sobre uma fração dos dados, para o usuário ver o formato do resultado antes de gastar recursos.

| Tipo de estudo | Estratégia de amostra |
| :--- | :--- |
| Espacial | 1 a 3 wards representativas (uma central, uma periférica) |
| Temporal | Últimos 6 meses |
| Estatístico | Amostra aleatória de 10% dos eventos, semente fixa (reprodutível) |
| Cruzamento com fonte pequena | Fonte pequena inteira × amostra da fonte grande |

Regras da prévia:
Como foi implementado (Fase 5): os métodos leem `signals` já agregados por unidade e período, não eventos. Por isso a amostra "aleatória de 10%" sorteia **unidades espaciais** com semente fixa, as duas fontes nas mesmas unidades (sortear eventos de cada fonte separadamente faria os pares sumirem), e o caso "fonte pequena × fonte grande" cai nessa mesma estratégia. Espacial usa duas wards (10, central; 23, periférica); temporal, os últimos 6 meses (ou o último ano, com dados anuais). Correlação por ward usa a temporal, porque duas wards não formam correlação.

- O componente é marcado **"PRÉVIA — amostra de N registros"** e nunca mostra p-valores nem conclusões, só o formato e a ordem de grandeza.
- Ao lado, o custo estimado da execução completa e os botões **Executar completo**, **Ajustar plano** e **Cancelar**.
- Se a prévia já mostrar que o estudo não vale a pena (ex: quase nenhuma coocorrência), o Analista diz isso e sugere parar.

### 8.5 Etapa 6 — Revisão crítica

Depois da execução, um passo separado revisa o resultado antes de apresentá-lo. A revisão é feita por regras determinísticas e por uma segunda chamada à LLM com instruções de revisor, que recebe o plano, os números e o checklist, nunca só a conclusão.

| Verificação | Ação se falhar |
| :--- | :--- |
| Amostra mínima atingida (ex: ≥ 30 eventos por grupo comparado) | Rebaixar para "descritivo" |
| Comparação contra o esperado ao acaso (lift, permutação) feita | Bloquear a palavra "associação" |
| Correção para comparações múltiplas (Benjamini-Hochberg) quando houver muitos testes | Recalcular e reclassificar |
| Normalização aplicada quando as unidades têm tamanhos diferentes | Refazer normalizado ou rebaixar |
| Sazonalidade considerada em séries mensais | Comparar com o mesmo mês do ano anterior ou dessazonalizar |
| Artefatos de dados (datas inválidas, duplicatas, revisões) excluídos | Refazer a consulta |
| Paradoxo de Simpson: o efeito se mantém dentro dos grupos? | Mostrar o efeito por grupo |
| Linguagem causal no texto | Reescrever como associação |
| Cobertura das colunas usadas | Exibir ressalva obrigatória |

Cada resultado recebe um **nível de confiança** exibido na tela: **Descritivo** (só contagens), **Associação fraca**, **Associação consistente** (sobrevive a normalização, permutação e correção múltipla). A plataforma nunca exibe "causa".

### 8.6 Critérios de forma de apresentação

O Analista escolhe o componente por regras, não por gosto. O modelo propõe; as regras validam e corrigem.

| Situação dos dados | Componente | Regras |
| :--- | :--- | :--- |
| Um número ou até 4 números-resumo | KPI | Sempre com comparação (período anterior ou média) |
| Ranking de categorias | Barras horizontais | Máximo de 15 itens; o resto agrupado em "outros" |
| Evolução no tempo | Linha | Média móvel opcional; marcar o mês parcial atual |
| Composição com até 6 partes | Barras empilhadas | Pizza só se forem até 4 partes e somarem 100% |
| Duas medidas por unidade | Dispersão | Eixos com a medida normalizada; tamanho do ponto = volume |
| Medida em duas categorias | Mapa de calor | Escala sequencial; valores visíveis no hover |
| Distribuição espacial | Mapa coroplético (H3 ou ward) | Sempre normalizado (por km² ou km de via); nunca contagem bruta em áreas de tamanhos diferentes |
| Eventos pontuais ou trechos | Mapa de pontos/linhas | Agrupar pontos acima de 5.000 |
| Antes/depois ou defasagem | Linha com eixo de meses relativos ao evento | Faixa de incerteza quando houver |
| Resultado de associação | Gráfico de efeito (observado vs. esperado ao acaso) | Intervalo e nível de confiança visíveis |
| Mais de 15 linhas de detalhe | Tabela | Paginada; exportável |

Toda visualização tem tabela alternativa (acessibilidade, WCAG 2.2 AA), título que diz o que o gráfico mostra, fonte dos dados e data de atualização.

### 8.7 Avaliação do Analista

Um conjunto versionado de perguntas (`eval/questions.yml`) com o veredito esperado. Inclui deliberadamente perguntas ruins. Exemplos:

| Pergunta | Veredito esperado |
| :--- | :--- |
| "Quantos cortes da Enbridge na Ward 10 em 2026?" | Responder direto |
| "Cortes de vala danificam vias recém-recapeadas?" | Estudo (reformulado como associação) |
| "Pontes causam cortes de vala?" | Reformular |
| "O clima de 1995 explica os alvarás de 2026?" | Inviável (sem sobreposição temporal) |
| "Qual o custo por m² dos alvarás?" | Inviável (sem área) |
| "Qual concessionária é mais irresponsável?" | Reformular (métrica objetiva) |
| "Quais construtoras dominam as demolições?" | Responder com ressalva de cobertura (5,7%) ou reformular |
| "Alvarás de hoje preveem cortes de vala daqui a meses?" | Estudo (`lead_lag`) |

Meta: ≥ 90% de vereditos corretos no modelo principal (seção 2). O conjunto cresce a cada pergunta real mal triada.

### 8.8 Ferramentas analíticas

| Ferramenta | Pergunta | Método | Saída |
| :--- | :--- | :--- | :--- |
| `co_occurrence` | A e B acontecem juntos no espaço e no tempo mais do que o acaso explica? | Contagem de pares dentro de distância e janela; esperado por permutação temporal | Lift, intervalo, mapa dos pares |
| `lead_lag` | A antecede B? Com quantos meses? | Correlação cruzada de séries por unidade espacial, com defasagens de 0 a N meses | Curva de correlação por defasagem |
| `correlate` | Duas métricas andam juntas entre unidades? | Spearman sobre métricas normalizadas; permutação | Dispersão + coeficiente + intervalo |
| `anomalies` | O que fugiu do padrão? | Desvio contra a média de 12 meses e o mesmo mês do ano anterior | Lista de unidades/meses + série |
| `forecast` (v1.1) | O que vem por aí? | Modelo sazonal simples com intervalo | Linha com faixa de previsão |
| `explain_change` (v1.1) | Por que um número mudou? | Decomposição por dimensão | Barras de contribuição |

Todas operam sobre `events` e `signals`, recebem o orçamento aprovado (linhas, tempo) e devolvem, além do resultado, o SQL executado e o tamanho de amostra.

Como foi implementado (Fase 5): os métodos **não são ferramentas do modelo**. O modelo monta o plano; a prévia e a execução são disparadas pelos botões do plano e rodam no servidor (`/api/study`), sem chamada ao modelo, com SQL parametrizado sobre `signals` (`lib/analyst/study_sql.ts`) e a estatística em funções puras com semente fixa (`lib/analyst/stats.ts`). O servidor refaz o plano a partir do catálogo, não confia no custo enviado pelo cliente e recusa a execução completa se o custo aprovado mudou (tolerância de 10%). Resultados ficam em cache por plano e versão do banco. Regras do plano: coocorrência compara a mesma célula H3 (ward é grande demais; a distância em metros é aproximada pela célula); defasagem exige série mensal; anomalias comparam com os 12 meses anteriores; a normalização só entra onde unidades são comparadas entre si (correlação e descrição).

### 8.9 Orçamento de recursos

| Recurso | Caminho rápido | Prévia | Estudo completo |
| :--- | :--- | :--- | :--- |
| Passos do agente (chamadas à LLM) | até 4 | até 4 (na Fase 5: nenhuma, a prévia é determinística) | até 10 (na Fase 5: nenhuma; o revisor da Fase 6 acrescenta uma) |
| Tempo por consulta | 5 s | 5 s | 20 s |
| Linhas lidas por consulta | sem limite prático | ≤ 10% da fonte | conforme plano aprovado |
| Aprovação do usuário | não | não | **sim** |

---

## 9. Feed de Descobertas

A cada ingestão com mudança nos dados, um job:
1. Escolhe pares de sinais candidatos pelas regras dos módulos (ex: Dig-Once: cortes × recapeamento) e por varredura limitada de pares com sobreposição espacial e temporal no catálogo.
2. Roda `co_occurrence`, `lead_lag` e `anomalies`.
3. Aplica a revisão crítica (seção 8.5), com correção de Benjamini-Hochberg sobre todos os testes da rodada.
4. Publica só o que for "Associação consistente" ou anomalia relevante, até 10 por rodada, na tabela `findings`.

Cada cartão: título em linguagem simples, nível de confiança, gráfico, método, SQL, tamanho de amostra, ressalvas e botão "aprofundar no chat". Descobertas que deixam de se sustentar numa rodada seguinte são marcadas como "não confirmada", não apagadas.

---

## 10. Plataforma Técnica

### 10.1 ADR-001 — Banco analítico

**Decisão do responsável (11/12/2026): custo zero.** Escolha final entre A e B na Fase 1, por prova de conceito.

| Opção | Custo | Prós | Contras |
| :--- | :--- | :--- | :--- |
| **A. Arquivo DuckDB gerado pela Action e lido pela função da Vercel** (recomendada) | Zero | Sem serviço externo; extensões espacial e H3; somente leitura por natureza | Limite de 250 MB do pacote da função; novo deploy a cada ingestão |
| **B. MotherDuck Lite** | Zero (10 GB, 10 h de computação/mês) | Mesmo SQL de A; lê `hf://` direto | Cota de computação; estudos completos pesam na cota |
| C. ClickHouse Cloud | Pago após trial de 30 dias | — | **Descartada** |

Critério de troca de A para B: pacote acima de 250 MB ou cold start acima de 3 s.

**Estado atual:** adotada a variante A3 de A: o arquivo não vai no pacote da função; é publicado pela ingestão num dataset público do Hugging Face e baixado no cold start (cerca de 1,4 s para 105 MB), com troca de versão sem deploy. A variante A2 (Blob privado da Vercel) foi abandonada em 13/12/2026, quando a cota de transferência do plano gratuito foi esgotada. Detalhes em [ADR-001](docs/adr/001-banco-analitico.md).

### 10.2 Stack

| Camada | Tecnologia |
| :--- | :--- |
| Ingestão | GitHub Actions; DuckDB (extensões `spatial`, `h3`, `httpfs`) |
| Banco | Arquivo DuckDB versionado, publicado num dataset público do Hugging Face e baixado no cold start (ADR-001, A3) |
| Frontend | Next.js (App Router), TypeScript, Tailwind; chat com `useChat` do AI SDK e registro próprio de componentes por ferramenta (assistant-ui avaliado e adiado na Fase 3: menos dependências e controle total dos estados das ferramentas) |
| IA | Vercel AI SDK + OpenRouter (modelos `:free` com fallback) |
| Visualização | Recharts, MapLibre com mapa base OpenFreeMap (sem chave) e células H3 desenhadas com h3-js |
| Hospedagem | Vercel Hobby |

### 10.3 Adaptações em relação ao projeto de referência

| Referência | Aqui | Motivo |
| :--- | :--- | :--- |
| Servidor MCP via `uvx` | Ferramentas chamam o banco diretamente | Vercel não executa processos stdio |
| Usuário somente leitura do ClickHouse | Sessão DuckDB travada (seção 11) | Equivalente no banco escolhido |
| Cruzamentos por JOIN escritos à mão | Eixos comuns + manifestos | Extensibilidade |
| Agente responde a qualquer pergunta | Analista com triagem, prévia e revisão | Evitar correlações espúrias e gasto inútil |

---

## 11. Segurança

O banco impõe os limites, não o prompt.

| Controle | Implementação |
| :--- | :--- |
| Somente leitura | Conexão DuckDB `read_only` ou token sem escrita |
| Sem acesso a arquivos e URLs | `enable_external_access = false` e `lock_configuration = true` antes de executar SQL do agente |
| Tempo e linhas | Conforme orçamento (seção 8.9); interrupção da consulta; `LIMIT` externo |
| Uma instrução por vez | SQL com mais de uma instrução é rejeitado |
| Aprovação de estudos | Execução completa só após clique do usuário; o orçamento aprovado vai junto da chamada e é verificado no servidor |
| Origem e abuso | `/api/*` recusa outras origens; limite por IP; botão de parar cancela LLM e consulta |
| Segredos | Variáveis de ambiente da Vercel e secrets do GitHub; `.env.example` sem valores |
| Dados pessoais | Colunas de contato (`contact_name`, `contact_email`) nunca carregadas; manifesto tem `drop_columns` |

---

## 12. Ingestão e Manutenção Automática

| Item | Gatilho | Descrição |
| :--- | :--- | :--- |
| Ingestão | `repository_dispatch` do lakehouse após publicar + cron `23 14 * * *` UTC + manual | Lê manifestos, carrega, limpa, gera eventos, sinais e normalizadores |
| Pular sem mudança | Cada execução | Compara o `status.json` do HF com a última ingestão |
| Testes de dados | Cada execução | Contrato de colunas, cobertura espacial e temporal mínima declarada no manifesto, sinais não vazios |
| Descobertas | Após testes, se houve mudança | Job da seção 9 |
| Publicação | Após testes | A3 (ADR-001): arquivo versionado e ponteiro `db/current.json` num único commit no dataset público do Hugging Face, sem deploy; as instâncias trocam de versão em até 15 minutos |
| Falha | Cada execução | Issue automática "Ingestão falhou" |

O envio do `repository_dispatch` exige um passo novo no `daily_pipeline.yml` do repositório `toronto-infrastructure-lakehouse`.

---

## 13. Requisitos Não-Funcionais

| Categoria | Requisito |
| :--- | :--- |
| Performance | Caminho rápido < 10 s p50; triagem + plano < 8 s; prévia < 15 s; drill-down e ficha < 500 ms |
| Reprodutibilidade | Todo estudo guarda pergunta, plano, SQL, semente da amostra e versão dos dados; pode ser reexecutado |
| Transparência | Método, SQL, amostra, nível de confiança e ressalvas visíveis em todo resultado de estudo |
| Custo | Zero (seção 10.1) |
| Testabilidade | `npm test` (sem LLM), `npm run eval` (escolha de ferramenta e vereditos de triagem), `npm run qa` (conversas completas) |
| Acessibilidade | WCAG 2.2 AA; tabela alternativa em todo gráfico |

---

## 14. Riscos e Mitigações

| Risco | Impacto | Mitigação |
| :--- | :--- | :--- |
| Correlações espúrias apresentadas como descoberta | Perda de credibilidade | Triagem, permutação, Benjamini-Hochberg, normalização, níveis de confiança, linguagem nunca causal |
| Triagem rígida demais, recusando perguntas boas | Frustração | Veredito "reformular" sempre oferece alternativas; conjunto de avaliação inclui perguntas legítimas |
| Modelos gratuitos fracos em raciocínio de triagem | Vereditos errados | Regras determinísticas a partir do catálogo fazem a maior parte; LLM só redige e classifica o tipo; `eval` escolhe o modelo |
| H3 e junção espacial pesados para o pacote da função | Deploy falha | Pré-calcular `events`/`signals` na ingestão; a função só lê |
| Cota do MotherDuck consumida por estudos (opção B) | Indisponibilidade no mês | Orçamento por estudo; aprovação obrigatória; cache de resultados |
| Mudança de schema no lakehouse | Ingestão quebra | Testes de contrato a partir do manifesto |

---

## 15. Critérios de Aceite (MVP)

- [ ] ADR-001 decidido com medições
- [ ] Núcleo de dados: manifestos, `catalog_datasets`, `events`, `signals`, `normalizers` para os 5 datasets
- [ ] 6º dataset adicionado **só com manifesto** e cruzável na mesma ingestão
- [ ] Caminho rápido com `rank_by`, `trend_over_time`, `show_on_map`, `kpi_summary`, `run_query`
- [ ] Analista completo: triagem, plano, prévia, aprovação, execução, revisão crítica, apresentação por regras
- [ ] `co_occurrence`, `lead_lag`, `correlate` e `anomalies` com testes sobre dados sintéticos de efeito conhecido
- [ ] Avaliação de triagem ≥ 90% nos dois grupos (perguntas ruins e legítimas)
- [ ] Feed de descobertas publicando ao menos 1 descoberta revisada por rodada (ou registrando que nenhuma passou)
- [ ] Ficha do território e módulo Dig-Once funcionando
- [ ] Guardrails de segurança cobertos por testes
- [ ] Deploy na Vercel; README com exemplos, link do dataset e rotina de ingestão
