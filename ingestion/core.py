"""Núcleo de dados (PRD seção 6): eixos comuns, eventos, sinais e normalizadores.

Tudo é gerado a partir dos manifestos; nenhum cruzamento é escrito par a par.

- Pontos e linhas vêm como GeoJSON em texto. As coordenadas são lidas com funções JSON do
  DuckDB, sem a extensão spatial; apenas a célula H3 depende da extensão h3. Sem h3 (máquina
  local bloqueada), as colunas `h3_9` ficam nulas e o resto do núcleo é gerado igual.
- Linhas são amostradas a cada ~25 m (bem abaixo da aresta de ~174 m da célula H3 res. 9);
  cada amostra leva a sua fração do comprimento, o que dá metros de via por célula.
- Comprimentos usam a aproximação equirretangular local, com erro desprezível na escala
  de uma cidade.
"""

from __future__ import annotations

import json

import duckdb

from ingestion.catalog import Manifest, resolve_date_bound

SAMPLE_STEP_M = 25.0
M_PER_DEG_LAT = 110_574.0
M_PER_DEG_LON_EQUATOR = 111_320.0

# Envelope de Toronto com folga: coordenadas fora dele indicam erro de fonte.
TORONTO_BBOX = {"lat": (43.40, 44.10), "lon": (-79.90, -78.90)}

# Classes de toronto_centreline que contam como via no normalizador road_km. Ficam de fora
# trilhas, rios, ferrovias, linhas de transmissão, orla e linhas técnicas.
ROAD_FEATURE_CLASSES = (
    "Local", "Collector", "Minor Arterial", "Major Arterial", "Expressway", "Laneway",
    "Expressway Ramp", "Major Arterial Ramp", "Minor Arterial Ramp", "Collector Ramp",
    "Other Ramp", "Busway", "Access Road",
)

# Dimensões só nos níveis ward e cidade; na célula H3 apenas totais (controle de tamanho).
UNIT_LEVELS_WITH_DIMENSIONS = ("ward", "city")


