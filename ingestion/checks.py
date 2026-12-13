"""Testes de dados derivados dos manifestos (PRD seção 12).

Rodam ao fim de cada build; qualquer falha impede que o banco novo substitua o anterior.
"""

from __future__ import annotations

import datetime as dt

import duckdb

from ingestion.catalog import Manifest
from ingestion.core import TORONTO_BBOX

CORE_CONTRACT = {
    "events": {"dataset", "event_id", "located_by", "lat", "lon", "h3_9", "ward",
               "centreline_id", "t_start", "t_end", "time_grain"},
    "event_cells": {"dataset", "event_id", "h3_9", "length_m"},
    "signals": {"dataset", "metric", "unit_type", "h3_9", "ward", "period", "period_grain",
                "dimension", "dim_value", "value"},
    "normalizers": {"unit_type", "h3_9", "ward", "area_km2", "road_km", "address_points"},
    "catalog_datasets": {"name", "row_count", "spatial_coverage", "temporal_coverage",
                         "t_min", "t_max", "coverage", "manifest"},
    "catalog_concepts": {"name", "title", "description", "how_to_cross", "columns"},
}

DEFAULT_MIN_TEMPORAL = 0.5

# Colunas que só registram a origem da carga; não precisam de descrição no manifesto.
TECHNICAL_COLUMNS = {"ckan_row_id", "geometry"}


def is_technical_column(name: str) -> bool:
    return name.startswith("_") or name in TECHNICAL_COLUMNS
ROAD_KM_RANGE = (4_500, 8_000)  # vias de Toronto (classes viárias), em km


def _columns(con: duckdb.DuckDBPyConnection, table: str) -> set[str]:
    return {
        r[0]
        for r in con.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_name = ?", [table]
        ).fetchall()
    }


def column_checks(con: duckdb.DuckDBPyConnection, manifests: list[Manifest], year: int | None = None) -> list[str]:
    """Testes de colunas declarados em `checks` no manifesto: faixa de valores e taxa de conversão."""
    year = year or dt.date.today().year
    fail: list[str] = []
    for m in manifests:
        for check in m.data.get("checks") or []:
            col = check["column"]
            if col not in _columns(con, m.name):
                fail.append(f"{m.name}: checks: coluna {col} não existe na tabela")
                continue
            if "between" in check:
                lo, hi = (year if b == "current_year" else b for b in check["between"])
                out, sample = con.execute(
                    f'SELECT count(*), list(DISTINCT "{col}")[1:5] FROM "{m.name}" '
                    f'WHERE "{col}" IS NOT NULL AND NOT ("{col}" BETWEEN ? AND ?)',
                    [lo, hi],
                ).fetchone()
                if out:
                    fail.append(f"{m.name}.{col}: {out} valor(es) fora de [{lo}, {hi}], ex.: {sample}")
            if "min_converted" in check:
                src = check["from"]
                missing = [str(v) for v in check.get("missing") or []]
                filled, converted, sample = con.execute(
                    f"""
                    SELECT count(*), count("{col}"),
                           list(DISTINCT CAST("{src}" AS VARCHAR)) FILTER (WHERE "{col}" IS NULL)[1:5]
                    FROM "{m.name}"
                    WHERE "{src}" IS NOT NULL AND trim(CAST("{src}" AS VARCHAR)) <> ''
                      AND NOT list_contains(?::VARCHAR[], trim(CAST("{src}" AS VARCHAR)))
                    """,
                    [missing],
                ).fetchone()
                rate = converted / filled if filled else 1.0
                if rate < check["min_converted"]:
                    fail.append(
                        f"{m.name}.{col}: só {rate:.1%} de {src} convertido (mínimo {check['min_converted']:.0%}); "
                        f"não convertidos, ex.: {sample}"
                    )
    return fail


