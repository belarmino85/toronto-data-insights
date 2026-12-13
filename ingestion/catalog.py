"""Leitura e validação dos manifestos de datasets (catalog/datasets/*.yml)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import jsonschema
import yaml

ROOT = Path(__file__).resolve().parent.parent
CATALOG_DIR = ROOT / "catalog" / "datasets"
SCHEMA_PATH = ROOT / "catalog" / "schema.json"
CONCEPTS_PATH = ROOT / "catalog" / "concepts.yml"


@dataclass
class Manifest:
    path: Path
    data: dict[str, Any]

    @property
    def name(self) -> str:
        return self.data["name"]

    @property
    def role(self) -> str:
        return self.data["role"]

    @property
    def source(self) -> str:
        return self.data["source"]

    @property
    def space(self) -> dict[str, Any]:
        return self.data.get("space", {})

    @property
    def time(self) -> dict[str, Any]:
        return self.data.get("time") or {}


@dataclass
class ValidationReport:
    errors: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors


def load_concepts(path: Path = CONCEPTS_PATH) -> list[dict[str, Any]]:
    """Conceitos que aparecem em mais de um dataset (catalog/concepts.yml)."""
    if not path.is_file():
        return []
    return (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("concepts") or []


CONCEPT_FIELDS = ("name", "title", "description", "how_to_cross", "columns")


def validate_concepts(concepts: list[dict[str, Any]], manifests: list[Manifest]) -> ValidationReport:
    """Cada conceito tem os campos obrigatórios e só cita colunas documentadas nos manifestos."""
    report = ValidationReport()
    documented = {m.name: set((m.data.get("columns") or {}).keys()) for m in manifests}
    seen: set[str] = set()
    for i, c in enumerate(concepts):
        where = f"concepts.yml: {c.get('name', f'#{i + 1}')}"
        missing = [f for f in CONCEPT_FIELDS if not c.get(f)]
        if missing:
            report.errors.append(f"{where}: campos ausentes {missing}")
            continue
        if c["name"] in seen:
            report.errors.append(f"{where}: nome repetido")
        seen.add(c["name"])
        for ref in c["columns"]:
            ds, col = ref.get("dataset"), ref.get("column")
            if ds not in documented:
                report.errors.append(f"{where}: dataset sem manifesto: {ds}")
            elif col not in documented[ds]:
                report.errors.append(f"{where}: coluna {ds}.{col} não está documentada em columns do manifesto")
            if not ref.get("format"):
                report.errors.append(f"{where}: {ds}.{col} sem format")
    return report


def load_schema() -> dict[str, Any]:
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


def load_manifests(directory: Path = CATALOG_DIR) -> list[Manifest]:
    return [
        Manifest(path=p, data=yaml.safe_load(p.read_text(encoding="utf-8")) or {})
        for p in sorted(directory.glob("*.yml"))
    ]


def _referenced_columns(m: Manifest) -> set[str]:
    """Colunas da fonte que o manifesto cita diretamente (para conferir contra o Parquet)."""
    cols: set[str] = set()
    space, time = m.space, m.time
    for key in ("geometry_column", "key"):
        if key in space:
            cols.add(space[key])
    for key in ("start", "end"):
        if key in time:
            cols.add(time[key])
    for dim in (m.data.get("dimensions") or {}).values():
        cols.add(dim if isinstance(dim, str) else dim["from"])
    cols.update((m.data.get("attributes") or {}).values())
    cols.update(m.data.get("select_columns") or [])
    cols.update(m.data.get("drop_columns") or [])
    if "id" in m.data:
        cols.add(m.data["id"])
    return cols


# Colunas criadas pelos SQL de limpeza: existem no banco, mas não no Parquet de origem.
DERIVED_COLUMNS = {"condition_class", "est_const_cost_num"}


def validate(manifests: list[Manifest], schema: dict[str, Any] | None = None) -> ValidationReport:
    """Validação estática: esquema JSON, nomes, arquivos referenciados e lookups."""
    schema = schema or load_schema()
    report = ValidationReport()
    names = {m.name for m in manifests if isinstance(m.data.get("name"), str)}

    for m in manifests:
        where = m.path.name
        try:
            jsonschema.validate(m.data, schema)
        except jsonschema.ValidationError as exc:
            path = "/".join(str(p) for p in exc.absolute_path) or "(raiz)"
            report.errors.append(f"{where}: {path}: {exc.message}")
            continue

        if m.path.stem != m.name:
            report.errors.append(f"{where}: name '{m.name}' difere do nome do arquivo")

        for ref in (m.data.get("cleaning_sql"),):
            if ref and not (ROOT / ref).is_file():
                report.errors.append(f"{where}: cleaning_sql não encontrado: {ref}")

        for dim, spec in (m.data.get("dimensions") or {}).items():
            if isinstance(spec, dict) and "map" in spec and not (ROOT / spec["map"]).is_file():
                report.errors.append(f"{where}: dimensão '{dim}': mapa não encontrado: {spec['map']}")

        for lookup in m.space.get("lookups", []):
            table = lookup.split(".")[0]
            if table not in names:
                report.errors.append(f"{where}: lookup '{lookup}' aponta para dataset sem manifesto")

        overlap = set(m.data.get("select_columns") or []) & set(m.data.get("drop_columns") or [])
        if overlap:
            report.errors.append(f"{where}: colunas em select_columns e drop_columns: {sorted(overlap)}")

        for col, info in (m.data.get("columns") or {}).items():
            unknown = [v for v in info.get("scale") or [] if v not in (info.get("values") or {})]
            if unknown:
                report.errors.append(f"{where}: coluna '{col}': valores de scale fora de values: {unknown}")

        documented = set((m.data.get("columns") or {}).keys())
        for i, check in enumerate(m.data.get("checks") or []):
            if check["column"] not in documented:
                report.errors.append(f"{where}: checks[{i}]: coluna '{check['column']}' fora de columns")
            if "min_converted" in check and "from" not in check:
                report.errors.append(f"{where}: checks[{i}]: min_converted exige from")

        report.errors.extend(validate_i18n(where, m.data))

    return report


def validate_i18n(where: str, data: dict[str, Any]) -> list[str]:
    """As traduções acompanham o manifesto: mesmas colunas, mesmos valores, mesmo número de ressalvas."""
    errors: list[str] = []
    columns = data.get("columns") or {}
    notes = data.get("coverage_notes") or []
    for lang, text in (data.get("i18n") or {}).items():
        if "coverage_notes" in text and len(text["coverage_notes"]) != len(notes):
            errors.append(f"{where}: i18n.{lang}.coverage_notes tem {len(text['coverage_notes'])} itens; coverage_notes tem {len(notes)}")
        for col, info in (text.get("columns") or {}).items():
            if col not in columns:
                errors.append(f"{where}: i18n.{lang}.columns.{col} não existe em columns")
                continue
            extra = set(info.get("values") or {}) - set(columns[col].get("values") or {})
            if extra:
                errors.append(f"{where}: i18n.{lang}.columns.{col}: valores fora de values: {sorted(extra)}")
            if "caveat" in info and not columns[col].get("caveat"):
                errors.append(f"{where}: i18n.{lang}.columns.{col}: caveat sem caveat no original")
    return errors


def validate_against_source(manifests: list[Manifest], con) -> ValidationReport:
    """Confere se as colunas citadas existem no Parquet de origem (lê só o schema)."""
    report = ValidationReport()
    for m in manifests:
        try:
            rows = con.execute(f"DESCRIBE SELECT * FROM read_parquet('{m.source}')").fetchall()
        except Exception as exc:  # noqa: BLE001 - reportar qualquer falha de leitura
            report.errors.append(f"{m.path.name}: fonte ilegível: {exc}")
            continue
        available = {r[0] for r in rows}
        missing = sorted(_referenced_columns(m) - available - DERIVED_COLUMNS)
        if missing:
            report.errors.append(f"{m.path.name}: colunas ausentes na fonte: {missing}")
    return report


_TODAY = re.compile(r"^today(?:([+-])(\d+)y)?$")


def resolve_date_bound(value: str) -> str:
    """Converte 'today', 'today+5y' etc. em expressão SQL DuckDB; datas ISO viram literais."""
    match = _TODAY.match(value)
    if not match:
        return f"DATE '{value}'"
    if not match.group(1):
        return "current_date"
    sign, years = match.group(1), int(match.group(2))
    return f"(current_date {sign} INTERVAL {years} YEAR)"
