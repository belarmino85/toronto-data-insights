// Fontes da camada Study: validação do manifesto, ficha do catálogo e SQL das views, sem banco.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { scopeCatalog } from "../lib/chat/fontes.ts";
import type { Catalog, DatasetInfo } from "../lib/catalog.ts";
import { localizeCatalog } from "../lib/i18n/catalog.ts";
import { translator } from "../lib/i18n/index.ts";
import {
  eventsSelect,
  exposedColumns,
  isPersonalColumn,
  parseStudyManifest,
  pickDimensions,
  qualityIssues,
  qualityNotes,
  qualitySql,
  signalsSelect,
  studyDatasetInfo,
  titleKeywords,
  viewSql,
} from "../lib/db/study_sql.ts";

const raw = {
  version: 1,
  datasets: {
    fire_incidents: {
      file: "study/fire_incidents.parquet", bytes: 2_000_000, rows: 36564, located_by: "latitude/longitude",
      time_grain: "month", period_range: ["2011-01-01", "2026-11-01"], coverage: { h3_9: 0.9999, ward: 0.99, period: 1 },
      title: "Incidentes de incendio", package_id: "fire-incidents", built_at_utc: "2026-12-12T18:36:32+00:00",
    },
    zoning_height: {
      file: "study/zoning_height.parquet", bytes: 900_000, rows: 1200, located_by: "geometry",
      time_grain: null, period_range: [null, null], coverage: { h3_9: 1, ward: 0.7, period: 0 },
      title: "Zoneamento: altura", package_id: null, built_at_utc: "2026-12-12T18:40:00+00:00",
    },
    sem_local: {
      file: "study/sem_local.parquet", bytes: 10, rows: 5, located_by: null, time_grain: "month_text",
      period_range: ["2020-01-01", "2020-06-01"], coverage: { h3_9: 0, ward: 0, period: 0.8 }, title: "Sem local", built_at_utc: "2026",
    },
    "x; DROP TABLE y": { file: "study/x.parquet", bytes: 1, rows: 1, title: "x" },
    outro_arquivo: { file: "../../etc/passwd", bytes: 1, rows: 1, title: "x" },
    vazio: { file: "study/vazio.parquet", bytes: 10, rows: 0, title: "x" },
  },
};

describe("manifesto da camada Study", () => {
  const entries = parseStudyManifest(raw);

  it("descarta nome fora de [a-z0-9_], arquivo fora de study/<nome>.parquet e fonte vazia", () => {
    assert.deepEqual(entries.map((e) => e.name), ["fire_incidents", "sem_local", "zoning_height"]);
    assert.deepEqual(parseStudyManifest(null), []);
    assert.deepEqual(parseStudyManifest({ datasets: "x" }), []);
  });

  it("normaliza granularidade e cobertura", () => {
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    assert.equal(byName.sem_local.timeGrain, "month");
    assert.equal(byName.zoning_height.timeGrain, null);
    assert.deepEqual(byName.fire_incidents.periodRange, ["2011-01-01", "2026-11-01"]);
  });

  it("ficha: ponto quando localizada, retrato do ano da leitura quando sem data, ressalvas de cobertura", () => {
    const [fire, semLocal, zoning] = entries.map(studyDatasetInfo);
    assert.equal(fire.origin, "study");
    assert.equal(fire.strategy, "point");
    assert.equal(fire.idColumn, "_rid");
    assert.deepEqual(fire.metrics, { registros: "count(*)" });
    assert.equal(fire.granularity, "month");
    assert.equal(semLocal.strategy, "none");
    assert.ok(semLocal.notes.some((n) => /Sem localização/.test(n)));
    assert.equal(zoning.tMin, "2026-01-01");
    assert.ok(zoning.notes.some((n) => /retrato do momento da leitura \(2026\)/.test(n)));
    assert.ok(zoning.notes.some((n) => /Ward em 70%/.test(n)));
    assert.ok(fire.keywords.includes("incendio"));
  });
});

