/**
 * Test-only loopback gateway: one browser origin for the E2E stack. It proxies
 * `/api/*`, `/hooks/*`, and `/healthz` to the real v2 API and everything else
 * to the standalone static-export server, preserving method, path, query,
 * body, and headers — including the browser `Host` so onboarding builds a
 * hook URL pointing back at the gateway origin.
 */
import {
  createServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export interface GatewayTargets {
  apiPort: number;
  webPort: number;
}

export interface Gateway {
  readonly url: string;
  close(): Promise<void>;
}

export function isApiProxyPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/hooks" ||
    pathname.startsWith("/hooks/") ||
    pathname === "/healthz"
  );
}

export async function startGateway(targets: GatewayTargets): Promise<Gateway> {
  const activeUpstreams = new Set<ClientRequest>();
  let closePromise: Promise<void> | null = null;

  const server: Server = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      let pathname = "/";
      try {
        pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad_request" }));
        return;
      }
      const targetPort = isApiProxyPath(pathname)
        ? targets.apiPort
        : targets.webPort;
      const headers = { ...req.headers, connection: "close" };
      const upstream = httpRequest(
        {
          hostname: "127.0.0.1",
          port: targetPort,
          method: req.method,
          path: req.url,
          headers,
          agent: false,
        },
        (upstreamRes) => {
          const responseHeaders = { ...upstreamRes.headers };
          delete responseHeaders.connection;
          delete responseHeaders["keep-alive"];
          res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
          upstreamRes.pipe(res);
          upstreamRes.on("error", () => {
            res.destroy();
          });
        },
      );
      activeUpstreams.add(upstream);
      upstream.on("close", () => {
        activeUpstreams.delete(upstream);
      });
      upstream.on("error", () => {
        if (res.writableEnded || res.destroyed) return;
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "bad_gateway" }));
        } else {
          res.destroy();
        }
      });
      res.on("close", () => {
        if (!res.writableEnded) upstream.destroy();
      });
      req.on("error", () => {
        upstream.destroy();
      });
      req.pipe(upstream);
    },
  );
  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}`;

  function close(): Promise<void> {
    if (closePromise === null) {
      closePromise = new Promise<void>((resolveClose) => {
        for (const upstream of activeUpstreams) upstream.destroy();
        activeUpstreams.clear();
        server.closeAllConnections();
        server.close(() => resolveClose());
      });
    }
    return closePromise;
  }

  return { url, close };
}
