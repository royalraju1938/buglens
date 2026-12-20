"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.supportsMultipleDebuggers = exports.MULTI_DEBUGGER_MIN = void 0;
exports.parseVersion = parseVersion;
exports.atLeast = atLeast;
/** Parse "0.76.1", "^0.76.0", "~0.83" etc. -> [major, minor, patch] or null. */
function parseVersion(v) {
    const m = String(v || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}
function atLeast(v, min) {
    const p = parseVersion(v);
    if (!p)
        return false;
    for (let i = 0; i < 3; i++) {
        if (p[i] !== min[i])
            return p[i] > min[i];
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
exports.MULTI_DEBUGGER_MIN = [0, 85, 0];
const supportsMultipleDebuggers = (v) => atLeast(v, exports.MULTI_DEBUGGER_MIN);
exports.supportsMultipleDebuggers = supportsMultipleDebuggers;