describe("colunas expostas", () => {
  it("tira colunas pessoais, de controle e geometria bruta", () => {
    for (const c of ["contact_name", "business_phone", "owner_email", "applicant", "first_name", "e_mail"]) assert.ok(isPersonalColumn(c), c);
    for (const c of ["ward", "permit_type", "phase", "hotel_rooms", "contractor_type"]) assert.equal(isPersonalColumn(c), false, c);
    const cols = exposedColumns([
      { name: "permit_type", type: "VARCHAR" },
      { name: "contact_phone", type: "VARCHAR" },
      { name: "_source_sha256", type: "VARCHAR" },
      { name: "geometry", type: "VARCHAR" },
      { name: "blob", type: "BLOB" },
      { name: "est_cost", type: "DOUBLE" },
    ]);
    assert.deepEqual(cols.map((c) => c.name), ["permit_type", "est_cost"]);
  });

  it("view com identificador de linha, colunas citadas e eixos", () => {
    const e = parseStudyManifest(raw)[0];
    const sql = viewSql(e, "/tmp/tdi-study/fire_incidents-abc.parquet", [{ name: 'tipo "a"' }]);
    assert.match(sql, /^CREATE VIEW "fire_incidents" AS SELECT file_row_number AS _rid, "tipo ""a""", "lat", "lon", "h3_9", "ward", "period" FROM read_parquet\('\/tmp\/tdi-study\/fire_incidents-abc\.parquet', file_row_number = true\)$/);
  });
});

describe("eventos e sinais", () => {
  const [fire, semLocal, zoning] = parseStudyManifest(raw);

  it("eventos no formato do núcleo; sem data usa o ano da leitura", () => {
    assert.match(eventsSelect(fire), /AS t_start/);
    assert.match(eventsSelect(fire), /period AS t_start/);
    assert.match(eventsSelect(zoning), /DATE '2026-01-01' AS t_start/);
  });

  it("sinais por célula, ward e cidade; dimensões só em ward e cidade; sem local, só cidade", () => {
    const s = signalsSelect(fire, { tipo: "incident_type" });
    assert.equal((s.match(/UNION ALL/g) ?? []).length, 4);
    assert.match(s, /'h3_9' AS unit_type/);
    assert.match(s, /'tipo' AS dimension, CAST\("incident_type" AS VARCHAR\)/);
    const n = signalsSelect(semLocal, {});
    assert.doesNotMatch(n, /'h3_9' AS unit_type|'ward' AS unit_type/);
    assert.match(n, /'city' AS unit_type/);
  });

  it("dimensões automáticas: texto com 2 a 40 categorias, preenchido em metade das linhas, até 5", () => {
    const stats = [
      { name: "status", type: "VARCHAR", distinct: 4, filled: 1000 },
      { name: "descricao", type: "VARCHAR", distinct: 900, filled: 1000 },
      { name: "pouco", type: "VARCHAR", distinct: 3, filled: 100 },
      { name: "unica", type: "VARCHAR", distinct: 1, filled: 1000 },
      { name: "street_name", type: "VARCHAR", distinct: 10, filled: 1000 },
      { name: "valor", type: "DOUBLE", distinct: 5, filled: 1000 },
      ...["a", "b", "c", "d", "e"].map((x) => ({ name: `cat_${x}`, type: "VARCHAR", distinct: 5, filled: 900 })),
    ];
    const d = pickDimensions(stats, 1000);
    assert.equal(Object.keys(d).length, 5);
    assert.equal(Object.keys(d)[0], "status");
    for (const k of ["descricao", "pouco", "unica", "street_name", "valor"]) assert.ok(!(k in d), k);
  });

  it("termos de sugestão do título, sem palavras genéricas", () => {
    assert.deepEqual(titleKeywords("Pontos de endereco municipais (Toronto One Address Repository)"), ["endereco"]);
    assert.deepEqual(titleKeywords("Ocorrencias atendidas pelos bombeiros, 2012"), ["bombeiros"]);
  });
});

describe("estudo sem fontes escolhidas", () => {
  it("usa só as curadas; as da camada Study entram quando escolhidas", () => {
    const curated = { ...studyDatasetInfo(parseStudyManifest(raw)[0]), name: "cuts", origin: "curated" } as DatasetInfo;
    const study = studyDatasetInfo(parseStudyManifest(raw)[0]);
    const catalog: Catalog = { datasets: [curated, study], facts: [curated, study], concepts: [], wards: [] };
    assert.deepEqual(scopeCatalog(catalog, null).facts.map((d) => d.name), ["cuts"]);
    assert.deepEqual(scopeCatalog(catalog, ["fire_incidents"]).facts.map((d) => d.name), ["fire_incidents"]);
  });
});

