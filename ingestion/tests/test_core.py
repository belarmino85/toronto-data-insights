"""Testes do núcleo (eventos, sinais, normalizadores e testes de dados) com dados sintéticos."""

from pathlib import Path

import duckdb
import pytest

from ingestion import core
from ingestion.catalog import Manifest
from ingestion.checks import run_checks


def _m(data: dict) -> Manifest:
    return Manifest(path=Path(f"{data['name']}.yml"), data=data)


@pytest.fixture()
def con():
    c = duckdb.connect()
    try:
        c.execute("INSTALL h3 FROM community; LOAD h3;")
    except duckdb.Error:
        pytest.skip("extensão h3 indisponível")
    yield c
    c.close()


def _point(lon: float, lat: float) -> str:
    return f'{{"type": "MultiPoint", "coordinates": [[{lon}, {lat}]]}}'


ADDRESS = _m({"name": "address_points", "role": "reference",
              "space": {"strategy": "point", "geometry_column": "geometry"}})
INTERSECTION = _m({"name": "intersection_file", "role": "reference",
                   "space": {"strategy": "point", "geometry_column": "geometry"}})
CENTRELINE = _m({"name": "toronto_centreline", "role": "reference", "id": "centreline_id",
                 "space": {"strategy": "line", "geometry_column": "geometry"}})
CUTS = _m({
    "name": "cuts", "role": "fact", "id": "permit", "drop_columns": ["contact_email"],
    "space": {"strategy": "geo_id_lookup", "key": "geo_id",
              "lookups": ["address_points.address_point_id", "intersection_file.intersection_id"],
              "min_coverage": 0.5},
    "time": {"start": "d0", "end": "d1", "granularity": "day", "valid_range": ["2000-01-01", "today+5y"]},
    "dimensions": {"kind": "kind_src"},
    "attributes": {"note": "note_src"},
    "metrics": {"cuts": "count(*)", "cut_days": "sum(date_diff('day', t_start, coalesce(t_end, t_start)) + 1)"},
})


def _world(con):
    con.execute(
        f"""
        CREATE TABLE address_points AS SELECT * FROM (VALUES
            (1, 10, '01', '{_point(-79.38, 43.65)}'),
            (2, 11, '02', '{_point(-79.40, 43.70)}')
        ) t(address_point_id, centreline_id, ward, geometry)
        """
    )
    # Interseção 7 repetida, como na fonte real.
    con.execute(
        f"""
        CREATE TABLE intersection_file AS SELECT * FROM (VALUES
            (7, '{_point(-79.39, 43.66)}'), (7, '{_point(-79.39, 43.66)}')
        ) t(intersection_id, geometry)
        """
    )
    line = '{"type": "MultiLineString", "coordinates": [[[-79.38, 43.65], [-79.38, 43.66]]]}'
    con.execute(
        f"""
        CREATE TABLE toronto_centreline AS SELECT * FROM (VALUES
            (10, 'Local', '{line}'), (11, 'Trail', '{line}')
        ) t(centreline_id, feature_code_desc, geometry)
        """
    )
    con.execute(
        """
        CREATE TABLE cuts AS SELECT * FROM (VALUES
            ('a', 1,    DATE '2024-01-10', DATE '2024-01-12', 'gas',   'x@y', 'ok'),
            ('b', 7,    DATE '2024-01-20', DATE '9960-01-01', 'water', 'x@y', '  '),
            ('c', NULL, DATE '1890-01-01', NULL,              'gas',   'x@y', NULL)
        ) t(permit, geo_id, d0, d1, kind_src, contact_email, note_src)
        """
    )


def test_line_length_matches_geodesic_scale(con):
    # 0,01 grau de latitude ~ 1.105,7 m.
    con.execute(
        "CREATE TABLE l AS SELECT 1 AS id, "
        "'{\"type\": \"MultiLineString\", \"coordinates\": [[[-79.38, 43.65], [-79.38, 43.66]]]}' AS g"
    )
    total, cells = con.execute(
        f"SELECT sum(length_m), count(DISTINCT h3_9) FROM ({core.line_samples_sql('l', 'id', 'g', True)})"
    ).fetchone()
    assert total == pytest.approx(1105.74, rel=1e-3)
    assert cells >= 5  # ~1,1 km atravessa várias células de ~350 m


def test_year_and_bounded_time_expressions(con):
    year = core.time_expr("y", "year")
    bounded = core._bounded("d", ["2000-01-01", "today"])
    row = con.execute(
        f"SELECT {year}, {bounded} FROM (SELECT 2025 AS y, DATE '1999-12-31' AS d)"
    ).fetchone()
    assert str(row[0]) == "2025-01-01"
    assert row[1] is None


def test_events_signals_and_normalizers(con):
    _world(con)
    manifests = [ADDRESS, INTERSECTION, CENTRELINE, CUTS]
    core.prepare_geo(con, manifests, geo=True)
    core.build_events(con, manifests)
    core.build_signals(con, manifests)
    core.build_normalizers(con, geo=True)

    events = {r[0]: r[1:] for r in con.execute(
        "SELECT event_id, located_by, ward, t_start IS NOT NULL, t_end FROM events ORDER BY 1"
    ).fetchall()}
    # Sem duplicar o evento da interseção repetida.
    assert sorted(events) == ["a", "b", "c"]
    assert events["a"][:2] == ("address_points", "01")
    assert events["b"][0] == "intersection_file"
    assert events["b"][3] is None  # fim no ano 9960 descartado
    assert events["c"][0] is None and events["c"][2] is False  # sem local; data de 1890 descartada

    cut_days = con.execute(
        "SELECT sum(value) FROM signals WHERE metric = 'cut_days' AND unit_type = 'city' AND dimension = '_total'"
    ).fetchone()[0]
    assert cut_days == 3 + 1  # 'a' dura 3 dias; 'b' sem fim conta 1; 'c' sem data fica fora

    gas = con.execute(
        "SELECT sum(value) FROM signals WHERE metric = 'cuts' AND unit_type = 'city' "
        "AND dimension = 'kind' AND dim_value = 'gas'"
    ).fetchone()[0]
    assert gas == 1

    # Cobertura por coluna: texto em branco conta como vazio.
    assert core.column_coverage(con, CUTS) == {"kind": 1.0, "note": round(1 / 3, 4)}

    road_km = con.execute("SELECT sum(road_km) FROM normalizers WHERE unit_type = 'h3_9'").fetchone()[0]
    assert road_km == pytest.approx(1.10574, rel=1e-3)  # a trilha não conta como via


def test_checks_catch_leaked_pii_and_low_coverage(con):
    _world(con)
    strict = _m({**CUTS.data, "space": {**CUTS.data["space"], "min_coverage": 0.9}})
    manifests = [ADDRESS, INTERSECTION, CENTRELINE, strict]
    core.prepare_geo(con, manifests, geo=True)
    core.build_events(con, manifests)
    core.build_signals(con, manifests)
    core.build_normalizers(con, geo=True)
    con.execute("CREATE TABLE catalog_datasets (name VARCHAR, row_count BIGINT, spatial_coverage DOUBLE, "
                "temporal_coverage DOUBLE, t_min DATE, t_max DATE, coverage JSON, manifest JSON)")

    failures = run_checks(con, manifests, geo=True)
    assert any("colunas proibidas" in f and "contact_email" in f for f in failures)
    assert any("cobertura espacial" in f for f in failures)
