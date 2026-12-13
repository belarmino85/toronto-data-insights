/**
 * Contagem de consultas em curso numa instância DuckDB (Roadmap, P0-05). Uma instância que sai de
 * uso (banco novo, fontes Study trocadas) só fecha, e seus arquivos só saem do disco, depois que
 * as consultas que já estavam nela terminam. Sem banco, para poder ser testada.
 */
export class LeaseCounter {
  private active = 0;
  private waiters: (() => void)[] = [];

  get inUse(): number {
    return this.active;
  }

  acquire(): () => void {
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      if (this.active === 0) for (const w of this.waiters.splice(0)) w();
    };
  }

  /**
   * Resolve quando não houver consulta em curso, ou depois de `maxMs` (uma consulta presa não
   * segura a instância para sempre: o tempo máximo por consulta é 20 s).
   */
  idle(maxMs: number): Promise<"idle" | "timeout"> {
    if (this.active === 0) return Promise.resolve("idle");
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve("idle");
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve("timeout");
      }, maxMs);
      (timer as { unref?: () => void }).unref?.();
      this.waiters.push(done);
    });
  }
}
