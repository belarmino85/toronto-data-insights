# ADR-001 — Banco analítico

**Status:** Proposto — opção A medida no Linux; falta medir A2 (download no cold start) num deploy de teste na Vercel
**Data:** 11 de dezembro de 2026
**Restrição do responsável:** custo zero (decidido em 11/12/2026). ClickHouse Cloud e qualquer opção paga estão descartados.

## Contexto

A plataforma precisa de um banco analítico para consultas de leitura sobre cerca de 900 mil linhas de 8 tabelas (5 de fatos e 3 de referência), mais as tabelas do núcleo (eventos, sinais, normalizadores) a partir da Fase 2. Toda consulta vinda da IA roda com limites impostos pelo banco (PRD seção 11). Restam duas opções de custo zero:

- **A.** Arquivo DuckDB gerado pela ingestão e lido pela função da Vercel.
- **B.** MotherDuck Lite (10 GB de armazenamento e 10 horas de computação por mês).

## Medições da Fase 1

Build local (Windows, DuckDB 2.0.1, sem a etapa geo):

| Medida | Valor |
| :--- | ---: |
| Linhas carregadas | 892.214 (8 tabelas) |
| Alvarás após manter só a revisão mais recente | 164.331 (de 185.222 linhas) |
| Arquivo antes da compactação | 125,6 MB |
| **Arquivo após compactação** (`COPY FROM DATABASE`) | **88,4 MB** |
| Tempo de build (download do Hugging Face incluído) | 30 s |
| Maiores colunas | geometria de `toronto_centreline` (~20 MB), geometria de `address_points` (~12 MB), `description` dos alvarás (~10 MB) |

Pacote da função (opção A):

| Componente | Tamanho |
| :--- | ---: |
| Binário DuckDB para Linux (`@duckdb/node-bindings-linux-x64`, descompactado) | 97,0 MB |
| Banco | 88,4 MB |
| **Subtotal antes do Next.js e do código** | **185,4 MB** de 250 MB |

Linux (CI, workflow `phase1-poc.yml`, execução de 11/12/2026, banco embutido — opção A):

| Medida | Valor |
| :--- | ---: |
| Build do banco no Linux, com spatial + h3 | 9,3 s; 88,6 MB após compactação |
| Teste das extensões geo | 50.000 pontos → 2.622 células H3 res. 9 em 0,03 s |
| Testes de limites do banco (`npm run test:db`) | 16 de 16 passando |
| **Pacote standalone total** | **214 MB** de 250 MB |
| ├ Binário DuckDB (`libduckdb.so` + `duckdb.node`) | 93 MB |
| ├ Banco | 85 MB |
| └ Next.js | 15 MB |
| Do início do processo até a primeira resposta de `/api/health` | 647 ms |
| Primeira requisição (abre o banco + consulta) | 34 ms (consulta: 4 ms) |
| Requisição seguinte | 5 ms (consulta: 2 ms) |

Achado do CI: o rastreamento de arquivos do Next.js inclui `duckdb.node`, mas **não** a `libduckdb.so` (96,5 MB) que ele carrega em tempo de execução. Sem a entrada em `outputFileTracingIncludes` (`next.config.ts`), a função quebra na Vercel. O workflow agora falha se `/api/health` não responder.

## Análise

1. **A opção A funciona e é rápida, mas não tem folga.** O pacote medido tem 214 MB de 250 MB. Sobram 36 MB para as dependências das próximas fases (AI SDK, assistant-ui, mapas) e para as tabelas de eventos e sinais da Fase 2, que devem somar dezenas de MB. O limite será atingido na Fase 2.
   O desempenho não é o problema: abrir o banco e responder leva dezenas de milissegundos.
2. **Embutir o banco no pacote também obriga um novo deploy a cada ingestão** (até 3 vezes por dia), o que consome cota de builds da Vercel.
3. **Variante A2 — banco baixado no cold start.** A ingestão publica o arquivo `.duckdb` como artefato (ex: um repositório de dataset próprio no Hugging Face ou um GitHub Release). A função baixa o arquivo para `/tmp` (limite de 512 MB) na primeira requisição e reutiliza enquanto a instância vive. Vantagens: o pacote fica com só o binário (~100 MB); a atualização dos dados não exige deploy; o banco pode crescer até ~400 MB. Custo: alguns segundos a mais no cold start, a medir.
4. **Redução de tamanho disponível:** pontos podem guardar latitude e longitude em vez de GeoJSON em texto; colunas de texto longo que o agente não usa (`description`) podem ficar fora da tabela principal.

## Decisão proposta

Adotar **A2** (arquivo DuckDB baixado no cold start), mantendo **B (MotherDuck)** como alternativa com o mesmo SQL. Critérios de aceite, a medir no CI e num deploy de teste na Vercel:

- cold start total (download + abertura + primeira consulta) ≤ 5 s;
- consulta quente da rota de saúde ≤ 300 ms;
- todos os testes de limites (`npm run test:db`) passando no Linux.

Se A2 falhar no cold start, testar B.

## Observação sobre o ambiente de desenvolvimento

Na máquina de desenvolvimento (Windows com Controle de Aplicativos), as extensões nativas do DuckDB (`spatial`, `h3`) e o binário do DuckDB para Node (`duckdb.node`) são bloqueados (erro 4551). O DuckDB do Python funciona. Por isso:

- `ingestion/build_db.py` segue sem a etapa geo localmente e exige `--require-geo` no CI;
- os testes de limites do banco e a medição do pacote rodam no GitHub Actions (Linux), que é o ambiente real da ingestão e da Vercel.
