import type { EditedFile } from './createFileEditHistory';
import { l10n } from './l10n';

const MAGIC = 'BFEB';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const encodeFileEditBackup = (files: readonly EditedFile[]): Uint8Array => {
  const keys = files.map((file) => encoder.encode(file.key));
  const size = 8 + files.reduce((total, file, index) => total + 9 + keys[index].length + (file.content?.length ?? 0), 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 8;

  bytes.set(encoder.encode(MAGIC));
  view.setUint32(4, files.length, true);
  files.forEach((file, index) => {
    view.setUint32(offset, keys[index].length, true);
    bytes.set(keys[index], offset + 4);
    offset += 4 + keys[index].length;
    bytes[offset] = file.content ? 1 : 0;
    view.setUint32(offset + 1, file.content?.length ?? 0, true);
    offset += 5;
    if (file.content) {
      bytes.set(file.content, offset);
      offset += file.content.length;
    }
  });
  return bytes;
};

export const readFileEditBackup = async (read: () => PromiseLike<Uint8Array>): Promise<EditedFile[] | { error: string }> => {
  try {
    return decodeFileEditBackup(await read());
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

export const decodeFileEditBackup = (bytes: Uint8Array): EditedFile[] | { error: string } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length < 8 || decoder.decode(bytes.subarray(0, 4)) !== MAGIC) {
    return { error: l10n.t('not a bigFS edit backup') };
  }
  const count = view.getUint32(4, true);
  const files: EditedFile[] = [];
  let offset = 8;

  for (let index = 0; index < count; index++) {
    if (offset + 4 > bytes.length) {
      return { error: l10n.t('the backup ends early') };
    }
    const keyLength = view.getUint32(offset, true);

    if (offset + 4 + keyLength + 5 > bytes.length) {
      return { error: l10n.t('the backup ends early') };
    }
    const key = decoder.decode(bytes.subarray(offset + 4, offset + 4 + keyLength));

    offset += 4 + keyLength;
    const isThere = bytes[offset] === 1;
    const length = view.getUint32(offset + 1, true);

    offset += 5;
    if (offset + length > bytes.length) {
      return { error: l10n.t('the backup ends early') };
    }
    files.push({ key, content: isThere ? bytes.slice(offset, offset + length) : undefined });
    offset += length;
  }
  return files;
};
