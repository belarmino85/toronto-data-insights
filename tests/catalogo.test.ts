// Catálogo completo (M4): busca em português, filtros, facetas com contagem e dica de resultado vazio.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  casaBusca,
  contagens,
  dicaVazio,
  etiquetas,
  FILTROS_VAZIOS,
  filtra,
  ordena,
  parseCatalogo,
  pontua,
  proximas,
  remove,
  temMapa,
  type CatItem,
} from "../lib/catalogo/filtro.ts";

const hoje = new Date("2026-12-12T12:00:00Z");
const item = (p: Partial<CatItem>): CatItem => ({ id: "x", t: "X", x: "", tp: [], o: "Org", c: "Table", f: "Daily", u: "2026-12-10", fm: ["CSV"], ret: false, lim: "", tg: [], ...p });
const itens = [
  item({ id: "fire-incidents", t: "Fire Incidents", tp: ["Public safety"], o: "Fire Services", s: [{ n: "fire_incidents", t: "Incendios", r: 30000, p: ["2011-01-01", "2024-12-01"], w: 0.99 }] }),
  item({ id: "bridge-structure", t: "Bridge Structure", tp: ["Transportation"], c: "Map", fm: ["GEOJSON"], u: "2025-01-01", f: "Annually" }),
  item({ id: "street-tree-data", t: "Street Tree Data", tp: ["Environment"], fm: ["SHP", "CSV"], u: "2026-11-01", f: "Monthly" }),
  item({ id: "budget-report", t: "Budget Report", tp: ["Finance"], c: "Document", u: "2020-01-01", f: "Annually" }),
  item({ id: "old-permits", t: "Old Permits", tp: ["Permits and licences"], ret: true, u: "2015-01-01", f: "Will not be Refreshed" }),
];

describe("catálogo: busca", () => {
  it("entende português pelos sinônimos e ignora acentos e palavras vazias", () => {
    assert.ok(casaBusca(itens[0], "incêndios"));
    assert.ok(casaBusca(itens[0], "dados de bombeiros"));
    assert.ok(casaBusca(itens[1], "pontes"));
    assert.ok(casaBusca(item({ t: "Fire Services Basic Incident Details" }), "incendios"), "plural sem acento");
    assert.ok(casaBusca(item({ t: "Motor Vehicle Collisions" }), "colisões"));
    assert.ok(casaBusca(itens[2], "árvores de rua"));
    assert.ok(!casaBusca(itens[2], "pontes"));
    assert.ok(!casaBusca(item({ t: "Street Furniture - Bench" }), "árvores"), "tree não casa dentro de street");
    assert.ok(casaBusca(itens[0], ""), "busca vazia casa tudo");
  });

  it("entende francês pelos sinônimos e inglês direto", () => {
    assert.ok(casaBusca(itens[0], "incendies"));
    assert.ok(casaBusca(itens[0], "données des pompiers"));
    assert.ok(casaBusca(itens[1], "les ponts"));
    assert.ok(casaBusca(itens[2], "arbres de rue"));
    assert.ok(casaBusca(itens[2], "street trees"));
    assert.ok(!casaBusca(itens[2], "ponts"));
  });

  it("acha pelo título em português da fonte pronta", () => {
    assert.ok(casaBusca(itens[0], "incendios"));
  });
});

