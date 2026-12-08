import * as vscode from 'vscode';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import type { ConverterValues } from '../../core/converterDialog';
import { CONVERTER_FILE_TYPES } from '../../core/converterFileTypes';
import { describeError } from '../../core/errors';
import { decodeImage } from '../../node/decodeImage';
import { Vp6Movie } from '../../formats/vp6/container';
import { encodeMovie, resizeRgba } from '../../formats/vp6/encodeMovie';
import type { FrameSource } from '../../formats/vp6/encodeMovie';
import { describeAspectRatio } from '../../formats/vp6/movieSizes';
import { collectConverterFiles } from '../../platform/collectConverterFiles';
import { registerCommand } from '../../platform/commands';
import { noteDroppedCopies } from '../../platform/noteDroppedCopies';
import { reopenWith } from '../../platform/reopenWith';
import { resolveOutputUris } from '../../platform/resolveOutputUris';
import { settings } from '../../platform/settings';
import { openConverterDialog } from '../../platform/webview/openConverterDialog';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { createFfmpegFrameSource, probe, runProcess } from '../../node/ffmpeg';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { toUris } from '../../services/archives/commandTarget';
import type { FromVideoPage, ToVideoPage } from '../../webview/video/protocol';
import { readVideoMeta } from './readVideoMeta';
import type { VideoMeta } from './readVideoMeta';
import {
  createVp6Fields,
  getDefaultVp6Values,
  resolveMovieSize,
  reviewVp6Values,
} from './vp6Options';
import type { MovieSourceSize } from './vp6Options';

const IMAGE = /\.(png|tga|dds)$/i;
const BROWSER_VIDEO = /\.(webm|ogv|ogg|mp4|m4v|mov)$/i;

const getFileName = (uri: vscode.Uri) => path.posix.basename(uri.path);

const FFMPEG_VERSION_MILLISECONDS = 10000;

const findFfmpeg = async (): Promise<string | undefined> => {
  const configured = settings.ffmpegPath.get();

  for (const candidate of [configured, 'ffmpeg'].filter(Boolean) as string[]) {
    try {
      if ((await runProcess(candidate, ['-version'], FFMPEG_VERSION_MILLISECONDS)).code === 0) {
        return candidate;
      }
    } catch {
    }
  }
  return undefined;
};

const FRAME_MILLISECONDS = 20000;

class BrowserFrames {
  private readonly panel: vscode.WebviewPanel;
  private readonly pending = new Map<
    number,
    { length: number; resolve: (data: Uint8Array) => void; reject: (error: Error) => void }
  >();
  private nextRequest = 0;
  private isDisposed = false;
  public readonly meta: Promise<VideoMeta>;

