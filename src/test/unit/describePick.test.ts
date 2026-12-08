import * as assert from 'assert';
import type { GraphNode, GraphPort, GraphRow } from '../../game/objects/objectGraph';
import { describePick } from '../../webview/objectGraph/describePick';

const port = { id: 'p', name: 'GondorSword', namespaces: ['Weapon'] } as GraphPort;
const row = { keyword: 'Weapon', value: 'PRIMARY GondorSword', ports: [port] } as unknown as GraphRow;

const makeNode = (node: Partial<GraphNode>, rows: GraphRow[]) => ({ rows, sections: [], ...node }) as GraphNode;

suite('describePick', () => {
  test('names the field with its slot words, the block it is in and the name it holds', () => {
    const module = makeNode({ kind: 'module', keyword: 'WeaponSet', order: 2, title: 'WeaponSet' }, [row]);
    const definition = makeNode({ kind: 'definition', keyword: 'Object', title: 'GondorFighter' }, [
      { ...row, keyword: 'CrushRevengeWeapon', value: 'GondorSword' },
    ]);

    assert.deepStrictEqual(
      [describePick(module, port), describePick(definition, port)],
      ['Primary weapon (WeaponSet #2), now GondorSword', 'Crush revenge weapon (GondorFighter), now GondorSword'],
    );
  });

  test("finds the port's row in a later drawing, whose node holds another copy of the port than a kept node view", () => {
    const drawn = makeNode({ kind: 'module', keyword: 'WeaponSet', order: 2, title: 'WeaponSet' }, [structuredClone(row)]);

    assert.strictEqual(describePick(drawn, port), 'Primary weapon (WeaponSet #2), now GondorSword');
  });
});
