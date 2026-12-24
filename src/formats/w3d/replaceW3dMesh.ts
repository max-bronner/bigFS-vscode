import { W3D_CHUNK } from './w3dChunkIds';
import { readW3dNameFields } from './w3dChunkNames';
import type { W3dChunkNode } from './w3dChunkTree';

export const replaceW3dMesh = (
  chunks: readonly W3dChunkNode[],
  container: string,
  mesh: string,
  edit: (mesh: W3dChunkNode) => W3dChunkNode | undefined,
): W3dChunkNode[] | undefined => {
  const at = chunks.findIndex((chunk) => {
    const [containerName, meshName] = readW3dNameFields(chunk).map((field) => field.name.toLowerCase());

    return chunk.id === W3D_CHUNK.MESH && containerName === container.toLowerCase() && meshName === mesh.toLowerCase();
  });
  const edited = at >= 0 ? edit(chunks[at]) : undefined;

  return edited && chunks.map((chunk, index) => (index === at ? edited : chunk));
};
