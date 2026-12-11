import { buildChunk, concatBytes, encodeFloats, encodeName, encodeUints, meshHeader, triangle } from './w3dSynth';

export type FxProperty = [type: number, name: string, value: Uint8Array];

export const fxText = (text: string) => concatBytes(encodeUints(text.length + 1), encodeName(text, text.length + 1));

export const fxMaterials = (effect: string, ...properties: FxProperty[]) => {
  const header = new Uint8Array(37);

  header[0] = 1;
  header.set(encodeName(effect, 32), 1);
  return buildChunk(
    0x050,
    buildChunk(
      0x051,
      concatBytes(
        buildChunk(0x052, header),
        ...properties.map(([type, name, value]) =>
          buildChunk(0x053, concatBytes(encodeUints(type, name.length + 1), encodeName(name, name.length + 1), value)),
        ),
      ),
      true,
    ),
    true,
  );
};

export const textureTable = (name: string) =>
  buildChunk(0x030, buildChunk(0x031, buildChunk(0x032, encodeName(name, name.length + 1)), true), true);

export const triangleMesh = (meshName: string, material: Uint8Array, isShader: boolean) =>
  buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader(meshName, 'UNIT')),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
      buildChunk(0x003, encodeFloats(0, 0, 1, 0, 0, 1, 0, 0, 1)),
      buildChunk(0x020, triangle(0, 1, 2)),
      material,
      buildChunk(
        0x038,
        concatBytes(
          ...(isShader ? [buildChunk(0x03f, encodeUints(0))] : []),
          buildChunk(
            0x048,
            concatBytes(...(isShader ? [] : [buildChunk(0x049, encodeUints(0))]), buildChunk(0x04a, encodeFloats(0, 0, 1, 0, 0, 1))),
            true,
          ),
        ),
        true,
      ),
    ),
    true,
  );

export const normalMappedModel = (diffuse: string, normalMap: string) =>
  triangleMesh(
    'BODY',
    fxMaterials('NormalMapped.fx', [1, 'DiffuseTexture', fxText(diffuse)], [1, 'NormalMap', fxText(normalMap)], [2, 'BumpScale', encodeFloats(1)]),
    true,
  );

export const plainModel = (texture: string) => triangleMesh('BODY', textureTable(texture), false);
