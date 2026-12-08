import { mkdtemp, open, rm, statfs } from 'fs/promises';
import type { FileHandle } from 'fs/promises';
import { rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { DROPPED_COPY_PREFIX } from '../core/droppedCopyPrefix';
import { l10n } from '../core/l10n';
import { partitionByExtension } from '../core/partitionByExtension';

const MAX_FILE_BYTES = 16 * 1024 ** 3;

const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

const FREE_BYTES_KEPT = 256 * 1024 * 1024;

const MAX_OPEN_COPIES = 4;

const MAX_COPIES = 5000;

const MAX_NAME_LENGTH = 255;

const FORBIDDEN_IN_NAME = /[<>:"/\\|?*\u0000-\u001f]/;

const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

interface OpenCopy {
  folder: string;
  file: string;
  handle: FileHandle;
  size: number;
  received: number;
}

export interface DropReceiver {
  begin(id: unknown, name: unknown, size: unknown, extensions: readonly string[]): Promise<void>;
  write(id: unknown, offset: unknown, bytes: unknown): Promise<number>;
  end(id: unknown): Promise<string>;
  cancel(id: unknown): Promise<void>;
  discard(file: string): Promise<void>;
  clear(): void;
}

const readChunk = (bytes: unknown): Uint8Array => {
  if (bytes instanceof Uint8Array) {
    return bytes;
  }
  if (ArrayBuffer.isView(bytes)) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (bytes instanceof ArrayBuffer) {
    return new Uint8Array(bytes);
  }
  throw new Error(l10n.t('A chunk of the dropped file did not arrive as bytes'));
};

const formatGigabytes = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const getFreeBytes = async (folder: string): Promise<number> => {
  const { bavail, bsize } = await statfs(folder);

  return bavail * bsize;
};

export const createDropReceiver = (
  root: string = os.tmpdir(),
  readFreeBytes: (folder: string) => Promise<number> = getFreeBytes,
): DropReceiver => {
  const underWay = new Map<number, OpenCopy>();
  const copies = new Map<string, string>();
  let last: Promise<unknown> = Promise.resolve();

  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const turn = last.then(run, run);

    last = turn.catch(() => undefined);
    return turn;
  };

  const remove = (folder: string) =>
    rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);

  const abandon = async (id: number): Promise<void> => {
    const copy = underWay.get(id);

    if (copy) {
      underWay.delete(id);
      await copy.handle.close().catch(() => undefined);
      await remove(copy.folder);
    }
  };

  const getOpenCopy = (id: unknown): [number, OpenCopy] => {
    const copy = typeof id === 'number' ? underWay.get(id) : undefined;

    if (!copy) {
      throw new Error(l10n.t('No copy of a dropped file is under way by that id'));
    }
    return [id as number, copy];
  };

  return {
    begin: (id, name, size, extensions) =>
      inTurn(async () => {
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || underWay.has(id)) {
          throw new Error(l10n.t('The copy of a dropped file has no id of its own'));
        }
        if (
          typeof name !== 'string' ||
          !name.trim() ||
          name.length > MAX_NAME_LENGTH ||
          FORBIDDEN_IN_NAME.test(name) ||
          DEVICE_NAME.test(name) ||
          /^\.+$|[. ]$/.test(name)
        ) {
          throw new Error(l10n.t('The dropped file has a name no file can be written under'));
        }
        if (!partitionByExtension([name], (each) => each, extensions).accepted.length) {
          throw new Error(l10n.t('{0} is not a file this converter takes', name));
        }
        if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
          throw new Error(l10n.t('{0} has no size to copy it by', name));
        }
        if (size > MAX_FILE_BYTES) {
          throw new Error(l10n.t('{0} is larger than the {1} a drop copies. Add it with Add files… instead.', name, formatGigabytes(MAX_FILE_BYTES)));
        }
        if (underWay.size >= MAX_OPEN_COPIES || underWay.size + copies.size >= MAX_COPIES) {
          throw new Error(l10n.t('Too many dropped files are held already. Remove some from the cards first.'));
        }

        const free = await readFreeBytes(root).catch(() => Infinity);
        const promised = [...underWay.values()].reduce((sum, copy) => sum + copy.size - copy.received, 0);

        if (size + promised + FREE_BYTES_KEPT > free) {
          throw new Error(
            l10n.t('{0} ({1}) does not fit in the temporary folder, which has {2} free. Add it with Add files… instead.', name, formatGigabytes(size), formatGigabytes(free)),
          );
        }

        const folder = await mkdtemp(path.join(root, DROPPED_COPY_PREFIX));
        const file = path.join(folder, name);

        try {
          underWay.set(id, { folder, file, handle: await open(file, 'wx'), size, received: 0 });
        } catch (error) {
          await remove(folder);
          throw error;
        }
      }),

    write: (id, offset, bytes) =>
      inTurn(async () => {
        const [key, copy] = getOpenCopy(id);

        try {
          const chunk = readChunk(bytes);

          if (offset !== copy.received) {
            throw new Error(l10n.t('A chunk of the dropped file arrived out of order'));
          }
          if (chunk.length > MAX_CHUNK_BYTES || copy.received + chunk.length > copy.size) {
            throw new Error(l10n.t('More of the dropped file arrived than its size said'));
          }
          await copy.handle.write(chunk, 0, chunk.length, copy.received);
          copy.received += chunk.length;
          return copy.received;
        } catch (error) {
          await abandon(key);
          throw error;
        }
      }),

    end: (id) =>
      inTurn(async () => {
        const [key, copy] = getOpenCopy(id);

        if (copy.received !== copy.size) {
          await abandon(key);
          throw new Error(l10n.t('Less of the dropped file arrived than its size said'));
        }
        try {
          await copy.handle.close();
        } catch (error) {
          await abandon(key);
          throw error;
        }
        underWay.delete(key);
        copies.set(copy.file, copy.folder);
        return copy.file;
      }),

    cancel: (id) => inTurn(() => (typeof id === 'number' ? abandon(id) : Promise.resolve())),

    discard: (file) =>
      inTurn(async () => {
        const folder = copies.get(file);

        if (folder) {
          copies.delete(file);
          await remove(folder);
        }
      }),

    clear: () => {
      const folders = [...copies.values(), ...[...underWay.values()].map(({ folder }) => folder)];

      for (const { handle } of underWay.values()) {
        void handle.close().catch(() => undefined);
      }
      underWay.clear();
      copies.clear();
      for (const folder of folders) {
        try {
          rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
        }
      }
    },
  };
};
