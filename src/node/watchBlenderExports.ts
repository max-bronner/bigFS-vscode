import { watch } from 'fs';
import type { FSWatcher } from 'fs';
import { readFile, rename, stat, unlink } from 'fs/promises';
import path from 'path';
import { l10n } from '../core/l10n';

export const DONE_MARKER = 'done';

export const RESEND_MARKER = 'resend';

export type BlenderBridgeErrorCode = 'import-failed' | 'export-failed';

export interface BlenderExport {
  sequence: number;
  files: string[];
  unchanged: ReadonlyMap<string, number>;
  error?: { code: BlenderBridgeErrorCode | 'unreadable'; message: string };
}

const MAX_MARKER_BYTES = 64 * 1024;
const MAX_FILES = 256;
const MAX_UNCHANGED = 4096;
const MAX_ANIMATION_NAME = 256;
const ERROR_CODES = new Set<string>(['import-failed', 'export-failed']);
const PLAIN_FILE_NAME = /^(?!\.\.?$)[^\\/:*?"<>|\0-\x1f]{1,128}$/;

export const parseBlenderExport = (text: string): BlenderExport => {
  const unreadable = (message: string): BlenderExport => ({ sequence: 0, files: [], unchanged: new Map(), error: { code: 'unreadable', message } });
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return unreadable(l10n.t('The Blender bridge wrote a marker that is not JSON.'));
  }
  if (!value || typeof value !== 'object') {
    return unreadable(l10n.t('The Blender bridge wrote a marker that is not an object.'));
  }
  const { sequence, files, unchanged, error } = value as Record<string, unknown>;
  const names = Array.isArray(files) ? files.filter((file): file is string => typeof file === 'string') : [];
  const unsafe = names.find((name) => !PLAIN_FILE_NAME.test(name));

  if (unsafe !== undefined) {
    return unreadable(l10n.t('The Blender bridge named a file outside its export folder: {0}', unsafe.slice(0, 80)));
  }
  const reported = error && typeof error === 'object' ? (error as Record<string, unknown>) : undefined;
  const leftOut = unchanged && typeof unchanged === 'object' && !Array.isArray(unchanged) ? Object.entries(unchanged as Record<string, unknown>) : [];

  if (leftOut.length > MAX_UNCHANGED || leftOut.some(([name, since]) => name.length > MAX_ANIMATION_NAME || typeof since !== 'number' || !Number.isInteger(since) || since < 0)) {
    return unreadable(l10n.t('The Blender bridge wrote a marker whose unchanged animations are not names with export sequences.'));
  }

  return {
    sequence: typeof sequence === 'number' && Number.isInteger(sequence) ? sequence : 0,
    files: [...new Set(names)].slice(0, MAX_FILES),
    unchanged: new Map(leftOut as [string, number][]),
    error: reported
      ? {
          code: typeof reported.code === 'string' && ERROR_CODES.has(reported.code) ? (reported.code as BlenderBridgeErrorCode) : 'export-failed',
          message: typeof reported.message === 'string' ? reported.message.slice(0, 2000) : l10n.t('Blender reported an error.'),
        }
      : undefined,
  };
};

export interface BlenderExportWatch {
  check(): Promise<void>;
  dispose(): void;
}

export const watchBlenderExports = (
  folder: string,
  onExport: (found: BlenderExport) => Promise<void>,
  intervalMs = 500,
): BlenderExportWatch => {
  const marker = path.join(folder, DONE_MARKER);
  let running: Promise<void> | undefined;
  let isDisposed = false;

  const take = async (): Promise<void> => {
    const size = await stat(marker).then(
      (found) => found.size,
      () => undefined,
    );

    if (size === undefined || isDisposed) {
      return;
    }
    const taken = `${marker}.taken`;

    try {
      await rename(marker, taken);
    } catch {
      return;
    }
    const text = size > MAX_MARKER_BYTES ? undefined : await readFile(taken, 'utf8').catch(() => undefined);

    await unlink(taken).catch(() => undefined);
    await onExport(
      text === undefined
        ? { sequence: 0, files: [], unchanged: new Map(), error: { code: 'unreadable', message: l10n.t('The Blender bridge wrote a marker that could not be read.') } }
        : parseBlenderExport(text),
    );
  };
  const check = () =>
    (running ??= take()
      .catch(() => undefined)
      .finally(() => {
        running = undefined;
      }));
  const timer = setInterval(() => void check(), intervalMs);
  let events: FSWatcher | undefined;

  try {
    events = watch(folder, () => void check().then(() => check()));
    events.on('error', () => events?.close());
  } catch {
  }

  return {
    check,
    dispose: () => {
      isDisposed = true;
      clearInterval(timer);
      events?.close();
    },
  };
};
