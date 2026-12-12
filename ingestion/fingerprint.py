"""Impressão digital da ingestão: muda quando uma fonte ou o código que gera o banco muda.

Fontes: `sha256` de cada dataset no status.json publicado pelo lakehouse.
Código: hash dos manifestos, mapas, SQL de limpeza e módulos da ingestão.

Uso: uv run python -m ingestion.fingerprint [--out fingerprint.json]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

from ingestion.catalog import ROOT, load_manifests

STATUS_URL = (
    "https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse/resolve/main/status.json"
)
CODE_GLOBS = ("catalog/**/*.yml", "catalog/schema.json", "db/**/*.sql", "ingestion/*.py", "pyproject.toml", "uv.lock")


def code_hash(root: Path = ROOT) -> str:
    h = hashlib.sha256()
    files = sorted({p for g in CODE_GLOBS for p in root.glob(g) if p.is_file()})
    for p in files:
        h.update(p.relative_to(root).as_posix().encode())
        h.update(p.read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()


def source_hashes(status: dict, names: list[str]) -> dict[str, str | None]:
    datasets = status.get("datasets", {})
    return {n: (datasets.get(n) or {}).get("sha256") for n in names}


def fingerprint(status: dict) -> dict:
    names = [m.name for m in load_manifests()]
    sources = source_hashes(status, names)
    code = code_hash()
    combined = hashlib.sha256(json.dumps({"sources": sources, "code": code}, sort_keys=True).encode()).hexdigest()
    return {
        "fingerprint": combined,
        "code": code,
        "sources": sources,
        "status_generated_at": status.get("generated_at_utc"),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    with urllib.request.urlopen(STATUS_URL, timeout=30) as resp:  # noqa: S310 - URL fixa e pública
        status = json.load(resp)
    result = fingerprint(status)
    missing = [n for n, sha in result["sources"].items() if sha is None]
    if missing:
        print(f"AVISO: sem sha256 no status.json para {missing}", file=sys.stderr)
    text = json.dumps(result, indent=2)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
