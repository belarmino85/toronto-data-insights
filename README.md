# toronto-data-insights

Plataforma de exploração de dados abertos de Toronto.

# Toronto Generative UI

Interface generativa de consultas cruzadas sobre dados abertos da cidade de Toronto.

---

## O que faz

Você digita uma pergunta em português e a aplicação responde com **componentes visuais interativos** (ranking, série temporal, mapa, KPIs ou tabela) dentro do chat.

- **Um componente por ferramenta.** O modelo de IA escolhe a ferramenta e os parâmetros; o componente de mesmo nome desenha o resultado. A IA não gera HTML.
- **SQL livre como plano B.** Perguntas fora das ferramentas prontas viram um `SELECT` com especificação de gráfico e autocorreção.
- **Drill-down sem IA.** Clicar num item do gráfico abre os registros por trás dele direto do banco.
- **Cruzamento de fontes.** Recapeamento × cortes de vala, pontes × obras próximas, alvarás × cortes por ward, calculados na ingestão.
- **O banco impõe os limites.** Somente leitura, sem acesso externo, tempo e linhas limitados.

---

## Dados

Fonte: dataset público [`belarminodrive/toronto-infrastructure-lakehouse`](https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse) no Hugging Face, publicado até 3 vezes por dia pelo repositório `toronto-infrastructure-lakehouse`.

| Tabela | Linhas (dez/2026) | Uso principal |
| :--- | ---: | :--- |
| `building_permits_active` | 185.222 | Alvarás, custo estimado, construtoras |
| `utility_cut_permits` | 88.927 | Cortes de vala, concessionárias |
| `road_resurfacing` | 1.588 | Recapeamento planejado (geometria) |
| `bridge_structures` | 1.829 | Pontes, condição estrutural |
| `capital_projects` | 46 | Macro-obras (sem localização) |
| `address_points`, `intersection_file`, `toronto_centreline` | — | Georreferência e wards |
| `road_reconstruction`, `road_restrictions`, `sewer_trunk` | — | Contexto para cruzamentos |

Detalhes, chaves de ligação e regras de limpeza: seção 9 do PRD.

---

## Exemplos de perguntas

- *"Quais concessionárias têm mais cortes de vala na Ward 10?"*
- *"Qual o custo total estimado dos alvarás emitidos em 2026, por ward?"*
- *"Onde há cortes de vala programados na Exbury Rd?"*
- *"Quais pontes estão em estado Poor e quando é a próxima inspeção?"*
- *"Quais vias com recapeamento planejado para 2026–2027 têm cortes da Enbridge previstos no mesmo trecho?"* (cruzamento)
- *"Quais pontes em estado Poor ficam perto de interceptores de esgoto ou de obras de reconstrução viária?"* (cruzamento)
- *"Quais vias de recapeamento ativo estão com interdição hoje?"* (cruzamento)

---

## Stack

- **Fonte:** Hugging Face Hub (Parquet)
- **Ingestão:** GitHub Actions, disparada pelo lakehouse ao publicar + cron de segurança; ELT em SQL
- **Banco:** DuckDB (arquivo gerado na ingestão) ou MotherDuck, conforme ADR-001
- **Frontend:** Next.js (App Router) + TypeScript + Tailwind + shadcn/ui + assistant-ui
- **IA:** Vercel AI SDK + OpenRouter (modelos gratuitos com fallback)
- **Visualização:** shadcn/ui charts (Recharts) + MapLibre ou Leaflet
- **Hospedagem:** Vercel (Hobby)

---

## Documentação

- [PRD_Toronto-Generative-UI.md](PRD_Toronto-Generative-UI.md) — requisitos, arquitetura, segurança, dados e perguntas de referência
- [Roadmap_Toronto-Generative-UI.md](Roadmap_Toronto-Generative-UI.md) — cronograma de 8 semanas e entregáveis

---

## Acesso

Repositório privado até o lançamento de uma versão funcional.
