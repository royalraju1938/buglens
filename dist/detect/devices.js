"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectDevices = detectDevices;
const os_1 = __importDefault(require("os"));
const util_1 = require("../util");
async function detectAndroid() {
    const r = await (0, util_1.run)('adb', ['devices', '-l']);
    if (!r.ok)
        return { available: false, devices: [], reason: 'adb not found in PATH (install Android platform-tools)' };
    const devices = r.stdout.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [serial, state, ...rest] = l.split(/\s+/);
        const model = (rest.find((x) => x.startsWith('model:')) || '').slice(6);
        return { platform: 'android', serial, state, model, emulator: serial.startsWith('emulator-') };
    });
    return { available: true, devices };
}
async function detectIOS() {
    if (os_1.default.platform() !== 'darwin')
        return { available: false, devices: [], reason: 'iOS tooling requires macOS' };
    // Running xcrun while Xcode first-launch setup is pending makes macOS install Apple
    // software and ask for an admin password. Check read-only first and never trigger it.
    const fl = await (0, util_1.run)('xcodebuild', ['-checkFirstLaunchStatus']);
    if (fl.error && fl.error.code === 69) {
        return { available: false, devices: [], reason: 'Xcode first-launch setup is pending; run `sudo xcodebuild -runFirstLaunch` once in Terminal' };
    }
    const r = await (0, util_1.run)('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']);
    if (!r.ok)
        return { available: false, devices: [], reason: 'xcrun/simctl not available (install Xcode command line tools)' };
    const devices = [];
    try {
        const j = JSON.parse(r.stdout);
        for (const [runtime, list] of Object.entries(j.devices || {})) {
            for (const d of list) {
                if (d.state === 'Booted')
                    devices.push({ platform: 'ios', udid: d.udid, name: d.name, runtime: runtime.split('.').pop() || '' });
            }
        }
    }
    catch { /* ignore */ }
    return { available: true, devices };
}
async function detectDevices() {
    const [android, ios] = await Promise.all([detectAndroid(), detectIOS()]);
    return { android, ios };
}
