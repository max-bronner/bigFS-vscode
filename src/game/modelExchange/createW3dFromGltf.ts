import type { GltfFile } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { writeGlb } from '../../formats/gltf/writeGlb';
import { createW3dStructWriter } from '../../formats/w3d/createW3dStructWriter';
import { W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readW3dChunkTree, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { MAX_PIVOT_NAME, writeW3dHierarchy } from '../../formats/w3d/writeW3dHierarchy';
import { gltfToW3d } from './gltfToW3d';
import type { GltfReturnOptions, GltfReturnResult } from './gltfToW3d';

const leaf = (id: number, payload: Uint8Array): W3dChunkNode => ({ id, isContainer: false, payload });
const container = (id: number, children: W3dChunkNode[]): W3dChunkNode => ({ id, isContainer: true, children });

export const getW3dModelName = (stem: string): string =>
  stem
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .slice(0, MAX_PIVOT_NAME) || 'MODEL';

const createEmptyModel = (name: string): W3dChunkNode[] => {
  const hlodHeader = createW3dStructWriter().u32(0x00010000).u32(1).name(name, 16).name(name, 16).bytes();
  const levelHeader = createW3dStructWriter().u32(0).f32(0).bytes();

  return [
    writeW3dHierarchy([{ name: 'ROOTTRANSFORM', parent: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1] }], { name }),
    container(W3D_CHUNK.HLOD, [
      leaf(W3D_CHUNK.HLOD_HEADER, hlodHeader),
      container(W3D_CHUNK.HLOD_LOD_ARRAY, [leaf(W3D_CHUNK.HLOD_SUB_OBJECT_ARRAY_HEADER, levelHeader)]),
    ]),
  ];
};

const ROOT_BONE = 'ROOTTRANSFORM';

const addRootBone = ({ document, binary }: GltfFile): Uint8Array => {
  const scene = document.scenes[typeof document.scene === 'number' ? document.scene : 0];

  if (!scene || document.nodes.some((node) => typeof node.name === 'string' && node.name.toUpperCase() === ROOT_BONE)) {
    return writeGlb(document, binary);
  }
  const nodes = [...document.nodes, { name: ROOT_BONE, children: [...(scene.nodes ?? [])], extras: { bigfsPivot: 0 } }];
  const scenes = document.scenes.map((each) => (each === scene ? { ...each, nodes: [nodes.length - 1] } : each));

  return writeGlb({ ...document, nodes, scenes }, binary);
};

export const createW3dFromGltf = (
  name: string,
  bytes: Uint8Array,
  nameTexture: (image: string) => string | undefined,
  options: Pick<GltfReturnOptions, 'readBuffer' | 'takenFiles'> = {},
): GltfReturnResult => {
  const file = `${name.toLowerCase()}.w3d`;
  const read = readGltf(bytes, options.readBuffer);

  if ('error' in read) {
    return read;
  }
  const result = gltfToW3d({ model: { file, chunks: createEmptyModel(name) }, clips: [] }, addRootBone(read), () => undefined, {
    takenFiles: options.takenFiles,
    nameTexture,
  });

  if ('error' in result) {
    return result;
  }
  const files = result.files.map((each) => {
    const tree = each.file === file ? readW3dChunkTree(each.bytes) : undefined;

    if (!tree || 'error' in tree) {
      return { ...each, isNew: true };
    }
    const rank = (chunk: W3dChunkNode) => (chunk.id === W3D_CHUNK.HIERARCHY ? 0 : chunk.id === W3D_CHUNK.MESH ? 1 : 2);

    return { ...each, bytes: writeW3dChunkTree([...tree.chunks].sort((a, b) => rank(a) - rank(b))), isNew: true, isChanged: true };
  });

  return { ...result, files: [...files.filter((each) => each.file === file), ...files.filter((each) => each.file !== file)] };
};
