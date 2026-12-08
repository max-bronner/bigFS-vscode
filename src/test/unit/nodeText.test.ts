import * as assert from 'assert';
import type { GraphNode, GraphPort, GraphRow } from '../../game/objects/objectGraph';
import type { CommandSetButton } from '../../game/objects/objectFacts';
import { describePlace, describePort, listPortLabels } from '../../webview/objectGraph/nodeView';

const makeModule = (moduleType: string, place: GraphNode['place']) =>
  ({ kind: 'module', keyword: 'Behavior', moduleTag: 'ModuleTag_DieFX', moduleType, title: moduleType, place }) as GraphNode;

suite('Node text', () => {
  test('a card says where its node is written as the file and the line', () => {
    const own = { kind: 'thisFile', path: 'data/ini/object/a.ini', line: 68, isReadOnly: false } as GraphNode['place'];
    const other = { kind: 'archive', path: 'data\\ini\\weapon.ini', line: 5736, isReadOnly: true } as GraphNode['place'];
    const model = { kind: 'archive', path: 'art/w3d/gugandalf_skn.w3d', line: 0, isReadOnly: true } as GraphNode['place'];

    assert.deepStrictEqual(
      [
        describePlace(makeModule('FXListDie', own)),
        describePlace({ kind: 'definition', keyword: 'Weapon', title: 'SynthBow', place: other } as GraphNode),
        describePlace({ kind: 'file', keyword: 'Model', title: 'GUGandalf_SKN', place: model } as GraphNode),
      ],
      ['a.ini:69', 'weapon.ini:5737', 'gugandalf_skn.w3d'],
    );
  });

  test("a command set's ports show the text of the button each slot names, else the button's name", () => {
    const ports = ['Command_Blast', 'Command_Unnamed'].map((name, at) => ({ id: `p${at}`, name, namespaces: ['CommandButton'] }) as GraphPort);
    const set = {
      kind: 'definition',
      namespace: 'CommandSet',
      title: 'SynthSet',
      rows: ports.map((port, at) => ({ keyword: String(at + 1), value: port.name, ports: [port] }) as unknown as GraphRow),
    } as GraphNode;
    const buttons = [
      { slot: '1', name: 'Command_Blast', command: 'SPECIAL_POWER', text: 'Wizard Blast' },
      { slot: '2', name: 'Command_Unnamed', command: 'STOP' },
    ] as CommandSetButton[];

    assert.deepStrictEqual([listPortLabels(set, { buttons }), listPortLabels({ ...set, namespace: 'Weapon' }, { buttons })], [{ p0: 'Wizard Blast' }, {}]);
  });

  test('a locked port says what a click does', () => {
    const port = { name: 'SynthBow', namespaces: ['Weapon'], locked: 'data/ini/weapon.ini is read-only' } as GraphPort;

    assert.ok(describePort(port, true).endsWith('Click to edit it in your mod'));
    assert.strictEqual(describePort(port), 'SynthBow, Weapon: data/ini/weapon.ini is read-only');
  });
});
