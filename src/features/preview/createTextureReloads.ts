import type { ModelScene } from '../../formats/w3d/w3dScene';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import type { TextureSource } from '../../webview/preview/protocol';

export interface TextureReloadHost {
  readTexture(name: string): Promise<SceneTexture | undefined>;
  findSources(textures: readonly { stem: string; name: string }[]): Promise<TextureSource[]>;
  getDigest(image: SceneTexture): string;
  sendImage(stem: string, image: SceneTexture): Promise<void>;
  sendSources(sources: TextureSource[]): Promise<void>;
  rebuildModel(): void;
}

export interface TextureReloads {
  note(model: Pick<ModelScene, 'textures' | 'textureStems' | 'drawnTextures'>): void;
  draws(stem: string): boolean;
  reload(stem: string): Promise<void>;
  reloadChanged(stems: ReadonlySet<string> | undefined): Promise<void>;
}

export const createTextureReloads = (host: TextureReloadHost): TextureReloads => {
  const names = new Map<string, string>();
  const missingStems = new Set<string>();
  const digests = new Map<string, string>();
  const counts = new Map<string, number>();

  const reload = async (stem: string) => {
    const name = names.get(stem);

    if (!name) {
      return;
    }
    const count = (counts.get(stem) ?? 0) + 1;

    counts.set(stem, count);
    const [image, sources] = await Promise.all([host.readTexture(name), host.findSources([{ stem, name }])]);

    if (counts.get(stem) !== count) {
      return;
    }
    await host.sendSources(sources);
    if (!image) {
      return;
    }
    if (missingStems.has(stem)) {
      host.rebuildModel();
      return;
    }
    const digest = host.getDigest(image);

    if (digests.get(stem) !== digest) {
      digests.set(stem, digest);
      await host.sendImage(stem, image);
    }
  };

  return {
    note: ({ textures, textureStems, drawnTextures = [] }) => {
      textureStems?.forEach((stem, at) => {
        if (stem && textures[at]) {
          digests.set(stem, host.getDigest(textures[at]));
        }
      });
      for (const texture of drawnTextures) {
        if (!names.has(texture.stem)) {
          names.set(texture.stem, texture.name);
        }
        if (texture.texture === undefined) {
          missingStems.add(texture.stem);
        } else {
          missingStems.delete(texture.stem);
        }
      }
      if (drawnTextures.length) {
        void host
          .findSources(drawnTextures)
          .then(host.sendSources)
          .catch(() => {
          });
      }
    },
    draws: (stem) => digests.has(stem) || missingStems.has(stem),
    reload,
    reloadChanged: async (stems) => {
      await Promise.all([...names.keys()].filter((stem) => !stems || stems.has(stem)).map(reload));
    },
  };
};
