import * as vscode from 'vscode';
import { mkdir } from 'fs/promises';
import path from 'path';
import { describeError } from '../../core/errors';
import { encodeTga } from '../../formats/texture/textureEncode';
import { findLoadingFolder } from '../../game/install/legendLoads';
import { getTerrainNormalMapPath, getTerrainTexturePath, TERRAIN_TEXTURE_FOLDER } from '../../game/terrain/terrainTexture';
import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import type { MapEdit } from '../../formats/map/mapEdit';
import { TILE_PIXELS } from '../../formats/map/mapTextureClasses';
import {
  MAX_IMPORTED_TEXTURES,
  checkTerrainTypeName,
  describeImportRefusal,
  getImportedTextureFile,
  isNormalMapName,
  planTerrainBlocks,
  writeTerrainBlock,
} from '../../game/terrain/terrainTypeImport';
import type { ImportedTerrainTexture } from '../../game/terrain/terrainTypeImport';
import { writeFileAtomically } from '../../node/writeFileAtomically';
import { toWriteRefusedError } from '../../node/writeRefusedError';
import { askWriteTarget } from '../../services/archives/askWriteTarget';
import type { WriteTargetTexts } from '../../services/archives/askWriteTarget';
import type { GameViewNode } from '../../services/archives/gameViewModel';
import { findCommonGamePath, findGameNode, openModGame, readCopyTarget, readModLoads } from '../../services/archives/modGame';
import type { ModServices } from '../../services/archives/modGame';
import { writeModEdits } from '../../services/archives/writeModEdits';
import type { UnwrittenModEdit } from '../../services/archives/writeModEdits';
import { findWriteTarget, getTargetUri, listWriteTargets, resolveWriteTarget } from '../../services/archives/writeTargets';
import type { WriteTarget, WriteTargetStore } from '../../services/archives/writeTargets';
import type { ImportTargetChoice, ImportTargetView, TerrainImageFile } from '../../webview/map/protocol';

export interface TerrainImportServices extends ModServices {
  targets: WriteTargetStore;
}

const IMAGE_EXTENSIONS = ['png', 'tga', 'dds', 'jpg', 'jpeg', 'bmp'];

export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

const DEFAULT_TERRAIN_INI = 'data/ini/terrain.ini';

const getExtension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

const getStem = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

const getImportTexts = (): WriteTargetTexts => ({
  placeholder: vscode.l10n.t('The mod archive or folder the textures and terrain.ini go into'),
  chooseTitle: vscode.l10n.t('Archive the textures go into'),
  newTitle: vscode.l10n.t('New archive the textures go into'),
  describeGone: (name) => vscode.l10n.t('{0} came with the game or is gone, so the textures cannot go into it', name),
});

const findNormalMapSiblings = async (picked: readonly vscode.Uri[]): Promise<vscode.Uri[]> => {
  const names = new Set(picked.map((uri) => path.posix.basename(uri.path).toLowerCase()));
  const pickedNormals = new Set(
    [...names].filter(isNormalMapName).map((name) => getStem(name).toLowerCase()),
  );
  const found: vscode.Uri[] = [];
  const listings = new Map<string, Promise<[string, vscode.FileType][]>>();

  for (const uri of picked) {
    const name = path.posix.basename(uri.path);

    if (isNormalMapName(name) || pickedNormals.has(`${getStem(name).toLowerCase()}_nrm`)) {
      continue;
    }

    const folder = vscode.Uri.joinPath(uri, '..');
    let listing = listings.get(folder.toString());

    if (!listing) {
      listing = Promise.resolve(vscode.workspace.fs.readDirectory(folder)).catch(() => []);
      listings.set(folder.toString(), listing);
    }

    const wanted = `${getStem(name).toLowerCase()}_nrm`;
    const sibling = (await listing).find(
      ([each, type]) => type === vscode.FileType.File && getStem(each).toLowerCase() === wanted && IMAGE_EXTENSIONS.includes(getExtension(each)),
    );

    if (sibling) {
      found.push(vscode.Uri.joinPath(folder, sibling[0]));
    }
  }
  return found;
};

export const pickTerrainImages = async (): Promise<TerrainImageFile[] | undefined> => {
  const picked = await vscode.window.showOpenDialog({
    title: vscode.l10n.t('Images to import as terrain textures'),
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    filters: { [vscode.l10n.t('Images')]: IMAGE_EXTENSIONS },
    openLabel: vscode.l10n.t('Import'),
  });

  if (!picked?.length) {
    return undefined;
  }

  const uris = [...picked, ...(await findNormalMapSiblings(picked))].slice(0, MAX_IMPORTED_TEXTURES * 2);
  const files: TerrainImageFile[] = [];

  for (const uri of uris) {
    const name = path.posix.basename(uri.path);
    const { size } = await vscode.workspace.fs.stat(uri);

    if (size > MAX_IMAGE_BYTES) {
      void vscode.window.showWarningMessage(vscode.l10n.t('{0} is larger than {1} MB, so it was left out', name, MAX_IMAGE_BYTES / 1024 / 1024));
      continue;
    }
    files.push({ name, bytes: new Uint8Array(await vscode.workspace.fs.readFile(uri)) });
  }
  return files;
};

