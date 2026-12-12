# ADR-002: Fontes da camada Study carregadas sob demanda

**Status:** Aceito e implantado em 12/12/2026 (fase M5, parte de dados)
**Data:** 12 de dezembro de 2026
**Relacionado:** [ADR-001](001-banco-analitico.md) (banco curado no Blob), [proposta da mesa de estudo](../proposta-mesa-de-estudo.md)

## Contexto

O lakehouse (`toronto-infrastructure-lakehouse`) passou a publicar a camada Study: 127 datasets em `study/<nome>.parquet`, com lat/lon, H3 res. 9, ward e período já calculados, contatos removidos e um `study/manifest.json` com linhas, cobertura e período de cada um. São 841 MB no total. O banco curado do app (ADR-001) tem 105 MB e 5 fontes de fato; o disco da função da Vercel tem 512 MB.

Duas perguntas:

1. Como levar essas fontes ao estudo sem baixar tudo em cada cold start?
2. Qual catálogo manda: os manifestos do app (regra 5) ou o manifesto do lakehouse?

## Medições (Vercel, iad1, prévia de 12/12/2026)

Cinco arquivos Study baixados em paralelo do Hugging Face e carregados no DuckDB:

| Conjunto | Parquet | Tabelas em memória | Arquivo em `/tmp` reaberto somente leitura | Views sobre os parquet |
| :--- | ---: | :--- | :--- | :--- |
| Fontes atuais | 18 MB | 1,0 s; 177 MB de memória | 1,9 s; arquivo de 33 MB | não medido |
| Médio (alvarás encerrados, bombeiros, colisões, crimes, licenças) | 83 MB | 3,4 s; **983 MB** de memória | 10,0 s; arquivo de 166 MB | **1,1 s**; memória estável |
| Pior caso (SolarTO, bordas de via, lotes, calçadas, árvores) | 344 MB | falha por memória | falha por falta de disco | **2,6 s**; ~200 MB de pico |

Em todas as formas, `read_csv('/etc/passwd')` depois da trava foi bloqueado.

Concordância do ward entre o banco curado (cruzamento espacial na ingestão) e a camada Study (coluna da fonte ou endereço oficial mais frequente na célula), nos registros com ward nas duas:

| Fonte | Igual |
| :--- | ---: |
| Cortes de vala | 97,9% |
| Alvarás ativos | 96,2% |
| Recapeamento | 99,7% |
| Pontes | 100% (a camada Study localiza mais 163 pontes) |

## Decisão

1. **Banco curado continua o núcleo.** As 5 fontes curadas seguem no banco do CI, com manifesto, dicionário revisado e testes de dados. A concordância do ward não justifica trocar o método delas.
2. **Fontes Study entram por manifesto, o do lakehouse.** Cada dataset de `study/manifest.json` que o banco curado não tem vira uma fonte automática no catálogo (`origin: "study"`): métrica `registros`, eixos do lakehouse, ressalvas de cobertura geradas da própria ficha e até 5 dimensões automáticas (texto com 2 a 40 categorias, preenchido em metade das linhas). O manifesto é validado: nome em `[a-z0-9_]`, arquivo exatamente `study/<nome>.parquet`; o resto é descartado. Isso mantém a regra 5: nenhum cruzamento par a par, só eixos comuns.
3. **Carga sob demanda como views.** Ao escolher uma fonte Study, o servidor baixa o arquivo para `/tmp/tdi-study` (orçamento de 360 MB, menos usadas saem primeiro) e monta um banco do estudo em memória:
   1. anexa o banco curado somente leitura e o espelha no esquema principal;
   2. cria uma view por fonte Study, sem colunas pessoais (defesa em profundidade, regra 7), com identificador de linha estável (`file_row_number`);
   3. estende `events` e `signals` com as linhas dessas fontes, no formato do núcleo, de modo que `rank_by`, `trend_over_time`, `show_on_map`, `show_points`, `kpi_summary` e `query_data` funcionam sem mudança;
   4. só então trava: `allowed_directories` restrito ao diretório da camada Study, `enable_external_access = false`, `lock_configuration = true`.
4. **Sem fontes escolhidas, só as curadas.** O modelo não vê 127 fontes de uma vez; as automáticas entram quando o usuário as põe no estudo.

## Consequências

- O SQL do modelo continua limitado a uma instrução SELECT, com tempo e linhas limitados (regra 1). A diferença para o banco curado é que a instância do estudo é em memória e não abre em `READ_ONLY`; nenhuma escrita passa pela checagem de instrução, e a trava de configuração vale para a instância inteira.
- Dentro do diretório permitido, o SQL do modelo pode ler os parquet da camada Study diretamente. São dados públicos, já sem contatos no lakehouse; a remoção de colunas pessoais na view é uma segunda barreira, não a única.
- Fontes automáticas não têm dicionário de colunas revisado nem testes de dados no app: a ficha diz isso e a triagem herda as ressalvas de cobertura.
- Cinco fontes grandes somadas podem passar do orçamento de disco: o servidor recusa com mensagem para tirar uma fonte grande.
- Download do Hugging Face não usa a cota de transferência do Blob da Vercel.
