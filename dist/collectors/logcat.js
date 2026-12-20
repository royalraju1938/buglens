"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAndroidCollector = createAndroidCollector;
const util_1 = require("../util");
/**
 * Android collector. Per ready device: resolve the app PID, stream
 * `adb logcat --pid=<pid>` (main + crash buffers), and re-resolve when the app
 * restarts. Without a known package, falls back to a narrow tag filter instead
 * of dumping the whole device log.
 */
function createAndroidCollector({ bus, getPackage }) {
    const handles = new Map(); // serial -> handle
    async function getPid(serial, pkg) {
        let r = await (0, util_1.run)('adb', ['-s', serial, 'shell', 'pidof', '-s', pkg]);
        const pid = r.stdout.trim().split(/\s+/)[0];
        if (r.ok && /^\d+$/.test(pid))
            return pid;
        // Older Android images lack pidof.
        r = await (0, util_1.run)('adb', ['-s', serial, 'shell', 'ps', '-A']);
        if (r.ok) {
            for (const line of r.stdout.split('\n')) {
                const cols = line.trim().split(/\s+/);
                if (cols[cols.length - 1] === pkg && /^\d+$/.test(cols[1]))
                    return cols[1];
            }
        }
        return null;
    }
    function startDevice(serial) {
        const sid = `android:${serial}`;
        let stopped = false;
        let child = null;
        const stream = (args) => new Promise((resolve) => {
            child = (0, util_1.spawn)('adb', ['-s', serial, 'logcat', '-v', 'threadtime', ...args], {
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            (0, util_1.onLines)(child.stdout, (line) => bus.push('android', { device: serial, line }));
            child.on('error', (e) => {
                bus.setStatus(sid, 'error', e.message);
                resolve();
            });
            child.on('close', () => resolve());
        });
        (async () => {
            while (!stopped) {
                const pkg = getPackage();
                if (!pkg) {
                    bus.setStatus(sid, 'connected', 'package unknown (use --package); showing React Native tags + AndroidRuntime only');
                    await stream(['-T', '200', 'AndroidRuntime:V', 'ReactNative:V', 'ReactNativeJS:V', '*:S']);
                }
                else {
                    const pid = await getPid(serial, pkg);
                    if (!pid) {
                        bus.setStatus(sid, 'waiting', `waiting for ${pkg} to start`);
                        await (0, util_1.sleep)(2000);
                        continue;
                    }
                    bus.setStatus(sid, 'connected', `${pkg} (pid ${pid})`);
                    await stream(['-b', 'main,crash', '-T', '200', `--pid=${pid}`]);
                    if (!stopped)
                        bus.setStatus(sid, 'waiting', `${pkg} exited; waiting for restart`);
                }
                if (!stopped)
                    await (0, util_1.sleep)(1000);
            }
        })();
        return {
            stop() {
                stopped = true;
                if (child)
                    child.kill();
                bus.removeStatus(sid);
            },
        };
    }
    return {
        onDevices(list) {
            const ready = new Set(list.filter((d) => d.state === 'device').map((d) => d.serial));
            for (const s of ready)
                if (!handles.has(s))
                    handles.set(s, startDevice(s));
            for (const [s, h] of handles) {
                if (!ready.has(s)) {
                    h.stop();
                    handles.delete(s);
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