const isInMapLoadOrder = ({ archives }: Pick<ModServices, 'archives'>, target: WriteTarget, near: vscode.Uri): boolean =>
  archives.loadOrder.getStack(near).some((source) => source.id === target.source.id);

export const listImportTargets = async (
  services: TerrainImportServices,
  near: vscode.Uri,
): Promise<{ targets: ImportTargetView[]; takenTextures: string[] }> => {
  const { archives, gameView, targets: store } = services;
  const current = findWriteTarget(archives, store, near);
  const listed = [
    ...(current ? [current] : []),
    ...listWriteTargets(archives, store).map((each) => resolveWriteTarget(archives, each)),
  ].filter((each): each is WriteTarget => !!each && isInMapLoadOrder(services, each, near));
  const seen = new Set<string>();
  const targets = listed
    .filter((each) => {
      const key = `${each.kind}:${each.fsPath.toLowerCase()}`;
      const isNew = !seen.has(key);

      seen.add(key);
      return isNew;
    })
    .map(({ kind, fsPath, label }): ImportTargetView => ({ kind, fsPath, label }));
  const folder = findGameNode(await gameView.getRoot(near), TERRAIN_TEXTURE_FOLDER);

  return { targets, takenTextures: [...(folder?.children?.keys() ?? [])].map((name) => getStem(name)) };
};

const resolveImportTarget = async (
  services: TerrainImportServices,
  choice: ImportTargetChoice,
  near: vscode.Uri,
): Promise<WriteTarget | UnwrittenModEdit> => {
  const { archives, targets: store } = services;

  if (choice !== 'ask') {
    const resolved = resolveWriteTarget(archives, choice);

    if (!resolved) {
      return { kind: 'refused', reason: vscode.l10n.t('{0} is gone or came with the game, so nothing was written', path.basename(choice.fsPath)) };
    }
    await store.set({ kind: resolved.kind, fsPath: resolved.fsPath });
    return resolved;
  }

  const asked = await askWriteTarget(archives, store, near, getImportTexts());

  if (typeof asked === 'string') {
    return { kind: 'refused', reason: asked };
  }
  return asked ?? { kind: 'cancelled' };
};

interface TextureFile {
  gamePath: string;
  content: Uint8Array;
}

const writeTextureFiles = async ({ archives }: Pick<ModServices, 'archives'>, target: WriteTarget, files: readonly TextureFile[]): Promise<void> => {
  const written = files.map((file) => ({ uri: getTargetUri(target, file.gamePath), content: file.content }));
  const blocked = written.find(({ uri }) => archives.isReadOnlyUri(uri));

  if (blocked) {
    throw new Error(vscode.l10n.t('{0} is read-only', path.posix.basename(blocked.uri.path)));
  }
  if (target.archive) {
    await archives.writeFiles(written);
    return;
  }
  for (const { uri, content } of written) {
    const directory = path.dirname(uri.fsPath);

    await mkdir(directory, { recursive: true }).catch(async (error: unknown) => {
      throw await toWriteRefusedError(error, directory);
    });
    await writeFileAtomically(uri.fsPath, content);
  }
};

export const createTerrainNameCheck =
  ({ index }: Pick<ModServices, 'index'>, root: GameViewNode) =>
  (name: string): string | undefined => {
    if (index.findDefinitions('Terrain', name).length) {
      return 'terrain.ini';
    }
    return [getTerrainTexturePath(getImportedTextureFile(name)), getTerrainNormalMapPath(getImportedTextureFile(name))].some(
      (gamePath) => findGameNode(root, gamePath)?.winner,
    )
      ? TERRAIN_TEXTURE_FOLDER
      : undefined;
  };

export interface WrittenTerrainTypes {
  kind: 'written';
  textures: vscode.Uri[];
  label: string;
  iniPath: string;
  isIniUnsaved: boolean;
}