describe("idiomas: catálogo", () => {
  it("fonte Study traz os textos gerados em inglês e francês", () => {
    const fire = studyDatasetInfo(parseStudyManifest(raw)[0]);
    assert.match(fire.description, /^Dataset do Portal de Dados Abertos de Toronto \(fire-incidents\)/);
    assert.match(fire.i18n!.en!.description!, /^Dataset from the Toronto Open Data Portal \(fire-incidents\)/);
    assert.equal(fire.i18n!.fr!.coverage_notes!.length, fire.notes.length);
    const en = localizeCatalog({ datasets: [fire], facts: [fire], concepts: [], wards: [] }, "en");
    assert.equal(en.facts[0].refresh, "checked three times a day in the lakehouse");
    assert.equal(en.facts[0].name, fire.name);
    assert.deepEqual(en.facts[0].metrics, fire.metrics);
  });

  it("manifesto: título, ressalvas e dicionário traduzidos; o que falta fica em português", () => {
    const base = studyDatasetInfo(parseStudyManifest(raw)[0]);
    const d: DatasetInfo = {
      ...base,
      name: "bridges",
      title: "Pontes",
      notes: ["Nota."],
      columns: { condition_class: { description: "Condição.", values: { Good: "boa", Poor: "ruim" }, caveat: "Poucos." }, str_id: { description: "Identificador." } },
      i18n: { fr: { title: "Ponts", coverage_notes: ["Note."], columns: { condition_class: { description: "État.", values: { Good: "bon" } } } } },
    };
    const catalog: Catalog = {
      datasets: [d],
      facts: [d],
      concepts: [{ name: "lugar", title: "Lugar (célula H3)", description: "", howToCross: "", columns: [], i18n: { fr: { title: "Lieu (cellule H3)" } } }],
      wards: [],
      outside: [{ name: "bridges", title: "Pontes", keywords: [] }],
    };
    const fr = localizeCatalog(catalog, "fr");
    assert.equal(fr.facts[0].title, "Ponts");
    assert.deepEqual(fr.facts[0].notes, ["Note."]);
    assert.deepEqual(fr.facts[0].columns.condition_class, { description: "État.", values: { Good: "bon", Poor: "ruim" }, caveat: "Poucos." });
    assert.equal(fr.facts[0].columns.str_id.description, "Identificador.");
    assert.equal(fr.concepts[0].title, "Lieu (cellule H3)");
    assert.equal(fr.outside![0].title, "Ponts");
    assert.equal(localizeCatalog(catalog, "en").facts[0].title, "Pontes");
    assert.equal(localizeCatalog(catalog, "pt"), catalog);
    assert.equal(catalog.facts[0].title, "Pontes");
  });
});

describe("testes de conteúdo das fontes Study (P2-04)", () => {
  const ok = { n: 1000, dated: 1000, old: 0, future: 0, warded: 900, bad_ward: 0, located: 950, outside: 2 };
  it("fonte limpa passa sem ressalva", () => {
    assert.deepEqual(qualityIssues(ok), { issues: [], temporalOk: true });
  });

  it("data padrão de 1970 tira a fonte dos métodos temporais e vira ressalva traduzida", () => {
    const q = qualityIssues({ ...ok, old: 120, bad_ward: 3, outside: 40 });
    assert.equal(q.temporalOk, false);
    assert.deepEqual(q.issues.map((i) => i.code), ["datas_antigas", "ward_invalido", "fora_de_toronto"]);
    assert.match(qualityNotes(q, translator("pt"))[0], /12% das datas são anteriores a 1990/);
    assert.match(qualityNotes(q, translator("en"))[0], /12%/);
  });

  it("SQL lê o arquivo com TRY_CAST e o envelope de Toronto", () => {
    const sql = qualitySql("/tmp/tdi-study/x.parquet");
    assert.match(sql, /read_parquet\('\/tmp\/tdi-study\/x\.parquet'\)/);
    assert.match(sql, /TRY_CAST\(period AS DATE\) < DATE '1990-01-01'/);
    assert.match(sql, /'01', '02'/);
  });
});
