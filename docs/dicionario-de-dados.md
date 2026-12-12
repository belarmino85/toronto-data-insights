# Dicionário de dados

O que o app carrega no banco (`data/toronto.duckdb`), coluna a coluna, com o significado em linguagem simples. Serve para quem usa o app e como referência para o contexto do modelo de linguagem (hoje o modelo recebe só o catálogo resumido: métricas, dimensões, atributos e ressalvas de cada dataset).

Fonte: lakehouse público `belarminodrive/toronto-infrastructure-lakehouse` (dados abertos da cidade de Toronto). Contagens e preenchimento medidos no banco de 12/12/2026. "Preenchido" é a fração de linhas com valor.

Os nomes das colunas seguem a fonte, em inglês; os valores de texto também (ex.: `Permit Issued`, `Good`).

## Visão geral

| Dataset | Papel | Linhas | Onde | Quando | Para que serve |
| :--- | :--- | ---: | :--- | :--- | :--- |
| `building_permits_active` | fato | 164.233 | endereço (91%) | data de emissão, por dia, desde 2000 | Alvarás de construção em andamento |
| `utility_cut_permits` | fato | 88.927 | endereço ou cruzamento (99,4%) | período previsto, por dia, 2024-06 em diante | Licenças para abrir a rua (corte de vala) |
| `road_resurfacing` | fato | 1.588 | trecho de rua (100%) | só o ano de início, 2019 a 2027 | Recapeamento de vias, planejado ou feito |
| `bridge_structures` | fato | 1.829 | ponto (100%) | ano da última inspeção (2024 ou 2025) | Pontes, bueiros e túneis e sua condição |
| `capital_projects` | fato | 46 | nenhum | ano previsto de contratação (2026 ou 2027) | Grandes obras que a cidade vai contratar |
| `address_points` | referência | 524.891 | ponto | - | Endereços oficiais; localiza alvarás e cortes |
| `intersection_file` | referência | 46.283 | ponto | - | Cruzamentos de ruas; localiza cortes |
| `toronto_centreline` | referência | 64.370 | linha | - | Trechos de rua; base de "km de via" |

Fato é o que se conta e se analisa. Referência é a tabela usada para dar lugar aos fatos e para normalizar (por km de via, por km², por endereço).

### Eixos comuns

Todo fato é colocado nos mesmos eixos, e é por eles que fontes diferentes se cruzam:

- **Célula H3 resolução 9** (`h3_9`): hexágono de cerca de 0,1 km² (aresta de uns 170 m). É o "mesmo lugar" das análises.
- **Ward** (`ward`, `01` a `25`): distrito eleitoral municipal.
- **Trecho de rua** (`centreline_id`): identificador do trecho na malha viária.
- **Período**: mês ou ano, conforme o dado permite.

## Fatos

### `building_permits_active` — Alvarás de construção ativos

Uma linha por alvará. A fonte traz uma linha por revisão (185.222 linhas); a limpeza mantém só a revisão mais recente de cada alvará. Atualização diária.