def run_checks(con: duckdb.DuckDBPyConnection, manifests: list[Manifest], geo: bool) -> list[str]:
    fail: list[str] = column_checks(con, manifests)

    for table, expected in CORE_CONTRACT.items():
        missing = expected - _columns(con, table)
        if missing:
            fail.append(f"{table}: colunas ausentes {sorted(missing)}")

    for m in manifests:
        present = _columns(con, m.name)
        leaked = set(m.data.get("drop_columns") or []) & present
        if leaked:
            fail.append(f"{m.name}: colunas proibidas carregadas {sorted(leaked)}")
        documented = set((m.data.get("columns") or {}).keys())
        if documented:
            ghost = documented - present
            if ghost:
                fail.append(f"{m.name}: colunas documentadas que não existem na tabela {sorted(ghost)}")
            undocumented = {c for c in present - documented if not is_technical_column(c)}
            if undocumented:
                fail.append(f"{m.name}: colunas carregadas sem descrição no manifesto {sorted(undocumented)}")

    for m in (m for m in manifests if m.role == "fact"):
        rows = con.execute(f'SELECT count(*) FROM "{m.name}"').fetchone()[0]
        n, distinct, located, cells, dated, out_of_box = con.execute(
            f"""
            SELECT count(*), count(DISTINCT event_id), count(lat), count(h3_9), count(t_start),
                   count(*) FILTER (WHERE lat IS NOT NULL AND NOT (
                       lat BETWEEN {TORONTO_BBOX['lat'][0]} AND {TORONTO_BBOX['lat'][1]}
                       AND lon BETWEEN {TORONTO_BBOX['lon'][0]} AND {TORONTO_BBOX['lon'][1]}))
            FROM events WHERE dataset = ?
            """,
            [m.name],
        ).fetchone()
        if n != rows:
            fail.append(f"{m.name}: {n} eventos para {rows} linhas de origem")
        if distinct != n:
            fail.append(f"{m.name}: event_id repetido ({n - distinct} duplicados)")
        if not n:
            continue

        strategy = m.space.get("strategy", "none")
        if strategy != "none":
            minimum = m.space.get("min_coverage", 0.0)
            if located / n < minimum:
                fail.append(f"{m.name}: cobertura espacial {located / n:.1%} abaixo do mínimo {minimum:.0%}")
            if geo and cells / n < minimum:
                fail.append(f"{m.name}: cobertura H3 {cells / n:.1%} abaixo do mínimo {minimum:.0%}")
            if out_of_box:
                fail.append(f"{m.name}: {out_of_box} eventos fora do envelope de Toronto")

        min_temporal = m.time.get("min_coverage", DEFAULT_MIN_TEMPORAL)
        if dated / n < min_temporal:
            fail.append(f"{m.name}: cobertura temporal {dated / n:.1%} abaixo do mínimo {min_temporal:.0%}")

        if m.data.get("metrics"):
            levels = {
                r[0]
                for r in con.execute(
                    "SELECT DISTINCT unit_type FROM signals WHERE dataset = ?", [m.name]
                ).fetchall()
            }
            expected = {"city"} | ({"ward"} if strategy != "none" else set())
            if geo and strategy != "none":
                expected.add("h3_9")
            if expected - levels:
                fail.append(f"{m.name}: sinais vazios nos níveis {sorted(expected - levels)}")

    wards = con.execute("SELECT count(DISTINCT ward) FROM address_points").fetchone()[0]
    ward_rows = con.execute("SELECT count(*) FROM normalizers WHERE unit_type = 'ward'").fetchone()[0]
    if ward_rows != wards:
        fail.append(f"normalizers: {ward_rows} wards para {wards} na fonte")
    if geo:
        cells, road_km = con.execute(
            "SELECT count(*), sum(road_km) FROM normalizers WHERE unit_type = 'h3_9'"
        ).fetchone()
        if not cells:
            fail.append("normalizers: nenhuma célula H3")
        elif not (ROAD_KM_RANGE[0] <= (road_km or 0) <= ROAD_KM_RANGE[1]):
            fail.append(f"normalizers: {road_km:.0f} km de via fora do intervalo esperado {ROAD_KM_RANGE}")

    return fail
