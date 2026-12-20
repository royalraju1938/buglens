"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.spawn = exports.sleep = void 0;
exports.onLines = onLines;
exports.run = run;
const child_process_1 = require("child_process");
Object.defineProperty(exports, "spawn", { enumerable: true, get: function () { return child_process_1.spawn; } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
exports.sleep = sleep;
/** Split a stream into lines, handling chunks that end mid-line. */
function onLines(stream, cb) {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).replace(/\r$/, '');
            buf = buf.slice(i + 1);
            if (line.length)
                cb(line);
        }
    });
    stream.on('end', () => { if (buf.length)
        cb(buf); });
}
/** Run a command, resolve {ok, stdout, stderr}; never rejects (missing binaries => ok:false). */
function run(cmd, args) {
    return new Promise((resolve) => {
        (0, child_process_1.execFile)(cmd, args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
            resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err });
        });
    });
}
