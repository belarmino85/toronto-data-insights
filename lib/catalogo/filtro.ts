/**
 * Catálogo completo (Roadmap, M4): filtros sobre os metadados diários de `public/catalogo.json`,
 * aplicados no navegador. Funções puras: busca que entende português, lentes, facetas com
 * contagem e a dica de qual filtro remover quando nada sobra.
 */

import { m, tr, type T } from "../i18n/index.ts";

export type CatFonte = { n: string; t: string; r: number | null; p: [string | null, string | null]; w: number | null };
export type CatItem = {
  id: string;
  t: string;
  x: string;
  tp: string[];
  o: string;
  c: string;
  f: string;
  u: string | null;
  fm: string[];
  ret: boolean;
  lim: string;
  tg: string[];
  s?: CatFonte[];
};
export type Catalogo = { gerado: string; fonte: string; total: number; itens: CatItem[] };

export type Filtros = {
  q: string;
  lente: string;
  mapa: boolean;
  pronto: boolean;
  /** dias desde a última atualização; 0 = qualquer */
  atualizado: number;
  tema: string;
  freq: string;
  orgao: string;
  /** mínimo de registros (só datasets prontos têm contagem); 0 = qualquer */
  minReg: number;
  docs: boolean;
  aposentados: boolean;
};

export const FILTROS_VAZIOS: Filtros = { q: "", lente: "", mapa: false, pronto: false, atualizado: 0, tema: "", freq: "", orgao: "", minReg: 0, docs: false, aposentados: false };

export const TEMA_PT: Record<string, string> = {
  "Locations and mapping": m("Localização e mapas"),
  "City government": m("Governo municipal"),
  Transportation: m("Transporte"),
  "Community services": m("Serviços comunitários"),
  "Public safety": m("Segurança pública"),
  "Development and infrastructure": m("Desenvolvimento e infraestrutura"),
  Health: m("Saúde"),
  Environment: m("Meio ambiente"),
  Business: m("Negócios"),
  "Culture and tourism": m("Cultura e turismo"),
  Finance: m("Finanças"),
  "Parks and recreation": m("Parques e lazer"),
  Water: m("Água"),
  "Permits and licences": m("Licenças e alvarás"),
  Waste: m("Resíduos"),
};
export const FREQ_PT: Record<string, string> = {
  "Real-time": m("Tempo real"),
  Daily: m("Diária"),
  Weekly: m("Semanal"),
  Monthly: m("Mensal"),
  Quarterly: m("Trimestral"),
  "Semi-annually": m("Semestral"),
  Annually: m("Anual"),
  "As available": m("Quando disponível"),
  "Will not be Refreshed": m("Não será atualizado"),
};
export const TIPO_PT: Record<string, string> = { Table: m("Tabela"), Map: m("Mapa"), Document: m("Documento"), Website: m("Site") };
export const ATUALIZADO_OPCOES = [
  { dias: 0, label: m("qualquer data") },
  { dias: 7, label: m("7 dias") },
  { dias: 30, label: m("30 dias") },
  { dias: 90, label: m("90 dias") },
  { dias: 365, label: m("1 ano") },
] as const;
export const MIN_REG_OPCOES = [0, 1_000, 10_000, 100_000, 1_000_000] as const;

/** Lentes prontas: recortes temáticos de partida, combináveis com os demais filtros. */
export const LENTES: { id: string; label: string; temas: string[]; termos?: RegExp }[] = [
  { id: "vias", label: "Vias e obras", temas: ["Development and infrastructure"], termos: /\b(road|sidewalk|bridge|construction|resurfac|utility cut|right of way|traffic)/i },
  { id: "mobilidade", label: "Mobilidade", temas: ["Transportation"] },
  { id: "seguranca", label: "Segurança", temas: ["Public safety"] },
  { id: "ambiente", label: "Água e ambiente", temas: ["Water", "Environment", "Waste"] },
  { id: "comunidade", label: "Comunidade e saúde", temas: ["Community services", "Health", "Parks and recreation"] },
  { id: "moradia", label: "Moradia e licenças", temas: ["Permits and licences"], termos: /\b(housing|rental|apartment|zoning|development|building)/i },
];

