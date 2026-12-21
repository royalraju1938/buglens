# BugLens

**Zero-integration, local-first debugging for React Native.**
Run one command in your app folder and get a live dashboard with native logs, JavaScript logs, and network requests. No SDK, no code changes, no cloud.

![BugLens dashboard](docs/screenshots/dashboard.png)

## Features

- **Android and iOS tabs**: live native logs from `adb logcat` and the iOS Simulator log stream, with Log/Info, Error, Warning, Crash, and Other filters.
- **JavaScript tab**: `console.*` output, warnings, errors, and uncaught exceptions from Hermes, with Console, Warnings, Errors, and Crash filters.
- **Network tab**: every request with method, status, duration, and size. Filter by All, GET, POST, Other, or Failed. Open a request to see its **Request**, **Response**, and **Headers** sections, then copy the cURL command or the section you are viewing.
- **Per-tab Clear and Pause**: Clear removes only the active tab's data. Pause holds that tab's new events until you resume, while the other tabs keep updating.
- **Copy anywhere**: every log row can be expanded and copied.

![Network tab with request details](docs/screenshots/network.png)

## Requirements

| Platform | You need |
| --- | --- |
| All | Node.js 18 or newer, React Native with Hermes, Metro running |
| Android | `adb` on your `PATH` (Android SDK platform-tools) and a running emulator or device |
| iOS | macOS with Xcode command-line tools and a booted iOS Simulator |

Physical iOS devices are not supported yet.

## Install

BugLens is a developer tool. You don't add it to your app's code, and you don't need it in your app's dependencies. Run every command below from your React Native app folder (the folder with `package.json`). Use whichever package manager your project already uses.

**Option 1: Run without installing**

| Package manager | Command |
| --- | --- |
| npm | `npx react-native-buglens` |
| Yarn 2+ | `yarn dlx react-native-buglens` |
| Yarn 1 (classic) | `npx react-native-buglens` |

**Option 2: Add it as a dev dependency (recommended for teams)**

This keeps everyone on the same version.

| Package manager | Install | Run |
| --- | --- | --- |
| npm | `npm install --save-dev react-native-buglens` | `npx buglens` |
| Yarn | `yarn add -D react-native-buglens` | `yarn buglens` |

**Option 3: Install from GitHub, before it is published to npm**

