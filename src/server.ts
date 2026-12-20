import http from "http";
import fs from "fs";
import path from "path";
import { WebSocketServer, WebSocket } from "ws";
import { EventBus } from "./event-bus";

// Built dashboard (Vite output, copied next to the compiled server).
const DASHBOARD = path.join(__dirname, "dashboard");
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json; charset=utf-8",
};

export interface Server {
  listen(port: number): Promise<number>;
  close(): void;
}

/** Serves a file from the dashboard folder; anything outside it (or missing) is a 404. */
function serveDashboard(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): void {
  let urlPath: string;
  try {
    urlPath = decodeURIComponent(
      new URL(req.url || "/", "http://localhost").pathname,
    );
  } catch {
    res.writeHead(400).end("Bad request");
    return;
  }
  const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
  const file = path.resolve(DASHBOARD, rel);
  if (
    !file.startsWith(DASHBOARD + path.sep) ||
    !fs.existsSync(file) ||
    !fs.statSync(file).isFile()
  ) {
    res.writeHead(404).end("Not found");
    return;
  }
  const type = CONTENT_TYPES[path.extname(file)] || "application/octet-stream";
  // Hashed build assets can be cached; index.html must always be fresh.
  const cache =
    file === path.join(DASHBOARD, "index.html") ? "no-store" : "max-age=86400";
  res.writeHead(200, { "Content-Type": type, "Cache-Control": cache });
  fs.createReadStream(file).pipe(res);
}

/** HTTP (dashboard) + WebSocket (/ws) on 127.0.0.1 only. */
export function createServer(bus: EventBus): Server {
  const server = http.createServer((req, res) => {
    if (req.url === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(bus.snapshot()));
      return;
    }
    serveDashboard(req, res);
  });

  const wss = new WebSocketServer({
    server,
    path: "/ws",
    // Block cross-site pages from reading local debug data.
    verifyClient: ({
      origin,
      req,
    }: {
      origin: string;
      req: http.IncomingMessage;
    }) => !origin || origin === `http://${req.headers.host}`,
  });
  // ws re-emits HTTP server errors here; without a listener they crash the process.
  let onListenError: ((e: NodeJS.ErrnoException) => void) | null = null;
  wss.on("error", (e: NodeJS.ErrnoException) => {
    if (onListenError) onListenError(e);
    else throw e;
  });

  const broadcast = (obj: unknown): void => {
    const s = JSON.stringify(obj);
    for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(s);
  };

  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "hello", ...bus.snapshot() }));
    // Dashboards ask the server to clear their tab so a reconnect does not replay old events.
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === "clear")
          bus.clear(typeof msg.scope === "string" ? msg.scope : undefined);
      } catch {
        /* ignore malformed */
      }
    });
  });
  bus.on("event", (event) => broadcast({ type: "event", event }));
  bus.on("clear", (scope?: string) => broadcast({ type: "clear", scope }));
  bus.on("status", (status) => broadcast({ type: "status", status }));
  bus.on("info", (info) => broadcast({ type: "info", info }));

  return {
    listen(port: number): Promise<number> {
      return new Promise((resolve, reject) => {
        const attempt = (p: number, left: number): void => {
          const onListening = (): void => {
            onListenError = null;
            resolve(p);
          };
          onListenError = (e) => {
            server.removeListener("listening", onListening);
            onListenError = null;
            if (e.code === "EADDRINUSE" && left > 0) attempt(p + 1, left - 1);
            else reject(e);
          };
          server.once("listening", onListening);
          server.listen(p, "127.0.0.1");
        };
        attempt(port, 10);
      });
    },
    close(): void {
      wss.close();
      server.close();
    },
  };
}
