import { spawn } from 'child_process';
import type { BlenderProgram } from './launchBlender';

export interface BlenderScriptRun {
  code: number | null;
  isTimedOut: boolean;
  output: string;
}

const MAX_OUTPUT = 16 * 1024;

export const runBlenderScript = (
  program: BlenderProgram,
  script: string,
  scriptArguments: readonly string[],
  options: { file?: string; cwd: string; timeout: number; signal?: AbortSignal },
): Promise<BlenderScriptRun> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      program.command,
      [...(program.args ?? []), '--background', '--factory-startup', ...(options.file ? [options.file] : []), '--python', script, '--', ...scriptArguments],
      { cwd: options.cwd, env: { ...process.env, ...program.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let output = '';
    let isTimedOut = false;
    const keep = (data: Buffer) => {
      output = (output + data.toString()).slice(-MAX_OUTPUT);
    };
    const stop = () => child.kill();
    const timer = setTimeout(() => {
      isTimedOut = true;
      stop();
    }, options.timeout);

    options.signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', stop);
      resolve({ code, isTimedOut, output });
    });
  });