def _q(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def _lit(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def h3_expr(lat: str, lon: str, geo: bool) -> str:
    return f"h3_latlng_to_cell({lat}, {lon}, 9)" if geo else "CAST(NULL AS UBIGINT)"


# --------------------------------------------------------------------------- referências


def add_point_columns(con: duckdb.DuckDBPyConnection, m: Manifest, geo: bool) -> None:
    """Pontos: troca o GeoJSON por lat/lon (menor e direto) e adiciona a célula H3."""
    col = m.space["geometry_column"]
    con.execute(
        f"""
        CREATE OR REPLACE TABLE {_q(m.name)} AS
        WITH p AS (
            SELECT * EXCLUDE ({_q(col)}),
                   CAST(json_extract({_q(col)}, '$.coordinates[0][1]') AS DOUBLE) AS lat,
                   CAST(json_extract({_q(col)}, '$.coordinates[0][0]') AS DOUBLE) AS lon
            FROM {_q(m.name)}
        )
        SELECT *, CASE WHEN lat IS NOT NULL THEN {h3_expr('lat', 'lon', geo)} END AS h3_9 FROM p
        """
    )


def line_samples_sql(table: str, id_col: str, geom_col: str, geo: bool) -> str:
    """Amostras ao longo das linhas: (id, lat, lon, length_m, h3_9)."""
    return f"""
        WITH parts AS (
            SELECT {_q(id_col)} AS id,
                   unnest(CAST(json_extract({_q(geom_col)}, '$.coordinates') AS DOUBLE[][][])) AS coords
            FROM {_q(table)}
            WHERE {_q(geom_col)} IS NOT NULL
        ),
        idx AS (
            SELECT id, coords, unnest(range(1, len(coords))) AS i FROM parts WHERE len(coords) >= 2
        ),
        segs AS (
            SELECT id,
                   coords[i][1] AS lon1, coords[i][2] AS lat1,
                   coords[i + 1][1] AS lon2, coords[i + 1][2] AS lat2
            FROM idx
        ),
        seglen AS (
            SELECT *,
                   sqrt(pow((lon2 - lon1) * cos(radians((lat1 + lat2) / 2)) * {M_PER_DEG_LON_EQUATOR}, 2)
                        + pow((lat2 - lat1) * {M_PER_DEG_LAT}, 2)) AS len_m
            FROM segs
        ),
        nsamp AS (
            SELECT *, greatest(1, CAST(ceil(len_m / {SAMPLE_STEP_M}) AS INTEGER)) AS n FROM seglen
        ),
        samples AS (
            SELECT id, len_m / n AS length_m,
                   lat1 + (lat2 - lat1) * ((k + 0.5) / n) AS lat,
                   lon1 + (lon2 - lon1) * ((k + 0.5) / n) AS lon
            FROM (SELECT *, unnest(range(n)) AS k FROM nsamp)
        )
        SELECT id, lat, lon, length_m, {h3_expr('lat', 'lon', geo)} AS h3_9 FROM samples
    """


def add_line_columns(con: duckdb.DuckDBPyConnection, m: Manifest, id_col: str, geo: bool) -> None:
    """Linhas: comprimento, ponto médio aproximado e célula principal; células em `_cells_<nome>`."""
    col = m.space["geometry_column"]
    samples = f"_samples_{m.name}"
    con.execute(f"CREATE OR REPLACE TEMP TABLE {_q(samples)} AS {line_samples_sql(m.name, id_col, col, geo)}")
    con.execute(
        f"""
        CREATE OR REPLACE TEMP TABLE {_q('_cells_' + m.name)} AS
        SELECT id, h3_9, sum(length_m) AS length_m FROM {_q(samples)} WHERE h3_9 IS NOT NULL GROUP BY ALL
        """
    )
    con.execute(
        f"""
        CREATE OR REPLACE TABLE {_q(m.name)} AS
        WITH agg AS (
            SELECT id, sum(length_m) AS length_m,
                   sum(lat * length_m) / nullif(sum(length_m), 0) AS lat,
                   sum(lon * length_m) / nullif(sum(length_m), 0) AS lon
            FROM {_q(samples)} GROUP BY id
        ),
        main_cell AS (
            SELECT id, h3_9 FROM {_q('_cells_' + m.name)}
            QUALIFY row_number() OVER (PARTITION BY id ORDER BY length_m DESC, h3_9) = 1
        )
        SELECT t.* EXCLUDE ({_q(col)}), agg.length_m, agg.lat, agg.lon, main_cell.h3_9,
               t.{_q(col)}
        FROM {_q(m.name)} t
        LEFT JOIN agg ON agg.id = t.{_q(id_col)}
        LEFT JOIN main_cell ON main_cell.id = t.{_q(id_col)}
        """
    )


def prepare_geo(con: duckdb.DuckDBPyConnection, manifests: list[Manifest], geo: bool) -> None:
    for m in manifests:
        strategy = m.space.get("strategy")
        if strategy == "point":
            add_point_columns(con, m, geo)
        elif strategy == "line":
            id_col = m.data.get("id") or m.data.get("line_id") or "centreline_id"
            add_line_columns(con, m, id_col, geo)


# --------------------------------------------------------------------------- tempo


def time_expr(column: str | None, granularity: str) -> str:
    if not column:
        return "CAST(NULL AS DATE)"
    c = _q(column)
    if granularity == "year":
        return (
            f"CASE WHEN try_cast({c} AS INTEGER) BETWEEN 1800 AND 2200 "
            f"THEN make_date(try_cast({c} AS INTEGER), 1, 1) END"
        )
    return f"try_cast({c} AS DATE)"


def _bounded(expr: str, valid_range: list[str] | None) -> str:
    if not valid_range:
        return expr
    lo, hi = (resolve_date_bound(v) for v in valid_range)
    return f"CASE WHEN ({expr}) BETWEEN {lo} AND {hi} THEN ({expr}) END"


# --------------------------------------------------------------------------- eventos


def _cell_ward_sql() -> str:
    # Ward de uma célula: o mais frequente entre os pontos de endereço dela; empate pelo menor
    # código, para o resultado ser o mesmo a cada build.
    return """
        SELECT h3_9, ward FROM (
            SELECT h3_9, ward, count(*) AS n FROM address_points WHERE h3_9 IS NOT NULL GROUP BY ALL
        )
        QUALIFY row_number() OVER (PARTITION BY h3_9 ORDER BY n DESC, ward) = 1
    """


def build_events(con: duckdb.DuckDBPyConnection, manifests: list[Manifest]) -> None:
    con.execute(
        """
        CREATE OR REPLACE TABLE events (
            dataset VARCHAR NOT NULL, event_id VARCHAR NOT NULL, located_by VARCHAR,
            lat DOUBLE, lon DOUBLE, h3_9 UBIGINT, ward VARCHAR, centreline_id BIGINT,
            t_start DATE, t_end DATE, time_grain VARCHAR
        )
        """
    )
    con.execute(
        "CREATE OR REPLACE TABLE event_cells (dataset VARCHAR, event_id VARCHAR, h3_9 UBIGINT, length_m DOUBLE)"
    )
    con.execute(f"CREATE OR REPLACE TEMP TABLE _cell_ward AS {_cell_ward_sql()}")

    for m in (m for m in manifests if m.role == "fact"):
        t = m.time
        grain = t.get("granularity", "day")
        start = _bounded(time_expr(t.get("start"), grain), t.get("valid_range"))
        end_raw = _bounded(time_expr(t.get("end"), grain), t.get("valid_range"))
        id_col = _q(m.data["id"])
        strategy = m.space.get("strategy", "none")

        if strategy == "geo_id_lookup":
            key = f"try_cast({_q(m.space['key'])} AS BIGINT)"
            joins, located, lat, lon, h3, ward, cl = [], [], [], [], [], [], []
            for i, lookup in enumerate(m.space["lookups"]):
                table, column = lookup.split(".")
                a = f"l{i}"
                # Uma linha por chave: intersection_file repete interseções (mesma geometria).
                ref = f"(SELECT * FROM {_q(table)} QUALIFY row_number() OVER (PARTITION BY {_q(column)}) = 1)"
                joins.append(f"LEFT JOIN {ref} {a} ON {a}.{_q(column)} = {key}")
                located.append(f"WHEN {a}.{_q(column)} IS NOT NULL THEN {_lit(table)}")
                lat.append(f"{a}.lat")
                lon.append(f"{a}.lon")
                h3.append(f"{a}.h3_9")
                if table == "address_points":
                    ward.append(f"{a}.ward")
                    cl.append(f"{a}.centreline_id")
            select_loc = (
                f"CASE {' '.join(located)} END AS located_by, coalesce({', '.join(lat)}) AS lat, "
                f"coalesce({', '.join(lon)}) AS lon, coalesce({', '.join(h3)}) AS h3_9, "
                f"{'coalesce(' + ', '.join(ward) + ', cw.ward)' if ward else 'cw.ward'} AS ward, "
                f"{'coalesce(' + ', '.join(cl) + ')' if cl else 'NULL'} AS centreline_id"
            )
            from_sql = f"{_q(m.name)} s {' '.join(joins)} LEFT JOIN _cell_ward cw ON cw.h3_9 = coalesce({', '.join(h3)})"
        elif strategy in ("point", "line"):
            select_loc = (
                f"CASE WHEN s.lat IS NOT NULL THEN {_lit(strategy)} END AS located_by, s.lat, s.lon, "
                "s.h3_9, cw.ward, NULL AS centreline_id"
            )
            from_sql = f"{_q(m.name)} s LEFT JOIN _cell_ward cw ON cw.h3_9 = s.h3_9"
        else:
            select_loc = "NULL, NULL, NULL, NULL, NULL, NULL"
            from_sql = f"{_q(m.name)} s"

        con.execute(
            f"""
            INSERT INTO events
            SELECT {_lit(m.name)}, CAST(s.{id_col} AS VARCHAR), {select_loc},
                   {start} AS t_start,
                   CASE WHEN {end_raw} >= {start} THEN {end_raw} END AS t_end,
                   {_lit(grain)}
            FROM {from_sql}
            """
        )
        if strategy == "line":
            con.execute(
                f"INSERT INTO event_cells SELECT {_lit(m.name)}, CAST(id AS VARCHAR), h3_9, length_m "
                f"FROM {_q('_cells_' + m.name)}"
            )


# --------------------------------------------------------------------------- sinais


def build_signals(con: duckdb.DuckDBPyConnection, manifests: list[Manifest]) -> None:
    con.execute(
        """
        CREATE OR REPLACE TABLE signals (
            dataset VARCHAR NOT NULL, metric VARCHAR NOT NULL, unit_type VARCHAR NOT NULL,
            h3_9 UBIGINT, ward VARCHAR, period DATE NOT NULL, period_grain VARCHAR NOT NULL,
            dimension VARCHAR NOT NULL, dim_value VARCHAR, value DOUBLE
        )
        """
    )
    for m in (m for m in manifests if m.role == "fact" and m.data.get("metrics")):
        grain = "year" if m.time.get("granularity") == "year" else "month"
        strategy = m.space.get("strategy", "none")
        # Linhas contam em cada célula que atravessam; os demais, na célula do evento.
        cell_join = (
            "LEFT JOIN event_cells ec ON ec.dataset = e.dataset AND ec.event_id = e.event_id"
            if strategy == "line"
            else ""
        )
        cell_col = "ec.h3_9" if strategy == "line" else "e.h3_9"
        base = f"""
            SELECT s.*, {cell_col} AS _h3, e.ward AS _ward, date_trunc({_lit(grain)}, e.t_start) AS _period,
                   e.t_start, e.t_end
            FROM {_q(m.name)} s
            JOIN events e ON e.dataset = {_lit(m.name)} AND e.event_id = CAST(s.{_q(m.data['id'])} AS VARCHAR)
            {cell_join}
            WHERE e.t_start IS NOT NULL
        """
        # Dimensão com `map` vira coluna de mesmo nome; as demais apontam para a coluna de origem.
        dims = {
            name: (name if isinstance(spec, dict) else spec)
            for name, spec in (m.data.get("dimensions") or {}).items()
        }
        levels = [("h3_9", "_h3", "NULL")] if strategy != "none" else []
        if strategy != "none":
            levels.append(("ward", "NULL", "_ward"))
        levels.append(("city", "NULL", "NULL"))

        for metric, expr in m.data["metrics"].items():
            for unit, h3_col, ward_col in levels:
                not_null = {"h3_9": "_h3 IS NOT NULL", "ward": "_ward IS NOT NULL", "city": "TRUE"}[unit]
                breakdowns = [("_total", "NULL")]
                if unit in UNIT_LEVELS_WITH_DIMENSIONS:
                    breakdowns += [(d, f"CAST({_q(c)} AS VARCHAR)") for d, c in dims.items()]
                for dim, dim_expr in breakdowns:
                    con.execute(
                        f"""
                        INSERT INTO signals
                        SELECT {_lit(m.name)}, {_lit(metric)}, {_lit(unit)},
                               {h3_col}, {ward_col}, _period, {_lit(grain)},
                               {_lit(dim)}, {dim_expr}, CAST({expr} AS DOUBLE)
                        FROM ({base}) b
                        WHERE {not_null}
                        GROUP BY ALL
                        """
                    )


# --------------------------------------------------------------------------- normalizadores


def build_normalizers(con: duckdb.DuckDBPyConnection, geo: bool) -> None:
    area = "h3_cell_area(h3_9, 'km^2')" if geo else "CAST(NULL AS DOUBLE)"
    con.execute(
        f"""
        CREATE OR REPLACE TABLE normalizers AS
        WITH road AS (
            SELECT c.h3_9, sum(c.length_m) / 1000 AS road_km
            FROM _cells_toronto_centreline c
            JOIN toronto_centreline t ON t.centreline_id = c.id
            WHERE t.feature_code_desc IN ({", ".join(_lit(v) for v in ROAD_FEATURE_CLASSES)})
            GROUP BY c.h3_9
        ),
        addr AS (
            SELECT h3_9, count(*) AS address_points FROM address_points WHERE h3_9 IS NOT NULL GROUP BY h3_9
        ),
        cells AS (
            SELECT coalesce(road.h3_9, addr.h3_9) AS h3_9, coalesce(road_km, 0) AS road_km,
                   coalesce(address_points, 0) AS address_points
            FROM road FULL JOIN addr ON addr.h3_9 = road.h3_9
        )
        SELECT 'h3_9' AS unit_type, c.h3_9, cw.ward, {area.replace('h3_9', 'c.h3_9')} AS area_km2,
               c.road_km, c.address_points
        FROM cells c LEFT JOIN _cell_ward cw ON cw.h3_9 = c.h3_9
        """
    )
    con.execute(
        """
        INSERT INTO normalizers
        SELECT 'ward', NULL, a.ward, c.area_km2, c.road_km, a.address_points
        FROM (SELECT ward, count(*) AS address_points FROM address_points GROUP BY ward) a
        LEFT JOIN (
            SELECT ward, sum(area_km2) AS area_km2, sum(road_km) AS road_km
            FROM normalizers WHERE unit_type = 'h3_9' AND ward IS NOT NULL GROUP BY ward
        ) c ON c.ward = a.ward
        """
    )


# --------------------------------------------------------------------------- cobertura


def column_coverage(con: duckdb.DuckDBPyConnection, m: Manifest) -> dict[str, float]:
    """Fração de linhas com valor preenchido (não nulo, não vazio) em cada dimensão, atributo e
    coluna documentada (chave: nome da dimensão ou do atributo; para colunas, o nome da coluna)."""
    cols = {
        name: (spec if isinstance(spec, str) else name)
        for name, spec in (m.data.get("dimensions") or {}).items()
    }
    cols.update(m.data.get("attributes") or {})
    for col in m.data.get("columns") or {}:
        cols.setdefault(col, col)
    if not cols:
        return {}
    exprs = ", ".join(
        f"count(nullif(trim(CAST({_q(col)} AS VARCHAR)), ''))" for col in cols.values()
    )
    row = con.execute(f"SELECT count(*), {exprs} FROM {_q(m.name)}").fetchone()
    total = row[0] or 0
    return {name: round(row[i + 1] / total, 4) if total else 0.0 for i, name in enumerate(cols)}


def measure_coverage(con: duckdb.DuckDBPyConnection, manifests: list[Manifest]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for m in (m for m in manifests if m.role == "fact"):
        row = con.execute(
            """
            SELECT count(*), count(lat), count(h3_9), count(ward), count(t_start),
                   min(t_start), max(t_start)
            FROM events WHERE dataset = ?
            """,
            [m.name],
        ).fetchone()
        n = row[0] or 0
        by = dict(
            con.execute(
                "SELECT coalesce(located_by, 'não localizado'), count(*) FROM events WHERE dataset = ? GROUP BY 1",
                [m.name],
            ).fetchall()
        )
        out[m.name] = {
            "events": n,
            "columns": column_coverage(con, m),
            "spatial": round(row[1] / n, 4) if n and m.space.get("strategy") != "none" else None,
            "h3": round(row[2] / n, 4) if n and m.space.get("strategy") != "none" else None,
            "ward": round(row[3] / n, 4) if n and m.space.get("strategy") != "none" else None,
            "temporal": round(row[4] / n, 4) if n else None,
            "t_min": str(row[5]) if row[5] else None,
            "t_max": str(row[6]) if row[6] else None,
            "located_by": by,
        }
    return out


# --------------------------------------------------------------------------- comentários

CORE_COMMENTS = {
    "events": (
        "Um registro por linha de origem de cada dataset de fatos, ligado aos eixos comuns "
        "(célula H3 res. 9, ward, trecho de via e tempo).",
        {
            "dataset": "Nome do dataset de origem (ver catalog_datasets).",
            "event_id": "Identificador do registro na tabela de origem, como texto.",
            "located_by": "Como foi localizado: address_points, intersection_file, point, line ou nulo.",
            "lat": "Latitude (WGS84). Para linhas, ponto médio ponderado pelo comprimento.",
            "lon": "Longitude (WGS84).",
            "h3_9": "Célula H3 resolução 9 (cerca de 0,1 km²). Para linhas, a célula com mais metros.",
            "ward": "Ward municipal (código de 2 dígitos). De address_points ou, se não houver, o ward mais frequente da célula.",
            "centreline_id": "Trecho de via, quando o endereço informa.",
            "t_start": "Data principal; nula se ausente ou fora do intervalo válido do manifesto.",
            "t_end": "Data final, quando o dataset tem intervalo.",
            "time_grain": "Precisão da data: day ou year (datas anuais caem em 1º de janeiro).",
        },
    ),
    "event_cells": (
        "Células H3 atravessadas por eventos de linha, com os metros em cada célula.",
        {"length_m": "Metros da linha dentro da célula."},
    ),
    "signals": (
        "Valores agregados por unidade espacial, período, dataset, métrica e dimensão. "
        "Base para correlação, anomalias e defasagem. Na célula H3 só há totais (dimension = '_total').",
        {
            "unit_type": "h3_9, ward ou city (cidade inteira).",
            "period": "Início do período (mês ou ano).",
            "period_grain": "month ou year.",
            "dimension": "Dimensão do manifesto ou '_total'.",
            "dim_value": "Valor da dimensão; nulo em '_total'.",
            "value": "Valor da métrica no grupo.",
        },
    ),
    "normalizers": (
        "Denominadores por célula H3 e por ward: área, km de via e pontos de endereço. "
        "Use para comparar taxas, nunca contagens brutas entre áreas de tamanhos diferentes.",
        {
            "area_km2": "Área em km² (célula H3; para ward, soma das células atribuídas a ele).",
            "road_km": "Quilômetros de via dentro da unidade (toronto_centreline, só classes viárias: sem trilhas, rios, ferrovias nem orla).",
            "address_points": "Número de pontos de endereço na unidade.",
        },
    ),
}


def write_core_comments(con: duckdb.DuckDBPyConnection) -> None:
    for table, (table_comment, columns) in CORE_COMMENTS.items():
        con.execute(f"COMMENT ON TABLE {_q(table)} IS {_lit(table_comment)}")
        for column, text in columns.items():
            con.execute(f"COMMENT ON COLUMN {_q(table)}.{_q(column)} IS {_lit(text)}")


def coverage_json(cov: dict) -> str:
    return json.dumps(cov, ensure_ascii=False)
