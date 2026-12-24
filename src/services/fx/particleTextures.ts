import type * as vscode from 'vscode';
import { l10n } from '../../core/l10n';
import { EFFECT_KEYWORDS } from '../../game/fx/composedEffect';
import { APT_PREFIX, APT_TEXTURES_FOLDER, COMPILED_TEXTURES_FOLDER, findTextureFiles, getParticleTexturePaths } from '../../game/fxTextures/findTextureFiles';
import { rankParticleTextures } from '../../game/fxTextures/rankParticleTextures';
import type { ParticleTexture } from '../../game/fxTextures/rankParticleTextures';
import { countTextureUses, readParticleSystemTexture } from '../../game/fxTextures/readParticleSystemTexture';
import type { GameViewModel, GameViewNode } from '../archives/gameViewModel';
import { findGameNode } from '../archives/modGame';
import type { EntryLocator } from '../entryLocator';
import type { SageIniIndex } from '../ini/sageIniIndex';
import type { ThumbnailFile } from '../textureThumbnails';

export interface ParticleTextureServices {
  index: Pick<SageIniIndex, 'getNames' | 'findDefinitions'>;
  gameView: Pick<GameViewModel, 'getRoot'>;
  locator: Pick<EntryLocator, 'read'>;
  readLines(uri: vscode.Uri): Promise<string[]>;
}

const listFilePaths = (folder: GameViewNode | undefined, paths: string[] = []): string[] => {
  for (const child of folder?.children?.values() ?? []) {
    if (child.winner) {
      paths.push(child.path);
    } else {
      listFilePaths(child, paths);
    }
  }
  return paths;
};

const countLoadOrderUses = async ({ index, readLines }: ParticleTextureServices, from: vscode.Uri | undefined): Promise<Map<string, number>> => {
  const seen = new Set<string>();
  const textures = [];

  for (const namespace of EFFECT_KEYWORDS.particleSystem) {
    for (const name of index.getNames(namespace)) {
      const [definition] = index.findDefinitions(namespace, name, from);

      if (!definition || seen.has(name.toLowerCase())) {
        continue;
      }
      seen.add(name.toLowerCase());
      textures.push(readParticleSystemTexture((await readLines(definition.uri)).slice(definition.line, definition.endLine + 1)));
    }
  }
  return countTextureUses(textures);
};

export const listParticleTextures = async (services: ParticleTextureServices, from?: vscode.Uri): Promise<ParticleTexture[]> => {
  const root = await services.gameView.getRoot(from);
  const aptPaths = [...(findGameNode(root, APT_TEXTURES_FOLDER)?.children?.values() ?? [])].filter((child) => child.winner && child.path.startsWith(`${APT_TEXTURES_FOLDER}/${APT_PREFIX}`)).map((child) => child.path);
  const files = findTextureFiles([...listFilePaths(findGameNode(root, COMPILED_TEXTURES_FOLDER)), ...aptPaths]);

  return rankParticleTextures(files, await countLoadOrderUses(services, from));
};

export const findParticleTexture = async ({ gameView, locator }: Pick<ParticleTextureServices, 'gameView' | 'locator'>, name: string, from: vscode.Uri): Promise<ThumbnailFile> => {
  const root = await gameView.getRoot(from);

  for (const path of getParticleTexturePaths(name)) {
    const bytes = findGameNode(root, path)?.winner && (await locator.read(path, from));

    if (bytes) {
      return { path, bytes };
    }
  }
  return { missing: l10n.t('{0} is not in the load order', name) };
};
