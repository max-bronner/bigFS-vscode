import './provideRetailUsage';
import * as assert from 'assert';
import type { ParticleDef } from '../../formats/particles/particleDef';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import { readPlacedDraws } from '../../game/objects/placedObjectDraws';
import { getPcaDisplacement, type PcaMaterial, getGerstnerWaves } from '../../game/terrain/pcaWater';
import type { ShapedTerrain } from '../../game/mapgen/terrain/shapedTerrain';
import { getShippedFacts, resolveObjectSets, type TemplateFacts } from '../../game/mapgen/world/objectSets';
import { getCrestTime, laySpray } from '../../game/mapgen/world/planSpray';
import { SPRAY_PERIOD, getSprayPart, mergeSprayIni, writeSprayIni, type SpraySlot } from '../../game/mapgen/world/sprayIni';
import { getJoinDelay } from '../../webview/map/objectParticlePass';
import { loadSageIniSchema } from './loadSageIniSchema';

const PROXIES = ['ParticleSysProxy', 'ParticleSysProxy2', 'ParticleSysProxy3', 'CINE_ParticleSysProxy'];
const facts: TemplateFacts = (template) => getShippedFacts(template) ?? (PROXIES.includes(template) ? { buffer: undefined, model: template, isHarvestable: false } : undefined);

const createCliff = (length: number): ShapedTerrain =>
  ({
    cliffShores: Array.from({ length: Math.floor(length / 50) }, (_, at) => ({ point: [at * 50, 500], normal: [0, -1], height: 80, turn: at % 6 === 3 ? 1.2 : 0.5 })),
    settings: { seed: 1 },
    water: { standing: [{ kind: 'sea', height: 50, points: [] }], shores: [[[0, 400], [length, 400]]] },
    ground: { getHeight: () => 40, getEdgeDistance: () => 100 },
  }) as unknown as ShapedTerrain;

const SLOTS: readonly SpraySlot[] = PROXIES.map((proxy, at) => ({ proxy, delay: at * 3, kind: at ? 'cloud' : 'jet' }));

