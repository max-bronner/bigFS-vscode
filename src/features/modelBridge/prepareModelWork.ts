import path from 'path';
import type { Uri } from 'vscode';
import { decodeTexture } from '../../formats/texture/textureTools';
import { decompressEar, isEarWrapped } from '../../formats/refpack/refpack';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { gatherModelSet } from '../../game/modelExchange/gatherModelSet';
import type { ModelSet } from '../../game/modelExchange/gatherModelSet';
import type { W3dOriginalSet } from '../../game/modelExchange/gltfToW3d';
import type { W3dSourceFile } from '../../game/modelExchange/readW3dExchange';
import { w3dToGltf } from '../../game/modelExchange/w3dToGltf';
import type { ModelSidecar, W3dGltfExport } from '../../game/modelExchange/w3dToGltf';
import { createModelWorkFolder } from '../../node/modelWorkFolder';
import { encodePng } from '../../node/png';
import { writeFileAtomically } from '../../node/writeFileAtomically';
import type { GameViewModel } from '../../services/archives/gameViewModel';
import type { EntryLocator } from '../../services/entryLocator';
import { describeError } from '../../core/errors';
import { l10n } from '../../core/l10n';

export type WorkFileRole = 'model' | 'skeleton' | 'clip' | 'texture';

export interface WorkFile {
  file: string;
  gamePath: string;
  role: WorkFileRole;
  bytes: Uint8Array;
  image?: { name: string; bytes: Uint8Array };
}

export interface ModelWork {
  set: ModelSet;
  work: string;
  out: string;
  glb: string;
  sidecarPath: string;
  sidecar: ModelSidecar;
  exported: W3dGltfExport;
  files: WorkFile[];
  originals: W3dOriginalSet;
  nameImage(texture: string): string | undefined;
  notes: string[];
  gameFiles: ReadonlySet<string>;
}

export const getModelGamePath = (file: string): string => `art/w3d/${file.replace(/^\.+/, '').slice(0, 2)}/${file}`;

const unwrap = (bytes: Uint8Array) => (isEarWrapped(bytes) ? decompressEar(bytes) : bytes);

const toSource = (file: WorkFile | undefined): W3dSourceFile | undefined => {
  const tree = file && readW3dChunkTree(file.bytes);

  return file && tree && !('error' in tree) ? { file: file.file, chunks: tree.chunks } : undefined;
};

const getImageName = (texture: string) => `${texture.replace(/\.[^.]*$/, '')}.png`;

export const getWorkFileStem = (model: string): string =>
  model
    .replace(/\.w3d$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_')
    .replace(/^\./, '_') || 'model';

export type FindEditedFile = (modelGamePath: string, file: string) => { content: Uint8Array | undefined } | undefined;

export const prepareModelWork = async (
  uri: Uri,
  openedFile: string,
  opened: Uint8Array,
  gameView: GameViewModel,
  locator: EntryLocator,
  findEdited: FindEditedFile = () => undefined,
): Promise<ModelWork> => {
  const names = await gameView.getNames(uri);
  const gamePathOf = (file: string) => names.get(file)?.path ?? getModelGamePath(file);
  const modelGamePath = gamePathOf(openedFile);
  const editedModel = findEdited(modelGamePath, openedFile)?.content;
  const start = editedModel ? unwrap(editedModel) : opened;
  const read = new Map<string, Uint8Array>([[openedFile, start]]);
  const readFile = async (file: string) => {
    if (!read.has(file)) {
      const edited = findEdited(modelGamePath, file);
      const bytes = edited?.content ?? (await locator.read(file, uri).catch(() => undefined));

      if (bytes) {
        read.set(file, unwrap(bytes));
      }
    }
    return read.get(file);
  };
  const set = await gatherModelSet(openedFile, start, { listNames: async () => new Set(names.keys()), readFile });
  const files: WorkFile[] = [];
  const notes: string[] = [];
  const add = async (file: string, role: WorkFileRole) => {
    const bytes = await readFile(file);

    if (bytes) {
      files.push({ file, gamePath: gamePathOf(file), role, bytes });
    }
  };

  await add(set.model, 'model');
  if (set.skeleton) {
    await add(set.skeleton, 'skeleton');
  }
  for (const clip of set.clips) {
    await add(clip.file, 'clip');
  }
  for (const texture of set.textures) {
    await add(texture.file, 'texture');
  }
  const originals: W3dOriginalSet = {
    model: toSource(files.find((file) => file.role === 'model'))!,
    skeleton: toSource(files.find((file) => file.role === 'skeleton')),
    clips: files.filter((file) => file.role === 'clip').flatMap((file) => toSource(file) ?? []),
  };

  if (!originals.model) {
    throw new Error(l10n.t('{0} is not a W3D file the chunk reader can read', set.model));
  }
  const textureFiles = new Map(set.textures.map((texture) => [texture.name.toLowerCase(), texture.file]));
  const nameImage = (texture: string) => {
    const file = textureFiles.get(texture.toLowerCase());

    return file ? getImageName(file) : undefined;
  };
  const exported = w3dToGltf(originals.model, originals.skeleton, originals.clips, nameImage);
  const { work, out } = await createModelWorkFolder();
  const stem = getWorkFileStem(set.model);
  const glb = path.join(work, `${stem}.glb`);
  const sidecarPath = path.join(work, `${stem}.bigfs.json`);

  await writeFileAtomically(glb, exported.glb);
  await writeFileAtomically(sidecarPath, new TextEncoder().encode(JSON.stringify(exported.sidecar, null, 2)));
  for (const file of files.filter((each) => each.role === 'texture')) {
    try {
      const decoded = decodeTexture(file.file, file.bytes);
      const image = { name: getImageName(file.file), bytes: encodePng(decoded.levels[0]) };

      await writeFileAtomically(path.join(work, image.name), image.bytes);
      file.image = image;
    } catch (error) {
      notes.push(l10n.t('{0} could not be shown as a PNG: {1}', file.file, describeError(error)));
    }
  }
  if (set.missingTextures.length) {
    notes.push(l10n.t('No file answers these textures, so they show untextured: {0}', set.missingTextures.join(', ')));
  }
  return {
    set,
    work,
    out,
    glb,
    sidecarPath,
    sidecar: exported.sidecar,
    exported,
    files,
    originals,
    nameImage,
    notes: [...exported.sidecar.notes, ...notes],
    gameFiles: new Set(names.keys()),
  };
};
