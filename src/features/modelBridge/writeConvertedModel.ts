import * as vscode from 'vscode';
import { describeError } from '../../core/errors';
import { toImageFileName } from '../../formats/gltf/readGltfImages';
import type { GltfImageFile } from '../../formats/gltf/readGltfImages';
import { encodeTexture, getTargetExtension } from '../../formats/texture/textureTargets';
import type { TextureTarget } from '../../formats/texture/textureTargets';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { readW3dMeshTables } from '../../formats/w3d/readW3dMeshTables';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { decodePng } from '../../node/png';
import { confirmReplacing } from '../../platform/resolveOutputUris';
import type { ConversionRun } from '../../platform/webview/openConverterDialog';

const MAX_TEXTURE_SIDE = 8192;

const getStem = (name: string) => name.replace(/\.[^.]*$/, '');
const getExtension = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

export const toTextureName = (image: string): string => `${getStem(toImageFileName(image))}.tga`;

const listModelTextures = (bytes: Uint8Array): string[] => {
  const tree = readW3dChunkTree(bytes);

  if ('error' in tree) {
    return [];
  }
  const names = new Map<string, string>();

  for (const mesh of tree.chunks.filter((chunk) => chunk.id === W3D_CHUNK.MESH)) {
    const tables = readW3dMeshTables(mesh);
    const named = [
      ...tables.textures.map((texture) => texture.name),
      ...tables.fxMaterials.flatMap((fx) => fx.properties.flatMap((property) => (property.type === 'texture' ? [String(property.value)] : []))),
    ];

    for (const name of named.filter(Boolean)) {
      names.set(name.toLowerCase(), name);
    }
  }
  return [...names.values()];
};

const decodeImage = async (image: GltfImageFile, run: ConversionRun): Promise<RgbaImage> => {
  const bytes = image.bytes!;
  const decoded = image.mimeType === 'image/png' || getExtension(image.name) === 'png' ? decodePng(bytes) : await run.decodeImage(bytes);

  if (!decoded || decoded.width > MAX_TEXTURE_SIDE || decoded.height > MAX_TEXTURE_SIDE) {
    throw new Error(decoded ? vscode.l10n.t('{0}×{1} is larger than {2} on a side', decoded.width, decoded.height, MAX_TEXTURE_SIDE) : vscode.l10n.t('No image in it'));
  }
  return decoded;
};

export interface ConvertedModel {
  source: string;
  target: vscode.Uri;
  files: readonly { file: string; bytes: Uint8Array }[];
  findings: readonly string[];
  images: readonly GltfImageFile[];
  textureTarget: TextureTarget | undefined;
  written: Set<string>;
  isReadOnly(uri: vscode.Uri): boolean;
  run: ConversionRun;
}

export const writeConvertedModel = async (model: ConvertedModel): Promise<void | 'skipped'> => {
  const { source, target, run, written } = model;
  const folder = vscode.Uri.joinPath(target, '..');
  const getKey = (uri: vscode.Uri) => uri.toString().toLowerCase();
  const isProtected = (uri: vscode.Uri) => {
    const isReadOnly = model.isReadOnly(uri);

    if (isReadOnly) {
      run.log(vscode.l10n.t('{0}: {1} is read-only and stays as it is', source, uri.path.slice(uri.path.lastIndexOf('/') + 1)), true);
    }
    return isReadOnly;
  };

  if (isProtected(target)) {
    return 'skipped';
  }
  const [main, ...clips] = model.files;
  const extension = model.textureTarget ? getTargetExtension(model.textureTarget) : undefined;
  const textures = (extension ? listModelTextures(main.bytes) : []).flatMap((texture) => {
    const stem = getStem(toImageFileName(texture));
    const image = model.images.find((each) => getStem(each.name).toLowerCase() === stem.toLowerCase() && each.bytes);

    if (!image) {
      run.log(vscode.l10n.t('{0}: no image of the model is the texture {1}; the game needs it in the mod', source, texture), true);
      return [];
    }
    return [{ uri: vscode.Uri.joinPath(folder, `${stem}.${extension}`), image }];
  });
  const others = [
    ...clips.map((clip) => ({ uri: vscode.Uri.joinPath(folder, clip.file), bytes: clip.bytes, image: undefined })),
    ...textures.map((texture) => ({ ...texture, bytes: undefined })),
  ].filter((each) => !isProtected(each.uri));

  if (!(await confirmReplacing(others.map((each) => each.uri).filter((uri) => !written.has(getKey(uri)))))) {
    run.log(vscode.l10n.t('{0}: nothing written, so the files there stay', source), true);
    return 'skipped';
  }
  const write = async (uri: vscode.Uri, bytes: Uint8Array) => {
    await vscode.workspace.fs.writeFile(uri, bytes);
    written.add(getKey(uri));
  };
  let count = 0;

  await write(target, main.bytes);
  for (const line of model.findings) {
    run.log(`${source}: ${line}`);
  }
  for (const { uri, bytes, image } of others) {
    const name = uri.path.slice(uri.path.lastIndexOf('/') + 1);

    try {
      await write(uri, bytes ?? encodeTexture(await decodeImage(image!, run), model.textureTarget!, true));
    } catch (error) {
      run.log(`${source}: ${name}: ${describeError(error)}`, true);
      continue;
    }
    count++;
    if (image) {
      run.log(`${source} → ${name}`);
    }
  }
  run.log(vscode.l10n.t('{0} → {1} with {2} more files', source, target.path.slice(target.path.lastIndexOf('/') + 1), count));
};
