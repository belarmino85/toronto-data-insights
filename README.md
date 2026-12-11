# toronto-data-insights

Plataforma de exploração de dados abertos de Toronto.

# Toronto Generative UI

Plataforma de cruzamento de fontes múltiplas sobre dados abertos de Toronto, com IA analista.

---

## O que faz

Você conversa em português e a plataforma cruza fontes de dados municipais para encontrar relações entre elas, respondendo com componentes visuais interativos.

- **Eixos comuns.** Cada dataset se liga uma vez a espaço (célula H3, ward, trecho de via), tempo e ativo urbano. Qualquer fonte cruza com qualquer outra.
- **Adicionar um dataset é escrever um manifesto.** Sem código novo de cruzamento.
- **IA analista.** Antes de qualquer estudo, a IA avalia se a pergunta faz sentido e se os dados a sustentam, propõe um plano, mostra uma prévia em amostra e só executa o estudo completo com a sua aprovação.
- **Revisão crítica.** Todo resultado passa por checagens estatísticas (acaso, normalização, comparações múltiplas) e mostra o nível de confiança. A plataforma nunca afirma causa.
- **Feed de descobertas.** A cada atualização dos dados, a plataforma procura coocorrências, defasagens e anomalias sozinha.
- **Um componente por ferramenta; drill-down sem IA; o banco impõe os limites.**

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

Consulta direta (resposta imediata):
- *"Quais concessionárias têm mais cortes de vala na Ward 10?"*
- *"Onde há cortes de vala programados na Exbury Rd?"*

Estudo (triagem, plano, prévia e aprovação):
- *"Cortes de vala acontecem em vias recém-recapeadas mais do que o acaso explica?"*
- *"Alvarás de construção antecedem cortes de vala das concessionárias? Com quantos meses?"*
- *"Quais wards fugiram do padrão de cortes de vala neste mês?"*

Perguntas que o analista reformula ou recusa, explicando por quê:
- *"Pontes causam cortes de vala?"* (causal sem mecanismo)
- *"Qual o custo por m² dos alvarás?"* (não há área nos dados)

---

## Stack

- **Fonte:** Hugging Face Hub (Parquet)
- **Ingestão:** GitHub Actions, disparada pelo lakehouse ao publicar + cron de segurança; ELT em SQL; eixos comuns (H3, ward, trecho, mês) gerados a partir dos manifestos
- **Banco:** DuckDB (arquivo gerado na ingestão) ou MotherDuck, conforme ADR-001 (custo zero)
- **Frontend:** Next.js (App Router) + TypeScript + Tailwind + shadcn/ui + assistant-ui
- **IA:** Vercel AI SDK + OpenRouter (modelos gratuitos com fallback)
- **Visualização:** shadcn/ui charts (Recharts) + MapLibre ou Leaflet
- **Hospedagem:** Vercel (Hobby)

---

## Documentação

- [PRD_Toronto-Generative-UI.md](PRD_Toronto-Generative-UI.md) — requisitos, núcleo de dados, módulo Analista, descobertas e segurança
- [Roadmap_Toronto-Generative-UI.md](Roadmap_Toronto-Generative-UI.md) — cronograma de 10 semanas e entregáveis

---

## Acesso

Repositório privado até o lançamento de uma versão funcional.
