# ADR-001 — Banco analítico

**Status:** Aceito — A3 (banco baixado de um dataset público do Hugging Face no cold start), desde 13/12/2026; substitui A2 (Blob privado da Vercel), medido num deploy de teste em 11/12/2026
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

Vercel (deploy de teste, plano Hobby, região `iad1`, opção A2 — banco num Blob store privado na mesma região, baixado para o diretório temporário no primeiro acesso da instância):

| Medida | Valor |
| :--- | ---: |
| Pacote da função | sem o banco (85 MB a menos que na opção A); build e deploy concluídos sem aviso de tamanho |
| Envio do banco ao Blob (88,4 MB, da máquina local) | 13,8 s |
| **Primeiro acesso (cold start)**, medido no cliente | **4,0 s** |
| ├ Download do banco do Blob | 2,4 s (~37 MB/s) |
| └ Download + abertura + consulta, no servidor | 2,9 s |
| Requisições seguintes, no servidor | 4–5 ms (consulta: 2 ms) |
| Requisições seguintes, no cliente (Brasil → `iad1`) | ~0,4 s, quase tudo latência de rede |
| Segundo deploy: primeiro acesso no cliente / download | 3,2 s / 2,0 s (88.354.816 bytes) |

Fase 2 (núcleo de dados: events, event_cells, signals, normalizers): o banco passou de 88,4 MB para **105,1 MB**, mesmo com os pontos guardando lat/lon no lugar do GeoJSON. Por tabela: `toronto_centreline` 22,8 MB (geometria GeoJSON), `address_points` 20,4 MB, alvarás 18,4 MB, `signals` 10,2 MB (996 mil linhas), `events` 8,4 MB. A publicação passou a usar versões com nome próprio e o ponteiro `db/current.json` (`scripts/blob-db.mjs`); envio de 105 MB em 20,6 s.

Os dois critérios de aceite foram atendidos: cold start de 4,0 s (limite 5 s) e consulta quente de 5 ms (limite 300 ms). A folga do cold start é pequena: o banco não pode crescer muito sem as reduções de tamanho do item 4 da análise.

## Análise

1. **A opção A funciona e é rápida, mas não tem folga.** O pacote medido tem 214 MB de 250 MB. Sobram 36 MB para as dependências das próximas fases (AI SDK, assistant-ui, mapas) e para as tabelas de eventos e sinais da Fase 2, que devem somar dezenas de MB. O limite será atingido na Fase 2.
   O desempenho não é o problema: abrir o banco e responder leva dezenas de milissegundos.
2. **Embutir o banco no pacote também obriga um novo deploy a cada ingestão** (até 3 vezes por dia), o que consome cota de builds da Vercel.
3. **Variante A2 — banco baixado no cold start.** A ingestão publica o arquivo `.duckdb` como artefato (ex: um repositório de dataset próprio no Hugging Face ou um GitHub Release). A função baixa o arquivo para `/tmp` (limite de 512 MB) na primeira requisição e reutiliza enquanto a instância vive. Vantagens: o pacote fica com só o binário (~100 MB); a atualização dos dados não exige deploy; o banco pode crescer até ~400 MB. Custo: alguns segundos a mais no cold start, a medir.
4. **Redução de tamanho disponível:** pontos podem guardar latitude e longitude em vez de GeoJSON em texto; colunas de texto longo que o agente não usa (`description`) podem ficar fora da tabela principal.

## Decisão

Adotar **A2**, mantendo **B (MotherDuck)** como alternativa com o mesmo SQL. O arquivo fica num Blob store privado da Vercel ligado ao projeto (`DUCKDB_BLOB_PATHNAME`); a credencial é injetada pela Vercel e nunca passa pelo código. Atualizar os dados passa a ser enviar um arquivo novo ao Blob, sem novo deploy. Uma instância que já baixou o arquivo segue com a versão antiga até ser reciclada; a Fase 2 deve versionar o nome do arquivo para trocas controladas.

Limites do plano Hobby a observar: cada cold start transfere o banco inteiro do Blob. Se a cota mensal de transferência do Blob ficar apertada, a alternativa é B.

Critérios de aceite (atendidos na medição acima):

- cold start total (download + abertura + primeira consulta) ≤ 5 s;
- consulta quente da rota de saúde ≤ 300 ms;
- todos os testes de limites (`npm run test:db`) passando no Linux.

Se A2 falhar no cold start, testar B.

## Revisão de 13/12/2026: A2 para A3

**O que aconteceu.** Em 13/12/2026 o Blob store `toronto-db` foi suspenso pela Vercel (status
"Suspended", cobrança "Inactive") e toda consulta passou a falhar com `403 Forbidden`. O risco
estava previsto acima: cada cold start transfere o banco inteiro (cerca de 105 MB), e um dia de
deploys, avaliações e prévias basta para esgotar a cota de transferência do plano Hobby. Pagar o
plano contraria o custo zero.

**Decisão.** A3 é a variante de A2 que esta seção já citava: a ingestão publica o banco num
dataset **público** do Hugging Face (`scripts/hf_db.py`, repositório `HF_DB_REPO`, padrão
`belarminodrive/toronto-data-insights-db`) e a função o baixa por HTTPS, sem token, a partir de
`DUCKDB_BASE_URL`. Ponteiro `db/current.json`, nomes versionados, releitura a cada 15 minutos,
duas versões anteriores mantidas e o disco temporário seguem iguais a A2. O ponteiro e o arquivo
novo entram no mesmo commit, então o ponteiro nunca aponta para um arquivo incompleto.

**Por que público é aceitável.** O banco só tem dados abertos da prefeitura de Toronto, já
públicos no portal e no lakehouse, sem as colunas listadas em `drop_columns`. Nada nele exige
sigilo; a mesma origem já serve a camada Study (ADR-002).

**Alternativas descartadas.** GitHub Release: o repositório é privado, e baixar o anexo exigiria
um token no servidor. Banco dentro do pacote da função: obriga deploy a cada atualização e rodar a
ingestão no build da Vercel. MotherDuck (B): outro serviço, com cota própria.

**Credenciais.** Leitura sem credencial. A publicação usa `HF_TOKEN` (escrita no namespace do
dataset) como segredo do GitHub Actions; nunca vai para a Vercel. O Blob fica como alternativa
configurável (`DUCKDB_BLOB_PATHNAME`), usado só se `DUCKDB_BASE_URL` não estiver definido.

## Observação sobre o ambiente de desenvolvimento

Na máquina de desenvolvimento (Windows com Controle de Aplicativos), as extensões nativas do DuckDB (`spatial`, `h3`) e o binário do DuckDB para Node (`duckdb.node`) são bloqueados (erro 4551). O DuckDB do Python funciona. Por isso:

- `ingestion/build_db.py` segue sem a etapa geo localmente e exige `--require-geo` no CI;
- os testes de limites do banco e a medição do pacote rodam no GitHub Actions (Linux), que é o ambiente real da ingestão e da Vercel.
