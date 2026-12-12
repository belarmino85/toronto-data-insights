import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

export const PROMPT_VERSION = "v1";

let cached: string | null = null;

/** Prompt de sistema versionado em prompts/<versão>/system.md, com a data do dia. */
export async function systemPrompt(today = new Date()): Promise<string> {
  cached ??= await readFile(path.join(process.cwd(), "prompts", PROMPT_VERSION, "system.md"), "utf8");
  return cached.replace("{{today}}", today.toISOString().slice(0, 10));
}
