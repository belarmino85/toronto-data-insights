"""Gabaritos do eval de exatidão (Roadmap P1-09).

Roda o SQL de cada pergunta de eval/golden.yml sobre o banco gerado pela ingestão (somente
leitura) e grava eval/golden.answers.json com os valores e a versão do banco.

Uso: uv run python -m ingestion.golden [--db data/toronto.duckdb] [--out eval/golden.answers.json]
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import duckdb
import yaml


def file_version(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:12]


def answers(questions: list[dict], con: duckdb.DuckDBPyConnection) -> list[dict]:
    out = []
    for q in questions:
        rows = con.sql(q["sql"]).fetchall()
        values = [None if r[0] is None else float(r[0]) for r in rows]
        out.append(
            {
                "id": q["id"],
                "tipo": q["tipo"],
                "pergunta": q["pergunta"],
                "tolerancia": float(q.get("tolerancia", 0)),
                "valores": values,
            }
        )
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="data/toronto.duckdb")
    ap.add_argument("--questions", default="eval/golden.yml")
    ap.add_argument("--out", default="eval/golden.answers.json")
    args = ap.parse_args()
    questions = yaml.safe_load(Path(args.questions).read_text(encoding="utf-8"))
    con = duckdb.connect(args.db, read_only=True)
    result = {"db_sha256_12": file_version(Path(args.db)), "perguntas": answers(questions, con)}
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(result['perguntas'])} gabaritos em {args.out}")


if __name__ == "__main__":
    main()