export const writeTerrainTypes = async (
  services: TerrainImportServices,
  near: vscode.Uri,
  textures: readonly ImportedTerrainTexture[],
  choice: ImportTargetChoice,
): Promise<WrittenTerrainTypes | UnwrittenModEdit> => {
  const { gameView, index } = services;
  const target = await resolveImportTarget(services, choice, near);

  if (!('fsPath' in target)) {
    return target;
  }

  if (!isInMapLoadOrder(services, target, near)) {
    return { kind: 'refused', reason: vscode.l10n.t('{0} is not in the load order of this map, which would not see the new textures', target.label) };
  }

  await index.whenReady();

  const game = await openModGame(services, target);
  const isTaken = createTerrainNameCheck(services, game.root);

  for (const texture of textures) {
    const problem = checkTerrainTypeName(texture.name, isTaken);

    if (problem) {
      return { kind: 'refused', reason: problem };
    }
  }

  const commonPath = findCommonGamePath(services, 'Terrain', near) ?? DEFAULT_TERRAIN_INI;
  const loadingFolder = findLoadingFolder(commonPath, await readModLoads(game));
  const iniPath = loadingFolder ? `${commonPath.slice(0, commonPath.lastIndexOf('/') + 1)}${textures[0].name}.ini` : commonPath;
  const iniTarget = await readCopyTarget(target, game, iniPath);

  if (typeof iniTarget === 'string') {
    return { kind: 'refused', reason: iniTarget };
  }

  const iniEdit = planTerrainBlocks(
    iniTarget,
    textures.map(({ name, classType }) => writeTerrainBlock(name, classType)),
  );
  const iniUri = vscode.Uri.parse(iniEdit.uri);
  const isIniUnsaved = iniEdit.kind === 'edit' && (await vscode.workspace.openTextDocument(iniUri)).isDirty;

  try {
    await writeTextureFiles(
      services,
      target,
      textures.flatMap(({ name, image, normal }) => [
        { gamePath: getTerrainTexturePath(getImportedTextureFile(name)), content: encodeTga(image, false) },
        ...(normal ? [{ gamePath: getTerrainNormalMapPath(getImportedTextureFile(name)), content: encodeTga(normal, false) }] : []),
      ]),
    );
  } catch (error) {
    return { kind: 'refused', reason: vscode.l10n.t('The textures could not be written into {0}: {1}', target.label, describeError(error)) };
  }
  gameView.invalidate();

  const written = await writeModEdits(
    services,
    target,
    [iniEdit],
    textures.length === 1 ? vscode.l10n.t('Import terrain texture {0}', textures[0].name) : vscode.l10n.t('Import {0} terrain textures', textures.length),
    true,
  );

  if (written !== 'applied') {
    return written.kind === 'refused'
      ? { kind: 'refused', reason: vscode.l10n.t('The textures are in {0}, but terrain.ini was not written: {1}', target.label, written.reason) }
      : written;
  }
  if (iniEdit.kind === 'edit') {
    const document = await vscode.workspace.openTextDocument(iniUri);

    if (!isIniUnsaved) {
      await document.save();
    }
    await index.readFile(iniUri);
  }
  return {
    kind: 'written',
    textures: textures.map(({ name }) => getTargetUri(target, getTerrainTexturePath(getImportedTextureFile(name)))),
    label: target.label,
    iniPath,
    isIniUnsaved,
  };
};

export interface TerrainImportMap {
  near: vscode.Uri;
  classes: readonly MapTextureClass[];
  tryEdit(edit: MapEdit): void;
  applyEdit(edit: MapEdit): void;
}

export type TerrainImportResult =
  | { kind: 'added'; names: string[]; textures: vscode.Uri[]; message: string }
  | { kind: 'failed'; message: string; isError: boolean };

export const importTerrainTypes = async (
  services: TerrainImportServices,
  map: TerrainImportMap,
  textures: readonly ImportedTerrainTexture[],
  choice: ImportTargetChoice,
): Promise<TerrainImportResult> => {
  const failed = (message: string, isError = true): TerrainImportResult => ({ kind: 'failed', message, isError });
  const names = textures.map((texture) => texture.name);
  const widths = textures.map((texture) => texture.image.width / TILE_PIXELS);
  const edit: MapEdit = {
    kind: 'batch',
    label: names.length === 1 ? vscode.l10n.t('Import texture {0}', names[0]) : vscode.l10n.t('Import {0} textures', names.length),
    edits: textures.map((texture, at) => ({ kind: 'textureClassAdd', name: texture.name, width: widths[at] })),
  };
  const refusal = describeImportRefusal(map.classes, widths);

  if (refusal) {
    return failed(refusal);
  }
  try {
    map.tryEdit(edit);
  } catch (error) {
    return failed(describeError(error));
  }

  const written = await writeTerrainTypes(services, map.near, textures, choice);

  if (written.kind === 'cancelled') {
    return failed(vscode.l10n.t('Nothing was imported'), false);
  }
  if (written.kind === 'stale') {
    return failed(vscode.l10n.t('terrain.ini changed while the import was written; nothing was written to it. Import again.'));
  }
  if (written.kind === 'refused') {
    return failed(written.reason);
  }
  try {
    map.applyEdit(edit);
  } catch (error) {
    return failed(vscode.l10n.t('The textures and terrain.ini are written, but the map did not take them: {0}', describeError(error)));
  }

  const where = vscode.l10n.t('{0} into {1}, their terrain types in {2}', names.join(', '), written.label, written.iniPath);

  return {
    kind: 'added',
    names,
    textures: written.textures,
    message: written.isIniUnsaved
      ? vscode.l10n.t('Imported {0}. terrain.ini holds changes of yours not yet saved: save it so the game reads the new types. Undo takes the textures off the map; the files stay.', where)
      : vscode.l10n.t('Imported {0}. Undo takes the textures off the map; the files stay.', where),
  };
};
