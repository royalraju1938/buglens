"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createIOSCollector = createIOSCollector;
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const util_1 = require("../util");
/** Max iOS log lines forwarded per device per second; the rest are counted and summarized. */
const MAX_LINES_PER_SEC = 300;
function safeList(dir) {
    try {
        return fs_1.default.readdirSync(dir);
    }
    catch {
        return [];
    }
}
/**
 * iOS Simulator collector (macOS only). Streams `simctl spawn <udid> log stream`
 * filtered by process name, and watches DiagnosticReports for new crash reports.
 * Limitation: physical devices are NOT supported in MOP 1.
 */
function createIOSCollector({ bus, getAppName }) {
    const handles = new Map(); // udid -> handle
    let supportedNote = false;
    function predicate() {
        const name = getAppName();
        return name ? `process == "${name.replace(/"/g, '')}"` : 'subsystem BEGINSWITH "com.facebook.react"';
    }
    function startDevice(dev) {
        const sid = `ios:${dev.name}`;
        const args = ['simctl', 'spawn', dev.udid, 'log', 'stream', '--style', 'compact', '--level', 'debug', '--predicate', predicate()];
        const child = (0, util_1.spawn)('xcrun', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        // Rate cap: simulator log bursts can exceed what the dashboard can render; excess lines are counted.
        let windowStart = Date.now();
        let forwarded = 0;
        let suppressed = 0;
        (0, util_1.onLines)(child.stdout, (line) => {
            if (line.startsWith('Filtering the log data'))
                return;
            const now = Date.now();
            if (now - windowStart >= 1000) {
                if (suppressed > 0) {
                    bus.push('ios', { device: dev.name, udid: dev.udid, line: `… ${suppressed} iOS log lines suppressed (limit ${MAX_LINES_PER_SEC}/s)` });
                }
                windowStart = now;
                forwarded = 0;
                suppressed = 0;
            }
            if (forwarded >= MAX_LINES_PER_SEC) {
                suppressed++;
                return;
            }
            forwarded++;
            bus.push('ios', { device: dev.name, udid: dev.udid, line });
        });
        child.on('error', (e) => bus.setStatus(sid, 'error', e.message));
        child.on('close', (code) => {
            if (!child.killed)
                bus.setStatus(sid, 'disconnected', `log stream exited (${code})`);
        });
        bus.setStatus(sid, 'connected', getAppName() ? `process "${getAppName()}"` : 'process unknown; React Native subsystem only');
        // Crash reports are written on the host, not inside the simulator.
        const dir = path_1.default.join(os_1.default.homedir(), 'Library/Logs/DiagnosticReports');
        const seen = new Set(safeList(dir));
        const timer = setInterval(() => {
            const name = getAppName();
            if (!name)
                return;
            for (const f of safeList(dir)) {
                if (seen.has(f))
                    continue;
                seen.add(f);
                if (!f.startsWith(name) || !/\.(ips|crash)$/.test(f))
                    continue;
                let head = '';
                try {
                    head = fs_1.default.readFileSync(path_1.default.join(dir, f), 'utf8').split('\n').slice(0, 60).join('\n');
                }
                catch {
                    /* ignore */
                }
                bus.push('ios', { device: dev.name, crashReport: path_1.default.join(dir, f), head });
            }
        }, 3000);
        return {
            stop() {
                child.kill();
                clearInterval(timer);
                bus.removeStatus(sid);
            },
        };
    }
    return {
        onDevices(ios) {
            if (os_1.default.platform() !== 'darwin' || !ios.available) {
                if (!supportedNote) {
                    supportedNote = true;
                    bus.setStatus('ios', 'unsupported', ios.reason || 'unavailable');
                }
                return;
            }
            if (supportedNote) {
                supportedNote = false;
                bus.removeStatus('ios');
            }
            const live = new Set(ios.devices.map((d) => d.udid));
            for (const d of ios.devices)
                if (!handles.has(d.udid))
                    handles.set(d.udid, startDevice(d));
            for (const [u, h] of handles) {
                if (!live.has(u)) {
                    h.stop();
                    handles.delete(u);
                }
            }
        },
        stop() {
            for (const h of handles.values())
                h.stop();
            handles.clear();
        },
    };
}
