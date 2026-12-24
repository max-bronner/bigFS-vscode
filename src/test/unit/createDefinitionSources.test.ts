import './provideRetailUsage';
import * as assert from 'assert';
import { encodeTga } from '../../formats/texture/textureEncode';
import { createDefinitionSources } from '../../game/mapgen/catalogue/createDefinitionSources';
import { readLoadOrderCatalogue } from '../../game/mapgen/catalogue/readLoadOrderCatalogue';
import { resolveGroundSets } from '../../game/mapgen/world/groundSets';

const paint = (colour: readonly number[]) => Buffer.from(encodeTga({ width: 16, height: 16, pixels: Uint8Array.from(Array.from({ length: 256 }, () => [...colour, 255]).flat()) }, true));

suite('createDefinitionSources', () => {
  test('reads a catalogue whose colours keep a pale variant out of the grass', async () => {
    const [shipped] = resolveGroundSets(['temperate']);
    const names = shipped.grass.map(([name]) => name);
    const pale = names[1];
    const terrain = new Map(names.map((name) => [name.toLowerCase(), [`Terrain ${name}`, `  Texture = ${name}.tga`, '  Class = GRASS', 'End']]));
    const textures = new Map(names.map((name) => [`${name}.tga`.toLowerCase(), paint(name === pale ? [190, 170, 130] : [60, 70, 30])]));
    const readFile = async (path: string) => textures.get(path.slice(path.lastIndexOf('/') + 1).toLowerCase());

    const catalogue = await readLoadOrderCatalogue(createDefinitionSources({ terrain, objects: new Map(), macros: new Map() }, readFile));
    const [set] = resolveGroundSets(['temperate'], (name) => terrain.has(name.toLowerCase()), catalogue);

    assert.ok(set.colours, 'no colours measured');
    assert.ok(set.grass.some(([name]) => name === names[0]));
    assert.ok(!set.grass.some(([name]) => name === pale), `${pale} still painted as grass`);
  });
});
