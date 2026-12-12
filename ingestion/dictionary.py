"""Gera docs/dicionario-de-dados.md a partir dos manifestos e de catalog/concepts.yml.

Uso: uv run python -m ingestion.dictionary [--db data/toronto.duckdb] [--out docs/dicionario-de-dados.md]

Com --db, acrescenta linhas e preenchimento medidos no banco. O documento é gerado: edite os
manifestos (campo columns) e os conceitos, não o Markdown.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path
from typing import Any

from ingestion.catalog import ROOT, Manifest, load_concepts, load_manifests

DEFAULT_OUT = ROOT / "docs" / "dicionario-de-dados.md"

LOCATION = {
    "point": "ponto próprio",
    "line": "linha (trechos de rua)",
    "geo_id_lookup": "endereço ou cruzamento",
    "none": "sem localização",
}
GRAIN = {"day": "dia", "month": "mês", "year": "ano"}

CORE_TABLES = """\
| Tabela | Uma linha por | Conteúdo |
| :--- | :--- | :--- |
| `catalog_datasets` | dataset | Manifesto (inclusive este dicionário), contagem de linhas, cobertura espacial e temporal medida, preenchimento de cada coluna |
| `catalog_concepts` | conceito | Os conceitos da seção anterior: colunas, formatos e como cruzar |
| `events` | registro de um fato | `dataset`, `event_id`; onde (`located_by`, `lat`, `lon`, `h3_9`, `ward`, `centreline_id`); quando (`t_start`, `t_end`, `time_grain`) |
| `event_cells` | linha de recapeamento × célula | Células atravessadas e os metros em cada uma |
| `signals` | unidade × período × métrica × dimensão | Valor agregado; `unit_type` `h3_9`, `ward` ou `city`; `period` mês ou ano; `dimension` `_total` ou o nome da dimensão, com `dim_value`. Na célula só há totais |
| `normalizers` | célula e ward | `area_km2`, `road_km` (km de via, só classes viárias) e `address_points`: denominadores para comparar áreas de tamanhos diferentes |
"""


def _md(text: Any) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def _pct(v: float | None) -> str:
    return "-" if v is None else f"{v * 100:.1f}%".replace(".", ",")


def _int(v: int | None) -> str:
    return "-" if v is None else f"{v:,}".replace(",", ".")


def _usage(m: Manifest) -> dict[str, list[str]]:
    """Papel de cada coluna no app: data principal, chave espacial, dimensão, atributo."""
    out: dict[str, list[str]] = {}
    add = lambda col, label: out.setdefault(col, []).append(label)  # noqa: E731
    if m.data.get("id"):
        add(m.data["id"], "identificador")
    t = m.time
    if t.get("start"):
        add(t["start"], "data principal")
    if t.get("end"):
        add(t["end"], "data final")
    if m.space.get("key"):
        add(m.space["key"], "chave de localização")
    for name, spec in (m.data.get("dimensions") or {}).items():
        add(name if isinstance(spec, dict) else spec, f"dimensão `{name}`")
    for name, col in (m.data.get("attributes") or {}).items():
        add(col, f"atributo `{name}`")
    return out


def measure(db: Path, manifests: list[Manifest]) -> dict[str, dict[str, Any]]:
    import duckdb

    con = duckdb.connect(str(db), read_only=True)
    stats: dict[str, dict[str, Any]] = {}
    try:
        for m in manifests:
            cols = list((m.data.get("columns") or {}).keys())
            q = lambda c: '"' + c.replace('"', '""') + '"'  # noqa: E731
            exprs = ", ".join(f"count(nullif(trim(CAST({q(c)} AS VARCHAR)), ''))" for c in cols)
            row = con.execute(f"SELECT count(*){', ' + exprs if exprs else ''} FROM {q(m.name)}").fetchone()
            n = row[0] or 0
            stats[m.name] = {"rows": n, "filled": {c: (row[i + 1] / n if n else None) for i, c in enumerate(cols)}}
    finally:
        con.close()
    return stats


def render(manifests: list[Manifest], concepts: list[dict[str, Any]], stats: dict[str, dict[str, Any]] | None = None) -> str:
    stats = stats or {}
    facts = [m for m in manifests if m.role == "fact"]
    refs = [m for m in manifests if m.role != "fact"]
    lines = [
        "# Dicionário de dados",
        "",
        "<!-- Gerado por `uv run python -m ingestion.dictionary --db data/toronto.duckdb`. "
        "Edite os manifestos (catalog/datasets/*.yml, campo columns) e catalog/concepts.yml, não este arquivo. -->",
        "",
        "O que o app carrega no banco, coluna a coluna, com o significado em linguagem simples. O mesmo texto "
        "vai para o catálogo do app: o modelo de linguagem o recebe pela ferramenta `describe_catalog` "
        "(com `detail: \"colunas\"`) e o banco o guarda como comentário de cada coluna.",
        "",
        "Fonte: lakehouse público `belarminodrive/toronto-infrastructure-lakehouse` (dados abertos da cidade de Toronto). "
        + (f"Linhas e preenchimento medidos no banco em {date.today().strftime('%d/%m/%Y')}. " if stats else "")
        + "Nomes de coluna e valores de texto seguem a fonte, em inglês.",
        "",
        "## Visão geral",
        "",
        "| Dataset | Papel | Linhas | Onde | Data principal | O que é |",
        "| :--- | :--- | ---: | :--- | :--- | :--- |",
    ]
    for m in facts + refs:
        t = m.time
        when = f"`{t['start']}` ({GRAIN.get(t.get('granularity', 'day'), '')})" if t.get("start") else "-"
        lines.append(
            f"| `{m.name}` | {'fato' if m.role == 'fact' else 'referência'} | {_int(stats.get(m.name, {}).get('rows'))} | "
            f"{LOCATION.get(m.space.get('strategy', 'none'), '-')} | {when} | {_md(m.data['title_pt'])} |"
        )
    lines += [
        "",
        "Fato é o que se conta e se analisa. Referência é a tabela usada para dar lugar aos fatos e para normalizar "
        "(por km de via, por km², por endereço).",
        "",
        "Todo fato é colocado nos mesmos eixos, e é por eles que fontes diferentes se cruzam: **célula H3 resolução 9** "
        "(cerca de 0,1 km²), **ward** (`01` a `25`), **trecho de rua** (`centreline_id`) e **período** (mês ou ano).",
        "",
    ]
    for title, group in (("Fatos", facts), ("Referências", refs)):
        lines += [f"## {title}", ""]
        for m in group:
            d = m.data
            lines += [f"### `{m.name}` — {d['title_pt']}", "", f"{d['description_pt']} Uma linha por: {d['grain']}."]
            if d.get("refresh"):
                lines[-1] += f" Atualização: {d['refresh']}."
            lines.append("")
            if d.get("metrics"):
                lines += ["Métricas: " + ", ".join(f"`{k}` (`{v}`)" for k, v in d["metrics"].items()) + ".", ""]
            for note in d.get("coverage_notes") or []:
                lines.append(f"- {note}")
            if d.get("coverage_notes"):
                lines.append("")
            usage = _usage(m)
            filled = stats.get(m.name, {}).get("filled", {})
            lines += ["| Coluna | Preenchida | No app | O que significa |", "| :--- | ---: | :--- | :--- |"]
            for col, spec in (d.get("columns") or {}).items():
                text = spec["description"]
                if spec.get("unit"):
                    text += f" Unidade: {spec['unit']}."
                if spec.get("values"):
                    text += " Valores: " + "; ".join(f"`{k}` = {v}" for k, v in spec["values"].items()) + "."
                if spec.get("caveat"):
                    text += f" **Atenção:** {spec['caveat']}"
                lines.append(f"| `{col}` | {_pct(filled.get(col))} | {', '.join(usage.get(col, [])) or '-'} | {_md(text)} |")
            lines.append("")
    lines += [
        "## Conceitos em mais de um dataset",
        "",
        "A mesma informação aparece com nomes e formatos diferentes. É o que permite cruzar fontes, e onde cruzamentos "
        "ingênuos erram.",
        "",
    ]
    for c in concepts:
        lines += [f"### {c['title']}", "", f"{c['description']} **Como cruzar:** {c['how_to_cross']}", ""]
        lines += ["| Dataset | Coluna | Formato |", "| :--- | :--- | :--- |"]
        for ref in c["columns"]:
            lines.append(f"| `{ref['dataset']}` | `{ref['column']}` | {_md(ref['format'])} |")
        lines.append("")
    lines += [
        "## Tabelas do núcleo",
        "",
        "Montadas pela ingestão a partir dos fatos; é sobre elas que as ferramentas e os métodos do Analista trabalham.",
        "",
        CORE_TABLES,
        "## O que fica de fora",
        "",
        "- Colunas de contato pessoal (`drop_columns` dos manifestos) nunca são carregadas.",
        "- Colunas técnicas (`ckan_row_id`, `geometry` e as que começam com `_`) registram origem e versão da carga.",
        "- Bairros (os 158 da cidade) e limites oficiais dos wards ainda não estão no lakehouse.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, help="banco para medir linhas e preenchimento")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    manifests = load_manifests()
    stats = measure(args.db, manifests) if args.db else None
    args.out.write_text(render(manifests, load_concepts(), stats), encoding="utf-8", newline="\n")
    print(f"{args.out.relative_to(ROOT) if args.out.is_relative_to(ROOT) else args.out}: {len(manifests)} datasets.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
