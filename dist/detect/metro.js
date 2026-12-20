"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectMetro = detectMetro;
const DEFAULT_PORTS = [8081, 8082, 8083, 8088, 19000, 19001];
async function probe(port) {
    try {
        const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(800) });
        const text = await res.text();
        return text.includes('packager-status:running');
    }
    catch {
        return false;
    }
}
/** Returns { running, port }. Tries the explicit/env port first, then common ports. */
async function detectMetro(explicitPort, lastPort) {
    const envPort = process.env.RCT_METRO_PORT ? Number(process.env.RCT_METRO_PORT) : null;
    const candidates = [explicitPort, lastPort, envPort, ...DEFAULT_PORTS].filter((p) => Boolean(p));
    const seen = new Set();
    for (const p of candidates) {
        if (seen.has(p))
            continue;
        seen.add(p);
        if (await probe(p))
            return { running: true, port: p };
        if (explicitPort)
            break; // explicit port: do not guess elsewhere
    }
    return { running: false, port: explicitPort || envPort || 8081 };
}
