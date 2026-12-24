import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import { createTextureThumbnails } from '../shared/textureThumbnails';
import { post, state } from './page';
import type { ToFxEditorPage } from './protocol';

export type ParticleTextureChange =
  | { kind: 'listing' }
  | { kind: 'thumbnail'; name: string }
  | { kind: 'saved'; name: string }
  | { kind: 'saveFailed' }
  | { kind: 'reset' };

let listing: ParticleTexture[] | undefined;
let isListingAsked = false;
const listeners = new Set<(change: ParticleTextureChange) => void>();
const sources = new Map<string, Promise<string | null>>();
const sourceWaiters = new Map<string, (source: string | null) => void>();

const tell = (change: ParticleTextureChange) => listeners.forEach((listener) => listener(change));

const createThumbnails = () =>
  createTextureThumbnails({
    request: (names) => post({ kind: 'textureThumbnails', names }),
    onReady: (name) => tell({ kind: 'thumbnail', name }),
  });

let thumbnails = createThumbnails();

const reset = () => {
  listing = undefined;
  isListingAsked = false;
  sources.clear();
  sourceWaiters.forEach((resolve) => resolve(null));
  sourceWaiters.clear();
  thumbnails = createThumbnails();
  tell({ kind: 'reset' });
};

export const particleTextures = {
  getListing(): readonly ParticleTexture[] | undefined {
    if (!listing && !isListingAsked) {
      isListingAsked = true;
      post({ kind: 'listTextures' });
    }
    return listing;
  },
  getThumbnail: (name: string): string | null | undefined => thumbnails.get(name),
  requestThumbnail: (name: string): void => {
    thumbnails.request(name);
  },
  getSource(name: string): Promise<string | null> {
    const key = name.toLowerCase();
    const known = state.preview.textures[key];

    if (known) {
      return Promise.resolve(known);
    }

    let source = sources.get(key);

    if (!source) {
      source = new Promise((resolve) => sourceWaiters.set(key, resolve));
      sources.set(key, source);
      post({ kind: 'texture', name });
    }
    return source;
  },
  onChange(listener: (change: ParticleTextureChange) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

window.addEventListener('message', ({ data }: MessageEvent<ToFxEditorPage>) => {
  switch (data.kind) {
    case 'particleTextures':
      listing = data.textures;
      tell({ kind: 'listing' });
      break;
    case 'textureThumbnail':
      thumbnails.receive(data);
      break;
    case 'texture': {
      const key = data.name.toLowerCase();

      sourceWaiters.get(key)?.(data.source);
      sourceWaiters.delete(key);
      if (data.source === null) {
        sources.delete(key);
      }
      break;
    }
    case 'effect':
      if (data.isNewEffect) {
        reset();
      }
      break;
    case 'textureSaveFailed':
      tell({ kind: 'saveFailed' });
      break;
    case 'textureSaved': {
      const key = data.name.toLowerCase();

      listing = undefined;
      isListingAsked = false;
      sources.delete(key);
      thumbnails.refresh(data.name);
      tell({ kind: 'saved', name: data.name });
      break;
    }
  }
});
