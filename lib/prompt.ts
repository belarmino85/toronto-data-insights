import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

export const PROMPT_VERSION = "v4";

let cached: string | null = null;

const STAGE_NOTES = {
  inicio: "",
  continuacao:
    "\n\n## Continuação da pesquisa\n\nHá turnos anteriores nesta conversa, resumidos pelo servidor com a ficha da pesquisa " +
    "(triagem, datasets, filtros, período) e as primeiras linhas dos resultados. Se a pergunta nova refina a anterior " +
    "(outro recorte, período, ward ou agrupamento), reaproveite a ficha: não consulte de novo o dicionário dos datasets já " +
    "consultados e mude só o que a pergunta pediu. Se a resposta já está nos resultados resumidos, responda sem nova consulta. " +
    "Se a pergunta muda de assunto, trate-a como uma pesquisa nova.",
} as const;

/** Prompt de sistema versionado em prompts/<versão>/system.md, com a data do dia e a etapa da pesquisa. */
export async function systemPrompt(stage: keyof typeof STAGE_NOTES = "inicio", today = new Date()): Promise<string> {
  cached ??= await readFile(path.join(process.cwd(), "prompts", PROMPT_VERSION, "system.md"), "utf8");
  return cached.replace("{{today}}", today.toISOString().slice(0, 10)) + STAGE_NOTES[stage];
}
