// Metadados do catálogo de dados abertos de Toronto (Roadmap, M4), lidos uma vez por dia pela rotina
// .github/workflows/catalogo.yml e gravados em public/catalogo.json. O navegador filtra localmente;
// nada aqui toca o banco do chat. Também lê o manifesto da camada Study do lakehouse para marcar
// quais datasets já podem entrar num estudo, e o dicionário de colunas (notas do portal) dessas
// fontes, gravado em public/dicionario.json para o "i" da aba Dados.
//
// Uso: node scripts/catalogo-snapshot.mjs [catalogo] [dicionario]
//      (padrão: public/catalogo.json public/dicionario.json)
import { writeFileSync } from "node:fs";

const API = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action";
const CKAN = `${API}/package_search`;
const STUDY = "https://huggingface.co/datasets/belarminodrive/toronto-infrastructure-lakehouse/resolve/main/study/manifest.json";
const out = process.argv[2] ?? "public/catalogo.json";
const outDict = process.argv[3] ?? "public/dicionario.json";

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { "user-agent": "toronto-data-insights-catalogo" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 5_000 * attempt));
    }
  }
}

const clip = (s, n) => {
  if (typeof s !== "string") return "";
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 3).trimEnd()}...` : t;
};
const day = (s) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

const packages = [];
for (let start = 0; ; start += 1000) {
  const page = await getJson(`${CKAN}?rows=1000&start=${start}`);
  packages.push(...page.result.results);
  if (packages.length >= page.result.count || !page.result.results.length) break;
}
if (packages.length < 300) throw new Error(`catálogo com só ${packages.length} datasets; abortando para não gravar lixo`);

// pacote do catálogo -> fontes do estudo (um pacote pode ter vários arquivos na camada Study)
const study = (await getJson(STUDY)).datasets ?? {};
const ready = new Map();
for (const [name, v] of Object.entries(study)) {
  if (!/^[a-z0-9_]{1,80}$/.test(name) || typeof v?.package_id !== "string") continue;
  const list = ready.get(v.package_id) ?? [];
  list.push({
    n: name,
    t: clip(v.title, 120),
    r: Number.isFinite(v.rows) ? v.rows : null,
    p: Array.isArray(v.period_range) ? [day(v.period_range[0]), day(v.period_range[1])] : [null, null],
    w: Number.isFinite(v.coverage?.ward) ? Math.round(v.coverage.ward * 1000) / 1000 : null,
  });
  ready.set(v.package_id, list);
}

const items = packages
  .filter((p) => p.state === "active" && !p.private)
  .map((p) => {
    const fontes = (ready.get(p.name) ?? ready.get(p.id) ?? []).sort((a, b) => a.n.localeCompare(b.n));
    return {
      id: p.name,
      t: clip(p.title, 140),
      x: clip(p.excerpt || p.notes, 260),
      tp: Array.isArray(p.topics) ? p.topics : typeof p.topics === "string" && p.topics ? p.topics.split(",").map((s) => s.trim()) : [],
      o: clip(p.owner_division, 80),
      c: p.dataset_category || "Outro",
      f: p.refresh_rate || "",
      u: day(p.last_refreshed) ?? day(p.metadata_modified),
      fm: (p.formats ?? []).filter((f) => typeof f === "string").slice(0, 8),
      ret: p.is_retired === true || p.is_retired === "true",
      lim: clip(p.limitations, 320),
      tg: (p.tags ?? []).map((t) => t.display_name ?? t.name).filter(Boolean).slice(0, 10),
      ...(fontes.length ? { s: fontes } : {}),
    };
  })
  .sort((a, b) => a.t.localeCompare(b.t));

const doc = { gerado: new Date().toISOString(), fonte: "https://open.toronto.ca", total: items.length, itens: items };
// Uma linha por dataset: o diff diário mostra o que mudou e a rotina ignora a linha de "gerado".
const head = JSON.stringify({ gerado: doc.gerado, fonte: doc.fonte, total: doc.total }).slice(0, -1);
writeFileSync(out, `${head},\n"itens":[\n${items.map((i) => JSON.stringify(i)).join(",\n")}\n]}\n`);
JSON.parse((await import("node:fs")).readFileSync(out, "utf8"));
console.log(`${items.length} datasets, ${items.filter((i) => i.s).length} prontos para cruzar, ${(JSON.stringify(doc).length / 1024).toFixed(0)} KB -> ${out}`);

// ---------- dicionário das colunas das fontes prontas ----------
// O portal guarda uma nota por campo nos recursos do datastore. A camada Study grava as colunas em
// minúsculas com "_" (e às vezes renomeia: renamed_columns); a chave normalizada liga as duas.
const norm = (c) => String(c).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notesByPackage = new Map();
for (const pkg of ready.keys()) {
  const notes = {};
  try {
    const show = await getJson(`${API}/package_show?id=${encodeURIComponent(pkg)}`);
    const resources = (show.result?.resources ?? []).filter((r) => r.datastore_active).slice(0, 6);
    for (const r of resources) {
      await sleep(150);
      const fields = (await getJson(`${API}/datastore_search?resource_id=${encodeURIComponent(r.id)}&limit=0`)).result?.fields ?? [];
      for (const f of fields) {
        const text = clip(f.info?.notes || f.info?.label || "", 300);
        const k = norm(f.id);
        if (text && k && !notes[k]) notes[k] = text;
      }
    }
  } catch (e) {
    console.warn(`dicionário de ${pkg} indisponível: ${e.message}`);
  }
  notesByPackage.set(pkg, notes);
  await sleep(150);
}
const dict = {};
for (const [name, v] of Object.entries(study)) {
  if (!/^[a-z0-9_]{1,80}$/.test(name) || typeof v?.package_id !== "string") continue;
  const notes = { ...(notesByPackage.get(v.package_id) ?? {}) };
  for (const [from, to] of Object.entries(v.renamed_columns ?? {})) {
    const k = norm(from);
    if (notes[k] && typeof to === "string") notes[norm(to)] = notes[k];
  }
  if (Object.keys(notes).length) dict[name] = Object.fromEntries(Object.entries(notes).sort(([a], [b]) => a.localeCompare(b)));
}
const names = Object.keys(dict).sort();
writeFileSync(outDict, `{"gerado":${JSON.stringify(new Date().toISOString())},\n"fontes":{\n${names.map((n) => `${JSON.stringify(n)}:${JSON.stringify(dict[n])}`).join(",\n")}\n}}\n`);
JSON.parse((await import("node:fs")).readFileSync(outDict, "utf8"));
console.log(`dicionário: ${names.length} de ${Object.keys(study).length} fontes com notas de coluna -> ${outDict}`);
