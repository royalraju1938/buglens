"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.main = main;
const child_process_1 = require("child_process");
const os_1 = __importDefault(require("os"));
const project_1 = require("./detect/project");
const agent_1 = require("./agent");
const HELP = `BugLens — zero-integration debugging for React Native

Usage: npx buglens [options]

  --dashboard-port <n>  Dashboard port (default 4310)
  --metro-port <n>      Metro port (default: auto-detect, 8081 first)
  --package <id>        Android applicationId, if auto-detection is wrong
  --ios-process <name>  iOS app process name, if auto-detection is wrong
  --js-attach <mode>    always (default) | auto | never. always attaches to the JS runtime even where it
                        may disconnect React Native DevTools/Chrome; auto attaches only where it can run beside them
  --no-open             Do not open the browser
  --force               Run even if this does not look like a React Native project
  -h, --help            Show this help
`;
function parseArgs(argv) {
    const o = { dashboardPort: 4310, open: true };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => argv[++i];
        if (a === '-h' || a === '--help')
            o.help = true;
        else if (a === '--dashboard-port')
            o.dashboardPort = Number(next());
        else if (a === '--metro-port')
            o.metroPort = Number(next());
        else if (a === '--package')
            o.package = next();
        else if (a === '--ios-process')
            o.iosProcess = next();
        else if (a === '--js-attach')
            o.jsAttach = next();
        else if (a === '--no-open')
            o.open = false;
        else if (a === '--force')
            o.force = true;
        else {
            console.error(`Unknown option: ${a}\n`);
            o.help = true;
        }
    }
    return o;
}
function openBrowser(url) {
    const p = os_1.default.platform();
    const [cmd, args] = p === 'darwin' ? ['open', [url]] : p === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
    try {
        (0, child_process_1.spawn)(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => { }).unref();
    }
    catch {
        /* ignore */
    }
}
async function main(argv) {
    const opts = parseArgs(argv);
    if (opts.jsAttach && !['auto', 'always', 'never'].includes(opts.jsAttach)) {
        console.error('--js-attach must be auto, always or never\n');
        opts.help = true;
    }
    if (opts.help) {
        console.log(HELP);
        return;
    }
    const project = (0, project_1.detectProject)(process.cwd());
    if (!project.isReactNative && !opts.force) {
        console.error('BugLens: this directory is not a React Native project (no "react-native" dependency found).');
        console.error('Run it from your app root, or pass --force to collect events anyway.');
        process.exit(1);
    }
    if (project.isReactNative) {
        console.log(`Project  ${project.name}  (react-native ${project.reactNativeVersion}${project.expo ? ', Expo' : ''})`);
        console.log(`Android  ${project.android?.present ? project.android.applicationId || 'package not found (use --package)' : 'no android/ folder'}`);
        console.log(`iOS      ${project.ios?.present ? project.ios.appName || 'project not found' : 'no ios/ folder'}`);
    }
    const agent = await (0, agent_1.startAgent)({ project, opts });
    const url = `http://127.0.0.1:${agent.port}`;
    console.log(`\nDashboard  ${url}\nPress Ctrl+C to stop.`);
    if (opts.open)
        openBrowser(url);
    const shutdown = () => {
        agent.stop();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
