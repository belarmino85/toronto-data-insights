# Dicionário de dados

<!-- Gerado por `uv run python -m ingestion.dictionary --db data/toronto.duckdb`. Edite os manifestos (catalog/datasets/*.yml, campo columns) e catalog/concepts.yml, não este arquivo. -->

O que o app carrega no banco, coluna a coluna, com o significado em linguagem simples. O mesmo texto vai para o catálogo do app: o modelo de linguagem o recebe pela ferramenta `describe_catalog` (com `detail: "colunas"`) e o banco o guarda como comentário de cada coluna.

Fonte: lakehouse público `belarminodrive/toronto-infrastructure-lakehouse` (dados abertos da cidade de Toronto). Linhas e preenchimento medidos no banco em 12/12/2026. Nomes de coluna e valores de texto seguem a fonte, em inglês.

## Visão geral

| Dataset | Papel | Linhas | Onde | Data principal | O que é |
| :--- | :--- | ---: | :--- | :--- | :--- |
| `bridge_structures` | fato | 1.829 | ponto próprio | `last_insp` (ano) | Pontes e estruturas viárias |
| `building_permits_active` | fato | 164.062 | endereço ou cruzamento | `issued_date` (dia) | Alvarás de construção ativos |
| `capital_projects` | fato | 46 | sem localização | `target_award_year` (ano) | Pipeline de projetos de capital |
| `road_resurfacing` | fato | 1.588 | linha (trechos de rua) | `start_year` (ano) | Programa de recapeamento de vias |
| `utility_cut_permits` | fato | 88.927 | endereço ou cruzamento | `proposed_from_date` (dia) | Licenças de corte de vala (concessionárias) |
| `address_points` | referência | 524.891 | ponto próprio | - | Pontos de endereço municipais |
| `intersection_file` | referência | 46.283 | ponto próprio | - | Interseções viárias |
| `toronto_centreline` | referência | 64.370 | linha (trechos de rua) | - | Eixos de via (centreline) |

Fato é o que se conta e se analisa. Referência é a tabela usada para dar lugar aos fatos e para normalizar (por km de via, por km², por endereço).

Todo fato é colocado nos mesmos eixos, e é por eles que fontes diferentes se cruzam: **célula H3 resolução 9** (cerca de 0,1 km²), **ward** (`01` a `25`), **trecho de rua** (`centreline_id`) e **período** (mês ou ano).

## Fatos

### `bridge_structures` — Pontes e estruturas viárias

Pontes, viadutos e bueiros da cidade, com tipo, uso, condição estrutural e anos da última e da próxima inspeção. Uma linha por: uma estrutura. Atualização: conforme disponível.

Métricas: `structures` (`count(*)`).

- condition tem 27 variações de texto; condition_class agrupa em Good, Fair, Poor, Closed, Rehabilitation, Unknown.
- Apenas cerca de 12 estruturas em Poor: estatística inferencial não se aplica a esse grupo.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `objectid` | 100,0% | - | Identificador do registro na fonte. |
| `str_id` | 100,0% | identificador | Identificador da estrutura. |
| `str_type` | 100,0% | dimensão `structure_type` | Tipo de estrutura. Valores: `Bridge` = ponte ou viaduto; `Culvert` = bueiro: galeria que passa água sob a via; `Tunnel` = túnel. |
| `str_use` | 100,0% | dimensão `structure_use` | Uso da estrutura, ex.: Road Bridge (ponte rodoviária), Pedestrian Bridge (passarela), Gardiner Bent (pilar da via expressa Gardiner). |
| `loc_desc` | 100,0% | - | Local em texto, ex.: Lake Shore Blvd sobre Spadina Ave. |
| `year_built` | 100,0% | - | Ano de construção como veio da fonte (texto). **Atenção:** Às vezes None ou intervalo (ex.: 1911-1949). Para filtrar ou comparar, use year_built_num. |
| `year_built_num` | 75,7% | - | Ano de construção como número, derivado de year_built; vazio quando a fonte não traz um ano único. |
| `condition` | 100,0% | - | Condição estrutural como veio da fonte (27 grafias para as mesmas classes). **Atenção:** Use condition_class. |
| `condition_class` | 100,0% | dimensão `condition_class` | Condição estrutural padronizada a partir de condition. Valores: `Good` = boa; `Fair` = regular; `Poor` = ruim; `Closed` = interditada; `Rehabilitation` = em reabilitação; `Unknown` = sem informação. **Atenção:** Hoje 11 Poor, 6 Rehabilitation e 3 Closed: grupos pequenos demais para estatística. |
| `last_insp` | 100,0% | data principal | Ano da última inspeção. É a data usada nas análises. **Atenção:** Só 2024 e 2025: serve para retrato atual, não para série histórica. |
| `vali_year` | 100,0% | - | Ano de validação do registro. |
| `next_insp` | 100,0% | - | Ano previsto da próxima inspeção. |
| `con_agency` | 100,0% | - | Órgão responsável pela estrutura (prefeitura, Ministério dos Transportes de Ontário, TTC...). |
| `con_method` | 100,0% | - | Canal de contato institucional do órgão (311, telefone ou site). |
| `category` | 100,0% | - | Categoria do responsável, ex.: City Transportation Services, Ontario Ministry of Transportation. |
| `ward_no` | 100,0% | - | Ward da estrutura, número inteiro (1 a 25). **Atenção:** Formato diferente dos outros datasets (texto de dois dígitos); o eixo comum padroniza. |
| `ward_name` | 100,0% | - | Nome do ward da estrutura. |
| `wess_dist` | 100,0% | - | Distrito de manutenção (1 a 4). |
| `vert_clear` | 100,0% | - | Altura livre sob a estrutura. **Atenção:** Praticamente vazia. |
| `photo_thum` | 100,0% | - | Caminho da foto reduzida na fonte. |
| `photo_main` | 100,0% | - | Caminho da foto principal na fonte. |
| `lat` | 100,0% | - | Latitude da estrutura. |
| `lon` | 100,0% | - | Longitude da estrutura. |
| `h3_9` | 100,0% | - | Célula H3 resolução 9 da estrutura. |

### `building_permits_active` — Alvarás de construção ativos

Alvarás de construção em andamento na cidade de Toronto, com tipo de obra, uso, valor declarado e datas de pedido e emissão. Uma linha por: um alvará (revisão mais recente, após limpeza). Atualização: diária (observada entre 10:18 e 11:42 UTC).

Métricas: `permits` (`count(*)`), `declared_value` (`sum(est_const_cost_num)`), `dwelling_units_created` (`sum(try_cast(dwelling_units_created AS INTEGER))`).

- 185.222 linhas na fonte, 164.331 alvarás distintos: cada revisão é uma linha; a limpeza mantém só a revisão mais recente.
- est_const_cost é valor declarado pelo requerente (texto, com valores inválidos e muitos zeros), não custo real.
- builder_name preenchido em apenas 5,4% dos alvarás (medido em 12/12/2026, após manter só a revisão mais recente): rankings de construtoras não são representativos.
- 91,0% dos alvarás localizados por ponto de endereço (medido em 11/12/2026, após manter só a revisão mais recente): 3,1% sem geo_id e 5,9% com geo_id ausente de address_points, provavelmente endereços aposentados.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `permit_num` | 100,0% | identificador | Número do alvará; identifica o alvará. O sufixo indica a área técnica: BLD obra, PLB hidráulica, HVA climatização, DEM demolição, entre outros. |
| `revision_num` | 100,0% | - | Número da revisão do alvará mantida após a limpeza (00 é a versão original; a limpeza fica só com a mais recente). |
| `permit_type` | 100,0% | dimensão `permit_type` | Tipo de alvará, ex.: Small Residential Projects, Plumbing(PS), New Building, Demolition Folder (DM). |
| `work` | 99,7% | dimensão `work` | Natureza da obra, ex.: Interior Alterations, New Building, Addition(s), Building Permit Related(PS). |
| `structure_type` | 99,5% | dimensão `structure_type` | Tipo de edificação onde ocorre a obra. Valores: `SFD - Detached` = casa unifamiliar isolada; `SFD - Semi-Detached` = casa unifamiliar geminada de um lado; `SFD - Townhouse` = casa em fileira; `Apartment Building` = prédio de apartamentos. |
| `status` | 100,0% | dimensão `status` | Fase atual do alvará no processo da prefeitura, ex.: Permit Issued (emitido), Inspection (em vistoria), Revision Issued, Application On Hold. |
| `application_date` | 100,0% | - | Data em que o pedido de alvará foi feito à prefeitura. **Atenção:** Subtraída de issued_date dá o tempo de espera pela emissão, em dias (só alvarás emitidos, sem prazos negativos). A distribuição é muito assimétrica (média perto de 100 dias, mediana perto de 30): informe também a mediana. |
| `issued_date` | 91,4% | data principal | Data em que a prefeitura emitiu o alvará. É a data usada nas séries e mapas. **Atenção:** Vazia (9%) em alvarás ainda não emitidos; esses ficam fora das séries. |
| `completed_date` | 0,0% | - | Data de conclusão da obra. **Atenção:** Vazia em todos os registros da fonte: não use. |
| `street_num` | 100,0% | - | Número do imóvel no endereço da obra. |
| `street_name` | 100,0% | - | Nome da rua da obra, em maiúsculas e sem o tipo (ex.: YONGE). **Atenção:** Grafia diferente de linear_name_full dos endereços (ex.: Yonge St); não serve como chave de cruzamento. |
| `street_type` | 98,1% | - | Tipo de logradouro abreviado: AVE (avenida), ST (rua), RD (estrada), BLVD, DR, CRES... |
| `street_direction` | 14,0% | - | Direção do logradouro (N, S, E, W); em branco quando não há. |
| `postal` | 93,5% | - | Início do código postal (três caracteres, ex.: M4L). **Atenção:** Muitas vezes em branco. |
| `geo_id` | 96,9% | chave de localização | Identificador do ponto de endereço da obra; é o address_point_id da tabela address_points e é por ele que o alvará ganha posição, ward e trecho de rua. **Atenção:** Ausente em 3% dos alvarás e sem correspondência em outros 6% (endereços aposentados). |
| `ward_grid` | 100,0% | - | Código interno de quadrícula de vistoria da prefeitura (ex.: N0823). **Atenção:** Não é o ward; o ward vem do eixo comum. |
| `description` | 99,9% | - | Descrição livre da obra escrita pelo requerente. |
| `current_use` | 94,1% | - | Uso atual do imóvel, texto livre (ex.: Sfd, Office, Vacant). |
| `proposed_use` | 94,1% | - | Uso proposto depois da obra, texto livre; Same quando não muda. |
| `dwelling_units_created` | 40,1% | - | Moradias criadas pela obra. Base da métrica dwelling_units_created. Unidade: moradias. **Atenção:** Preenchido em 40% dos alvarás; texto convertido em número. |
| `dwelling_units_lost` | 39,8% | - | Moradias perdidas pela obra (demolição ou junção de unidades). Unidade: moradias. **Atenção:** Preenchido em 40% dos alvarás. |
| `est_const_cost` | 98,5% | - | Valor da obra declarado pelo requerente, como veio da fonte (texto). **Atenção:** Tem textos inválidos e muitos zeros; use est_const_cost_num. É valor declarado, não custo real. |
| `est_const_cost_num` | 53,0% | - | Valor declarado da obra convertido em número quando válido. Base da métrica declared_value. Unidade: dólares canadenses (CAD). **Atenção:** Valor declarado pelo requerente, não custo real; preenchido em 53% dos alvarás. |
| `assembly` | 100,0% | - | Área da obra em uso de reunião de público (teatros, igrejas, escolas), pela classificação do código de obras. Unidade: m². |
| `institutional` | 100,0% | - | Área da obra em uso institucional (hospitais, asilos, prisões). Unidade: m². |
| `residential` | 100,0% | - | Área da obra em uso residencial. Unidade: m². |
| `business_and_personal_services` | 100,0% | - | Área da obra em escritórios e serviços pessoais. Unidade: m². |
| `mercantile` | 100,0% | - | Área da obra em comércio. Unidade: m². |
| `industrial` | 100,0% | - | Área da obra em uso industrial. Unidade: m². |
| `interior_alterations` | 100,0% | - | Área de reforma interna. Unidade: m². |
| `demolition` | 100,0% | - | Área demolida. Unidade: m². |
| `builder_name` | 5,4% | atributo `builder` | Construtora ou responsável pela obra. Atributo builder. **Atenção:** Preenchido em 5,4% dos alvarás: não representa o conjunto. Pode conter nome de pessoa física. |

### `capital_projects` — Pipeline de projetos de capital

Grandes contratos de obra e engenharia previstos pela cidade, com tipo, divisão responsável, ano previsto de contratação e faixa de valor. Uma linha por: um projeto. Atualização: conforme disponível.

Métricas: `projects` (`count(*)`).

- Sem localização: só entra em cruzamentos temporais ou textuais, nunca espaciais.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `no` | 100,0% | identificador | Número do projeto na lista da prefeitura. |
| `name_and_construction_contract_number` | 100,0% | - | Nome do projeto e número do contrato. |
| `scope_of_work_detailed_description` | 100,0% | - | Escopo da obra em texto. |
| `type_of_work` | 100,0% | dimensão `type_of_work` | Construction (obra) ou Engineering (projeto ou estudo de engenharia). |
| `delivery_division` | 100,0% | dimensão `delivery_division` | Divisão da prefeitura que conduz a contratação. |
| `project_owner_division` | 100,0% | - | Divisão dona do projeto, ex.: Toronto Water, Transportation Services. |
| `sourcing_type` | 100,0% | dimensão `sourcing_type` | Modalidade de contratação. Valores: `RFT` = concorrência por preço; `RFP` = proposta técnica e de preço; `RFSQ` = pré-qualificação de fornecedores, seguida de convite. |
| `target_sourcing_year` | 100,0% | - | Ano previsto do edital. |
| `target_award_year` | 100,0% | data principal | Ano previsto de contratação. É a data usada nas análises. |
| `estimated_range` | 100,0% | - | Faixa de valor estimado do contrato: Up to $5M, $5M to $50M, Over $50M. Unidade: dólares canadenses (CAD). |
| `estimated_contract_term_months` | 100,0% | - | Prazo previsto do contrato. Unidade: meses. |

### `road_resurfacing` — Programa de recapeamento de vias

Trechos de via com recapeamento planejado ou concluído, com ano de início, situação e prioridade. Uma linha por: um projeto de recapeamento (um ou mais trechos). Atualização: semanal (observada às quintas, ~14:55 UTC).

Métricas: `projects` (`count(*)`).

- Sem data mensal: só o ano de início (start_year). Não suporta análise mensal.
- Colunas de contato (nome e e-mail) não são carregadas.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `objectid` | 100,0% | identificador | Identificador do projeto de recapeamento. |
| `proj_num` | 16,4% | - | Número do contrato da obra. **Atenção:** Muitas vezes em branco ou None. |
| `project` | 100,0% | - | Tipo de via recapeada: Local Road Resurfacing (rua local), Major Road Resurfacing (avenida) ou Laneway Resurfacing (viela). |
| `location` | 100,0% | - | Rua e trecho recapeados (de ... até ...), em texto com marcação HTML da fonte. |
| `details` | 100,0% | - | Descrição do serviço: troca da camada de asfalto. |
| `start_year` | 100,0% | data principal | Ano de início da obra. É a única data do dataset. **Atenção:** Sem mês: não serve para análises mensais; inclui anos futuros (obras planejadas). |
| `duration_construction_timeline` | 100,0% | - | Janela prevista da obra em trimestres, texto (ex.: Q2 2026 - Q4 2026). |
| `status` | 100,0% | dimensão `status` | Situação do projeto. Valores: `Active` = planejado ou em obra; `Completed` = concluído. |
| `inv_priority` | 100,0% | dimensão `priority` | Prioridade no programa de obras. Valores: `1 - Projects with approved or allocated funding in the Capital Works Program.` = prioridade 1: verba aprovada; `2 - Backup projects in the Capital Works Program in the event that a priority 1 project must be cancelled or deferred. All outstanding priority 2 projects are carried forward into the next capital program.` = prioridade 2: projeto reserva, entra se um prioridade 1 cair. |
| `inv_display_program` | 100,0% | dimensão `program` | Programa de obras (um valor só: TS_Road_Resurfacing). |
| `last_updated_date` | 100,0% | - | Data da última atualização do registro na fonte. |
| `owner` | 100,0% | - | Divisão dona do programa (sempre Transportation Services). |
| `contr_number` | 100,0% | - | Campo de contrato da fonte (sempre EXTERNAL). |
| `inv_web_site` | 100,0% | - | Página do programa no site da prefeitura (constante). |
| `inv_display_symbol` | 100,0% | - | Código de símbolo usado no mapa da fonte (constante). |
| `length_m` | 100,0% | - | Extensão total recapeada no projeto, calculada da geometria. Unidade: metros. |
| `lat` | 100,0% | - | Latitude do ponto médio das linhas do projeto, ponderado pelo comprimento. |
| `lon` | 100,0% | - | Longitude do ponto médio das linhas do projeto. |
| `h3_9` | 100,0% | - | Célula H3 com mais metros do projeto. **Atenção:** Nas contagens por célula, o projeto conta em cada célula que atravessa (tabela event_cells). |

### `utility_cut_permits` — Licenças de corte de vala (concessionárias)

Licenças para abrir a via pública (corte de vala) concedidas a concessionárias e órgãos, com período previsto, cliente e tipo de instalação. Uma linha por: uma licença. Atualização: semanal (observada às sextas, ~03:38 UTC).

Métricas: `cuts` (`count(*)`), `cut_days` (`sum(date_diff('day', t_start, coalesce(t_end, t_start)) + 1)`).

- 99,35% das licenças localizadas (65% por ponto de endereço, 34% por interseção; medido em 11/12/2026).
- intersection_file repete cerca de 2.100 interseções com a mesma geometria; o cruzamento usa uma linha por chave.
- A fonte tem datas até o ano 9960; datas fora do intervalo válido são descartadas.
- client_name tem variações por divisão; client_group agrupa por organização.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `permit_number` | 100,0% | identificador | Número da licença de corte de vala; identifica a licença. |
| `proposed_from_date` | 100,0% | data principal | Início previsto da obra na via. É a data usada nas séries e análises. **Atenção:** É previsão informada na licença, não a data em que a obra aconteceu. |
| `proposed_to_date` | 100,0% | data final | Fim previsto da obra na via. **Atenção:** Previsão. A diferença para proposed_from_date, mais um dia, é a base da métrica cut_days. |
| `client_name` | 100,0% | - | Quem pediu a licença, com a divisão interna (310 grafias), ex.: Toronto Hydro - Capital Projects West. |
| `client_group` | 100,0% | dimensão `client_group` | Organização que pediu a licença, agrupada a partir de client_name (catalog/maps/utility_clients.yml). Valores: `Toronto Hydro` = distribuidora de energia elétrica da cidade; `Hydro One / Alectra` = outras empresas de energia; `Enbridge Gas` = distribuidora de gás natural; `Toronto Water` = água e esgoto (divisão da prefeitura); `Rogers` = telecomunicações; `Bell` = telecomunicações; `Fibra e telecom (outras)` = outras empresas de fibra óptica e telecomunicações; `TTC e obras de transito` = transporte público (TTC) e obras de trânsito; `Engineering and Construction Services (cidade)` = divisão de engenharia e obras da prefeitura; `Transportation Services (cidade)` = divisão de vias e trânsito da prefeitura; `Mobiliario urbano e publicidade` = abrigos, painéis e mobiliário urbano; `Outros` = demais solicitantes. |
| `installation_type_desc` | 100,0% | dimensão `installation_type` | Tipo de serviço feito na via (2.223 grafias), ex.: PERMANENT RESTORATION (repavimentação definitiva depois do corte), Box and Rod repair, Pole Removal, Water and Sewer Connection. |
| `permit_status` | 100,0% | dimensão `status` | Situação da licença. Valores: `PLANNED` = planejada, ainda não emitida; `PERMIT ISSUED` = emitida; `ACTIVE` = obra em andamento; `COMPLETED` = concluída; `NO FURTHER WORK REQUIRED` = encerrada sem obra adicional. |
| `geo_id` | 100,0% | chave de localização | Local do corte: address_point_id de address_points (65% das licenças) ou intersection_id de intersection_file (34%, cortes em cruzamentos). |
| `display_desc` | 100,0% | - | Local do corte em texto, ex.: rua X entre a rua Y e a rua Z. |
| `city_ward` | 100,0% | - | Ward informado pela própria licença, texto de dois dígitos (01 a 25). **Atenção:** Prefira o ward do eixo comum, que vem do ponto localizado. |
| `district` | 100,0% | - | Distrito municipal: Toronto and East York, Etobicoke and York, North York ou Scarborough. |

## Referências

### `address_points` — Pontos de endereço municipais

Repositório oficial de endereços da cidade, com coordenadas, ward e trecho de via. Usado para localizar alvarás e cortes de vala. Uma linha por: um ponto de endereço.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `address_point_id` | 100,0% | - | Identificador do endereço oficial; é o geo_id dos alvarás e de parte dos cortes de vala. |
| `centreline_id` | 100,0% | - | Trecho de rua em frente ao endereço (toronto_centreline). |
| `address_full` | 100,0% | - | Endereço completo, ex.: 28 Gibson Ave. |
| `linear_name_full` | 100,0% | - | Nome da rua com o tipo, ex.: Yonge St. |
| `ward` | 100,0% | - | Ward do endereço, texto de dois dígitos (01 a 25). É a origem do eixo comum ward. |
| `ward_name` | 100,0% | - | Nome do ward. |
| `lat` | 100,0% | - | Latitude do endereço. |
| `lon` | 100,0% | - | Longitude do endereço. |
| `h3_9` | 100,0% | - | Célula H3 resolução 9 do endereço. |

### `intersection_file` — Interseções viárias

Interseções da malha viária com coordenadas. Usado para localizar cortes de vala registrados em cruzamentos. Uma linha por: uma interseção.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `intersection_id` | 100,0% | - | Identificador do cruzamento; é o geo_id dos cortes de vala registrados em esquinas e as pontas dos trechos de rua. **Atenção:** A fonte repete cerca de 2.100 cruzamentos com a mesma posição; os cruzamentos usam uma linha por chave. |
| `intersection_desc` | 100,0% | - | Nome do cruzamento (ruas que se encontram). |
| `classification_desc` | 100,0% | - | Tipo do cruzamento, ex.: Minor-Single Level, Cul de Sac-Single Level. |
| `lat` | 100,0% | - | Latitude do cruzamento. |
| `lon` | 100,0% | - | Longitude do cruzamento. |
| `h3_9` | 100,0% | - | Célula H3 resolução 9 do cruzamento. |

### `toronto_centreline` — Eixos de via (centreline)

Trechos da malha viária com nome e geometria. Base para quilômetros de via por célula e para ligar eventos a trechos. Uma linha por: um trecho de via.

| Coluna | Preenchida | No app | O que significa |
| :--- | ---: | :--- | :--- |
| `centreline_id` | 100,0% | identificador | Identificador do trecho de rua. |
| `linear_name_full` | 100,0% | - | Nome da via. |
| `feature_code_desc` | 100,0% | - | Classe do trecho: vias (Local, Collector, Minor Arterial, Major Arterial, Expressway, rampas, Laneway), trilhas, rios, ferrovias e outros. **Atenção:** Só as classes viárias entram em km de via (normalizador road_km). |
| `jurisdiction` | 100,0% | - | Quem administra o trecho: CITY OF TORONTO, PROVINCE, PRIVATE, entre outros. |
| `from_intersection_id` | 100,0% | - | Cruzamento no início do trecho (intersection_file). |
| `to_intersection_id` | 100,0% | - | Cruzamento no fim do trecho (intersection_file). |
| `length_m` | 100,0% | - | Extensão do trecho. Unidade: metros. |
| `lat` | 100,0% | - | Latitude do ponto médio do trecho. |
| `lon` | 100,0% | - | Longitude do ponto médio do trecho. |
| `h3_9` | 100,0% | - | Célula H3 com mais metros do trecho. |

## Conceitos em mais de um dataset

A mesma informação aparece com nomes e formatos diferentes. É o que permite cruzar fontes, e onde cruzamentos ingênuos erram.

### Lugar (célula H3)

Posição do registro reduzida a um hexágono H3 de resolução 9 (cerca de 0,1 km², aresta de uns 170 m). É o 'mesmo lugar' das análises. **Como cruzar:** Cruze fontes pela célula: events.h3_9 (ou event_cells para linhas) e signals com unit_type = 'h3_9'. Fatos sem coluna h3_9 própria (alvarás, cortes) ganham a célula pelo endereço ou cruzamento, no núcleo.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `address_points` | `h3_9` | inteiro sem sinal (UBIGINT) |
| `intersection_file` | `h3_9` | inteiro sem sinal |
| `toronto_centreline` | `h3_9` | célula com mais metros do trecho |
| `road_resurfacing` | `h3_9` | célula com mais metros; o projeto conta em todas as células que atravessa (event_cells) |
| `bridge_structures` | `h3_9` | inteiro sem sinal |

### Ward (distrito eleitoral municipal)

Um dos 25 wards da cidade. **Como cruzar:** Use o eixo ward de events e signals (texto de dois dígitos, '01' a '25'), que já padroniza a origem. Não junte as colunas das fontes entre si: os formatos diferem.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `address_points` | `ward` | texto de dois dígitos ('03'); origem do eixo comum |
| `address_points` | `ward_name` | nome do ward |
| `utility_cut_permits` | `city_ward` | texto de dois dígitos, informado pela licença |
| `bridge_structures` | `ward_no` | inteiro (3), sem zero à esquerda |
| `bridge_structures` | `ward_name` | nome do ward |

### Ponto de endereço

Endereço oficial da cidade, com posição, ward e trecho de rua. **Como cruzar:** geo_id dos alvarás e dos cortes = address_point_id de address_points. O núcleo já fez essa ligação: events traz lat, lon, h3_9, ward e centreline_id.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `address_points` | `address_point_id` | inteiro |
| `building_permits_active` | `geo_id` | número decimal (DOUBLE) com o mesmo valor |
| `utility_cut_permits` | `geo_id` | inteiro; pode ser um ponto de endereço ou um cruzamento |

### Cruzamento de ruas

Interseção da malha viária. **Como cruzar:** geo_id dos cortes registrados em esquinas = intersection_id. As pontas de cada trecho de rua também apontam para cruzamentos.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `intersection_file` | `intersection_id` | inteiro; repetido em cerca de 2.100 casos |
| `utility_cut_permits` | `geo_id` | inteiro (34% das licenças são cruzamentos) |
| `toronto_centreline` | `from_intersection_id` | inteiro |
| `toronto_centreline` | `to_intersection_id` | inteiro |

### Trecho de rua (centreline)

Segmento da malha viária entre dois cruzamentos. **Como cruzar:** events.centreline_id existe para alvarás e cortes localizados por endereço. O recapeamento não tem esse código: liga-se às ruas pela célula H3. Os métodos do Analista ainda não trabalham por trecho.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `toronto_centreline` | `centreline_id` | inteiro |
| `address_points` | `centreline_id` | inteiro; trecho em frente ao endereço |

### Nome de rua

Nome do logradouro. **Como cruzar:** Não é chave confiável: as grafias diferem entre fontes (YONGE, Yonge St, texto livre). Use só para exibir ou filtrar por texto aproximado; para cruzar, use lugar, ward ou trecho.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `building_permits_active` | `street_name` | maiúsculas, sem o tipo (YONGE) |
| `address_points` | `linear_name_full` | com o tipo (Yonge St) |
| `toronto_centreline` | `linear_name_full` | com o tipo |
| `utility_cut_permits` | `display_desc` | texto livre: rua X entre Y e Z |
| `road_resurfacing` | `location` | texto livre com HTML: rua, de ... até ... |
| `bridge_structures` | `loc_desc` | texto livre: rua X sobre rua Y |

### Órgão ou empresa responsável

Quem pede, conduz ou responde pela obra ou estrutura. **Como cruzar:** Só por nome, e com cuidado: Toronto Water aparece como solicitante de cortes (client_group) e como divisão de projetos de capital. Projetos de capital não têm localização: o cruzamento é só no tempo (ano).

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `utility_cut_permits` | `client_group` | organização agrupada (12 valores) |
| `utility_cut_permits` | `client_name` | organização com divisão (310 grafias) |
| `capital_projects` | `delivery_division` | divisão da prefeitura que contrata |
| `capital_projects` | `project_owner_division` | divisão dona do projeto |
| `road_resurfacing` | `owner` | sempre Transportation Services |
| `bridge_structures` | `con_agency` | órgão responsável pela estrutura |
| `building_permits_active` | `builder_name` | construtora; preenchida em 5,4% |

### Data principal de cada fato

A data que posiciona cada registro no tempo. Os grãos diferem. **Como cruzar:** Use events.t_start e signals.period (mês ou ano). Ao cruzar duas fontes, trabalhe no grão mais grosso das duas: com recapeamento, pontes ou projetos de capital, só por ano.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `building_permits_active` | `issued_date` | dia; data de emissão |
| `utility_cut_permits` | `proposed_from_date` | dia; início previsto, não realizado |
| `road_resurfacing` | `start_year` | só o ano |
| `bridge_structures` | `last_insp` | só o ano (2024 ou 2025) |
| `capital_projects` | `target_award_year` | só o ano (2026 ou 2027) |

### Extensão de via

Comprimento de rua, em metros. **Como cruzar:** Para comparar áreas, use o normalizador road_km (km de via por célula ou ward, só classes viárias). length_m do recapeamento é quanto foi recapeado; o do centreline, o tamanho do trecho.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `toronto_centreline` | `length_m` | metros por trecho |
| `road_resurfacing` | `length_m` | metros recapeados por projeto |

### Valor em dinheiro

Valores de obra, em dólares canadenses. **Como cruzar:** Não são comparáveis: est_const_cost_num é valor declarado por alvará, e estimated_range é faixa estimada de contrato público. Não some nem compare os dois.

| Dataset | Coluna | Formato |
| :--- | :--- | :--- |
| `building_permits_active` | `est_const_cost_num` | CAD, número; valor declarado |
| `capital_projects` | `estimated_range` | faixa em texto (Up to $5M, $5M to $50M, Over $50M) |

## Tabelas do núcleo

Montadas pela ingestão a partir dos fatos; é sobre elas que as ferramentas e os métodos do Analista trabalham.

| Tabela | Uma linha por | Conteúdo |
| :--- | :--- | :--- |
| `catalog_datasets` | dataset | Manifesto (inclusive este dicionário), contagem de linhas, cobertura espacial e temporal medida, preenchimento de cada coluna |
| `catalog_concepts` | conceito | Os conceitos da seção anterior: colunas, formatos e como cruzar |
| `events` | registro de um fato | `dataset`, `event_id`; onde (`located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`); quando (`t_start`, `t_end`, `time_grain`) |
| `event_cells` | linha de recapeamento × célula | Células atravessadas e os metros em cada uma |
| `signals` | unidade × período × métrica × dimensão | Valor agregado; `unit_type` `h3_9`, `ward` ou `city`; `period` mês ou ano; `dimension` `_total` ou o nome da dimensão, com `dim_value`. Na célula só há totais |
| `normalizers` | célula e ward | `area_km2`, `road_km` (km de via, só classes viárias) e `address_points`: denominadores para comparar áreas de tamanhos diferentes |

## O que fica de fora

- Colunas de contato pessoal (`drop_columns` dos manifestos) nunca são carregadas.
- Colunas técnicas (`ckan_row_id`, `geometry` e as que começam com `_`) registram origem e versão da carga.
- Bairros (os 158 da cidade) e limites oficiais dos wards ainda não estão no lakehouse.
