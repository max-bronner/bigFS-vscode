import * as assert from 'assert';
import { applyMapEdit } from '../../formats/map/mapEdit';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { BORDER, CLIFF, WET, type MapGround } from '../../formats/map/mapGround';
import { PREVIEW_SIZE, encodeMapPreview, renderMapPreview } from '../../formats/map/mapPreview';
import { getMapStringKey, readMapStrings, writeMapStrings } from '../../formats/map/mapStrings';
import { decodeTga } from '../../formats/texture/textureTools';
import { buildMap } from './mapSynth';

const buildGround = (columns: number, rows: number, flags: Record<number, number> = {}, border = 0): MapGround => ({
  columns,
  rows,
  border,
  flags: Uint8Array.from({ length: columns * rows }, (_, at) => flags[at] ?? 0),
  playable: [[columns * 10, rows * 10]],
  getHeight: () => 0,
  getCell: () => -1,
  getEdgeDistance: () => 0,
});

suite('Map settings', () => {
  test('the name and description go into map.str as Map:<Key> and its /Desc, in the shipped files\' form', () => {
    const text = writeMapStrings(undefined, 'Map:MyMap', { name: 'My "big" map', description: 'Two rivers\nand a ford' });

    assert.strictEqual(text, 'Map:MyMap\r\n"My \\"big\\" map"\r\nEND\r\n\r\nMap:MyMap/Desc\r\n"Two rivers\\nand a ford"\r\nEND\r\n');
    assert.deepStrictEqual(readMapStrings(text, 'map:mymap'), { name: 'My "big" map', description: 'Two rivers\nand a ford' });
  });

  test('a map.str with script strings keeps them, its records of the map rewritten where they stand', () => {
    const before = 'SCRIPT:Intro\r\n"Hold the ford"\r\nEND\r\n\r\nMAP:MyMap\r\n"Old"\r\nEND\r\n';
    const after = writeMapStrings(before, 'Map:MyMap', { name: 'New', description: 'Shown below' });

    assert.strictEqual(after, 'SCRIPT:Intro\r\n"Hold the ford"\r\nEND\r\n\r\nMap:MyMap\r\n"New"\r\nEND\r\n\r\nMap:MyMap/Desc\r\n"Shown below"\r\nEND\r\n');
    assert.strictEqual(writeMapStrings(after, 'Map:MyMap', { name: 'New', description: '' }), 'SCRIPT:Intro\r\n"Hold the ford"\r\nEND\r\n\r\nMap:MyMap\r\n"New"\r\nEND\r\n\r\n');
  });

  test('the label is the one WorldInfo names, else Map: and the file name without spaces', () => {
    assert.strictEqual(getMapStringKey('MAP:Fords', 'map mp fords'), 'MAP:Fords');
    assert.strictEqual(getMapStringKey('', 'map mp my map'), 'Map:mapmpmymap');
    assert.strictEqual(getMapStringKey('Fords', '...'), 'Map:UserMap');
  });

  test('weather, a camera limit and the time of day edit only their bytes and read back', () => {
    const map = parseMap(buildMap());
    const after = parseMap(
      writeMap(
        applyMapEdit(map, {
          kind: 'batch',
          edits: [
            { kind: 'property', owner: 'world', key: 'weather', value: { type: 'int', value: 1 } },
            { kind: 'property', owner: 'world', key: 'cameraGroundMaxHeight', value: { type: 'real', value: 420 } },
            { kind: 'timeOfDay', value: 4 },
          ],
        }),
      ),
    );

    assert.deepStrictEqual(
      after.worldInfo!.entries.map(({ key, value }) => [key, value.value]),
      [
        ['mapName', 'Fords'],
        ['weather', 1],
        ['cameraGroundMaxHeight', 420],
      ],
    );
    assert.strictEqual(after.lighting!.timeOfDay, 4);
    assert.deepStrictEqual(after.objects.map((object) => object.template), map.objects.map((object) => object.template));
  });

  test('the preview is a 128 by 128 32-bit TGA, rows bottom up, with the TGA 2.0 footer, as the shipped ones', () => {
    const image = renderMapPreview(buildGround(4, 4, { 12: CLIFF }));
    const tga = encodeMapPreview(image);
    const view = new DataView(tga.buffer, tga.byteOffset, tga.byteLength);

    assert.strictEqual(tga.length, 18 + PREVIEW_SIZE * PREVIEW_SIZE * 4 + 26);
    assert.deepStrictEqual([tga[0], tga[1], tga[2]], [0, 0, 2]);
    assert.deepStrictEqual([view.getUint16(12, true), view.getUint16(14, true), tga[16], tga[17]], [128, 128, 32, 8]);
    assert.strictEqual(Buffer.from(tga.subarray(tga.length - 18)).toString('latin1'), 'TRUEVISION-XFILE.\0');
    const decoded = decodeTga(tga);

    assert.strictEqual(decoded.format, 'TGA 32-bit');
    assert.deepStrictEqual(Buffer.from(decoded.levels[0].pixels), Buffer.from(image.pixels));
  });

  test('water is filled and outlined and cliffs drawn, north at the top, inside the border', () => {
    const ground = buildGround(6, 6, { [1 * 6 + 1]: WET, [4 * 6 + 4]: CLIFF, 0: BORDER | WET }, 1);
    const { pixels } = renderMapPreview(ground);
    const alphaAt = (x: number, y: number) => pixels[(y * PREVIEW_SIZE + x) * 4 + 3];

    assert.deepStrictEqual(Array.from(pixels.subarray(0, 3)), [76, 44, 1]);
    assert.strictEqual(alphaAt(0, PREVIEW_SIZE - 1), 230);
    assert.strictEqual(alphaAt(PREVIEW_SIZE - 1, 0), 200);
    assert.strictEqual(alphaAt(64, 64), 0);
  });
});
