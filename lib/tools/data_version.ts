import { NOTEBOOK_TOOLS } from "../notebook.ts";

/**
 * Carimba a versão dos dados nas saídas das ferramentas que vão para o caderno (P0-03): um número
 * fixado hoje precisa dizer de qual base veio, porque a base é republicada pela ingestão.
 * Só objetos recebem o carimbo; falhas e outras formas passam como vieram.
 */
export function withDataVersion<T extends Record<string, unknown>>(tools: T, version: string): T {
  const stamped = new Set<string>(NOTEBOOK_TOOLS);
  const out: Record<string, unknown> = {};
  for (const [name, t] of Object.entries(tools)) {
    const def = t as { execute?: (input: unknown, opts: unknown) => unknown };
    out[name] =
      def.execute && stamped.has(name)
        ? {
            ...def,
            execute: async (input: unknown, opts: unknown) => {
              const output = await def.execute!(input, opts);
              return output && typeof output === "object" && !Array.isArray(output) && (output as { ok?: unknown }).ok !== false
                ? { ...(output as Record<string, unknown>), dataVersion: version }
                : output;
            },
          }
        : t;
  }
  return out as T;
}