| Coluna | Preenchido | O que significa |
| :--- | ---: | :--- |
| `permit_num` | 100% | Número do alvará; identifica o alvará. O sufixo indica a área (ex.: `BLD` obra, `PLB` hidráulica, `HVA` climatização) |
| `revision_num` | 100% | Número da revisão mantida (`00` é a original) |
| `permit_type` | 100% | Tipo de alvará (24 valores), ex.: `Small Residential Projects`, `Plumbing(PS)`, `New Building`. **Dimensão** `permit_type` |
| `work` | 100% | Natureza da obra (126 valores), ex.: `Interior Alterations`, `New Building`. **Dimensão** `work` |
| `structure_type` | 99% | Tipo de edificação (192 valores), ex.: `SFD - Detached` (casa isolada), `Apartment Building`. **Dimensão** `structure_type` |
| `status` | 100% | Fase do alvará (50 valores), ex.: `Permit Issued`, `Inspection`, `Revision Issued`. **Dimensão** `status` |
| `application_date` | 100% | Data do pedido |
| `issued_date` | 91% | Data de emissão. **É a data usada nas análises**; alvarás sem emissão ficam fora das séries |
| `completed_date` | 0% | Vazia na fonte |
| `street_num`, `street_name`, `street_type`, `street_direction`, `postal` | 100% | Endereço da obra (número, rua, tipo, direção, início do CEP). `postal` costuma vir em branco |
| `geo_id` | 97% | Chave do ponto de endereço; liga o alvará a `address_points` para ter lugar, ward e trecho de rua |
| `ward_grid` | 100% | Código interno de quadrícula da cidade; não é o ward |
| `description` | 100% | Descrição livre da obra, escrita pelo requerente |
| `current_use`, `proposed_use` | 94% | Uso atual e uso proposto do imóvel, texto livre (ex.: `Sfd`, `Office`) |
| `dwelling_units_created`, `dwelling_units_lost` | 40% | Moradias criadas e perdidas pela obra. **Métrica** `dwelling_units_created` (soma) |
| `est_const_cost` | 98% | Valor da obra **declarado** pelo requerente, em texto, com lixo e muitos zeros. Não é custo real |
| `est_const_cost_num` | 53% | O mesmo valor convertido em número quando válido. **Métrica** `declared_value` (soma, em CAD) |
| `assembly`, `institutional`, `residential`, `business_and_personal_services`, `mercantile`, `industrial`, `interior_alterations`, `demolition` | 100% | Área (em m²) da obra em cada categoria de uso do código de obras; 0 quando não se aplica |
| `builder_name` | 5,4% | Construtora ou responsável. **Atributo** `builder`. Cobertura baixa demais para ranking de construtoras; pode conter nome de pessoa física |

Métricas: `permits` (contagem de alvarás), `declared_value`, `dwelling_units_created`.

### `utility_cut_permits` — Licenças de corte de vala

Uma linha por licença para abrir a via pública (calçada ou pista) e instalar ou consertar redes: luz, gás, água, telecomunicações. Atualização semanal.

| Coluna | Preenchido | O que significa |
| :--- | ---: | :--- |
| `permit_number` | 100% | Número da licença |
| `proposed_from_date` | 100% | Início previsto da obra. **É a data usada nas análises.** É previsão, não a data em que a obra aconteceu |
| `proposed_to_date` | 100% | Fim previsto |
| `client_name` | 100% | Quem pediu a licença, com divisão (310 valores), ex.: `Toronto Hydro - Capital Projects West` |
| `client_group` | 100% | O mesmo, agrupado por organização (12 valores): `Toronto Hydro` e `Hydro One / Alectra` (energia), `Enbridge Gas` (gás), `Toronto Water` (água e esgoto da cidade), `Rogers`, `Bell` e `Fibra e telecom (outras)` (telecomunicações), `TTC e obras de transito`, `Engineering and Construction Services (cidade)`, `Transportation Services (cidade)`, `Mobiliario urbano e publicidade` e `Outros` **Dimensão** `client_group` |
| `installation_type_desc` | 100% | Tipo de serviço (2.223 variações de texto), ex.: `PERMANENT RESTORATION` (repavimentação definitiva), `Box and Rod repair`, `Pole Removal`. **Dimensão** `installation_type` |
| `permit_status` | 100% | Situação: `PLANNED`, `PERMIT ISSUED`, `ACTIVE`, `COMPLETED`, `NO FURTHER WORK REQUIRED`. **Dimensão** `status` |
| `geo_id` | 100% | Ponto de endereço ou cruzamento onde fica o corte |
| `display_desc` | 100% | Local em texto, ex.: "rua X entre Y e Z" |
| `city_ward` | 100% | Ward informado pela fonte |
| `district` | quase 100% | Distrito (4): `Toronto and East York`, `Etobicoke and York`, `North York`, `Scarborough` |

Métricas: `cuts` (contagem de licenças) e `cut_days` (soma dos dias previstos de obra, uma medida de quanto tempo a rua fica aberta).

Cuidados: a série começa em junho de 2024; há licenças previstas para o futuro (até 2027, uma em 2031); datas absurdas da fonte (até o ano 9960) são descartadas.

### `road_resurfacing` — Programa de recapeamento

Uma linha por projeto de recapeamento (um ou mais trechos de rua). Atualização semanal. As colunas de contato da fonte (nome e e-mail) **não são carregadas**.

