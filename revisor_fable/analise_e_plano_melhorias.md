# Análise crítica e plano de melhorias — Toronto Data Insights

**Data:** 13/12/2026
**Escopo:** repositório em `main` (commit `879ae2a`). Análise estática do código, dos manifestos, dos workflows, da documentação (PRD, Roadmap, ADR-001, ADR-002, estudo de jornada e custo, proposta da mesa de estudo) e dos resultados de avaliação em `eval/results/`. Nenhum arquivo do projeto foi alterado; nenhum teste foi executado contra produção.

## Documentos desta pasta

| Arquivo | Conteúdo |
| :--- | :--- |
| [analise_e_plano_melhorias.md](analise_e_plano_melhorias.md) | Este resumo: conclusões, prioridades, premissas e perguntas em aberto |
| [diagnostico.md](diagnostico.md) | Parte 1: diagnóstico por dimensão (arquitetura, custos, personas, fluência do chat, qualidade), com 39 achados `D-xx` e matriz de riscos |
| [plano_acao.md](plano_acao.md) | Parte 2: 26 iniciativas `P0`/`P1`/`P2`, cada uma com o que fazer, por que importa, como implementar e critério de sucesso; sequência por semana e painel de métricas |

---

## 1. Conclusão em uma página

**O que está certo e deve ser preservado.** O projeto resolveu os problemas que derrubam a maioria dos "chats sobre dados":

1. **O banco impõe os limites.** DuckDB somente leitura, acesso externo desligado e configuração travada na criação da instância, uma instrução SELECT, tempo e linhas limitados, valores como parâmetros, com testes de SQL malicioso no CI.
2. **O código decide, o modelo interpreta.** A triagem é obrigatória e imposta pelo servidor; o veredito sai de regras sobre o catálogo; `query_data` recebe uma especificação e o servidor escreve o SQL com os tratamentos das armadilhas conhecidas; a forma de apresentação e as sugestões saem de regras.
3. **Cruzamento por eixos comuns, não por JOIN par a par.** Manifestos com dicionário e conceitos, `events`/`signals`/`normalizers` gerados na ingestão, testes de dados que bloqueiam a publicação.
4. **Contexto confiável e barato.** O servidor não aceita o histórico do navegador; volta ao modelo só um resumo assinado por HMAC.
5. **Estudo com prévia e aprovação, sem LLM na execução.** Plano revalidado no servidor, custo aprovado conferido, métodos com semente fixa e testes de efeito plantado.

**Onde estão os riscos reais.** Não faltam guardrails; faltam quatro coisas:

| Tema | Por que é o problema principal agora | Iniciativas |
| :--- | :--- | :--- |
| **Rigor estatístico incompleto** | A revisão crítica (Fase 6) não existe: todo estudo sai "Descritivo provisório". Três métodos têm vieses conhecidos: o melhor lag é escolhido sem corrigir pela escolha, a correlação embaralha unidades espacialmente autocorrelacionadas como se fossem independentes, e as anomalias testam milhares de combinações com limiar fixo. Além disso, meses ainda não publicados de uma fonte entram como zero nas séries cruzadas | P0-01, P0-02 |
| **Exatidão do texto e coerência dos dados servidos** | O texto final pode conter números derivados pelo modelo sem verificação; a linguagem causal só é controlada pelo prompt. A instância do servidor nunca relê o ponteiro da base, o cache de consultas não tem versão dos dados, e o caderno não registra de quando são os números | P0-03, P0-04, P0-07 |
| **Custo e latência fixos** | Uma pergunta direta faz no mínimo 4 chamadas ao modelo (catálogo, triagem, consulta, texto); a mediana subiu para cerca de 18 s com a triagem obrigatória. `describe_catalog` manda o dicionário e as tabelas do núcleo inteiros ao modelo; todas as tarefas usam a mesma cadeia de modelos | P1-01, P1-02, P1-03 |
| **Uma tela para três personas** | O leigo vê "célula H3", identificadores de modelo e ressalvas técnicas, e perde a conversa ao recarregar; o analista não vê a taxa de casamento dos cruzamentos; o cientista não tem amostra reprodutível nem nível de evidência real | P1-04, P1-07, P1-08, P1-12 |

