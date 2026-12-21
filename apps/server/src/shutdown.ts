/**
 * v2 API signal shutdown policy (issue #304): drain the HTTP server, queue,
 * and pool on the first SIGINT/SIGTERM while ignoring repeated signals during
 * the drain so PID 1 containers stop before Docker's SIGKILL grace.
 */
export type ShutdownSignal = "SIGINT" | "SIGTERM";

export interface ShutdownTarget {
  close(): Promise<void>;
}

export interface ShutdownHost {
  on(signal: ShutdownSignal, listener: () => void): unknown;
  exit(code: number): unknown;
}

export interface ShutdownOptions {
  host?: ShutdownHost;
  onSignal?: (signal: ShutdownSignal) => void;
  onError?: (error: unknown) => void;
}

export interface ClosableServer {
  close(callback?: () => void): unknown;
  closeIdleConnections?(): void;
  closeAllConnections?(): void;
}

export interface CloseServerOptions {
  graceMs?: number;
}

export const DEFAULT_SERVER_CLOSE_GRACE_MS = 2000;

function defaultOnError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`kintsugi api shutdown failed: ${message}`);
}

export function installShutdownHandlers(
  target: ShutdownTarget,
  options: ShutdownOptions = {},
): void {
  const host = options.host ?? process;
  const onError = options.onError ?? defaultOnError;
  let shuttingDown = false;
  const handler =
    (signal: ShutdownSignal) =>
    (): void => {
      if (shuttingDown) return;
      shuttingDown = true;
      options.onSignal?.(signal);
      let closing: Promise<void>;
      try {
        closing = Promise.resolve(target.close());
      } catch (error) {
        closing = Promise.reject(error);
      }
      void closing.then(
        () => {
          host.exit(0);
        },
        (error: unknown) => {
          onError(error);
          host.exit(1);
        },
      );
    };
  host.on("SIGINT", handler("SIGINT"));
  host.on("SIGTERM", handler("SIGTERM"));
}

/**
 * Stops accepting connections, closes idle sockets immediately, and forces
 * remaining sockets shut after the grace period so a held request cannot
 * outlive Docker's default stop timeout.
 */
export function closeServer(
  server: ClosableServer,
  options: CloseServerOptions = {},
): Promise<void> {
  const graceMs = options.graceMs ?? DEFAULT_SERVER_CLOSE_GRACE_MS;
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, graceMs);
    server.close(() => finish());
    server.closeIdleConnections?.();
  });
}
