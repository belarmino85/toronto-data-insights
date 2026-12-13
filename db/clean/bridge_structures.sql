-- Limpeza de bridge_structures, refeita a cada geração do banco:
-- - condition_class agrupa as 27 variações de condition (Good, Fair, Poor, Closed, Rehabilitation, Unknown);
-- - year_built_num é o ano de construção como número; year_built vem como texto da fonte, com "None"
--   para ano desconhecido e intervalos como "1911-1949", que ficam vazios (o teste de dados em
--   `checks` do manifesto falha se a parte que não converte crescer).
CREATE OR REPLACE TABLE bridge_structures AS
SELECT
    *,
    CASE
        WHEN condition IS NULL OR trim(condition) IN ('', 'None') THEN 'Unknown'
        WHEN lower(condition) LIKE 'closed%' THEN 'Closed'
        WHEN lower(condition) LIKE 'poor%' THEN 'Poor'
        WHEN lower(condition) LIKE 'fair%' THEN 'Fair'
        WHEN lower(condition) LIKE 'good%' THEN 'Good'
        WHEN lower(condition) LIKE '%culvert closed%' THEN 'Closed'
        WHEN lower(condition) LIKE '%rehabilitat%' THEN 'Rehabilitation'
        ELSE 'Unknown'
    END AS condition_class,
    CASE
        WHEN regexp_full_match(trim(CAST(year_built AS VARCHAR)), '\d{4}')
            THEN CAST(trim(CAST(year_built AS VARCHAR)) AS INTEGER)
    END AS year_built_num
FROM bridge_structures;