/**
 * Termos em português e em francês que o catálogo (em inglês) não tem; cada um vira uma ou mais
 * raízes em inglês. Termos em inglês casam direto.
 */
const SINONIMOS: Record<string, string[]> = {
  incendio: ["fire"], bombeiro: ["fire"], ocorrencia: ["incident"], vala: ["cut"], valas: ["cut"], corte: ["cut"], cortes: ["cut"],
  alvara: ["permit"], alvaras: ["permit"], licenca: ["licen", "permit"], licencas: ["licen", "permit"], ponte: ["bridge"], pontes: ["bridge"],
  arvore: ["tree"], arvores: ["tree"], crime: ["crime"], crimes: ["crime"], furto: ["theft"], furtos: ["theft"], roubo: ["robbery", "theft"],
  colisao: ["collision"], colisoes: ["collision"], acidente: ["collision"], acidentes: ["collision"], transito: ["traffic"], trafego: ["traffic"],
  onibus: ["bus", "ttc"], metro: ["subway", "ttc"], bonde: ["streetcar"], agua: ["water"], esgoto: ["sewer"], drenagem: ["drain", "storm"],
  parque: ["park"], parques: ["park"], escola: ["school"], escolas: ["school"], bicicleta: ["bicycl", "cycl", "bike"], ciclovia: ["cycl", "bike"],
  calcada: ["sidewalk"], calcadas: ["sidewalk"], rua: ["street", "road"], ruas: ["street", "road"], via: ["road", "street"], vias: ["road", "street"],
  recapeamento: ["resurfac"], obra: ["construction", "capital"], obras: ["construction", "capital"], construcao: ["construction", "building"],
  predio: ["building", "apartment"], predios: ["building", "apartment"], moradia: ["housing", "residential"], habitacao: ["housing"],
  aluguel: ["rental", "rent"], saude: ["health"], populacao: ["population", "census"], censo: ["census"], bairro: ["neighbourhood"], bairros: ["neighbourhood"],
  eleicao: ["election"], eleicoes: ["election"], orcamento: ["budget"], lixo: ["waste", "garbage", "litter"], reciclagem: ["recycl"],
  neve: ["snow"], clima: ["climate", "weather"], tempo: ["weather"], energia: ["energy"], emissoes: ["emission", "greenhouse"], abrigo: ["shelter"],
  abrigos: ["shelter"], creche: ["child care"], creches: ["child care"], restaurante: ["food", "dinesafe"], comida: ["food"], alimento: ["food"],
  estacionamento: ["parking"], pedestre: ["pedestrian"], pedestres: ["pedestrian"], zoneamento: ["zoning"], imposto: ["tax"], impostos: ["tax"],
  emprego: ["employ"], policia: ["police"], ambulancia: ["paramedic", "ems"], hidrante: ["hydrant"], hidrantes: ["hydrant"], praia: ["beach"],
  praias: ["beach"], cachorro: ["dog"], cao: ["dog"], animal: ["animal"], animais: ["animal"], biblioteca: ["library"], eventos: ["event"],
  festival: ["festival"], ruido: ["noise"], barulho: ["noise"], velocidade: ["speed"], radar: ["camera", "speed"], camera: ["camera"],
  semaforo: ["signal"], semaforos: ["signal"], cruzamento: ["intersection"], cruzamentos: ["intersection"], endereco: ["address"], enderecos: ["address"],
  lote: ["parcel", "property"], lotes: ["parcel", "property"], imovel: ["property"], imoveis: ["property"], negocio: ["business"], negocios: ["business"],
  turismo: ["touris"], cultura: ["cultur"], arte: ["art"], esporte: ["sport", "recreation"], lazer: ["recreation"], vacina: ["vaccin", "immuniz"],
  doenca: ["disease"], covid: ["covid"], tiro: ["shooting"], tiros: ["shooting"], arma: ["firearm", "shooting"], fiscalizacao: ["enforcement", "investigation"],
  infracao: ["violation"], infracoes: ["violation"], reclamacao: ["complaint", "311"], reclamacoes: ["complaint", "311"], solar: ["solar"],
  // francês (sem acento, como a busca normaliza)
  incendie: ["fire"], pompier: ["fire"], pompiers: ["fire"], coupe: ["cut"], coupes: ["cut"], tranchee: ["cut"], chaussee: ["road"],
  permis: ["permit", "licen"], licence: ["licen"], pont: ["bridge"], ponts: ["bridge"], arbre: ["tree"], arbres: ["tree"], vol: ["theft"],
  vols: ["theft"], collision: ["collision"], accident: ["collision"], accidents: ["collision"], circulation: ["traffic"], autobus: ["bus", "ttc"],
  tramway: ["streetcar"], eau: ["water"], egout: ["sewer"], egouts: ["sewer"], drainage: ["drain", "storm"], parc: ["park"], parcs: ["park"],
  ecole: ["school"], ecoles: ["school"], velo: ["bicycl", "cycl", "bike"], velos: ["bicycl", "cycl", "bike"], piste: ["cycl", "bike"],
  trottoir: ["sidewalk"], trottoirs: ["sidewalk"], rue: ["street", "road"], voie: ["road", "street"], voies: ["road", "street"],
  resurfacage: ["resurfac"], repavage: ["resurfac"], travaux: ["construction", "capital"], chantier: ["construction"], chantiers: ["construction"],
  batiment: ["building"], batiments: ["building"], immeuble: ["building", "apartment"], immeubles: ["building", "apartment"], logement: ["housing", "residential"],
  logements: ["housing", "residential"], loyer: ["rental", "rent"], location: ["rental"], sante: ["health"], recensement: ["census"],
  quartier: ["neighbourhood", "ward"], quartiers: ["neighbourhood", "ward"], election: ["election"], elections: ["election"], budget: ["budget"],
  dechets: ["waste", "garbage", "litter"], recyclage: ["recycl"], neige: ["snow"], climat: ["climate", "weather"], meteo: ["weather"], energie: ["energy"],
  refuge: ["shelter"], refuges: ["shelter"], garderie: ["child care"], garderies: ["child care"], nourriture: ["food"], stationnement: ["parking"],
  pieton: ["pedestrian"], pietons: ["pedestrian"], zonage: ["zoning"], impot: ["tax"], impots: ["tax"], taxe: ["tax"], emploi: ["employ"],
  bibliotheque: ["library"], evenement: ["event"], evenements: ["event"], bruit: ["noise"], vitesse: ["speed"], feu: ["signal", "fire"],
  feux: ["signal", "fire"], carrefour: ["intersection"], adresse: ["address"], adresses: ["address"], propriete: ["property"], entreprise: ["business"],
  entreprises: ["business"], tourisme: ["touris"], vaccin: ["vaccin", "immuniz"], maladie: ["disease"], fusillade: ["shooting"], plainte: ["complaint", "311"],
  plaintes: ["complaint", "311"], chien: ["dog"], chiens: ["dog"], plage: ["beach"], plages: ["beach"],
};
const STOP = new Set([
  // português
  "a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em", "no", "na", "nos", "nas", "por", "para", "com", "sobre", "um", "uma", "dados",
  // inglês
  "the", "of", "and", "in", "on", "for", "with", "about", "data", "an",
  // francês
  "le", "la", "les", "des", "du", "et", "en", "sur", "pour", "avec", "un", "une", "au", "aux", "donnees",
  "dataset", "datasets", "toronto",
]);

