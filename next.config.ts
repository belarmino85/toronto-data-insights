import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Medição do ADR-001 no CI: o pacote standalone aproxima o que vai para a função da Vercel.
  output: process.env.MEASURE_BUNDLE === "1" ? "standalone" : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  // Binário nativo do DuckDB: não empacotar; carregar do node_modules em tempo de execução.
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // ADR-001: na Vercel (opção A2) o banco é baixado do Blob no primeiro acesso e não entra no
  // pacote; no CI (opção A) o arquivo vai junto, para comparação.
  // libduckdb.so é carregada dinamicamente por duckdb.node e o rastreamento de arquivos não a
  // detecta sozinho (medido no CI da Fase 1): sem esta linha a função quebra na Vercel.
  outputFileTracingIncludes: {
    "/api/**": [
      ...(process.env.VERCEL ? [] : ["./data/toronto.duckdb"]),
      "./node_modules/@duckdb/node-bindings-linux-x64/**",
      "./prompts/**",
    ],
  },
  // Idiomas: português na raiz (servido pela rota /pt), inglês em /en, francês em /fr.
  async rewrites() {
    return { beforeFiles: [{ source: "/", destination: "/pt" }], afterFiles: [], fallback: [] };
  },
  async redirects() {
    return [{ source: "/pt", destination: "/", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
