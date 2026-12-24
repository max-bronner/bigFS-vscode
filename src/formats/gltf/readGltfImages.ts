import type { GltfFile } from './gltfDocument';

export interface GltfImageFile {
  name: string;
  bytes?: Uint8Array;
  mimeType?: string;
}

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

const decodeDataUri = (uri: string): Uint8Array | undefined => {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(uri);

  if (!match || !match[2] || match[3].length > (MAX_IMAGE_BYTES * 4) / 3) {
    return undefined;
  }
  try {
    return Uint8Array.from(atob(match[3]), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
};

export const toImageFileName = (name: string): string =>
  name
    .slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
    .replace(/[<>:"|?*\p{Cc}]/gu, '_')
    .replace(/^\.+|[. ]+$/g, '') || 'texture';

const getFileName = (uri: string) => {
  const path = uri.split(/[?#]/)[0];

  try {
    return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
  } catch {
    return path.slice(path.lastIndexOf('/') + 1);
  }
};

export const readGltfImages = (file: GltfFile, readUri: (uri: string) => Uint8Array | undefined = () => undefined): GltfImageFile[] =>
  file.document.images.map((image, index) => {
    const uri = typeof image.uri === 'string' ? image.uri : undefined;
    const name = uri && !uri.startsWith('data:') ? getFileName(uri) : typeof image.name === 'string' && image.name ? image.name : `image${index}`;
    const view = typeof image.bufferView === 'number' ? file.document.bufferViews[image.bufferView] : undefined;
    let bytes: Uint8Array | undefined;

    if (view && (view.buffer ?? 0) === 0) {
      const start = view.byteOffset ?? 0;
      const end = start + view.byteLength;

      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= file.binary.length && view.byteLength <= MAX_IMAGE_BYTES) {
        bytes = file.binary.slice(start, end);
      }
    } else if (uri?.startsWith('data:')) {
      bytes = decodeDataUri(uri);
    } else if (uri) {
      bytes = readUri(uri);
    }
    return { name: toImageFileName(name), ...(bytes ? { bytes } : {}), ...(typeof image.mimeType === 'string' ? { mimeType: image.mimeType } : {}) };
  });
