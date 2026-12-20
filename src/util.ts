import { spawn, execFile, type ExecFileException } from 'child_process';
import type { Readable } from 'stream';

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error: ExecFileException | null;
}

/** Split a stream into lines, handling chunks that end mid-line. */
export function onLines(stream: Readable, cb: (line: string) => void): void {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.length) cb(line);
    }
  });
  stream.on('end', () => { if (buf.length) cb(buf); });
}

/** Run a command, resolve {ok, stdout, stderr}; never rejects (missing binaries => ok:false). */
export function run(cmd: string, args: string[]): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err });
    });
  });
}

export { spawn };
