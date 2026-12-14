/**
 * Versão vigente do banco numa instância de longa duração (Roadmap, P0-03). A ingestão publica um
 * banco novo e troca o ponteiro `db/current.json`; sem reler o ponteiro, uma instância quente
 * continuaria respondendo com a base antiga por horas. Aqui fica só a máquina de estados (sem
 * Blob nem disco), para ser testável: `source.ts` injeta a leitura do ponteiro e o download.
 */

export type DbSourceInfo = {
  mode: "local" | "blob" | "url";
  path: string;
  pathname: string | null;
  downloadMs: number | null;
  bytes: number | null;
  /** Rótulo curto da versão dos dados (nome do arquivo sem extensão). */
  version: string;
  /** Quando a versão foi publicada pela ingestão (ISO), se o ponteiro disser. */
  publishedAt: string | null;
};

export type Pointer = { pathname: string; bytes: number | null; publishedAt: string | null };

/** Intervalo entre releituras do ponteiro. */
export const REFRESH_MS = 15 * 60 * 1000;

/**
 * Endereço de um arquivo do banco publicado por URL pública (ADR-001, A3): o caminho do ponteiro
 * é relativo à base ("db/toronto-....duckdb"); só aceita caminhos sob a base, sem subir de pasta.
 */
export function urlFor(base: string, pathname: string): string {
  if (!/^db\/[A-Za-z0-9._-]+$/.test(pathname)) throw new Error(`Caminho do banco inválido no ponteiro: ${pathname}`);
  return new URL(pathname, base.endsWith("/") ? base : `${base}/`).toString();
}

/** "db/toronto-20261201T0300-ab12cd34ef56.duckdb" -> "toronto-20261201T0300-ab12cd34ef56". */
export function versionLabel(pathOrPathname: string): string {
  const base = pathOrPathname.split(/[\\/]/).pop() ?? pathOrPathname;
  return base.replace(/\.duckdb$/, "");
}

/**
 * Data de publicação contida no rótulo da versão ("toronto-20261201T0300-ab12..." -> "2026-12-01"),
 * ou null quando o rótulo não tem data (banco local, caminho fixo).
 */
export function versionDate(version: string | null | undefined): string | null {
  const m = /(?:^|-)(\d{4})(\d{2})(\d{2})T\d{4}(?:-|$)/.exec(version ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

type Deps = {
  /** Primeira resolução (bloqueia a primeira requisição da instância). */
  initial: () => Promise<DbSourceInfo>;
  /** Ponteiro vigente; ausente quando não há ponteiro (arquivo local ou caminho fixo). */
  latest?: () => Promise<Pointer>;
  /** Baixa a versão apontada; só é chamada quando o ponteiro mudou. */
  fetch?: (pointer: Pointer) => Promise<DbSourceInfo>;
  /** Avisada depois da troca, com a versão que saiu (para liberar o arquivo antigo). */
  onSwitch?: (previous: DbSourceInfo, next: DbSourceInfo) => void;
  onError?: (error: unknown) => void;
  now?: () => number;
  intervalMs?: number;
};

/**
 * Guarda a versão em uso e, de tempos em tempos, confere o ponteiro em segundo plano. A requisição
 * nunca espera o download de uma versão nova: continua na atual até a nova estar inteira no disco.
 */
export class SourceTracker {
  private current: Promise<DbSourceInfo> | null = null;
  private resolved: DbSourceInfo | null = null;
  private checkedAt = 0;
  private inFlight: Promise<boolean> | null = null;

  private readonly deps: Deps;

  constructor(deps: Deps) {
    this.deps = deps;
  }

  private get now() {
    return (this.deps.now ?? Date.now)();
  }

  /** Versão em uso; dispara a conferência do ponteiro se o intervalo venceu. */
  get(): Promise<DbSourceInfo> {
    if (!this.current) {
      const p = this.deps.initial().then((info) => {
        this.resolved = info;
        this.checkedAt = this.now;
        return info;
      });
      this.current = p;
      // Uma falha de download não pode ficar guardada: a próxima requisição tenta de novo.
      p.catch(() => {
        if (this.current === p) this.current = null;
      });
      return p;
    }
    if (this.resolved && this.deps.latest && !this.inFlight && this.now - this.checkedAt >= (this.deps.intervalMs ?? REFRESH_MS)) {
      void this.refresh().catch(() => {});
    }
    return this.current;
  }

  /** Confere o ponteiro agora; devolve true se trocou de versão. */
  refresh(): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    const job = (async () => {
      const prev = this.resolved;
      if (!prev || !this.deps.latest || !this.deps.fetch) return false;
      try {
        const pointer = await this.deps.latest();
        if (pointer.pathname === prev.pathname) return false;
        const next = await this.deps.fetch(pointer);
        this.resolved = next;
        this.current = Promise.resolve(next);
        this.deps.onSwitch?.(prev, next);
        return true;
      } catch (error) {
        this.deps.onError?.(error);
        return false;
      } finally {
        // Conta também a tentativa que falhou: sem isso, cada requisição tentaria de novo.
        this.checkedAt = this.now;
      }
    })();
    this.inFlight = job;
    void job.finally(() => {
      if (this.inFlight === job) this.inFlight = null;
    });
    return job;
  }
}
