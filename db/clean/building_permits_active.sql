-- Limpeza de building_permits_active (aplicada sobre a tabela carregada, mesmo nome).
-- 1. Mantém só a revisão mais recente de cada alvará (a fonte tem uma linha por revisão).
-- 2. Converte o valor declarado (texto) em número; valores inválidos viram NULL.
CREATE OR REPLACE TABLE building_permits_active AS
SELECT
    *,
    try_cast(replace(est_const_cost, ',', '') AS DOUBLE) AS est_const_cost_num
FROM building_permits_active
QUALIFY row_number() OVER (
    PARTITION BY permit_num
    ORDER BY try_cast(revision_num AS INTEGER) DESC NULLS LAST, issued_date DESC NULLS LAST
) = 1;