  public constructor(file: vscode.Uri, extensionUri: vscode.Uri) {
    const folder = vscode.Uri.joinPath(file, '..');
    const scripts = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');

    this.panel = vscode.window.createWebviewPanel(
      'bigfs.videoFrames',
      `Reading ${path.basename(file.path)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [folder, scripts] },
    );

    let failed: (error: Error) => void = () => {};

    this.meta = new Promise((resolve, reject) => {
      failed = reject;
      this.panel.webview.onDidReceiveMessage((message: FromVideoPage) => {
        if (message.kind === 'meta') {
          try {
            resolve(readVideoMeta(message));
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        } else if (message.kind === 'error') {
          const failure = new Error(String(message.message));

          reject(failure);
          this.failPending(failure);
        } else if (message.kind === 'frame') {
          const waiting = this.pending.get(message.index);
          const data: unknown = message.data;
          const pixels = data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? new Uint8Array(data as Uint8Array) : undefined;

          this.pending.delete(message.index);
          if (pixels && pixels.length === waiting?.length) {
            waiting.resolve(pixels);
          } else {
            waiting?.reject(new Error(vscode.l10n.t('The page sent a frame of another size than asked for')));
          }
        }
      });
    });
    this.panel.onDidDispose(() => {
      const closed = new Error(vscode.l10n.t('The reading panel was closed'));

      this.isDisposed = true;
      failed(closed);
      this.failPending(closed);
    });
    this.panel.webview.html = renderBrowserPage(
      this.panel.webview.asWebviewUri(file),
      this.panel.webview,
      scripts,
    );
  }

  public readFrame(time: number, width: number, height: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      if (this.isDisposed) {
        reject(new Error(vscode.l10n.t('The reading panel was closed')));
        return;
      }

      const index = this.nextRequest++;
      const request: ToVideoPage = { kind: 'frame', index, time, width, height };
      const timer = setTimeout(() => {
        this.pending.delete(index);
        reject(new Error(vscode.l10n.t('The browser engine gave no frame at {0} s; install FFmpeg to read this video', time.toFixed(2))));
      }, FRAME_MILLISECONDS);

      this.pending.set(index, {
        length: width * height * 4,
        resolve: (data) => {
          clearTimeout(timer);
          resolve(data);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      void this.panel.webview.postMessage(request);
    });
  }

  private failPending(error: Error): void {
    this.pending.forEach(({ reject }) => reject(error));
    this.pending.clear();
  }

  public dispose(): void {
    this.panel.dispose();
  }
}

const renderBrowserPage = (
  video: vscode.Uri,
  webview: vscode.Webview,
  scripts: vscode.Uri,
): string =>
  renderWebviewPage({
    allow: { media: webview.cspSource, script: webview.cspSource },
    scriptFiles: [
      webview.asWebviewUri(vscode.Uri.joinPath(scripts, 'video.js')).toString(),
    ],
    style: `body { color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); padding: 10px; } canvas { max-width: 100%; }`,
    body: `<div id="status">${vscode.l10n.t('Reading frames…')}</div>
<video id="video" src="${video}" muted preload="auto" hidden></video>
<canvas id="canvas"></canvas>`,
  });

const toRateFraction = (fps: number): [number, number] => {
  const whole = Math.round(fps * 1.001);

  return !Number.isInteger(fps) && Math.abs((whole * 1000) / 1001 - fps) < 0.01
    ? [whole * 1000, 1001]
    : [Math.round(fps * 1000), 1000];
};

interface FrameReader {
  next: FrameSource['next'];
  stop?: () => void;
}

interface MovieSource extends MovieSourceSize {
  name: string;
  input: vscode.Uri;
  outputName: string;
  reader: string;
  open(width: number, height: number, rate: number): FrameReader;
}

const createSequence = (
  name: string,
  input: vscode.Uri,
  files: vscode.Uri[],
  first: { width: number; height: number },
): MovieSource => ({
  name,
  input,
  outputName: `${name.replace(/\.[^.]*$/, '')}.vp6`,
  reader: files.length === 1 ? vscode.l10n.t('one image') : vscode.l10n.t('{0} frames', files.length),
  width: first.width,
  height: first.height,
  fps: 30,
  open: (width, height) => {
    let index = 0;

    return {
      next: async () => {
        const file = files[index++];

        if (!file) {
          return undefined;
        }

        const image = decodeImage(file.path, await vscode.workspace.fs.readFile(file));

        return resizeRgba(image.pixels, image.width, image.height, width, height);
      },
    };
  },
});

const sortNumerically = (files: vscode.Uri[]) =>
  [...files].sort((a, b) => getFileName(a).localeCompare(getFileName(b), undefined, { numeric: true }));

const readSources = async (
  inputs: readonly vscode.Uri[],
  extensionUri: vscode.Uri,
  cleanups: (() => unknown)[],
): Promise<{ sources: MovieSource[]; skipped: string[] }> => {
  const sources: MovieSource[] = [];
  const skipped: string[] = [];
  const images: vscode.Uri[] = [];
  let ffmpeg: string | undefined | null = null;

  for (const input of inputs) {
    const name = getFileName(input);

    try {
      const isFolder = ((await vscode.workspace.fs.stat(input)).type & vscode.FileType.Directory) !== 0;

      if (IMAGE.test(name) && !isFolder) {
        images.push(input);
        continue;
      }
      if (isFolder) {
        const files = sortNumerically(
          (await vscode.workspace.fs.readDirectory(input))
            .filter(([file, type]) => type === vscode.FileType.File && IMAGE.test(file))
            .map(([file]) => vscode.Uri.joinPath(input, file)),
        );

        if (!files.length) {
          throw new Error(vscode.l10n.t('the folder holds no PNG, TGA or DDS frames'));
        }
        sources.push(
          createSequence(name, input, files, decodeImage(files[0].path, await vscode.workspace.fs.readFile(files[0]))),
        );
        continue;
      }

      let file = input;

      if (input.scheme !== 'file') {
        const folder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-video-'));
        const copy = path.join(folder, name);

        cleanups.push(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
        await writeFile(copy, await vscode.workspace.fs.readFile(input));
        file = vscode.Uri.file(copy);
      }
      if (ffmpeg === null) {
        ffmpeg = await findFfmpeg();
      }

      const found = ffmpeg;

      if (found) {
        sources.push({
          name,
          input,
          outputName: name.replace(/\.[^.]*$/, '.vp6'),
          reader: 'FFmpeg',
          ...(await probe(found, file.fsPath)),
          open: (width, height, rate) => createFfmpegFrameSource(found, file.fsPath, width, height, rate),
        });
        continue;
      }
      if (!BROWSER_VIDEO.test(name)) {
        throw new Error(vscode.l10n.t('reading {0} needs FFmpeg; install it or set {1}', path.extname(name), settings.ffmpegPath.key));
      }

      const browser = new BrowserFrames(file, extensionUri);

      cleanups.push(() => browser.dispose());

      const meta = await browser.meta;

      sources.push({
        name,
        input,
        outputName: name.replace(/\.[^.]*$/, '.vp6'),
        reader: vscode.l10n.t('VS Code\'s browser engine, at 30 fps unless set'),
        width: meta.width,
        height: meta.height,
        fps: 30,
        open: (width, height, rate) => {
          const count = Math.max(1, Math.floor(meta.duration * rate));
          let index = 0;

          return {
            next: async () =>
              index < count ? browser.readFrame(index++ / rate + 0.5 / rate, width, height) : undefined,
          };
        },
      });
    } catch (error) {
      skipped.push(`${name} (${describeError(error)})`);
    }
  }

  if (images.length) {
    const frames = sortNumerically(images);

    try {
      sources.unshift(
        createSequence(
          getFileName(frames[0]),
          frames[0],
          frames,
          decodeImage(frames[0].path, await vscode.workspace.fs.readFile(frames[0])),
        ),
      );
    } catch (error) {
      skipped.push(`${getFileName(frames[0])} (${describeError(error)})`);
    }
  }
  return { sources, skipped };
};

const hasTransparency = (rgba: Uint8Array) => {
  for (let at = 3; at < rgba.length; at += 4) {
    if (rgba[at] < 255) {
      return true;
    }
  }
  return false;
};

const encodeSource = async (
  source: MovieSource,
  values: ConverterValues,
  report: (text: string) => void,
  isCancelled: () => boolean,
): Promise<{ bytes: Uint8Array; summary: string } | undefined> => {
  const size = resolveMovieSize(values.size, values.width, values.height, source);
  const rate = Number(values.fps);
  const keySeconds = Number(values.keySeconds);
  const game = source.open(size.width, size.height, rate);

  try {
    const first = await game.next();

    if (!first) {
      throw new Error(vscode.l10n.t('The source has no frames'));
    }

    const alpha = hasTransparency(first);
    let pending: Uint8Array | undefined = first;
    const [rateNumerator, rateDenominator] = toRateFraction(rate);
    const bytes = await encodeMovie(
      {
        width: size.width,
        height: size.height,
        rateNumerator,
        rateDenominator,
        alpha,
        next: async () => {
          const frame = pending ?? (await game.next());

          pending = undefined;
          return frame;
        },
      },
      {
        quality: Number(values.quality),
        keyInterval: keySeconds > 0 ? Math.max(1, Math.round(keySeconds * rate)) : 1,
        cancelled: isCancelled,
        progress: (frames) => report(vscode.l10n.t('{0}: {1} frames', source.name, frames)),
      },
    );

    if (!bytes) {
      return undefined;
    }

    const movie = new Vp6Movie(bytes);

    for (const index of [0, movie.frameCount >> 1, movie.frameCount - 1]) {
      movie.decodeFrame(index);
    }
    return {
      bytes,
      summary: [
        vscode.l10n.t('{0} frames, {1}×{2}', movie.frameCount, size.width, size.height),
        ...(alpha ? [vscode.l10n.t('with alpha')] : []),
        vscode.l10n.t('{0} KB', (bytes.length / 1024).toFixed(0)),
      ].join(', '),
    };
  } finally {
    game.stop?.();
  }
};

const convertToVp6 = async (
  extensionUri: vscode.Uri,
  archives: ArchiveModel,
  target: unknown,
  selection: unknown,
  values?: ConverterValues,
): Promise<void> => {
  const files = await collectConverterFiles(toUris(target, selection), {
    ...CONVERTER_FILE_TYPES.video,
    canSelectFolders: true,
  });

  if (!files) {
    return;
  }

  const cleanups: (() => unknown)[] = [];
  const release = () => cleanups.forEach((cleanup) => void Promise.resolve(cleanup()).catch(() => undefined));
  let read: Awaited<ReturnType<typeof readSources>>;

  try {
    read = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Reading the videos') },
      () => readSources(files.accepted, extensionUri, cleanups),
    );
  } catch (error) {
    release();
    throw error;
  }

  const { sources } = read;
  const skipped = [...files.skipped, ...read.skipped];

  if (!sources.length) {
    release();
    throw new Error(vscode.l10n.t('Nothing to convert: {0}', skipped.join('; ')));
  }

  const canWriteBeside = (uri: vscode.Uri) => uri.scheme === 'file' && !archives.isReadOnlyUri(uri);

  await openConverterDialog(
    extensionUri,
    {
      title: vscode.l10n.t('Convert to VP6 Movie'),
      heading: vscode.l10n.t('Convert to VP6 movies'),
      about: vscode.l10n.t('Each video, folder of numbered frames, or the images chosen together as frames, becomes a VP6 movie. Transparency in the first frame is kept as an alpha stream.'),
      files: sources.map((source) => ({
        name: source.name,
        detail: vscode.l10n.t('{0}×{1}, {2}, {3} fps, {4}', source.width, source.height, describeAspectRatio(source.width, source.height), Math.round(source.fps * 100) / 100, source.reader),
      })),
      skipped,
      fields: createVp6Fields(sources[0], sources.length),
      values: getDefaultVp6Values(sources[0], settings.vp6KeyFrameSeconds.get()),
      review: (given) => {
        const review = reviewVp6Values(given, sources);

        noteDroppedCopies(
          review,
          sources.map(({ input }) => input),
          given.output,
        );
        return review;
      },
      convert: async (given, run) => {
        const outputs = await resolveOutputUris(
          sources.map(({ input }) => input),
          sources.map(({ outputName }) => outputName),
          given.output,
          canWriteBeside,
        );

        if (!outputs) {
          return vscode.l10n.t('Nothing written');
        }

        let written = 0;
        let last: vscode.Uri | undefined;

        for (const [at, source] of sources.entries()) {
          if (run.isCancelled()) {
            break;
          }
          try {
            const result = await encodeSource(
              source,
              given,
              (text) => run.progress(text, at / sources.length),
              run.isCancelled,
            );

            if (!result) {
              break;
            }
            await vscode.workspace.fs.writeFile(outputs[at], result.bytes);
            written++;
            last = outputs[at];
            run.log(`${source.name} → ${getFileName(outputs[at])}: ${result.summary}`);
          } catch (error) {
            run.log(`${source.name}: ${describeError(error)}`, true);
          }
        }
        if (last) {
          await reopenWith(last, 'bigfs.preview', vscode.ViewColumn.Beside);
        }
        return vscode.l10n.t('{0} of {1} converted', written, sources.length);
      },
      dispose: release,
    },
    values,
  );
};

export const registerVideoCommands = (context: vscode.ExtensionContext, archives: ArchiveModel): void => {
  context.subscriptions.push(
    registerCommand('bigfs.convertToVp6', (target?: unknown, selection?: unknown, values?: ConverterValues) =>
      convertToVp6(context.extensionUri, archives, target, selection, values),
    ),
  );
};