describe("catálogo: filtros", () => {
  it("sem filtros, esconde documentos, sites e aposentados", () => {
    assert.deepEqual(filtra(itens, FILTROS_VAZIOS, hoje).map((i) => i.id), ["fire-incidents", "bridge-structure", "street-tree-data"]);
    assert.equal(filtra(itens, { ...FILTROS_VAZIOS, docs: true, aposentados: true }, hoje).length, 5);
  });

  it("tem mapa, pronto para cruzar, atualizado há até e mínimo de registros", () => {
    assert.ok(temMapa(itens[1]) && temMapa(itens[2]) && temMapa(itens[0]), "mapa por tipo, formato geográfico ou ward medido");
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, pronto: true }, hoje).map((i) => i.id), ["fire-incidents"]);
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, atualizado: 30 }, hoje).map((i) => i.id), ["fire-incidents"]);
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, atualizado: 90 }, hoje).map((i) => i.id), ["fire-incidents", "street-tree-data"]);
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, minReg: 10_000 }, hoje).map((i) => i.id), ["fire-incidents"]);
    assert.equal(filtra(itens, { ...FILTROS_VAZIOS, minReg: 100_000 }, hoje).length, 0);
  });

  it("lentes combinam tema e termos", () => {
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, lente: "seguranca" }, hoje).map((i) => i.id), ["fire-incidents"]);
    assert.deepEqual(filtra(itens, { ...FILTROS_VAZIOS, lente: "vias" }, hoje).map((i) => i.id), ["bridge-structure"]);
  });

  it("cada opção conta o que sobra mantendo os outros filtros", () => {
    const f = { ...FILTROS_VAZIOS, mapa: true };
    const tema = contagens(itens, f, "tema", hoje);
    assert.equal(tema.get("Transportation"), 1);
    assert.equal(tema.get("Finance"), undefined, "documento continua fora");
    const mapa = contagens(itens, { ...FILTROS_VAZIOS, tema: "Environment" }, "mapa", hoje);
    assert.equal(mapa.get("true"), 1);
    assert.equal(mapa.get("false"), 1, "desligado, o filtro não tira nada");
    const docs = contagens(itens, FILTROS_VAZIOS, "docs", hoje);
    assert.equal(docs.get("true"), 4, "incluir documentos e sites (aposentado continua fora)");
  });

  it("etiquetas removíveis e dica de qual filtro remover", () => {
    const f = { ...FILTROS_VAZIOS, q: "pontes", pronto: true };
    assert.deepEqual(etiquetas(f).map((e) => e.chave), ["q", "pronto"]);
    assert.equal(filtra(itens, f, hoje).length, 0);
    const d = dicaVazio(itens, f, hoje);
    assert.ok(d && ["q", "pronto"].includes(d.chave));
    assert.equal(d?.sobram, 1);
    const d2 = dicaVazio(itens, { ...FILTROS_VAZIOS, tema: "Transportation", atualizado: 30, mapa: true }, hoje);
    assert.equal(d2?.chave, "atualizado", "remover o período devolve a ponte; remover o tema devolve só um também, mas o mapa nada");
    assert.equal(remove(f, "pronto").pronto, false);
    const doc = dicaVazio(itens, { ...FILTROS_VAZIOS, q: "budget" }, hoje);
    assert.equal(doc?.label, "incluir documentos, sites e aposentados");
  });

  it("ordena com título que casa primeiro, depois prontos, depois atualização", () => {
    assert.deepEqual(ordena(itens.slice(0, 3), "").map((i) => i.id), ["fire-incidents", "street-tree-data", "bridge-structure"]);
    assert.equal(ordena(itens.slice(0, 3), "tree")[0].id, "street-tree-data");
  });
});

describe("catálogo: arquivo diário", () => {
  it("public/catalogo.json tem o formato esperado e datasets prontos", () => {
    const cat = parseCatalogo(JSON.parse(readFileSync(new URL("../public/catalogo.json", import.meta.url), "utf8")));
    assert.ok(cat && cat.itens.length > 300);
    assert.ok(cat.itens.some((i) => i.s?.some((s) => s.n === "utility_cut_permits")));
    assert.equal(new Set(cat.itens.map((i) => i.id)).size, cat.itens.length, "ids únicos");
    assert.deepEqual(parseCatalogo({ itens: [{ id: 1 }] })?.itens, []);
    assert.equal(parseCatalogo("x"), null);
  });
});

describe("catálogo: relevância (P2-06)", () => {
  it("pontua pelos sinônimos e põe o título que casa na frente", () => {
    const s = pontua(itens, "árvores na rua");
    assert.ok((s.get(itens[2]) ?? 0) > 0, "árvore -> tree, rua -> street");
    assert.equal(s.get(itens[3]), undefined);
    const ord = ordena([itens[0], itens[2]], "incêndios");
    assert.equal(ord[0].id, "fire-incidents");
  });

  it("sem item com todos os termos, devolve os mais próximos", () => {
    assert.equal(filtra(itens, { ...FILTROS_VAZIOS, q: "pontes e incêndios", docs: true, aposentados: true }, hoje).length, 0);
    const p = proximas(itens, "pontes e incêndios");
    assert.deepEqual(p.map((i) => i.id).sort(), ["bridge-structure", "fire-incidents"]);
    assert.deepEqual(proximas(itens, "zzz"), []);
  });
});
