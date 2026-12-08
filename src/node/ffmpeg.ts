import { spawn } from 'child_process';
import path from 'path';
import { l10n } from '../core/l10n';

export const runProcess = (
  command: string,
  args: string[],
  timeout?: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { timeout });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data: Buffer) => (stdout += data.toString()));
    child.stderr.on('data', (data: Buffer) => (stderr += data.toString()));
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, stdout, stderr }));
  });

const INPUT = ['-protocol_whitelist', 'file,pipe'];

export const probe = async (
  ffmpeg: string,
  file: string,
): Promise<{ width: number; height: number; fps: number }> => {
  const { stderr } = await runProcess(ffmpeg, ['-hide_banner', ...INPUT, '-i', file]);
  const stream = /Stream #[^\n]*Video:[^\n]*/.exec(stderr)?.[0] ?? '';
  const size = /\b(\d{2,5})x(\d{2,5})\b/.exec(stream);
  const fps = /([\d.]+) (?:fps|tbr)/.exec(stream);

  if (!size) {
    throw new Error(l10n.t('FFmpeg found no video stream in {0}', path.basename(file)));
  }
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    fps: fps ? Number(fps[1]) : 30,
  };
};

export const createFfmpegFrameSource = (
  ffmpeg: string,
  file: string,
  width: number,
  height: number,
  fps: number,
): { next: () => Promise<Uint8Array | undefined>; stop: () => void } => {
  const frameSize = width * height * 4;
  const child = spawn(ffmpeg, [
    '-v',
    'error',
    ...INPUT,
    '-i',
    file,
    '-vf',
    `scale=${width}:${height}:flags=bicubic,fps=${fps}`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    'pipe:1',
  ]);
  const chunks: Buffer[] = [];
  let buffered = 0;
  let ended = false;
  let hasFailed = false;
  let isStopped = false;
  let failure = '';
  let waiting: (() => void) | undefined;

  child.stderr.on('data', (data: Buffer) => (failure += data.toString()));
  child.stdout.on('data', (data: Buffer) => {
    chunks.push(data);
    buffered += data.length;
    if (buffered >= frameSize * 2) {
      child.stdout.pause();
    }
    waiting?.();
  });
  child.once('close', (code) => {
    hasFailed ||= code !== 0;
    ended = true;
    waiting?.();
  });
  child.once('error', (error) => {
    failure = error.message;
    hasFailed = true;
    ended = true;
    waiting?.();
  });

  return {
    next: async () => {
      while (buffered < frameSize && !ended) {
        child.stdout.resume();
        await new Promise<void>((resolve) => (waiting = resolve));
        waiting = undefined;
      }
      if (buffered < frameSize) {
        if (hasFailed && !isStopped) {
          throw new Error(l10n.t('FFmpeg: {0}', failure.trim().split('\n').pop() || l10n.t('stopped before the end of the video')));
        }
        return undefined;
      }

      const all = Buffer.concat(chunks);
      const frame = new Uint8Array(all.subarray(0, frameSize));

      chunks.length = 0;
      chunks.push(all.subarray(frameSize));
      buffered = all.length - frameSize;
      child.stdout.resume();
      return frame;
    },
    stop: () => {
      isStopped = true;
      child.kill();
    },
  };
};
