<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Toronto Generative UI — guia para agentes de código

Plataforma de cruzamento de fontes múltiplas sobre dados abertos de Toronto, com IA analista.
Leia o [PRD](PRD_Toronto-Generative-UI.md) e o [Roadmap](Roadmap_Toronto-Generative-UI.md) antes de mudanças de arquitetura.

## Regras do projeto

1. **O banco impõe os limites, não o prompt.** Todo SQL vindo da IA roda numa sessão DuckDB somente leitura, com acesso externo desligado e travado (`enable_external_access = false`, `lock_configuration = true`), tempo e linhas limitados. Nunca relaxe isso para "fazer funcionar".
2. **Nenhum estudo sem triagem e prévia.** Perguntas que pedem associação, causa ou previsão passam pelo módulo Analista (`lib/analyst/`): triagem, plano, prévia em amostra, aprovação do usuário, execução, revisão crítica.
3. **Nunca linguagem causal** nos resultados. Níveis permitidos: Descritivo, Associação fraca, Associação consistente.
4. **Um componente por ferramenta.** Cada ferramenta em `lib/tools/<nome>.ts` tem um componente em `components/tools/` registrado com o mesmo nome.
5. **Datasets entram por manifesto** (`catalog/datasets/<nome>.yml`, validado por `catalog/schema.json`), com os textos em inglês e francês no bloco `i18n`. Não escreva cruzamentos par a par; use os eixos comuns (H3 res. 9, ward, `centreline_id`, mês).
6. **Custo zero.** Nada de serviço pago (ADR-001).
7. **Dados pessoais:** colunas listadas em `drop_columns` dos manifestos nunca são carregadas.
8. Sem emojis em código, commits e documentação.

## Estrutura

| Pasta | Conteúdo |
| :--- | :--- |
| `app/` | Next.js (App Router): páginas e rotas `/api/*` |
| `components/tools/` | Componentes React das ferramentas do agente |
| `components/layout/` | Barra lateral esquerda (fontes, recorte, modo) e ícones |
| `lib/db/` | Conexão DuckDB travada e helpers de consulta |
| `lib/tools/`, `lib/queries/` | Ferramentas do agente e consultas prontas |
| `lib/analyst/` | Triagem, plano, prévia, revisão crítica, regras de apresentação |
| `catalog/` | Esquema e manifestos de datasets; mapas de normalização (`maps/`) |
| `ingestion/` | Pipeline Python (uv + DuckDB) que gera `data/toronto.duckdb` a partir do Hugging Face |
| `db/` | SQL versionado usado pela ingestão |
| `eval/` | Perguntas de avaliação (incluindo perguntas ruins) e vereditos esperados |
| `docs/adr/` | Decisões de arquitetura |

## Comandos

```bash
npm ci                     # dependências do app
npm run dev                # http://localhost:3000
npm run lint
npm run test:db            # limites do banco e ferramentas do agente (node:test; requer data/toronto.duckdb; roda no CI)
npm run test:unit          # regras do Analista (triagem, plano, apresentação, roteamento), sem banco
npm run eval [-- URL] [-- --lang en|fr]  # vereditos da triagem nas 34 perguntas de eval/questions(.en|.fr).yml (usa a cota da OpenRouter)
node scripts/eval-chat.mjs [URL]  # avaliação das perguntas diretas contra um deploy (usa a cota da OpenRouter)
node scripts/eval-study.mjs [URL] [--only q11]  # estudos: triagem -> plano -> prévia -> execução contra um deploy (usa a cota da OpenRouter)
npm run golden:answers     # gabaritos numéricos de eval/golden.yml no banco local (DuckDB em Python, somente leitura)
npm run eval:golden [-- URL --runs 3]  # exatidão e pass^k contra um deploy com o mesmo banco (usa a cota da OpenRouter)
npm run events:summary -- logs.txt     # resumo dos eventos chat_turn e feedback de logs exportados; sai com 2 acima de 80% de DAILY_BUDGET_USD
uv sync                    # dependências da ingestão (pyproject.toml na raiz)
npm run ingest:test        # testes da ingestão (uv run python -m pytest -q)
npm run ingest:validate    # valida manifestos, inclusive colunas na fonte
npm run ingest:build       # gera data/toronto.duckdb (núcleo + testes de dados; falha se algum teste falhar)
```

Use `python -m pytest`, não o executável `pytest`: nesta máquina o Controle de Aplicativos do Windows bloqueia executáveis e binários nativos do ambiente virtual. Pelo mesmo motivo, as extensões `spatial`/`h3` e o binário do DuckDB para Node não carregam localmente; o workflow `phase1-poc.yml` roda tudo no Linux (ver `docs/adr/001-banco-analitico.md`).

## Configuração e segredos

- Variáveis em `.env.example` (só nomes). Os valores ficam em `.env.local`, que não vai para o git.
- LLM: OpenRouter (`OPENROUTER_APIKEY`). Use `OPENROUTER_LLM_MODEL_001` a `004` **nessa ordem**, passando ao seguinte quando o anterior falhar.
- `vercel env pull`, `vercel link` e `vercel blob create-store` **sobrescrevem** `.env.local` e apagam as chaves da OpenRouter. Antes de rodá-los, guarde as chaves; prefira `vercel env pull .env.vercel.local`.
- Deploy: projeto `toronto-data-insights` no time Vercel ARXEN (Hobby). Banco num dataset público do Hugging Face (`DUCKDB_BASE_URL`, publicado pela ingestão com o segredo `HF_TOKEN`; ADR-001, A3); o Blob `toronto-db` foi suspenso por cota em 13/12/2026. Ligado ao GitHub: push em `main` publica em produção; outros branches geram prévias.
- Commits precisam ter como autor um e-mail ligado à conta GitHub `belarmino85` (este repositório usa o endereço `noreply` do GitHub em `git config --local`); sem isso o plano Hobby bloqueia o deploy.

## Fonte de dados

`hf://datasets/belarminodrive/toronto-infrastructure-lakehouse/` (público, sem token), publicado pelo repositório `toronto-infrastructure-lakehouse`.
