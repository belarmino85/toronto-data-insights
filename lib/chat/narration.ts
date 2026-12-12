/**
 * Filtro de narração: modelos escrevem "Vou calcular..." antes de chamar uma ferramenta, mesmo
 * com a instrução contrária. O texto de cada passo fica retido até o fim do passo: se o passo
 * chamou ferramenta, o texto é descartado; se não chamou (é a resposta), é liberado. A resposta
 * final, de até três frases, chega de uma vez ao fim do passo em vez de palavra por palavra.
 */

type Part = { type: string };

const TEXT = new Set(["text-start", "text-delta", "text-end"]);
const TOOL = new Set(["tool-input-start", "tool-call"]);
const FLUSH = new Set(["finish-step", "finish", "error", "abort"]);

export class NarrationFilter<P extends Part> {
  private held: P[] = [];
  private toolStep = false;

  /** Recebe uma parte do stream e devolve as partes a repassar, na ordem. */
  push(part: P): P[] {
    if (part.type === "start-step") {
      this.held = [];
      this.toolStep = false;
      return [part];
    }
    if (TEXT.has(part.type)) {
      this.held.push(part);
      return [];
    }
    if (TOOL.has(part.type)) this.toolStep = true;
    if (FLUSH.has(part.type)) {
      const out = this.toolStep ? [] : this.held;
      this.held = [];
      return [...out, part];
    }
    return [part];
  }
}
