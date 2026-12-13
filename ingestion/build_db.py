"""Gera data/toronto.duckdb a partir dos manifestos.

Uso: uv run python -m ingestion.build_db [--out data/toronto.duckdb] [--only nome1,nome2]

Carrega as tabelas de origem, aplica a limpeza e as dimensões mapeadas, liga tudo aos eixos
comuns (events, event_cells, signals, normalizers; ver ingestion/core.py), mede a cobertura,
grava o catálogo e os comentários e roda os testes de dados (ingestion/checks.py).
O banco é montado num arquivo temporário e só substitui o anterior se tudo der certo.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import duckdb
import yaml

from ingestion import core
from ingestion.catalog import ROOT, Manifest, load_concepts, load_manifests, validate, validate_concepts
from ingestion.checks import run_checks

DEFAULT_OUT = ROOT / "data" / "toronto.duckdb"


def _q(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def _lit(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def setup_extensions(con: duckdb.DuckDBPyConnection, require_geo: bool) -> bool:
    """Carrega httpfs e, se possível, h3. Retorna se a extensão geo está disponível.

    Em máquinas Windows com Controle de Aplicativos, as extensões nativas podem ser bloqueadas;
    o build local segue sem a etapa geo. No CI (Linux), use --require-geo.
    """
    con.execute("INSTALL httpfs; LOAD httpfs;")
    try:
        con.execute("INSTALL h3 FROM community; LOAD h3;")
        return True
    except duckdb.Error as exc:
        if require_geo:
            raise
        print(f"  AVISO: extensões geo indisponíveis nesta máquina ({type(exc).__name__}); etapa geo ignorada.")
        return False


def load_table(con: duckdb.DuckDBPyConnection, m: Manifest) -> None:
    select_cols = m.data.get("select_columns")
    drop_cols = m.data.get("drop_columns") or []
    if select_cols:
        projection = ", ".join(_q(c) for c in select_cols)
    elif drop_cols:
        projection = "* EXCLUDE (" + ", ".join(_q(c) for c in drop_cols) + ")"
    else:
        projection = "*"
    con.execute(
        f"CREATE OR REPLACE TABLE {_q(m.name)} AS "
        f"SELECT {projection} FROM read_parquet({_lit(m.source)})"
    )


def apply_cleaning(con: duckdb.DuckDBPyConnection, m: Manifest) -> None:
    ref = m.data.get("cleaning_sql")
    if ref:
        con.execute((ROOT / ref).read_text(encoding="utf-8"))


def apply_mapped_dimensions(con: duckdb.DuckDBPyConnection, m: Manifest) -> None:
    """Dimensões com `map`: cria a coluna aplicando as regras (regex, em ordem)."""
    for dim, spec in (m.data.get("dimensions") or {}).items():
        if not isinstance(spec, dict) or "map" not in spec:
            continue
        mapping = yaml.safe_load((ROOT / spec["map"]).read_text(encoding="utf-8"))
        whens = " ".join(
            f"WHEN regexp_matches(trim({_q(spec['from'])}), {_lit(r['pattern'])}, 'i') THEN {_lit(r['group'])}"
            for r in mapping["rules"]
        )
        con.execute(
            f"CREATE OR REPLACE TABLE {_q(m.name)} AS SELECT *, "
            f"CASE {whens} ELSE {_lit(mapping['default'])} END AS {_q(dim)} FROM {_q(m.name)}"
        )


def write_catalog(
    con: duckdb.DuckDBPyConnection, manifests: list[Manifest], stats: dict, coverage: dict
) -> None:
    con.execute(
        """
        CREATE OR REPLACE TABLE catalog_datasets (
            name VARCHAR PRIMARY KEY, title_pt VARCHAR, description_pt VARCHAR, role VARCHAR,
            source VARCHAR, row_count BIGINT, spatial_coverage DOUBLE, temporal_coverage DOUBLE,
            t_min DATE, t_max DATE, coverage JSON, manifest JSON, loaded_at TIMESTAMPTZ
        )
        """
    )
    for m in manifests:
        cov = coverage.get(m.name, {})
        con.execute(
            "INSERT INTO catalog_datasets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now())",
            [m.name, m.data["title_pt"], m.data["description_pt"], m.role, m.source,
             stats[m.name]["rows"], cov.get("spatial"), cov.get("temporal"), cov.get("t_min"),
             cov.get("t_max"), json.dumps(cov, ensure_ascii=False) if cov else None,
             json.dumps(m.data, ensure_ascii=False, default=str)],
        )
        comment = f"{m.data['title_pt']}. {m.data['description_pt']} Grão: {m.data['grain']}."
        con.execute(f"COMMENT ON TABLE {_q(m.name)} IS {_lit(comment)}")
        # O dicionário do manifesto vira comentário de cada coluna: aparece para quem consulta o banco.
        for col, spec in (m.data.get("columns") or {}).items():
            text = " ".join(
                part for part in (
                    spec["description"],
                    f"Unidade: {spec['unit']}." if spec.get("unit") else "",
                    f"Atenção: {spec['caveat']}" if spec.get("caveat") else "",
                ) if part
            )
            con.execute(f"COMMENT ON COLUMN {_q(m.name)}.{_q(col)} IS {_lit(text)}")
    con.execute(
        """
        CREATE OR REPLACE TABLE catalog_concepts (
            name VARCHAR PRIMARY KEY, title VARCHAR, description VARCHAR, how_to_cross VARCHAR, columns JSON,
            i18n JSON
        )
        """
    )
    for c in load_concepts():
        con.execute(
            "INSERT INTO catalog_concepts VALUES (?, ?, ?, ?, ?, ?)",
            [c["name"], c["title"], c["description"], c["how_to_cross"], json.dumps(c["columns"], ensure_ascii=False),
             json.dumps(c["i18n"], ensure_ascii=False) if c.get("i18n") else None],
        )
    con.execute(
        "COMMENT ON TABLE catalog_concepts IS 'Conceitos que aparecem em mais de um dataset: em que colunas "
        "estão, em que formato e como cruzar fontes por eles (catalog/concepts.yml).'"
    )
    con.execute(
        "COMMENT ON TABLE catalog_datasets IS "
        "'Catálogo de datasets: conteúdo dos manifestos, contagem de linhas, cobertura espacial "
        "e temporal medida (fração de registros localizados e com data válida) e data da carga.'"
    )


def compact(path: Path) -> Path:
    """Copia o banco para um arquivo novo, sem os blocos livres deixados pelas recriações de tabela.

    Preserva tabelas, dados e comentários. Reduz o arquivo em cerca de 30% (medido na Fase 1).
    """
    target = path.with_suffix(".compact.duckdb")
    target.unlink(missing_ok=True)
    con = duckdb.connect()
    try:
        con.execute(f"ATTACH {_lit(str(path))} AS src (READ_ONLY)")
        con.execute(f"ATTACH {_lit(str(target))} AS dst")
        con.execute("COPY FROM DATABASE src TO dst")
    finally:
        con.close()
    return target


CORE_REFERENCES = {"address_points", "intersection_file", "toronto_centreline"}


def build(out: Path, only: set[str] | None, require_geo: bool = False, checks: bool = True) -> dict:
    manifests = load_manifests()
    report = validate(manifests)
    report.errors.extend(validate_concepts(load_concepts(), manifests).errors)
    if not report.ok:
        raise SystemExit("Manifestos inválidos:\n" + "\n".join(report.errors))
    if only:
        # As referências são necessárias para localizar os fatos: sempre entram.
        manifests = [m for m in manifests if m.name in only or m.name in CORE_REFERENCES]

    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".building.duckdb")
    tmp.unlink(missing_ok=True)

    stats: dict = {}
    started = time.perf_counter()
    con = duckdb.connect(str(tmp))
    try:
        geo_available = setup_extensions(con, require_geo)
        for m in manifests:
            t0 = time.perf_counter()
            load_table(con, m)
            apply_cleaning(con, m)
            apply_mapped_dimensions(con, m)
            rows = con.execute(f"SELECT count(*) FROM {_q(m.name)}").fetchone()[0]
            stats[m.name] = {"rows": rows, "seconds": round(time.perf_counter() - t0, 2)}
            print(f"  {m.name:<28} {rows:>9,} linhas  {stats[m.name]['seconds']:>6}s")
        t0 = time.perf_counter()
        core.prepare_geo(con, manifests, geo_available)
        core.build_events(con, manifests)
        core.build_signals(con, manifests)
        core.build_normalizers(con, geo_available)
        core.write_core_comments(con)
        coverage = core.measure_coverage(con, manifests)
        core_stats = {
            t: con.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
            for t in ("events", "event_cells", "signals", "normalizers")
        }
        core_stats["seconds"] = round(time.perf_counter() - t0, 2)
        print(f"  núcleo: {core_stats}")
        write_catalog(con, manifests, stats, coverage)
        failures = run_checks(con, manifests, geo_available) if checks else []
        con.execute("CHECKPOINT")
    finally:
        con.close()

    if failures:
        # O banco anterior é preservado: um núcleo que falha nos testes nunca é publicado.
        tmp.unlink(missing_ok=True)
        raise SystemExit("Testes de dados falharam:\n  - " + "\n  - ".join(failures))

    uncompacted_mb = round(tmp.stat().st_size / 1e6, 1)
    compacted = compact(tmp)
    tmp.unlink()
    os.replace(compacted, out)
    result = {
        "file": str(out.relative_to(ROOT)),
        "size_mb": round(out.stat().st_size / 1e6, 1),
        "size_before_compaction_mb": uncompacted_mb,
        "build_seconds": round(time.perf_counter() - started, 1),
        "duckdb_version": duckdb.__version__,
        "geo": geo_available,
        "tables": stats,
        "core": core_stats,
        "coverage": coverage,
        "check_failures": failures,
    }
    (out.parent / "build_report.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--only", help="lista de datasets separados por vírgula")
    parser.add_argument("--require-geo", action="store_true", help="falhar se a extensão h3 não carregar (CI)")
    parser.add_argument("--no-checks", action="store_true", help="não rodar os testes de dados")
    args = parser.parse_args()
    only = set(args.only.split(",")) if args.only else None
    result = build(args.out.resolve(), only, args.require_geo, checks=not args.no_checks)
    print(json.dumps({k: v for k, v in result.items() if k not in ("tables", "coverage")}, indent=2, ensure_ascii=False))
    print(json.dumps(result["coverage"], indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
