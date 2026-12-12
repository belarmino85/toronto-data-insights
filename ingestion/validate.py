"""Valida os manifestos. Uso: uv run python -m ingestion.validate [--remote]

--remote também confere as colunas citadas contra o Parquet de origem no Hugging Face.
"""

from __future__ import annotations

import argparse
import sys

from ingestion.catalog import load_concepts, load_manifests, validate, validate_against_source, validate_concepts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remote", action="store_true", help="conferir colunas na fonte (rede)")
    args = parser.parse_args()

    manifests = load_manifests()
    report = validate(manifests)
    concepts = load_concepts()
    report.errors.extend(validate_concepts(concepts, manifests).errors)
    if report.ok and args.remote:
        import duckdb

        con = duckdb.connect()
        con.execute("INSTALL httpfs; LOAD httpfs;")
        report.errors.extend(validate_against_source(manifests, con).errors)

    for error in report.errors:
        print(f"ERRO  {error}")
    print(f"{len(manifests)} manifestos, {len(concepts)} conceitos, {len(report.errors)} erro(s).")
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
