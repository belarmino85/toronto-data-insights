# Proposta: layout em três colunas e seleções salvas

## 1. Diagnóstico do layout anterior

O app era uma coluna central (`max-w-4xl`) com um cabeçalho que acumulava tudo, e o painel do estudo abria ao lado.

| Problema | Onde | Efeito |
| :--- | :--- | :--- |
| Cabeçalho com 9 controles de natureza diferente: perfil, modelo, idioma, tema, abas do painel, região, período, fontes, catálogo | `ChatApp` | Sem hierarquia: o que configura o estudo tem o mesmo peso do que troca o tema |
| Fontes do estudo numa linha de chips pequena, com o aviso "nenhuma escolhida" em texto cinza | `FontesBar` | O usuário não percebe que Dados, Mapa e os estudos dependem dela |
| Período num `select` com anos fechados | `RecorteBar` | Não dá para pedir "mar/2021 a ago/2024"; o intervalo só aparecia se viesse da URL |
| Perfis Simples, Analista e Cientista sem explicação, só um `title` | `PersonaSwitch` | A escolha é às cegas |
| Seletor de modelo no cabeçalho, ao lado do idioma | `ChatApp` | Compete com os controles do estudo; é informação de contexto, não de configuração |
| Etapas internas (catálogo lido, triagem "Responder direto", ferramentas em andamento) com o mesmo peso das respostas | `ToolPart` | A resposta fica abaixo de cartões operacionais |
| Painel do estudo fecha por inteiro e só tem duas larguras fixas | `StudyPanel` | Some a navegação entre Mapa, Dados, Artefatos e Caderno; a largura não se ajusta à tela |
| Filtros da aba Dados vivem só enquanto a aba está aberta e não chegam ao chat | `Tabela` | Não há como dizer à IA "use exatamente estes registros" |

## 2. Nova distribuição

```
+----------------+------------------------------------+--------------------+--+
| BARRA ESQUERDA | CHAT                               | PAINEL (redimens.) |T |
|  marca         |                                    |  Mapa / Dados /    |R |
|  Nova conversa |  resposta, gráficos, tabelas,      |  Artefatos /       |I |
|  1 FONTES *    |  indicadores                       |  Caderno           |L |
|  2 RECORTE     |  [Processamento (n etapas)] fechado|                    |H |
|    região      |                                    |                    |O |
|    período <=> |  +------------------------------+  |                    |  |
|  3 MODO (i)    |  | prompt  @seleção             |  |                    |  |
|  ...           |  +------------------------------+  |                    |  |
|  tema | idioma |  recorte e fontes      modelo: x   |                    |  |
+----------------+------------------------------------+--------------------+--+
```

- **Barra esquerda** (`components/layout/Sidebar.tsx`): 18 rem, recolhe para um trilho de 3,5 rem e guarda a escolha. Os grupos seguem a ordem em que o estudo é montado: 1 Fontes, 2 Recorte, 3 Modo. Tema e idioma ficam fixos no rodapé, fora da rolagem. Em tela estreita, a barra abre por cima do chat.
- **Fontes** com destaque: cabeçalho numerado, contador `n/5` e o selo "Necessário para Dados, Mapa e estudos". Sem fonte, a caixa fica com borda de aviso e explica que o chat usa as fontes curadas.
- **Período** com controle deslizante de duas pontas, por mês, de jan/2016 ao mês atual. Os valores aparecem enquanto o controle se move e vão para a URL só ao soltar, para não disparar consultas a cada passo. Atalhos: Todo o período, 12 meses e o ano atual.
- **Modo** com controle segmentado e um botão "i" que abre uma tabela comparativa: profundidade, autonomia, operações e detalhe. O modo também passa a mudar o pedido ao modelo: resposta curta no Simples, método e limitações no Cientista.
- **Chat**: coluna de leitura com até 48 rem. O compositor é uma caixa de texto que cresce com o conteúdo (Enter envia, Shift+Enter quebra linha). Abaixo dela, à esquerda, o recorte e as fontes em vigor; à direita, o modelo em uso, discreto.
- **Etapas recolhidas**: em cada resposta, leitura do catálogo, triagem que liberou a pergunta e ferramentas em andamento ou com erro vão para um único "Processamento (n etapas)", fechado. Durante a resposta, a linha mostra a etapa atual. Continuam à vista o que pede ação ou é resultado: triagem que bloqueou a pergunta (traz alternativas), plano de análise (pede aprovação), resultados, gráficos, mapas e sugestões.
- **Painel direito** (`StudyPanel`): o trilho vertical com as quatro abas e seus contadores fica sempre visível na borda direita. O conteúdo abre à esquerda do trilho, com largura ajustável pela borda esquerda (mínimo de 20 rem; máximo que deixa ao chat pelo menos 26 rem). A largura fica guardada no navegador.