export const normaliza = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const textoCache = new WeakMap<CatItem, string>();
function texto(i: CatItem): string {
  let t = textoCache.get(i);
  if (t === undefined) {
    t = normaliza([i.t, i.x, i.id.replace(/-/g, " "), i.o, ...i.tp, ...i.tg, ...(i.s ?? []).flatMap((f) => [f.t, f.n.replace(/_/g, " ")])].join(" "));
    textoCache.set(i, t);
  }
  return t;
}

const reCache = new Map<string, RegExp>();
/** O termo casa no começo de uma palavra: "tree" acha "trees", mas não "street". */
function inicioDePalavra(a: string): RegExp {
  let re = reCache.get(a);
  if (!re) {
    re = new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
    if (reCache.size > 500) reCache.clear();
    reCache.set(a, re);
  }
  return re;
}

/** Termos da busca: cada um precisa casar, direto ou por um sinônimo em inglês. */
export function termos(q: string): string[][] {
  return normaliza(q)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP.has(w))
    .map((w) => {
      // plural em português: "incendios" usa os sinônimos de "incendio", "colisoes" os de "colisao"
      const sing = [w, w.replace(/s$/, ""), w.replace(/oes$/, "ao"), w.replace(/es$/, "")].find((x) => SINONIMOS[x]);
      // plural em inglês, que casa direto com o catálogo: "trees" acha "Tree", "buses" acha "Bus"
      const en = w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? [w.replace(/s$/, ""), ...(/[sxz]es$|ches$|shes$/.test(w) ? [w.replace(/es$/, "")] : [])] : [];
      return [...new Set([w, ...en, ...(sing ? SINONIMOS[sing] : [])])];
    });
}

