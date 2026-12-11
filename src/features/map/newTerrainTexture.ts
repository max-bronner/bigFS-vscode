import * as vscode from 'vscode';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { describeError } from '../../core/errors';
import { encodeTga } from '../../formats/texture/textureEncode';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { fitTerrainTexture, isTerrainTextureSide, suggestTerrainTextureSide } from '../../game/terrain/fitTerrainTexture';
import {
  checkTerrainTypeName,
  getImportedTextureFile,
  guessClassType,
  readTerrainClassType,
  suggestTerrainTypeName,
} from '../../game/terrain/terrainTypeImport';
import type { TerrainClassType } from '../../game/terrain/terrainTypeImport';
import { decodeEditableTexture } from '../../game/textureEditing/decodeEditableTexture';
import { decodePng } from '../../node/png';
import type { ImportTargetChoice } from '../../webview/map/protocol';
import { MAX_REFERENCE_TEXTURES, listClassTextures } from './findTextureEditTarget';
import type { ClassTexture, TerrainTextureFiles } from './findTextureEditTarget';
import { MAX_IMAGE_BYTES, createTerrainNameCheck, importTerrainTypes } from './importTerrainTextures';
import type { TerrainImportMap, TerrainImportResult, TerrainImportServices } from './importTerrainTextures';

export interface NewTerrainTextureHost {
  services: TerrainImportServices;
  files: TerrainTextureFiles;
  getMap(): TerrainImportMap | string;
  onAdded(result: Extract<TerrainImportResult, { kind: 'added' }>): void;
}

export interface NewTerrainTexture {
  name: string;
  classType: TerrainClassType;
  draftFolder: string;
}

const fitToTerrainTexture = (image: RgbaImage): RgbaImage =>
  fitTerrainTexture(
    image,
    image.width === image.height && isTerrainTextureSide(image.width) ? image.width : suggestTerrainTextureSide(image.width, image.height, 'scale'),
    'scale',
  );

export const saveNewTerrainTexture = async (
  host: NewTerrainTextureHost,
  texture: NewTerrainTexture,
  image: RgbaImage,
  choice: ImportTargetChoice = 'ask',
): Promise<vscode.Uri | undefined> => {
  const map = host.getMap();

  if (typeof map === 'string') {
    void vscode.window.showErrorMessage(vscode.l10n.t('{0} was not made a terrain type: {1}', texture.name, map));
    return undefined;
  }

  const result = await importTerrainTypes(host.services, map, [{ name: texture.name, classType: texture.classType, image: fitToTerrainTexture(image) }], choice);

  if (result.kind === 'failed') {
    if (result.isError) {
      void vscode.window.showErrorMessage(vscode.l10n.t('{0} was not made a terrain type: {1}', texture.name, result.message));
    }
    return undefined;
  }
  host.onAdded(result);
  void vscode.window.showInformationMessage(result.message);
  await rm(texture.draftFolder, { recursive: true, force: true }).catch(() => undefined);
  return result.textures[0];
};

interface TextureSource {
  name: string;
  image: RgbaImage;
  classType: TerrainClassType;
}

const readSource = async (uri: vscode.Uri): Promise<RgbaImage | string> => {
  const fileName = path.posix.basename(uri.path);

  try {
    const { size } = await vscode.workspace.fs.stat(uri);

    if (size > MAX_IMAGE_BYTES) {
      return vscode.l10n.t('{0} is larger than {1} MB', fileName, MAX_IMAGE_BYTES / 1024 / 1024);
    }
    return decodeEditableTexture(fileName, await vscode.workspace.fs.readFile(uri), decodePng).image;
  } catch (error) {
    return describeError(error);
  }
};

const pickSource = async (host: NewTerrainTextureHost, classTextures: readonly ClassTexture[]): Promise<TextureSource | string | undefined> => {
  const imageFile: vscode.QuickPickItem = {
    label: vscode.l10n.t('$(file-media) Image File…'),
    description: vscode.l10n.t('TGA, DDS or PNG'),
    alwaysShow: true,
  };
  const items: (vscode.QuickPickItem & { source?: ClassTexture })[] = [
    imageFile,
    ...(classTextures.length ? [{ label: vscode.l10n.t('Textures of this map'), kind: vscode.QuickPickItemKind.Separator }] : []),
    ...classTextures.map((source) => ({ label: source.name, description: path.posix.basename(source.uri.path), source })),
  ];
  const picked = await vscode.window.showQuickPick(items, {
    title: vscode.l10n.t('New Terrain Texture'),
    placeHolder: vscode.l10n.t('Start from a texture of this map, copied under a new name, or from an image file'),
  });

  if (!picked) {
    return undefined;
  }

  const uri =
    picked.source?.uri ??
    (
      await vscode.window.showOpenDialog({
        title: vscode.l10n.t('Image to Start the Terrain Texture From'),
        canSelectMany: false,
        filters: { [vscode.l10n.t('Textures')]: ['tga', 'dds', 'png'] },
        openLabel: vscode.l10n.t('Start From'),
      })
    )?.[0];

  if (!uri) {
    return undefined;
  }

  const image = await readSource(uri);

  if (typeof image === 'string') {
    return vscode.l10n.t('{0} cannot be read: {1}', path.posix.basename(uri.path), image);
  }

  const block = picked.source && (await host.files.readTerrainBlock(picked.source.name));
  const name = picked.source?.name ?? path.posix.basename(uri.path);

  return { name, image, classType: (block && readTerrainClassType(block)) ?? guessClassType(name) };
};

export const startNewTerrainTexture = async (host: NewTerrainTextureHost): Promise<void> => {
  const map = host.getMap();

  if (typeof map === 'string') {
    void vscode.window.showErrorMessage(map);
    return;
  }

  const classTextures = await listClassTextures(map.classes, host.files);
  const source = await pickSource(host, classTextures);

  if (typeof source === 'string') {
    void vscode.window.showErrorMessage(source);
    return;
  }
  if (!source) {
    return;
  }

  const { services } = host;

  await services.index.whenReady();

  const isTaken = createTerrainNameCheck(services, await services.gameView.getRoot(map.near));
  const name = await vscode.window.showInputBox({
    title: vscode.l10n.t('New Terrain Texture'),
    prompt: vscode.l10n.t('The name of the new terrain type, which its texture file takes too'),
    value: suggestTerrainTypeName(source.name, (each) => !!isTaken(each)),
    validateInput: (value) => checkTerrainTypeName(value, isTaken),
  });

  if (!name) {
    return;
  }

  const image = fitToTerrainTexture(source.image);
  const draftFolder = await mkdtemp(path.join(os.tmpdir(), 'bigfs-terrain-'));
  const draft = path.join(draftFolder, getImportedTextureFile(name));

  await writeFile(draft, encodeTga(image, false));
  if (image.width !== source.image.width || image.height !== source.image.height) {
    void vscode.window.showInformationMessage(
      vscode.l10n.t(
        '{0} is {1}×{2}; the new texture starts at {3}×{3}, as a terrain texture is square in whole tiles of 64 pixels',
        source.name,
        source.image.width,
        source.image.height,
        image.width,
      ),
    );
  }

  const texture: NewTerrainTexture = { name, classType: source.classType, draftFolder };

  await vscode.commands.executeCommand('bigfs.editTexture', vscode.Uri.file(draft), undefined, {
    references: classTextures.map((entry) => entry.uri).slice(0, MAX_REFERENCE_TEXTURES),
    writeFirstSave: (edited: RgbaImage) => saveNewTerrainTexture(host, texture, edited),
  });
};
