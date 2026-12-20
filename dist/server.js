"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createServer = createServer;
const http_1 = __importDefault(require("http"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const ws_1 = require("ws");
// Built dashboard (Vite output, copied next to the compiled server).
const DASHBOARD = path_1.default.join(__dirname, "dashboard");
const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".map": "application/json; charset=utf-8",
};
/** Serves a file from the dashboard folder; anything outside it (or missing) is a 404. */
function serveDashboard(req, res) {
    let urlPath;
    try {
        urlPath = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
    }
    catch {
        res.writeHead(400).end("Bad request");
        return;
    }
    const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
    const file = path_1.default.resolve(DASHBOARD, rel);
    if (!file.startsWith(DASHBOARD + path_1.default.sep) ||
        !fs_1.default.existsSync(file) ||
        !fs_1.default.statSync(file).isFile()) {
        res.writeHead(404).end("Not found");
        return;
    }
    const type = CONTENT_TYPES[path_1.default.extname(file)] || "application/octet-stream";
    // Hashed build assets can be cached; index.html must always be fresh.
    const cache = file === path_1.default.join(DASHBOARD, "index.html") ? "no-store" : "max-age=86400";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": cache });
    fs_1.default.createReadStream(file).pipe(res);
}
/** HTTP (dashboard) + WebSocket (/ws) on 127.0.0.1 only. */
function createServer(bus) {
    const server = http_1.default.createServer((req, res) => {
        if (req.url === "/api/state") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(bus.snapshot()));
            return;
        }
        serveDashboard(req, res);
    });
    const wss = new ws_1.WebSocketServer({
        server,
        path: "/ws",
        // Block cross-site pages from reading local debug data.
        verifyClient: ({ origin, req, }) => !origin || origin === `http://${req.headers.host}`,
    });
    // ws re-emits HTTP server errors here; without a listener they crash the process.
    let onListenError = null;
    wss.on("error", (e) => {
        if (onListenError)
            onListenError(e);
        else
            throw e;
    });
    const broadcast = (obj) => {
        const s = JSON.stringify(obj);
        for (const c of wss.clients)
            if (c.readyState === ws_1.WebSocket.OPEN)
                c.send(s);
    };
    wss.on("connection", (ws) => {
        ws.send(JSON.stringify({ type: "hello", ...bus.snapshot() }));
        // Dashboards ask the server to clear their tab so a reconnect does not replay old events.
        ws.on("message", (raw) => {
            try {
                const msg = JSON.parse(String(raw));
                if (msg.type === "clear")
                    bus.clear(typeof msg.scope === "string" ? msg.scope : undefined);
            }
            catch {
                /* ignore malformed */
            }
        });
    });
    bus.on("event", (event) => broadcast({ type: "event", event }));
    bus.on("clear", (scope) => broadcast({ type: "clear", scope }));
    bus.on("status", (status) => broadcast({ type: "status", status }));
    bus.on("info", (info) => broadcast({ type: "info", info }));
    return {
        listen(port) {
            return new Promise((resolve, reject) => {
                const attempt = (p, left) => {
                    const onListening = () => {
                        onListenError = null;
                        resolve(p);
                    };
                    onListenError = (e) => {
                        server.removeListener("listening", onListening);
                        onListenError = null;
                        if (e.code === "EADDRINUSE" && left > 0)
                            attempt(p + 1, left - 1);
                        else
                            reject(e);
                    };
                    server.once("listening", onListening);
                    server.listen(p, "127.0.0.1");
                };
                attempt(port, 10);
            });
        },
        close() {
            wss.close();
            server.close();
        },
    };
}
