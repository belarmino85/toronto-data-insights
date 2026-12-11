-- Limpeza de bridge_structures: agrupa as 27 variações de condition em condition_class
-- (Good, Fair, Poor, Closed, Rehabilitation, Unknown).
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
    END AS condition_class
FROM bridge_structures;
