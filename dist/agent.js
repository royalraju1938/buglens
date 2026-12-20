"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.startAgent = startAgent;
const event_bus_1 = require("./event-bus");
const server_1 = require("./server");
const metro_1 = require("./detect/metro");
const devices_1 = require("./detect/devices");
const logcat_1 = require("./collectors/logcat");
const ios_1 = require("./collectors/ios");
const hermes_1 = require("./collectors/hermes");
const util_1 = require("./util");
const rn_version_1 = require("./rn-version");
async function startAgent({ project, opts, }) {
    const bus = new event_bus_1.EventBus();
    const state = {
        project,
        metro: { running: false, port: opts.metroPort || 8081 },
        devices: {
            android: { available: false, devices: [] },
            ios: { available: false, devices: [] },
        },
    };
    let stopped = false;
    const androidPkg = () => opts.package || (project.android && project.android.applicationId) || null;
    const iosName = () => opts.iosProcess || (project.ios && project.ios.appName) || null;
    const android = (0, logcat_1.createAndroidCollector)({ bus, getPackage: androidPkg });
    const ios = (0, ios_1.createIOSCollector)({ bus, getAppName: iosName });
    const hermes = (0, hermes_1.createHermesCollector)({
        bus,
        getMetro: () => state.metro,
        getPolicy: () => ({
            mode: opts.jsAttach || "always",
            version: project.reactNativeVersion,
            multiDebugger: (0, rn_version_1.supportsMultipleDebuggers)(project.reactNativeVersion),
        }),
    });
    const server = (0, server_1.createServer)(bus);
    const port = await server.listen(opts.dashboardPort);
    // Re-detect Metro and devices periodically; push changes to dashboards.
    (async () => {
        let last = "";
        while (!stopped) {
            state.metro = await (0, metro_1.detectMetro)(opts.metroPort, state.metro.port);
            state.devices = await (0, devices_1.detectDevices)();
            android.onDevices(state.devices.android.devices || []);
            ios.onDevices(state.devices.ios);
            const snap = JSON.stringify(state);
            if (snap !== last) {
                last = snap;
                bus.setInfo(JSON.parse(snap));
            }
            await (0, util_1.sleep)(3000);
        }
    })();
    return {
        bus,
        state,
        port,
        stop() {
            stopped = true;
            hermes.stop();
            android.stop();
            ios.stop();
            server.close();
        },
    };
}
