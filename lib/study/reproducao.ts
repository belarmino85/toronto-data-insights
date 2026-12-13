/**
 * Pacote de reprodução de um item do caderno (Roadmap P1-12): o cientista de dados refaz o mesmo
 * cálculo fora da plataforma, no banco gerado pela ingestão (mesma versão dos dados), sem abrir o
 * banco travado do app. Funções puras: o navegador só empacota e baixa.
 */

import { tr, type Lang } from "../i18n/index.ts";
import { toCsv, type NotebookEntry } from "../notebook.ts";

export type PackFile = { name: string; text: string };

const PYTHON = `"""Refaz a consulta deste pacote no banco gerado pela ingestão.

Uso: uv run python reproduzir.py [caminho/para/toronto.duckdb]
"""
import json
import sys
from pathlib import Path

import duckdb

here = Path(__file__).parent
db = sys.argv[1] if len(sys.argv) > 1 else "data/toronto.duckdb"
con = duckdb.connect(db, read_only=True)
sql = (here / "consulta.sql").read_text(encoding="utf-8")
params = json.loads((here / "parametros.json").read_text(encoding="utf-8"))
rows = con.execute(sql, params).fetchall()
columns = [d[0] for d in con.description]
print(",".join(columns))
for r in rows:
    print(",".join("" if v is None else str(v) for v in r))
`;

export function reproductionFiles(e: NotebookEntry, lang: Lang = "pt"): PackFile[] {
  const t = (k: string, v?: Record<string, string | number>) => tr(lang, k, v);
  const files: PackFile[] = [{ name: "dados.csv", text: toCsv(e) }];
  const hasSql = Boolean(e.sql);
  if (hasSql) {
    files.push({ name: "consulta.sql", text: `${e.sql}\n` });
    files.push({ name: "parametros.json", text: `${JSON.stringify(e.params ?? [], null, 2)}\n` });
    files.push({ name: "reproduzir.py", text: PYTHON });
  }
  if (e.spec !== undefined) files.push({ name: "ficha.json", text: `${JSON.stringify(e.spec, null, 2)}\n` });

  const readme = [
    `# ${e.title}`,
    ``,
    `- ${t("Pergunta:")} ${e.question || "-"}`,
    `- ${t("Fonte:")} ${e.source || t("não informada")}`,
    `- ${t("Recorte:")} ${e.recorte}`,
    `- ${t("Fixado em:")} ${e.at}`,
    `- ${t("Versão dos dados:")} ${e.dataVersion ?? t("não informada")}`,
    ``,
    `## ${t("Arquivos")}`,
    ``,
    `- dados.csv: ${t("o resultado mostrado na plataforma ({n} de {total} linhas).", { n: e.rows.length, total: e.totalRows })}`,
    ...(hasSql
      ? [
          `- consulta.sql: ${t("o SQL executado, com ? no lugar dos parâmetros.")}`,
          `- parametros.json: ${t("os parâmetros, na ordem dos ?.")}`,
          `- reproduzir.py: ${t("roda a consulta num banco gerado pela ingestão do repositório (npm run ingest:build).")}`,
        ]
      : [`- ${t("Este resultado veio de uma consulta pronta do app, sem SQL próprio no retrato.")}`]),
    ...(e.spec !== undefined ? [`- ficha.json: ${t("a ficha da consulta (fonte, medidas, filtros, período).")}`] : []),
    ``,
    `## ${t("Como reproduzir")}`,
    ``,
    t("Gere o banco da mesma versão dos dados com a ingestão do repositório e rode o script; o resultado deve bater com dados.csv. Versões novas dos dados podem mudar os números."),
    ``,
    ...(e.caveats.length ? [`## ${t("Ressalvas")}`, ``, ...e.caveats.map((c) => `- ${c}`), ``] : []),
  ].join("\n");
  return [{ name: "LEIAME.md", text: `${readme}\n` }, ...files];
}
