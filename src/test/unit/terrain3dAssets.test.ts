import * as assert from 'assert';
import { sendNamedTextures, sendTerrainAssets } from '../../features/map/terrainAssets';
import { parseMap, writeMap } from '../../formats/map/mapFile';
import { getTerrainNormalMapPath } from '../../game/terrain/terrainTexture';
import type { TerrainAssetMessage, TerrainTextureMessage, WaterSettingsMessage } from '../../webview/map/protocol';
import {
  buildEnvironmentPayload,
  buildGlobalLightingPayload,
  buildRiverPayload,
  buildTerrainMap,
} from './mapSynth';
import { SHOWCASE_LIGHTS, buildTerrainShowcase } from './terrainShowcase';
import { describeShadowColour } from '../../webview/map/lightingSection';

suite('3D terrain assets', () => {
  suite('RiverAreas', () => {
    test('reads each river with its textures, tint, height and cross-sections; the map writes back unchanged', () => {
      const payload = buildRiverPayload([
        {
          name: 'Anduin',
          height: 42,
          lines: [[[0, 0], [0, 30]], [[50, 5], [55, 35]]],
          additive: true,
          textures: ['TWWater01.tga', 'Noise0000.tga', 'TWAlphaEdge.tga', 'Bubbles.tga'],
          color: [10, 20, 30],
          alpha: 0.75,
        },
      ]);
      const bytes = buildTerrainMap(2, 2, [], [{ name: 'RiverAreas', version: 2, payload }]);
      const map = parseMap(bytes);
      const [river] = map.rivers ?? [];

      assert.deepStrictEqual(map.problems, []);
      assert.strictEqual(river.name, 'Anduin');
      assert.strictEqual(river.height, 42);
      assert.strictEqual(river.additiveBlend, true);
      assert.deepStrictEqual(
        [river.riverTexture, river.noiseTexture, river.alphaEdgeTexture, river.sparkleTexture],
        ['TWWater01.tga', 'Noise0000.tga', 'TWAlphaEdge.tga', 'Bubbles.tga'],
      );
      assert.deepStrictEqual(river.color, [10, 20, 30]);
      assert.deepStrictEqual(river.lines[1], { a: [50, 5], b: [55, 35] });
      assert.deepStrictEqual(writeMap(map), bytes);
    });

    test('version 3, a count the bytes cannot hold or a flag that is not 0 or 1 fails with a message', () => {
      const river = { name: 'R', height: 1, lines: [[[0, 0], [0, 1]], [[1, 0], [1, 1]]] as [[number, number], [number, number]][] };
      const cases: [number, Uint8Array, RegExp][] = [
        [3, buildRiverPayload([river]), /version 3/],
        [2, buildRiverPayload([river], 1000), /1000 areas cannot fit/],
        [2, buildRiverPayload([{ ...river, lineCount: 99999 }]), /99999 cross-sections cannot fit/],
      ];

      for (const [version, payload, message] of cases) {
        const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'RiverAreas', version, payload }]));

        assert.strictEqual(map.rivers, undefined);
        assert.match(map.problems.join(), message);
      }
    });
  });

  suite('EnvironmentData', () => {
    test('version 3 carries the water limits, version 2 does not; both name the macro and cloud textures', () => {
      const read = (version: number) =>
        parseMap(
          buildTerrainMap(2, 2, [], [
            {
              name: 'EnvironmentData',
              version,
              payload: buildEnvironmentPayload({ maxAlphaDepth: 12, deepAlpha: 0.5, stretched: 1, macro: 'TSNoise.tga', cloud: 'TSCloud.tga' }, version),
            },
          ]),
        ).environment;

      assert.deepStrictEqual(read(3), {
        waterMaxAlphaDepth: 12,
        deepWaterAlpha: 0.5,
        isMacroTextureStretched: true,
        macroTexture: 'TSNoise.tga',
        cloudTexture: 'TSCloud.tga',
      });
      assert.strictEqual(read(2)?.waterMaxAlphaDepth, undefined);
      assert.strictEqual(read(2)?.cloudTexture, 'TSCloud.tga');
    });

    test('a stretch byte that is not 0 or 1, bytes left over or another version fails with a message', () => {
      const cases: [number, Uint8Array, RegExp][] = [
        [3, buildEnvironmentPayload({ stretched: 2 }), /stretch byte 2/],
        [3, Uint8Array.from([...buildEnvironmentPayload({}), 7]), /1 bytes left/],
        [4, buildEnvironmentPayload({}), /version 4/],
      ];

      for (const [version, payload, message] of cases) {
        const map = parseMap(buildTerrainMap(2, 2, [], [{ name: 'EnvironmentData', version, payload }]));

        assert.strictEqual(map.environment, undefined);
        assert.match(map.problems.join(), message);
      }
    });
  });

  test("GlobalLighting's overbright follows the rigs at versions 7 and 8, the shadow colour after it, and the no-cloud factor at 8", () => {
    const read = (version: number) =>
      parseMap(buildTerrainMap(2, 2, [], [
        { name: 'GlobalLighting', version, payload: buildGlobalLightingPayload(3, SHOWCASE_LIGHTS, version, 2, [0.25, 0.5, 0.75], [], 0xffa0b0c0) },
      ])).lighting;

    assert.strictEqual(read(8)?.overbright, 2);
    assert.deepStrictEqual(read(8)?.noCloudFactor, [0.25, 0.5, 0.75]);
    assert.strictEqual(read(7)?.overbright, 2);
    assert.strictEqual(read(7)?.noCloudFactor, undefined);
    assert.strictEqual(read(6)?.overbright, undefined);
    assert.strictEqual(read(8)?.timeOfDay, 3);
    assert.strictEqual(read(8)?.shadowColor, 0xffa0b0c0);
    assert.strictEqual(read(7)?.shadowColor, 0xffa0b0c0);
    assert.strictEqual(read(6)?.shadowColor, undefined);
    assert.strictEqual(describeShadowColour(0x7fa0b0c0), '#a0b0c0, alpha 127');
  });

  test("a terrain texture's normal map is its stem with _nrm, a TGA beside it", () => {
    assert.strictEqual(getTerrainNormalMapPath('TDirt_Rhu01.tga'), 'art/terrain/TDirt_Rhu01_nrm.tga');
    assert.strictEqual(getTerrainNormalMapPath('art\\terrain\\TGrass.dds'), 'art/terrain/TGrass_nrm.tga');
  });

  test('a named texture is found by its stem with each texture extension, in order, or says why not', async () => {
    const reads: string[] = [];
    const sent: TerrainAssetMessage[] = [];

    await sendNamedTextures(
      ['WtrEnv_Gen.dds', 'Missing.tga'],
      {
        readTerrainBlock: async () => undefined,
        readFile: async (path) => {
          reads.push(path);
          return path === 'wtrenv_gen.tga' ? Buffer.from([4, 5]) : undefined;
        },
      },
      (message) => sent.push(message),
    );

    assert.deepStrictEqual(reads.slice(0, 2), ['wtrenv_gen.dds', 'wtrenv_gen.tga']);
    assert.deepStrictEqual(
      sent.map(({ name, path, missing }) => [name, path, missing]),
      [
        ['wtrenv_gen.dds', 'wtrenv_gen.tga', undefined],
        ['missing.tga', undefined, 'Missing.tga is not in the load order'],
      ],
    );
    assert.strictEqual(sent[0].bytes?.constructor, Uint8Array);
  });

  suite('the showcase map', () => {
    test('parses whole: heights, blend tiles with both layers and cliffs, water, a river, lights and environment', () => {
      const map = parseMap(buildTerrainShowcase().bytes);

      assert.deepStrictEqual(map.problems, []);
      assert.strictEqual(map.blendTiles?.textureClasses.length, 3);
      assert.ok(map.blendTiles!.extraBlends.some(Boolean), 'the extra blend layer is used');
      assert.ok(map.blendTiles!.cliffs.some(Boolean), 'cliff records are used');
      assert.strictEqual(map.standingWater?.[0].fxShader, 'wtr_Show.w3d');
      assert.strictEqual(map.rivers?.length, 1);
      assert.strictEqual(map.lighting?.overbright, 2);
      assert.strictEqual(map.environment?.cloudTexture, 'TSShowCloud.tga');
    });

    test('every asset it names is found: class textures, the rock normal map, the material and its textures, the sky', async () => {
      const showcase = buildTerrainShowcase();
      const sent: unknown[] = [];

      await sendTerrainAssets(parseMap(showcase.bytes), showcase.sources, (message) => sent.push(message));

      const classes = sent.filter((message): message is TerrainTextureMessage => (message as { kind: string }).kind === 'terrainTexture');
      const [settings] = sent.filter((message): message is WaterSettingsMessage => (message as { kind: string }).kind === 'waterSettings');
      const assets = sent.filter((message): message is TerrainAssetMessage => (message as { kind: string }).kind === 'terrainAsset');

      assert.deepStrictEqual(classes.map(({ path, missing }) => [path, missing]), [
        ['art/terrain/TShowGrass.tga', undefined],
        ['art/terrain/TShowRock.tga', undefined],
        ['art/terrain/TShowSand.tga', undefined],
      ]);
      assert.deepStrictEqual(classes.map(({ normalPath }) => normalPath), [undefined, 'art/terrain/TShowRock_nrm.tga', undefined]);
      assert.deepStrictEqual(settings.problems, []);
      assert.deepStrictEqual(settings.sets.map(({ name }) => name), ['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT']);
      assert.strictEqual(settings.materials[0].fxShader, 'wtr_show.w3d');
      assert.strictEqual(settings.materials[0].material.params?.reflectionStrength, Math.fround(0.6));
      assert.strictEqual(settings.materials[0].material.envTexture, 'WtrEnvShow.tga');
      assert.deepStrictEqual(assets.filter(({ missing }) => missing), []);
      assert.deepStrictEqual(
        assets.map(({ name }) => name),
        [
          'tsshowcloud.tga', 'tsshowmacro.tga', 'wtrenvshow.tga', 'waterbumpshow.tga', 'waveshow.tga',
          'twwatershow.tga', 'noiseshow.tga', 'twalphaedgeshow.tga', 'sparkleshow.tga', 'skyshow.tga',
        ],
      );
    });
  });
});
