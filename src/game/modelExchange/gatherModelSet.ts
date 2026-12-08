import { readW3dAssetEntries } from '../../formats/asset/readW3dAssetEntries';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dObjectName } from '../../formats/w3d/w3dChunkNames';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { readFxText } from '../../formats/w3d/resolveFxColours';
import { readW3dHeader } from '../../formats/w3d/readW3dHeader';
import type { W3dHeader } from '../../formats/w3d/readW3dHeader';
import { listRigCandidates } from '../objects/findRelatedModels';

export interface ModelSetClip {
  file: string;
  clip: string;
}

export interface ModelSetTexture {
  name: string;
  file: string;
}

export interface ModelSet {
  model: string;
  skeleton?: string;
  hasOwnSkeleton: boolean;
  clips: ModelSetClip[];
  siblings: string[];
  textures: ModelSetTexture[];
  missingTextures: string[];
}

export interface ModelSetSources {
  listNames(): Promise<ReadonlySet<string>>;
  readFile(file: string): Promise<Uint8Array | undefined>;
}

const MAX_CANDIDATES = 512;
const TEXTURE_FILE = /\.(tga|dds)$/i;

const readHeader = (bytes: Uint8Array | undefined): W3dHeader | undefined => {
  try {
    return bytes && readW3dHeader(bytes);
  } catch {
    return undefined;
  }
};

const readClipName = (bytes: Uint8Array): string | undefined => {
  const tree = readW3dChunkTree(bytes);

  if ('error' in tree) {
    return undefined;
  }
  const animation = tree.chunks.find(
    (chunk) => chunk.id === W3D_CHUNK.ANIMATION || chunk.id === W3D_CHUNK.COMPRESSED_ANIMATION,
  );

  return animation && readW3dObjectName(animation);
};

const hasHierarchy = (bytes: Uint8Array): boolean => {
  const tree = readW3dChunkTree(bytes);

  return !('error' in tree) && tree.chunks.some((chunk) => chunk.id === W3D_CHUNK.HIERARCHY);
};

const readNormalMapNames = (bytes: Uint8Array): string[] => {
  const tree = readW3dChunkTree(bytes);

  if ('error' in tree) {
    return [];
  }
  return tree.chunks
    .filter((chunk) => chunk.id === W3D_CHUNK.MESH && chunk.isContainer)
    .flatMap((chunk) => (chunk.isContainer ? readMeshMaterials(readChunks(writeW3dChunkTree(chunk.children))).fxMaterials : []))
    .flatMap((material) => readFxText(material, 'normalmap')?.toLowerCase() ?? []);
};

const readTextureNames = (bytes: Uint8Array): string[] => {
  try {
    const names = [...readW3dAssetEntries(bytes).references.flatMap((reference) => reference.names), ...readNormalMapNames(bytes)];

    return [...new Map(names.filter((name) => TEXTURE_FILE.test(name)).map((name) => [name.toLowerCase(), name])).values()];
  } catch {
    return [];
  }
};

export const gatherModelSet = async (
  openedFile: string,
  opened: Uint8Array,
  sources: ModelSetSources,
): Promise<ModelSet> => {
  const header = readHeader(opened);
  const hierarchy = header?.hierarchy?.toLowerCase();
  const names = await sources.listNames();
  const files = new Map<string, Uint8Array>([[openedFile, opened]]);
  const models: string[] = header?.kind === 'model' ? [openedFile] : [];
  const clips: ModelSetClip[] = [];
  let skeleton = header?.kind === 'skeleton' ? openedFile : undefined;

  if (header?.kind === 'animation') {
    const clip = readClipName(opened);

    if (clip) {
      clips.push({ file: openedFile, clip });
    }
  }
  if (hierarchy) {
    const w3dNames = [...names].filter((name) => name.endsWith('.w3d'));
    const candidates = listRigCandidates(hierarchy, openedFile, w3dNames)
      .filter((name) => names.has(name))
      .slice(0, MAX_CANDIDATES);

    for (const file of candidates) {
      const bytes = await sources.readFile(file);
      const found = readHeader(bytes);

      if (!bytes || !found || found.hierarchy?.toLowerCase() !== hierarchy) {
        continue;
      }
      files.set(file, bytes);
      if (found.kind === 'model') {
        models.push(file);
      } else if (found.kind === 'skeleton') {
        skeleton = file === `${hierarchy}.w3d` || !skeleton ? file : skeleton;
      } else if (found.kind === 'animation') {
        const clip = readClipName(bytes);

        if (clip) {
          clips.push({ file, clip });
        }
      }
    }
  }
  const model = models[0] ?? openedFile;
  const modelBytes = files.get(model) ?? opened;
  const hasOwnSkeleton = models.length > 0 && hasHierarchy(modelBytes);
  const siblings = models.filter((file) => file !== model);
  const textureNames = [model, ...siblings].flatMap((file) => readTextureNames(files.get(file)!));
  const textures: ModelSetTexture[] = [];
  const missingTextures: string[] = [];

  for (const name of new Map(textureNames.map((each) => [each.toLowerCase(), each])).values()) {
    const stem = name.toLowerCase().replace(TEXTURE_FILE, '');
    const file = [`${stem}.dds`, `${stem}.tga`].find((candidate) => names.has(candidate));

    if (file) {
      textures.push({ name, file });
    } else {
      missingTextures.push(name);
    }
  }

  return {
    model,
    skeleton: hasOwnSkeleton || skeleton === model ? undefined : skeleton,
    hasOwnSkeleton,
    clips: clips.sort((a, b) => a.file.localeCompare(b.file)),
    siblings,
    textures,
    missingTextures,
  };
};
