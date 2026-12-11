import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Medição do ADR-001 no CI: o pacote standalone aproxima o que vai para a função da Vercel.
  output: process.env.MEASURE_BUNDLE === "1" ? "standalone" : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  // Binário nativo do DuckDB: não empacotar; carregar do node_modules em tempo de execução.
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // Prova de conceito do ADR-001 (opção A): o arquivo do banco vai junto da função.
  // libduckdb.so é carregada dinamicamente por duckdb.node e o rastreamento de arquivos não a
  // detecta sozinho (medido no CI da Fase 1): sem esta linha a função quebra na Vercel.
  outputFileTracingIncludes: {
    "/api/**": [
      "./data/toronto.duckdb",
      "./node_modules/@duckdb/node-bindings-linux-x64/**",
    ],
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
