"""Publicação do banco num dataset público do Hugging Face (ADR-001, opção A3).

    uv run --with huggingface_hub python scripts/hf_db.py check   fingerprint.json   -> "changed" ou "unchanged"
    uv run --with huggingface_hub python scripts/hf_db.py publish fingerprint.json   -> envia o banco e troca o ponteiro

Cada versão vai para db/toronto-<data>-<impressão>.duckdb; o ponteiro db/current.json diz qual é
a vigente. O servidor lê o ponteiro sem token (DUCKDB_BASE_URL) e o relê a cada 15 minutos, então a
troca não exige deploy. As duas versões anteriores ficam para as instâncias ainda abertas com elas.
O banco só tem dados abertos da prefeitura, sem as colunas de drop_columns dos manifestos.
A leitura (check) é pública; a publicação requer HF_TOKEN com escrita (segredo do GitHub Actions).
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

REPO = os.environ.get("HF_DB_REPO", "belarminodrive/toronto-data-insights-db")
POINTER = "db/current.json"
PREFIX = "db/toronto-"
KEEP_VERSIONS = 3
BASE = f"https://huggingface.co/datasets/{REPO}/resolve/main/"


def read_pointer():
    try:
        with urllib.request.urlopen(BASE + POINTER, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code in (401, 404):  # repositório ou ponteiro ainda não existem
            return None
        raise


def check(fp):
    current = read_pointer()
    changed = not current or current.get("fingerprint") != fp["fingerprint"]
    print("changed" if changed else "unchanged")
    if current:
        print(f"vigente: {current['pathname']} ({current['published_at']})", file=sys.stderr)


def publish(fp):
    from huggingface_hub import CommitOperationAdd, CommitOperationDelete, HfApi

    token = os.environ.get("HF_TOKEN")
    if not token:
        sys.exit("HF_TOKEN ausente: configure o segredo do repositório.")
    api = HfApi(token=token)
    api.create_repo(REPO, repo_type="dataset", private=False, exist_ok=True)

    with open("data/build_report.json", encoding="utf-8") as f:
        report = json.load(f)
    now = datetime.now(timezone.utc)
    pathname = f"{PREFIX}{now.strftime('%Y%m%dT%H%M')}-{fp['fingerprint'][:12]}.duckdb"
    size = os.path.getsize("data/toronto.duckdb")
    pointer = {
        "pathname": pathname,
        "bytes": size,
        "fingerprint": fp["fingerprint"],
        "sources": fp.get("sources"),
        "published_at": now.isoformat().replace("+00:00", "Z"),
        "core": report.get("core"),
        "coverage": report.get("coverage"),
    }
    versions = sorted(
        (p for p in api.list_repo_files(REPO, repo_type="dataset") if p.startswith(PREFIX) and p.endswith(".duckdb")),
        reverse=True,  # o nome começa pela data: ordem de nome é ordem de publicação
    )
    old = versions[KEEP_VERSIONS - 1 :]
    started = time.monotonic()
    # Um commit só: o arquivo novo e o ponteiro entram juntos, então o ponteiro nunca aponta para
    # um banco que ainda não chegou.
    api.create_commit(
        REPO,
        repo_type="dataset",
        commit_message=f"Banco {pathname}",
        operations=[
            CommitOperationAdd(path_in_repo=pathname, path_or_fileobj="data/toronto.duckdb"),
            CommitOperationAdd(path_in_repo=POINTER, path_or_fileobj=json.dumps(pointer, indent=2).encode()),
            *[CommitOperationDelete(path_in_repo=p) for p in old],
        ],
    )
    upload_ms = round((time.monotonic() - started) * 1000)
    print(json.dumps({"repo": REPO, "pathname": pathname, "bytes": size, "uploadMs": upload_ms, "removed": len(old)}, indent=2))


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("check", "publish"):
        sys.exit("uso: python scripts/hf_db.py <check|publish> <fingerprint.json>")
    with open(sys.argv[2], encoding="utf-8") as f:
        fingerprint = json.load(f)
    (check if sys.argv[1] == "check" else publish)(fingerprint)
