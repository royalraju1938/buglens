export type Version = [number, number, number];

/** Parse "0.76.1", "^0.76.0", "~0.83" etc. -> [major, minor, patch] or null. */
export function parseVersion(v: string | null | undefined): Version | null {
  const m = String(v || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

export function atLeast(v: string | null | undefined, min: Version): boolean {
  const p = parseVersion(v);
  if (!p) return false;
  for (let i = 0; i < 3; i++) {
    if (p[i] !== min[i]) return p[i] > min[i];
  }
  return true;
}

/**
 * Multiple simultaneous CDP debuggers per app (so BugLens can run beside React
 * Native DevTools / Chrome) need support in BOTH Metro's inspector proxy and the
 * app's native host. The native side landed in early 2026 and the protocol is
 * documented in @react-native/dev-middleware 0.85. Earlier versions disconnect the
 * existing debugger when a new one attaches.
 * PROVISIONAL threshold: confirm on a real 0.85 app before release.
 */
export const MULTI_DEBUGGER_MIN: Version = [0, 85, 0];
export const supportsMultipleDebuggers = (v: string | null | undefined): boolean => atLeast(v, MULTI_DEBUGGER_MIN);
