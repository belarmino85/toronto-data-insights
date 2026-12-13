import duckdb

from ingestion.golden import answers


def test_answers_read_valor_column():
    con = duckdb.connect()
    con.sql("CREATE TABLE signals AS SELECT * FROM (VALUES ('a', 2.0), ('a', 3.0), ('b', 7.0)) t(k, value)")
    qs = [
        {"id": "x", "tipo": "kpi", "pergunta": "?", "sql": "SELECT sum(value) AS valor FROM signals"},
        {"id": "y", "tipo": "ranking", "pergunta": "?", "tolerancia": 0.005,
         "sql": "SELECT sum(value) AS valor FROM signals GROUP BY k ORDER BY valor DESC"},
    ]
    out = answers(qs, con)
    assert out[0]["valores"] == [12.0]
    assert out[1]["valores"] == [7.0, 5.0]
    assert out[1]["tolerancia"] == 0.005
