const DEFAULT_PORTS = [8081, 8082, 8083, 8088, 19000, 19001];

export interface MetroState {
  running: boolean;
  port: number;
}

async function probe(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(800) });
    const text = await res.text();
    return text.includes('packager-status:running');
  } catch { return false; }
}

/** Returns { running, port }. Tries the explicit/env port first, then common ports. */
export async function detectMetro(explicitPort: number | undefined, lastPort?: number): Promise<MetroState> {
  const envPort = process.env.RCT_METRO_PORT ? Number(process.env.RCT_METRO_PORT) : null;
  const candidates = [explicitPort, lastPort, envPort, ...DEFAULT_PORTS].filter((p): p is number => Boolean(p));
  const seen = new Set<number>();
  for (const p of candidates) {
    if (seen.has(p)) continue;
    seen.add(p);
    if (await probe(p)) return { running: true, port: p };
    if (explicitPort) break; // explicit port: do not guess elsewhere
  }
  return { running: false, port: explicitPort || envPort || 8081 };
}