| Coluna | Preenchido | O que significa |
| :--- | ---: | :--- |
| `objectid` | 100% | Identificador do projeto |
| `proj_num` | 100% | Número do contrato, muitas vezes em branco ou `None` |
| `project` | 100% | Tipo: `Local Road Resurfacing` (rua local), `Major Road Resurfacing` (avenida), `Laneway Resurfacing` (viela) |
| `location` | 100% | Rua e trecho ("de ... até ..."), com marcação HTML da fonte |
| `details` | 100% | Descrição do serviço (troca da camada de asfalto) |
| `start_year` | 100% | Ano de início. **É a única data**: não há mês, então não serve para análise mensal |
| `duration_construction_timeline` | 100% | Janela prevista em trimestres, ex.: `Q2 2026 - Q4 2026` (texto) |
| `status` | 100% | `Active` (planejado ou em obra) ou `Completed`. **Dimensão** `status` |
| `inv_priority` | 100% | `1` com verba aprovada; `2` reserva, entra se um projeto prioridade 1 cair. **Dimensão** `priority` |
| `inv_display_program` | 100% | Programa (um valor só). **Dimensão** `program` |
| `last_updated_date` | 100% | Última atualização do registro na fonte |
| `owner`, `contr_number`, `inv_web_site`, `inv_display_symbol` | 100% | Constantes da fonte (dono `Transportation Services` etc.) |
| `length_m` | 100% | Extensão total recapeada, em metros |
| `lat`, `lon`, `h3_9` | 100% | Ponto central do projeto e célula principal. Nas contagens por célula, o projeto conta em **cada** célula que atravessa |

Métrica: `projects` (contagem de projetos).

### `bridge_structures` — Pontes e estruturas viárias

Uma linha por estrutura: ponte, bueiro (galeria sob a via) ou túnel.

| Coluna | Preenchido | O que significa |
| :--- | ---: | :--- |
| `str_id` | 100% | Identificador da estrutura |
| `str_type` | 100% | `Bridge`, `Culvert` (bueiro), `Tunnel`. **Dimensão** `structure_type` |
| `str_use` | 100% | Uso (10 valores), ex.: `Road Bridge`, `Pedestrian Bridge`, `Gardiner Bent` (pilar da via expressa Gardiner). **Dimensão** `structure_use` |
| `loc_desc` | 100% | Local em texto, ex.: "Lake Shore Blvd sobre Spadina Ave" |
| `year_built` | 100% | Ano de construção (texto; às vezes `None`) |
| `condition` | 100% | Condição estrutural como veio da fonte (27 grafias) |
| `condition_class` | 100% | Condição padronizada: `Good`, `Fair`, `Poor`, `Closed`, `Rehabilitation`, `Unknown`. **Dimensão** `condition_class`. Hoje: 1.501 `Good`, 220 `Fair`, 88 `Unknown`, 11 `Poor`, 6 `Rehabilitation`, 3 `Closed`; os grupos pequenos não sustentam estatística |
| `last_insp`, `next_insp` | 100% | Ano da última e da próxima inspeção. `last_insp` é a data usada nas análises (só 2024 e 2025) |
| `vali_year` | 100% | Ano de validação do registro |
| `con_agency`, `category` | 100% | Órgão responsável pela estrutura (cidade, província, TTC...) |
| `con_method` | 100% | Canal de contato do órgão (telefone institucional ou site) |
| `ward_no`, `ward_name` | 100% | Ward da estrutura |
| `wess_dist` | 100% | Distrito de manutenção (1 a 4) |
| `vert_clear` | 100% | Altura livre sob a estrutura; praticamente vazia |
| `photo_thum`, `photo_main` | 100% | Caminho das fotos na fonte |

Métrica: `structures` (contagem). Na prática serve para retrato atual (quantas, onde, em que condição), não para séries no tempo.

### `capital_projects` — Pipeline de projetos de capital

Uma linha por grande contrato de obra ou engenharia que a cidade pretende contratar. **Não tem localização**: só entra em contagens e cruzamentos no tempo, nunca no mapa.

