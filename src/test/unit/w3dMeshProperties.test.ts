import * as assert from 'assert';
import { getCollisionTypes, parseMeshUserText } from '../../formats/w3d/w3dMeshProperties';
import { parseW3d } from '../../formats/w3d/w3dTools';
import { buildChunk, concatBytes, encodeFloats, encodeName, meshHeader, triangle } from './w3dSynth';

const buildMesh = (attributes: number, userText?: Uint8Array) =>
  buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader('BODY', 'UNIT', attributes)),
      buildChunk(0x002, encodeFloats(0, 0, 0, 1, 0, 0, 0, 1, 0)),
      buildChunk(0x020, triangle(0, 1, 2)),
      ...(userText ? [buildChunk(0x00c, userText)] : []),
    ),
    true,
  );

suite('W3D mesh properties', () => {
  test('the collision bits of the attribute word give their types, and the other bits none', () => {
    assert.deepStrictEqual(getCollisionTypes(0x110), ['physical', 'vehicle']);
    assert.deepStrictEqual(getCollisionTypes(0x170), ['physical', 'projectile', 'vis', 'vehicle']);
    assert.deepStrictEqual(getCollisionTypes(0xb0), ['physical', 'projectile', 'camera']);
    assert.deepStrictEqual(getCollisionTypes(0xb000), []);
  });

  test('user text reads Key=Value lines up to its NUL and keeps a line without a key whole', () => {
    const text = encodeName('Mass=5\r\nEllasticity = 0.1\n\nartist note\nLOD=2', 80);

    assert.deepStrictEqual(parseMeshUserText(text), [
      { key: 'Mass', value: '5' },
      { key: 'Ellasticity', value: '0.1' },
      { key: '', value: 'artist note' },
      { key: 'LOD', value: '2' },
    ]);
    assert.deepStrictEqual(parseMeshUserText(new Uint8Array(4)), []);
  });

  test('a parsed mesh carries its collision types and user text, and a mesh with none carries none', () => {
    const [carrying] = parseW3d(buildMesh(0x110, encodeName('Phantom=1', 16))).meshes;
    const [plain] = parseW3d(buildMesh(0x1000)).meshes;

    assert.deepStrictEqual(carrying.collisionTypes, ['physical', 'vehicle']);
    assert.deepStrictEqual(carrying.userText, [{ key: 'Phantom', value: '1' }]);
    assert.strictEqual(plain.collisionTypes, undefined);
    assert.strictEqual(plain.userText, undefined);
  });
});
