from pathlib import Path

import pytest
import yaml

from ingestion.catalog import Manifest, load_concepts, load_manifests, resolve_date_bound, validate, validate_concepts


def _manifest(tmp_path: Path, text: str, name: str = "sample") -> Manifest:
    path = tmp_path / f"{name}.yml"
    path.write_text(text, encoding="utf-8")
    return Manifest(path=path, data=yaml.safe_load(text))


FACT = """
name: sample
title_pt: Exemplo
description_pt: Dataset de exemplo para testes.
role: fact
source: hf://datasets/org/repo/silver/sample.parquet
grain: uma linha
id: sample_id
space: {strategy: point, geometry_column: geometry}
time: {start: created_at, kind: event, valid_range: ["2000-01-01", "today+5y"]}
metrics: {rows: count(*)}
"""


def test_repository_manifests_are_valid():
    manifests = load_manifests()
    assert len(manifests) >= 8
    report = validate(manifests)
    assert report.ok, report.errors


def test_valid_fact_manifest(tmp_path):
    assert validate([_manifest(tmp_path, FACT)]).ok


def test_unquoted_yaml_scalars_are_rejected(tmp_path):
    # YAML converte `no` em booleano e datas sem aspas em objetos date.
    text = FACT.replace("id: sample_id", "id: no").replace('"2000-01-01"', "2000-01-01")
    report = validate([_manifest(tmp_path, text)])
    assert not report.ok
    assert len(report.errors) == 1  # jsonschema para no primeiro erro de cada manifesto


def test_fact_requires_metrics_and_time_start(tmp_path):
    text = FACT.replace("metrics: {rows: count(*)}\n", "")
    assert not validate([_manifest(tmp_path, text)]).ok


def test_fact_requires_time_kind(tmp_path):
    text = FACT.replace("kind: event, ", "")
    assert not validate([_manifest(tmp_path, text)]).ok
    text = FACT.replace("kind: event", "kind: weekly")
    assert not validate([_manifest(tmp_path, text)]).ok


def test_geometry_required_for_point_strategy(tmp_path):
    text = FACT.replace("space: {strategy: point, geometry_column: geometry}", "space: {strategy: point}")
    assert not validate([_manifest(tmp_path, text)]).ok


def test_lookup_must_reference_known_dataset(tmp_path):
    text = FACT.replace(
        "space: {strategy: point, geometry_column: geometry}",
        "space: {strategy: geo_id_lookup, key: geo_id, lookups: [missing_table.id]}",
    )
    report = validate([_manifest(tmp_path, text)])
    assert any("sem manifesto" in e for e in report.errors)


def test_name_must_match_file(tmp_path):
    report = validate([_manifest(tmp_path, FACT, name="other")])
    assert any("difere do nome do arquivo" in e for e in report.errors)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("2000-01-01", "DATE '2000-01-01'"),
        ("today", "current_date"),
        ("today+5y", "(current_date + INTERVAL 5 YEAR)"),
        ("today-2y", "(current_date - INTERVAL 2 YEAR)"),
    ],
)
def test_resolve_date_bound(value, expected):
    assert resolve_date_bound(value) == expected


def test_repository_concepts_cite_documented_columns():
    concepts = load_concepts()
    assert len(concepts) >= 5
    report = validate_concepts(concepts, load_manifests())
    assert report.ok, report.errors


def test_concept_with_undocumented_column_is_rejected(tmp_path):
    m = _manifest(tmp_path, FACT + "columns:\n  sample_id:\n    description: Identificador do registro.\n")
    good = [{"name": "id", "title": "Id", "description": "d", "how_to_cross": "h",
             "columns": [{"dataset": "sample", "column": "sample_id", "format": "inteiro"}]}]
    assert validate_concepts(good, [m]).ok
    bad = [{**good[0], "columns": [{"dataset": "sample", "column": "outra", "format": "x"}]}]
    assert any("não está documentada" in e for e in validate_concepts(bad, [m]).errors)
    assert any("campos ausentes" in e for e in validate_concepts([{"name": "x"}], [m]).errors)


def test_column_description_is_required(tmp_path):
    report = validate([_manifest(tmp_path, FACT + "columns:\n  sample_id:\n    unit: metros\n")])
    assert not report.ok


def test_dictionary_renders_every_dataset_column_and_concept():
    from ingestion.dictionary import render

    manifests = load_manifests()
    concepts = load_concepts()
    text = render(manifests, concepts)
    for m in manifests:
        assert f"### `{m.name}`" in text
        for col in m.data.get("columns") or {}:
            assert f"| `{col}` |" in text
    for c in concepts:
        assert f"### {c['title']}" in text


def test_scale_values_must_be_listed_in_values(tmp_path):
    base = FACT + "columns:\n  sample_id:\n    description: Identificador do registro.\n  cond:\n    description: Condição da estrutura.\n    values: {Good: boa, Poor: ruim}\n"
    assert validate([_manifest(tmp_path, base + "    scale: [Good, Poor]\n")]).ok
    report = validate([_manifest(tmp_path, base + "    scale: [Good, Bad]\n")])
    assert any("scale fora de values" in e for e in report.errors)


def test_i18n_must_follow_the_manifest(tmp_path):
    base = FACT + 'coverage_notes: ["Uma ressalva."]\ncolumns:\n  sample_id:\n    description: "Identificador do registro."\n'
    ok = base + 'i18n:\n  en:\n    title: Sample\n    coverage_notes: ["A caveat."]\n    columns:\n      sample_id: {description: "Record identifier."}\n'
    assert validate([_manifest(tmp_path, ok)]).ok
    unknown = base + 'i18n:\n  fr:\n    columns:\n      autre: {description: "Colonne qui n existe pas."}\n'
    notes = base + 'i18n:\n  en:\n    coverage_notes: ["One.", "Two."]\n'
    caveat = base + 'i18n:\n  en:\n    columns:\n      sample_id: {description: "Record identifier.", caveat: "Not in the original."}\n'
    for text in (unknown, notes, caveat):
        report = validate([_manifest(tmp_path, text)])
        assert not report.ok and "i18n" in report.errors[0], report.errors
    assert not validate([_manifest(tmp_path, base + "i18n:\n  de: {title: Beispiel}\n")]).ok


def test_checks_must_name_documented_columns(tmp_path):
    base = FACT + 'columns:\n  sample_id:\n    description: "Identificador do registro."\n'
    ok = base + "checks:\n  - {column: sample_id, from: sample_id, min_converted: 0.9, between: [1800, current_year]}\n"
    assert validate([_manifest(tmp_path, ok)]).ok
    other = base + "checks:\n  - {column: outra}\n"
    no_from = base + "checks:\n  - {column: sample_id, min_converted: 0.9}\n"
    bad_bound = base + "checks:\n  - {column: sample_id, between: [1800, hoje]}\n"
    assert "'outra' fora de columns" in validate([_manifest(tmp_path, other)]).errors[0]
    assert "min_converted exige from" in validate([_manifest(tmp_path, no_from)]).errors[0]
    assert not validate([_manifest(tmp_path, bad_bound)]).ok
