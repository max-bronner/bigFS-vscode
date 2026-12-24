import type { RgbaImage } from '../../formats/texture/textureTools';

export interface TextureThumbnailMessage {
  kind: 'textureThumbnail';
  name: string;
  image?: RgbaImage;
  missing?: string;
}

export interface TextureThumbnailsHost {
  request(names: string[]): void;
  onReady(name: string): void;
}

export interface TextureThumbnails {
  receive(message: TextureThumbnailMessage): void;
  get(name: string): string | null | undefined;
  request(name: string): void;
  refresh(name: string): void;
}

const MAX_BATCH = 16;

export const drawImageUrl = (image: RgbaImage): string | null => {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');

  if (!context || !image.width || !image.height || image.pixels.length < image.width * image.height * 4) {
    return null;
  }
  canvas.width = image.width;
  canvas.height = image.height;

  const data = context.createImageData(image.width, image.height);

  data.data.set(new Uint8Array(image.pixels).subarray(0, image.width * image.height * 4));
  context.putImageData(data, 0, 0);
  return canvas.toDataURL();
};

export const createTextureThumbnails = (host: TextureThumbnailsHost): TextureThumbnails => {
  const drawn = new Map<string, string | null>();
  const pending = new Set<string>();
  const queued: string[] = [];
  let isFlushQueued = false;

  const flush = () => {
    isFlushQueued = false;
    while (queued.length) {
      host.request(queued.splice(0, MAX_BATCH));
    }
  };

  const ask = (name: string) => {
    const key = name.toLowerCase();

    if (pending.has(key)) {
      return;
    }
    pending.add(key);
    queued.push(name);
    if (!isFlushQueued) {
      isFlushQueued = true;
      queueMicrotask(flush);
    }
  };

  return {
    receive(message) {
      const key = message.name.toLowerCase();

      if (!pending.delete(key)) {
        return;
      }
      drawn.set(key, message.image ? drawImageUrl(message.image) : null);
      host.onReady(message.name);
    },
    get: (name) => drawn.get(name.toLowerCase()),
    request(name) {
      const key = name.toLowerCase();

      if (!drawn.has(key)) {
        ask(name);
      }
    },
    refresh: ask,
  };
};
