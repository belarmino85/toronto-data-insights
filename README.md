**Português** | [English](README.en.md) | [Français](README.fr.md)

# Toronto Data Insights

**Uma IA analista sobre 26 milhões de registros dos dados abertos de Toronto: cruza qualquer fonte com qualquer outra por espaço e tempo, e avalia a pergunta antes de responder.**

[Abrir a aplicação](https://toronto-data-insights.vercel.app) · [Como funciona](README_HOW_IT_WORKS.md) · [Decisões de arquitetura](docs/adr/)

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vercel AI SDK](https://img.shields.io/badge/Vercel_AI_SDK-7-000000?logo=vercel)](https://ai-sdk.dev)
[![DuckDB](https://img.shields.io/badge/DuckDB-OLAP-FFF000?logo=duckdb&logoColor=black)](https://duckdb.org)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![H3](https://img.shields.io/badge/H3-res._9-1F6FEB)](https://h3geo.org)
[![MapLibre](https://img.shields.io/badge/MapLibre_GL-6-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org)
[![Hugging Face](https://img.shields.io/badge/Hugging_Face-Datasets-FFD21E?logo=huggingface&logoColor=black)](https://huggingface.co)
[![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-ELT-2088FF?logo=githubactions&logoColor=white)](https://github.com/features/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## O problema

O [portal de dados abertos de Toronto](https://open.toronto.ca/catalogue/) publica mais de 550 datasets: colisões de trânsito, ocorrências policiais, atrasos do transporte público, inspeções sanitárias, alvarás, zoneamento, redes de água e esgoto, árvores de rua. Cada um tem formato, chaves e granularidade próprios. Responder a algo simples como *"onde as colisões graves se concentram em relação às zonas escolares?"* exige baixar, limpar, georreferenciar e escrever um JOIN para cada par de fontes.

## A solução

1. **Núcleo de dados com eixos comuns.** Cada dataset é ligado uma única vez a espaço (célula H3 res. 9, ward, trecho de via `centreline_id`) e tempo (mês). Daí em diante, qualquer fonte cruza com qualquer outra sem código novo. Uma fonte nova entra por um manifesto YAML validado por JSON Schema.
2. **IA analista com regras de rigor.** A pergunta chega em português, inglês ou francês. Consultas descritivas são respondidas na hora, com mapas, séries e rankings. Perguntas de associação passam por triagem, plano editável, prévia em amostra e aprovação do usuário; o resultado vai para uma revisão crítica determinística (testes de permutação, correção de Benjamini-Hochberg, normalização por exposição) e recebe um nível de confiança. A plataforma nunca afirma causa.

O princípio de todo o desenho: **quem impõe os limites é o banco e o código, não o prompt.**

---

## Os dados

Fonte primária: [catálogo de dados abertos da Prefeitura de Toronto](https://open.toronto.ca/catalogue/) (Open Government Licence – Toronto), espelhado em Parquet no lakehouse [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse).

**557** datasets do portal catalogados e pesquisáveis na aplicação; **71** deles, em **125 tabelas** e **26,5 milhões de linhas**, já ligados aos eixos comuns e prontos para cruzar.

| Tema | Destaques | Volume |
| :--- | :--- | ---: |
| **Mobilidade e segurança viária** | Colisões com mortos ou feridos graves (KSI), colisões registradas pela polícia, contagens de tráfego em trechos e interseções desde 1984, velocidades das placas Watch Your Speed, moderação de tráfego, rede cicloviária | 18 milhões |
| **Transporte público** | Atrasos de ônibus, bonde e metrô da TTC, com causa e duração | 189 mil |
| **Segurança pública** | Indicadores de crimes graves, disparos de arma de fogo, furtos em veículos e de bicicletas | 609 mil |
| **Emergências** | Ocorrências e incêndios atendidos pelos bombeiros desde 2011 | 2 milhões |
| **Habitação e desenvolvimento urbano** | Alvarás de construção ativos e encerrados, pedidos de desenvolvimento, Committee of Adjustment, revisões e zoneamento (By-law 569-2013), aluguel de curta temporada, avaliações de prédios de apartamentos | 1,5 milhão |
| **Fiscalização e saúde** | Inspeções sanitárias DineSafe, investigações da fiscalização municipal, infrações de construção, qualidade da água nas praias | 630 mil |
| **Infraestrutura urbana** | Cortes de vala das concessionárias, recapeamento e reconstrução de vias, calçadas, pontes, redes de água, esgoto e drenagem | 900 mil |
| **Ambiente e equipamentos** | Árvores de rua, potencial solar de telhados (SolarTO), áreas verdes, parques, escolas, creches, mobiliário urbano, perfis dos bairros (censos 2001 a 2016) | 1,4 milhão |

Os eixos de referência (pontos de endereço, interseções e eixos de via) georreferenciam tudo. Dicionário completo de colunas e conceitos: [docs/dicionario-de-dados.md](docs/dicionario-de-dados.md).

---

## Exemplos de perguntas

**Consulta direta**, respondida em segundos:
- *"Quais wards concentram mais colisões graves com pedestres em 2025?"*
- *"Como evoluíram os atrasos do metrô da TTC por mês, e quais as causas mais frequentes?"*
- *"Onde estão os estabelecimentos com mais infrações no DineSafe?"*

**Estudo**, com triagem, plano, prévia e aprovação:
- *"Furtos de bicicleta acompanham a oferta de bicicletários por ward?"*
- *"Há mais colisões graves perto de zonas escolares com placas de velocidade do que o acaso explica?"*
- *"Alvarás de construção antecedem cortes de vala no mesmo trecho? Com quantos meses de defasagem?"*

**Reformulada ou recusada**, com a explicação:
- *"Os radares de velocidade causam menos acidentes?"* (pergunta causal; a plataforma oferece a versão associativa)
- *"Qual o custo por m² dos alvarás?"* (não há área nos dados)

---

## Destaques de engenharia

| Área | O que foi construído |
| :--- | :--- |
| **Guardrails no banco** | SQL da IA numa sessão DuckDB somente leitura, com acesso externo desligado e configuração travada, tempo e linhas limitados. Números citados na resposta são conferidos contra as saídas das ferramentas; o contexto entre perguntas é assinado com HMAC |
| **Estatística defensável** | Coocorrência espaço-temporal, defasagem (lead-lag), correlação e anomalias, todos contra o acaso por permutação com semente fixa. Correção de comparações múltiplas acumulada na sessão, para que testar hipóteses até uma "dar certo" não funcione |
| **Generative UI** | Cada ferramenta do agente tem um componente React: mapa de células H3, mapa de pontos, série temporal, ranking, KPIs, tabela. Grade de dados com filtro avançado, perfil de coluna e consulta reproduzível |
| **Engenharia de dados** | Ingestão em Python, uv e DuckDB (`spatial`, `h3`) orquestrada pelo GitHub Actions, diária e por evento, idempotente por impressão digital, com testes de dados. O banco é publicado versionado e o servidor troca de versão sem novo deploy |
| **Resiliência de LLM** | Cadeia de modelos via OpenRouter com reserva automática entre grupos (modelo fora do catálogo, cota, crédito), filtro por janela de contexto e orçamento diário para modelos pagos |
| **Qualidade** | Testes unitários e de limites do banco (node:test, pytest), avaliação da triagem em 34 perguntas, inclusive perguntas ruins, em três idiomas, e exatidão numérica contra gabaritos (pass^k) |
| **Custo zero** | Vercel Hobby, dataset público no Hugging Face e modelos gratuitos por padrão (ADR-001) |

---

## Arquitetura

```
open.toronto.ca (CKAN) ──► Lakehouse no Hugging Face (Parquet: silver, gold, camada Study)
                                   │  repository_dispatch ao publicar + cron diário
                                   ▼
             GitHub Actions: manifestos YAML ─► ELT em SQL ─► eixos H3 / ward / trecho / mês
                             testes de dados ─► publicação versionada do arquivo DuckDB
                                   │
                                   ▼
             Vercel (Next.js 16): /api/chat ── agente (AI SDK) ── ferramentas tipadas (Zod)
                                   │                          └──► DuckDB somente leitura
                                   ▼
             Interface: estudo | chat | painel (Mapa, Dados, Artefatos, Caderno)
```

Cada camada, fluxo e decisão está detalhada em [README_HOW_IT_WORKS.md](README_HOW_IT_WORKS.md).

| Camada | Tecnologias |
| :--- | :--- |
| Ingestão | Python 3.12, uv, DuckDB (`spatial`, `h3`, `httpfs`), JSON Schema, pytest, GitHub Actions |
| Backend | Next.js 16 (App Router), TypeScript estrito, `@duckdb/node-api`, Zod |
| IA | Vercel AI SDK 7, OpenRouter, provedor compatível com OpenAI (NVIDIA) como reserva |
| Frontend | React 19, Tailwind CSS 4, Recharts, MapLibre GL, h3-js; interface em pt, en e fr |

---

## Como rodar

Pré-requisitos: Node.js 24 e Python 3.12 com [uv](https://docs.astral.sh/uv).

```bash
npm ci
cp .env.example .env.local     # OPENROUTER_APIKEY e OPENROUTER_LLM_MODEL_001..004
uv sync
npm run ingest:build           # gera data/toronto.duckdb a partir do lakehouse
npm run dev                    # http://localhost:3000
```

| Comando | Função |
| :--- | :--- |
| `npm run test:unit` | Regras do Analista, estatística, roteamento, reserva de modelos, i18n |
| `npm run test:db` | Limites do banco e ferramentas do agente contra o DuckDB real |
| `npm run ingest:test` | Testes da ingestão: manifestos, núcleo, testes de dados |
| `npm run eval` | Vereditos da triagem em 34 perguntas, em pt, en e fr |
| `npm run eval:golden -- URL --runs 3` | Exatidão numérica contra gabaritos calculados no banco |

---

## Documentação

| Documento | Conteúdo |
| :--- | :--- |
| [Como funciona](README_HOW_IT_WORKS.md) | Camadas, fluxos, segurança, estatística e testes em detalhe |
| [PRD](PRD_Toronto-Generative-UI.md) e [Roadmap](Roadmap_Toronto-Generative-UI.md) | Requisitos, critérios de aceite, fases e próximos passos |
| [ADR-001](docs/adr/001-banco-analitico.md) e [ADR-002](docs/adr/002-fontes-study-sob-demanda.md) | Banco analítico e fontes carregadas sob demanda |
| [Dicionário de dados](docs/dicionario-de-dados.md) | Colunas, tipos e conceitos, gerado dos manifestos |

---

## Licença

Código: [MIT](LICENSE). Dados: [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/), via [open.toronto.ca/catalogue](https://open.toronto.ca/catalogue/).