suite('Map generator spray', () => {
  test('key: a cloud bursts as the tallest swell\'s front meets the rock it stands at, well before the crest', () => {
    const sets = resolveObjectSets(['temperate'], facts);
    const { objects: sprays, slots } = laySpray(createCliff(1500), sets, []);
    const [tallest] = getGerstnerWaves({ gerstner: [[50, 0.033, 0.45, 1], [0, 0.031, 0.5, 0], [0, 0.029, 0.54, 0]] } as unknown as PcaMaterial);

    assert.ok(sprays.length >= 3, `${sprays.length} clouds`);
    for (const { x, y, template } of sprays) {
      const seconds = slots.find(({ proxy }) => proxy === template)!.delay;
      const rise = (time: number) =>
        getPcaDisplacement([x, y, 50], 0, { reference: [x, y], direction: [0, -1], depthLimit: 100, radius: 500 }, [tallest], [time * tallest.rate]).position[2] - 50;

      assert.ok(rise(seconds) > rise(seconds - 1), `not rising at ${x}`);
      assert.ok(rise(seconds + 1.4) > tallest.amplitude * 0.9, `${rise(seconds + 1.4)} at ${x}`);
      assert.ok(rise(seconds + 2.6) < rise(seconds + 1.4));
      assert.ok(Math.abs(rise(seconds + SPRAY_PERIOD * 20) - rise(seconds)) < 0.3);
    }
    assert.ok(getCrestTime([0, 0], [0, -1]) >= 0 && getCrestTime([5000, 5000], [0.6, 0.8]) < SPRAY_PERIOD);
  });

  test('clouds keep far apart, off a harbour, a jet stands only at a sharp corner, and none is laid without cliffs or proxies', () => {
    const sets = resolveObjectSets(['temperate'], facts);
    const harbour = { template: sets.shared.harbour!.template, role: 'capture' as const, x: 300, y: 500, angle: 0, owner: '' };
    const { objects: sprays, slots } = laySpray(createCliff(3000), sets, [harbour]);
    const none = { objects: [], slots: [] };

    assert.ok(sprays.length > 0 && sprays.every(({ x, y }) => Math.hypot(x - 300, y - 500) >= 169));
    assert.ok(sprays.every((a) => sprays.every((b) => a === b || Math.hypot(a.x - b.x, a.y - b.y) >= 239)));
    assert.ok(sprays.every(({ z }) => z === 11), 'on the water, over a bed 10 under it');
    for (const { x, template } of sprays) {
      assert.strictEqual(slots.find(({ proxy }) => proxy === template)!.kind, (x / 50) % 6 === 3 ? 'jet' : 'cloud', `at ${x}`);
    }
    assert.deepStrictEqual(laySpray(createCliff(600), resolveObjectSets(['temperate'], getShippedFacts), []), none);
    assert.deepStrictEqual(laySpray({ ...createCliff(600), cliffShores: undefined }, sets, []), none);
  });

  test('key: the map.ini turns each proxy into its spray, whose systems read with the swell as their beat', () => {
    const text = writeSprayIni(SLOTS);
    const lines = text.split('\n');
    const parsed = parseSageIni(lines, loadSageIniSchema());

    assert.strictEqual(parsed.blocks.filter(({ keyword }) => keyword === 'FXParticleSystem').length, PROXIES.length * 2 + 1);
    PROXIES.forEach((proxy, slot) => {
      const block = parsed.blocks.find(({ keyword, name }) => keyword === 'Object' && name === proxy)!;
      const particles = readPlacedDraws(parsed, block).particles!.map(({ system }) => system);

      assert.deepStrictEqual(particles, [`bigFSCliffCloud${slot + 1}`, `bigFSCliffHaze${slot + 1}`, ...(slot ? [] : ['bigFSCliffJet1'])]);
    });
    assert.strictEqual([...text.matchAll(/BurstDelay = 419 419/g)].length, PROXIES.length * 2 + 1);
    assert.doesNotMatch(text, /#define/, 'the game refuses a macro in a map.ini');
  });

  test("a map.ini whose closing marker was deleted keeps the user's lines through later writes", () => {
    const part = '; >>> bigFS cliff spray: written by Generate, replaced when it runs again\nObject A\nEnd\n; <<< bigFS cliff spray\n';
    const broken = `${part.replace('; <<< bigFS cliff spray\n', '')}Object Mine\nEnd\n`;
    const once = mergeSprayIni(broken, part);

    assert.ok(mergeSprayIni(once, undefined)?.includes('Object Mine'), 'the lines between the markers went');
  });

  test('a map.ini keeps its other content through writing the part, writing it again and taking it out', () => {
    const own = 'Weather\n  SnowEnabled = Yes\nEnd\n';
    const part = writeSprayIni(SLOTS);
    const once = mergeSprayIni(own, part)!;

    assert.ok(once.startsWith(own));
    assert.strictEqual(mergeSprayIni(once, part), once);
    assert.strictEqual(getSprayPart(once), part);
    assert.strictEqual(mergeSprayIni(once, undefined), own);
    assert.strictEqual(mergeSprayIni(undefined, undefined), undefined);
    assert.strictEqual(getSprayPart(own), undefined);
  });

  test('a system that beats time joins on its beat when it starts late, any other starts at once', () => {
    const def = (burst: [number, number], initial: [number, number], systemLifetime = 0) =>
      ({ burstDelay: { low: burst[0], high: burst[1] }, initialDelay: { low: initial[0], high: initial[1] }, systemLifetime }) as unknown as ParticleDef;

    for (const frame of [0, 1, 418, 419, 1000]) {
      assert.strictEqual((frame + getJoinDelay(def([419, 419], [105, 105]), frame)) % 419, 0);
    }
    assert.strictEqual(getJoinDelay(def([100, 400], [0, 0]), 50), 0);
    assert.strictEqual(getJoinDelay(def([419, 419], [0, 0], 10), 50), 0);
    assert.strictEqual(getJoinDelay(def([2, 2], [0, 0]), 51), 0);
  });
});