**Desafios de cruzamento entre fontes públicas** (detalhados em [diagnostico.md, seção 1.3](diagnostico.md#13-cruzamento-entre-datasets-públicos-heterogêneos)): a estratégia de eixos comuns está correta; os riscos residuais são (a) taxa de casamento invisível ao usuário, (b) uma só resolução espacial e coocorrência restrita à mesma célula, (c) intervalos reduzidos à data de início, datas anuais em 1º de janeiro e datas previstas tratadas como realizadas, (d) períodos não recortados à interseção das coberturas, e (e) falta de localização que não é aleatória (interseções, alvarás sem endereço).

## 2. As dez ações de maior retorno

| Ordem | Iniciativa | Prioridade | Esforço | Efeito principal |
| ---: | :--- | :---: | :---: | :--- |
| 1 | P0-06 CI em todo push (lint, tipos, testes unitários, pytest) | P0 | P | Hoje mudanças em `lib/analyst/` vão para produção sem teste no CI |
| 2 | P0-02 Correções estatísticas (período comum, lag máximo, permutação em blocos, FDR nas anomalias, sensibilidade de escala) | P0 | M | Valor-p e séries confiáveis |
| 3 | P0-01 Revisão crítica determinística com níveis reais | P0 | G | Entrega o diferencial de rigor do PRD |
| 4 | P0-04 Verificação de números e de linguagem no texto final | P0 | M | Zero números sem lastro entregues |
| 5 | P0-03 Versão e frescor dos dados de ponta a ponta | P0 | M | Base nova servida em até 20 min; caderno reprodutível |
| 6 | P0-05 Instâncias de estudo isoladas por seleção de fontes | P0 | M | Estudo de um usuário não afeta o de outro |
| 7 | P1-01 Pergunta direta em duas chamadas | P1 | G | p50 < 10 s; cerca de metade do custo |
| 8 | P1-03 Orçamento de contexto e prefixo estável para cache | P1 | M | -40% de tokens de entrada por chamada |
| 9 | P1-04 Painel de saúde do cruzamento | P1 | M | Join auditável pelo analista |
| 10 | P1-08 Modos Simples, Analista e Cientista | P1 | M | Mesma base, densidade adequada a cada persona |

## 3. Premissas adotadas

Onde o repositório não responde, a análise assumiu:

1. **Volume e tráfego baixos.** Cerca de 11 perguntas pagas por dia (estudo de jornada, seção 2.2); orçamento diário padrão de US$ 0,25. As recomendações de cotas compartilhadas e prova de humano ficam em P2 por isso.
2. **Hospedagem e custo.** Vercel Hobby, banco no Blob privado (A2 do ADR-001), fontes Study baixadas do Hugging Face sob demanda; nenhuma recomendação exige serviço pago. A única exceção já existente ao custo zero é o modelo pago na OpenRouter, sob teto da chave.
3. **Tamanho dos dados.** Banco curado com cerca de 105 MB; camada Study com 841 MB em 127 arquivos; disco da função de 512 MB e orçamento Study de 360 MB.
4. **Estágio.** Fases 1 a 5 e trilhas M1 a M5, D1 a D3, L1 e L2 concluídas; Fases 6 a 10 do Roadmap pendentes. Os resultados de avaliação considerados são os de 12/12/2026, anteriores às mudanças de idioma e ao assistente de filtro.
5. **Público.** Anônimo, sem login; prioridade de portfólio (avaliadores técnicos), seguida de profissionais de infraestrutura e de cidadãos.
6. **Equipe.** Uma pessoa, part-time (6 a 10 h por semana), o que orienta os esforços P/M/G e a sequência de 10 semanas.
7. **Ambiente.** Instâncias da Vercel podem viver por muito tempo (base de D-01); se a reciclagem for frequente, P0-03 item 1 perde urgência, mas os itens 2 a 4 continuam necessários.

## 4. O que seria útil confirmar

| Pergunta | Por que muda o plano |
| :--- | :--- |
| Qual persona é prioritária nos próximos 3 meses: avaliador técnico, profissional de infraestrutura ou cidadão? | Define se P1-08 (personas) vem antes ou depois de P1-01 (custo e latência) e se P2-02 (ficha do território) sobe para P1 |
| Qual o tráfego esperado depois da divulgação (perguntas por dia, picos)? | Acima de algumas centenas por dia, P2-05 (sessão, cotas compartilhadas, prova de humano) sobe para P0 |
| A exceção de custo do modelo pago está aprovada formalmente (ADR com teto)? | Afeta P1-02: com teto maior, o perfil `raciocinio` pode usar um modelo pago só na triagem e no plano |
| As instâncias da função vivem quanto tempo em produção (Fluid compute ligado)? | Mede a urgência de P0-03 item 1 (releitura do ponteiro) e de P0-05 (instâncias isoladas) |
| O `repository_dispatch` do lakehouse já está ativo e a ingestão roda há 7 dias sem falha? | Critério de conclusão do Roadmap; sem ele, a meta de frescor do PRD depende do cron diário |
| A avaliação foi repetida depois de L1, L2 e D3 (prompt com idioma, ferramentas com `lang`)? | Se não, a linha de base de triagem (32/32) pode não valer para o estado atual |
| Guardar a conversa no navegador do usuário é aceitável, ou deve continuar sem persistência? | Define P1-07; não há guarda no servidor, mas o tema entra na política de privacidade (LGPD, GDPR e, por serem usuários e dados do Canadá, PIPEDA) |
| O feed de descobertas continua no escopo da v1? | P2-01 é a maior entrega pendente prometida no README; se sair do escopo, o README precisa dizer |
| O link compartilhável de estudo continua descartado? | Afeta P1-12: sem link, o pacote de reprodução é a única forma de entregar um estudo a outra pessoa |

## 5. Como usar este material

- O plano não pressupõe ordem rígida dentro de cada prioridade, mas a sequência de [plano_acao.md](plano_acao.md#sequência-sugerida) respeita as dependências (por exemplo, a revisão crítica depende das correções estatísticas).
- Cada iniciativa tem critério de sucesso mensurável; o [painel de métricas](plano_acao.md#painel-de-métricas-do-plano) consolida as medições de antes e depois.
- Iniciativas que criam serviço externo novo (P2-05) ou mudam decisões registradas exigem ADR antes, como o próprio projeto já pratica.
