import { l10n } from '../../core/l10n';

export type W3dChunkNode =
  | { id: number; isContainer: true; children: W3dChunkNode[] }
  | { id: number; isContainer: false; payload: Uint8Array; hasContainerBit?: true };

export type W3dChunkTreeResult = { chunks: W3dChunkNode[] } | { error: string };

export const MAX_W3D_CHUNK_DEPTH = 32;

const HEADER_SIZE = 8;
const CONTAINER_BIT = 0x80000000;
const SIZE_MASK = 0x7fffffff;
const TEXT_WITH_CONTAINER_BIT = new Set([0x02e, 0x02f]);

class MalformedChunksError extends Error {}

const readLevel = (bytes: Uint8Array, base: number, depth: number): W3dChunkNode[] => {
  if (depth >= MAX_W3D_CHUNK_DEPTH) {
    throw new MalformedChunksError(l10n.t('W3D chunks at {0} nest deeper than {1} levels', base, MAX_W3D_CHUNK_DEPTH));
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: W3dChunkNode[] = [];
  let cursor = 0;

  while (cursor < bytes.length) {
    const at = base + cursor;

    if (cursor + HEADER_SIZE > bytes.length) {
      throw new MalformedChunksError(
        l10n.t('W3D data ends at {0} with {1} bytes too few for a chunk header at {2}', base + bytes.length, bytes.length - cursor, at),
      );
    }
    const id = view.getUint32(cursor, true);
    const rawSize = view.getUint32(cursor + 4, true);
    const size = rawSize & SIZE_MASK;
    const start = cursor + HEADER_SIZE;

    if (start + size > bytes.length) {
      throw new MalformedChunksError(
        l10n.t('W3D chunk 0x{0} at {1} holds {2} bytes, {3} past the data holding it', id.toString(16), at, size, start + size - bytes.length),
      );
    }
    const content = bytes.subarray(start, start + size);

    if (rawSize & CONTAINER_BIT && TEXT_WITH_CONTAINER_BIT.has(id)) {
      chunks.push({ id, isContainer: false, payload: content, hasContainerBit: true });
      cursor = start + size;
      continue;
    }
    chunks.push(
      rawSize & CONTAINER_BIT
        ? { id, isContainer: true, children: readLevel(content, base + start, depth + 1) }
        : { id, isContainer: false, payload: content },
    );
    cursor = start + size;
  }

  return chunks;
};

export const readW3dChunkTree = (bytes: Uint8Array): W3dChunkTreeResult => {
  try {
    return { chunks: readLevel(bytes, 0, 0) };
  } catch (error) {
    if (error instanceof MalformedChunksError) {
      return { error: error.message };
    }
    throw error;
  }
};

export const measureW3dChunk = (chunk: W3dChunkNode): number =>
  HEADER_SIZE +
  (chunk.isContainer
    ? chunk.children.reduce((total, child) => total + measureW3dChunk(child), 0)
    : chunk.payload.length);

const writeLevel = (chunks: readonly W3dChunkNode[], out: Uint8Array, view: DataView, at: number): number => {
  for (const chunk of chunks) {
    const size = measureW3dChunk(chunk) - HEADER_SIZE;

    if (size > SIZE_MASK) {
      throw new RangeError(l10n.t('W3D chunk 0x{0} holds {1} bytes, more than a chunk size can say', chunk.id.toString(16), size));
    }
    view.setUint32(at, chunk.id, true);
    view.setUint32(at + 4, (size | (chunk.isContainer || chunk.hasContainerBit ? CONTAINER_BIT : 0)) >>> 0, true);
    at += HEADER_SIZE;
    if (chunk.isContainer) {
      at = writeLevel(chunk.children, out, view, at);
    } else {
      out.set(chunk.payload, at);
      at += chunk.payload.length;
    }
  }

  return at;
};

export const writeW3dChunkTree = (chunks: readonly W3dChunkNode[]): Uint8Array => {
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + measureW3dChunk(chunk), 0));

  writeLevel(chunks, out, new DataView(out.buffer), 0);

  return out;
};

export const findW3dChunks = (chunks: readonly W3dChunkNode[], path: readonly number[]): W3dChunkNode[] =>
  path.reduce<W3dChunkNode[]>(
    (level, id, index) =>
      (index === 0 ? level : level.flatMap((chunk) => (chunk.isContainer ? chunk.children : []))).filter(
        (chunk) => chunk.id === id,
      ),
    [...chunks],
  );

export const findW3dPayload = (chunks: readonly W3dChunkNode[], path: readonly number[]): Uint8Array | undefined => {
  const found = findW3dChunks(chunks, path).find((chunk) => !chunk.isContainer);

  return found && !found.isContainer ? found.payload : undefined;
};

export const walkW3dChunks = (chunks: readonly W3dChunkNode[], visit: (chunk: W3dChunkNode) => void): void => {
  for (const chunk of chunks) {
    visit(chunk);
    if (chunk.isContainer) {
      walkW3dChunks(chunk.children, visit);
    }
  }
};
