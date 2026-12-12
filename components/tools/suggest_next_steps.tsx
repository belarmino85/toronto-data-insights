"use client";

import type { SuggestNextStepsOutput } from "@/lib/tools/suggest_next_steps";

export function SuggestNextSteps({ output, onAsk }: { output: SuggestNextStepsOutput; onAsk: (prompt: string) => void }) {
  return (
    <div className="my-2 flex flex-wrap gap-2">
      {output.suggestions.map((s) => (
        <button
          key={s.label}
          type="button"
          title={s.prompt}
          onClick={() => onAsk(s.prompt)}
          className="rounded-full border border-border px-3 py-1 text-xs hover:border-accent hover:text-accent"
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