| Coluna | Preenchido | O que significa |
| :--- | ---: | :--- |
| `no` | 100% | Número do projeto na lista |
| `name_and_construction_contract_number` | 100% | Nome e número do contrato |
| `scope_of_work_detailed_description` | 100% | Escopo em texto |
| `type_of_work` | 100% | `Construction` ou `Engineering`. **Dimensão** `type_of_work` |
| `delivery_division` | 100% | Divisão que conduz a contratação. **Dimensão** `delivery_division` |
| `project_owner_division` | 100% | Divisão dona do projeto (ex.: `Toronto Water`, `Transportation Services`) |
| `sourcing_type` | 100% | Modalidade de contratação: `RFT` (concorrência por preço), `RFP` (proposta técnica), `RFSQ` (pré-qualificação). **Dimensão** `sourcing_type` |
| `target_sourcing_year` | 100% | Ano previsto do edital (2026) |
| `target_award_year` | 100% | Ano previsto de contratação (2026 ou 2027). Data usada nas análises |
| `estimated_range` | 100% | Faixa de valor: até 5 milhões, 5 a 50 milhões, acima de 50 milhões (CAD) |
| `estimated_contract_term_months` | 100% | Prazo previsto do contrato, em meses |

Métrica: `projects` (contagem).

## Referências

### `address_points` — Endereços oficiais

| Coluna | O que significa |
| :--- | :--- |
| `address_point_id` | Identificador do endereço; é o `geo_id` de alvarás e cortes |
| `address_full` | Endereço completo |
| `linear_name_full` | Nome da rua |
| `centreline_id` | Trecho de rua em frente ao endereço |
| `ward`, `ward_name` | Ward (número e nome) |
| `lat`, `lon`, `h3_9` | Posição e célula |

Também serve de denominador: endereços por célula ou ward (normalização "por ponto de endereço").

### `intersection_file` — Cruzamentos

| Coluna | O que significa |
| :--- | :--- |
| `intersection_id` | Identificador do cruzamento; é o `geo_id` de cortes registrados em esquinas |
| `intersection_desc` | Nome do cruzamento |
| `classification_desc` | Tipo (ex.: `Minor-Single Level`, `Cul de Sac-Single Level`) |
| `lat`, `lon`, `h3_9` | Posição e célula |

A fonte repete cerca de 2.100 cruzamentos com a mesma posição; o cruzamento com os cortes usa uma linha por chave.

### `toronto_centreline` — Trechos de rua

| Coluna | O que significa |
| :--- | :--- |
| `centreline_id` | Identificador do trecho |
| `linear_name_full` | Nome da via |
| `feature_code_desc` | Classe (26), ex.: `Local`, `Collector`, `Major Arterial`, `Trail`. Só classes viárias entram em "km de via" |
| `jurisdiction` | Quem administra: cidade, província, privado... |
| `from_intersection_id`, `to_intersection_id` | Cruzamentos nas pontas do trecho |
| `length_m`, `lat`, `lon`, `h3_9` | Extensão, ponto central e célula |

## Tabelas do núcleo

Montadas pela ingestão a partir dos fatos; é sobre elas que as ferramentas e os métodos do Analista trabalham.

| Tabela | Uma linha por | Colunas e significado |
| :--- | :--- | :--- |
| `catalog_datasets` | dataset | Manifesto, contagem de linhas, cobertura espacial e temporal medida, preenchimento de cada dimensão e atributo |
| `events` | registro de um fato | `dataset`, `event_id`; onde (`located_by`: por endereço, cruzamento, ponto ou linha; `lat`, `lon`, `h3_9`, `ward`, `centreline_id`); quando (`t_start`, `t_end`, `time_grain`) |
| `event_cells` | projeto de recapeamento × célula | Células atravessadas por cada linha e os metros em cada uma |
| `signals` | unidade × período × métrica × dimensão | Valor agregado. `unit_type` é `h3_9`, `ward` ou `city`; `period` mês ou ano; `dimension` `_total` ou o nome da dimensão, com `dim_value`. Na célula só há totais; os detalhes por dimensão existem por ward e cidade |
| `normalizers` | célula e ward | `area_km2`, `road_km` (km de via, só classes viárias) e `address_points`: os denominadores para comparar áreas de tamanhos diferentes |

## O que fica de fora

- Colunas de contato pessoal (`contact_name`, `contact_email` do recapeamento) nunca são carregadas.
- Colunas técnicas da ingestão (`ckan_row_id`, `_source_dataset`, `_source_sha256`, `_ingested_at_utc`, `_source_last_refreshed`) existem nas tabelas, mas só registram a origem e a versão do dado.
- Bairros (os 158 da cidade) e limites oficiais dos wards ainda não estão no lakehouse.
