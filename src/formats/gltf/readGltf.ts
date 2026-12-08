import type { GltfDocument, GltfFile } from './gltfDocument';
import { l10n } from '../../core/l10n';
import { isRecord } from '../../core/isRecord';

export type GltfReadResult = GltfFile | { error: string };

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const GLB_HEADER = 12;
const CHUNK_HEADER = 8;
export const MAX_GLTF_ARRAY = 1 << 16;
const ARRAYS = [
  'scenes',
  'nodes',
  'meshes',
  'skins',
  'animations',
  'materials',
  'textures',
  'images',
  'samplers',
  'accessors',
  'bufferViews',
  'buffers',
] as const;

const decodeBase64DataUri = (uri: string): Uint8Array | undefined => {
  const match = /^data:[^,]*;base64,/.exec(uri);

  if (!match) {
    return undefined;
  }
  const text = uri.slice(match[0].length);

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
    return undefined;
  }
  const decoded = atob(text);

  return Uint8Array.from(decoded, (char) => char.charCodeAt(0));
};

const parseDocument = (text: string): GltfDocument | string => {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return l10n.t('its JSON does not parse');
  }
  if (!isRecord(value)) {
    return l10n.t('its JSON is not an object');
  }
  if (!isRecord(value.asset) || typeof value.asset.version !== 'string') {
    return l10n.t('it names no asset version');
  }
  if (!value.asset.version.startsWith('2.')) {
    return l10n.t('it is glTF {0}, not 2.0', value.asset.version.slice(0, 16));
  }
  for (const key of ARRAYS) {
    const list = value[key];

    if (list === undefined) {
      value[key] = [];
      continue;
    }
    if (!Array.isArray(list) || !list.every(isRecord)) {
      return l10n.t('its {0} is not a list of objects', key);
    }
    if (list.length > MAX_GLTF_ARRAY) {
      return l10n.t('it holds {0} {1}, more than {2}', list.length, key, MAX_GLTF_ARRAY);
    }
  }
  const required = value.extensionsRequired;

  if (Array.isArray(required) && required.length) {
    return l10n.t('it requires extensions bigFS does not read: {0}', required.map(String).join(', ').slice(0, 200));
  }
  return value as unknown as GltfDocument;
};

const readGlb = (bytes: Uint8Array): GltfReadResult => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length < GLB_HEADER + CHUNK_HEADER) {
    return { error: l10n.t('The GLB file is shorter than its header.') };
  }
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);

  if (version !== 2) {
    return { error: l10n.t('The GLB file is version {0}, not 2.', version) };
  }
  if (length > bytes.length) {
    return { error: l10n.t('The GLB file says it holds {0} bytes but holds {1}.', length, bytes.length) };
  }
  let cursor = GLB_HEADER;
  let json: string | undefined;
  let binary: Uint8Array = new Uint8Array(0);

  while (cursor + CHUNK_HEADER <= length) {
    const size = view.getUint32(cursor, true);
    const type = view.getUint32(cursor + 4, true);
    const start = cursor + CHUNK_HEADER;

    if (size > length - start) {
      return { error: l10n.t('A GLB chunk at {0} holds {1} bytes, past the end of the file.', cursor, size) };
    }
    const content = bytes.subarray(start, start + size);

    if (type === CHUNK_JSON && json === undefined) {
      json = new TextDecoder().decode(content);
    } else if (type === CHUNK_BIN && !binary.length) {
      binary = content;
    }
    cursor = start + size + ((4 - (size % 4)) % 4);
  }
  if (json === undefined) {
    return { error: l10n.t('The GLB file holds no JSON chunk.') };
  }
  const document = parseDocument(json);

  return typeof document === 'string' ? { error: l10n.t('The GLB file cannot be read: {0}.', document) } : { document, binary };
};

export const readGltf = (bytes: Uint8Array, readBuffer?: (uri: string) => Uint8Array | undefined): GltfReadResult => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length >= 4 && view.getUint32(0, true) === GLB_MAGIC) {
    return readGlb(bytes);
  }
  const document = parseDocument(new TextDecoder().decode(bytes));

  if (typeof document === 'string') {
    return { error: l10n.t('The glTF file cannot be read: {0}.', document) };
  }
  const uri = document.buffers[0]?.uri;

  if (typeof uri !== 'string') {
    return { document, binary: new Uint8Array(0) };
  }
  const binary = decodeBase64DataUri(uri) ?? (uri.startsWith('data:') ? undefined : readBuffer?.(uri));

  return binary ? { document, binary } : { error: l10n.t('The glTF file\'s buffer {0} cannot be read.', uri.slice(0, 80)) };
};
