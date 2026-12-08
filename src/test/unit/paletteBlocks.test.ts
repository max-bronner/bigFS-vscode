import * as assert from 'assert';
import type { ObjectGraph } from '../../game/objects/objectGraph';
import { listPaletteBlocks, listPaletteFields } from '../../webview/objectGraph/paletteBlocks';

const moduleTypes = {
  Draw: ['W3DModelDraw'],
  Body: ['ActiveBody', 'ImmortalBody'],
  Behavior: ['FireWeaponUpdate', 'SomeUnknownUpdate'],
};

const graphOf = (keywords: string[]): Pick<ObjectGraph, 'nodes' | 'moduleTypes'> => ({
  nodes: [{ kind: 'object', keyword: 'Object' }, ...keywords.map((keyword) => ({ kind: 'module', keyword }))] as ObjectGraph['nodes'],
  moduleTypes,
});

suite('Palette blocks', () => {
  test('an object without a body is offered every body type, listed by concept in card order and those of none last', () => {
    assert.deepStrictEqual(
      listPaletteBlocks(graphOf(['Behavior'])).map((block) => `${block.slot} ${block.type}`),
      ['Behavior FireWeaponUpdate', 'Body ActiveBody', 'Body ImmortalBody', 'Draw W3DModelDraw', 'Behavior SomeUnknownUpdate'],
    );
  });

  test('an object that writes a body is offered no second one, which would replace it', () => {
    assert.deepStrictEqual(
      listPaletteBlocks(graphOf(['body', 'Behavior'])).map((block) => block.type),
      ['FireWeaponUpdate', 'W3DModelDraw', 'SomeUnknownUpdate'],
    );
  });

  test('a concept keeps only its own blocks, for an empty card', () => {
    assert.deepStrictEqual(
      [listPaletteBlocks(graphOf([]), 'defence').map((block) => block.type), listPaletteBlocks(graphOf(['Body']), 'defence')],
      [['ActiveBody', 'ImmortalBody'], []],
    );
  });

  test('a concept lists the fields and sets the object may gain, its module slots left to the blocks', () => {
    const objectOf = (isReadOnly: boolean) =>
      ({
        nodes: [
          {
            kind: 'object',
            keyword: 'Object',
            context: 'Object',
            isClosed: true,
            addableBlocks: ['LocomotorSet', 'Body', 'WeaponSet'],
            place: { isReadOnly },
          },
        ],
        addableFields: { Object: ['DisplayName', 'BuildCost'] },
      }) as unknown as Pick<ObjectGraph, 'nodes' | 'addableFields'>;

    assert.deepStrictEqual(
      [
        listPaletteFields(objectOf(false), 'movement'),
        listPaletteFields(objectOf(false), 'text'),
        listPaletteFields(objectOf(false), 'defence'),
        listPaletteFields(objectOf(true), 'movement'),
      ],
      [[{ keyword: 'LocomotorSet', isBlock: true }], [{ keyword: 'DisplayName', isBlock: false }], [], []],
    );
  });
});
