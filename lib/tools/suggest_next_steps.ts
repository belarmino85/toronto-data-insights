import { tool } from "ai";
import { z } from "zod";

export type SuggestNextStepsOutput = { suggestions: { label: string; prompt: string }[] };

/** Sugestões de continuação, mostradas como botões que enviam a pergunta ao chat. */
export const suggestNextSteps = tool({
  description:
    "Ao final de uma resposta, sugere de 2 a 4 próximas perguntas úteis e respondíveis com os dados do catálogo.",
  inputSchema: z.object({
    suggestions: z
      .array(
        z.object({
          label: z.string().max(60).describe("Texto curto do botão."),
          prompt: z.string().max(300).describe("Pergunta completa enviada ao clicar."),
        }),
      )
      .min(1)
      .max(4),
  }),
  execute: async ({ suggestions }): Promise<SuggestNextStepsOutput> => ({ suggestions }),
});
