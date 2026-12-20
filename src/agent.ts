import { EventBus } from "./event-bus";
import { createServer } from "./server";
import { detectMetro, MetroState } from "./detect/metro";
import { detectDevices, DevicesState } from "./detect/devices";
import { detectProject, ProjectInfo } from "./detect/project";
import { createAndroidCollector } from "./collectors/logcat";
import { createIOSCollector } from "./collectors/ios";
import { createHermesCollector } from "./collectors/hermes";
import { sleep } from "./util";
import { supportsMultipleDebuggers } from "./rn-version";

export interface AgentOptions {
  dashboardPort: number;
  metroPort?: number;
  package?: string;
  iosProcess?: string;
  jsAttach?: string;
  open: boolean;
  help?: boolean;
  force?: boolean;
}

export interface AgentState {
  project: ProjectInfo;
  metro: MetroState;
  devices: DevicesState;
}

export interface Agent {
  bus: EventBus;
  state: AgentState;
  port: number;
  stop(): void;
}

export async function startAgent({
  project,
  opts,
}: {
  project: ProjectInfo;
  opts: AgentOptions;
}): Promise<Agent> {
  const bus = new EventBus();
  const state: AgentState = {
    project,
    metro: { running: false, port: opts.metroPort || 8081 },
    devices: {
      android: { available: false, devices: [] },
      ios: { available: false, devices: [] },
    },
  };
  let stopped = false;

  const androidPkg = () =>
    opts.package || (project.android && project.android.applicationId) || null;
  const iosName = () =>
    opts.iosProcess || (project.ios && project.ios.appName) || null;

  const android = createAndroidCollector({ bus, getPackage: androidPkg });
  const ios = createIOSCollector({ bus, getAppName: iosName });
  const hermes = createHermesCollector({
    bus,
    getMetro: () => state.metro,
    getPolicy: () => ({
      mode: opts.jsAttach || "always",
      version: project.reactNativeVersion,
      multiDebugger: supportsMultipleDebuggers(project.reactNativeVersion),
    }),
  });

  const server = createServer(bus);
  const port = await server.listen(opts.dashboardPort);

  // Re-detect Metro and devices periodically; push changes to dashboards.
  (async () => {
    let last = "";
    while (!stopped) {
      state.metro = await detectMetro(opts.metroPort, state.metro.port);
      state.devices = await detectDevices();
      android.onDevices(state.devices.android.devices || []);
      ios.onDevices(state.devices.ios);
      const snap = JSON.stringify(state);
      if (snap !== last) {
        last = snap;
        bus.setInfo(JSON.parse(snap));
      }
      await sleep(3000);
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
