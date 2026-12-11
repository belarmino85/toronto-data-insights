-- Limpeza de utility_cut_permits.
-- Datas fora do intervalo válido do manifesto são tratadas pelo gerador de eventos;
-- aqui só se garante que fim >= início quando ambos existem.
CREATE OR REPLACE TABLE utility_cut_permits AS
SELECT
    * REPLACE (
        CASE WHEN proposed_to_date < proposed_from_date THEN proposed_from_date ELSE proposed_to_date END
            AS proposed_to_date
    )
FROM utility_cut_permits;
