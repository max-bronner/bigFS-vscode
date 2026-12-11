import * as assert from 'assert';
import { canCompareAssets } from '../../core/assetFiles';
import { chooseOriginalStack } from '../../game/install/chooseOriginalStack';
import { buildStacks } from '../../game/install/installLayers';
import type { StackTraits } from '../../game/install/installLayers';
import { createCompareLink } from '../../webview/preview/createCompareLink';
import type { LinkedSide } from '../../webview/preview/createCompareLink';

interface Layer extends StackTraits {
  label: string;
}

const bfme2: Layer = { label: 'BFME II', kind: 'bfme2', base: false };
const rotwk: Layer = { label: 'ROTWK', kind: 'rotwk', base: false };
const mod: Layer = { label: 'Edain', kind: 'mod', base: false, game: 'rotwk' };
const baseFolder: Layer = { label: 'base', kind: 'mod', base: true };
const stacks = buildStacks([mod, rotwk, bfme2, baseFolder]);
const labels = (layers: readonly Layer[]) => layers.map(({ label }) => label);

const createSide = (camera: number, clip?: string) => {
  const state = { camera, clock: 0 };
  const side: LinkedSide<typeof state> & { clip?: string; shown: (string | undefined)[] } = {
    clip,
    shown: [],
    getState: () => ({ ...state }),
    setState: (next) => Object.assign(state, next),
    getClip: () => side.clip,
    showClip: (id) => {
      side.clip = id;
      side.shown.push(id);
    },
  };

  return { side, state };
};

suite('Asset compare', () => {
  test('the original of a mod\'s file reads the game the mod stands on, without the mod', () => {
    const changed = stacks.get(mod)!;

    assert.deepStrictEqual(labels(chooseOriginalStack(rotwk, stacks.get(rotwk)!, changed)), ['ROTWK', 'BFME II', 'base']);
    assert.deepStrictEqual(labels(chooseOriginalStack(bfme2, stacks.get(bfme2)!, changed)), ['ROTWK', 'BFME II', 'base']);
  });

  test('a setting that stacks the installs beneath the mod leaves the original without the mod', () => {
    const changed = stacks.get(mod)!;

    assert.deepStrictEqual(labels(chooseOriginalStack(rotwk, changed, changed)), ['ROTWK', 'BFME II', 'base']);
  });

  test('an original in another game\'s install reads its own stack, and one in a mod its layer down', () => {
    const otherMod: Layer = { label: 'Other', kind: 'mod', base: false, game: 'bfme2' };
    const bfme2Mod = buildStacks([otherMod, bfme2]).get(otherMod)!;

    assert.deepStrictEqual(labels(chooseOriginalStack(rotwk, stacks.get(rotwk)!, bfme2Mod)), ['ROTWK', 'BFME II']);
    assert.deepStrictEqual(labels(chooseOriginalStack(mod, stacks.get(mod)!, bfme2Mod)), ['Edain', 'ROTWK', 'BFME II', 'base']);
    assert.deepStrictEqual(labels(chooseOriginalStack(undefined, stacks.get(mod)!, stacks.get(mod)!)), ['ROTWK', 'BFME II', 'base']);
  });

  test('models compare with models and textures with textures, a TGA with its DDS', () => {
    assert.ok(canCompareAssets('/a/gu_arch.w3d', '/b/GU_ARCH.W3D'));
    assert.ok(canCompareAssets('/a/guarcher.tga', '/b/guarcher.dds'));
    assert.ok(!canCompareAssets('/a/guarcher.tga', '/b/gu_arch.w3d'));
    assert.ok(!canCompareAssets('/a/data.ini', '/b/data.ini'));
  });

  test('while locked, what is done to one side is done to the other', () => {
    const original = createSide(1, 'idle');
    const changed = createSide(2, 'idle');
    const link = createCompareLink({ original: original.side, changed: changed.side });

    assert.ok(link.isLocked());
    original.state.camera = 5;
    link.follow('original', ['camera']);
    assert.strictEqual(changed.state.camera, 5);
    changed.state.camera = 7;
    changed.state.clock = 3;
    link.follow('changed', ['camera']);
    assert.deepStrictEqual(original.state, { camera: 7, clock: 0 }, 'only the part changed follows');
    link.pickClip('original', 'attack');
    assert.deepStrictEqual(changed.side.shown, ['attack']);
  });

  test('unlocked, the sides move apart, and locking again puts the changed side on the original', () => {
    const original = createSide(1, 'idle');
    const changed = createSide(2, 'idle');
    const locks: boolean[] = [];
    const link = createCompareLink({ original: original.side, changed: changed.side }, (isLocked) => locks.push(isLocked));

    link.setLocked(false);
    original.state.camera = 5;
    link.follow('original', ['camera']);
    link.pickClip('original', 'attack');
    original.side.clip = 'attack';
    assert.strictEqual(changed.state.camera, 2);
    assert.deepStrictEqual(changed.side.shown, []);

    changed.state.camera = 9;
    link.setLocked(true);
    assert.strictEqual(changed.state.camera, 5);
    assert.deepStrictEqual(changed.side.shown, ['attack']);
    assert.deepStrictEqual(locks, [false, true]);
  });
});
