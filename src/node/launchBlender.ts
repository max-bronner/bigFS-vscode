import { spawn } from 'child_process';

export interface BlenderBridgeRequest {
  work: string;
  glb: string;
  sidecar: string;
  mod?: string;
  gamePath?: string;
}

export interface BlenderProgram {
  command: string;
  args?: string[];
  env?: Readonly<Record<string, string>>;
}

export interface RunningBlender {
  exited: Promise<number | null>;
  readOutput(): string;
  kill(): void;
}

const MAX_OUTPUT = 16 * 1024;

export const listBlenderArguments = (script: string, request: BlenderBridgeRequest): string[] => [
  '--python',
  script,
  '--',
  '--work',
  request.work,
  '--glb',
  request.glb,
  '--sidecar',
  request.sidecar,
  ...(request.mod ? ['--mod', request.mod] : []),
  ...(request.gamePath ? ['--game-path', request.gamePath] : []),
];

export const launchBlender = (
  program: BlenderProgram,
  script: string,
  request: BlenderBridgeRequest,
): RunningBlender => {
  const child = spawn(program.command, [...(program.args ?? []), ...listBlenderArguments(script, request)], {
    cwd: request.work,
    env: { ...process.env, ...program.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  let output = '';
  const keep = (data: Buffer) => {
    output = (output + data.toString()).slice(-MAX_OUTPUT);
  };

  child.stdout.on('data', keep);
  child.stderr.on('data', keep);

  return {
    exited: new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    }),
    readOutput: () => output,
    kill: () => child.kill(),
  };
};
