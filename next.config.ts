import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Medição do ADR-001 no CI: o pacote standalone aproxima o que vai para a função da Vercel.
  output: process.env.MEASURE_BUNDLE === "1" ? "standalone" : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  // Binário nativo do DuckDB: não empacotar; carregar do node_modules em tempo de execução.
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // Prova de conceito do ADR-001 (opção A): o arquivo do banco vai junto da função.
  outputFileTracingIncludes: {
    "/api/**": ["./data/toronto.duckdb"],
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