The repository is [royalraju1938/buglens](https://github.com/royalraju1938/buglens).

| Package manager | Install | Run |
| --- | --- | --- |
| npm | `npm install --save-dev github:royalraju1938/buglens` | `npx buglens` |

Yarn (Berry, v2+) does not build packages installed from GitHub, so use the npm package for Yarn, or the npm install above. Yarn users should wait for the npm release in Option 2.


## First run

1. Open a terminal in your React Native app root (the folder with `package.json`).
2. Start BugLens and leave it running. Use the command for your package manager from [Install](#install):

   | Package manager | Command |
   | --- | --- |
   | npm | `npx buglens` (after a dev install) or `npx react-native-buglens` |
   | Yarn | `yarn buglens` (after a dev install) or `yarn dlx react-native-buglens` |

   It prints the dashboard address (for example `http://127.0.0.1:4310`) and opens it in your browser.
3. In a second terminal, start Metro and your app as you normally do:

   | Step | npm | Yarn |
   | --- | --- | --- |
   | Start Metro | `npx react-native start` | `yarn react-native start` |
   | Run on Android | `npx react-native run-android` | `yarn react-native run-android` |
   | Run on iOS | `npx react-native run-ios` | `yarn react-native run-ios` |

4. Open the tab for the platform you are testing. Logs and requests appear as the app runs.
5. Press `Ctrl+C` in the BugLens terminal to stop it. Your app and Metro are not affected.

Expo projects work the same way, as long as Metro is running and the app is a native build with Hermes. Start it with `npx expo start` (or `yarn expo start`), and `expo run:android` / `run:ios` for native builds.

### Troubleshooting

BugLens shows each source's state in the dashboard header and tab. These are the messages you are most likely to see:

| Message or symptom | What to do |
| --- | --- |
| `this directory is not a React Native project` | Run `npx buglens` (or `yarn buglens`) from your app root, or add `--force` to collect events anyway. |
| `Metro not running` (JavaScript tab) | Start Metro with `npx react-native start` (or `yarn react-native start`). |
| `Metro is running; no debuggable app connected yet` | Launch the app on the device or simulator. Reload it if it was already open. |
| `could not query Metro inspector` | Check that the Metro port is correct. Use `--metro-port <n>` if Metro is not on 8081. |
| `disabled (--js-attach never)` | You passed `--js-attach never`. Remove it to get JavaScript and network events. |
| `waiting for <package> to start` (Android) | Launch the app. BugLens follows it across restarts. |
| `package unknown (use --package)` (Android) | Pass `--package <applicationId>` so BugLens can filter your app's logs. |
| `adb` errors, or no Android logs | Install the Android SDK platform-tools, add `adb` to your `PATH`, and start an emulator or connect a device. |
| iOS tab shows `unavailable` (or the reason it gives) | Use macOS with Xcode command-line tools and a booted iOS Simulator. Physical devices are not supported. |
| `process unknown; React Native subsystem only` (iOS) | Pass `--ios-process <name>` with your app's process name. |
| Dashboard says the agent disconnected | Make sure `npx buglens` (or `yarn buglens`) is still running in its terminal. The page retries automatically. |
| JavaScript or network events stop after a reload | Wait a few seconds. BugLens reattaches when the app reconnects. If it does not, reload the app again. |
| Port 4310 is busy | BugLens picks the next free port and prints it. Use `--dashboard-port <n>` to choose one. |

### Typical debugging session

- **Crash on launch:** open the **Android** or **iOS** tab and filter by **Crash**. Then check the **JavaScript** tab's **Crash** filter for uncaught exceptions.
- **API call fails:** open the **Network** tab and filter by **Failed**. Expand the request and copy the cURL command to replay it outside the app.
- **Noisy logs hide what you need:** click **Clear** on that tab, or **Pause** it while you read, then **Resume**.

### Command-line options

| Option | What it does |
| --- | --- |
| `--dashboard-port <n>` | Dashboard port (default 4310) |
| `--metro-port <n>` | Metro port (default: auto-detect, 8081 first) |
| `--package <id>` | Android `applicationId`, if auto-detection is wrong |
| `--ios-process <name>` | iOS app process name, if auto-detection is wrong |
| `--js-attach <mode>` | `auto`, `always` (default), or `never`. See [Running beside React Native DevTools](#running-beside-react-native-devtools) |
| `--no-open` | Do not open the browser automatically |
| `--force` | Collect events even if the folder does not look like a React Native project |
| `-h`, `--help` | Show help |

## User guide

### Choosing a tab

Each tab has its own event count and its own filters. Switching tabs does not change the data in the others.

| Tab | Shows | Filters |
| --- | --- | --- |
| Android | Logcat lines for your app's process | All, Log/Info, Error, Warning, Crash, Other |
| iOS | Simulator log lines and crash reports for your app | All, Log/Info, Error, Warning, Crash, Other |
| JavaScript | Console output, warnings, errors, exceptions | All, Console, Warnings, Errors, Crash |
| Network | HTTP requests made by your JS code | All, GET, POST, Other, Failed |

**Crash** catches `FATAL EXCEPTION`, fatal signals, and iOS crash reports. **Other** holds debug and unrecognised lines, so nothing is hidden.

### Inspecting a network request

1. Open the **Network** tab and make a request in your app.
2. Click the row to expand it.
3. Use the **Request**, **Response**, and **Headers** sub-tabs.
4. Click **Copy cURL** to copy the request as a shell command, or the section button (for example **Copy Response**) to copy just that part.

Response bodies are captured after the response finishes. Bodies over 1 MB are skipped.

### Copying log details

Click a row in the Android, iOS, or JavaScript tab to expand it, then click **Copy**. You get the same detail you see under the row.

### Clear and Pause

- **Clear Android** (or iOS, JavaScript, Network) removes only that tab's data.
- **Pause** stops the active tab from updating. New events are held and appear, in order, when you click **Resume**. The footer shows how many are waiting.

### Connection status

The header shows whether the dashboard is connected to the local BugLens process. If it says the agent disconnected, check that `npx buglens` (or `yarn buglens`) is still running in the terminal.

## Running beside React Native DevTools

BugLens attaches to Hermes as an extra, read-only debugging session. It does not run code in your app and does not use the Debugger domain.

Whether two debuggers can share one app depends on the React Native version:

- **Newer versions** support several debuggers at once, so BugLens and React Native DevTools run together.
- **Older versions** allow only one debugger. With `--js-attach always` (the default), BugLens attaches and may close DevTools. With `--js-attach auto`, BugLens does not attach and the dashboard says why. If BugLens is displaced, reload the app to reattach.
- Android and iOS native logs are unaffected and always run alongside other tools.

React Native prints `You are using an unsupported debugging client` when a non-DevTools debugger attaches. BugLens hides that notice from the JavaScript tab.

## How it works

| Source | How BugLens reads it |
| --- | --- |
| JavaScript and network | Chrome DevTools Protocol to Hermes, through Metro's inspector proxy (`/json/list`) |
| Network on React Native below 0.83 | A pass-through hook on `fetch` and `XMLHttpRequest`, injected through the same connection. Image and native network traffic are not captured. |
| Android | `adb logcat --pid=<app pid>`, following the app across restarts |
| iOS | `xcrun simctl spawn <udid> log stream` for your app's process, plus a watcher for crash reports |

The dashboard listens on `127.0.0.1` only and rejects cross-origin WebSocket connections. Nothing leaves your machine.

## Known limits

- The Android cURL command uses `10.0.2.2`, which only works from the Android emulator. On a physical device, replace it with your computer's LAN address.
- Physical iOS devices are not supported.
- Image and native (non-JS) network traffic is not shown in the Network tab.

## FAQ

**`npx buglens` ran a different package, or said "could not determine executable to run".**
The unscoped name `buglens` belongs to another npm package. Use `npx react-native-buglens` (or `yarn dlx react-native-buglens`) to run this one without installing. After a dev install, `npx buglens` works because it uses the local `buglens` command.

**`yarn add -D github:royalraju1938/buglens` fails with "didn't match the required format (package-name@range)".**
Yarn 2+ needs a package name with GitHub installs. Use the npm install instead: `npm install --save-dev github:royalraju1938/buglens`. Yarn users should install the npm release: `yarn add -D react-native-buglens`.

**After `yarn add` from GitHub, `yarn buglens` says `Cannot find module '../dist/cli'`.**
Yarn does not run the build step for GitHub packages, so `dist/` is missing. Install with npm (which builds it), or install `react-native-buglens` from npm.

**`npm publish` says the new package "is being processed" and `npm view` shows `0.0.0-stage`.**
That is normal for the first publish of a package. Wait a few minutes, then run `npm view react-native-buglens version` again.

**`npm publish` returns `403 Two-factor authentication ... is required`.**
Your npm account requires 2FA for publishing. Run `npm publish --access public --otp=<code>` with the 6-digit code from your authenticator app, or create a granular access token with bypass 2FA enabled and set it with `npm config set //registry.npmjs.org/:_authToken <token>`. Never commit tokens.

**npm prints "auto-corrected some errors in your package.json" when publishing.**
npm changes `bin` from a plain string into an object named after the package, which would rename the command to `react-native-buglens`. Keep `bin` as an object with `"buglens": "bin/buglens.js"`, as in this repo.

**The dashboard opens but shows no JS or network logs.**
Metro must be running (`npx react-native start`), and the app must be connected to it. Reload the app once after starting BugLens. If the app logs "unsupported debugging client" or a similar notice, it is harmless and BugLens filters it out.

**Logs stop after the app restarts.**
BugLens reconnects to Metro automatically. Give it a few seconds. If nothing returns, restart `npx buglens` and reload the app.

## Contributing

Issues and pull requests are welcome.

## Develop

```sh
# npm
npm install
npm run build          # compile the server (TypeScript) and the dashboard (Vite)

# Yarn
yarn install
yarn build

node bin/buglens.js --no-open --force
```

The server source is in `src/` and the dashboard source is in `dashboard/src/`. Built output goes to `dist/`.

## License

MIT. See [LICENSE](LICENSE).
