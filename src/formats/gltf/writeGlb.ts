import type { GltfDocument } from './gltfDocument';

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const HEADER_SIZE = 12;
const CHUNK_HEADER_SIZE = 8;

const align = (length: number) => Math.ceil(length / 4) * 4;

export const writeGlb = (document: GltfDocument, binary: Uint8Array): Uint8Array => {
  const written: GltfDocument = { ...document, buffers: binary.length ? [{ byteLength: align(binary.length) }] : [] };
  const json = new TextEncoder().encode(JSON.stringify(written, (_key, value: unknown) => (Array.isArray(value) && !value.length ? undefined : value)));
  const jsonLength = align(json.length);
  const binLength = align(binary.length);
  const out = new Uint8Array(HEADER_SIZE + CHUNK_HEADER_SIZE + jsonLength + (binary.length ? CHUNK_HEADER_SIZE + binLength : 0));
  const view = new DataView(out.buffer);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.fill(0x20, 20, 20 + jsonLength);
  out.set(json, 20);
  if (binary.length) {
    const binAt = 20 + jsonLength;

    view.setUint32(binAt, binLength, true);
    view.setUint32(binAt + 4, CHUNK_BIN, true);
    out.set(binary, binAt + CHUNK_HEADER_SIZE);
  }
  return out;
};