export function casaBusca(i: CatItem, q: string | string[][]): boolean {
  const ts = typeof q === "string" ? termos(q) : q;
  if (!ts.length) return true;
  const t = texto(i);
  return ts.every((alts) => alts.some((a) => inicioDePalavra(a).test(t)));
}

const GEO = new Set(["GEOJSON", "SHP", "GPKG", "KML", "KMZ"]);
export const temMapa = (i: CatItem) => i.c === "Map" || i.fm.some((f) => GEO.has(f.toUpperCase())) || (i.s ?? []).some((f) => (f.w ?? 0) > 0);
export const registros = (i: CatItem) => (i.s?.length ? i.s.reduce((n, f) => n + (f.r ?? 0), 0) : null);

/** Dias entre a data (YYYY-MM-DD) e hoje. */
export function diasDesde(d: string | null, hoje: Date): number | null {
  if (!d) return null;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor((hoje.getTime() - t) / 86_400_000) : null;
}

type Chave = keyof Filtros;
type Teste = (i: CatItem, f: Filtros, ctx: { q: string[][]; hoje: Date }) => boolean;
const TESTES: Record<Chave, Teste> = {
  q: (i, _f, c) => casaBusca(i, c.q),
  lente: (i, f) => {
    const l = LENTES.find((x) => x.id === f.lente);
    if (!l) return true;
    return i.tp.some((t) => l.temas.includes(t)) || (!!l.termos && l.termos.test(`${i.t} ${i.x}`));
  },
  mapa: (i, f) => !f.mapa || temMapa(i),
  pronto: (i, f) => !f.pronto || !!i.s?.length,
  atualizado: (i, f, c) => {
    if (!f.atualizado) return true;
    const d = diasDesde(i.u, c.hoje);
    return d !== null && d <= f.atualizado;
  },
  tema: (i, f) => !f.tema || i.tp.includes(f.tema),
  freq: (i, f) => !f.freq || i.f === f.freq,
  orgao: (i, f) => !f.orgao || i.o === f.orgao,
  minReg: (i, f) => !f.minReg || (registros(i) ?? -1) >= f.minReg,
  docs: (i, f) => f.docs || (i.c !== "Document" && i.c !== "Website"),
  aposentados: (i, f) => f.aposentados || !i.ret,
};

function filtraSem(itens: CatItem[], f: Filtros, sem: Chave | null, hoje: Date): CatItem[] {
  const ctx = { q: termos(f.q), hoje };
  const chaves = (Object.keys(TESTES) as Chave[]).filter((k) => k !== sem);
  return itens.filter((i) => chaves.every((k) => TESTES[k](i, f, ctx)));
}

export function filtra(itens: CatItem[], f: Filtros, hoje = new Date()): CatItem[] {
  return filtraSem(itens, f, null, hoje);
}

