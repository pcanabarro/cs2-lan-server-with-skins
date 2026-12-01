import { execFile, spawn } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Encode a script for `powershell -EncodedCommand` (avoids every cmd.exe quoting pitfall). */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function runPowerShell(script: string, timeoutMs = 60_000, env?: NodeJS.ProcessEnv): Promise<ExecResult> {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(script)];
  return new Promise((resolve) => {
    execFile('powershell.exe', args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: env ? { ...process.env, ...env } : process.env }, (err, stdout, stderr) => {
      const rawCode = err ? (err as NodeJS.ErrnoException & { code?: unknown }).code : 0;
      resolve({ code: typeof rawCode === 'number' ? rawCode : err ? 1 : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Split a byte stream into lines; steamcmd uses bare \r for progress updates. */
export function createLineSplitter(onLine: (line: string) => void): { push(chunk: string): void; flush(): void } {
  let buffer = '';
  return {
    push(chunk: string) {
      buffer += chunk;
      const parts = buffer.split(/\r\n|\r|\n/);
      buffer = parts.pop() ?? '';
      for (const part of parts) if (part.trim()) onLine(part);
    },
    flush() {
      if (buffer.trim()) onLine(buffer);
      buffer = '';
    },
  };
}

/** Run a process, streaming every output line. Resolves with the exit code. */
export function runStreaming(file: string, args: string[], cwd: string | undefined, onLine: (line: string) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, windowsHide: true });
    const splitter = createLineSplitter(onLine);
    child.stdout.setEncoding('utf8').on('data', (c: string) => splitter.push(c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => splitter.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      splitter.flush();
      resolve(code ?? 1);
    });
  });
}
