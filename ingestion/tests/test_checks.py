"""Testes de colunas declarados em `checks` (ingestion/checks.py), com dados sintéticos e sem extensões."""

from pathlib import Path

import duckdb

from ingestion.catalog import Manifest
from ingestion.checks import column_checks

CLEAN = (Path(__file__).resolve().parents[2] / "db" / "clean" / "bridge_structures.sql").read_text(encoding="utf-8")

CHECK = {"column": "year_built_num", "from": "year_built", "missing": ["None"],
         "between": [1800, "current_year"], "min_converted": 0.98}


def _bridges(values: list[str | None]) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute("CREATE TABLE bridge_structures (year_built VARCHAR, condition VARCHAR)")
    con.executemany("INSERT INTO bridge_structures VALUES (?, 'Good')", [[v] for v in values])
    con.execute(CLEAN)
    return con


def _m(**check) -> Manifest:
    return Manifest(path=Path("bridge_structures.yml"), data={"name": "bridge_structures", "checks": [{**CHECK, **check}]})


def test_limpeza_converte_ano_e_deixa_vazio_o_resto():
    con = _bridges(["1963", " 1970 ", "None", "1911-1949", None, ""])
    got = [r[0] for r in con.execute("SELECT year_built_num FROM bridge_structures ORDER BY rowid").fetchall()]
    assert got == [1963, 1970, None, None, None, None]
    assert con.execute("SELECT typeof(year_built_num) FROM bridge_structures LIMIT 1").fetchone()[0] == "INTEGER"


def test_passa_com_none_e_poucos_intervalos():
    con = _bridges(["1963"] * 99 + ["1911-1949"] + ["None"] * 40)
    assert column_checks(con, [_m()], year=2026) == []


def test_falha_quando_a_fonte_muda_de_formato():
    # ex.: a fonte passa a mandar "1963.0" ou "c. 1963"
    con = _bridges(["1963.0"] * 50 + ["1963"] * 50)
    failures = column_checks(con, [_m()], year=2026)
    assert len(failures) == 1
    assert "50.0% de year_built convertido" in failures[0] and "1963.0" in failures[0]


def test_falha_com_ano_fora_da_faixa():
    con = _bridges(["1963", "2099", "0000"])
    failures = column_checks(con, [_m(min_converted=0)], year=2026)
    assert len(failures) == 1 and "2 valor(es) fora de [1800, 2026]" in failures[0]


def test_falha_quando_a_coluna_some():
    con = duckdb.connect()
    con.execute("CREATE TABLE bridge_structures (year_built VARCHAR)")
    assert "não existe na tabela" in column_checks(con, [_m()], year=2026)[0]