/** Quantos sobram para cada opção de uma faceta, mantendo todos os outros filtros. */
export function contagens(itens: CatItem[], f: Filtros, faceta: "tema" | "freq" | "orgao" | "lente" | "atualizado" | "minReg" | "mapa" | "pronto" | "docs" | "aposentados", hoje = new Date()): Map<string, number> {
  const base = filtraSem(itens, f, faceta, hoje);
  const m = new Map<string, number>();
  const add = (k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const ctx = { q: [] as string[][], hoje };
  const opcoes = (k: Chave, valores: readonly (string | number | boolean)[], i: CatItem) => {
    for (const v of valores) {
      if (TESTES[k](i, { ...f, [k]: v }, ctx)) add(String(v));
    }
  };
  for (const i of base) {
    if (faceta === "tema") {
      for (const t of i.tp) add(t);
    } else if (faceta === "freq") {
      add(i.f);
    } else if (faceta === "orgao") {
      add(i.o);
    } else if (faceta === "lente") {
      opcoes("lente", LENTES.map((l) => l.id), i);
    } else if (faceta === "atualizado") {
      opcoes("atualizado", ATUALIZADO_OPCOES.map((o) => o.dias), i);
    } else if (faceta === "minReg") {
      opcoes("minReg", MIN_REG_OPCOES, i);
    } else {
      opcoes(faceta, [true, false], i);
    }
  }
  return m;
}

/** Filtros ativos como etiquetas removíveis. */
export function etiquetas(f: Filtros, t: T = (k, v) => tr("pt", k, v)): { chave: Chave; label: string }[] {
  const out: { chave: Chave; label: string }[] = [];
  const lente = LENTES.find((l) => l.id === f.lente)?.label;
  const atual = ATUALIZADO_OPCOES.find((o) => o.dias === f.atualizado)?.label;
  if (f.q.trim()) out.push({ chave: "q", label: t("busca: {q}", { q: f.q.trim() }) });
  if (f.lente) out.push({ chave: "lente", label: t("lente: {lente}", { lente: lente ? t(lente) : f.lente }) });
  if (f.mapa) out.push({ chave: "mapa", label: t("tem mapa") });
  if (f.pronto) out.push({ chave: "pronto", label: t("pronto para cruzar") });
  if (f.atualizado) out.push({ chave: "atualizado", label: t("atualizado há até {prazo}", { prazo: atual ? t(atual) : t("{n} dias", { n: f.atualizado }) }) });
  if (f.tema) out.push({ chave: "tema", label: t("tema: {tema}", { tema: TEMA_PT[f.tema] ? t(TEMA_PT[f.tema]) : f.tema }) });
  if (f.freq) out.push({ chave: "freq", label: t("frequência: {freq}", { freq: FREQ_PT[f.freq] ? t(FREQ_PT[f.freq]) : f.freq }) });
  if (f.orgao) out.push({ chave: "orgao", label: t("órgão: {orgao}", { orgao: f.orgao }) });
  if (f.minReg) out.push({ chave: "minReg", label: t("pelo menos {n} registros", { n: f.minReg }) });
  if (f.docs) out.push({ chave: "docs", label: t("com documentos e sites") });
  if (f.aposentados) out.push({ chave: "aposentados", label: t("com aposentados") });
  return out;
}

export function remove(f: Filtros, chave: Chave): Filtros {
  return { ...f, [chave]: FILTROS_VAZIOS[chave] };
}

/**
 * Resultado vazio: o que mudar para voltar a ter resultados. Primeiro tenta incluir documentos,
 * sites e aposentados (mantém tudo o que o usuário pediu); senão, o filtro cuja remoção devolve mais.
 */
export function dicaVazio(itens: CatItem[], f: Filtros, hoje = new Date(), t: T = (k, v) => tr("pt", k, v)): { chave: Chave; label: string; sobram: number } | null {
  if (!f.docs || !f.aposentados) {
    const sobram = filtra(itens, { ...f, docs: true, aposentados: true }, hoje).length;
    if (sobram > 0) return { chave: "docs", label: t("incluir documentos, sites e aposentados"), sobram };
  }
  let melhor: { chave: Chave; label: string; sobram: number } | null = null;
  for (const e of etiquetas(f, t)) {
    if (e.chave === "docs" || e.chave === "aposentados") continue;
    const sobram = filtra(itens, remove(f, e.chave), hoje).length;
    if (sobram > 0 && (!melhor || sobram > melhor.sobram)) melhor = { ...e, sobram };
  }
  return melhor;
}

// ---------------------------------------------------------------- relevância (P2-06)

const BM25 = { k1: 1.2, b: 0.75 };
const palavrasCache = new WeakMap<CatItem, { titulo: string[]; resto: string[] }>();
function palavras(i: CatItem) {
  let p = palavrasCache.get(i);
  if (!p) {
    const split = (s: string) => normaliza(s).split(/[^a-z0-9]+/).filter(Boolean);
    p = { titulo: split(i.t), resto: split(texto(i)) };
    palavrasCache.set(i, p);
  }
  return p;
}

/**
 * Pontuação BM25 de cada item para a busca, com os sinônimos de `termos` (um termo vale pela
 * melhor das suas alternativas) e casamento pelo começo da palavra. O título pesa o dobro. Itens
 * que não casam nenhum termo ficam com 0. Sem embeddings: roda no navegador sobre o catálogo.
 */
export function pontua(itens: CatItem[], q: string | string[][]): Map<CatItem, number> {
  const ts = typeof q === "string" ? termos(q) : q;
  const out = new Map<CatItem, number>();
  if (!ts.length || !itens.length) return out;
  const docs = itens.map(palavras);
  const avg = docs.reduce((n, d) => n + d.resto.length, 0) / docs.length || 1;
  const conta = (ws: string[], a: string) => ws.reduce((n, w) => n + (w.startsWith(a) ? 1 : 0), 0);
  const df = new Map<string, number>();
  for (const a of new Set(ts.flat())) df.set(a, docs.filter((d) => d.resto.some((w) => w.startsWith(a))).length);
  itens.forEach((i, k) => {
    const d = docs[k];
    let score = 0;
    for (const alts of ts) {
      let melhor = 0;
      for (const a of alts) {
        const tf = conta(d.resto, a) + conta(d.titulo, a);
        if (!tf) continue;
        const n = df.get(a) ?? 0;
        const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
        melhor = Math.max(melhor, (idf * tf * (BM25.k1 + 1)) / (tf + BM25.k1 * (1 - BM25.b + (BM25.b * d.resto.length) / avg)));
      }
      score += melhor;
    }
    if (score > 0) out.set(i, score);
  });
  return out;
}

/**
 * Quando nenhum item casa todos os termos: os que casam mais (pela pontuação), para o leigo não
 * ficar num beco sem saída. Só itens que casam pelo menos um termo.
 */
export function proximas(itens: CatItem[], q: string, n = 3): CatItem[] {
  const s = pontua(itens, q);
  return [...s].sort((a, b) => b[1] - a[1] || a[0].t.localeCompare(b[0].t)).slice(0, n).map(([i]) => i);
}

/** Ordem: com busca, pela relevância (título que casa tudo primeiro); depois prontos para cruzar; depois atualização recente. */
export function ordena(itens: CatItem[], q: string): CatItem[] {
  const ts = termos(q);
  const titulo = (i: CatItem) => (ts.length && ts.every((alts) => alts.some((a) => inicioDePalavra(a).test(normaliza(i.t)))) ? 1 : 0);
  const score = ts.length ? pontua(itens, ts) : new Map<CatItem, number>();
  const rel = (i: CatItem) => score.get(i) ?? 0;
  return [...itens].sort(
    (a, b) =>
      titulo(b) - titulo(a) ||
      rel(b) - rel(a) ||
      Number(!!b.s?.length) - Number(!!a.s?.length) ||
      (b.u ?? "").localeCompare(a.u ?? "") ||
      a.t.localeCompare(b.t),
  );
}

/** Lê o JSON do catálogo descartando o que não tem formato de item. */
export function parseCatalogo(raw: unknown): Catalogo | null {
  const r = raw as Partial<Catalogo> | null;
  if (!r || !Array.isArray(r.itens)) return null;
  const itens = r.itens.filter((i): i is CatItem => !!i && typeof i.id === "string" && typeof i.t === "string" && Array.isArray(i.tp) && Array.isArray(i.fm) && Array.isArray(i.tg));
  return { gerado: typeof r.gerado === "string" ? r.gerado : "", fonte: typeof r.fonte === "string" ? r.fonte : "", total: itens.length, itens };
}

export const MAX_FONTES = 5;
