import * as assert from 'node:assert';
import { createRandom } from '../../game/mapgen/noise';
import { RUIN_LOOKS, layRuinLook, listRuinLooks, type RuinLook } from '../../game/mapgen/world/ruinLooks';
import { RUIN_KITS, SCENE_TEMPLATES, STANDING_STONES, TOMBS, type RuinKit } from '../../game/mapgen/world/sceneKits';

interface Piece {
  template: string;
  x: number;
  y: number;
}

const LOOKS = Object.keys(RUIN_LOOKS) as RuinLook[];

const lay = (look: RuinLook, seed: number, accepts: (x: number, y: number) => boolean = () => true, kit: RuinKit = RUIN_KITS.gondor) => {
  const pieces: Piece[] = [];
  const isLaid = layRuinLook(
    look,
    {
      random: createRandom(seed, 1),
      base: 0,
      isFree: accepts,
      lay(template, x, y) {
        if (!template || !accepts(x, y)) {
          return false;
        }
        pieces.push({ template, x, y });
        return true;
      },
    },
    kit,
    200,
    () => true,
  );

  return { pieces, isLaid };
};

suite('Map generator ruins', () => {
  test('key: every kind of ruins stands within its reach, of templates the generator looks up', () => {
    const known = new Set(SCENE_TEMPLATES);

    for (const look of LOOKS) {
      for (let seed = 0; seed < 20; seed++) {
        const { pieces, isLaid } = lay(look, seed);

        assert.ok(isLaid, `${look} ${seed}`);
        assert.ok(pieces.every(({ template }) => known.has(template)), look);
        assert.ok(pieces.every(({ x, y }) => Math.hypot(x, y) <= RUIN_LOOKS[look].reach * 1.35), `${look} ${Math.max(...pieces.map(({ x, y }) => Math.hypot(x, y)))}`);
      }
    }
  });

  test('key: a town is dense with building shells, and its streets stay open between them', () => {
    const shells = new Set<string>(RUIN_KITS.gondor.buildings);

    for (let seed = 0; seed < 20; seed++) {
      const stood = lay('town', seed).pieces.filter(({ template }) => shells.has(template));

      assert.ok(stood.length >= 4, `${stood.length} shells`);
      for (const [at, one] of stood.entries()) {
        for (const other of stood.slice(at + 1)) {
          assert.ok(Math.hypot(one.x - other.x, one.y - other.y) > 100, 'a gap to walk through');
        }
      }
    }
  });

  test('key: a place of ruins shows no spread of rubble twice, and no model again and again', () => {
    for (const [name, kit] of Object.entries(RUIN_KITS)) {
      const rubble = new Set<string>(kit.rubble);
      const walls = new Set<string>(kit.walls.map(({ template }) => template));

      for (const look of listRuinLooks(kit, () => true)) {
        for (let seed = 0; seed < 20; seed++) {
          const counts = new Map<string, number>();

          lay(look, seed, undefined, kit).pieces.forEach(({ template }) => counts.set(template, (counts.get(template) ?? 0) + 1));
          for (const [template, count] of counts) {
            assert.ok(template === TOMBS.headstone || count <= (rubble.has(template) ? 1 : walls.has(template) ? 4 : 3), `${name} ${look} ${seed}: ${count} of ${template}`);
          }
        }
      }
    }
  });

  test('key: a house\'s walls butt against each other along straight sides', () => {
    const walls = new Map<string, number>(RUIN_KITS.gondor.walls.map(({ template, length }) => [template, length]));
    let butted = 0;
    let neighbours = 0;

    for (let seed = 0; seed < 20; seed++) {
      const stood = lay('keep', seed).pieces.filter(({ template }) => walls.has(template));

      for (const one of stood) {
        const nearest = stood.filter((other) => other !== one).map((other) => Math.hypot(one.x - other.x, one.y - other.y) - (walls.get(one.template)! + walls.get(other.template)!) / 2);

        neighbours++;
        butted += nearest.some((gap) => Math.abs(gap) < 1) ? 1 : 0;
      }
    }
    assert.ok(butted > neighbours * 0.85, `${butted} of ${neighbours} pieces butt against another`);
  });

  test('ruins that find no ground count as not laid', () => {
    assert.ok(LOOKS.every((look) => look === 'hamlet' || !lay(look, 3, () => false).isLaid));
  });

  test('key: a town asks for ground most of its plots fit, not a corner of it', () => {
    assert.ok(!lay('town', 5, (x) => x < 0).isLaid);
    assert.strictEqual(lay('town', 5, (x) => x < 0).pieces.length, 0);
  });

  test('a kit gives only the kinds it has the pieces for', () => {
    const none = listRuinLooks(RUIN_KITS.amonHen, () => false);

    assert.ok(!none.includes('town') && !none.includes('keep') && !none.includes('graveyard') && !none.includes('stoneCircle'));
    assert.ok(listRuinLooks(RUIN_KITS.amonHen, (name) => [...STANDING_STONES, TOMBS.tomb].includes(name)).includes('stoneCircle'));
    assert.deepStrictEqual(new Set(listRuinLooks(RUIN_KITS.gondor, () => true)), new Set(LOOKS));
  });
});
