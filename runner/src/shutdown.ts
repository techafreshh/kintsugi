/**
 * Process signal shutdown policy (issue #235): drain in-flight jobs and
 * cleanup before exiting. Repeated signals during the drain are ignored so the
 * default signal termination cannot cut off Docker container removal.
 */
export interface ShutdownTarget {
  close(): Promise<void>;
}

export interface ShutdownHost {
  on(signal: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  exit(code: number): unknown;
}

export interface ShutdownOptions {
  host?: ShutdownHost;
  onError?: (error: unknown) => void;
}

function defaultOnError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`kintsugi runner shutdown failed: ${message}`);
}

export function installShutdownHandlers(
  target: ShutdownTarget,
  options: ShutdownOptions = {},
): void {
  const host = options.host ?? process;
  const onError = options.onError ?? defaultOnError;
  let shuttingDown = false;
  const handler = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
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
  host.on("SIGINT", handler);
  host.on("SIGTERM", handler);
}