## 3. Seleções salvas

Uma seleção é o retrato de um filtro da aba Dados:

- **Conteúdo**: fonte, condições, região e período, o total de registros no momento de salvar e a versão do banco.
- **Imutável**: mexer no filtro depois não a altera. A grade indica se o que está na tela é um "Filtro temporário (não salvo)" ou a "Seleção salva X".
- **Ações**: salvar com nome, renomear, consultar (a grade abre em modo leitura com os critérios da seleção), excluir com confirmação e inserir no prompt.
- **No prompt**: `@` abre a lista das seleções; a escolhida entra entre aspas. As seleções citadas aparecem como etiquetas acima da caixa de texto. Cabem várias numa pergunta.
- **No servidor**:
  - Só as seleções citadas vão ao servidor, que revalida cada filtro contra o catálogo, como na aba Dados.
  - O modelo recebe a lista e usa a ferramenta `cross_selections`. Ela conta os registros de cada seleção por um eixo comum (ward, célula H3, mês ou trecho de via) e marca as chaves presentes em todas, ou seja, a interseção.
  - O recorte do topo não se aplica a uma seleção, que carrega o seu próprio.
  - Se a base mudou desde que a seleção foi salva, a resposta mostra o total de antes e o de agora.

O critério de correspondência entre fontes diferentes é o eixo comum, nunca o registro: alvarás e pontes não têm identificador compartilhado. "Constam nos dois conjuntos" vira "a mesma região, a mesma célula ou o mesmo mês tem registros nos dois". A resposta diz qual eixo usou.

## 4. Impacto

| Componente | Mudança |
| :--- | :--- |
| `ChatApp` | Vira a casca de três colunas; o cabeçalho sai |
| `FontesBar` | Lista vertical na barra; a ficha da fonte abre ao lado |
| `RecorteBar` | Região e período com controle deslizante (`PeriodRange`) |
| `PersonaSwitch` | Controle segmentado e explicação; o modo vai ao servidor (`perfil`) |
| `StudyPanel` | Trilho fixo, redimensionamento; sai o par alargar/estreitar |
| `Tabela` | Salvar, consultar e listar seleções; aviso de filtro temporário |
| `/api/chat` | Aceita `selecoes` e `perfil`; nova ferramenta `cross_selections` com o componente de mesmo nome |
| Prompt v5 | Regras para seleções e para o modo |

Nada muda no banco nem nos limites da sessão DuckDB: a ferramenta nova monta o SQL no servidor com os mesmos construtores da aba Dados, com parâmetros, em sessão somente leitura.

## Revisão de UX do catálogo ("Adicionar fonte")

Tarefa do usuário nesse ponto: escolher até 5 fontes prontas para o estudo. O catálogo tem 557
datasets do portal e 71 prontos para cruzar; a janela servia à exploração, mas pedia três passos
para adicionar (abrir, ler a ficha, clicar) e escondia metade dos filtros.

| Problema | Decisão |
| :--- | :--- |
| Dois caminhos para a mesma tarefa (lista curta na barra e "Catálogo completo") | "Adicionar fonte" abre direto o catálogo; a lista curta saiu |
| Adicionar exigia abrir a ficha | Botão "Adicionar" na própria linha quando o dataset tem um arquivo pronto; com vários, a ficha mostra cada um |
| Sem retorno do que já está no estudo | Faixa "No estudo: n de 5" com as fontes escolhidas, removíveis ali; botão "Concluir" |
| "Mais filtros" e "Avançado" fechados | Coluna fixa de filtros à esquerda, por grupo (disponibilidade, lentes, mais filtros, avançado); no celular, um "Filtros" recolhível |
| Busca ambígua | Placeholder "Buscar por palavra-chave" e uma linha que diz onde procura e que todas as palavras precisam aparecer |
| "Frequência" ambíguo | "Frequência de atualização" no filtro e na ficha |

Os prontos para cruzar já vêm primeiro na lista sem busca, por isso a janela não abre filtrada:
quem quer pedir um dataset ainda não ingerido não precisa desfazer nada. Fica para depois: foco
preso dentro da janela ao navegar por Tab (hoje Esc fecha, mas o Tab pode sair para a página).
